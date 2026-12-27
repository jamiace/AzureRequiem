// 抬頭顯示：要畫哪些線和字（移植自 src/ui/CombatHUD.ts 的 drawTailReadouts、drawAttitude、drawCenter、drawWarnings，和 src/world/terrain.ts 的 groundDanger）
//   純 C++，不依賴 UE；真正畫到畫面上的是 SAzrFlightHud。tools/ue/hud_parity_test.cpp 會拿網頁版原程式的輸出逐條比對
//   兵裝、目標框、準星在 AzrCombatHudCore。沒移植：雷達、無線電、警告的飛彈來襲那幾項（等敵機）
#pragma once
#include "../Flight/AzrFlightCore.h"
#include "../Flight/AzrCameraCore.h"
#include <functional>
#include <string>
#include <utility>
#include <vector>

namespace azr {

// 前四個和 Tgt、Friend、Dim、Gnd 是 CombatHUD.ts 的 C；後面是打靶場的字（main.ts drawRangeHud）和中央橫條
enum class HudColor { Hud, Warn, Alert, White, Tgt, Friend, Dim, Gnd, List, Hit, BandOk, BandBad, BandText, Count };
struct HudLine { std::vector<std::pair<double, double>> pts; HudColor col = HudColor::Hud; double width = 2; bool close = false; double dashOn = 0, dashOff = 0; bool clip = false; double cx0 = 0, cy0 = 0, cx1 = 0, cy1 = 0; double alpha = 1; };
struct HudText { std::string s; double x = 0, y = 0, px = 0; HudColor col = HudColor::Hud; int align = 0; bool clip = false; double cx0 = 0, cy0 = 0, cx1 = 0, cy1 = 0; double alpha = 1; };      // align：-1 左、0 中、1 右；y 是字的中線
struct HudFill { double x = 0, y = 0, w = 0, h = 0; HudColor col = HudColor::Hud; double alpha = 1; };
struct HudQuad { double p[8]; double a[2]; HudColor col; };      // 左上、右上、右下、左下；a＝左邊、右邊的不透明度
struct HudList { std::vector<HudLine> lines; std::vector<HudText> texts; std::vector<HudFill> fills; std::vector<HudQuad> quads; void Clear() { lines.clear(); texts.clear(); fills.clear(); quads.clear(); } };

struct HudView { V3 pos; Q4 quat; double fovDeg = 62, w = 1920, h = 1080; bool nose = false; double look = 0; };      // quat：看 -Z、上 +Y，同 CameraOut；look＝看四周轉開多少（弧度）
struct HudPlane { double halfSpan = 9.77; double throttle = 0, brake = 0; bool highG = false; };         // 油門、減速是這一格的操作量

/** PULL UP：離地低於 pullUpAlt，或照現在的方向 2 秒內會撞上 */
bool GroundDanger(const V3& p, const V3& v, double pullUpAlt, const std::function<double(double, double)>& groundHeight);

class FlightHud {
public:
  void Reset() { ro = false; ladN = V3(0, 0, 0); }
  /** clock：秒（字閃爍用，每 .2 秒切換） */
  void Build(HudList& out, const AircraftState& s, const HudView& view, const HudPlane& pl, bool pullUp, double dt, double clock);
private:
  bool ro = false; double roY = 0, roL = 0, roR = 0;
  V3 ladN{0, 0, 0};
};

} // namespace azr
