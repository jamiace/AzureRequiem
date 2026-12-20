// src/game/DroneArsenal.ts：空拍機的武器（空拍機模式下從空拍機的位置朝畫面中央發射；彈數無限、沒有冷卻）
//   只有宣告（實作待寫：約 130 行）。sound 回呼 = 網頁版的 sound(name)
#pragma once
#include "AzrSimTypes.h"

namespace azr {
namespace sim {

/** 'GUN', 'MSL', 'MSL_HS', 'QAAM', '4AAM', 'HVAA', 'SAAM', 'EML', 'TLS', 'MPBM', 'NUKE', 再接 SW_IDS */
const std::vector<std::string>& DRONE_ARSENAL();

class DroneArsenal {
public:
  int index = 0;
private:
  double gunT = 0;
  struct Burst { int left; double t; };
  std::optional<Burst> burst;
public:
  struct Beam { bool on = false; double power = 0; Vector3 start, end; std::string surf; Aircraft* hit = nullptr; double dmg = 0, dmgT = 0; } beam;
  std::string id() const { return DRONE_ARSENAL()[size_t(index)]; }
  /** GUN → 'GUN'；其餘 WEAPONS[id].name，沒有就是 id */
  std::string name() const;
  double laserT = 0;
  void cycle() { index = (index + 1) % int(DRONE_ARSENAL().size()); burst.reset(); laserT = 0; }
  void reset() { burst.reset(); beam.on = false; beam.power = 0; beam.hit = nullptr; laserT = 0; }
  /** 畫面中央 30° 內最靠近中央的 n 個目標 */
  std::vector<Aircraft*> pick(Sim& sim, const Vector3& pos, const Vector3& dir, const WeaponDefinition* def, int n);
  void update(double dt, Sim& sim, const Vector3& pos, const Vector3& dir, bool gun, bool fire, bool fireHeld, const std::function<void(const std::string&)>& sound);
private:
  void fireSlug(Sim& sim, const Vector3& muzzle);
  void flushBeam(Sim& sim);
  void updateBeam(double dt, Sim& sim, const Vector3& muzzle, const Vector3& bd);
};

} // namespace sim
} // namespace azr
