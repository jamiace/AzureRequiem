// src/ai/AIController.ts：AI（敵機、僚機、自動飛行展示共用）
//   實作：AzrAIController.cpp（決策、每幀控制）、AzrAIDemo.cpp（自動飛行）、AzrAIStage2.cpp（第二關）；第二關、打地面目標的還沒寫（有宣告沒實作）。AI 只能產生和玩家相同的 ControlInput，透過同一套飛行物理與兵裝行動。
//   欄位宣告順序照網頁版：thinkTimer = rand(0, 0.5) 在 evadeSide = randSign() 之前，建構時依序各抽一次亂數（見 RANDOM_SITES.md）
#pragma once
#include "AzrAircraft.h"
#include "AzrS2State.h"

namespace azr {
namespace sim {

/** 'formation' | 'ingress' | 'engage' | 'extend' | 'evade' | 'recover' */
using AIState = std::string;
const std::map<std::string, std::string>& AI_STATE_LABEL();

/** 編隊位置（右、上、後；公尺） */
extern const double FORMATION_SLOTS[4][3];
extern const double COVER_SLOTS[4][3];
inline double smooth01(double x) { const double t = std::min(1.0, std::max(0.0, x)); return t * t * (3 - 2 * t); }

class AIController {
public:
  // 網頁版建構子的 public 參數（TS 先指派參數屬性，再跑欄位初始值）
  Aircraft* ac;
  Sim* sim;
  int index;
  bool demo;

  AIState state = "ingress";
  AIStyle style;
  SkillLevel skill;
  bool isWingman = false;
  std::optional<Vector3> guard;
  struct LaunchDeparture { Vector3 direction; double until; };
  std::optional<LaunchDeparture> launchDeparture;
  double thinkTimer = rand(0, 0.5);      // 亂數（宣告順序 1）
  double stateTimer = 0;
  double engageTimer = 0;
  double retargetTimer = 0;
  double fireDelay = -1;
  double lastLaunch = -99;
  bool wantHighG = false;
  double evadeSide = randSign();          // 亂數（宣告順序 2）
  Vector3 extendDir;
  double extendTime = 6;
  Vector3 noise;
  Vector3 noiseTarget;
  double noiseTimer = 0;
  std::set<int> flareDecided;             // 飛彈 id（網頁版 Set<number>，只用 has／add）
  double psmTimer = 0;
  double gunBurst = 0;
  double gunRest = 0;
  Missile* threat = nullptr;
  std::string note;
private:
  AIGroup grpBase;
public:
  /** 這架飛機的 AI 群組參數（群組共通值＋僚機個別值＋override＋對 Tyrant／Stingray 的覆寫） */
  AIGroup grp() const;
  /** 劇情指定的參數；空 = 用群組的共通值 */
  std::optional<AIGroupPartial> override;
private:
  bool vsTyrant = false;
  bool vsStingray = false; double s2Until = 0; double s2Next = 0; Aircraft* s2Part = nullptr;
  double demoClose = 0;
  double cruiseCourse = 0;
  double cruiseAltitude = 0;
  bool cruiseReturning = false;
  double cruiseTurnSide = 0;
  double cruiseLeg = 0;
  double cruisePitch = 0;
  double cruiseRudder = 0;
  double cruiseBank = 0;
  double cruiseElevator = 0;
  bool abOn = false; double stateTimerAB = 0;
  bool hgLast = false; double hgHold = 0;
  double dSpeed = 250; double dThr = 0.6; bool dBrk = false;
  Vector3 formPrev; double formPrevT = 0; Vector3 formVel; Vector3 formFwd{1, 0, 0}; Quaternion formQ;
public:
  Vector3 formSlot;
  /** 劇情指定的位置（第二關試探：飛到發射位置再射） */
  struct ScriptGo { Vector3 pos, vel; std::optional<Vector3> look; Aircraft* gun = nullptr; bool hasGun = false; /* gun 欄位有寫（可能是 null） */ };
  std::optional<ScriptGo> scriptGo;
  /** ANZU 的舊一批 UAV 自毀倒數中：全速衝向這個目標 */
  Aircraft* ram = nullptr;
private:
  std::optional<double> formBank;
  struct FormDirect { double pitch, roll, yaw, thr, brake; bool hg; };
  std::optional<FormDirect> formDirect;
  Vector3 formAcc; double formThrI = 0; bool formAB = false; double formW = 0;
public:
  /** 閃飛彈的飛行技巧 0～1 */
  double mastery = 0;
private:
  bool evadeCommitted = false;
  std::map<int, std::string> evadePlan;   // 飛彈 id → 'cold' | 'beam'（只用 get／set／delete，順序不影響結果）
  bool canOutrun(const Missile& m, double dist);
public:
  /** Tyrant 的援護 */
  struct Assist { double until; Aircraft* member; Aircraft* foe; };
  std::optional<Assist> assist;

  AIController(Aircraft* ac, Sim* sim, int index, bool demo = false);
  /** 這一架自己的命中率；空 = 用群組的 */
  std::optional<double> accFix;
  /** 套用群組倍率（積極度、命中率、閃躲） */
  void applyGroup();
private:
  SkillLevel baseSkill;
public:
  WingOrder order() const;      // sim.wingOrderOf(ac)
  void onOrder();               // thinkTimer = rand(0.1, 0.4)
  /** 被直接搬到新位置：編隊位置重新算起（網頁版 formUpWingmen 的 ai.formPrevT = 0） */
  void resetFormation() { formPrevT = 0; }
  void setState(const AIState& s) { if (state != s) { state = s; stateTimer = 0; } }
private:
  double pilotMissileTime(const Missile& m, double distance, double closing);
  void think();
  void startExtend();
  Aircraft* laserTarget = nullptr;
  double nextLaserTargetAt = 0;
  void continueLaserAttack();
public:
  /** 自動飛行中玩家手動選的目標／兵裝（優先於 AI） */
  Aircraft* manualTarget = nullptr;
  int manualWeapon = -1;
  /** 玩家最後一次輸入的時間 */
  double manualAt = -99;
private:
  bool manualIdle();
  bool weaponHeld();
  bool targetHeld();
  void pickTarget();
public:
  Aircraft* rescueOf = nullptr;
private:
  Aircraft* demoPick(std::vector<Aircraft*>& hs);
  double circleT = 0;
  bool dHG = false;
  struct Bfm { std::string m; double since = 0, lastAt = -99; } bfm;        // m: '' | 'yoyo' | 'extend'
  struct DemoBreak { double until = -1, side = 1; Aircraft* from = nullptr; } demoBreak;
  struct DemoMode { std::string m; double since = -99; } demoMode;
  Aircraft* gunTrack = nullptr;
  struct SpeedCmd { double speed; bool highG; bool brake; };
  SpeedCmd demoEngage(double dt, Aircraft& t, double corner, Vector3& aim);
  SpeedCmd demoEvade(double dt, const Missile& m, Aircraft* t, const Vector3& to, double tti, double agl, double corner, Vector3& aim);
  Vector3 cloakContact;
  Vector3 cloakVelocity;
  double cloakSeenAt = -INF;
  double cloakRippleAt = -INF;
  double cloakShotAt = -INF;
  void observeStingray();
  bool aimAtCloakedStingray(Vector3& aim);
  Aircraft* wingStingrayPart(Aircraft* pick, bool chased);
  bool stingrayTargets(std::vector<Aircraft*>& hs, Aircraft*& out);
  bool partScore(Aircraft& h, double R, double off, bool chased, bool uavMany, double& sc);
  void stage2Override(double corner, Vector3& aim, double& wantSpeed, bool& highG, bool& psm, bool& hardBrake, bool& calm);
  void followStage2Goal(const PilotGoal& g, Vector3& aim);
  void blindShot(int slot);
  bool cruiseStingray(Vector3& aim);
  double chaseStingraySpeed(double corner);
  bool returningToResupply = false;
  struct GunTry { double t0 = -1, prog = 0; } gunTry;
  double hullGunT = 0; double hullGunLast = -1;
  void updateResupplyIntent();
  double orderT = 0; double orderAt = -99;
  void demoOrders(double dt);
  double losRate(const Aircraft& t);
  void demoTLS(Aircraft& t, double R, double ATA);
  struct Gnd { std::string phase = "approach"; double since = -99, side = 1; } gnd;      // 'approach' | 'dive' | 'egress'
  SpeedCmd demoGround(double dt, Aircraft& t, double corner, Vector3& aim);      // brake 不用
  struct BossRun { std::string phase = "in"; double since = 0, side = 1; } bossRun;    // 'in' | 'out'
  SpeedCmd demoBoss(double dt, Aircraft& t, double corner, Vector3& aim);
  bool s2BeamAvoid(Vector3& aim);
  double dodgeEvalT = -1;
  struct DodgeCache { Vector3 dir; double a; bool sure; bool flare; };
  std::optional<DodgeCache> dodgeCache;
  const DodgeCache* s2PredictDodge();
  bool storyScripted();
  bool s2Dodge(Vector3& aim);
  bool demoFits(const std::string& id, const Aircraft& t);
  bool demoShotOk(double R, double AA);
  bool mslReadyHighPk(const Aircraft& t);
  bool pkWindow(double R, double AA) const;
  bool salvoOk(double R, double AA, double ATA) { return ATA < 0.5 && ((R < 2400 && AA < 1.3) || R < 1200); }
  void demoAfterFire(Aircraft& t, double R, double AA, double ATA);
  void demoWeapon(Aircraft& t);
  void chooseWeapon();
  bool unseen(const Aircraft* h);
public:
  void update(double dt);
private:
  bool hullResisted(const Aircraft* t, const std::string& id);
  bool partGunSafe(const Aircraft& t);
  bool missilesOut();
  bool canHurtHull(const Aircraft& t);
  void updateCore(double dt);
  bool cruiseBack = false;
  double salvoAt = -1;
  Aircraft* salvoTarget = nullptr;
  double goalSpeed = 0;
  double probeShotAt = -99;
  double probeCommitUntil = 0;
  void followGoal(const PilotGoal& g, Vector3& aim);
  void demoCruise(Vector3& aim);
  void flyFreeCruise(double dt);
  void steerFreeCruise(double courseDelta, double dt);
  void calmSteer(const Vector3& aim);
  void demoSteer(const Vector3& aim, bool hard, double dt);
  void trackSteer(const Aircraft& t, const Vector3& dir, double range);
  void laserSteer(const Aircraft& t);
  void gunSteer(const Aircraft& t);
  double sP = 0; double sR = 0; double sY = 0; double sFine = 1;
  Vector3 tvF; Aircraft* tvOf = nullptr;
  int evadingMissileId = -1;
  double beamSide = 1; double beamT = -99;
  void steer(const Vector3& aim, bool hard);
  void fireControl(double dt, Aircraft& t, double dist, double off);
};

} // namespace sim
} // namespace azr
