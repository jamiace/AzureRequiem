// src/game/D03Mission.ts：第三關「淡水河口保衛戰」的關卡導演（Hastur、Yellow Sigh、會議中心、干擾能力）的逐行移植
//   流程（phase）：contact 不明接觸 → ys1 首輪 Yellow Sigh → chase 往南 → tunnel 觀音山隧道 → ambush 伏擊 → city 保護會議中心 → down 擊墜 → end
//   Hastur 的位置由 afterFlight 直接算（不用飛行物理）。畫面、HUD、聲音只讀這裡的公開狀態
//   省略：無（debugPhase 也搬了，測試開關用）
#pragma once
#include "AzrGround.h"
#include "AzrSimTypes.h"
#include <functional>
#include <map>
#include <set>

namespace azr {
namespace sim {

/** 可調參數（網頁版 M3，數值相同） */
struct M3Params {
  double hasturHp = 1300, preCityCap = 0.3, plasmaResist = 0.7, ys1Sec = 45, ysReach = 2, ceilAGL = 2200;
  double ysCitySec = 20, ysCityGap[2] = { 40, 55 }, ysCityShare = 0.6, centerHp = 1000, ysCenterCap = 0.12, centerGunMul = 0.15, evacSec = 300;
  double cruise = 255, dance = 285, run = 330, maxG = 11, danceG = 6.5, tunnel = 250, pulseMach = 6, pulseSec = 1.5, roundSec[2] = { 16, 22 };
  double deafSilent = 3, deafRecover = 9, chaseDist = 6000 * 0.3048, chaseLostSec = 15, chaseWarnSec = 4;
  int ffLimit = 3; double ffGap = 2; int ys1Max = 9999, ysCityMax = 9999; double ysCityR = 7000, groundVsHastur = 0;
};
const M3Params& M3();
/** 'hud' | 'radar' | 'gauge' | 'laser' | 'audio' | 'visual' | 'blind' | 'pulse' | 'voice'（解鎖次序） */
const std::vector<std::string>& M3_ABILITIES();
/** Hastur 的機體資料（以 Su-47 為底；畫面上的模型在 Game/AzrHasturView） */
AircraftDefinition HASTUR_DEF();

/** Hastur：HUD／雷達用黃色（頭目） */
class HasturAc : public Aircraft { public: using Aircraft::Aircraft; bool boss() const override { return true; } };
/** 國際會議中心：不畫模型、不開火，只是被攻擊的目標 */
class CenterUnit : public GroundUnit { public: explicit CenterUnit(int index); };

class HasturDirector {
public:
  bool story = true;
  /** 遊戲裡開、和網頁版比對時關【我們訂的，和網頁版不同】：Mach 6 脈衝不往地底衝，位置不低於地面 120 m。網頁版沒有擋，會鑽到地下一萬多公尺 */
  bool keepAbove = false;
  /** 【試驗，預設關】移動照網頁版（每一步走兩次，實際約設定的兩倍快）一公分都不改，只把別人讀到的速度（飛彈和機砲的前置量）換成他真的在走的速度 */
  bool realVel = false;
  /** 輪到他自己飛之前，把他自己的速度放回去 */
  void ownVel() { if (velSwap && hastur) hastur->state.vel.copy(velOwn); velSwap = false; }
  int music = 0;
  std::set<int> muteKill;
  /** 'contact' | 'ys1' | 'chase' | 'tunnel' | 'ambush' | 'city' | 'down' | 'end' */
  std::string phase = "contact";
  Aircraft* hastur = nullptr;
  CenterUnit* center = nullptr;
  double centerGround = 0;
  int abilityStage = 0;
  bool identified = false;
  struct YellowSigh { double left, total; std::string target; std::vector<GroundUnit*> units; bool first; double centerHp0; };
  std::optional<YellowSigh> ys;
  double ysFlash = -99; int ysCount = 0;
  double evac = 0, barK = 0;
  /** 感知干擾：每項 = 結束的 sim.time；0 = 沒有 */
  struct Fx { double hud = 0, radar = 0, gauge = 0, audio = 0, visual = 0, blind = 0, blindWarn = 0, sensor = 0; } fx;
  std::vector<Vector3> fakes;
  struct GaugeOff { double spd = 0, alt = 0; } gaugeOff;
  struct Laser { Vector3 s, e; double until; };
  std::optional<Laser> laser;
  double pulseUntil = 0;
  struct Marker { Vector3 pos; std::string label; };
  std::optional<Marker> marker;
  bool playerInTunnel = false;
  double radioLoss = 0, deaf = 1, deafMuffle = 0;
  int ffCount = 0; double ffAt = -99;
  double lostT = 0;
  bool chaseRule() const { return phase == "tunnel" && !has("fail"); }
  struct LogLine { double t; std::string id, src; };
  std::vector<LogLine> log;

  explicit HasturDirector(Sim& s) : sim(&s) {}
  void setup();
  double hasturFrac() const { return hastur ? clamp(hastur->hp / hastur->maxHp, 0, 1) : 1; }
  double centerFrac() const { return center ? clamp(center->hp / center->maxHp, 0, 1) : 1; }
  double dmgPct() const { return jsRound(100 * (1 - hasturFrac())); }
  bool active(double until) const;
  double ysLeft() const { return ys ? std::max(0.0, ys->left) : 0; }
  bool pulsing() const;
  double damageMul(Aircraft& target, Aircraft* source = nullptr, const std::string& cause = "");
  void onDamage(Aircraft& target, Aircraft* source);
  void onDestroyed(Aircraft& victim, Aircraft* killer);
  void onResult(const std::string& r, const std::string& reason);
  void update(double dt);
  void afterFlight(double dt);
  /** 測試用：'ys1' | 'tunnel' | 'city' | 'final' */
  void debugPhase(const std::string& p);
  /** 比對用：Hastur 的飛法（'goto'…）與轉向目標 */
  const std::string& flyMode() const { return ctl.mode; }
  int pathIndex() const { return ctl.pi; }

private:
  Sim* sim;
  Vector3 velOwn, posWas; bool velSwap = false, posSeen = false;
  FlagMap f; TimeMap t0;
  struct Ctl { std::string mode = "goto"; Vector3 p; double spd = 255, g = 6.5; Vector3 anchor; double r = 3500, ang = 0, dir = 1; std::vector<Vector3> path; int pi = 0; double breakT = 0; Vector3 breakP; } ctl;
  std::vector<GroundUnit*> estuary, city;
  double nextYs = 0, nextShot = 0, nextRun = 0; int runShots = 0; double runHp = 0, plasmaNext = 6;
  struct Round { std::vector<std::string> list; double next, end; };
  std::optional<Round> round;
  std::vector<std::string> lastRound;
  int spoofGroup = 0; std::set<std::string> castFirst;
  struct TunnelState { bool inside = false, passed = false; double s = 0; } tunnelState;
  Vector3 lurk; double ambushSide = 1; bool sawHit = false;
  double deafSeg = 0; bool deafOn = false; double deafLv = 1;
  std::map<Aircraft*, double> ffLast;
  std::string failReason = "國際會議中心失守";

  struct Say { double pr = 1; bool keep = false, cut = false, clear = false, glitch = false, jump = false; std::optional<double> delay; std::map<std::string, std::string> names; std::function<bool()> ok; std::function<void()> done; };
  bool has(const char* k) const { const auto it = f.find(k); return it != f.end() && it->second; }
  bool once(const char* k) { if (has(k)) return false; f[k] = true; return true; }
  double T0(const char* k) const { const auto it = t0.find(k); return it != t0.end() ? it->second : 0; }
  double now() const;
  static Say pr(double v) { Say s; s.pr = v; return s; }
  void say(const std::vector<std::string>& ids, const Say& o);
  void setMusic(int n);
  void objective(const char* en, const char* zh);
  void friendlyHit(Aircraft& target);
  void fail(const char* line, const std::string& reason);
  void stepDeaf(double dt);
  void flowContact(); void identify(); void startYs1(); void flowYs1(); void goTunnel(); void flowChase();
  bool seesHastur() const;
  void flowTunnel(double dt); void flowAmbush(); void startCity(); void orbitCenter(); void flowCity(); void hasturDown(); void flowDown(); void updateEvac(double dt);
  void startYs(double sec, const std::string& target, const std::vector<GroundUnit*>& units, bool first);
  void stepYs(double dt); void endYs(bool all); void release(GroundUnit& g);
  void fireMissile(Aircraft& t); bool fireLaser();
  void updatePlasma(double dt); void updateAbilities(); void cast(const std::string& a); bool spoof();
  void toward(const Vector3& p, double spd); void dance(const Vector3& anchor, double r);
  void pilot(double dt); void checkTunnel();
};

} // namespace sim
} // namespace azr
