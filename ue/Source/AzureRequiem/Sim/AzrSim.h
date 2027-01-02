// src/game/Sim.ts：整場戰鬥的模擬（實體、步進、傷害、擊毀、波次、目標選擇、核爆、作弊、演出凍結）
//   實作在 AzrSim.cpp：目前接好「玩家一架、空場或打靶場」需要的部分，其餘只有宣告（清單見 AzrSim.cpp 開頭；第三關的部分不寫）。
//   第三關（D03）的分支在 AzrSimS3.cpp，關卡導演在 AzrHastur。
//   省略（畫面）：PERF、perfRun、traceSection、STALL、TREE_BURN（第一、二關只有 reset）、viewDir 以外的鏡頭欄位。
//   物件擁有權：pools（見 AzrSimTypes.h 開頭）；make<T>(…) 建立並放進 pool，回傳裸指標。
#pragma once
#include "AzrAircraft.h"
#include "AzrWeaponSystem.h"
#include "AzrGround.h"
#include "AzrDirector.h"
#include "AzrStingray.h"
#include "AzrHastur.h"
#include "AzrSpecialWeapons.h"
#include "AzrNukeShape.h"
#include "AzrRecorder.h"
#include <unordered_set>

namespace azr {
namespace sim {

/** 暫停選單的作弊功能 */
struct Cheats {
  bool noDamage = false, noMslCooldown = false, infMissiles = false, infFlares = false, noFlareCooldown = false, autoGun = false;
  double lockMul = 1, mslSpeedMul = 1, maneuverMul = 1, speedMul = 1;
  bool freezeEnemies = false, freezeAll = false;
  bool freezePlayer = false;
  bool freeCam = false;      // 模擬本身不讀（由主程式處理）
};
inline Cheats defaultCheats() { return Cheats(); }
const std::map<std::string, std::string>& WING_ORDER_LABEL();
/** 第二關部件的目標排序（aagun 0、sam 1、ciws 2、engine 3、mainEngine 4、core 5、emitter 5） */
const std::map<std::string, int>& S2_TARGET_RANK();

/**
 * 劇情導演的介面（網頁版 story: Director，第二關時是 StingrayDirector 硬轉型）。
 *   網頁版用 `(sim.story as any).xxx?.()` 呼叫的（pilotGoal、cerberusAlive、ravenOffLimits）：該導演沒有這個方法時回傳預設值
 */
struct StoryRef {
  Director* d1 = nullptr;
  StingrayDirector* s2 = nullptr;
  HasturDirector* m3 = nullptr;
  bool story() const;
  double firstWaveAt() const;
  double startAltitude() const;
  int tyrantWave() const;
  double assistChance() const;
  std::set<int>& muteKill();
  int music() const;
  double damageMul(const Aircraft& target);
  Aircraft* preferTarget(Aircraft& ac);
  bool assist(Aircraft& member);
  void onDestroyed(Aircraft& victim, Aircraft* killer);
  void onDamage(Aircraft& target, Aircraft* source);
  void onMissileEnd(Missile& m);
  void onResult(const std::string& r, const std::string& reason);
  void afterFlight(double dt);
  void update(double dt);
  std::optional<PilotGoal> pilotGoal();
  int cerberusAlive();                       // 第二關：0
  bool ravenOffLimits(const Aircraft& h);    // 第一關：false
};

class Sim {
public:
  // ---- 物件 pool（整場不釋放）
  std::vector<std::unique_ptr<Aircraft>> acPool;
  std::vector<std::unique_ptr<Missile>> missilePool;
  std::vector<std::unique_ptr<Flare>> flarePool;
  template <class T, class... A> T* make(A&&... a) {
    auto p = std::make_unique<T>(std::forward<A>(a)...); T* r = p.get();
    if constexpr (std::is_base_of<Aircraft, T>::value) acPool.push_back(std::move(p));
    else if constexpr (std::is_same<Missile, T>::value) missilePool.push_back(std::move(p));
    else flarePool.push_back(std::move(p));
    return r;
  }

  double time = 0;
  std::vector<Aircraft*> aircraft;
  /** 地面與艦艇單位（GroundUnit）、Stingray 部件（BossPart）；打靶場時換成標靶（RangeTarget，不是 GroundUnit），所以清單放 Aircraft */
  std::vector<Aircraft*> ground;
  bool freeFlight = false;
  bool wideArea = false;
  std::vector<Missile*> missiles;
  std::vector<Bullet> bullets;
  std::vector<Slug> slugs;
  std::vector<Flare*> flares;
  std::vector<SimEvent> events;
  std::vector<LogEntry> log;
  Aircraft* player = nullptr;
  MissionRoster roster;
  std::optional<WingOrder> wingOrder = WingOrder("free");
  bool wingOrderAuto = true;
  bool wingOrdered() const { return wingOrder && !wingOrder->empty() && !wingOrderAuto; }
  bool wingSpecial = false;
  Recorder rec;
  std::string result;          // '' = null | 'victory' | 'defeat'
  double resultTime = 0;
  std::string resultReason;
  int wave = 0;
  int totalEnemies = 0;
  std::unique_ptr<SpecialWeapons> sw;      // 網頁版欄位初始值 new SpecialWeapons(this)
  double lastWaveTime = 0;
  double firstWaveDelay = 10;
  StoryRef story;
  std::unique_ptr<Director> d1Owned;
  std::unique_ptr<StingrayDirector> s2;    // 網頁版 s2（null = 第一關）
  std::unique_ptr<HasturDirector> m3;      // 第三關任務（null = 其他關卡、地圖預覽）
  std::vector<Aircraft*> hitProxies;
  bool resupply = false;
  bool wave2Spawned() const { return wave >= 2; }
  double outOfAreaTimer = 0;
  bool godMode = false;
  bool empLate = false;      // 核爆頭 5 秒干擾只剩一成多，讓人看清楚火球，7 秒恢復（導演 12-29 准的第 9 項；幾成、幾秒是【提案】）。預設關：和網頁版逐值比對用
  struct Cine { std::string name; std::vector<Aircraft*> target; std::string logo, title; double t0 = 0; std::vector<std::string> hold, sub; };
private:
  std::optional<Cine> _cine;
public:
  const std::optional<Cine>& cine() const { return _cine; }
  /** 網頁版 set cine：換成另一段演出（名稱不同）時先 clearForCine */
  void setCine(const std::optional<Cine>& c);
  void clearForCine();
  Cheats cheats = defaultCheats();
  bool frozen(const Aircraft& ac) const;
private:
  const AircraftDefinition* playerBaseDef = nullptr;
public:
  void applyPlayerPerf();
  std::vector<Aircraft*> hitList;
  DifficultyDef diff;
  double missileCapOnPlayer = 2;
  double score = 0;

  /** 只有 UE 版有：劇情把玩家搬到別的地方了（地獄犬登場演出最後一格），外面飛的飛機要跟著搬；搬完自己清掉 */
  bool playerMoved = false;

  explicit Sim(const MissionRoster& roster);
  ~Sim();
  void formUpWingmen();
  std::vector<Aircraft*> allies() const;
  std::vector<Aircraft*> enemies() const;
  std::function<void(Aircraft&)> playerManual;
  /** 只有 UE 版有：玩家的飛行由外面（AAzrJetPawn）算好，這裡只把那一步的狀態抄進來。掛了以後玩家撞地也由外面判 */
  std::function<void(Aircraft&, double dt)> flyPlayer;
  std::vector<Aircraft*> wingmen() const;
  std::vector<Aircraft*> hostilesOf(const Aircraft& ac) const;
  std::vector<Aircraft*> targetsOf(const Aircraft& ac) const;
  struct ExtraBeam { Vector3 s, e; std::string surf; double power; };
  std::vector<ExtraBeam> extraBeams;
  std::vector<Aircraft*> entities() const;
  bool inEcm(const Vector3& p) const;
  double selectRange(const Aircraft& ac) const;
  std::vector<Aircraft*> selectableOf(const Aircraft& ac) const;
  std::vector<Aircraft*> friendsOf(const Aircraft& ac) const;
  bool isCerbEscort(const Aircraft& ac);
  bool wingFeints(const Aircraft& victim);
  /** 第三關友軍（地面防空、艦艇、僚機）打 Hastur 一律打不中 */
  bool hasturDodges(const Aircraft& victim, const Aircraft* attacker) const { return m3 && &victim == m3->hastur && attacker && attacker->faction == "ally" && !attacker->isPlayer; }
  bool aceImmuneTo(const Aircraft& victim, const Aircraft* attacker);
  int enemiesRemaining() const;
  int enemiesOnField() const;
  void emit(SimEvent e);
  /** 地形＋橋＋建築＋國際會議中心的頂高（飛彈、子彈落點用） */
  double solidTop(double x, double y, double z) const;
  double sweepSolid(const Vector3& a, const Vector3& b, Vector3& out);
  // ---- 第三關（AzrSimS3.cpp）
  int centerSlot = -1;
  double centerTop(double x, double z) const;
  /** 玩家的隧道規則：外面飛的玩家（flyPlayer）由外面在撞地判定前呼叫 */
  void tunnelNote(Aircraft& ac);
  bool tunnelBounce(Aircraft& ac);
private:
  bool destructOn = false; double centerGround = 0;
  void s3Structs(); void s3Release(); void d03Ground(); void s3Update(double dt);
  void s3Blast(const Vector3& p, bool explosion, double size, double mpbm, bool missile, const Aircraft* hitUnit);
public:
  void nuke(const Vector3& pos, Aircraft* owner = nullptr, double waveR = 4572, const WeaponDefinition* def = nullptr);
  struct Mushroom { Vector3 p; double t, next; Faction faction; Aircraft* owner; };
  std::vector<Mushroom> mushrooms;
private:
  std::set<Aircraft*> _mushHit;
  void updateMushrooms(double dt);
public:
  struct NukeWave { Vector3 p; double t; Aircraft* owner; const WeaponDefinition* def; double radius; std::set<int> hit, pushed; bool heard = false; /* 波前掃過鏡頭、響過了（main.ts nk.heard） */ };
  std::vector<NukeWave> nukeWaves;
  std::set<Aircraft*> blasted;
  void nukeStrike(const Vector3& pos, Aircraft& owner, const WeaponDefinition& def);
private:
  void blastKnock(Aircraft& ac, const Vector3& c, double d);
  void updateBlast(double dt);
  void capsized(GroundUnit& gu);
  bool nukeFreeze(Aircraft& ac);
public:
  /** 照翻滾的角速度把姿態轉 dt 秒（網頁版寫在 updateBlast 裡；玩家的姿態由外面算，所以分出來共用） */
  static void Spin(FlightState& s, const Vector3& tumble, double dt);
  /** 電磁干擾之後真正送進飛行模型的操縱量（網頁版寫在 step 裡） */
  ControlInput nukeInput(Aircraft& ac, const ControlInput& raw, double dt);
  double nukeInterference(Aircraft& ac);
private:
  struct EmpDrop { double until, next; std::string channel; /* 'throttle' | 'brake' */ };
  std::map<Aircraft*, EmpDrop> empPowerDropouts;      // 網頁版 WeakMap
  std::string nukePowerDropout(Aircraft& ac, double strength);
  struct EmpGust { double end; Vector3 current, target; };
  std::map<Aircraft*, EmpGust> empGusts;
public:
  const Vector3& nukeGust(Aircraft& ac, double dt);
  void stepDrone(double dt);
private:
  void updateNukeWaves(double dt, bool bldOnly = false);
public:
  void say(const std::string& kind, const std::string& text);
  bool contact = false;
private:
  void updateContact();
public:
  void place(Aircraft& ac, double x, double y, double z, double headingDeg);
  std::vector<Aircraft*> spawnWave(int index, const Vector3& center, double headingDeg);
  struct WaveEntry { Vector3 c; double heading; std::string dir; };
  WaveEntry waveEntry(int index, double alt);
private:
  void nextWave(const std::string& reason);
public:
  void commandWingmen(const WingOrder& order);
  void toggleWingSpecial();
  WingOrder wingOrderOf(const Aircraft& ac) const;
private:
  std::vector<Aircraft*> recentTargets;
  double lastCycle = -99;
public:
  std::optional<Vector3> viewDir;
private:
  double targetScore(const Aircraft& ac, const Aircraft& h);
public:
  std::vector<Aircraft*> selectableFor(const Aircraft& ac) const;
private:
  void sortTargets(const Aircraft& ac, std::vector<Aircraft*>& hs);      // 網頁版 Array.sort：穩定排序（std::stable_sort）
public:
  void cycleTarget(Aircraft& ac);
  Aircraft* peekNextTarget(Aircraft& ac);
private:
  struct NextPick { Aircraft* pick; std::vector<Aircraft*> recent; };
  NextPick nextTargetOf(Aircraft& ac, std::vector<Aircraft*>& hs);
public:
  void retargetForWeapon(Aircraft& ac);
  void damage(Aircraft& target, double amount, Aircraft* source, const std::string& cause, const std::string& part = "");
  bool hurtPlayer(double frac, const std::string& cause, Aircraft* other = nullptr);
private:
  void bump(Aircraft& ac, double amount, Aircraft& other);
public:
  void destroy(Aircraft& victim, Aircraft* killer, const std::string& cause);
private:
  Vector3 _pbDir; Vector3 _pbEnd;
  // ---- 第二關（AzrSimS2.cpp）
  bool s2Frozen(const Aircraft& ac) const;
  bool s2PartOff(const Aircraft& ac, const Aircraft& g) const;
  bool s2PartHit(Aircraft& target, double& amount, const std::string& cause, const std::string& part);
  void s2Share(Aircraft& target, double amount, Aircraft* source, const std::string& cause, const std::string& part);
  void s2Collide();
  void s2Rules();
  Aircraft* partBehindProxy(const Vector3& p0, const Vector3& p1, Aircraft& proxy, const std::function<double(const Aircraft&)>& rOf);
public:
  void stepProjectiles(double dt);
  void step(double dt);
private:
  void rules(double dt);      // 作戰區邊界、勝敗
  struct Boom { double t; Vector3 p; };
  std::vector<Boom> lastBooms;
  void updateBooms(double dt);
public:
  bool isStealth(const Aircraft& ac) const;
private:
  void updateStealth(double dt);
public:
  void endMission(const std::string& r, const std::string& reason) { if (result.empty()) finish(r, reason); }
private:
  void finish(const std::string& r, const std::string& reason);
public:
  double valueOf(const Aircraft& ac) const;
  int missilesOn(const Aircraft& t) const;
};

} // namespace sim
} // namespace azr
