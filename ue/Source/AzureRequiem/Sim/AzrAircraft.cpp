// src/game/Aircraft.ts 的實作
#include "AzrAircraft.h"
#include "AzrWeaponSystem.h"
#include "AzrAIController.h"

namespace azr {
namespace sim {

static int NEXT_ID = 1;
void resetEntityIds() { NEXT_ID = 1; }
int nextEntityId() { return NEXT_ID++; }

Aircraft::Aircraft(AircraftDefinition* d, const Faction& f, const UnitLoadout& lo) {
  // 欄位初始值（id = nextEntityId() 等）已在進入這裡之前依宣告順序跑完，同網頁版
  def = d; faction = f; loadout = lo;
  callsign = lo.callsign; slot = lo.slot; pilot = lo.pilot ? *lo.pilot : std::string();
  hp = def->maxHP; maxHp = def->maxHP;
  flares = def->flareCount;
  weapons = std::make_unique<WeaponSystem>(this, lo);
  ace = lo.ace;
  tgt = faction == "enemy" && !(lo.tgt && *lo.tgt == false);
}

Aircraft::~Aircraft() = default;

double Aircraft::damagePct() const { return clamp(jsRound(100 * (1 - hp / maxHp)), 0, 100); }

std::string Aircraft::label() const { return callsign + (!pilot.empty() ? " " + pilot : std::string()) + " / " + def->shortName; }

void Aircraft::setOwnDef(const AircraftDefinition& d) {
  defOwned = std::make_shared<AircraftDefinition>(d);
  def = defOwned.get();
}

} // namespace sim
} // namespace azr
