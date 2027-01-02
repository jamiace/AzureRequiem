// src/game/Aircraft.ts：戰場上的一架飛機實體（唯一 ID、呼號、機種、陣營、狀態、損傷、彈藥、AI）
//   GroundUnit（Ground.ts）、BossPart（Stingray.ts）都繼承它；網頁版用 `(x as any).欄位` 動態加上的欄位在這裡明確列出
#pragma once
#include "AzrFlightBridge.h"
#include "AzrSimTypes.h"

namespace azr {
namespace sim {

/** 全域的實體編號（Aircraft、Missile、Flare 共用同一個計數器，建立順序要和網頁版相同） */
void resetEntityIds();
int nextEntityId();

class Aircraft {
public:
  int id = nextEntityId();
  std::string callsign;
  std::string pilot;
  std::string slot;
  /** 機體資料：通常指向全域表 AIRCRAFT；Sim.applyPlayerPerf、BossPart 會換成自己的一份（放在 defOwned） */
  AircraftDefinition* def = nullptr;
  std::shared_ptr<AircraftDefinition> defOwned;
  Faction faction;
  bool isPlayer = false;
  UnitLoadout loadout;
  FlightState state;
  ControlInput input = neutralInput();
  double hp = 0;
  Vector3 accel;      // 加速度估計（機砲前置量用）
  Vector3 prevVel;
  double maxHp = 0;   // 實際耐久上限（機體耐久 × AI 群組倍率）
  bool alive = true;
  bool spawned = false;
  int wave = 1;
  /** 被核彈衝擊波打得翻滾的角速度（世界座標，rad/s） */
  Vector3 blastDrift;
  Vector3 tumble;
  bool ace = false;
  bool tgt = false;   // 任務目標：全數擊墜即勝利
  /** 匿蹤：stealth = 匿蹤機；cloakT = 這次消失還剩幾秒；cloakNext = 下一次判定的倒數；hidden = 對玩家來說框已經消失；boxA／arrowA = HUD 框與箭頭的不透明度 */
  bool stealth = false; double cloakT = 0; double cloakNext = 3; bool hidden = false; double boxA = 1; double arrowA = 1;
  /** 音爆 */
  bool boomArmed = false; double boomT = 99;
  /** 電漿匿蹤（Tyrant 解放後） */
  bool plasma = false;
  /** 演出用的特效持續到這個時間（sim.time）；0 = 沒有 */
  double cineFx = 0;
  bool plasmaOn() const { return plasma && cloakT > 0; }
  /** 匿蹤狀態由關卡導演直接控制 */
  bool cloakManual = false;
  /** 頭目（Boss）＝ Tyrant（BossPart 覆寫：本體） */
  virtual class GroundUnit* asGround() { return nullptr; }      // GroundUnit 才有；打靶場的標靶也算 ground，但不是它
  virtual bool boss() const { return pilot == "TYRANT"; }
  double aiAccuracy = 1;
  double aiEvasion = 1;
  /** 掩護命令下的僚機：放熱焰彈時也替這架飛機（玩家）誘開飛彈 */
  Aircraft* coverFor = nullptr;
  std::unique_ptr<WeaponSystem> weapons;
  double flares = 0;
  double flareCooldown = 0;
  std::unique_ptr<AIController> ai;
  Aircraft* target = nullptr;
  bool cmdGun = false;
  bool cmdFire = false;
  bool cmdFireHeld = false;
  bool cmdFlare = false;
  /** 玩家的機砲追瞄（由 HUD 每一幀更新） */
  struct GunAim { Aircraft* target = nullptr; double t = -99; bool on = false; Vector3 local{0, 0, -1}; } gunAim;
  std::vector<Missile*> incoming;
  int lockedBy = 0;
  int lockingBy = 0;
  double lastHitTime = -99;
  double bumpCd = 0;
  double invulUntil = 0;
  /** 第三關：玩家上一刻在哪一管隧道裡、時間 */
  int tunBore = -1;
  double tunT = -99;
  Aircraft* lastHitBy = nullptr;
  double destroyedAt = -1;
  std::string killedBy;
  std::string cause;
  struct Stats { double kills = 0, gunFired = 0, gunHits = 0, mslFired = 0, mslHits = 0, flaresUsed = 0; } stats;

  // ---- 網頁版用 `(ac as any).xxx` 動態加上的欄位（沒寫 = false／nullptr）
  bool ground = false;            // GroundUnit：readonly ground = true
  bool bossPart = false;          // BossPart：readonly bossPart = true
  Aircraft* proxyOf = nullptr;    // BossPart：命中判定球，打到算在 proxyOf 身上
  bool holdBack = false;          // Stingray：留在後方待命的 UAV
  bool leftRaven = false;         // Stingray：放掉 RAVEN 1 的那一批
  bool swUnit = false;            // SpecialWeapons：特殊兵裝放出來的單元（SERAPH、SIREN）
  Missile* swM = nullptr;         // SpecialWeapons.w_SERAPH：這個單元正在攔截的敵彈
  bool noTerrain = false;         // 關卡導演自己避地形（第三關 Hastur）
  Sim* __sim = nullptr;           // 玩家：HUD 讀特殊兵裝的狀態用
  std::optional<Vector3> frozenVel; std::optional<double> frozenSpeed;      // Sim.step：作弊凍結時保存的速度
  std::vector<std::function<void(double)>> swAfter;                       // SpecialWeapons.afterFlight 的掛鉤
  bool s2Guard = false; double s2GuardUntil = 0, s2GuardF = 0, s2GuardNext = 0; Vector3 s2GuardOff;   // Stingray.updateUavGuard
  // ---- 第三關
  bool ysTrueAlly = false;        // Yellow Sigh 控制中的友軍
  Aircraft* forceTarget = nullptr; double ysReach = 1;      // 被控制時只打這個目標；偵測／飛彈射程倍率
  std::string m3Home;             // 原本的呼號
  bool m3Center = false;          // 國際會議中心
  bool cityDef = false;           // 屋頂上的城市防空（跟著倒塌的建築落下）
  /** 打靶場的標靶（RangeTarget）：不扣血、不會被擊墜，打到只呼叫 onHit */
  bool rangeTarget = false;
  std::function<void(double amount, Aircraft* source, const std::string& cause)> onHit;
  /** BossPart 覆寫 */
  virtual bool isHull() const { return false; }
  /** GroundUnit 覆寫：kind == 'ship'（ECM 範圍用） */
  virtual bool isShip() const { return false; }

  Aircraft(AircraftDefinition* def, const Faction& faction, const UnitLoadout& loadout);
  virtual ~Aircraft();
  Aircraft(const Aircraft&) = delete;
  Aircraft& operator=(const Aircraft&) = delete;

  Vector3& pos() { return state.pos; }
  const Vector3& pos() const { return state.pos; }
  Vector3& vel() { return state.vel; }
  const Vector3& vel() const { return state.vel; }
  /** 武器的命中判定用：涵蓋整架飛機的大範圍 */
  double radius() const { return def->collisionShape.radius * def->scale; }
  /** 機體互撞用：只算機身附近 */
  double bodyRadius() const { return radius() * 0.32; }
  /** DMG：0% 完好、100% 擊墜 */
  double damagePct() const;
  bool active() const { return alive && spawned; }
  virtual std::string label() const;
  /** 無線電與 HUD 上顯示的名字：有飛行員名稱就用名稱，否則用呼號 */
  virtual std::string name() const { return !pilot.empty() ? pilot : callsign; }
  /** 換成自己的一份機體資料（網頁版的 `ac.def = { ...b, … }`） */
  void setOwnDef(const AircraftDefinition& d);
};

} // namespace sim
} // namespace azr
