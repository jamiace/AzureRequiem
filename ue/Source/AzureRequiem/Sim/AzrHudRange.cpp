// src/game/hudRange.ts 的實作
#include "AzrHudRange.h"
#include "AzrAircraft.h"
#include "AzrWeaponSystem.h"

namespace azr {
namespace sim {

double hudRangeM(const Aircraft& pl) {
  const WeaponSlot* cur = pl.weapons ? pl.weapons->current() : nullptr;
  return std::max(COMMON().hudRangeFt * 0.3048, cur ? cur->def->lockRange * 1.1 : 0.0);
}
bool anyInHud(const Aircraft& pl, const std::vector<Aircraft*>& list) {
  const double r = hudRangeM(pl);
  for (const Aircraft* e : list) if (e->active() && e->pos().distanceTo(pl.pos()) <= r) return true;
  return false;
}
bool isSquad(const Aircraft& ac) { return !ac.ground && ac.faction == "ally" && ac.slot != "raven" && !ac.swUnit; }
bool allyHudVisible(const Aircraft& ac, const Aircraft& pl) { return ac.faction == "enemy" || isSquad(ac) || ac.pos().distanceTo(pl.pos()) <= ALLY_HUD_M; }

} // namespace sim
} // namespace azr
