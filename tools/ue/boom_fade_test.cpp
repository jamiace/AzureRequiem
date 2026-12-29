// 音障雲濃淡：BoomFade（現在）對 BoomCone（網頁版）。g++ -std=c++20 -O1 -I ue/Source/AzrWeather/Public tools/ue/boom_fade_test.cpp -o /tmp/bf && /tmp/bf
#include "Core/AzrPlaneFx.h"
#include <cstdio>
#include <functional>
using namespace azrw::plane;
static double Look(double I) { return I > .0005 ? 1 - std::exp(-15 * I) : 0; }      // 畫面上約多濃：雲端 12-30 量到 I .038 還有約三到四成
struct R { double diff = 0, jumpOld = 0, jumpNew = 0; };
// Kt(t)：每秒的節數；從 From 秒開始統計每格最大的「變淡」
static R Run(const char* Name, double Fps, double Secs, double From, std::function<double(double)> Kt, bool bPrint)
{
	BoomOnce B; BoomFade F; R r; double po = 0, pn = 0; const double dt = 1 / Fps;
	for (int i = 0; i * dt < Secs; i++)
	{
		const double t = i * dt; PlaneState s; s.speed = Kt(t) * .514444; B.Step(s.speed, i ? dt : 0); const double o = BoomCone(s, B.since), n = F.Step(s, B.since, i ? dt : 0);
		if (t >= From) { r.diff = std::max(r.diff, std::fabs(o - n)); r.jumpOld = std::max(r.jumpOld, Look(po) - Look(o)); r.jumpNew = std::max(r.jumpNew, Look(pn) - Look(n)); }
		po = o; pn = n; if (bPrint && t >= From && i % int(Fps / 5) == 0) printf("%s %.1f 秒 %3.0f 節 舊 %.3f 新 %.3f\n", Name, t, Kt(t), o, n);
	}
	return r;
}
int main()
{
	int bad = 0; const auto Say = [&](const char* N, R r, bool ok) { printf("%s %s：新舊最大差 %.4f，畫面上一格最多變淡 舊 %.3f 新 %.3f\n", ok ? "過" : "沒過", N, r.diff, r.jumpOld, r.jumpNew); bad += !ok; };
	for (double Fps : {30., 60., 144.})
	{
		const auto First = [](double t) { return std::min(500 + 15 * t, 780.); };      // 約 10.8 秒破音速，一路加速
		R a = Run("第一次", Fps, 25, 0, First, false); Say("第一次破音速，之後保持超音速", a, a.diff < 1e-9);
		const auto Hit = [&](double t) { return t < 11.5 ? First(t) : 537.; };      // 破音速 .7 秒後撞海，一格掉到 537 節
		R b = Run("撞海", Fps, 16, 11.4, Hit, false); Say("撞海一格掉到 537 節", b, b.jumpNew < 5.0 / Fps);
		const auto Slow = [&](double t) { return t < 11.5 ? First(t) : std::max(672 - 40 * (t - 11.5), 500.); };
		R c = Run("減速", Fps, 16, 11.4, Slow, false); Say("收油門每秒慢 40 節", c, c.jumpNew < 5.0 / Fps);
		const auto Again = [&](double t) { return t < 12 ? First(t) : t < 16 ? std::max(680 - 40 * (t - 12), 600.) : std::min(600 + 15 * (t - 16), 720.); };      // 約 20.1 秒第二次破音速，離上次約 9 秒
		R d = Run("第二次", Fps, 24, 18.5, Again, false); Say("20 秒內第二次破音速", d, d.jumpNew < 5.0 / Fps && d.jumpOld > .9);
	}
	return bad;
}
