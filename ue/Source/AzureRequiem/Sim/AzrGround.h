// src/game/Ground.ts：地面與艦艇單位（防空砲、SAM 發射車、我方 DDG-1000 艦艇；Stingray 的部件也是 GroundUnit）
//   只有宣告（實作待寫：約 220 行）。單位沿用 Aircraft（不放進 sim.aircraft、不跑飛行物理）
//   第三關用的 forceTarget／ysReach／m3Center、hasturDodges 分支：C++ 版省略（第一、二關永遠不成立）
#pragma once
#include "AzrAircraft.h"

namespace azr {
namespace sim {

/** 'aagun' | 'sam' | 'ship' | 'boss'（boss = Stingray 的部件） */
using GroundKind = std::string;
/** KIND_NAME：顯示名稱、機種欄的簡稱、命中判定半徑（公尺） */
struct KindName { std::string name, shortName; double r; };
const KindName& KIND_NAME(const GroundKind& kind);
/** 以 F-22 為底，換名稱、判定半徑、耐久（boss = 100，其餘 GROUND[kind].hp），flareCount 0、不能 PSM */
AircraftDefinition defFor(const GroundKind& kind);

class GroundUnit : public Aircraft {
public:
  // readonly ground = true → 建構時設定 Aircraft::ground
  GroundKind kind;
  /** 朝向（弧度；0 = 北，順時針為正） */
  double yaw = 0;
  /** 砲口／發射箱的仰角（弧度，畫面用） */
  double pitch = 0;
  double gunCd = 0, samCd = 0, burst = 0, reactT = 0; int shots = 0;
  Missile* samOut = nullptr;
  Missile* shipSamOut = nullptr;
  /** 艦艇的環形航線（r = 0：停泊） */
  struct Path { double cx, cz, r, a, dir; };
  std::optional<Path> path;
  /** 被衝擊波掀翻：傾斜角、角速度、傾斜軸、已翻覆、下沉深度 */
  double tilt = 0, tiltV = 0; Vector3 tiltAxis{1, 0, 0}; bool flipped = false; double sink = 0;

  /** lo = { slot: 'g'+index, callsign: KIND_NAME[0], aircraft: 'F-22', std: 'MSL', aiStyle: 'balanced', tgt: false, pilot: '' }；
   *  wave = -1、spawned = true、tgt = false、maxHp = hp、weapons.infiniteGun = true */
  GroundUnit(const GroundKind& kind, const Faction& faction, int index);
  /** 網頁版 get P：ship → GROUND.ship、boss → GROUND.aagun、其餘 GROUND[kind]（ShipParams 與 GroundWeaponParams 共用欄位） */
  const GroundWeaponParams& P() const;
  GroundUnit* asGround() override { return this; }
  bool isShip() const override { return kind == "ship"; }
  // 艦艇才有的參數直接讀 GROUND().ship
};

/** 保留給舊程式碼的名稱（terrainHeight 已經是畫面上的地表高度） */
constexpr double LAND_LIFT = 0;

/** 簡單的決定性亂數（LCG，同一座島每次放的位置都一樣） */
std::function<double()> rng(double seed);
/** 島上的防空陣地：每座島 4～8 個 */
std::vector<GroundUnit*> islandDefenses(Sim& sim, int startIndex);      // 由 sim 的 pool 建立（網頁版 new GroundUnit）
struct ShipArea { double cx, cz; };
const std::vector<ShipArea>& SHIP_AREAS();
std::vector<GroundUnit*> ships(Sim& sim, int startIndex);
void placeShip(GroundUnit& g, double dt);
/** 每一幀：艦艇移動；各單位找射程內的敵機、轉向、開火 */
void updateGround(Sim& sim, double dt);
/** 用 Math.random（gauss 兩次 → 共 6 次） */
void fireShell(Sim& sim, GroundUnit& g, Aircraft& t, double acc);
void shareShellVel(Sim& sim, const Vector3 vel);
bool firePathClear(const Vector3& from, const Aircraft& t, double lead = 3);
bool samPathClear(const GroundUnit& g, const Aircraft& t);
Missile* launchSam(Sim& sim, GroundUnit& g, Aircraft& t);

} // namespace sim
} // namespace azr
