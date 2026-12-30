// 抬頭顯示：要畫哪些線和字（移植自 src/ui/CombatHUD.ts 的 drawTailReadouts、drawAttitude、drawCenter、drawWarnings，和 src/world/terrain.ts 的 groundDanger）
//   純 C++，不依賴 UE；真正畫到畫面上的是 SAzrFlightHud。tools/ue/hud_parity_test.cpp 會拿網頁版原程式的輸出逐條比對
//   兵裝、目標框、準星在 AzrCombatHudCore。雷達、僚機、警告在 AzrBattleHud。沒移植：無線電
#pragma once
#include "../Flight/AzrFlightCore.h"
#include "../Flight/AzrCameraCore.h"
#include <functional>
#include <string>
#include <utility>
#include <vector>

namespace azr {

// 前四個和 Tgt、Friend、Dim、Gnd 是 CombatHUD.ts 的 C；後面是打靶場的字（main.ts drawRangeHud）和中央橫條
enum class HudColor { Hud, Warn, Alert, White, Tgt, Friend, Dim, Gnd, List, BandOk, BandBad, BandText, MapBg, MapLand, MapLine, MapGrid, Border, EndOk, EndBad, Lost, Foe, Soft, Black, Gold, Red, Steel, CineLumen, CineCerb, CineAnzu, CineSub, CineBack, ShockBg, ShockHot, ShockLit, ShockOff, Ripple, BeamRay, Snow, SplitRed, SplitCyan, FlickRed, Sigh, Count };      // Map*、Border：雷達；End*：任務結束的橫帶；Lost：已經墜落的僚機；Foe：敵方無線電；Soft：中文字幕；Gold～CineBack：演出的隊名底線、介紹的字和底；ShockBg～FlickRed：第二關；Sigh：第三關 Yellow Sigh 的金色
struct HudLine { std::vector<std::pair<double, double>> pts; HudColor col = HudColor::Hud; double width = 2; bool close = false; double dashOn = 0, dashOff = 0; bool clip = false; double cx0 = 0, cy0 = 0, cx1 = 0, cy1 = 0; double alpha = 1; bool plain = false; };      // plain：只有線，沒有光暈
struct HudText { std::string s; double x = 0, y = 0, px = 0; HudColor col = HudColor::Hud; int align = 0; bool clip = false; double cx0 = 0, cy0 = 0, cx1 = 0, cy1 = 0; double alpha = 1; bool serif = false; };      // serif：演出的介紹，古典襯線字、深色描邊、字距拉開。align：-1 左、0 中、1 右；y 是字的中線
struct HudFill { double x = 0, y = 0, w = 0, h = 0; HudColor col = HudColor::Hud; double alpha = 1; };
struct HudQuad { double p[8]; double a[2]; HudColor col; double b[2] = {-1, -1}; };      // 左上、右上、右下、左下；a＝左邊、右邊的不透明度；b＝下緣左右的（-1 和上緣一樣）
/** 一張圖（Content/AzrWeather/Story/<name>.png；"noise0"～"noise3" 是程式做的雜訊）。畫在這份清單所有東西的下面 */
struct HudImage { const char* name = ""; double x = 0, y = 0, w = 0, h = 0, u0 = 0, v0 = 0, u1 = 1, v1 = 1, alpha = 1; };
struct HudLayer;
/** cine：演出中，整個畫面不壓暗。layers：先畫、而且只在自己的框裡看得到的東西（雷達），照順序一層一層疊。over：同樣的東西，但是最後畫、蓋在最上面（震盪束警告、SYSTEM REBOOT） */
struct HudList { std::vector<HudLine> lines; std::vector<HudText> texts; std::vector<HudFill> fills; std::vector<HudQuad> quads; std::vector<HudImage> images; std::vector<HudLayer> layers, over; bool cine = false; double veil = 0; void Clear(); bool Empty() const { return lines.empty() && texts.empty() && fills.empty() && quads.empty() && images.empty() && layers.empty(); } };
struct HudLayer { HudList list; double x0 = 0, y0 = 0, x1 = 0, y1 = 0; };
inline void HudList::Clear() { lines.clear(); texts.clear(); fills.clear(); quads.clear(); images.clear(); layers.clear(); over.clear(); cine = false; veil = 0; }
/** 中央的警告字：pr 小的重要，最多同時兩行（CombatHUD.ts drawWarnings） */
struct HudWarn { std::string t; HudColor col = HudColor::Alert; double size = 27; bool flash = false; int pr = 5; };

struct HudView { V3 pos; Q4 quat; double fovDeg = 62, w = 1920, h = 1080; bool nose = false; double look = 0; };      // quat：看 -Z、上 +Y，同 CameraOut；look＝看四周轉開多少（弧度）
struct HudPlane { double halfSpan = 9.77; double throttle = 0, brake = 0; bool highG = false; std::vector<HudWarn> warns; double speedOff = 0, altOff = 0; };         // warns：戰鬥的警告（飛彈來襲、被鎖定…），和 PULL UP、STALL 一起排； 油門、減速是這一格的操作量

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
