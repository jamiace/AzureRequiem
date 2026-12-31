// src/game/Radio.ts 逐行搬：依戰況挑台詞、排隊、冷卻、字幕與頭像提示。省略的部分見 AzrRadio.h
#include "AzrRadio.h"
#include "AzrAircraft.h"
#include "AzrDirector.h"
#include "AzrGround.h"
#include "AzrSim.h"
#include "AzrSimMath.h"
#include "AzrStingray.h"
#include "AzrTerrain.h"
#include "AzrWeaponSystem.h"
#include <algorithm>
#include <cmath>

namespace azr {
namespace sim {
using json::Value;
using Opt = Radio::SayOpt;

// ------------------------------------------------------------------ 字串（JS 的規則：長度以 UTF-16 單位計）
namespace {
using U = std::u32string;
U u32(const std::string& s) {
  U o;
  for (size_t i = 0; i < s.size();) {
    const unsigned char c = (unsigned char)s[i]; const int n = c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4;
    char32_t v = n == 1 ? c : char32_t(c & (0xFF >> (n + 1)));
    for (int k = 1; k < n && i + size_t(k) < s.size(); k++) v = (v << 6) | char32_t((unsigned char)s[i + size_t(k)] & 0x3F);
    o.push_back(v); i += size_t(n);
  }
  return o;
}
std::string u8(const U& s) {
  std::string o;
  for (const char32_t c : s) {
    if (c < 0x80) o += char(c);
    else if (c < 0x800) { o += char(0xC0 | (c >> 6)); o += char(0x80 | (c & 63)); }
    else if (c < 0x10000) { o += char(0xE0 | (c >> 12)); o += char(0x80 | ((c >> 6) & 63)); o += char(0x80 | (c & 63)); }
    else { o += char(0xF0 | (c >> 18)); o += char(0x80 | ((c >> 12) & 63)); o += char(0x80 | ((c >> 6) & 63)); o += char(0x80 | (c & 63)); }
  }
  return o;
}
int len16(const U& s) { int n = 0; for (const char32_t c : s) n += c > 0xFFFF ? 2 : 1; return n; }
bool space(char32_t c) { return (c >= 9 && c <= 13) || c == 32 || c == 0xA0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200A) || c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F || c == 0x3000 || c == 0xFEFF; }
U trim(const U& s) { size_t a = 0, b = s.size(); while (a < b && space(s[a])) a++; while (b > a && space(s[b - 1])) b--; return s.substr(a, b - a); }
bool in(char32_t c, const U& set) { return set.find(c) != U::npos; }
/** /[^X]+[X]+[tail]*(\s*)|[^X]+$/g，逐段 trim、去掉空的 */
std::vector<U> sentences(const U& t, const U& end, const U& tail, bool ws) {
  std::vector<U> out; size_t i = 0; bool any = false;
  while (i < t.size()) {
    while (i < t.size() && in(t[i], end)) i++;
    const size_t a = i; while (i < t.size() && !in(t[i], end)) i++;
    if (i == a) break;
    while (i < t.size() && in(t[i], end)) i++;
    while (i < t.size() && in(t[i], tail)) i++;
    while (ws && i < t.size() && space(t[i])) i++;
    any = true; const U p = trim(t.substr(a, i - a)); if (!p.empty()) out.push_back(p);
  }
  if (!any) { const U p = trim(t); if (!p.empty()) out.push_back(p); }
  return out;
}
/** JS 的 split：hit(q) = 從 q 開始比對到的結尾（沒比到 = npos） */
template <class F> std::vector<U> split(const U& s, F hit) {
  std::vector<U> out; size_t p = 0, q = 0;
  while (q < s.size()) { const size_t e = hit(q); if (e == U::npos || e == p) q++; else { if (q > p) out.push_back(s.substr(p, q - p)); p = q = e; } }
  if (p < s.size()) out.push_back(s.substr(p));
  return out;
}
const U EN_END = U".!?", ZH_END = U"。！？";
bool begins(const std::string& s, const char* p) { return s.rfind(p, 0) == 0; }
std::string pad2(int n) { const std::string s = std::to_string(n); return s.size() < 2 ? "0" + s : s; }
} // namespace

const std::map<std::string, VoiceCast>& VOICE_CAST() {
  static const std::map<std::string, VoiceCast> m = {
    { "J2", { "Lumen 2 Bishop", 'm' } }, { "J3", { "Lumen 3 King", 'm' } }, { "J4", { "Lumen 4 Vesper", 'f' } }, { "AW", { "Spoiler", 'm' } }, { "TY", { "Tyrant", 'm' } },
    { "CB", { "Cerberus 隊員", 'm' } }, { "RV", { "RAVEN 1", 'f' } }, { "LG", { "LUGAL", 'm' } }, { "FC", { "火控官", 'm' } }, { "WN", { "警告系統", 'f' } },
    { "HS", { "Hastur", 'm' } }, { "DF", { "河口防衛", 'm' } }, { "CT", { "會議中心", 'f' } }, { "NS", { "新聞主播", 'f' } },
  };
  return m;
}
const std::map<std::string, std::string>& VOICE_PREFIX() {
  static const std::map<std::string, std::string> m = { { "AW", "AWACS" }, { "J2", "BISHOP" }, { "J3", "KING" }, { "J4", "VESPER" }, { "TY", "TYRANT" }, { "CB", "CERBERUS" }, { "RV", "RAVEN" }, { "LG", "LUGAL" },
    { "FC", "FIRECONTROL" }, { "WN", "WARNING" }, { "HS", "HASTUR" }, { "DF", "DEFENSE" }, { "CT", "CENTER" }, { "NS", "NEWS" } };
  return m;
}
std::vector<TextPiece> splitLine(const std::string& en, const std::string& zh) {
  const auto es = sentences(u32(en), EN_END, U"", false), zs = sentences(u32(zh), ZH_END, U"", false);
  if (es.size() != zs.size() || es.size() <= 1) return { { en, zh } };
  std::vector<std::pair<U, U>> o;
  for (size_t i = 0; i < es.size(); i++) {
    if (!o.empty() && len16(o.back().first) + 1 + len16(es[i]) <= 44) { o.back().first += U" " + es[i]; o.back().second += zs[i]; }
    else o.push_back({ es[i], zs[i] });
  }
  std::vector<TextPiece> out; for (auto& p : o) out.push_back({ u8(p.first), u8(p.second) }); return out;
}
std::string voiceFile(const std::string& w, const std::string& id, int part, int parts) {
  const auto it = VOICE_PREFIX().find(w); return (it == VOICE_PREFIX().end() ? w : it->second) + "_" + id + (parts > 1 ? "_" + std::to_string(part + 1) : "") + ".mp3";
}

namespace radio_detail {
size_t jsLength(const std::string& s) { return size_t(len16(u32(s))); }
/** 單句還是太長就在切點處分開，再盡量併回上限以內 */
static std::vector<std::string> pack(const std::vector<U>& ss, int max, const U& join, std::vector<U> (*cut)(const U&)) {
  std::vector<std::string> out;
  for (const U& x : ss) {
    if (len16(x) <= max) { out.push_back(u8(x)); continue; }
    U cur;
    for (const U& c : cut(x)) { if (!cur.empty() && len16(cur) + len16(join) + len16(c) > max) { out.push_back(u8(cur)); cur = c; } else cur = cur.empty() ? c : cur + join + c; }
    if (!cur.empty()) out.push_back(u8(cur));
  }
  return out;
}
std::vector<std::string> piecesEn(const std::string& t) {
  return pack(sentences(u32(t), EN_END, U"\"')]", true), EN_MAX, U" ", [](const U& x) {
    return split(x, [&x](size_t q) {
      size_t e = q; while (e < x.size() && space(x[e])) e++;
      if (q && e > q && in(x[q - 1], U",;:")) return e;
      if (e > q && e < x.size() && x[e] == U'—') return e;
      return q && x[q - 1] == U'—' ? e : U::npos;
    });
  });
}
std::vector<std::string> piecesZh(const std::string& t) {
  return pack(sentences(u32(t), ZH_END, U"」』）", false), ZH_MAX, U"", [](const U& x) { return split(x, [&x](size_t q) { return q && in(x[q - 1], U"，；：、") ? q : U::npos; }); });
}
static int alnum(const U& x) { int n = 0; for (const char32_t c : x) n += (c >= U'A' && c <= U'Z') || (c >= U'a' && c <= U'z') || (c >= U'0' && c <= U'9'); return n; }
double wEn(const std::string& x) { const int n = alnum(u32(x)); return n ? n : 1; }
double wZh(const std::string& s) { const U x = u32(s); int h = 0; for (const char32_t c : x) h += c >= 0x3400 && c <= 0x9FFF; const double n = h + 0.35 * alnum(x); return n != 0 ? n : 1; }
std::vector<std::string> groupTo(const std::vector<std::string>& list, const std::vector<double>& target, const std::string& join, double (*wf)(const std::string&)) {
  double tot = 0; for (auto& x : list) tot += wf(x); if (tot == 0) tot = 1;
  std::vector<double> cum; double c = 0; for (auto& x : list) { c += wf(x); cum.push_back(c / tot); }
  std::vector<int> cuts; int from = 0; const int L = int(list.size()), T = int(target.size());
  for (const double f : target) {
    int best = -1; double bd = 1e9;
    for (int i = from; i < L - 1 - (T - 1 - int(cuts.size())); i++) { const double d = std::fabs(cum[size_t(i)] - f); if (d < bd) { bd = d; best = i; } }
    if (best < 0) break;
    cuts.push_back(best); from = best + 1;
  }
  cuts.push_back(L - 1);
  std::vector<std::string> out; int st = 0;
  for (const int k : cuts) { std::string s; for (int i = st; i <= k; i++) s += (i > st ? join : "") + list[size_t(i)]; out.push_back(s); st = k + 1; }
  return out;
}
const Value& chatter(const std::string& key) { return missionScript()["chatter"][key]; }
const std::vector<CerbPlea>& CERB_PLEAS() {
  static const std::vector<CerbPlea> v = {
    { "Cerberus Lead, he's on my six! I can't shake him!", "Cerberus 長機，他咬住我六點鐘了！我甩不掉！", "Then you were never worthy of the name.", "那你從來就配不上這個名字。" },
    { "Lead, I'm hit! Requesting cover!", "長機，我中彈了！請求掩護！", "Cover? Cerberus does not carry the weak.", "掩護？Cerberus 不背負弱者。" },
    { "Tyrant! Missile on me! Help!", "暴君！飛彈追著我！救我！", "Do not beg on my frequency.", "別在我的頻道上乞求。", true },
    { "Lead, please! I can't hold him off!", "長機，拜託！我擋不住他！", "Good. Hold him still. You make fine bait.", "很好。把他拖住。你是不錯的誘餌。" },
    { "I'm losing control! Tyrant, respond!", "我快失控了！暴君，請回答！", "Die quietly. You are disturbing the hunt.", "安靜地死。你打擾到狩獵了。" },
  };
  return v;
}
} // namespace radio_detail
using namespace radio_detail;

std::vector<TextPiece> splitSpeech(const std::string& en, const std::string& zh) {
  if (int(jsLength(en)) <= EN_MAX && int(jsLength(zh)) <= ZH_MAX) return { { en, zh } };
  auto A = piecesEn(en), B = piecesZh(zh.empty() ? en : zh);
  if (A.size() != B.size()) {
    auto fr = [](const std::vector<std::string>& l, double (*wf)(const std::string&)) {
      double tot = 0; for (auto& x : l) tot += wf(x); if (tot == 0) tot = 1;
      double c = 0; std::vector<double> r; for (size_t i = 0; i + 1 < l.size(); i++) r.push_back((c += wf(l[i])) / tot); return r;
    };
    if (A.size() > B.size()) A = groupTo(A, fr(B, wZh), " ", wEn); else B = groupTo(B, fr(A, wEn), "", wZh);
  }
  std::vector<TextPiece> out;
  for (size_t i = 0; i < std::min(A.size(), B.size()); i++) {
    if (!out.empty() && jsLength(out.back().en + " " + A[i]) <= 44 && jsLength(out.back().zh + B[i]) <= 18) { out.back().en += " " + A[i]; out.back().zh += B[i]; }
    else out.push_back({ A[i], B[i] });
  }
  if (out.empty()) out.push_back({ en, zh });
  return out;
}

// ------------------------------------------------------------------ 台詞表、冷卻的小工具
namespace {
const Value* find(const std::string& id) { const Value* l = LINES().find(id); return l && l->truthy() ? l : nullptr; }
RadioLine lineOf(const std::string& id) { const Value* l = find(id); return l ? RadioLine{ (*l)["w"].asString(), (*l)["en"].asString(), (*l)["zh"].asString() } : RadioLine{}; }
/** JS 的 this.cd[key] || -99 */
double cool(const TimeMap& m, const std::string& k) { const auto it = m.find(k); return it == m.end() || it->second == 0 ? -99 : it->second; }
bool disabled(const Value& g) { return g["enabled"].isBool() && !g["enabled"].asBool(); }
const char* slotOf(const std::string& w) { return w == "J2" ? "wing1" : w == "J3" ? "wing2" : w == "J4" ? "wing3" : nullptr; }
Who wingWho(const Aircraft& a) { return a.slot == "wing1" ? "J2" : a.slot == "wing2" ? "J3" : a.slot == "wing3" ? "J4" : ""; }
Aircraft* bySlot(Sim& sim, const std::string& w) { if (const char* s = slotOf(w)) for (auto* a : sim.aircraft) if (a->slot == s) return a; return nullptr; }
bool countdownLine(const std::string& id) { for (int n = 10095; n <= 10106; n++) if (id == "M2-" + std::to_string(n)) return true; return false; }
Opt opt(std::optional<double> pr, const std::string& key = "", std::optional<double> cl = std::nullopt, std::optional<double> chance = std::nullopt, std::function<bool()> ok = nullptr, bool roll = false) {
  Opt o; o.pr = pr; if (!key.empty()) o.key = key; o.cool = cl; o.chance = chance; o.ok = std::move(ok); o.rollCool = roll; return o;
}
} // namespace

Radio::Radio(const RadioSettings& s) : settings(s) {}
bool Radio::storySpeaking() const { return (current || pendPart || pendItem) && curItem && curItem->story && curItem->pr <= 1; }
void Radio::later(double sec, std::function<void()> fn, bool story) { timers.push_back({ time + sec, std::move(fn), story }); }
void Radio::reset() { stop(); paused = false; timers.clear(); cd.clear(); flags.clear(); kills.clear(); time = 0; gap = 0; hitT = -99; prev = Prev(); }
bool Radio::idle() const { return !current && !speaking && !pendPart && !pendItem && queue.empty() && timers.empty(); }
void Radio::stopRec() { if (rec && audio) audio->stop(); rec = false; }
void Radio::stop() { pendPart.reset(); pendItem = nullptr; stopRec(); queue.clear(); parts.clear(); current.reset(); held.reset(); curItem = nullptr; speaking = false; }
void Radio::setPaused(bool p) { if (paused == p) return; paused = p; if (rec && audio) audio->setPaused(p); }

bool Radio::alive(Sim& sim, const Who& w) {
  if (w == "AW" || w == "CB" || w == "RV" || w == "LG" || w == "FC" || w == "WN" || w == "HS" || w == "DF" || w == "CT" || w == "NS") return true;
  if (w == "TY") return tyrantAlive(sim);
  const Aircraft* a = bySlot(sim, w); return a && a->alive;
}
std::string Radio::nameOf(Sim& sim, const Who& w) {
  if (w == "AW") return "SPOILER";
  if (w == "RV") return "RAVEN 1";
  if (w == "LG") return "LUGAL ・截聽";
  if (w == "FC") return "火控官 ・截聽";
  if (w == "WN") return "WARNING SYSTEM";
  if (w == "TY") return "TYRANT";
  if (w == "CB") return "CERBERUS";
  if (w == "HS") return "HASTUR ・公開頻道";
  if (w == "DF") return "ESTUARY DEFENSE";
  if (w == "CT") return "CONFERENCE CENTER";
  if (w == "NS") return "NEWS";
  const Aircraft* a = bySlot(sim, w); return a ? a->name() : w;
}

bool Radio::say(Sim& sim, const std::vector<std::string>& ids) { return say(sim, ids, Opt()); }
bool Radio::say(Sim& sim, const std::vector<std::string>& ids, const Opt& o) {
  if (o.key && cool(cd, *o.key) > time) return false;
  const double cl = o.cool.value_or(0) != 0 ? *o.cool : 8;
  if (o.chance && mathRandom() > *o.chance) { if (o.key && o.rollCool) cd[*o.key] = time + cl; return false; }
  std::vector<std::string> cand;
  for (auto& id : ids) { const Value* l = find(id); if (l && (*l)["w"].asString() != "J1" && alive(sim, (*l)["w"].asString()) && cool(cd, "line:" + id) < time) cand.push_back(id); }
  if (cand.empty()) return false;
  const std::string id = cand[size_t(std::floor(mathRandom() * double(cand.size())))];
  if (o.key) cd[*o.key] = time + cl;
  cd["line:" + id] = time + 30;                     // 同一句短時間內不重複
  for (auto& q : queue) if (q->id == id) return false;
  const double pr = o.pr.value_or(3);
  if (queue.size() >= 3) {
    size_t worst = 0; for (size_t i = 1; i < queue.size(); i++) if (queue[i]->pr > queue[worst]->pr) worst = i;
    if (queue[worst]->pr <= pr) return false;
    queue.erase(queue.begin() + long(worst));
  }
  auto it = std::make_shared<RadioItem>(); it->id = id; it->line = lineOf(id); it->pr = pr; it->t = time; it->ok = o.ok; queue.push_back(it);
  return true;
}
void Radio::sayIds(const std::vector<std::string>& ids, double pr, const std::optional<std::string>& name) {
  std::vector<RadioItemPtr> items;
  for (auto& id : ids) if (find(id)) { auto it = std::make_shared<RadioItem>(); it->id = id; it->line = lineOf(id); it->pr = pr; it->t = time; it->name = name; it->force = true; items.push_back(it); }
  if (items.empty()) return;
  for (size_t i = 0; i + 1 < items.size(); i++) items[i]->chain = items[i + 1];
  queue.push_back(items[0]);
}
void Radio::sayText(const Who& w, const std::string& en, const std::string& zh, double pr) {
  auto it = std::make_shared<RadioItem>(); it->id = "dyn"; it->line = { w, en, zh }; it->pr = pr; it->t = time; it->force = true; queue.push_back(it);
}
bool Radio::chat(Sim& sim, const std::string& key, const std::vector<std::string>& ids) { return chat(sim, key, ids, Opt()); }
bool Radio::chat(Sim& sim, const std::string& key, const std::vector<std::string>& ids, const Opt& given) {
  const Value& g = chatter(key);
  if (disabled(g) || !sim.result.empty()) return false;      // 勝負確定後只播結尾的劇情台詞
  Opt o = given;
  if (g["pr"].isNumber()) o.pr = g["pr"].asNumber();
  if (g["cool"].isNumber()) o.cool = g["cool"].asNumber();
  if (g["chance"].isNumber()) o.chance = g["chance"].asNumber();
  std::vector<std::string> list = g["lines"].size() && g["lines"].isArray() ? lineIds(g["lines"]) : ids;
  if (given.only) { list.erase(std::remove_if(list.begin(), list.end(), [&](const std::string& id) { return !given.only(id); }), list.end()); if (list.empty()) return false; }
  return say(sim, list, o);
}
void Radio::chatIds(const std::string& key, const std::vector<std::string>& ids, double pr, const std::optional<std::string>& name, const std::map<std::string, std::string>& sub) {
  const Value& g = chatter(key);
  if (disabled(g)) return;
  std::vector<std::string> list = g["lines"].size() && g["lines"].isArray() ? lineIds(g["lines"]) : ids;
  for (auto& id : list) for (auto& s : sub) for (size_t p; (p = id.find("{" + s.first + "}")) != std::string::npos;) id.replace(p, s.first.size() + 2, s.second);
  sayIds(list, g["pr"].isNumber() ? g["pr"].asNumber() : pr, name);
}

void Radio::speak(Sim* sim, const RadioItemPtr& it) {
  curItem = it;
  if (it->onStart) { const auto f = it->onStart; it->onStart = nullptr; f(); }      // 這句真的開始說的那一刻（劇情用）
  const std::string& w = it->line.w;
  const auto ps = splitLine(it->line.en, it->line.zh); const int n = int(ps.size());
  const bool has = !it->id.empty() && find(it->id) && audio && audio->hasRecording(voiceFile(w, it->id, 0, n));
  parts.clear();
  if (it->range) { for (int i = std::max(0, (*it->range)[0] - 1); i < std::min(n, (*it->range)[1]); i++) parts.push_back({ ps[size_t(i)].en, ps[size_t(i)].zh, has ? voiceFile(w, it->id, i, n) : "" }); }
  else if (has) for (int i = 0; i < n; i++) parts.push_back({ ps[size_t(i)].en, ps[size_t(i)].zh, voiceFile(w, it->id, i, n) });
  else for (auto& p : splitSpeech(it->line.en, it->line.zh)) parts.push_back({ p.en, p.zh, "" });
  speakPart(w, it->name && !it->name->empty() ? *it->name : sim ? nameOf(*sim, w) : VOICE_CAST().at(w).label);
}
void Radio::speakPart(const Who& w0, const std::string& name0) {
  if (parts.empty()) return;
  const Who w = w0; const std::string name = name0; const auto part = parts.front(); parts.erase(parts.begin());
  stopRec();
  int words = 1; { const U x = u32(part[0]); for (size_t i = 0; i < x.size(); i++) if (space(x[i]) && (!i || !space(x[i - 1]))) words++; }
  est = std::max({ 1.6, words * 0.36 + 0.8, double(jsLength(part[1])) * 0.13 + 0.8 });      // 沒有錄音時的顯示時間：看得完
  Current c; c.who = w; c.name = name; c.en = part[0]; c.zh = part[1]; c.until = time + est;
  const bool gl = curItem && curItem->glitch; c.glitch = gl || emp > 0.2; c.glitchLv = emp > 0.07 ? std::min(3.0, std::max(1.0, emp * 9)) : gl ? 1 : 0;
  current = c; const int serial = ++speakSerial;
  speaking = false; ended = false; started = false;
  if (!settings.voice || !audio) return;
  const double vol = std::min(1.0, settings.volume * settings.voiceVolume), lv = c.glitchLv != 0 ? c.glitchLv : c.glitch ? 1 : 0;
  if (!part[2].empty() && audio->hasRecording(part[2])) {
    rec = audio->play(part[2], vol, lv, [this, serial] { if (current && speakSerial == serial) ended = true; });
    if (rec) { est = std::max(1.0, audio->duration(part[2]) + 0.3); current->until = time + est; speaking = true; started = true; speakT = time; }
  } else if (lv != 0) { audio->radioStatic(est + 0.5, vol * std::max(1.0, lv)); rec = true; }      // 沒有錄音的遺言：至少放一段斷斷續續的雜訊
}

// ------------------------------------------------------------------ 事件觸發
void Radio::onScene(const SimEvent& e, Sim& sim) {
  if (e.clear) { for (auto& q : queue) if (!q->keep) fire(q->grp); queue.erase(std::remove_if(queue.begin(), queue.end(), [](const RadioItemPtr& q) { return !q->keep; }), queue.end()); }
  if (e.cut) {
    // 被警告系統（WN）打斷的劇情台詞、keep 的台詞：放回佇列最前面，之後從頭說
    const RadioItemPtr ci = pendItem ? pendItem : curItem; bool wn = false; for (auto& id : e.ids) { const Value* l = find(id); if (l && (*l)["w"].asString() == "WN") wn = true; }
    const bool keep = ci && ci->keep && ci->line.w != "WN";
    if (keep || (wn && ci && ci->story && ci->line.w != "WN")) {
      auto cp = std::make_shared<RadioItem>(*ci); cp->t = time; if (!keep) cp->pr = std::min(ci->pr, 0.5);
      queue.insert(queue.begin(), cp); curItem = nullptr; pendItem = nullptr;
    } else if (curItem) fire(curItem->grp);
    parts.clear(); pendPart.reset(); pendItem = nullptr; stopRec(); current.reset(); speaking = false; curItem = nullptr; gap = 0;
  }
  std::vector<RadioItemPtr> items; std::shared_ptr<RadioItem::Grp> grp;
  if (e.done) { grp = std::make_shared<RadioItem::Grp>(); grp->fn = e.done; }
  for (auto& raw : e.ids) {
    // 「台詞編號#a-b」= 只講這句錄音的第 a～b 段
    std::string id = raw; std::optional<std::array<int, 2>> range; const size_t h = raw.rfind('#'); int a = 0, b = 0; char extra = 0;
    if (h != std::string::npos && std::sscanf(raw.c_str() + h, "#%d-%d%c", &a, &b, &extra) == 2) { id = raw.substr(0, h); range = std::array<int, 2>{ a, b }; }
    const Value* l = find(id); if (!l || (*l)["w"].asString() == "J1" || !(e.force || alive(sim, (*l)["w"].asString()))) continue;
    auto it = std::make_shared<RadioItem>(); it->id = id; it->range = range; it->line = lineOf(id); it->pr = e.pr.value_or(1); it->t = time; { const auto nm = e.names.find(id); if (nm != e.names.end()) it->name = nm->second; }
    it->story = true; it->force = e.force; it->ok = e.okFn; it->glitch = e.glitch; it->grp = grp; it->keep = e.keep; it->jump = e.jump;
    if (e.lineDone) { const auto d = e.lineDone->find(id); if (d != e.lineDone->end()) it->onDone = d->second; }      // 這一句真的講完時通知（略過、過期都不算）
    items.push_back(it);
  }
  if (items.empty()) { if (grp) fire(grp); return; }
  for (size_t i = 0; i + 1 < items.size(); i++) items[i]->chain = items[i + 1];
  if (e.start) items[0]->onStart = e.start;
  if (e.cut && items[0]->line.w == "WN") {      // 倒數不排隊：之前還沒講出來的倒數作廢，這一句當下立刻講
    queue.erase(std::remove_if(queue.begin(), queue.end(), [](const RadioItemPtr& q) { return q->line.w == "WN"; }), queue.end());
    held.reset(); gap = 0; speak(&sim, items[0]);
    for (size_t i = 1; i < items.size(); i++) queue.push_back(items[i]);
  } else queue.push_back(items[0]);
  if (!e.mute.empty()) cd[e.mute] = time + 45;
}

void Radio::onEvent(SimEvent e, Sim& sim) {
  Aircraft* const pl = sim.player; Sim* const S = &sim;
  const bool st = sim.story.story();      // 劇情模式：波次通報、開場、結局、Tyrant 與 Cerberus 的對話由劇情導演安排
  const std::string& T = e.type;
  if (T == "cineClear") {
    prev.missiles = 0; std::vector<RadioItemPtr> keep;
    for (auto& q : queue) if (q->story || q->line.w == "WN") keep.push_back(q); else fire(q->grp);
    queue = keep;
  } else if (T == "s2cdAbort") {      // 倒數中震盪束產生器被打掉：倒數語音立刻中斷
    std::vector<RadioItemPtr> keep; for (auto& q : queue) if (countdownLine(q->id)) fire(q->grp); else keep.push_back(q);
    queue = keep;
    if (pendItem && countdownLine(pendItem->id)) pendItem = nullptr;
    if (curItem && countdownLine(curItem->id)) { fire(curItem->grp); parts.clear(); pendPart.reset(); stopRec(); current.reset(); speaking = false; curItem = nullptr; gap = 0.3; }
  } else if (T == "scene") {
    if (e.purge) { timers.clear(); for (auto& q : queue) fire(q->grp); queue.clear(); if (curItem) { fire(curItem->grp); curItem->chain = nullptr; } }
    if (e.delay.value_or(0) != 0) later(*e.delay, [this, e, S] { onScene(e, *S); }, e.force); else onScene(e, sim);
  } else if (T == "order") {
    if (!e.ok) return;
    bool chased = false; for (auto* h : sim.hostilesOf(*pl)) if (h->target == pl && h->pos().distanceTo(pl->pos()) < 1500) chased = true;
    const Opt o = opt(1);
    if (e.order == "attack") { if (pl->target) chat(sim, "orderAttack", { "ACK-A01", "ACK-A02", "ACK-A03" }, o); else chat(sim, "orderAttackNoTarget", { "ACK-A05" }, o); }
    else if (e.order == "cover") { if (chased) chat(sim, "orderCoverChased", { "ACK-C02", "ACK-C04" }, o); else chat(sim, "orderCover", { "ACK-C01", "ACK-C03", "ACK-C05" }, o); }
    else if (e.order == "free") {
      if (sim.cine() || !sim.result.empty() || (sim.s2 && sim.s2->stage == "end")) return;      // 結尾階段與動畫中不回應自由攻擊命令
      if (!sim.hostilesOf(*pl).empty()) chat(sim, "orderFree", { "ACK-D01", "ACK-D02", "ACK-D03" }, o); else chat(sim, "orderFreeNoEnemy", { "ACK-D05" }, o);
    } else if (e.order == "special") { if (sim.wingSpecial) chat(sim, "orderSpecialOn", { "ACK-S01", "ACK-S02" }, o); else chat(sim, "orderSpecialOff", { "ACK-S03", "ACK-S04" }, o); }
  } else if (T == "launch") {
    if (e.owner->ground) { if (!sim.s2 && e.owner->faction == "enemy" && e.missile->target == pl) chat(sim, "samLaunch", { "GND-SAM" }, opt(1, "sam", 20)); return; }
    const bool radar = e.weapon->id == "4AAM" || e.weapon->id == "HVAA";       // 主動雷達導引 = Fox Three；紅外線 = Fox Two
    if (e.owner == pl) {
      if (e.missile->target) chat(sim, radar ? "foxPlayerRadar" : "foxPlayerIR", radar ? std::vector<std::string>{ "FOXP-J2-3", "FOXP-J3-3", "FOXP-J4-3" } : std::vector<std::string>{ "FOXP-J2-2", "FOXP-J3-2", "FOXP-J4-2" }, opt(3, "foxp", 5, CHATTER));
    } else if (e.owner->faction == "ally") {
      const Who w = wingWho(*e.owner);
      if (!w.empty()) {
        const std::vector<std::string> ids = w == "J2" ? std::vector<std::string>{ radar ? "FOXW-J2-3" : "FIR-04" } : w == "J3" ? std::vector<std::string>{ radar ? "FIR-05" : "FOXW-J3-2" } : radar ? std::vector<std::string>{ "FOXW-J4-3" } : std::vector<std::string>{ "ACT-A03", "FOXW-J4-2" };
        chat(sim, std::string("fox") + (w == "J2" ? "Bishop" : w == "J3" ? "King" : "Vesper") + (radar ? "Radar" : "IR"), ids, opt(4, "foxw" + w, 14, CHATTER));
      }
    } else if (e.owner->pilot == "TYRANT" && e.missile->target == pl) chat(sim, "tyrantFires", { "TYR-FIRE1", "TYR-FIRE2" }, opt(2, "tyfire", st ? 40 : 18));
    if (!st && e.owner->faction == "ally" && e.missile->target && isCerb(*e.missile->target) && mathRandom() < 0.5) plea(sim, *e.missile->target, true);      // 被飛彈追：向長機求救
  } else if (T == "damage") {
    Aircraft* const t = e.target; const double dmg = t->damagePct();
    if (!t->alive || !(e.amount.value_or(0) > 0)) return;      // 打不動的時候不要說「目標受損」
    if (t == pl) {
      hitT = time;
      queue.erase(std::remove_if(queue.begin(), queue.end(), [](const RadioItemPtr& q) { return q->id == "THR-12" || q->id == "THR-13" || q->id == "ACT-C05"; }), queue.end());      // 已經排進去的「躲開了／威脅解除」作廢
      if (dmg >= 75 && !flags["pcrit"]) { flags["pcrit"] = true; chat(sim, "playerCritical", { "FLT-08" }, opt(1)); if (e.source && e.source->pilot == "TYRANT") chat(sim, "tyrantPlayerCritical", { "TYR-PCRIT" }, opt(2)); }
      else if (dmg >= 45 && !flags["pheavy"]) { flags["pheavy"] = true; chat(sim, "playerHeavyDamage", { "FLT-01" }, opt(2)); }
      else chat(sim, "playerHit", { "PHIT-J2", "PHIT-J3", "PHIT-J4", "PHIT-AW" }, opt(2, "phit", e.cause == "GUN" ? 14 : 6));
    } else if (t->faction == "ally") {
      const Who w = wingWho(*t);
      if (!w.empty() && dmg >= 40 && !flags["wd" + w]) {
        flags["wd" + w] = true;
        chat(sim, w == "J2" ? "damagedBishop" : w == "J3" ? "damagedKing" : "damagedVesper", w == "J2" ? std::vector<std::string>{ "ALL-10", "ALL-12" } : w == "J3" ? std::vector<std::string>{ "ALL-13", "ALL-11" } : std::vector<std::string>{ "ALL-14" }, opt(3));
      }
    } else if (isCerb(*t) && dmg >= 30 && e.source && e.source->faction == "ally") { if (!st) plea(sim, *t); }      // 隊員中彈：向長機求救
    else if (t->pilot == "TYRANT") {
      if (dmg >= 60 && !flags["tyhurt"]) { flags["tyhurt"] = true; chat(sim, "tyrantHurt", { "TYR-HURT" }, opt(2)); }
      else if (e.source == pl) chat(sim, "tyrantHit", { "TYR-HIT1", "TYR-HIT2" }, opt(3, "tyhit", st ? 40 : 16));
    } else if (e.source == pl && e.cause != "GUN") chat(sim, e.part == "cockpit" ? "enemyHitCockpit" : "enemyHit", e.part == "cockpit" ? std::vector<std::string>{ "HIT-01", "HIT-03" } : std::vector<std::string>{ "HIT-02", "HIT-04", "HIT-05" }, opt(4, "hit", 12, 0.5, [t] { return t->alive; }));
  } else if (T == "destroyed") {
    Aircraft* const v = e.victim; Aircraft* const k = e.killer;
    if (v->swUnit) return;
    if (v->ground) {      // 地面與艦艇單位
      if (!sim.s2 && v->faction == "enemy" && k == pl) later(1.0, [this, S] { chat(*S, "killGround", { "GND-KILL1", "GND-KILL2", "GND-KILL3" }, opt(2, "gkill", 4)); });
      return;
    }
    if (v->faction == "enemy") {
      if (st && sim.story.muteKill().count(v->id)) return;      // 劇情已經替這次擊墜安排了台詞
      const bool cerb = isCerb(*v);
      later(1.5, [this, S, pl, v, k, st, cerb] {      // 擊墜訊息先單獨出現一下，無線電晚 1.5 秒才進來
        Sim& sim = *S;
        if (v->pilot == "TYRANT") { chatIds(k == pl ? "tyrantDeathByPlayer" : "tyrantDeathByOther", { k == pl ? "TYR-DEAD2" : "TYR-DEAD1" }, 0, std::string("TYRANT")); chat(sim, "killAce", { "KIL-10" }, opt(1)); return; }
        if (k == pl) {
          kills.push_back(time); kills.erase(std::remove_if(kills.begin(), kills.end(), [this](double t) { return !(time - t < 14); }), kills.end());
          if (kills.size() >= 3) chat(sim, "killTriple", { "KIL-09" }, opt(2));
          else if (kills.size() == 2 && chat(sim, "killDouble", { "KIL-08" }, opt(2, "kdouble", 60))) {}
          else if (v->ace) chat(sim, "killAce", { "KIL-10" }, opt(2, "kill", 3));
          else chat(sim, "kill", { "KIL-01", "KIL-02", "KIL-03", "KIL-04", "KIL-05" }, opt(2, "kill", 3));
        } else if (k && k->faction == "ally") {
          const Who w = wingWho(*k);
          if (!w.empty()) chat(sim, w == "J2" ? "killByBishop" : w == "J3" ? "killByKing" : "killByVesper", { w == "J2" ? "KIL-14" : w == "J3" ? "KIL-15" : "KIL-13" }, opt(3));
        }
        if (!st && cerb && tyrantAlive(sim) && mathRandom() < 0.7) chatIds("freeEscortDown", { "TYR-HEADFALLS" }, 2);      // 隊員被擊墜：暴君毫不在意
        const int onField = sim.enemiesOnField(), waves = int(sim.roster.waves.size());
        if (onField == 0 && sim.wave < waves) chat(sim, "waveCleared", { "KIL-16" }, opt(2));
        else if (sim.wave >= waves && onField > 0 && onField <= 2) chat(sim, "almostDone", { "MIS-09" }, opt(3, "almost", 999));
      });
    } else if (!v->isPlayer) later(1.2, [this, S, k] { chat(*S, "wingmanDown", { "ALL-15" }, opt(1)); if (k && k->pilot == "TYRANT") chat(*S, "tyrantKillsWingman", { "TYR-KILLW" }, opt(1)); });
  } else if (T == "wave") {
    if (st) return;
    const std::map<std::string, std::string> sub = { { "dir", std::string(1, char(std::toupper((unsigned char)(e.dirName.empty() ? 'n' : e.dirName[0])))) }, { "num", pad2(e.count) } };
    const bool ty = e.lead && e.lead->pilot == "TYRANT", last = e.last;
    const auto tyrant = [this, S] { chat(*S, "freeCerberusContact", { "AWX-CERB" }, opt(1)); chat(*S, "freeTyrantEnters", { "TYR-IN1", "TYR-IN2" }, opt(1)); };
    if (e.first) {      // 雷達接觸（方位）→ 架數 → 接戰指示 →（還有後續波次時）預期增援
      later(1.2, [this, S, sub, ty, tyrant] {
        chatIds("freeFirstContact", { "AWX-CONTACT-{dir}", "AWX-NUM-{num}", "AWX-ENGAGE" }, 0, std::nullopt, sub);
        if (S->roster.waves.size() > 1) chatIds("freeMoreWaves", { "AWX-REINF" }, 0);
        if (ty) tyrant();
      });
      return;
    }
    later(3 + mathRandom() * 2, [this, S, sub, ty, last, tyrant] {      // 新一波飛進戰場後，AWACS 隔 3～5 秒才發現並通報
      chatIds("freeNewWave", { "AWX-NEW-{dir}", "AWX-NUM-{num}" }, 1, std::nullopt, sub);
      if (ty) tyrant(); else { if (last) chat(*S, "freeLastWave", { "AWX-LAST" }, opt(2)); chat(*S, "freeNewWaveWing", { "DET-04", "DET-03", "DET-05" }, opt(3)); }
    });
  } else if (T == "missileEnd") {
    if (!e.missile->target && e.missile->owner->faction == "enemy" && e.missile->outcome == "decoyed") chat(sim, "enemyMissileDecoyed", { "ACT-C05" }, opt(4, "divert", 20, 0.5, [this] { return time - hitT > 4; }));
  } else if (T == "result") {
    // 勝負確定：清掉排隊中的一般台詞，只保留「遺言」這類一定要播的延遲台詞；正在講的這句講完就停
    queue.clear(); timers.erase(std::remove_if(timers.begin(), timers.end(), [](const Timer& x) { return !x.story; }), timers.end());
    if (curItem && !curItem->force) curItem->chain = nullptr;
    if (pendItem && !pendItem->force) pendItem = nullptr;
    if (st) return;
    const bool win = sim.result == "victory";
    later(5, [this, win] { if (win) chatIds("freeVictory", { "MIS-10", "MIS-11", "MIS-12" }, 0); else chatIds("freeDefeat", { "MIS-13", "MIS-14" }, 0); });
  }
}

// ------------------------------------------------------------------ 每幀：狀態型觸發與佇列播放
void Radio::update(double dt, Sim& sim) {
  if (paused) return;
  time += dt;
  if (!timers.empty()) {
    std::vector<Timer> due, rest; for (auto& x : timers) (x.at <= time ? due : rest).push_back(x);
    timers = rest; for (auto& x : due) x.fn();
  }
  Aircraft* const pl = sim.player; const auto* const s = &pl->state; Prev& P = prev;
  if (pl->alive && sim.result.empty()) {
    const bool st = sim.story.story(); const auto foes = sim.hostilesOf(*pl);
    if (!st && !flags["start"] && sim.time > 5) { flags["start"] = true; chatIds("freeOpening", { "AWX-OPEN" }, 0); }
    double near = 1e9; for (auto* h : foes) near = std::min(near, h->pos().distanceTo(pl->pos()));
    if (!st && !flags["engage"] && near < 9000) { flags["engage"] = true; chat(sim, "freeEngage", { "MIS-01", "DET-07" }, opt(1)); chat(sim, "freeWeaponsFree", { "MIS-03" }, opt(2)); }
    // 飛彈威脅：「往右閃」「往左閃」依飛彈相對玩家的方位，正後方或正前方來的改用不講方向的
    const double m = double(pl->incoming.size());
    if (m > 0 && P.missiles == 0) {
      P.missileT = time;
      if (m >= 2) chat(sim, "missileMulti", { "THR-06" }, opt(1, "msl", 9, std::nullopt, [pl] { return !pl->incoming.empty(); }));
      else {
        const std::string side0 = missileSide(*pl);
        Opt o = opt(1, "msl", 9, std::nullopt, [this, pl, side0] { return !pl->incoming.empty() && missileSide(*pl) == side0; });
        o.only = [side0](const std::string& id) { return begins(id, "THR-03") ? side0 == "L" : begins(id, "THR-04") ? side0 == "R" : side0 == "B"; };
        chat(sim, "missile", { "THR-05", "THR-04", "THR-03", "THR-09" }, o);
      }
    }
    if (m == 0 && P.missiles > 0 && time - P.missileT > 1.5 && time - hitT > 4) chat(sim, "missileEvaded", { "THR-12", "THR-13" }, opt(3, "mslclear", 12, 0.7, [this, pl] { return pl->incoming.empty() && time - hitT > 4; }));
    P.missiles = m;
    // 被咬尾／被鎖定
    std::vector<Aircraft*> chasers;
    for (auto* h : foes) if (!(h->cloakT > 0 && !h->bossPart) && h->target == pl && h->pos().distanceTo(pl->pos()) < 1300) { Vector3 d = h->pos(); d.sub(pl->pos()).normalize(); if (s->fwd.dot(d) < -0.4) chasers.push_back(h); }
    if (!chasers.empty() && !P.chased) {
      if (chasers[0]->pilot == "TYRANT") { if (!st) chat(sim, "freeTyrantOnSix", { "TYR-LK1", "TYR-LK2", "TYR-LK3" }, opt(2, "tylk", 22, std::nullopt, [this] { return prev.chased; })); }
      else chat(sim, chasers.size() >= 2 ? "onSixMulti" : "onSix", chasers.size() >= 2 ? std::vector<std::string>{ "THR-07" } : std::vector<std::string>{ "THR-01", "THR-02", "THR-10" }, opt(2, "six", 16, CHATTER, [this] { return prev.chased; }, true));
    }
    if (chasers.empty() && P.chased) chat(sim, "sixClear", { "ACT-C02", "ACT-C03" }, opt(4, "sixclear", 25, 0.6 * CHATTER, [this] { return !prev.chased && time - hitT > 4; }, true));
    P.chased = !chasers.empty();
    if (pl->lockedBy > 0 && P.locked == 0 && m == 0) chat(sim, "lockedOn", { "THR-08" }, opt(3, "spike", 20, std::nullopt, [pl] { return pl->lockedBy > 0; }));
    P.locked = pl->lockedBy;
    // 失速與恢復、High-G 掉速、漂亮的機動
    if (s->stalled && !P.stalled) chat(sim, "stall", { "FLT-03", "FLT-02" }, opt(2, "stall", 12, CHATTER, [s] { return bool(s->stalled); }));
    if (!s->stalled && P.stalled) chat(sim, "stallRecovered", { "FLT-10" }, opt(4, "recov", 20, CHATTER, [s] { return !s->stalled; }));
    P.stalled = s->stalled;
    if (s->highG && s->speed < pl->def->minControllableSpeed * 1.5) chat(sim, "highGBleed", { "FLT-06" }, opt(4, "bleed", 40, CHATTER));
    if (s->psm == PsmPhase::Active) chat(sim, "psm", { "FLT-07" }, opt(4, "psm", 45, CHATTER));
    if (pl->weapons->hasLock() && !flags["shot"]) { flags["shot"] = true; chat(sim, "playerLock", { "LCK-05", "LCK-06" }, opt(4, "shot", 40, std::nullopt, [pl] { return pl->weapons->hasLock(); })); }
    if (!pl->weapons->hasLock()) flags["shot"] = false;
    // 僚機被咬尾（第二關打 boss 的時候不講）
    if (!(sim.s2 && sim.s2->stage == "boss" && !sim.s2->sinking)) for (auto* w : sim.wingmen()) {
      if (!w->alive) continue;
      Sim* const S = &sim; const auto tailed = [S, w](double r) { if (!w->alive) return false; for (auto* h : S->hostilesOf(*w)) if (h->target == w && h->pos().distanceTo(w->pos()) < r) return true; return false; };
      const bool a = w->slot == "wing1", b = w->slot == "wing2";
      if (tailed(900)) chat(sim, a ? "tailedBishop" : b ? "tailedKing" : "tailedVesper", { a ? "ALL-01" : b ? "ALL-02" : "ALL-03" }, opt(4, "wch" + w->slot, 35, CHATTER, [tailed] { return tailed(1400); }, true));
    }
    // Cerberus 隊員被玩家咬住：向長機求救
    if (!st && pl->target && isCerb(*pl->target) && pl->target->pos().distanceTo(pl->pos()) < 1100 && pl->weapons->hasLock() && mathRandom() < 0.02) plea(sim, *pl->target);
    // 暴君的挑釁：「三個頭，一個意志」只在三架護衛都還活著時才能選（存活數含 Tyrant = 4）
    Aircraft* ty = nullptr; for (auto* x : sim.enemies()) if (x->active() && x->pilot == "TYRANT") { ty = x; break; }
    if (ty && ty->target == pl) {
      const bool full = sim.story.cerberusAlive() >= 4; Opt o = opt(5, "tytaunt", 38, 0.01); o.only = [full](const std::string& id) { return full || !begins(id, "TYR-TAUNT3"); };
      if (chat(sim, "tyrantTaunt", { "TYR-TAUNT1", "TYR-TAUNT2", "TYR-TAUNT3", "TYR-EVADE" }, o)) for (auto& q : queue) if (begins(q->id, "TYR-TAUNT3")) { Sim* const S = &sim; q->ok = [S] { return S->story.cerberusAlive() >= 4; }; break; }      // 排隊中護衛被擊落：這句作廢
    }
    if (std::max(std::fabs(pl->pos().x), std::fabs(pl->pos().z)) > arenaLimits(sim.wideArea).soft) chat(sim, "outOfArea", { "AWX-OUT" }, opt(1, "out", 12));      // 離開作戰區
    // 地面火力與艦隊 ECM
    if (!sim.s2) for (auto* x : sim.ground) { const GroundUnit* g = x->asGround(); if (g && g->kind == "aagun" && g->active() && g->target == pl && g->burst > 0) { chat(sim, "flak", { "GND-AA" }, opt(3, "flak", 45)); break; } }
    if (!flags["ecm"] && sim.time > 20 && sim.inEcm(pl->pos())) { flags["ecm"] = true; chat(sim, "fleetEcm", { "SHIP-ECM" }, opt(3)); }
  }
  pump(dt, &sim);
}

std::optional<Radio::Current> Radio::portraitCue() {
  if (current) { held = current; return current; }
  if (!held) return std::nullopt;
  const std::string next = pendPart ? pendPart->w : pendItem ? pendItem->line.w : !queue.empty() ? queue[0]->line.w : "";
  if (next == held->who) return held;
  held.reset(); return std::nullopt;
}
void Radio::fire(const std::shared_ptr<RadioItem::Grp>& g) { if (g && !g->fired) { g->fired = true; g->fn(); } }

void Radio::pump(double dt, Sim* sim) {
  // 一次只有一個人講話。有語音時，字幕一直留到語音真的念完才換下一段
  if (current) {
    bool done;
    if (speaking) {
      const bool active = rec && !ended; const double el = time - speakT;
      if (ended) done = el >= (started ? std::max(0.9, est * 0.5) : est);
      else if (started || active) done = el > est * 2.5 + 8;
      else done = el > est;
    } else done = time > current->until;
    if (done) {
      const Who w = current->who; const std::string name = current->name;
      speaking = false; stopRec();
      if (parts.empty() && curItem && curItem->onDone) { const auto f = curItem->onDone; curItem->onDone = nullptr; f(); }
      // 停頓：同一句的下一段 0.3 秒；對話中換人 0.8 秒；不相干的下一句 1 秒
      if (!parts.empty()) { current.reset(); pendT = time + 0.3; pendPart = PendPart{ w, name }; }
      else if (curItem && curItem->chain) {
        RadioItemPtr nx = curItem->chain;
        while (nx && sim && ((nx->story && !nx->force && !alive(*sim, nx->line.w)) || (nx->ok && !nx->ok()))) nx = nx->chain;      // 輪到的人剛好陣亡就跳過
        if (nx) for (size_t j = 0; j < queue.size(); j++) if (queue[j]->jump) { const RadioItemPtr ji = queue[j]; queue.erase(queue.begin() + long(j)); ji->jump = false; ji->chain = nx; nx = ji; break; }      // 插隊的台詞：先講它，再接回原本的對話
        if (nx) { current.reset(); pendT = time + (nx->line.w == w ? 0.45 : 0.8); pendItem = nx; }
        else { fire(curItem->grp); current.reset(); curItem = nullptr; gap = 1.0; }
      } else { if (curItem) fire(curItem->grp); current.reset(); curItem = nullptr; gap = 1.0; }
    }
  }
  // 演出指定先不說話的角色：輪到他們就等到演出結束；震盪束倒數期間只有警告系統說話
  const auto quiet = [&](const std::string& w) {
    if (w.empty() || !sim) return false;
    if (sim->cine()) for (auto& h : sim->cine()->hold) if (h == w) return true;
    return w != "WN" && sim->s2 && sim->s2->countdown && !sim->s2->cdDone;
  };
  if (!current && (pendPart || pendItem)) {
    if (pendItem && !pendPart && quiet(pendItem->line.w)) { pendT = std::max(pendT, time + 0.8); return; }
    if (time >= pendT) {
      const auto pp = pendPart; const auto pi = pendItem; pendPart.reset(); pendItem = nullptr;
      if (pp) speakPart(pp->w, pp->name); else speak(sim, pi);
    }
    return;
  }
  gap -= dt;
  if (current || gap > 0 || queue.empty()) return;
  { std::vector<RadioItemPtr> keep; const auto all = queue;      // 劇情核心台詞會等；其餘錯過時機就不播
    for (auto& q : all) if (q->keep || time - q->t < (q->story ? (q->pr <= 1 ? 45 : 8) : q->pr <= 1 ? 14 : 6)) keep.push_back(q); else fire(q->grp);
    queue = keep; }
  if (queue.empty()) return;
  std::stable_sort(queue.begin(), queue.end(), [](const RadioItemPtr& a, const RadioItemPtr& b) {
    const auto key = [](const RadioItemPtr& x) { return std::make_tuple(x->line.w == "WN" ? 0 : 1, x->jump ? 0 : 1, x->story ? 0 : 1, x->pr, x->t); };
    return key(a) < key(b);
  });
  if (quiet(queue[0]->line.w)) { queue[0]->t = time; return; }      // 排在最前面的人先不講（不會因為等太久被丟掉）
  // 輪到時再確認一次：狀況已經結束、或說話的人已經不在了 → 這句（連同接在後面的回應）直接丟掉
  RadioItemPtr it;
  while (!queue.empty()) {
    it = queue.front(); queue.erase(queue.begin());
    if ((it->ok && !it->ok()) || (sim && !it->force && !alive(*sim, it->line.w))) { fire(it->grp); it = nullptr; continue; }
    break;
  }
  if (it) speak(sim, it);
}

// ------------------------------------------------------------------ Cerberus 隊員與暴君的對話
std::string Radio::missileSide(const Aircraft& pl) {
  const Missile* best = nullptr; double bd = 1e18;
  for (const auto* m : pl.incoming) { if (!m) continue; const double d = m->pos.distanceToSquared(pl.pos()); if (d < bd) { bd = d; best = m; } }
  if (!best) return "";
  const Vector3& f = pl.state.fwd; const double dx = best->pos.x - pl.pos().x, dz = best->pos.z - pl.pos().z; double fl = hypot2(f.x, f.z), dl = hypot2(dx, dz); if (fl == 0) fl = 1; if (dl == 0) dl = 1;
  const double side = (f.x * dz - f.z * dx) / (fl * dl);      // > 0：飛彈在右邊；前後 30° 以內不分左右
  return std::fabs(side) < 0.5 ? "B" : side > 0 ? "R" : "L";
}
bool Radio::isCerb(const Aircraft& a) { return a.faction == "enemy" && a.pilot != "TYRANT" && begins(a.callsign, "CERBERUS"); }
bool Radio::tyrantAlive(Sim& sim) { for (auto* e : sim.enemies()) if (e->active() && e->pilot == "TYRANT") return true; return false; }
void Radio::plea(Sim& sim, Aircraft& member, bool missile) {
  if (disabled(chatter("freePleas"))) return;
  if (!member.alive || !tyrantAlive(sim) || cool(cd, "cbplea") > time) return;
  std::vector<int> pool; const auto& all = CERB_PLEAS();
  for (int n = 1; n <= int(all.size()); n++) if (all[size_t(n - 1)].missile == missile && cool(cd, "plea:" + std::to_string(n)) < time) pool.push_back(n);
  if (pool.empty()) return;
  const std::string n = std::to_string(pool[size_t(std::floor(mathRandom() * double(pool.size())))]);
  cd["cbplea"] = time + 26; cd["plea:" + n] = time + 120;
  const std::string rid = mathRandom() < sim.story.assistChance() && sim.story.assist(member) ? "TYR-ASSIST" : "TYR-REPLY" + n;      // 機率：Tyrant 出手幫這一次
  Aircraft* const mb = &member; const auto ok = [mb] { return mb->active(); };      // 還沒輪到，隊員就被擊落了：不播
  auto reply = std::make_shared<RadioItem>(); reply->id = rid; reply->line = lineOf(rid); reply->pr = 2; reply->t = time; reply->ok = ok;
  auto q = std::make_shared<RadioItem>(); q->id = "CB-PLEA" + n; q->line = lineOf(q->id); q->pr = 2; q->t = time; q->name = member.callsign; q->chain = reply; q->ok = ok;
  queue.push_back(q);
}

} // namespace sim
} // namespace azr
