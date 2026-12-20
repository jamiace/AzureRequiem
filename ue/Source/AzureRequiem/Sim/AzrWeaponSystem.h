// src/combat/WeaponSystem.ts：兵裝（鎖定、機砲、飛彈、熱焰彈、戰術雷射、電磁砲）
//   第一階段：WeaponSystem 的建構與簡單存取（current、slotOf、cycle、select、readyRails、hasLock、lockRange、canTarget）、inEnvelope、angleTo 已實作；
//   其餘（update、fire、雷射、電磁砲、Missile.update、Flare、deployFlares、前置量函式、hitZone）只有宣告
#pragma once
#include "AzrSimTypes.h"

namespace azr {
namespace sim {

Vector3& laserOrigin(const Aircraft& owner, Vector3& out);
double laserHitRadius(const Aircraft& owner, const Aircraft& target, const WeaponDefinition& weapon, double along);

struct WeaponSlot {
  std::string kind;                   // 'std' | 'sp1' | 'sp2'
  const WeaponDefinition* def = nullptr;
  double ammo = 0;
  double maxAmmo = 0;
  std::vector<double> rails;          // 各掛架剩餘裝填時間（0 = 就緒）
};
struct LockState { Aircraft* target = nullptr; double progress = 0; bool locked = false; };

/** WeaponSystem + TargetingSystem(鎖定)：每架飛機各一份，玩家與 AI 共用 */
class WeaponSystem {
public:
  Aircraft* owner = nullptr;
  std::vector<WeaponSlot> slots;
  int selected = 0;
  std::vector<LockState> locks;
  double gunAmmo = 0;
  double gunTimer = 0;
  bool gunFiring = false;
  bool infiniteGun = false;
  int railToggle = 0;

  WeaponSystem(Aircraft* owner, const UnitLoadout& lo);
  /** 網頁版 slots[selected]；沒有任何兵裝槽時回傳 nullptr（網頁版是 undefined） */
  WeaponSlot* current() { return selected >= 0 && size_t(selected) < slots.size() ? &slots[size_t(selected)] : nullptr; }
  const WeaponSlot* current() const { return selected >= 0 && size_t(selected) < slots.size() ? &slots[size_t(selected)] : nullptr; }
  WeaponSlot* slotOf(const std::string& kind);
  void cycle();
  void select(int i);
  int readyRails(const WeaponSlot* slot = nullptr) const;     // nullptr = current
  bool hasLock(const Aircraft* target = nullptr) const;
  /** 作弊倍率（只有玩家會設）：鎖定距離、飛彈速度；coneMul = NEXUS 共享目標 */
  double lockMul = 1;
  double mslSpeedMul = 1;
  double coneMul = 1;
  double lockRange(const WeaponSlot* slot = nullptr) const;
  bool canTarget(const Aircraft& t, const WeaponSlot* slot = nullptr) const;
  bool inEnvelope(const Aircraft& t, const WeaponSlot* slot = nullptr) const;
  void update(double dt, Sim& sim);
  double angleTo(const Aircraft& t) const;
  /** 戰術雷射：on／t 照射中、已照射秒數；power 0～1；start／end 光束起終點；hit 正在照射的目標；surf：'' | 'air' | 'ground' | 'sea' */
  struct Laser { bool on = false; double t = 0, power = 0; Vector3 start, end; Aircraft* hit = nullptr; std::string surf; double dmg = 0, dmgT = 0; bool track = false; } laser;
  /** 電磁砲連發中：還要射幾發、下一發的倒數 */
  struct Burst { WeaponSlot* slot; int left; double t; };
  std::optional<Burst> burst;
  int fire(Sim& sim);

private:
  void spawnBullet(Sim& sim);
  void updateLaser(double dt, Sim& sim);
  void spawnSlug(Sim& sim, WeaponSlot& slot);
  int nextReadyRail(const WeaponSlot& s) const;
};

/** 機砲彈（TS interface：純資料） */
struct Bullet {
  Vector3 pos, prev, vel;
  double age = 0;
  Aircraft* owner = nullptr;
  bool alive = true;
  std::optional<double> life;         // Stingray 的 AA GUN：(b as any).life（沒有 = GUN.life）
};
/** 電磁砲彈 */
struct Slug : Bullet {
  const WeaponDefinition* def = nullptr;
  Vector3 start;
};

class Flare {
public:
  int id;
  Vector3 pos, vel;
  double age = 0;
  bool alive = true;
  Aircraft* owner;
  explicit Flare(Aircraft* owner);
  void update(double dt);
};

/** CountermeasureSystem：施放熱焰彈，對追蹤自己的每枚飛彈各自判定是否被誘騙 */
bool deployFlares(Aircraft& ac, Sim& sim, Aircraft* protect = nullptr);

/**
 * Missile + MissileGuidance：每枚飛彈有自己的世界座標、速度、轉向率、推進與追蹤狀態。
 */
class Missile {
public:
  int id;
  Vector3 pos, prev, dir;
  double speed = 0;
  double age = 0;
  bool alive = true;
  Flare* decoy = nullptr;
  bool guided = false;
  std::string outcome = "flying";     // 'flying' | 'hit' | 'miss' | 'decoyed' | 'lost' | 'ground'
  std::string hitPart;                // cockpit／fuselage／wing／tail
  Aircraft* firstTarget = nullptr;
  struct Feint { Vector3 side; double miss; };
  std::optional<Feint> feint;
  double proxMul = 0;
  double flown = 0;
  bool sure = false;
  double dudR = 0;                    // 第三關（保留欄位）
  /** 建構參數（TS 的 public 參數屬性） */
  const WeaponDefinition* def;
  std::shared_ptr<WeaponDefinition> defOwned;     // 網頁版 `{ ...cur.def, speed: … }` 產生的那一份
  Aircraft* owner;
  Aircraft* target;
  double swSuspend = 0;
  Aircraft* hitAc = nullptr;
  // ---- 網頁版 `(m as any).xxx` 動態欄位
  bool cineCut = false;               // Sim.clearForCine
  bool s2Script = false;              // Stingray：劇本必中
  std::string swWid;                  // SpecialWeapons.missile：發射它的特殊兵裝
  std::optional<int> swTint;
  bool swWraith = false, swStealth = false, swReflected = false, swNoHit = false, swIntercepted = false, swNoProx = false, swNoIntercept = false;
  Aircraft* tg = nullptr; double t1 = 0;

  /** sim 可以是 nullptr（網頁版 sim?: Sim） */
  Missile(const WeaponDefinition* def, Aircraft* owner, Aircraft* target, const Vector3& pos, Sim* sim = nullptr);
  void update(double dt, Sim& sim);
private:
  void burstAt(Sim& sim, const std::string& why);     // 網頁版 private burst()（名稱改掉：和成員衝突）
};

double gunLeadPoint(const Aircraft& shooter, const Aircraft& target, Vector3& out);
Vector3& predictDisp(const Aircraft& target, double t, Vector3& out);
double gunSolution(const Aircraft& shooter, const Aircraft& target, Vector3& lead, Vector3* pip = nullptr);
std::string hitZone(const Aircraft& ac, const Vector3& prev, const Vector3& dir);

} // namespace sim
} // namespace azr
