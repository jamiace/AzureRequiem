// 抬頭顯示的兵裝和目標：移植自 src/ui/CombatHUD.ts 的 drawWeapons、drawTargets、中央橫條，src/ui/TargetLocator.ts，和打靶場 src/main.ts 的 drawRangeHud
//   純 C++，不依賴 UE；接在 FlightHud::Build 後面，畫進同一份 HudList
#pragma once
#include "AzrHudCore.h"
#include "../Sim/AzrRange.h"
#include <memory>

namespace azr {
namespace hud { struct Painter; struct Proj; }

/** 目標指引的長三角形（TargetLocator.ts）：指出選定的目標相對機鼻在哪個方向 */
struct TargetLocator {
  double dirX = 0, dirY = -1, extension = 24, alpha = 0;
  void Update(const V3* to, const void* id, const AircraftState& s, bool onScreen, double dt, bool fastTurn);
private:
  double ang = -1.5707963267948966; const void* last = nullptr; bool hasDir = false;
};

class CombatHud {
public:
  void Reset() { auto keep = map; const int r = radar; *this = CombatHud(); map = keep; radar = r; }
  /** now：這一格畫面上的飛機姿態（在兩步之間）；range：打靶場，沒有就是 nullptr。會寫 player->gunAim（機砲追瞄），所以每格都要呼叫，抬頭顯示關著也一樣 */
  void Build(HudList& out, sim::Sim& sim, const sim::RangeMode* range, const AircraftState& now, const HudView& view, double dt);
  void Band(const std::string& s, bool ok);
  void Toast(const std::string& s, double sec = 2.2);
  /** 雷達換一段：近（10,000 ft）、區域（50,000 ft，加上島的輪廓）、整個戰場（北方朝上） */
  void NextRadar() { radar = (radar + 1) % 3; }
  /** 中央的警告（飛彈來襲、被鎖定、快撐不住、出界），交給 FlightHud 和 PULL UP、STALL 一起排 */
  static std::vector<HudWarn> Warnings(sim::Sim& sim);
  /** 雷達下面那一行：天氣、時刻 */
  void Env(const std::string& weather, double hour) { sky = weather; skyHour = hour; }
  /** 描島的輪廓（讀畫面上的山高，約 0.1 秒）：讀取時叫一次，飛行中第一次切到區域雷達才不會卡 */
  void BuildMap();
private:
  double clock = 0, bandT = 0, toastT = 0, nextAt = -9; std::string band, toast; bool bandOk = false; sim::Aircraft* next = nullptr;
  TargetLocator locator; double readyAt[8] = {-9, -9, -9, -9, -9, -9, -9, -9}; int railPrev[8] = {-1, -1, -1, -1, -1, -1, -1, -1}; const void* railWs = nullptr;
  void Weapons(hud::Painter& p, sim::Aircraft& pl);
  void Targets(hud::Painter& p, sim::Sim& sim, sim::Aircraft& pl, const AircraftState& now, double dt);
  void Range(hud::Painter& p, const sim::RangeMode& r);
  // ---- AzrBattleHud.cpp
  int radar = 0; std::string sky; double skyHour = 12; std::vector<double> edgeL, edgeR;
  struct Isle { double x, z, r; std::vector<std::vector<float>> coast, inner; std::vector<HudQuad> land; }; std::shared_ptr<std::vector<Isle>> map;      // 世界座標；重新開始時留著
  void EdgeName(hud::Painter& p, const hud::Proj& q, const std::string& name);
  void Incoming(hud::Painter& p, sim::Aircraft& pl);
  void Radar(hud::Painter& p, sim::Sim& sim, sim::Aircraft& pl, const AircraftState& now);
  void Status(hud::Painter& p, sim::Sim& sim, sim::Aircraft& pl);
  void End(hud::Painter& p, sim::Sim& sim);
};

} // namespace azr
