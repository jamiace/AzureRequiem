// ANZU 的震盪束打穿固定立體雲：時間曲線。每格算出 AzrCloudBeam.ush 要的四組數字。只有數學，不碰引擎：離線檢查和遊戲用同一份
// 網頁版的光束沒有推雲，所以這裡的數字全部是【提案】；光束自己多粗、多長、打幾秒照 Sim，不在這裡
#pragma once
#include <algorithm>
#include <cmath>
namespace azrw {
struct CloudBeam { float a[4], b[4], c[4], d[4]; };      // 就是 AzrBmA～D 的一格
constexpr double kBeamTau = 1.2;      // 同 AZRB_TAU
constexpr double kBeamHold = 8.0, kBeamBack = 34.0;      // 開火後第幾秒開始合、第幾秒合完
inline double BeamSmooth(double x) { x = std::clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
// p0、p1：開火時、最後（光束還在打的時候＝現在）的起點；dir：方向（單位長）；都是雲的座標（東、北、高，m）。len：多長（m）；t：開火後幾秒；held：打了幾秒；light：照亮雲多亮（nits）。傳回 false＝已經合完
// 光束跟著 ANZU 橫著掃（每秒約 280 m）：掃過很久的那一邊先放手，正要掃到的那一邊先頂開，光束才會一直在裂口中間（最多偏 kBeamLag 的一半減 kBeamLead 的一半），不會貼著裂口一側【提案】
constexpr double kBeamLag = 800.0, kBeamLead = 700.0;
inline bool BeamHole(const double from[3], const double to[3], const double dir[3], double len, double t, double held, double light, CloudBeam& o)
{
	if (t < 0.0 || t >= kBeamBack) return false;
	double p0[3], p1[3]; { const double v[3] = {to[0] - from[0], to[1] - from[1], to[2] - from[2]}, n = std::sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]), cut = n > kBeamLag ? 1.0 - kBeamLag / n : 0.0, lead = n > 1.0 ? std::min(0.5 * n, kBeamLead) / n : 0.0; for (int i = 0; i < 3; i++) { p0[i] = from[i] + v[i] * cut; p1[i] = to[i] + v[i] * lead; } }
	const double back = (t - kBeamHold) / (kBeamBack - kBeamHold), open = 1.0 - BeamSmooth(back), push = 1.0 - BeamSmooth(back * 0.9);      // 推的量收得比洞慢一點：雲先流回來，洞再合
	const double s[3] = {p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]}, along = s[0] * dir[0] + s[1] * dir[1] + s[2] * dir[2]; double l2 = 0.0;
	for (int i = 0; i < 3; i++) { const double c = s[i] - along * dir[i]; l2 += c * c; o.a[i] = float(p0[i]); o.b[i] = float(dir[i]); o.c[i] = float(s[i]); }
	o.a[3] = float(open); o.b[3] = float(len); o.c[3] = l2 > 1.0 ? float(1.0 / l2) : 0.0f;
	o.d[0] = float(std::exp(-t / kBeamTau)); o.d[1] = float(std::min(std::exp(-std::max(t - held, 0.0) / kBeamTau), std::exp(-t / kBeamTau) + 0.2 * std::sqrt(l2) / 963.0));      // 後面那一項：先打的那一邊撐開得早，它的震波也掃得到這裡；兩端的半徑差最多是平移的兩成（483＝AZRB_WIDE − AZRB_CORE）
	 o.d[2] = float(push); o.d[3] = float(light); return true;
}
}
