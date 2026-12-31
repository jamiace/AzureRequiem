// ANZU 震盪束打穿固定立體雲：時間曲線。每格算出 AzrCloudBeam.ush 要的五組數字。只有數學，不碰引擎：離線檢查和遊戲用同一份
// 導演 12-31：光束到的那一刻就要炸開一個洞，不是慢慢散開；打散的雲不要急著回復。網頁版的光束沒有推雲，所以這裡的數字全部是【提案】；光束自己多粗、多長、打幾秒照 Sim，不在這裡
#pragma once
#include <algorithm>
#include <cmath>
namespace azrw {
struct CloudBeam { float a[4], b[4], c[4], d[4], e[4]; };      // 就是 AzrBmA～E 的一格
constexpr double kBeamTau = 0.13;      // 同 AZRB_TAU
constexpr double kBeamHold = 180.0, kBeamBack = 300.0;      // 洞整個留 3 分鐘，之後零零散散補回來，第 5 分鐘補滿（核彈的雲也是 5 分鐘）
inline double BeamSmooth(double x) { x = std::clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
// p0、p1：開火時、光束變細以前最後的起點；dir：方向（單位長）；都是雲的座標（東、北、高，m）。len：多長（m）；t：開火後幾秒；held：掃了幾秒；light：照亮雲多亮（nits）。傳回 false＝已經補滿
//   洞＝起點掃過的整段：被打掉的雲不會因為光束移開就長回來
inline bool BeamHole(const double from[3], const double to[3], const double dir[3], double len, double t, double held, double light, CloudBeam& o)
{
	if (t < 0.0 || t >= kBeamBack) return false;
	const double back = (t - kBeamHold) / (kBeamBack - kBeamHold), shut = BeamSmooth(back), bang = t * std::exp(1.0 - t / 0.35) / 0.35;      // bang：0.35 秒衝到最高、約 2 秒退掉
	const double s[3] = {to[0] - from[0], to[1] - from[1], to[2] - from[2]}, along = s[0] * dir[0] + s[1] * dir[1] + s[2] * dir[2]; double l2 = 0.0;
	for (int i = 0; i < 3; i++) { const double c = s[i] - along * dir[i]; l2 += c * c; o.a[i] = float(from[i]); o.b[i] = float(dir[i]); o.c[i] = float(s[i]); }
	o.a[3] = float((1.0 + 0.14 * bang) * (1.0 - shut)); o.b[3] = float(len); o.c[3] = l2 > 1.0 ? float(1.0 / l2) : 0.0f;      // 炸開時衝過頭一成多再彈回來，才有衝擊的感覺
	o.d[0] = float(std::exp(-t / kBeamTau)); o.d[1] = float(std::min(std::exp(-std::max(t - held, 0.0) / kBeamTau), std::exp(-t / kBeamTau) + 0.25 * std::min(std::sqrt(l2) / 900.0, 1.0)));      // 後面那一項：先打的那一邊撐開得早，它的震波也掃得到這裡
	o.d[2] = float(1.0 - BeamSmooth(back * 0.95)); o.d[3] = float(light);
	const double pi = 3.14159265358979; o.e[0] = float((1.0 + 1.6 * std::sin(pi * std::clamp(back, 0.0, 1.0))) * std::min(3.0 * (1.0 - shut), 1.0));
	const double y = t / 0.35; o.e[1] = float(t < 0.35 ? BeamSmooth(y) : std::exp(-(t - 0.35) / 3.2)); o.e[2] = o.e[3] = 0.0f; return true;
}
}
