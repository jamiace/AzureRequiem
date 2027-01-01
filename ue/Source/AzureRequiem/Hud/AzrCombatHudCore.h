// 抬頭顯示的兵裝和目標：移植自 src/ui/CombatHUD.ts 的 drawWeapons、drawTargets、中央橫條，src/ui/TargetLocator.ts，和打靶場 src/main.ts 的 drawRangeHud
//   純 C++，不依賴 UE；接在 FlightHud::Build 後面，畫進同一份 HudList
#pragma once
#include "AzrHudCore.h"
#include "../Sim/AzrRange.h"
#include <memory>

namespace azr {
namespace hud { struct Painter; struct Proj; }
namespace sim { class Radio; }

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
  /** 勝負確定後第幾秒出現 MISSION ACCOMPLISHED／FAILED（−1＝還沒）：什麼時候出現由 FAzrCombat 看無線電講完了沒 */
  double endAt = -1;
  /** 這架飛機這一格畫在哪（前一步和這一步之間）。框和名字要用這個：用戰鬥算到的位置會超前機身最多 1/60 秒（270 m/s 是 4.5 m），每格差得不一樣，框就一直跳（導演 2027-01-02 01:06「隊友飛機上的框框與名字都不停在跳動」） */
  std::function<V3(const sim::Aircraft&)> where;
  V3 At(const sim::Aircraft& a) const { return where ? where(a) : V3(a.pos().x, a.pos().y, a.pos().z); }
  // ---- AzrStoryHud.cpp
  /** 無線電字幕、頭像、戰況訊息、任務目標。接在 Build 後面 */
  void Story(HudList& out, sim::Sim& sim, sim::Radio* radio, const HudView& view, double emp);
  /** 演出中的畫面：上下黑邊、字幕、隊徽和隊名。別的都不畫 */
  void Cine(HudList& out, sim::Sim& sim, sim::Radio* radio, const HudView& view, double emp, double dt);
  // ---- AzrStage2Hud.cpp
  /** 第二關：ANZU 的距離、耐久、分析圈、震盪束倒數、被打中後的黑屏和恢復。接在 Story 後面 */
  void Stage2(HudList& out, sim::Sim& sim, const HudView& view, double dt);
  void Objective(const std::string& en, const std::string& zh, double now);
private:
  double clock = 0, bandT = 0, toastT = 0, nextAt = -9; std::string band, toast; bool bandOk = false; sim::Aircraft* next = nullptr;
  TargetLocator locator; double readyAt[8] = {-9, -9, -9, -9, -9, -9, -9, -9}; int railPrev[8] = {-1, -1, -1, -1, -1, -1, -1, -1}; const void* railWs = nullptr;
  void Weapons(hud::Painter& p, sim::Aircraft& pl);
  void Targets(hud::Painter& p, sim::Sim& sim, sim::Aircraft& pl, const AircraftState& now, double dt);
  void Range(hud::Painter& p, const sim::RangeMode& r);
  std::string obj; double objAt = -99, cineTop = 0, logBottom = 0;
  void Log(hud::Painter& p, sim::Sim& sim, sim::Radio* radio, double portraitY, double emp);
  void Portrait(hud::Painter& p, const std::string& who, double px, double py, double sz, double G);
  // ---- AzrBattleHud.cpp
  int radar = 0; std::string sky; double skyHour = 12; std::vector<double> edgeL, edgeR;
  struct Isle { double x, z, r; std::vector<std::vector<float>> coast, inner; std::vector<HudQuad> land; }; std::shared_ptr<std::vector<Isle>> map;      // 世界座標；重新開始時留著
  void EdgeName(hud::Painter& p, const hud::Proj& q, const std::string& name);
  void Incoming(hud::Painter& p, sim::Aircraft& pl);
  void Radar(hud::Painter& p, sim::Sim& sim, sim::Aircraft& pl, const AircraftState& now);
  void Status(hud::Painter& p, sim::Sim& sim, sim::Aircraft& pl);
  void End(hud::Painter& p, sim::Sim& sim);
  // ---- AzrStage2Hud.cpp
  double flickT = 0, flick = 0;
  struct RadarView { double x0, y0, S, sc; std::function<std::pair<double, double>(double, double)> at; };
  void Ghosts(hud::Painter& p, sim::Sim& sim);
  std::vector<std::pair<double, double>> beamTrail;      // 震盪束紅線剛掃過的方向：時間、世界方位
  void BeamSweep(hud::Painter& c, const RadarView& r, const sim::Vector3& o, const sim::Vector3& d, bool locked);
  void Radar2(hud::Painter& c, sim::Sim& sim, const RadarView& r, double rx, double rz, double fx, double fz);
  /** 干擾中、或是 ANZU 自己：照第二關的畫法。傳回真的＝畫完了，一般的箭頭不用再畫 */
  bool Contact2(hud::Painter& c, sim::Sim& sim, sim::Aircraft& ac, const RadarView& r, double rx, double rz, double fx, double fz, bool& offEdge);
};

} // namespace azr
