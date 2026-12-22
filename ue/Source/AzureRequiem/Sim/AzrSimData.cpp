// 資料表（src/data/*.ts）的存放、存取與小函式；數值來自 AzrSimData.generated.h（由 tools/ue/export-sim-data.ts 產生）
#include "AzrSimData.h"
#if defined(_MSC_VER)
#pragma warning(push)
#pragma warning(disable : 4125)      // 產生的中文字串是滿 3 位的八進位跳脫，後面接數字不會被併進去；UE 把這個警告當錯誤
#endif
#include "AzrSimData.generated.h"
#if defined(_MSC_VER)
#pragma warning(pop)
#endif
#include "AzrSimMath.h"
#include <algorithm>
#include <cmath>
#include <stdexcept>

namespace azr {
namespace sim {

namespace {
struct Store {
  bool ready = false;
  std::vector<std::unique_ptr<AircraftDefinition>> aircraft;
  std::vector<AircraftDefinition*> aircraftList;
  std::vector<std::unique_ptr<WeaponDefinition>> weapons;
  std::vector<WeaponDefinition*> weaponList;
  std::map<std::string, std::string> alias;
  GunDef gun; FlareDef flare; std::map<std::string, double> hitZones;
  CommonParams common{}; GroundParams ground;
  std::map<std::string, AirBlast> airBlast; AirBlast airBlastDefault; std::map<std::string, GroundBlast> groundBlast;
  std::map<std::string, AIStyle> enemyStyles; std::vector<std::string> enemyOrder;
  std::map<std::string, WingmanStyle> wingStyles; std::vector<std::string> wingOrder;
  std::map<int, SkillLevel> skills; SkillLevel tyrantSkill;
  std::map<std::string, DifficultyDef> difficulties;
  std::map<std::string, AIGroup> aiGroups; std::vector<std::string> aiGroupOrder;
  MissionRoster defaultRoster, rawDefaultRoster;
  std::map<std::string, MissionEnv> missionEnv;
  std::map<std::string, SWSpec> swSpecs; std::vector<std::string> swIds;
  StingrayParams stingray; std::vector<PartSpec> parts; std::vector<std::array<double, 4>> hull; Vec3a nose{}; std::vector<Vec3a> prongs;
  StingrayModel model; UavModel uavModel; double shockClear = 0;
  AircraftDefinition uav, raven;
  bool unlockAll = false;
};
Store& S() { static Store s; return s; }
Store& R() { InitSimData(); return S(); }
} // namespace

void ResetSimData() {
  Store& s = S();
  gen::aircraft(s.aircraft);
  s.aircraftList.clear(); for (auto& p : s.aircraft) s.aircraftList.push_back(p.get());
  gen::weapons(s.weapons);
  s.weaponList.clear(); for (auto& p : s.weapons) s.weaponList.push_back(p.get());
  gen::aircraftAlias(s.alias);
  gen::gun(s.gun); gen::flare(s.flare); gen::hitZones(s.hitZones);
  gen::common(s.common); gen::ground(s.ground);
  gen::airBlast(s.airBlast, s.airBlastDefault); gen::groundBlast(s.groundBlast);
  gen::enemyStyles(s.enemyStyles, s.enemyOrder); gen::wingmanStyles(s.wingStyles, s.wingOrder);
  gen::skills(s.skills, s.tyrantSkill); gen::difficulties(s.difficulties); gen::aiGroups(s.aiGroups, s.aiGroupOrder);
  gen::defaultRoster(s.defaultRoster); gen::rawDefaultRoster(s.rawDefaultRoster); gen::missionEnv(s.missionEnv);
  gen::swSpecs(s.swSpecs); s.swIds = gen::swIds();
  gen::stingray(s.stingray); gen::stingrayParts(s.parts); gen::stingrayGeom(s.hull, s.nose, s.prongs, s.model, s.uavModel, s.shockClear);
  gen::uavDef(s.uav); gen::ravenDef(s.raven);
  s.ready = true;
}
void InitSimData() { if (!S().ready) ResetSimData(); }

// ------------------------------------------------------------------ aircraft
bool AircraftDefinition::hasFactionAvailability(const std::string& f) const { return std::find(factionAvailability.begin(), factionAvailability.end(), f) != factionAvailability.end(); }
std::vector<AircraftDefinition*>& AIRCRAFT_LIST() { return R().aircraftList; }
AircraftDefinition* AIRCRAFT(const std::string& id) { for (auto* d : R().aircraftList) if (d->id == id) return d; return nullptr; }
const std::map<std::string, std::string>& AIRCRAFT_ALIAS() { return R().alias; }
AircraftDefinition& AircraftRegistry::get(const std::string& id) { AircraftDefinition* d = AIRCRAFT(id); if (!d) throw std::runtime_error("未知機種: " + id); return *d; }
bool AircraftRegistry::has(const std::string& id) { return AIRCRAFT(id) != nullptr; }
bool& AircraftRegistry::unlockAll() { return R().unlockAll; }
std::vector<AircraftDefinition*> AircraftRegistry::listFor(const Faction& f) {
  std::vector<AircraftDefinition*> o;
  for (auto* d : R().aircraftList) if (d->hasFactionAvailability(f) || (f == "ally" && R().unlockAll)) o.push_back(d);
  return o;
}
std::vector<AircraftDefinition*>& AircraftRegistry::all() { return R().aircraftList; }
std::vector<RelativeStat> relativeStats(const AircraftDefinition& d) {
  const auto& all = AircraftRegistry::all();
  auto n = [&](double (*f)(const AircraftDefinition&)) {
    double lo = INFINITY, hi = -INFINITY;
    for (auto* a : all) { const double v = f(*a); lo = std::min(lo, v); hi = std::max(hi, v); }
    return 0.25 + 0.75 * ((f(d) - lo) / std::max(1e-6, hi - lo));
  };
  return {
    {"極速", n([](const AircraftDefinition& a) { return a.maxSpeed; })},
    {"加速", n([](const AircraftDefinition& a) { return a.afterburnerThrust; })},
    {"俯仰", n([](const AircraftDefinition& a) { return a.pitchRate * a.highGMultiplier; })},
    {"滾轉", n([](const AircraftDefinition& a) { return a.rollRate; })},
    {"低速", n([](const AircraftDefinition& a) { return a.lowSpeedHandling - a.minControllableSpeed / 400; })},
    {"續能", n([](const AircraftDefinition& a) { return -a.energyBleed; })},
    {"耐久", n([](const AircraftDefinition& a) { return a.maxHP; })},
    {"感測", n([](const AircraftDefinition& a) { return a.sensor.lockRangeMul - a.sensor.lockTimeMul; })},
  };
}

// ------------------------------------------------------------------ weapons
std::vector<WeaponDefinition*>& WEAPONS_LIST() { return R().weaponList; }
WeaponDefinition* WEAPONS(const std::string& id) { for (auto* d : R().weaponList) if (d->id == id) return d; return nullptr; }
GunDef& GUN() { return R().gun; }
FlareDef& FLARE() { return R().flare; }
std::string weaponLabel(const std::optional<std::string>& id) { if (id && !id->empty()) if (WeaponDefinition* w = WEAPONS(*id)) return w->label; return "— 不掛載"; }
std::map<std::string, double>& HIT_ZONES() { return R().hitZones; }
const std::map<std::string, std::string>& HIT_ZONE_LABEL() {
  static const std::map<std::string, std::string> m = {{"cockpit", "COCKPIT"}, {"fuselage", "FUSELAGE"}, {"wing", "WING"}, {"tail", "TAIL"}, {"prox", "PROXIMITY"}, {"burst", "BURST"}};
  return m;
}
CommonParams& COMMON() { return R().common; }
GroundWeaponParams& GroundParams::byKind(const std::string& kind) { return kind == "sam" ? sam : kind == "ship" ? static_cast<GroundWeaponParams&>(ship) : aagun; }
GroundParams& GROUND() { return R().ground; }
double blastImpulse(double d) { return 60000 * jsm::pow(1000 / (std::max(0.0, d) + 1000), 1.6); }
std::map<std::string, AirBlast>& AIR_BLAST() { return R().airBlast; }
AirBlast& AIR_BLAST_DEFAULT() { return R().airBlastDefault; }
std::map<std::string, GroundBlast>& GROUND_BLAST() { return R().groundBlast; }

// ------------------------------------------------------------------ AI
std::map<std::string, AIStyle>& ENEMY_STYLES() { return R().enemyStyles; }
std::vector<std::string>& ENEMY_STYLE_ORDER() { return R().enemyOrder; }
std::map<std::string, WingmanStyle>& WINGMAN_STYLES() { return R().wingStyles; }
std::vector<std::string>& WINGMAN_STYLE_ORDER() { return R().wingOrder; }
std::map<int, SkillLevel>& SKILLS() { return R().skills; }
SkillLevel& TYRANT_SKILL() { return R().tyrantSkill; }
std::map<std::string, DifficultyDef>& DIFFICULTIES() { return R().difficulties; }
std::map<std::string, AIGroup>& AI_GROUPS() { return R().aiGroups; }
std::vector<std::string>& AI_GROUP_ORDER() { return R().aiGroupOrder; }

// ------------------------------------------------------------------ roster
const std::vector<std::string>& SQUADRONS() {
  static const std::vector<std::string> v = {"BANDIT", "CERBERUS", "HYDRA", "CHIMERA", "BASILISK", "WYVERN", "GORGON", "MANTICORE", "KRAKEN", "GRIFFON",
    "PHANTOM", "FENRIR", "LEVIATHAN", "TALON", "VIPER", "SCYTHE", "ONYX", "RAVEN", "SPECTER", "OBLIVION"};
  return v;
}
const std::map<std::string, std::string>& PAINTS() { static const std::map<std::string, std::string> m = {{"default", "標準塗裝"}, {"red", "紅色特別塗裝"}, {"black", "黑色特別塗裝"}}; return m; }
double MissionEnv::secPerHour(double h) const {
  if (id == "D03" || id == "D03M") return h >= 18 || h < 5.75 ? 30 : 120;      // d03Rate
  return id == "D02" ? 600 : 120;
}
const std::map<std::string, MissionEnv>& MISSION_ENV() { return R().missionEnv; }
const std::map<std::string, std::string>& WEATHERS() { static const std::map<std::string, std::string> m = {{"clear", "晴朗"}, {"cloudy", "多雲"}, {"dusk", "黃昏"}, {"storm", "陰雨"}}; return m; }
const std::vector<double>& START_DISTANCES() { static const std::vector<double> v = {12, 18, 25, 35}; return v; }
const std::vector<double>& ALTITUDES() { static const std::vector<double> v = {2500, 4000, 6000, 8000}; return v; }
MissionRoster defaultRoster() { return R().defaultRoster; }
const MissionRoster& rawDefaultRoster() { return R().rawDefaultRoster; }
UnitLoadout newEnemyUnit() {
  UnitLoadout u; u.slot = ""; u.callsign = ""; u.pilot = std::string(); u.paint = std::string("default"); u.aircraft = "Su-30"; u.std = "MSL";
  u.sp1 = std::string("4AAM"); u.sp2.reset(); u.aiStyle = "balanced"; u.difficulty = 0; u.ace = false; u.tgt = true;
  return u;
}
namespace {
std::string pad2(int n) { std::string s = std::to_string(n); return s.size() < 2 ? "0" + s : s; }
bool contains(const std::vector<std::string>& v, const std::string& s) { return std::find(v.begin(), v.end(), s) != v.end(); }
std::string upper(const std::string& s) { std::string o = s; for (auto& c : o) if (c >= 'a' && c <= 'z') c = char(c - 32); return o; }
bool isTyrant(const UnitLoadout& u) { return upper(u.pilot.value_or("")) == "TYRANT"; }
} // namespace
std::string enemyCallsign(int wave, int i) {
  const auto& sq = SQUADRONS();
  return wave == 0 ? "BANDIT " + pad2(i + 1) : sq[size_t(wave) % sq.size()] + " " + std::to_string(i + 1);
}

UnitLoadout sanitizeUnit(const UnitLoadout& u, const Faction& faction, const UnitLoadout& fallback) {
  // { ...fallback, ...u, slot: fallback.slot, callsign: fallback.callsign }：u 有寫的欄位蓋過 fallback（sp1、sp2 視為一定有寫，null 也算）
  UnitLoadout out = u;
  out.slot = fallback.slot; out.callsign = fallback.callsign;
  if (!out.difficulty) out.difficulty = fallback.difficulty;
  if (!out.tgt) out.tgt = fallback.tgt;
  if (!out.pilot) out.pilot = fallback.pilot;
  if (!out.paint) out.paint = fallback.paint;
  if (!out.skill) out.skill = fallback.skill;
  if (!out.hpMul) out.hpMul = fallback.hpMul;
  if (!out.aggression) out.aggression = fallback.aggression;
  if (!out.accuracy) out.accuracy = fallback.accuracy;
  if (!out.evasion) out.evasion = fallback.evasion;
  { auto it = AIRCRAFT_ALIAS().find(out.aircraft); if (it != AIRCRAFT_ALIAS().end()) out.aircraft = it->second; }
  if (faction == "ally") out.pilot = fallback.pilot.value_or("");
  else {
    // String(pilot || '').toUpperCase().replace(/[^A-Z0-9 \-]/g, '').slice(0, 14)（只處理 ASCII；非 ASCII 字元在網頁版也會被濾掉）
    std::string p, src = upper(out.pilot.value_or(""));
    for (char c : src) if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == ' ' || c == '-') p += c;
    out.pilot = p.substr(0, 14);
  }
  if (!PAINTS().count(out.paint.value_or(""))) out.paint = fallback.paint && !fallback.paint->empty() ? *fallback.paint : std::string("default");
  {
    bool ok = false; for (auto* d : AircraftRegistry::listFor(faction)) if (d->id == out.aircraft) ok = true;
    if (!ok) out.aircraft = fallback.aircraft;
  }
  const AircraftDefinition& def = AircraftRegistry::get(out.aircraft);
  if (!contains(def.standardMissiles.allowed, out.std)) out.std = def.standardMissiles.allowed[0];
  const auto& sp = def.specialWeaponSlots.allowed;
  if (out.sp1 && !out.sp1->empty() && (!contains(sp, *out.sp1) || !WEAPONS(*out.sp1))) out.sp1.reset();
  if (out.sp2 && !out.sp2->empty() && (!contains(sp, *out.sp2) || !WEAPONS(*out.sp2))) out.sp2.reset();
  if (out.sp1 && !out.sp1->empty() && out.sp1 == out.sp2) out.sp2.reset();
  if (faction == "enemy") {
    if (!ENEMY_STYLES().count(out.aiStyle)) out.aiStyle = fallback.aiStyle;
    if (!out.difficulty || *out.difficulty < 0 || *out.difficulty > 4) out.difficulty = 0;
    out.tgt = out.tgt.value_or(true) != false;
  } else if (out.slot == "player") {
    out.aiStyle = "player";
  } else {
    if (!WINGMAN_STYLES().count(out.aiStyle)) out.aiStyle = fallback.aiStyle;
    if (out.skill && (*out.skill < 1 || *out.skill > 4)) out.skill.reset();
    auto num = [](std::optional<double>& v, double lo, double hi) { if (v && (!std::isfinite(*v) || *v < lo || *v > hi)) v.reset(); };
    num(out.hpMul, 0.1, 50); num(out.aggression, 0.05, 4); num(out.accuracy, 0.05, 4); num(out.evasion, 0, 50);
  }
  return out;
}

MissionRoster sanitizeRoster(const MissionRoster& src) {
  const MissionRoster& base = rawDefaultRoster();
  MissionRoster out; out.version = 2;
  for (size_t i = 0; i < base.allies.size(); i++) out.allies.push_back(sanitizeUnit(i < src.allies.size() ? src.allies[i] : base.allies[i], "ally", base.allies[i]));
  std::vector<WaveDef> waves(src.waves.begin(), src.waves.begin() + std::min<size_t>(src.waves.size(), MAX_WAVES));
  if (waves.empty()) waves.push_back(base.waves[0]);
  int tw = -1;
  for (size_t wi = 0; wi < waves.size() && tw < 0; wi++) for (auto& u : waves[wi].units) if (isTyrant(u)) { tw = int(wi); break; }
  std::vector<std::string> others; for (auto& n : SQUADRONS()) if (n != "BANDIT" && n != "CERBERUS") others.push_back(n);
  size_t oi = 0;
  for (size_t wi = 0; wi < waves.size(); wi++) {
    std::vector<UnitLoadout> units(waves[wi].units.begin(), waves[wi].units.begin() + std::min<size_t>(waves[wi].units.size(), MAX_WAVE_SIZE));
    while (units.size() < size_t(MIN_WAVE_SIZE)) units.push_back(newEnemyUnit());
    if (int(wi) == tw) { for (size_t ti = 0; ti < units.size(); ti++) if (isTyrant(units[ti])) { if (ti > 0) { UnitLoadout t = units[ti]; units.erase(units.begin() + long(ti)); units.insert(units.begin(), t); } break; } }
    const std::string sq = int(wi) == tw ? "CERBERUS" : wi == 0 ? "BANDIT" : others[oi++ % others.size()];
    WaveDef w;
    for (size_t ui = 0; ui < units.size(); ui++) {
      UnitLoadout fb = newEnemyUnit(); fb.slot = "w" + std::to_string(wi) + "u" + std::to_string(ui);
      fb.callsign = sq == "BANDIT" ? "BANDIT " + pad2(int(ui) + 1) : sq + " " + std::to_string(ui + 1);
      UnitLoadout u = sanitizeUnit(units[ui], "enemy", fb);
      if (isTyrant(u)) { u.sp1 = std::string("EML"); u.sp2 = std::string("TLS"); }
      w.units.push_back(u);
    }
    out.waves.push_back(w);
  }
  MissionSettings s = src.settings;
  s.startDistanceKm = std::max(4.0, std::min(40.0, s.startDistanceKm == s.startDistanceKm && s.startDistanceKm != 0 ? s.startDistanceKm : 12));
  s.altitude = std::max(1500.0, std::min(10000.0, s.altitude == s.altitude && s.altitude != 0 ? s.altitude : 4000));
  if (!WEATHERS().count(s.weather)) s.weather = "clear";
  if (!DIFFICULTIES().count(s.difficulty)) s.difficulty = "normal";
  s.nextWaveRemain = std::max(0.0, std::min(8.0, jsRound(std::isfinite(s.nextWaveRemain) ? s.nextWaveRemain : 1)));
  s.waveInterval = std::max(0.0, std::min(1800.0, jsRound(std::isfinite(s.waveInterval) ? s.waveInterval : 150)));
  MissionSettings o;
  o.startDistanceKm = s.startDistanceKm; o.altitude = s.altitude; o.weather = s.weather; o.difficulty = s.difficulty; o.nextWaveRemain = s.nextWaveRemain; o.waveInterval = s.waveInterval;
  o.story = s.story != false;
  o.mission = s.mission == "D03" ? "D03" : D02_ENABLED && s.mission == "D02" ? "D02" : "D01";
  o.d02Search = D02_ENABLED && s.mission == "D02" && s.d02Search;
  o.d03Mission = s.mission == "D03" && s.d03Mission;
  out.settings = o;
  return out;
}

std::vector<WaveDef> mission2Waves() {
  auto mk = [](int wi, const std::vector<std::string>& list) {
    static const char* styles[4] = {"balanced", "formation", "aggressive", "aggressive"};
    WaveDef w;
    for (size_t ui = 0; ui < list.size(); ui++) {
      UnitLoadout u = newEnemyUnit();
      u.slot = "w" + std::to_string(wi) + "u" + std::to_string(ui);
      u.callsign = "BANDIT " + pad2(int(ui) + 1 + (wi == 0 ? 0 : 6));
      u.aircraft = list[ui]; u.sp1 = std::string(list[ui] == "Su-35" ? "QAAM" : "4AAM"); u.aiStyle = styles[ui % 4];
      w.units.push_back(u);
    }
    return w;
  };
  return {mk(0, {"Su-30", "Su-30", "Su-30", "Su-30", "Su-35", "Su-35"}), mk(1, {"Su-30", "Su-30", "Su-30", "Su-30", "Su-35", "Su-35", "Su-35", "Su-35"})};
}
const std::map<std::string, MissionInfo>& MISSIONS() {
  static const std::map<std::string, MissionInfo> m = {{"D01", {"D01 FIRST CONTACT", "OPERATION FIRST CONTACT"}}, {"D02", {"D02 雲海巨獸 CLOUD LEVIATHAN", "OPERATION CLOUD LEVIATHAN"}},
    {"D03", {"D03 淡水・八里（地圖預覽）", "TAMSUI HARBOR"}}, {"D03M", {"D03 淡水河口保衛戰 DEFENSE OF THE ESTUARY", "DEFENSE OF THE ESTUARY"}}};
  return m;
}
std::string missionKey(const MissionSettings& st) { return st.mission == "D03" && st.d03Mission ? "D03M" : st.mission.empty() ? "D01" : st.mission; }

// ------------------------------------------------------------------ special weapons
std::map<std::string, SWSpec>& SW_SPECS() { return R().swSpecs; }
const std::vector<std::string>& SW_TYPES() { static const std::vector<std::string> v = {"攻擊", "防禦", "增強", "削弱", "其他"}; return v; }
const std::vector<std::string>& SW_IDS() { return R().swIds; }
bool isSW(const std::optional<std::string>& id) { return id && !id->empty() && R().swSpecs.count(*id) > 0; }

// ------------------------------------------------------------------ stingray
const StingrayModel& STINGRAY_MODEL() { return R().model; }
const std::vector<PartSpec>& STINGRAY_PARTS() { return R().parts; }
const std::vector<std::array<double, 4>>& STINGRAY_HULL() { return R().hull; }
const Vec3a& STINGRAY_NOSE() { return R().nose; }
const std::vector<Vec3a>& STINGRAY_PRONGS() { return R().prongs; }
double SHOCK_ORIGIN_CLEARANCE() { return R().shockClear; }
StingrayParams& STINGRAY() { return R().stingray; }
AircraftDefinition& UAV_DEF() { return R().uav; }
AircraftDefinition& RAVEN_DEF() { return R().raven; }
const UavModel& UAV_MODEL() { return R().uavModel; }

// ------------------------------------------------------------------ JSON
namespace {
using json::Value; using json::Object; using json::Array;
Value arr(const std::vector<double>& v) { Array a; for (double x : v) a.push_back(Value(x)); return Value(a); }
template <size_t N> Value arr(const std::array<double, N>& v) { Array a; for (double x : v) a.push_back(Value(x)); return Value(a); }
template <size_t N> Value arr2(const std::vector<std::array<double, N>>& v) { Array a; for (auto& x : v) a.push_back(arr(x)); return Value(a); }
Value strs(const std::vector<std::string>& v) { Array a; for (auto& x : v) a.push_back(Value(x)); return Value(a); }
template <class T> void put(Object& o, const char* k, const std::optional<T>& v) { if (v) o[k] = Value(*v); }
template <size_t N> void put(Object& o, const char* k, const std::optional<std::array<double, N>>& v) { if (v) o[k] = arr(*v); }
} // namespace

json::Value toJson(const AircraftDefinition& d) {
  Object o;
  o["id"] = d.id; if (d.flyByWire) o["flyByWire"] = true; if (d.stealth) o["stealth"] = true;
  o["displayName"] = d.displayName; o["shortName"] = d.shortName; o["factionAvailability"] = strs(d.factionAvailability);
  o["modelAsset"] = d.modelAsset; o["scale"] = d.scale;
  { Object c; c["type"] = d.collisionShape.type; c["radius"] = d.collisionShape.radius; o["collisionShape"] = Value(c); }
  o["role"] = d.role; o["maxSpeed"] = d.maxSpeed; put(o, "maxSpeedSL", d.maxSpeedSL); put(o, "milSpeed", d.milSpeed); put(o, "milSpeedSL", d.milSpeedSL);
  o["cruiseSpeed"] = d.cruiseSpeed; o["minControllableSpeed"] = d.minControllableSpeed; o["acceleration"] = d.acceleration; o["afterburnerThrust"] = d.afterburnerThrust;
  o["pitchRate"] = d.pitchRate; o["rollRate"] = d.rollRate; o["yawRate"] = d.yawRate; o["maxG"] = d.maxG; o["highGMultiplier"] = d.highGMultiplier; o["hgLag"] = d.hgLag; o["speedDownerR"] = d.speedDownerR;
  o["energyBleed"] = d.energyBleed; o["drag"] = d.drag; o["lowSpeedHandling"] = d.lowSpeedHandling; o["maxHP"] = d.maxHP;
  { Object r; r["pitch"] = arr(d.response.pitch); r["roll"] = arr(d.response.roll); r["yaw"] = arr(d.response.yaw); o["response"] = Value(r); }
  { Object s; s["noseDropRate"] = d.stallBehavior.noseDropRate; s["controlRetention"] = d.stallBehavior.controlRetention; s["recoveryFactor"] = d.stallBehavior.recoveryFactor; s["intensity"] = d.stallBehavior.intensity; o["stallBehavior"] = Value(s); }
  o["supportsPSM"] = d.supportsPSM;
  if (d.psm) { Object p; p["type"] = d.psm->type; p["maxEntrySpeed"] = d.psm->maxEntrySpeed; p["pitchRate"] = d.psm->pitchRate; p["maxDuration"] = d.psm->maxDuration; p["drag"] = d.psm->drag; o["psm"] = Value(p); }
  { Object s; s["lockTimeMul"] = d.sensor.lockTimeMul; s["lockRangeMul"] = d.sensor.lockRangeMul; o["sensor"] = Value(s); }
  { Object c; c["chase"] = arr(d.cameraOffsets.chase); c["nose"] = arr(d.cameraOffsets.nose); o["cameraOffsets"] = Value(c); }
  o["gunAmmo"] = d.gunAmmo;
  { Object s; s["allowed"] = strs(d.standardMissiles.allowed); s["count"] = d.standardMissiles.count; o["standardMissiles"] = Value(s); }
  { Object s; s["slots"] = d.specialWeaponSlots.slots; s["allowed"] = strs(d.specialWeaponSlots.allowed); o["specialWeaponSlots"] = Value(s); }
  o["flareCount"] = d.flareCount; o["engineCount"] = d.engineCount;
  { Object v; v["engines"] = arr2(d.visualEffectsAnchors.engines); v["wingtips"] = arr2(d.visualEffectsAnchors.wingtips); v["gun"] = arr(d.visualEffectsAnchors.gun); v["pylons"] = arr2(d.visualEffectsAnchors.pylons); o["visualEffectsAnchors"] = Value(v); }
  o["wingAnimationType"] = d.wingAnimationType; o["notes"] = d.notes; o["ceilingFt"] = d.ceilingFt; if (!d.gltf.empty()) o["gltf"] = d.gltf;
  put(o, "noseTip", d.noseTip);
  return Value(o);
}
json::Value toJson(const WeaponDefinition& d) {
  Object o;
  o["id"] = d.id; o["name"] = d.name; o["label"] = d.label; o["category"] = d.category;
  o["lockRange"] = d.lockRange; o["lockCone"] = d.lockCone; o["lockTime"] = d.lockTime; o["multiLock"] = d.multiLock; put(o, "lockTimeNext", d.lockTimeNext);
  if (d.airOnly) { o["airOnly"] = true; } put(o, "proxRadius", d.proxRadius); put(o, "proxDmg", d.proxDmg); put(o, "burstRadius", d.burstRadius); put(o, "burstDmg", d.burstDmg);
  put(o, "maxRange", d.maxRange); if (d.nuke) o["nuke"] = true; if (!d.kind.empty()) o["kind"] = d.kind; put(o, "burst", d.burst); put(o, "burstGap", d.burstGap);
  o["speed"] = d.speed; o["accel"] = d.accel; o["burnTime"] = d.burnTime; o["turnRate"] = d.turnRate; o["seekerFov"] = d.seekerFov; o["life"] = d.life; o["damage"] = d.damage;
  o["fuseRadius"] = d.fuseRadius; o["rails"] = d.rails; o["reload"] = d.reload; o["ammo"] = d.ammo; o["flareResist"] = d.flareResist; o["description"] = d.description;
  return Value(o);
}
json::Value toJson(const GunDef& d) {
  Object o; o["name"] = d.name; o["rof"] = d.rof; o["bulletSpeed"] = d.bulletSpeed; o["life"] = d.life; o["range"] = d.range; o["damage"] = d.damage; o["spread"] = d.spread;
  o["playerDamageMul"] = d.playerDamageMul; o["playerHitMul"] = d.playerHitMul; o["assistDeg"] = d.assistDeg; o["reticleRange"] = d.reticleRange; o["track"] = d.track; return Value(o);
}
json::Value toJson(const FlareDef& d) { Object o; o["cooldown"] = d.cooldown; o["life"] = d.life; o["baseDecoyChance"] = d.baseDecoyChance; o["tooLateDistance"] = d.tooLateDistance; return Value(o); }
json::Value toJson(const CommonParams& c) {
  Object o;
#define AZR_C(k) o[#k] = c.k;
  AZR_C(pitchMul) AZR_C(rollMul) AZR_C(yawMul) AZR_C(speedLines) AZR_C(hgUpDeg) AZR_C(hgDownDeg) AZR_C(hgRecover)
  AZR_C(alphaSoft) AZR_C(alphaHard) AZR_C(alphaSoftHG) AZR_C(alphaHardHG) AZR_C(noseLead) AZR_C(noseLeadHG) AZR_C(kAlign) AZR_C(coastPitch) AZR_C(coastRoll) AZR_C(coastYaw) AZR_C(altClimbCost)
  AZR_C(altPlateauFt) AZR_C(altBandFt) AZR_C(longK) AZR_C(accelK) AZR_C(altBandThrust) AZR_C(stallPitch) AZR_C(stallRoll) AZR_C(stallYaw) AZR_C(diveRamp) AZR_C(diveMax) AZR_C(altBandPull)
  AZR_C(hgFullTime) AZR_C(hgSustain) AZR_C(hgRelease) AZR_C(turnDrag) AZR_C(aoaDrag) AZR_C(hgDrag) AZR_C(stallLoss) AZR_C(camVelWeight) AZR_C(camVelWeightHG) AZR_C(camDirTau) AZR_C(camRollTau) AZR_C(hgShake)
  AZR_C(alarmMid) AZR_C(alarmNear) AZR_C(visualRangeFt) AZR_C(hudRangeFt) AZR_C(targetRangeFt) AZR_C(radarScaleS) AZR_C(radarScaleM) AZR_C(radarDetectS) AZR_C(radarDetectM)
  AZR_C(hgTrigger) AZR_C(trigWall) AZR_C(trigWallL) AZR_C(trigWallR) AZR_C(rumbleAB) AZR_C(rumbleHG) AZR_C(rumbleGunHit) AZR_C(rumbleMslHit) AZR_C(pullUpAlt)
  AZR_C(skinReflect) AZR_C(skinRough) AZR_C(skinAniso) AZR_C(skinMetal) AZR_C(skinBump) AZR_C(flareGain) AZR_C(boomMissile) AZR_C(boomAircraft) AZR_C(tracerFx)
  AZR_C(tlsVolume) AZR_C(tlsArea) AZR_C(tlsDamage) AZR_C(emlArea)
  AZR_C(stealthHoming) AZR_C(stealthNearFt) AZR_C(stealthFarFt) AZR_C(stealthChanceMin) AZR_C(stealthChanceMax) AZR_C(stealthDurMin) AZR_C(stealthDurMax) AZR_C(stealthGapNear) AZR_C(stealthGapFar)
  AZR_C(boomMach) AZR_C(boomReset) AZR_C(boomScale) AZR_C(boomVolume) AZR_C(bannerAlpha)
#undef AZR_C
  return Value(o);
}
json::Value toJson(const GroundParams& g) {
  auto gw = [](const GroundWeaponParams& p) { Object o; o["label"] = p.label; o["range"] = p.range; o["aggression"] = p.aggression; o["accuracy"] = p.accuracy; o["hp"] = p.hp; return o; };
  Object o; o["aagun"] = Value(gw(g.aagun)); o["sam"] = Value(gw(g.sam));
  Object s = gw(g.ship); s["samRange"] = g.ship.samRange; s["ecmRange"] = g.ship.ecmRange; s["ecmHoming"] = g.ship.ecmHoming; s["ecmFlare"] = g.ship.ecmFlare; s["speed"] = g.ship.speed; o["ship"] = Value(s);
  o["perIslandMin"] = g.perIslandMin; o["perIslandMax"] = g.perIslandMax; o["samShare"] = g.samShare;
  return Value(o);
}
json::Value toJson(const AirBlast& b) { Object o; o["mass"] = b.mass; o["area"] = b.area; o["cpBehind"] = b.cpBehind; o["cpAbove"] = b.cpAbove; o["gyr"] = b.gyr; return Value(o); }
json::Value toJson(const GroundBlast& b) { Object o; o["mass"] = b.mass; o["area"] = b.area; o["cpH"] = b.cpH; o["gyr"] = b.gyr; put(o, "cgH", b.cgH); put(o, "halfW", b.halfW); put(o, "gm", b.gm); put(o, "capsize", b.capsize); return Value(o); }
json::Value toJson(const AIStyle& s) {
  Object o; o["id"] = s.id; o["label"] = s.label; o["desc"] = s.desc; if (!s.order.empty()) o["order"] = s.order;
  o["aggression"] = s.aggression; o["highGUse"] = s.highGUse; o["extendAfterAttack"] = s.extendAfterAttack; o["patience"] = s.patience; o["speedBias"] = s.speedBias;
  o["retarget"] = s.retarget; o["followLead"] = s.followLead; o["usePSM"] = s.usePSM; return Value(o);
}
json::Value toJson(const SkillLevel& s) {
  Object o; o["level"] = s.level; o["label"] = s.label; o["reaction"] = s.reaction; o["aimError"] = s.aimError; o["missileDelay"] = arr(s.missileDelay); o["missileInterval"] = s.missileInterval;
  o["gunSkill"] = s.gunSkill; o["flareSkill"] = s.flareSkill; o["evadeSkill"] = s.evadeSkill; o["energy"] = s.energy; o["stick"] = s.stick; o["highG"] = s.highG; return Value(o);
}
json::Value toJson(const DifficultyDef& d) {
  Object o; o["label"] = d.label; o["baseSkill"] = d.baseSkill; o["playerHits"] = d.playerHits; o["crashDamage"] = d.crashDamage; o["collideDamage"] = d.collideDamage; o["infiniteGun"] = d.infiniteGun;
  o["gunVsPlayer"] = d.gunVsPlayer; o["missileCap"] = d.missileCap; o["playerBias"] = d.playerBias; o["homingVsPlayer"] = d.homingVsPlayer; o["lockTimeVsPlayer"] = d.lockTimeVsPlayer;
  o["fireIntervalMul"] = d.fireIntervalMul; o["desc"] = d.desc; return Value(o);
}
json::Value toJson(const AIGroup& g) { Object o; o["label"] = g.label; o["aggression"] = g.aggression; o["accuracy"] = g.accuracy; o["evasion"] = g.evasion; o["hp"] = g.hp; put(o, "dmgTaken", g.dmgTaken); return Value(o); }
json::Value toJson(const UnitLoadout& u) {
  Object o; o["slot"] = u.slot; o["callsign"] = u.callsign; put(o, "pilot", u.pilot); put(o, "paint", u.paint); o["aircraft"] = u.aircraft; o["std"] = u.std;
  o["sp1"] = u.sp1 ? Value(*u.sp1) : Value(); o["sp2"] = u.sp2 ? Value(*u.sp2) : Value(); o["aiStyle"] = u.aiStyle;
  if (u.difficulty) o["difficulty"] = *u.difficulty == 0 ? Value("auto") : Value(double(*u.difficulty));
  if (u.ace) { o["ace"] = true; } put(o, "tgt", u.tgt);
  if (u.skill) o["skill"] = double(*u.skill);
  put(o, "hpMul", u.hpMul); put(o, "aggression", u.aggression); put(o, "accuracy", u.accuracy); put(o, "evasion", u.evasion);
  return Value(o);
}
json::Value toJson(const MissionRoster& r) {
  Object o; o["version"] = double(r.version);
  Array al; for (auto& u : r.allies) al.push_back(toJson(u)); o["allies"] = Value(al);
  Array wv; for (auto& w : r.waves) { Array us; for (auto& u : w.units) us.push_back(toJson(u)); Object wo; wo["units"] = Value(us); wv.push_back(Value(wo)); } o["waves"] = Value(wv);
  const MissionSettings& s = r.settings; Object so;
  so["startDistanceKm"] = s.startDistanceKm; so["altitude"] = s.altitude; so["weather"] = s.weather; so["difficulty"] = s.difficulty; so["nextWaveRemain"] = s.nextWaveRemain;
  so["waveInterval"] = s.waveInterval; so["story"] = s.story; so["mission"] = s.mission; so["d02Search"] = s.d02Search; so["d03Mission"] = s.d03Mission;
  if (s.freeFlight) { so["freeFlight"] = true; } put(so, "groundDefenses", s.groundDefenses);
  o["settings"] = Value(so);
  return Value(o);
}
json::Value toJson(const SWSpec& s) {
  Object o; o["id"] = s.id; o["nameZh"] = s.nameZh; o["type"] = s.type; o["ammo"] = s.ammo; o["cooldownSec"] = s.cooldownSec; o["durationSec"] = s.durationSec; o["rangeFt"] = s.rangeFt; o["radiusFt"] = s.radiusFt;
  o["damage"] = s.damage; o["mechanic"] = s.mechanic; o["playerUse"] = s.playerUse; o["evaluation"] = s.evaluation; o["vfx"] = s.vfx; o["ai"] = s.ai; o["params"] = s.params;
  Object dp; for (auto& kv : s.damageProfileS) dp[kv.first] = kv.second; o["damageProfileS"] = Value(dp); o["friendlyFire"] = s.friendlyFire;
  return Value(o);
}
json::Value toJson(const PartSpec& p) { Object o; o["kind"] = p.kind; o["node"] = p.node; o["p"] = arr(p.p); if (p.ex) o["ex"] = arr(*p.ex); return Value(o); }
json::Value toJson(const StingrayParams& c) {
  Object o; o["hp"] = c.hp; o["resupplySec"] = c.resupplySec; o["speed"] = c.speed;
  { Object p; for (auto& kv : c.part) { Object q; q["name"] = kv.second.name; q["hp"] = kv.second.hp; q["r"] = kv.second.r; p[kv.first] = Value(q); } o["part"] = Value(p); }
  { Object q; q["hullDamage"] = c.collide.hullDamage; o["collide"] = Value(q); }
  { Object q; for (auto& kv : c.hullResist) q[kv.first] = kv.second; o["hullResist"] = Value(q); }
  o["p4LockSec"] = c.p4LockSec; o["coreBonusDamage"] = c.coreBonusDamage; o["phaseHp"] = arr(c.phaseHp); o["repairHeal"] = c.repairHeal;
  { Object q; q["on"] = arr(c.cloak.on); q["off"] = arr(c.cloak.off); q["uavN"] = c.cloak.uavN; q["uavOn"] = arr(c.cloak.uavOn); q["uavOff"] = arr(c.cloak.uavOff); o["cloak"] = Value(q); }
  { Object q; q["gap"] = arr(c.searchFlicker.gap); q["show"] = arr(c.searchFlicker.show); o["searchFlicker"] = Value(q); }
  { const auto& k = c.ciws; Object q; q["engage"] = k.engage; q["range"] = k.range; q["rate"] = arr2(k.rate); q["cooldown"] = k.cooldown; q["searchRange"] = k.searchRange; q["laserRange"] = k.laserRange;
    q["reach"] = k.reach; q["laserDps"] = k.laserDps; q["laserHit"] = k.laserHit; q["laserSec"] = k.laserSec; q["laserGap"] = k.laserGap; q["stagger"] = arr(k.stagger); q["beamLen"] = k.beamLen; o["ciws"] = Value(q); }
  { const auto& k = c.aam; Object q; q["cooldown"] = k.cooldown; q["desire"] = k.desire; q["range"] = k.range; q["flight"] = k.flight; q["accuracy"] = k.accuracy; q["desireStep"] = k.desireStep; q["accuracyStep"] = k.accuracyStep; o["aam"] = Value(q); }
  { const auto& k = c.aagun; Object q; q["cooldown"] = k.cooldown; q["chance"] = k.chance; q["burst"] = k.burst; q["accuracy"] = k.accuracy; q["rof"] = k.rof; q["range"] = k.range; q["flight"] = k.flight; q["desireStep"] = k.desireStep; q["accuracyStep"] = k.accuracyStep; o["aagun"] = Value(q); }
  { const auto& k = c.uav; Object q; q["phase1"] = k.phase1; q["waves"] = arr(k.waves); q["waveGap"] = k.waveGap; q["hide"] = k.hide; q["phase3"] = k.phase3; q["phase4"] = k.phase4; q["selfDestructR"] = k.selfDestructR;
    q["selfDestructDmg"] = k.selfDestructDmg; q["skill"] = k.skill; q["guardCheck"] = k.guardCheck; q["guardChance"] = k.guardChance; q["guardSec"] = k.guardSec; q["acc"] = arr(k.acc); o["uav"] = Value(q); }
  { const auto& k = c.beam; Object q;
#define AZR_B(f) q[#f] = k.f;
    AZR_B(hit) AZR_B(aim) AZR_B(range) AZR_B(radius) AZR_B(charge3) AZR_B(fire3) AZR_B(jamResume) AZR_B(charge4) AZR_B(fire4) AZR_B(fadeSec) AZR_B(ringK) AZR_B(warnFromShot) AZR_B(aimFreeze) AZR_B(cone) AZR_B(sweepDeg)
    AZR_B(hitPreEasy) AZR_B(hitPreNormal) AZR_B(hitPreHard) AZR_B(hitPreAce) AZR_B(hitEasy) AZR_B(hitNormal) AZR_B(hitHard) AZR_B(hitAce) AZR_B(hitWing) AZR_B(blackout) AZR_B(modeHint)
#undef AZR_B
    q["gap4"] = arr(k.gap4); o["beam"] = Value(q); }
  { const auto& k = c.search; Object q; q["rippleGap"] = arr(k.rippleGap); q["rippleLife"] = k.rippleLife; q["jitter"] = k.jitter; q["relay"] = arr(k.relay); q["resync"] = arr(k.resync); q["jamGap"] = arr(k.jamGap);
    q["jamSec"] = k.jamSec; q["eyeR"] = k.eyeR; q["confirmDist"] = k.confirmDist; q["confirmDeg"] = k.confirmDeg; q["confirmSec"] = k.confirmSec; q["nearFt"] = k.nearFt; o["search"] = Value(q); }
  { Object q; q["startKm"] = c.base.startKm; q["stepKm"] = c.base.stepKm; o["base"] = Value(q); }
  { Object q; q["cx"] = c.path.cx; q["cz"] = c.path.cz; q["r"] = c.path.r; q["alt"] = c.path.alt; q["bossAlt"] = c.path.bossAlt; o["path"] = Value(q); }
  return Value(o);
}

UnitLoadout loadoutFromJson(const json::Value& v) {
  UnitLoadout u;
  u.slot = v["slot"].toString(); if (v["slot"].isNull()) u.slot = "";
  u.callsign = v["callsign"].isNull() ? "" : v["callsign"].toString();
  u.aircraft = v["aircraft"].isNull() ? "" : v["aircraft"].toString();
  u.std = v["std"].isNull() ? "" : v["std"].toString();
  if (v["sp1"].isString()) u.sp1 = v["sp1"].asString();
  if (v["sp2"].isString()) u.sp2 = v["sp2"].asString();
  u.aiStyle = v["aiStyle"].isNull() ? "" : v["aiStyle"].toString();
  const json::Value& df = v["difficulty"];
  if (df.isString() && df.asString() == "auto") u.difficulty = 0;
  else if (df.isNumber() && df.asNumber() == std::floor(df.asNumber())) u.difficulty = int(df.asNumber()); else if (!df.isNull()) u.difficulty = -1;      // -1 = 不合法（sanitize 會改成 auto）
  u.ace = v["ace"].truthy();
  if (v.asObject().has("tgt")) u.tgt = !(v["tgt"].isBool() && !v["tgt"].asBool());
  if (v.asObject().has("pilot") && !v["pilot"].isNull()) u.pilot = v["pilot"].toString();
  if (v["paint"].isString()) u.paint = v["paint"].asString();
  if (v["skill"].isNumber()) u.skill = int(v["skill"].asNumber() == std::floor(v["skill"].asNumber()) ? v["skill"].asNumber() : -1);
  auto num = [&](const char* k, std::optional<double>& o) { if (!v[k].isNull()) o = v[k].toNumber(); };
  num("hpMul", u.hpMul); num("aggression", u.aggression); num("accuracy", u.accuracy); num("evasion", u.evasion);
  return u;
}
MissionRoster rosterFromJson(const json::Value& v) {
  MissionRoster r;
  for (auto& a : v["allies"].asArray()) r.allies.push_back(loadoutFromJson(a));
  for (auto& w : v["waves"].asArray()) { WaveDef wd; for (auto& u : w["units"].asArray()) wd.units.push_back(loadoutFromJson(u)); r.waves.push_back(wd); }
  const json::Value& s = v["settings"]; MissionSettings& m = r.settings;
  if (!s["startDistanceKm"].isNull()) m.startDistanceKm = s["startDistanceKm"].toNumber();
  if (!s["altitude"].isNull()) m.altitude = s["altitude"].toNumber();
  if (s["weather"].isString()) m.weather = s["weather"].asString();
  if (s["difficulty"].isString()) m.difficulty = s["difficulty"].asString();
  if (!s["nextWaveRemain"].isNull()) m.nextWaveRemain = s["nextWaveRemain"].toNumber();
  if (!s["waveInterval"].isNull()) m.waveInterval = s["waveInterval"].toNumber();
  if (s["mission"].isString()) m.mission = s["mission"].asString();
  m.d02Search = s["d02Search"].truthy(); m.d03Mission = s["d03Mission"].truthy();
  m.story = !(s["story"].isBool() && !s["story"].asBool());
  m.freeFlight = s["freeFlight"].truthy();
  if (s["groundDefenses"].isBool()) m.groundDefenses = s["groundDefenses"].asBool();
  return r;
}

} // namespace sim
} // namespace azr
