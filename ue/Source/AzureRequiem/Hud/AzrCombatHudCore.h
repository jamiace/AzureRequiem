// 抬頭顯示的兵裝和目標：移植自 src/ui/CombatHUD.ts 的 drawWeapons、drawTargets、中央橫條，src/ui/TargetLocator.ts，和打靶場 src/main.ts 的 drawRangeHud
//   純 C++，不依賴 UE；接在 FlightHud::Build 後面，畫進同一份 HudList
#pragma once
#include "AzrHudCore.h"
#include "../Sim/AzrRange.h"

namespace azr {
namespace hud { struct Painter; }

/** 目標指引的長三角形（TargetLocator.ts）：指出選定的目標相對機鼻在哪個方向 */
struct TargetLocator {
  double dirX = 0, dirY = -1, extension = 24, alpha = 0;
  void Update(const V3* to, const void* id, const AircraftState& s, bool onScreen, double dt, bool fastTurn);
private:
  double ang = -1.5707963267948966; const void* last = nullptr; bool hasDir = false;
};

class CombatHud {
public:
  void Reset() { *this = CombatHud(); }
  /** now：這一格畫面上的飛機姿態（在兩步之間）；range：打靶場，沒有就是 nullptr。會寫 player->gunAim（機砲追瞄），所以每格都要呼叫，抬頭顯示關著也一樣 */
  void Build(HudList& out, sim::Sim& sim, const sim::RangeMode* range, const AircraftState& now, const HudView& view, double dt);
  void Band(const std::string& s, bool ok);
  void Toast(const std::string& s, double sec = 2.2);
private:
  double clock = 0, bandT = 0, toastT = 0, nextAt = -9; std::string band, toast; bool bandOk = false; sim::Aircraft* next = nullptr;
  TargetLocator locator; double readyAt[8] = {-9, -9, -9, -9, -9, -9, -9, -9}; int railPrev[8] = {-1, -1, -1, -1, -1, -1, -1, -1}; const void* railWs = nullptr;
  void Weapons(hud::Painter& p, sim::Aircraft& pl);
  void Targets(hud::Painter& p, sim::Sim& sim, sim::Aircraft& pl, const AircraftState& now, double dt);
  void Range(hud::Painter& p, const sim::RangeMode& r);
};

} // namespace azr
