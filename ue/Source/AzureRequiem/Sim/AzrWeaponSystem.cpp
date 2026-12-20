// src/combat/WeaponSystem.ts 的實作（第一階段：建構與簡單存取；其餘見 AzrWeaponSystem.h 開頭說明）
#include "AzrWeaponSystem.h"
#include "AzrAircraft.h"
#include "AzrTerrain.h"
#include "AzrS2State.h"

namespace azr {
namespace sim {

static Vector3 _los;

WeaponSystem::WeaponSystem(Aircraft* o, const UnitLoadout& lo) {
  owner = o;
  gunAmmo = owner->def->gunAmmo;
  auto add = [&](const char* kind, const std::string* id) {
    if (!id || id->empty() || !WEAPONS(*id)) return;
    const WeaponDefinition* def = WEAPONS(*id);
    // 我方使用敵方機種時，標準飛彈攜帶量拉到至少 132 枚
    const double baseStd = owner->faction == "ally" && !owner->def->hasFactionAvailability("ally")
      ? std::max(132.0, owner->def->standardMissiles.count) : owner->def->standardMissiles.count;
    const double ammo = std::string(kind) == "std" ? jsRound(baseStd * (def->ammo / WEAPONS("MSL")->ammo)) : def->ammo;
    WeaponSlot s; s.kind = kind; s.def = def; s.ammo = ammo; s.maxAmmo = ammo; s.rails.assign(size_t(def->rails), 0.0);
    slots.push_back(std::move(s));
  };
  add("std", &lo.std);
  add("sp1", lo.sp1 ? &*lo.sp1 : nullptr);
  add("sp2", lo.sp2 ? &*lo.sp2 : nullptr);
}

WeaponSlot* WeaponSystem::slotOf(const std::string& kind) {
  for (auto& s : slots) if (s.kind == kind) return &s;
  return nullptr;
}

void WeaponSystem::cycle() {
  // 網頁版：(selected + 1) % 0 = NaN → slots[NaN] 不存在 → 不動
  if (slots.empty()) return;
  select((selected + 1) % int(slots.size()));
}

void WeaponSystem::select(int i) {
  if (i == selected || i < 0 || size_t(i) >= slots.size()) return;
  selected = i; locks.clear();
}

int WeaponSystem::readyRails(const WeaponSlot* slot) const {
  if (!slot) slot = current();
  int n = 0;
  for (double t : slot->rails) if (t <= 0) n++;
  return int(std::min(double(n), slot->ammo));
}

bool WeaponSystem::hasLock(const Aircraft* target) const {
  for (const auto& l : locks) if (l.locked && (!target || l.target == target)) return true;
  return false;
}

double WeaponSystem::lockRange(const WeaponSlot* slot) const {
  if (!slot) slot = current();
  return slot->def->lockRange * owner->def->sensor.lockRangeMul * lockMul;
}

bool WeaponSystem::canTarget(const Aircraft& t, const WeaponSlot* slot) const {
  if (!slot) slot = current();
  return !(slot->def->airOnly && t.ground && !t.bossPart);      // Stingray 是空中目標，對空飛彈也能鎖
}

bool WeaponSystem::inEnvelope(const Aircraft& t, const WeaponSlot* slot) const {
  if (!slot) slot = current();
  if (!t.active() || !canTarget(t, slot)) return false;
  const Aircraft& o = *owner;
  if (t.bossPart && belowStingray(o.pos().y)) return false;      // 在 Stingray 本體下方鎖不到它的任何部位
  _los.subVectors(t.pos(), o.pos());
  const double d = _los.length();
  if (d > lockRange(slot) || d < 1) return false;
  if (_los.dot(o.state.fwd) / d < jsm::cos(std::min(85.0, slot->def->lockCone * coneMul) * DEG)) return false;
  return lineOfSight(o.pos().x, o.pos().y, o.pos().z, t.pos().x, t.pos().y, t.pos().z);      // 被地形遮蔽就無法鎖定
}

double WeaponSystem::angleTo(const Aircraft& t) const {
  _los.subVectors(t.pos(), owner->pos()).normalize();
  return jsm::acos(clamp(_los.dot(owner->state.fwd), -1, 1));
}

} // namespace sim
} // namespace azr
