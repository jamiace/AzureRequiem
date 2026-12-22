// UE5 移植：MissionScript 的比對（網頁版 mission_script_golden.json vs C++）
//   預設腳本、匯入測試腳本、還原預設三種狀態下的台詞表（含鍵的順序）、改過的台詞、警告訊息、合併結果全部要完全相同
// 用法：mission_script_parity_test <參考值資料夾> <repo 根目錄>（見 ue/Source/AzureRequiem/Sim/PORTING.md）
#include "../../ue/Source/AzureRequiem/Sim/AzrMissionScript.h"
#include <cstdio>

using namespace azr;
using namespace azr::sim;
using json::Value;

static int g_fail = 0, g_checked = 0;
static void fail(const std::string& p, const std::string& why) { if (g_fail < 40) std::printf("  不符 %s：%s\n", p.c_str(), why.c_str()); g_fail++; }
/** 深度比對（物件的鍵順序也要一樣） */
static void same(const Value& g, const Value& c, const std::string& p) {
  g_checked++;
  if (g.type() != c.type()) { fail(p, "型別不同：網頁版 " + g.dump().substr(0, 80) + "，C++ " + c.dump().substr(0, 80)); return; }
  if (g.isNumber()) { if (g.asNumber() != c.asNumber()) fail(p, "數值不同"); return; }
  if (g.isString()) { if (g.asString() != c.asString()) fail(p, "網頁版 \"" + g.asString() + "\"，C++ \"" + c.asString() + "\""); return; }
  if (g.isBool()) { if (g.asBool() != c.asBool()) fail(p, "布林不同"); return; }
  if (g.isArray()) { if (g.size() != c.size()) { fail(p, "長度 " + std::to_string(g.size()) + " vs " + std::to_string(c.size())); return; } for (size_t i = 0; i < g.size(); i++) same(g[i], c[i], p + "[" + std::to_string(i) + "]"); return; }
  if (g.isObject()) {
    const auto gk = g.asObject().keys(), ck = c.asObject().keys();
    if (gk != ck) { fail(p, "鍵（或順序）不同：網頁版 " + std::to_string(gk.size()) + " 個，C++ " + std::to_string(ck.size()) + " 個"); return; }
    for (const auto& k : gk) same(g[k], c[k], p + "." + k);
  }
}
static Value strs(const std::vector<std::string>& v) { json::Array a; for (auto& s : v) a.push_back(Value(s)); return Value(a); }
static Value snapLines() { json::Array a; for (const auto& k : LINES().keys()) { json::Array e; e.push_back(Value(k)); e.push_back(*LINES().find(k)); a.push_back(Value(e)); } return Value(a); }
static void snapCmp(const Value& g, const std::string& P) { same(g["lines"], snapLines(), P + ".lines"); same(g["edited"], strs(EDITED_LINES()), P + ".edited"); }

int main(int argc, char** argv) {
  if (argc < 3) { std::printf("用法：mission_script_parity_test <參考值資料夾> <repo 根目錄>\n"); return 2; }
  const std::string out = argv[1], repo = argv[2];
  const Value G = json::parseFile(out + "/mission_script_golden.json");
  MissionStore::load(repo + "/data/mission-script.json", repo + "/data/radio-lines.json");
  const Value& def = MissionStore::get();
  snapCmp(G["default"], "default"); same(G["default"]["check"], strs(MissionStore::checkScript(def)), "default.check");
  const Value test = json::parseFile(out + "/mission_script_test_input.json");
  const auto warn = MissionStore::save(test);
  snapCmp(G["saved"], "saved"); same(G["saved"]["warn"], strs(warn), "saved.warn");
  same(G["saved"]["script"], MissionStore::get(), "saved.script"); same(G["saved"]["check"], strs(MissionStore::checkScript(MissionStore::get())), "saved.check");
  MissionStore::reset();
  snapCmp(G["reset"], "reset");
  // lineIds
  { json::Array a; a.push_back(Value("A")); json::Object b; b["id"] = Value("B"); a.push_back(Value(b)); json::Object x; x["x"] = Value(1); a.push_back(Value(x)); a.push_back(Value(3));
    same(G["lineIds"][0], strs(lineIds(Value(a))), "lineIds[0]"); same(G["lineIds"][1], strs(lineIds(Value("C"))), "lineIds[1]");
    json::Object d; d["id"] = Value("D"); same(G["lineIds"][2], strs(lineIds(Value(d))), "lineIds[2]"); same(G["lineIds"][3], strs(lineIds(Value())), "lineIds[3]");
    json::Array e; json::Object e1; e1["id"] = Value(5); e.push_back(Value(e1)); same(G["lineIds"][4], strs(lineIds(Value(e))), "lineIds[4]"); }
  // mergeScript
  { const Value a = json::parse(R"({"a":1,"b":{"c":2,"d":[1]}})"), b = json::parse(R"({"b":{"d":[9],"e":null},"f":"x"})");
    same(G["merge"][0], mergeScript(a, b), "merge[0]"); same(G["merge"][1], mergeScript(json::parse(R"({"a":1})"), Value(5)), "merge[1]");
    same(G["merge"][2], mergeScript(json::parse(R"({"a":1})"), nullptr), "merge[2]"); same(G["merge"][3], mergeScript(Value(3), json::parse(R"({"z":1})")), "merge[3]"); }
  std::printf("MissionScript：台詞 %zu 句，比對 %d 個值，不符 %d\n結果：%s\n", G["default"]["lines"].size(), g_checked, g_fail, g_fail ? "失敗" : "全部通過");
  return g_fail ? 1 : 0;
}
