// ANZU 震盪束打固定立體雲：時間係數。每格算出 AzrCloudBeam.ush 要的五組數字。只有數學，不碰引擎
// 導演 2027-01-01 14:30：「光束是光速進行，所以雲都是一瞬間被刪除與推開　沒有【光束還沒到】這種時間差」。光束自己多粗、多長、打幾秒照 Sim，不在這裡
#pragma once
#include <algorithm>
#include <cmath>
namespace azrw {
struct CloudBeam { float a[4], b[4], c[4], d[4], e[4]; };      // 就是 AzrBmA～E 的一格
constexpr double kBeamHold = 180.0, kBeamBack = 300.0;      // 缺口整個留 3 分鐘，之後慢慢合起來，第 5 分鐘補滿（核彈的雲也是 5 分鐘）
inline double BeamSmooth(double x) { x = std::clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
// from：開火時的起點；to：光束還粗的時候最後到哪（掃過的都打掉）；at：光束現在的起點（照光用）；dir：方向（單位長）；都是雲的座標（東、北、高，m）。len：多長（m）；t：開火後幾秒；light：照亮雲多亮（nits）；slot：第幾塊網格；live：網格這一格要不要重算。傳回 false＝已經補滿
inline bool BeamCut(const double from[3], const double to[3], const double at[3], const double dir[3], double len, double t, double light, int slot, bool live, CloudBeam& o)
{
	if (t < 0.0 || t >= kBeamBack) return false;
	double s[3], q[3], al = 0.0, aq = 0.0, L2 = 0.0; for (int i = 0; i < 3; i++) { s[i] = to[i] - from[i]; q[i] = at[i] - from[i]; al += s[i] * dir[i]; aq += q[i] * dir[i]; }
	for (int i = 0; i < 3; i++) { s[i] -= al * dir[i]; q[i] -= aq * dir[i]; L2 += s[i] * s[i]; }      // 只有橫的那一份算平移
	double S = std::sqrt(L2), y[3];
	if (S > 1.0) for (int i = 0; i < 3; i++) y[i] = s[i] / S;
	else { const double h = std::hypot(dir[0], dir[1]); S = 0.0; y[0] = h > 1e-3 ? -dir[1] / h : 1.0; y[1] = h > 1e-3 ? dir[0] / h : 0.0; y[2] = 0.0; }
	const double z[3] = {dir[1] * y[2] - dir[2] * y[1], dir[2] * y[0] - dir[0] * y[2], dir[0] * y[1] - dir[1] * y[0]}; double now = -0.5 * S;
	for (int i = 0; i < 3; i++) { o.a[i] = float(from[i] + 0.5 * S * y[i]); o.b[i] = float(dir[i]); o.c[i] = float(z[i]); o.e[i] = float(y[i]); now += q[i] * y[i]; }
	o.a[3] = float(0.9 * (1.0 - std::exp(-t / 0.02)) + 0.1 * (1.0 - std::exp(-t / 1.5)));      // 0.05 秒推開八成二，剩下的慢慢散開一點【提案】
	o.b[3] = float(len); o.c[3] = float(slot); o.d[0] = float(1.0 - BeamSmooth((t - kBeamHold) / (kBeamBack - kBeamHold))); o.d[1] = float(S); o.d[2] = float(now); o.d[3] = float(light); o.e[3] = live ? 1.f : 0.f; return true;
}
}
