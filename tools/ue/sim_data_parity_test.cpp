// UE5 移植（邏輯第一階段）：資料表與資料層小函式的比對（網頁版 vs C++）
//   1. data_golden.json：網頁版實際生效的表（JSON）↔ C++ 的表轉回 JSON，逐欄比對（數值要完全相同）
//   2. data_logic_golden.json：sanitizeRoster、mission2Waves、relativeStats… 的輸出
//   比對規則：網頁版的 null／false 和 C++ 沒寫這個鍵視為相同（C++ 用 std::optional 空、bool false 表示「沒有」）
// 用法：見 ue/Source/AzureRequiem/Sim/PORTING.md
#include "../../ue/Source/AzureRequiem/Sim/AzrSimData.h"
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>

using namespace azr;
using namespace azr::sim;
using json::Value;

static int g_fail = 0, g_checked = 0;
static void fail(const std::string& path, const std::string& why) { if (g_fail < 40) std::printf("  不符 %s：%s\n", path.c_str(), why.c_str()); g_fail++; }
static bool absentLike(const Value& v) { return v.isNull() || (v.isBool() && !v.asBool()); }
static void cmp(const Value& g, const Value& c, const std::string& path) {
  if (g.isNumber() && c.isNumber()) {
    g_checked++;
    const double a = g.asNumber(), b = c.asNumber();
    if (!(a == b || (a != a && b != b))) fail(path, "網頁版 " + json::numberToString(a) + "，C++ " + json::numberToString(b));
    return;
  }
  if (g.type() != c.type()) { if (absentLike(g) && absentLike(c)) return; fail(path, "型別不同：網頁版 " + g.dump().substr(0, 80) + "，C++ " + c.dump().substr(0, 80)); return; }
  if (g.isString()) { g_checked++; if (g.asString() != c.asString()) fail(path, "網頁版 \"" + g.asString() + "\"，C++ \"" + c.asString() + "\""); return; }
  if (g.isBool()) { g_checked++; if (g.asBool() != c.asBool()) fail(path, "布林不同"); return; }
  if (g.isArray()) {
    if (g.size() != c.size()) { fail(path, "長度 " + std::to_string(g.size()) + " vs " + std::to_string(c.size())); return; }
    for (size_t i = 0; i < g.size(); i++) cmp(g[i], c[i], path + "[" + std::to_string(i) + "]");
    return;
  }
  if (g.isObject()) {
    for (const auto& k : g.asObject().keys()) { const Value& gv = g[k]; if (!c.asObject().has(k)) { if (!absentLike(gv)) fail(path + "." + k, "C++ 沒有這個欄位（網頁版 " + gv.dump().substr(0, 60) + "）"); continue; } cmp(gv, c[k], path + "." + k); }
    for (const auto& k : c.asObject().keys()) if (!g.asObject().has(k) && !absentLike(c[k])) fail(path + "." + k, "網頁版沒有這個欄位（C++ " + c[k].dump().substr(0, 60) + "）");
  }
}
template <class M> static Value mapJson(const M& m) { json::Object o; for (auto& kv : m) o[std::to_string(kv.first)] = toJson(kv.second); return Value(o); }
template <class T> static Value mapJsonS(const std::map<std::string, T>& m) { json::Object o; for (auto& kv : m) o[kv.first] = toJson(kv.second); return Value(o); }
static Value vec3(const Vec3a& v) { return Value(json::Array{Value(v[0]), Value(v[1]), Value(v[2])}); }

int main(int argc, char** argv) {
  if (argc < 2) { std::printf("用法：sim_data_parity_test <export-sim-data 的輸出資料夾>\n"); return 2; }
  const std::string dir = argv[1];
  const Value G = json::parseFile(dir + "/data_golden.json");
  const Value LG = json::parseFile(dir + "/data_logic_golden.json");

  // ---- 1. 表
  { json::Array a; for (auto* d : AIRCRAFT_LIST()) a.push_back(toJson(*d)); cmp(G["aircraft"], Value(a), "AIRCRAFT"); }
  cmp(G["uavDef"], toJson(UAV_DEF()), "UAV_DEF");
  cmp(G["ravenDef"], toJson(RAVEN_DEF()), "RAVEN_DEF");
  { json::Object o; for (auto& kv : AIRCRAFT_ALIAS()) o[kv.first] = kv.second; cmp(G["aircraftAlias"], Value(o), "AIRCRAFT_ALIAS"); }
  { json::Array a; for (auto* d : WEAPONS_LIST()) a.push_back(toJson(*d)); cmp(G["weapons"], Value(a), "WEAPONS"); }
  cmp(G["gun"], toJson(GUN()), "GUN");
  cmp(G["flare"], toJson(FLARE()), "FLARE");
  { json::Object o; for (auto& kv : HIT_ZONES()) o[kv.first] = kv.second; cmp(G["hitZones"], Value(o), "HIT_ZONES"); }
  cmp(G["common"], toJson(COMMON()), "COMMON");
  cmp(G["ground"], toJson(GROUND()), "GROUND");
  cmp(G["airBlast"], mapJsonS(AIR_BLAST()), "AIR_BLAST");
  cmp(G["airBlastDefault"], toJson(AIR_BLAST_DEFAULT()), "AIR_BLAST_DEFAULT");
  cmp(G["groundBlast"], mapJsonS(GROUND_BLAST()), "GROUND_BLAST");
  cmp(G["enemyStyles"], mapJsonS(ENEMY_STYLES()), "ENEMY_STYLES");
  cmp(G["wingmanStyles"], mapJsonS(WINGMAN_STYLES()), "WINGMAN_STYLES");
  cmp(G["skills"], mapJson(SKILLS()), "SKILLS");
  cmp(G["tyrantSkill"], toJson(TYRANT_SKILL()), "TYRANT_SKILL");
  cmp(G["difficulties"], mapJsonS(DIFFICULTIES()), "DIFFICULTIES");
  cmp(G["aiGroups"], mapJsonS(AI_GROUPS()), "AI_GROUPS");
  { // Object.keys 順序（迭代順序影響 AI 與亂數呼叫順序）
    json::Array a; for (auto& k : ENEMY_STYLE_ORDER()) a.push_back(Value(k));
    json::Array b; for (auto& k : G["enemyStyles"].asObject().keys()) b.push_back(Value(k));
    cmp(Value(b), Value(a), "ENEMY_STYLES 順序");
    json::Array c; for (auto& k : AI_GROUP_ORDER()) c.push_back(Value(k));
    json::Array d; for (auto& k : G["aiGroups"].asObject().keys()) d.push_back(Value(k));
    cmp(Value(d), Value(c), "AI_GROUPS 順序");
  }
  cmp(G["defaultRoster"], toJson(defaultRoster()), "defaultRoster()");
  { // 原始的 default-roster.json 沒寫 mission（= 'D01'）；C++ 的 MissionSettings.mission 預設就是 "D01"，語意相同
    Value c = toJson(rawDefaultRoster());
    if (!G["rawDefaultRoster"]["settings"].asObject().has("mission") && c["settings"]["mission"].asString() == "D01") c.at("settings").asObject().erase("mission");
    cmp(G["rawDefaultRoster"], c, "default-roster.json");
  }
  {
    json::Object o;
    for (auto& kv : MISSION_ENV()) {
      json::Object e; e["weather"] = kv.second.weather; e["hour"] = kv.second.hour; e["label"] = kv.second.label;
      json::Array r; for (double h : {0.0, 5.0, 5.75, 12.0, 17.99, 18.0, 23.0}) r.push_back(Value(kv.second.secPerHour(h))); e["rate"] = Value(r);
      o[kv.first] = Value(e);
    }
    cmp(G["missionEnv"], Value(o), "MISSION_ENV");
  }
  cmp(G["swSpecs"], mapJsonS(SW_SPECS()), "SW_SPECS");
  { json::Array a; for (auto& k : SW_IDS()) a.push_back(Value(k)); cmp(G["swIds"], Value(a), "SW_IDS"); }
  cmp(G["stingray"], toJson(STINGRAY()), "STINGRAY");
  { json::Array a; for (auto& p : STINGRAY_PARTS()) a.push_back(toJson(p)); cmp(G["stingrayParts"], Value(a), "STINGRAY_PARTS"); }
  { json::Array a; for (auto& h : STINGRAY_HULL()) a.push_back(Value(json::Array{Value(h[0]), Value(h[1]), Value(h[2]), Value(h[3])})); cmp(G["stingrayHull"], Value(a), "STINGRAY_HULL"); }
  cmp(G["stingrayNose"], vec3(STINGRAY_NOSE()), "STINGRAY_NOSE");
  { json::Array a; for (auto& p : STINGRAY_PRONGS()) a.push_back(vec3(p)); cmp(G["stingrayProngs"], Value(a), "STINGRAY_PRONGS"); }
  { json::Object o; o["scale"] = STINGRAY_MODEL().scale; o["center"] = vec3(STINGRAY_MODEL().center); cmp(G["stingrayModel"], Value(o), "STINGRAY_MODEL"); }
  { json::Object o; o["scale"] = UAV_MODEL().scale; cmp(G["uavModel"], Value(o), "UAV_MODEL"); }
  cmp(G["shockOriginClearance"], Value(SHOCK_ORIGIN_CLEARANCE()), "SHOCK_ORIGIN_CLEARANCE");
  const int tableChecked = g_checked, tableFail = g_fail;
  std::printf("資料表：比對 %d 個值，不符 %d\n", tableChecked, tableFail);

  // ---- 2. 小函式
  {
    json::Array a;
    for (auto* d : AIRCRAFT_LIST()) { json::Array r; for (auto& s : relativeStats(*d)) { json::Object o; o["key"] = s.key; o["v"] = s.v; r.push_back(Value(o)); } a.push_back(Value(r)); }
    cmp(LG["relativeStats"], Value(a), "relativeStats");
  }
  for (const auto& r : LG["blastImpulse"].asArray()) cmp(r[1], Value(blastImpulse(r[0].asNumber())), "blastImpulse(" + r[0].toString() + ")");
  for (const auto& r : LG["weaponLabel"].asArray()) { std::optional<std::string> id; if (r[0].isString()) id = r[0].asString(); cmp(r[1], Value(weaponLabel(id)), "weaponLabel(" + r[0].toString() + ")"); }
  for (const auto& r : LG["enemyCallsign"].asArray()) cmp(r[2], Value(enemyCallsign(int(r[0].asNumber()), int(r[1].asNumber()))), "enemyCallsign");
  cmp(LG["newEnemyUnit"], toJson(newEnemyUnit()), "newEnemyUnit()");
  { json::Array a; for (auto& w : mission2Waves()) { json::Array us; for (auto& u : w.units) us.push_back(toJson(u)); json::Object o; o["units"] = Value(us); a.push_back(Value(o)); } cmp(LG["mission2Waves"], Value(a), "mission2Waves()"); }
  for (const auto& r : LG["missionKey"].asArray()) {
    MissionSettings st; const Value& s = r[0];
    st.mission = s["mission"].isString() ? s["mission"].asString() : ""; st.d03Mission = s["d03Mission"].truthy();
    cmp(r[1], Value(missionKey(st)), "missionKey(" + s.dump() + ")");
  }
  cmp(LG["sanitize"][0], toJson(sanitizeRoster(rosterFromJson(G["defaultRoster"]))), "sanitizeRoster(預設)");
  cmp(LG["sanitize"][1], toJson(sanitizeRoster(rosterFromJson(LG["sanitizeInput"]))), "sanitizeRoster(亂改過)");
  std::printf("小函式：比對 %d 個值，不符 %d\n", g_checked - tableChecked, g_fail - tableFail);
  std::printf(g_fail ? "結果：不通過\n" : "結果：全部通過\n");
  return g_fail ? 1 : 0;
}
