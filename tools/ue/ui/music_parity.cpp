// 給 music_parity.mjs 用：同一段劇本跑 AzrMusicCore.h，每 0.1 秒印出每首曲子的音量
#include <cstdio>
#include "Game/AzrMusicCore.h"
struct Fake : azrmus::Source { double L; explicit Fake(double l) : L(l) {} double Length() const override { return L; } int Rate() const override { return 48000; } void Read(float* O, int F, bool) override { std::fill(O, O + 2 * F, 0.f); } };
struct Load : azrmus::Loading { Fake S; explicit Load(double l) : S(l) {} EState State() const override { return Ready; } azrmus::Source* Get() override { return &S; } };
int main()
{
	azrmus::Player P; P.Open = [](int K) { return std::make_shared<Load>(30.0 + K); }; azrmus::Want W; std::vector<float> Buf(1600);
	const auto Play = [&](int C, double F, double L = 1) { W.cue = C; W.fade = F; W.level = L; W.serial++; };
	for (int I = 0; I < 60 * 260; I++)
	{
		if (I == 0) Play(7, 0); if (I == 300) Play(0, .4); if (I == 324) Play(1, 0); if (I == 600) Play(5, 0); if (I == 1200) W.duck = true; if (I == 1500) W.duck = false;
		if (I == 1800) W.paused = true; if (I == 1980) W.paused = false; if (I == 4200) W.volume = .3; if (I == 5400) { W.after = 1; W.afterFade = 10; Play(9, 0); } if (I == 9000) Play(11, 0); if (I == 11000) Play(1, 0, .6); if (I == 11400) Play(0, 0);
		if (I == 9300) W.duck = true; if (I == 9400) W.full = true; if (I == 9900) W.full = false; if (I == 10300) W.duck = false; if (I == 12000) Play(5, 0); if (I == 12300) W.hold++;      // 墜機演出開到最大；播完就停、不再循環
		P.Render(W, Buf.data(), 800, 48000); if (I % 6) continue; printf("%d", I); for (int K = 1; K <= 13; K++) { double V = 0; for (const auto& T : P.tracks) if (T.key == K) V += T.vol; printf(" %.4f", V); } printf("\n");
	}
}
