// src/game/Stingray.ts：第二關的關卡導演（ANZU／Stingray 雲中巨艦：部件、匿蹤、震盪束、UAV、RAVEN 1、台詞流程、墜毀）
//   實作在 AzrStingray.cpp（行為）、AzrStingrayBoss.cpp（魔王戰）；台詞流程表 AzrStingrayLines.generated.h 由 tools/ue/export-stingray-lines.mjs 產生。
//   對 Sim 來說它和 Director 是同一組介面（story、music、muteKill、firstWaveAt、startAltitude、damageMul、preferTarget、assist、
//   onDestroyed、onDamage、onMissileEnd、onResult、afterFlight、pilotGoal、update…）：Sim 用 Story 介面（AzrSim.h）同時接兩種導演。
//   亂數：模組層的 rnd(a, b) = a + Math.random() * (b - a)；欄位 flickT = rnd(8, 15) 在建構時抽（宣告順序見下方），見 RANDOM_SITES.md
#pragma once
#include "AzrGround.h"
#include "AzrS2State.h"

namespace azr {
namespace sim {

constexpr double BURN_SEC = 15, BURN_FADE = 4;
constexpr double ANZU_CINE_SEC = 15;
constexpr double CRASH_START_FT = 2700;
extern const double CRASH_DIVE;      // 10°
extern const double CRASH_FWD;       // (500 / 3.6) * cos(10°)

/** 台詞流程的一步：台詞鍵、停頓秒數，或條件函式（回傳 true 才往下走） */
struct RunStep {
  enum class Kind { Key, Wait, Fn } kind = Kind::Key;
  std::string key; double sec = 0; std::function<bool()> fn;
  RunStep(const char* k) : key(k) {}
  RunStep(const std::string& k) : key(k) {}
  RunStep(double s) : kind(Kind::Wait), sec(s) {}
  RunStep(int s) : kind(Kind::Wait), sec(s) {}
  RunStep(std::function<bool()> f) : kind(Kind::Fn), fn(std::move(f)) {}
};
using Steps = std::vector<RunStep>;
struct Run {
  Steps steps; size_t i = 0; double wait = 0; bool busy = false; double pr = 1; bool force = false; std::string lane;
  std::function<void()> onEnd; std::function<bool()> ok; std::function<void()> onStart; bool keep = false;
};
using RunPtr = std::shared_ptr<Run>;
/** 網頁版 say 的第二個參數（沒寫 = 預設）；寫法：Opt().Lane("c").Ok(…) */
struct SayOptS2 {
  using Opt = SayOptS2;
  std::optional<double> pr; bool force = false; std::function<void()> onEnd; bool clear = false, cut = false; std::string lane; std::function<bool()> ok; std::function<void()> onStart; bool keep = false;
  Opt& Pr(double v) { pr = v; return *this; }
  Opt& Force() { force = true; return *this; }
  Opt& End(std::function<void()> f) { onEnd = std::move(f); return *this; }
  Opt& Clear() { clear = true; return *this; }
  Opt& Lane(const std::string& l) { lane = l; return *this; }
  Opt& Ok(std::function<bool()> f) { ok = std::move(f); return *this; }
  Opt& Start(std::function<void()> f) { onStart = std::move(f); return *this; }
  Opt& Keep() { keep = true; return *this; }
};

namespace stingray_detail {
constexpr double HOLD_BACK = 15240;
/** 本體外形點＋左右翼端＋機首（觸地判定用） */
const std::vector<Vec3a>& GROUND_PTS();
/** 震盪束遮擋判定用的球：STINGRAY_HULL ＋ GROUND_PTS 最後三點與 STINGRAY_PRONGS（半徑 0） */
const std::vector<std::array<double, 4>>& BEAM_HULL();
inline std::string M(const std::string& n) { return "M2-" + n; }
/** 台詞流程（V）：每一步是台詞編號（字串）或停頓秒數（數字）；條件步驟在程式裡插入 */
const std::map<std::string, Steps>& V();
const std::map<std::string, std::vector<std::string>>& KILL();
struct Pin { std::vector<std::string> on, clear, self, many, manyClear, longOn, longClear; };      // long → longOn（C++ 關鍵字）
const std::map<std::string, Pin>& PIN();
const std::set<std::string>& OPEN_CH();
const std::vector<std::pair<double, std::vector<std::string>>>& DIST_CALL();
/** 用 Math.random（全域亂數） */
inline double rnd(double a, double b) { return a + mathRandom() * (b - a); }
constexpr double SWEEP_END = 2;
struct Wander { double R, box, hard; };
constexpr Wander WANDER{18000, 28000, 38500};
double wanderExcursion(double x, double z, double h, double d, double v);
struct XZ { double x, z; };
struct D02Pos { XZ wave1, chase, escape, lost; };
constexpr D02Pos D02_POS{{-43500, 43000}, {53600, -30500}, {-4500, -55000}, {1200, -38900}};
constexpr double TRAIL_SEE = 20000, GLASS_SEE = 4000, ANALYZE_SEC = 10, BAR_SEC = 1.6;
extern const double SINK_DIVE;       // 15°
}

class BossPart : public GroundUnit {
public:
  // readonly bossPart = true → 建構時設定 Aircraft::bossPart
  PartKind part;
  std::string node;
  Vector3 local;
  /** 引擎的噴口位置（機體座標） */
  std::optional<Vector3> ex;
  // proxyOf：沿用 Aircraft::proxyOf（網頁版這裡宣告成 BossPart | null，實際只放本體）
  BossPart* proxyPart() const { return static_cast<BossPart*>(proxyOf); }
  double laserT = 0; Aircraft* laserTarget = nullptr;
  double burstT = -1;      // 上一次受到範圍傷害的時間
  /** CIWS：下一次可以攔截飛彈的時間 */
  double icd = 0;
  bool laserOn = false; Vector3 laserOff;
  /** 雷射光束：網頁版 lasers 清單和 beamRef 指同一個物件，所以用 shared_ptr */
  struct Laser { Vector3 s, e; double until = 0; bool hit = false; BossPart* from = nullptr; std::optional<Vector3> off; bool track = false; };
  std::shared_ptr<Laser> beamRef;
  /** super(part 是 sam／aagun 就用那一種，否則 'boss', 'enemy', 500 + index)；def 換成 S2:part（C.part[part] 的名稱、半徑、耐久） */
  BossPart(const PartKind& part, const std::string& node, int index, std::optional<double> r = std::nullopt);
  bool isHull() const override { return part == "hull"; }
  bool boss() const override { return part == "hull"; }
  std::string label() const override { return def->shortName; }
  std::string name() const override { return def->shortName; }
};

/** 'none' | 'vis' | 'hid' | 'p3vis' | 'charge' | 'fire' | 'post' | 'p4gap' | 'p4idle' */
using Seq = std::string;

class StingrayDirector {
public:
  // ---- 和 D01 導演相同的介面
  bool story = true;
  int music = 0;
  std::set<int> muteKill;
  struct SName { std::string name = "D02 CLOUD LEVIATHAN"; } S;
  int tyrantWave = -1;
  double assistChance = 0;
  double firstWaveAt() const { return 9999; }
  double startAltitude() const { return 20000 * 0.3048; }
  double p4LockUntil = -1;
private:
  double barT = -1;
  bool dmgOK = false;
public:
  double barK() const;
  bool partAllowed(const BossPart& p) const;
  double reviveFxT = -1;
  bool coreAlive() const { return core && core->alive; }
  double damageMul(Aircraft& target);
  Aircraft* preferTarget(Aircraft& ac);
private:
  void checkRavenTakeover();
  void updateHoldBack(std::vector<Aircraft*>& drones);
public:
  bool ravenOffLimits(const Aircraft& h);
  bool assist(Aircraft&) { return false; }
  void onMissileEnd(Missile&) {}
  /** 'intro' | 'wave1' | 'gap' | 'wave2' | 'raven' | 'search' | 'reveal' | 'boss' | 'end' */
  std::string stage = "intro";
  /** 'travel' | 'search' | 'trails' | 'approach' | 'analyze' | 'ident' | 'probe' */
  std::string sub = "travel";
  bool analyzing() const { return stage == "search" && sub == "analyze"; }
  Vector3 pos; Quaternion quat; Vector3 fwd{0, 0, -1}; Vector3 vel;
  BossPart* hull = nullptr;
  std::vector<BossPart*> parts;
private:
  BossPart* core = nullptr;
public:
  bool cloaked = true; double cloakK = 1;
  bool revealed = false;
  int phase = 0;
  Seq seq = "none"; double seqT = 0;
  struct Ripple { double x, z, t; };
  std::vector<Ripple> ripples;
  struct Jam { bool on = false; double until = 0, next = 30; int count = 0; } jam;
  double distKm = -1;
  struct Beam { Vector3 aimPoint, origin, dir{0, 0, -1}; double charge = 0; bool firing = false; int shots = 0; double dur = 0, fireDur = 0, t = 0; bool dirLocked = false; } beam;
private:
  Vector3 beamAnchor;
  Vector3 beamRay;
  Vector3 beamHullDelta;
  Quaternion beamInverse;
public:
  std::optional<double> countdown;
  double blackoutUntil = -1;
  double pushT = -99;
  struct Shadow { Vector3 pos; double a, cx, cz, r; bool alive; };
  std::vector<Shadow> shadows;
  std::vector<std::shared_ptr<BossPart::Laser>> lasers;
  bool sinking = false;
  bool hpZero = false;
private:
  FlagMap f;
  TimeMap t0;
  struct Wd { double x = 15800, z = -35300, h, wx = 0, wz = 0, tw = 0, guard = 0, chk = 0; bool init = false; Wd(); } wd;      // h = atan2(-0.808, 0.588)
  double alt;                                   // = C.path.alt
  std::vector<BossPart*> proxies;
  struct Uav { Aircraft* ac; int batch; std::optional<double> deadT, doomAt, prevD, pickT; };
  std::vector<Uav> uavs;
  int batch = 0;
  int uavWave = 0;
  double rippleNext = 0; std::vector<Ripple> pend;
  int doubleRipples = 0;
  bool resync = false;
public:
  int decloaks = 0;
private:
  bool bossHit = false;
  double searchT = 0;
  double confirmT = 0;
  bool nearOnce = false;
  double jamBlockedUntil = -1;
  double beamLockLeft = 1;
public:
  bool beamLead = false;
private:
  Vector3& beamAimPos(const Aircraft& a, double left, Vector3& out);
  bool beamVesper = false;
  bool charge1Done = false;
  RunPtr charge1Run;
  double beamHoldT = 0;
public:
  bool beamWarned() const { return warnGot; }
  bool warnGot = false;
private:
  /** 台詞說完時的掛鉤（'M2-10090'、'M2-10080'） */
  std::map<std::string, std::function<void()>> lineHooks;
public:
  bool unknownWarn() const;
  bool beamLocked() const;
private:
  Aircraft* beamTarget = nullptr;
  Vector3 beamOff;
  std::set<int> beamHit;
  int cdSaid = 0;
  int p4shots = 0;
  double kingPinT = -1;
public:
  double endT = -1;
  double sprayT = -1;
  double seaT = -1; double crashT = -1;
private:
  void crashBoom();
  bool F(const char* k) const { const auto it = f.find(k); return it != f.end() && it->second; }
  double T0(const std::string& k, double d) const { const auto it = t0.find(k); return it == t0.end() ? d : it->second; }      // t0[k] ?? d
  void clearScene(bool purge = false);           // emit scene { ids: [], pr: 0, clear, cut }
  std::vector<Aircraft*> dronesOf90() const;
  void behindAt(double dist, double high, Vector3& out) const;
  Vector3 w1c{-25000, 0, 25000};
  double distStep;                              // = C.base.startKm
  double revealT = -1;
  double bumpT = -1;
  double flickT;                                // = rnd(8, 15)：在建構子的成員初始化依序抽（見 RANDOM_SITES.md）
  int hideBatch = 0;
  double cleanT = 0;
  Sim* sim;
public:
  explicit StingrayDirector(Sim& sim);
private:
  bool once(const std::string& k);
public:
  bool musicFull() const;
private:
  void setMusic(int n, double fade = 0);
  double cruiseAt = -1;
  std::optional<std::vector<Aircraft*>> w1Music;
  void battleOver();
public:
  bool wave2Active() const { return stage == "wave2"; }
private:
  std::vector<RunPtr> runs;
  using Opt = SayOptS2;
  /** key = V 的流程名稱，或直接給步驟 */
  RunPtr say(const std::string& key, const Opt& opt = Opt());
  RunPtr say(const Steps& steps, const Opt& opt = Opt());
  void sayOne(const std::vector<std::string>& keys, double cool = 0, const std::string& tag = "");
  void tickRuns(double dt);
  std::string pickGlassLine();
  bool talking(const RunPtr& r) const;
  void objective(const std::string& en, const std::string& zh);
  Aircraft* wing(const std::string& slot);
  std::vector<BossPart*> engines();
public:
  int enginesLeft() const;
private:
  BossPart* emitter() { return core; }
  std::vector<BossPart*> alive(const PartKind& kind);
public:
  const decltype(StingrayParams::collide)& collideCfg() const;      // C.collide（匿名結構）
  const std::map<std::string, double>& hullResist() const;
  double hpFrac() const;
  bool jamming() const { return jam.on; }
  struct Ghost { Vector3 pos, vel; };
  std::vector<Ghost> ghosts;
  struct Threat { double aa = -1, laser = -1; } threat;
  bool visible() const { return revealed && !cloaked; }
  Aircraft* raven = nullptr;
private:
  struct Rv { Vector3 pos; double h = 0, spd = 230, tx = 0, tz = 0, ty = 0; std::function<Vector3()> follow; } rv;
public:
  std::optional<Vector3> lostMark;
private:
  void spawnRaven(double x, double z, double yFt, double headDeg);
  void ravenTo(double x, double z, double yFt, double spd, std::function<Vector3()> follow = nullptr);
  Aircraft* ravenLast = nullptr;
  void ravenGone(bool shot = false);
public:
  void afterFlight(double dt);
  void setup();
private:
  void wanderPick();
  void wander(double dt);
public:
  double crashCloudBase = 2700;
private:
  Vector3 crashPoint;
  double crashStartT = 0;
  bool crashClr = false;
  bool downADone = false;
public:
  bool directorHold = false;
  struct CrashFrame { Vector3 o, h; };
  CrashFrame crashFrame() const { return {crashPoint, crashHeading}; }
  void crashRestart();
  double crashElapsed() const;
  bool crashRunIn() const { return false; }
  Vector3& crashLeadPosition(Vector3& out);
  Vector3& crashLeadAt(double remaining, Vector3& out);
private:
  double crashContactHeight() const;
  double crashDropHeight() const;
public:
  double crashCloudBaseFt = 2700;
private:
  double crashDropH = 0;
public:
  double crashAltitude() const;
  double crashFwd() const { return CRASH_FWD; }
  const Vector3& crashFlightHeading() const { return crashHeading; }
private:
  Vector3 crashHeading;
public:
  bool crashCameraActive() const;
  /** 'search' | 'reveal' | '1'～'4' | 'end' */
  void debugStage(const std::string& next);
private:
  struct Wob { double sd = 0, sdV = 0, nd = 0, ndV = 0; } wob;
public:
  struct SkimWobble { double roll, pitch, yaw, sideDown, noseDown, s; };
  std::optional<SkimWobble> skimWobble();
private:
  Vector3 blastOffset;
  void place(double dt);
public:
  double beamFadeSec() const;
  /** 起點取 ANZU 的發射口、方向對準 point */
  void beamLineTo(const Vector3& point, Vector3& origin, Vector3& dir);
  void beamShift(Vector3& origin, const Vector3& dir, Vector3* aim = nullptr);
  Vector3& beamSource(const Vector3& direction, Vector3& out);
  void update(double dt);
private:
  double dH(const Vector3& a, const Vector3& b) const { return hypot2(a.x - b.x, a.z - b.z); }
  double nearAlly(const Vector3& p);
  double hullDist(const Aircraft& a);
public:
  int coolingCount() const;
  double partialReveal();      // 畫面也要讀：透出幾成
private:
  bool allCiwsDead() const;
  std::vector<Aircraft*> wings();
  Missile* wingShot(Aircraft* w, double side = 0);
  std::map<Aircraft*, std::vector<double>> icptOf;      // 網頁版 Map<Aircraft, number[]>（只用 get／set）
public:
  int recentIntercepts(Aircraft& a, double win = 45);
  int intercepts = 0;
private:
  double lastIcptT = -1;
  void flowEarly(double dt);
  void ravenNorth();
  void markLost();
  bool engaged(const std::vector<Aircraft*>& list, double range);
  void ravenChased();
  Vector3 lossPoint{1200, 0, -38900};           // (D02_POS.lost.x, 0, D02_POS.lost.z)
  void planRavenLoss();
  Vector3 inboundDir{0, 0, 1};
  std::string anzuScript = "hold";              // '' | 'hold' | 'inbound' | 'east'
  bool holdInit = false;
  double analyzeT = 0;
  int anLostN = 0;
  void flowSearch(double dt);
  RunPtr gRun;
  RunPtr briefRun;
  void startTrails();
  void startGlass();
  std::optional<std::map<std::string, double>> trailTask;
  std::map<std::string, double> probeAng;
  void rollProbeAng(const std::string& slot);    // 用 rnd 兩次（wing3）或一次
  Vector3 _st;
  const Vector3* stationOf(Aircraft& w);
  bool atStation(Aircraft& w);
  void driveWings();
  Missile* scriptShot(Aircraft* w, double side = 0);
  void startProbe();
  RunPtr outlineRun;
  void updateProbe(double dt);
public:
  std::optional<PilotGoal> pilotGoal();
  int probeShots = 0;
  bool baitWanted();
private:
  double baitNext = 0;
  struct CiwsTask { BossPart* ciws; double since, fireAt; };
  std::map<Aircraft*, CiwsTask> ciwsTask;
  std::map<Aircraft*, double> ciwsRoll;
  BossPart* nearestCiws(Aircraft& w);
  void updateCiwsHelp();
  void updateBait();
  std::set<Aircraft*> baitHelp;
  std::map<Aircraft*, double> baitRoll;
  void updateBaitHelp();
  bool playerFired = false;
  std::map<BossPart*, double> est;
  double estPrev = 0; double actPrev = 0; double estSoonT = -99; int resetN = 0;
  struct EstCount { int n; double soonest; };
  EstCount estCount();
  void updateEstimates();
  void onIntercept(BossPart& by);
  void startWave(int i);
public:
  void onDestroyed(Aircraft& victim, Aircraft* killer);
  void onDamage(Aircraft& target, Aircraft* source);
  bool vetoDestroy(Aircraft& target);
  void onResult(const std::string& r, const std::string& reason);
private:
  void spawnUavs(int n, const Vector3& from, double headingDeg, int wave, bool disperse = false);
  void releaseUavs(int n, bool doomOld = true);
  void updateUavDoom();
  std::vector<Uav*> uavAlive(std::optional<int> batch = std::nullopt);
  void selfDestruct(int batch);
  void addShadow();
  void rippleTick(double dt);
  void skipToSearch();
  void startFight();
  void updateDistance(double dt);
  void updateJam(double dt);
public:
  double confirmK() const { return analyzing() ? std::min(1.0, analyzeT / stingray_detail::ANALYZE_SEC) : 0; }
private:
  void updateIntercept(double dt);
  struct Aam { Missile* m; Vector3 from; };
  std::vector<Aam> aams;
  /** 網頁版 (m as any).s2By／s2Roll：每枚我方飛彈被哪幾座攔過、各座擲骰的結果（飛彈整場不釋放，用指標當鍵） */
  struct IcptInfo { bool seen = false; std::set<BossPart*> by; std::map<BossPart*, bool> roll; };
  std::map<Missile*, IcptInfo> icptInfo;
  std::set<Aircraft*> guardInit;                  // 網頁版 s2GuardNext === undefined 判斷用
  double ciwsNext = 0;
  double samT = 0; double nextAam = 0; double samRoll = 0; double gunRoll = 0; double gunT = 0; double gunBurst = 0; double gunCd = 0; BossPart* gunBy = nullptr; Aircraft* gunAt = nullptr;
public:
  struct GunOn { BossPart* gun; Aircraft* at; };
  std::optional<GunOn> aagunOn() const;
  bool isAam(const Missile* m) const;
  struct GunAimS2 { BossPart* by; Aircraft* at; };
  std::optional<GunAimS2> gunAim() const;
private:
  void updateUavGuard();
  int difficultyLevel();
  void updateDefense(double dt);
  void updateShadowHits();
  void startBoss();
  void refillPlayer();
public:
  bool pristine = false;
private:
  double cineEnd = -1;
  void startCine();
public:
  bool debugAnzuCut();
private:
  bool updateCine();
  void setCloak(bool on);
public:
  bool partsLive = false;
private:
  bool cloakForced = false;
  bool revealTalkDone = false;
  std::vector<RunPtr> revealRuns;
  void missionChange();
  void afterReveal();
  void forceCloak();
  void goLive();
  void updateBoss(double dt);
  struct PinState { double t = 0, on = 0; bool said = false, kingBusy = false, many = false, longOn = false; };
  std::map<std::string, PinState> pin;
  void updatePinned();
public:
  int uavsAlive() const;
private:
  double cloakSec(const std::string& k);        // 'on' | 'off'
  void roll();
  void enterP2();
public:
  double p3LockUntil = -1;
private:
  double p3RestoreAt = -1;
public:
  bool partsLocked() const;
  bool attackable() const;
  bool repairing() const;
  bool p3NoBox = false;
private:
  void enterP3();
  double p3UavAt = -1;
  void p3Open();
  void p3Restore();
  void enterP4();
  void beamStart(double charge, double fire);
  void aimBeam(double maxStep, double tracking = 1, double sweep = 0, bool scanning = false);
  void trackBeam(double dt, double left);
  void updateCharge(double dt);
public:
  double beamPlayerDmg();
private:
  bool beamHitAny = false;
  RunPtr beamTalk;
public:
  bool cdDone = false;
private:
  void updateFire(double dt);
  void beamStop();
  void onBossDown();
public:
  void onResupplyOut();
  /** 補給完成：重建玩家的 WeaponSystem（sp1／sp2 換成選的），回到戰場；最後一句用 Math.random 挑 */
  void resupplyDone(const std::optional<std::string>& sp1, const std::optional<std::string>& sp2);
};

} // namespace sim
} // namespace azr
