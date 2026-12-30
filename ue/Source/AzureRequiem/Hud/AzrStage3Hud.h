// 第三關（淡水河口保衛戰）的抬頭顯示：Yellow Sigh 倒數、誤擊次數、追丟倒數、兩條耐久、任務標記，和 Hastur 的干擾（全黑、假回波、雷達雜訊、改掉的速度高度）
//   移植自 src/ui/CombatHUD.ts 的 drawM3、m3Gauge、drawRadar 和 drawWarnings 裡的 sim.m3；數字照網頁版。純 C++，不依賴 UE。Sim 沒有 m3 時每一個都什麼也不做
#pragma once
#include "AzrHudPaint.h"
#include <functional>

namespace azr {
namespace sim { class Sim; class Aircraft; }

/** 接在 CombatHud::Build 裡。blink：每 .2 秒切換 */
void Stage3Hud(hud::Painter& p, sim::Sim& sim, const sim::Aircraft& pl, bool blink);
/** 中央的警告：SENSORY ATTACK、SENSOR DAMAGE、CONTACT JUMP */
void Stage3Warnings(std::vector<HudWarn>& w, const sim::Sim& sim);
/** 雷達：at＝世界座標（x、z）→ 畫面，dart(x, y, 角度)＝畫一個假回波。回傳 true：感測器壞了，只剩雜訊，別的回波都不要畫 */
bool Stage3Radar(hud::Painter& c, sim::Sim& sim, double x0, double y0, double size, const std::function<bool(double, double, double&, double&)>& at, const std::function<void(double, double, double)>& dart);
/** 儀表被改掉時，顯示的速度多幾公尺/秒、高度多幾公尺 */
void Stage3Gauge(const sim::Sim& sim, double& speedOff, double& altOff);

} // namespace azr
