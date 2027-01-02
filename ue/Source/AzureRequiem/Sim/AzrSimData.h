// Azure Requiem UE5：資料表（src/data/*.ts）的 C++ 版
//   - 結構與欄位名稱照網頁版的 interface 一一對應（D03 專用的東西省略）
//   - 數值一律由 tools/ue/export-sim-data.ts 從網頁版「實際生效」的值（套用 data/default-tuning.json 之後）產生到
//     AzrSimData.generated.h，不手改；改數值先改網頁版再重新產生
//   - TS 的 `x?: T`：數值、字串用 std::optional；「沒有 = false」的布林直接用 bool
//   - 所有表都是可修改的全域物件（跟網頁版一樣：參數面板、作弊、Tuning 會改它們）。第一次存取時由產生的資料填好
#pragma once
#include "AzrJson.h"
#include <array>
#include <map>
#include <optional>
#include <string>
#include <vector>

namespace azr {
namespace sim {

using Vec3a = std::array<double, 3>;      // TS 的 [number, number, number]

// ================================================================== data/aircraft.ts
/** 'ally' | 'enemy' */
using Faction = std::string;

struct CollisionShape { std::string type = "sphere"; double radius = 0; };
struct ResponsePair { std::array<double, 2> pitch{}, roll{}, yaw{}; };
struct StallBehavior { double noseDropRate = 0, controlRetention = 0, recoveryFactor = 1, intensity = 5; };
struct PsmDef { std::string type;  /* 'cobra' | 'kulbit' */ double maxEntrySpeed = 0, pitchRate = 0, maxDuration = 0, drag = 0; };
struct SensorDef { double lockTimeMul = 1, lockRangeMul = 1; };
struct CameraOffsets { Vec3a chase{}, nose{}; };
struct StandardMissiles { std::vector<std::string> allowed; double count = 0; };
struct SpecialWeaponSlots { double slots = 0; std::vector<std::string> allowed; };
struct VisualEffectsAnchors { std::vector<Vec3a> engines, wingtips; Vec3a gun{}; std::vector<Vec3a> pylons; };

/** AircraftDefinition（欄位照 data/aircraft.ts） */
struct AircraftDefinition {
  std::string id;
  bool flyByWire = false;
  bool stealth = false;
  std::string displayName, shortName;
  std::vector<Faction> factionAvailability;
  std::string modelAsset;
  double scale = 1;
  CollisionShape collisionShape;
  std::string role;
  double maxSpeed = 0;
  std::optional<double> maxSpeedSL, milSpeed, milSpeedSL;
  double cruiseSpeed = 0, minControllableSpeed = 0, acceleration = 0, afterburnerThrust = 0;
  double pitchRate = 0, rollRate = 0, yawRate = 0, maxG = 0, highGMultiplier = 1, hgLag = 0, speedDownerR = 0;
  ResponsePair response;
  double energyBleed = 1, drag = 1, lowSpeedHandling = 0, maxHP = 100;
  StallBehavior stallBehavior;
  bool supportsPSM = false;
  std::optional<PsmDef> psm;      // null → 空
  SensorDef sensor;
  CameraOffsets cameraOffsets;
  double gunAmmo = 0;
  StandardMissiles standardMissiles;
  SpecialWeaponSlots specialWeaponSlots;
  double flareCount = 0;
  double engineCount = 2;
  VisualEffectsAnchors visualEffectsAnchors;
  std::string wingAnimationType = "none";
  std::string notes;
  double ceilingFt = 33000;
  std::string gltf;
  /** 由畫面層（render/models.ts）量模型後寫入的機鼻尖 Z（WeaponSystem.laserOrigin 用）；UE 版由載入模型的那一層填 */
  std::optional<double> noseTip;
  bool hasFactionAvailability(const std::string& f) const;
};

constexpr double HARD_CEILING_FT = 33500;
/** AIRCRAFT（插入順序 = 網頁版 Object.values 的順序） */
std::vector<AircraftDefinition*>& AIRCRAFT_LIST();
AircraftDefinition* AIRCRAFT(const std::string& id);      // 沒有 → nullptr
const std::map<std::string, std::string>& AIRCRAFT_ALIAS();
/** AircraftRegistry */
struct AircraftRegistry {
  static AircraftDefinition& get(const std::string& id);   // 未知機種丟出 std::runtime_error（同網頁版）
  static bool has(const std::string& id);
  static bool& unlockAll();
  static std::vector<AircraftDefinition*> listFor(const Faction& f);
  static std::vector<AircraftDefinition*>& all();
};
struct RelativeStat { std::string key; double v; };
std::vector<RelativeStat> relativeStats(const AircraftDefinition& d);

// ================================================================== data/weapons.ts
struct WeaponDefinition {
  std::string id, name, label;
  std::string category;          // 'standard' | 'special'
  double lockRange = 0, lockCone = 0, lockTime = 0, multiLock = 1;
  std::optional<double> lockTimeNext;
  bool airOnly = false;
  std::optional<double> proxRadius;
  std::optional<std::array<double, 2>> proxDmg;
  std::optional<double> burstRadius;
  std::optional<std::array<double, 2>> burstDmg;
  std::optional<double> maxRange;
  bool nuke = false;
  std::string kind;              // '' = undefined（一般飛彈）| 'missile' | 'rail' | 'laser' | 'sw'
  std::optional<double> burst, burstGap;
  double speed = 0, accel = 0, burnTime = 0, turnRate = 0, seekerFov = 0, life = 0, damage = 0, fuseRadius = 0, rails = 1, reload = 0, ammo = 0, flareResist = 0;
  std::string description;
};
/** WEAPONS（含 26 款原創特殊兵裝，插入順序同網頁版） */
std::vector<WeaponDefinition*>& WEAPONS_LIST();
WeaponDefinition* WEAPONS(const std::string& id);         // 沒有 → nullptr

struct GunDef {
  std::string name = "GUN";
  double rof = 0, bulletSpeed = 0, life = 0, range = 0, damage = 0, spread = 0;
  double playerDamageMul = 1, playerHitMul = 1, assistDeg = 0, reticleRange = 1, track = 1;
};
GunDef& GUN();
struct FlareDef { double cooldown = 0, life = 0, baseDecoyChance = 0, tooLateDistance = 0; };
FlareDef& FLARE();
std::string weaponLabel(const std::optional<std::string>& id);
std::map<std::string, double>& HIT_ZONES();
const std::map<std::string, std::string>& HIT_ZONE_LABEL();

// ================================================================== data/common.ts
struct CommonParams {
  double pitchMul, rollMul, yawMul, speedLines, hgUpDeg, hgDownDeg, hgRecover;
  double alphaSoft, alphaHard, alphaSoftHG, alphaHardHG, noseLead, noseLeadHG, kAlign, coastPitch, coastRoll, coastYaw, altClimbCost;
  double altPlateauFt, altBandFt, longK, accelK, altBandThrust, stallPitch, stallRoll, stallYaw, diveRamp, diveMax, altBandPull;
  double hgFullTime, hgSustain, hgRelease, turnDrag, aoaDrag, hgDrag, stallLoss, camVelWeight, camVelWeightHG, camDirTau, camRollTau, hgShake;
  double alarmMid, alarmNear, visualRangeFt, hudRangeFt, targetRangeFt, radarScaleS, radarScaleM, radarDetectS, radarDetectM;
  double hgTrigger, trigWall, trigWallL, trigWallR, rumbleAB, rumbleHG, rumbleGunHit, rumbleMslHit, pullUpAlt;
  double skinReflect, skinRough, skinAniso, skinMetal, skinBump, flareGain, boomMissile, boomAircraft, tracerFx;
  double tlsVolume, tlsArea, tlsDamage, emlArea;
  double stealthHoming, stealthNearFt, stealthFarFt, stealthChanceMin, stealthChanceMax, stealthDurMin, stealthDurMax, stealthGapNear, stealthGapFar;
  double boomMach, boomReset, boomScale, boomVolume, bannerAlpha;
};
CommonParams& COMMON();

// ================================================================== data/ground.ts
struct GroundWeaponParams { std::string label; double range = 0, aggression = 0, accuracy = 0, hp = 0; };
struct ShipParams : GroundWeaponParams { double samRange = 0, ecmRange = 0, ecmHoming = 1, ecmFlare = 1, speed = 0; };
struct GroundParams {
  GroundWeaponParams aagun, sam;
  ShipParams ship;
  double perIslandMin = 0, perIslandMax = 0, samShare = 0;
  /** GROUND[kind]（kind = 'aagun' | 'sam' | 'ship'） */
  GroundWeaponParams& byKind(const std::string& kind);
};
GroundParams& GROUND();

// ================================================================== data/blast.ts
double blastImpulse(double d);
constexpr double AIR_TUMBLE_GAIN = 3;
struct AirBlast { double mass = 0, area = 0, cpBehind = 0, cpAbove = 0, gyr = 0; };
std::map<std::string, AirBlast>& AIR_BLAST();
AirBlast& AIR_BLAST_DEFAULT();
struct GroundBlast { double mass = 0, area = 0, cpH = 0, gyr = 0; std::optional<double> cgH, halfW, gm, capsize; };
/** 'aagun' | 'sam' | 'ship' */
std::map<std::string, GroundBlast>& GROUND_BLAST();

// ================================================================== data/aiProfiles.ts
struct AIStyle {
  std::string id, label, desc;
  double aggression = 0, highGUse = 0;
  bool extendAfterAttack = false;
  double patience = 0, speedBias = 1, retarget = 0;
  bool followLead = false, usePSM = false;
  /** WingmanStyle 才有（'attack' | 'cover' | 'free' | 'formation'）；敵機風格是空字串 */
  std::string order;
};
using WingOrder = std::string;      // 'attack' | 'cover' | 'free' | 'formation'
using WingmanStyle = AIStyle;
std::map<std::string, AIStyle>& ENEMY_STYLES();
std::vector<std::string>& ENEMY_STYLE_ORDER();      // Object.keys 順序
std::map<std::string, WingmanStyle>& WINGMAN_STYLES();
std::vector<std::string>& WINGMAN_STYLE_ORDER();
struct SkillLevel {
  double level = 0; std::string label;
  double reaction = 0, aimError = 0; std::array<double, 2> missileDelay{}; double missileInterval = 0;
  double gunSkill = 0, flareSkill = 0, evadeSkill = 0, energy = 0, stick = 1, highG = 0;
};
std::map<int, SkillLevel>& SKILLS();
SkillLevel& TYRANT_SKILL();
struct DifficultyDef {
  std::string label;
  double baseSkill = 1, playerHits = 1, crashDamage = 1, collideDamage = 1, infiniteGun = 0, gunVsPlayer = 1, missileCap = 1, playerBias = 0;
  double homingVsPlayer = 1, lockTimeVsPlayer = 1, fireIntervalMul = 1;
  std::string desc;
};
std::map<std::string, DifficultyDef>& DIFFICULTIES();
struct AIGroup { std::string label; double aggression = 1, accuracy = 1, evasion = 1, hp = 1; std::optional<double> dmgTaken; };
std::map<std::string, AIGroup>& AI_GROUPS();
std::vector<std::string>& AI_GROUP_ORDER();
/** AIController.override 用：Partial<AIGroup> */
struct AIGroupPartial { std::optional<double> aggression, accuracy, evasion, hp, dmgTaken; };

// ================================================================== data/roster.ts
struct UnitLoadout {
  std::string slot, callsign, aircraft, std;
  std::optional<std::string> sp1, sp2;     // null → 空
  std::string aiStyle;
  /** 'auto' | 1～4；沒有寫 = 空；'auto' 存成 0 */
  std::optional<int> difficulty;
  bool ace = false;
  std::optional<bool> tgt;                 // 沒寫 = 是任務目標（tgt !== false）
  std::optional<std::string> pilot, paint;
  std::optional<int> skill;
  std::optional<double> hpMul, aggression, accuracy, evasion;
};
struct WaveDef { std::vector<UnitLoadout> units; };
struct MissionSettings {
  double startDistanceKm = 12, altitude = 4000;
  double takeoffAlt = 0;      // 玩家和隊友的起飛高度（公尺），0＝同 altitude。敵機不跟著走
  std::vector<double> waveAlt;      // 第一波、第二波…各從多高進場（公尺），整波一樣高；沒列到的波和地獄犬照 altitude 加腳本的高度
  std::string weather = "clear", difficulty = "normal";
  double nextWaveRemain = 1, waveInterval = 150;
  std::string mission = "D01";            // 'D01' | 'D02' | 'D03'
  bool d02Search = false;
  bool d03Mission = false;                // D03：true = 任務「淡水河口保衛戰」，false = 地圖預覽
  bool story = true;
  // ---- 網頁版用 `(st as any).xxx` 讀的額外欄位（main.ts 在出擊前設定）
  bool freeFlight = false;
  std::optional<bool> groundDefenses;     // false = 不放島上防空
};
struct MissionRoster { int version = 2; std::vector<UnitLoadout> allies; std::vector<WaveDef> waves; MissionSettings settings; };

constexpr int MAX_WAVES = 20, MIN_WAVE_SIZE = 4, MAX_WAVE_SIZE = 12;
const std::vector<std::string>& SQUADRONS();
const std::map<std::string, std::string>& PAINTS();
struct MissionEnv { std::string weather; double hour = 0; std::string label; double secPerHour(double hour) const; std::string id; };
const std::map<std::string, MissionEnv>& MISSION_ENV();
constexpr double MISSION_TIME_SCALE = 6;
const std::map<std::string, std::string>& WEATHERS();
const std::vector<double>& START_DISTANCES();
const std::vector<double>& ALTITUDES();
constexpr bool D02_ENABLED = true;
/** data/default-roster.json 經過 sanitizeRoster 的結果（由產生器輸出） */
MissionRoster defaultRoster();
UnitLoadout newEnemyUnit();
std::string enemyCallsign(int wave, int i);
UnitLoadout sanitizeUnit(const UnitLoadout& u, const Faction& faction, const UnitLoadout& fallback);
/** 註：網頁版的 sanitizeRoster 吃任意 JSON；這裡吃已經是結構的編成（JSON 轉結構另見 rosterFromJson） */
MissionRoster sanitizeRoster(const MissionRoster& r);
MissionRoster rosterFromJson(const json::Value& v);
std::vector<WaveDef> mission2Waves();
struct MissionInfo { std::string label, op; };
const std::map<std::string, MissionInfo>& MISSIONS();
std::string missionKey(const MissionSettings& st);

// ================================================================== data/specialWeapons.ts
constexpr double FT = 0.3048;
struct SWSpec {
  std::string id, nameZh, type;
  double ammo = 0, cooldownSec = 0, durationSec = 0, rangeFt = 0, radiusFt = 0;
  std::string damage, mechanic, playerUse, evaluation, vfx, ai;
  json::Value params;                 // Record<string, any>
  std::map<std::string, double> damageProfileS;
  bool friendlyFire = false;
};
std::map<std::string, SWSpec>& SW_SPECS();
const std::vector<std::string>& SW_TYPES();
/** 依類別排序後的特殊兵裝 ID（網頁版 SW_IDS） */
const std::vector<std::string>& SW_IDS();
bool isSW(const std::optional<std::string>& id);
inline bool isSW(const std::string& id) { return isSW(std::optional<std::string>(id)); }

// ================================================================== data/stingray.ts
/** 'hull' | 'core' | 'ciws' | 'sam' | 'aagun' | 'engine' | 'mainEngine' | 'emitter' */
using PartKind = std::string;
struct PartSpec { PartKind kind; std::string node; Vec3a p{}; std::optional<Vec3a> ex; };
constexpr double STINGRAY_SIZE = 2.5;
struct StingrayModel { double scale = 0; Vec3a center{}; };
const StingrayModel& STINGRAY_MODEL();
const std::vector<PartSpec>& STINGRAY_PARTS();
const std::vector<std::array<double, 4>>& STINGRAY_HULL();
const Vec3a& STINGRAY_NOSE();
const std::vector<Vec3a>& STINGRAY_PRONGS();
double SHOCK_ORIGIN_CLEARANCE();

struct StingrayPartDef { std::string name; double hp = 0, r = 0; };
struct StingrayParams {
  double hp = 0, resupplySec = 0, speed = 0;
  std::map<PartKind, StingrayPartDef> part;
  struct Collide { double hullDamage = 0; } collide;      // 要有名字：微軟編譯器下，回傳沒名字的結構，別的檔連不到
  std::map<std::string, double> hullResist;
  double p4LockSec = 0, coreBonusDamage = 0;
  std::vector<double> phaseHp;
  double repairHeal = 0;
  struct { std::array<double, 2> on{}, off{}; double uavN = 0; std::array<double, 2> uavOn{}, uavOff{}; } cloak;
  struct { std::array<double, 2> gap{}, show{}; } searchFlicker;
  struct { double engage = 0, range = 0; std::vector<std::array<double, 2>> rate; double cooldown = 0, searchRange = 0, laserRange = 0, reach = 0, laserDps = 0, laserHit = 0, laserSec = 0, laserGap = 0; std::array<double, 2> stagger{}; double beamLen = 0; } ciws;
  struct { double cooldown = 0, desire = 0, range = 0, flight = 0, accuracy = 0, desireStep = 0, accuracyStep = 0; } aam;
  struct { double cooldown = 0, chance = 0, burst = 0, accuracy = 0, rof = 0, range = 0, flight = 0, desireStep = 0, accuracyStep = 0; } aagun;
  struct { double phase1 = 0; std::vector<double> waves; double waveGap = 0, hide = 0, phase3 = 0, phase4 = 0, selfDestructR = 0, selfDestructDmg = 0, skill = 1, guardCheck = 0, guardChance = 0, guardSec = 0; std::array<double, 2> acc{}; } uav;
  struct { double hit = 0, aim = 0, range = 0, radius = 0, charge3 = 0, fire3 = 0, jamResume = 0, charge4 = 0, fire4 = 0; std::array<double, 2> gap4{}; double fadeSec = 0, ringK = 0, warnFromShot = 0, aimFreeze = 0, cone = 0, sweepDeg = 0;
           double hitPreEasy = 0, hitPreNormal = 0, hitPreHard = 0, hitPreAce = 0, hitEasy = 0, hitNormal = 0, hitHard = 0, hitAce = 0, hitWing = 0, blackout = 0, modeHint = 0; } beam;
  struct { std::array<double, 2> rippleGap{}; double rippleLife = 0, jitter = 0; std::array<double, 2> relay{}, resync{}, jamGap{}; double jamSec = 0, eyeR = 0, confirmDist = 0, confirmDeg = 0, confirmSec = 0, nearFt = 0; } search;
  struct { double startKm = 0, stepKm = 0; } base;
  struct { double cx = 0, cz = 0, r = 0, alt = 0, bossAlt = 0; } path;
};
/** STINGRAY（網頁版 import { STINGRAY as C }） */
StingrayParams& STINGRAY();
AircraftDefinition& UAV_DEF();
AircraftDefinition& RAVEN_DEF();
struct UavModel { double scale = 0; };
const UavModel& UAV_MODEL();

// ---- JSON 轉換（除錯、存檔、與網頁版的參考值比對用）。std::optional 空 → 不寫這個鍵；UnitLoadout.difficulty 0 → "auto"
json::Value toJson(const AircraftDefinition& d);
json::Value toJson(const WeaponDefinition& d);
json::Value toJson(const GunDef& d);
json::Value toJson(const FlareDef& d);
json::Value toJson(const CommonParams& d);
json::Value toJson(const GroundParams& d);
json::Value toJson(const AirBlast& d);
json::Value toJson(const GroundBlast& d);
json::Value toJson(const AIStyle& d);
json::Value toJson(const SkillLevel& d);
json::Value toJson(const DifficultyDef& d);
json::Value toJson(const AIGroup& d);
json::Value toJson(const UnitLoadout& d);
json::Value toJson(const MissionRoster& d);
json::Value toJson(const SWSpec& d);
json::Value toJson(const StingrayParams& d);
json::Value toJson(const PartSpec& d);
UnitLoadout loadoutFromJson(const json::Value& v);
/** data/default-roster.json 原樣（還沒 sanitize；sanitizeRoster 的 base） */
const MissionRoster& rawDefaultRoster();

/** 第一次呼叫時填入產生的資料（各存取函式會自動呼叫；重複呼叫無作用） */
void InitSimData();
/** 把所有表重設回產生的預設值（測試用） */
void ResetSimData();

} // namespace sim
} // namespace azr
