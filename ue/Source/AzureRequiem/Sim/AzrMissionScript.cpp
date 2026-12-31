// src/game/MissionScript.ts 的實作
#include "AzrMissionScript.h"
#include <cstdio>
#include <fstream>
#include <functional>
#include <optional>
#include <regex>
#include <stdexcept>

namespace azr {
namespace sim {

using json::Value;
using json::Object;

namespace {
Value g_default;                 // defaultScript
Object g_lines;                  // LINES
Object g_original;               // ORIGINAL_LINES
bool g_loaded = false;
std::vector<std::string> g_edited;
std::optional<Value> g_cached;   // cached
std::optional<Value> g_userMem;  // localStorage 的替身（記憶體）
std::string g_userPath;
const std::set<std::string> WHO = {"J2", "J3", "J4", "AW", "TY", "CB", "RV", "LG", "FC", "WN"};

void editedAdd(const std::string& id) { for (auto& s : g_edited) if (s == id) return; g_edited.push_back(id); }
void editedDelete(const std::string& id) { for (size_t i = 0; i < g_edited.size(); i++) if (g_edited[i] == id) { g_edited.erase(g_edited.begin() + long(i)); return; } }
void needLoaded() { if (!g_loaded) throw std::runtime_error("MissionStore：還沒讀腳本（先呼叫 MissionStore::load）"); }
bool startsWith(const std::string& s, const char* p) { return s.rfind(p, 0) == 0; }
std::string replaceFirst(std::string s, const std::string& a, const std::string& b) { const size_t i = s.find(a); if (i != std::string::npos) s.replace(i, a.size(), b); return s; }
} // namespace

json::Object& LINES() { return g_lines; }
const std::vector<std::string>& EDITED_LINES() { return g_edited; }

Value mergeScript(const Value& base, const Value* over) {
  if (!over || !over->isObject()) return !over ? base : *over;
  Object out = base.isObject() ? base.asObject() : Object();
  for (const auto& k : over->asObject().keys()) {
    const Value& ov = over->asObject().find(k) ? *over->asObject().find(k) : Value::null();
    const Value* cur = out.find(k);
    if (ov.isObject() && cur && cur->isObject()) { Value m = mergeScript(*cur, &ov); out[k] = std::move(m); }
    else out[k] = ov;
  }
  return Value(std::move(out));
}

std::vector<std::string> lineIds(const Value& list) {
  std::vector<std::string> out;
  auto one = [&](const Value& x) { if (x.isString()) out.push_back(x.asString()); else if (x.isObject() && x["id"].isString()) out.push_back(x["id"].asString()); };
  if (list.isArray()) for (const auto& x : list.asArray()) one(x); else one(list);
  return out;
}

std::vector<std::string> registerLines(const Value& script) {
  for (const auto& k : g_lines.keys()) if (!g_original.has(k)) g_lines.erase(k);
  for (const auto& k : g_original.keys()) g_lines[k] = *g_original.find(k);
  g_edited.clear();
  std::vector<std::string> bad;
  std::set<std::string> changed;
  auto put = [&](const std::string& id, const Value& l) {
    const Value* cur = g_lines.find(id);
    std::string w;
    if (l["w"].truthy()) w = l["w"].toString();
    else if (cur && (*cur)["w"].truthy()) w = (*cur)["w"].toString();
    if ((!WHO.count(w) && w != "J1") || !l["en"].isString()) { bad.push_back(id); return; }
    const std::string en = l["en"].asString();
    const std::string zh = l["zh"].isString() ? l["zh"].asString() : en;
    const Value* o = g_original.find(id);
    const bool diff = !o || (*o)["en"].toString() != en || (*o)["zh"].toString() != zh || (*o)["w"].toString() != w;
    if (!diff && changed.count(id)) return;
    if (diff) changed.insert(id);
    if (o && ((*o)["en"].toString() != en || (*o)["w"].toString() != w)) editedAdd(id); else editedDelete(id);
    Object e; e["w"] = w; e["en"] = en; e["zh"] = zh;
    g_lines[id] = Value(std::move(e));
  };
  std::function<void(const Value&)> walk = [&](const Value& v) {
    if (v.isArray()) { for (const auto& x : v.asArray()) walk(x); return; }
    if (!v.isObject()) return;
    if (v["id"].isString() && v["en"].isString() && v["id"].asString().find('{') == std::string::npos) put(v["id"].asString(), v);
    for (const auto& k : v.asObject().keys()) if ((!startsWith(k, "_") && k != "lines") || (k == "lines" && v[k].isArray())) walk(v[k]);
  };
  walk(script);
  if (script.isObject() && script["lines"].isObject()) {
    const Value& add = script["lines"];
    for (const auto& id : add.asObject().keys()) {
      if (startsWith(id, "_")) continue;
      const Value& l = add[id];
      if (!l.isObject()) { bad.push_back(id); continue; }
      put(id, l);
    }
  }
  return bad;
}

void MissionStore::loadFrom(const Value& defaultScript, const Value& radioLines) {
  if (!radioLines.isObject()) throw std::runtime_error("radio-lines.json 必須是物件");
  g_default = defaultScript;
  g_lines = radioLines.asObject();
  g_original = radioLines.asObject();
  g_edited.clear();
  g_cached.reset();
  g_loaded = true;
}
void MissionStore::load(const std::string& scriptPath, const std::string& linesPath) {
  loadFrom(json::parseFile(scriptPath), json::parseFile(linesPath));
  if (!g_userPath.empty()) setUserPath(g_userPath);
}
void MissionStore::setUserPath(const std::string& path) {
  g_userPath = path;
  g_userMem.reset();
  if (path.empty()) return;
  try { g_userMem = json::parseFile(path); } catch (...) { g_userMem.reset(); }      // 讀不到／壞掉 = 沒有（網頁版 catch → null）
}
bool MissionStore::loaded() { return g_loaded; }
Value MissionStore::defaults() { needLoaded(); return g_default; }
Value MissionStore::user() { return g_userMem ? *g_userMem : Value(); }
const Value& MissionStore::get() {
  needLoaded();
  if (!g_cached) {
    const Value u = user();
    const Value over = u.truthy() ? u : Value(Object());
    g_cached = mergeScript(g_default, &over);
    registerLines(*g_cached);
  }
  return *g_cached;
}
std::vector<std::string> MissionStore::save(const Value& obj) {
  needLoaded();
  if (!obj.isObject()) throw std::invalid_argument("腳本必須是一個 JSON 物件");
  g_userMem = obj;
  if (!g_userPath.empty()) { std::ofstream f(g_userPath, std::ios::binary); if (f) f << obj.dump(); }      // 無法儲存：只在這次執行有效
  g_cached = mergeScript(g_default, &obj);
  const auto bad = registerLines(*g_cached);
  std::vector<std::string> out;
  for (const auto& id : bad) out.push_back("台詞 " + id + " 的格式不對（要有 w、en、zh；w 只能是 J2、J3、J4、AW、TY、CB），已略過");
  for (auto& s : checkScript(*g_cached)) out.push_back(s);
  return out;
}
void MissionStore::reset() {
  g_userMem.reset();
  if (!g_userPath.empty()) std::remove(g_userPath.c_str());
  g_cached.reset();
  get();
}
std::vector<std::string> MissionStore::checkScript(const Value& script) {
  std::vector<std::string> missing;      // 網頁版 Set（依加入順序）
  auto addMissing = [&](const std::string& s) { for (auto& m : missing) if (m == s) return; missing.push_back(s); };
  static const std::regex LIST_KEY("^(lines|linesAlt|linesRepeat|linesBishop|linesKing|after|pairC4|pairOther)$");
  std::function<void(const Value&)> spec = [&](const Value& x) {
    if (!x.truthy()) return;
    if (x.isString()) { const std::string id = replaceFirst(replaceFirst(x.asString(), "{dir}", "E"), "{num}", "04"); const Value* l = g_lines.find(id); if (!l || !l->truthy()) addMissing(x.asString()); return; }
    if (x.isObject()) { spec(x["id"]); spec(x["else"]); }
  };
  std::function<void(const Value&, const std::string&)> walk = [&](const Value& v, const std::string& key) {
    if (v.isArray()) { if (std::regex_match(key, LIST_KEY)) { for (const auto& x : v.asArray()) spec(x); } else { for (const auto& x : v.asArray()) walk(x, ""); } return; }
    if (v.isObject()) {
      for (const auto& k : v.asObject().keys()) if ((!startsWith(k, "_") && k != "lines") || (k == "lines" && v[k].isArray())) walk(v[k], k);
      if (v["assistLine"].truthy()) spec(v["assistLine"]);
    }
  };
  walk(script, "");
  std::vector<std::string> out;
  for (auto& id : missing) out.push_back("找不到台詞 " + id + "（請在 data/radio-lines.json 或腳本的 lines 區加上它）");
  return out;
}

} // namespace sim
} // namespace azr
