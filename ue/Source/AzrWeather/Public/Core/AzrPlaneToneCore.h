// AzrPlaneToneCore.h：太陽沒下山前，機身照網頁版調色要用的參數（ue/Shaders/AzrPlaneTone.usf）。只看太陽仰角
#pragma once
#include "Core/AzrToneCore.h"

namespace azrw
{
struct PlaneToneParams
{
	double s[4], h[4];      // 網頁 PostFX.ts setLook：暗部顏色＋對比、亮部顏色＋飽和度
	double wb[3][4];      // Unreal 的白平衡（TonemapCommon.ush WhiteBalance，色溫模式）× sRGB 轉 AP1；第四個＝暗部增益
	double cc[4], f0[4], f1[4];      // Unreal 的調色和底片曲線，意思寫在 .usf
};
inline PlaneToneParams MakePlaneTone(double el, double storm = 0, double real = 0)      // real＝傍晚幾成不加網頁那道橘調色（azr.F14DuskReal）； storm＝網頁 cgStorm（晴 0、多雲 .45、陰雨 1）
{
	PlaneToneParams P;
	// 網頁 WorldView.ts 的 golden、storm、night，照順序混
	const auto C = [](double v) { return std::clamp(v, 0.0, 1.0); }; const double Go = C((20 - el) / 16) * C((el + 7) / 7) * (1 - .85 * storm) * (1 - real), Ni = C((-2 - el) / 9);
	constexpr double S0[4] = {.96, 1, 1.05, 1.14}, S1[4] = {.86, .86, 1.10, 1.22}, S2[4] = {.76, .90, 1.20, 1.12}, Ss[4] = {.90, .98, 1.05, 1.24}, Hs[4] = {.94, 1.00, 1.05, .66}, H0[4] = {1.05, 1.01, .94, 1.16}, H1[4] = {1.30, 1.00, .66, 1.28}, H2[4] = {.90, .98, 1.12, .80};
	for (int i = 0; i < 4; i++) { double a = S0[i] + (S1[i] - S0[i]) * Go, b = H0[i] + (H1[i] - H0[i]) * Go; a += (Ss[i] - a) * storm; b += (Hs[i] - b) * storm; P.s[i] = a + (S2[i] - a) * Ni; P.h[i] = b + (H2[i] - b) * Ni; }
	const TrueSunShadowGrade g = TrueSunShadowSoft(el);
	{
		constexpr double Cat[3][3] = {{.8951, .2664, -.1614}, {-.7502, 1.7135, .0367}, {.0389, -.0685, 1.0296}}, CatI[3][3] = {{.9869929, -.1470543, .1599627}, {.4323053, .5183603, .0492912}, {-.0085287, .0400428, .9684867}};
		constexpr double X[3][3] = {{.4123908, .3575843, .1804808}, {.2126390, .7151687, .0721923}, {.0193308, .1191948, .9505322}}, XA[3][3] = {{1.6410234, -.3248033, -.2364247}, {-.6636629, 1.6153316, .0167563}, {.0117219, -.0082844, .9883949}};      // sRGB → XYZ（D65）；XYZ（D60）→ AP1
		constexpr double D6[3][3] = {{1.0130349, .0061053, -.0149710}, {.0076982, .9981648, -.0050320}, {-.0028413, .0046851, .9245066}};      // D65 → D60
		const double T = TrueSunWhiteTemp(el) * 1.4388 / 1.438, o = 1 / T, x = T <= 7000 ? .244063 + (.09911e3 + (2.9678e6 - 4.6070e9 * o) * o) * o : .237040 + (.24748e3 + (1.9018e6 - 2.0064e9 * o) * o) * o, y = -3 * x * x + 2.87 * x - .275;
		const double Src[3] = {x / y, 1, (1 - x - y) / y}, Dst[3] = {.3127 / .329, 1, (1 - .3127 - .329) / .329}; double K[3];
		for (int i = 0; i < 3; i++) { double a = 0, b = 0; for (int j = 0; j < 3; j++) { a += Cat[i][j] * Dst[j]; b += Cat[i][j] * Src[j]; } K[i] = a / b; }
		const auto Mul = [](const double (&A)[3][3], const double (&B)[3][3], double (&R)[3][3]) { for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) { R[i][j] = 0; for (int k = 0; k < 3; k++) R[i][j] += A[i][k] * B[k][j]; } };
		double A[3][3], B[3][3], E[3][3], F[3][3]; Mul(Cat, X, A); for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) A[i][j] *= K[i];
		Mul(CatI, A, B); Mul(D6, B, E); Mul(XA, E, F); for (int i = 0; i < 3; i++) { for (int j = 0; j < 3; j++) P.wb[i][j] = F[i][j]; P.wb[i][3] = g.gain[i]; }
	}
	P.cc[0] = g.shadowsMax; P.cc[1] = g.saturation; P.cc[2] = g.mid * g.contrast; P.cc[3] = g.mid;
	constexpr double Slope = .88, White = .04; const double ts = 1 - g.filmToe, hs = 1 + White - g.filmShoulder, bt = .18 / ts - 1, tm = std::log10(.18) - .5 * std::log((1 + bt) / (1 - bt)) * (ts / Slope), sm = (1 - g.filmToe) / Slope - tm, hm = g.filmShoulder / Slope - sm;
	P.f0[0] = 2 * ts; P.f0[1] = -2 * Slope / ts; P.f0[2] = tm; P.f0[3] = hm; P.f1[0] = sm; P.f1[1] = 2 * hs; P.f1[2] = 2 * Slope / hs; P.f1[3] = 1 / (hm - tm); return P;
}
}  // namespace azrw
