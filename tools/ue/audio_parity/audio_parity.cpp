// 飛行聲音：C++ 混音和網頁版（web.mjs 錄的 web.f32）每 0.1 秒的音量差幾 dB。
// 編譯：g++ -std=c++20 -O2 -I ue/Source/AzureRequiem tools/ue/audio_parity/audio_parity.cpp -o <暫存>/snd && <暫存>/snd <f14_snd.bin> <web.f32> <輸出 ue.f32>
#include "Game/AzrFlightAudioCore.h"
#include <cstdio>
#include <fstream>
#include <iterator>
int main(int argc, char** argv)
{
	if (argc < 4) return 2; auto Read = [](const char* p) { std::ifstream f(p, std::ios::binary); return std::vector<char>(std::istreambuf_iterator<char>(f), {}); };
	azrsnd::Mixer m; const auto b = Read(argv[1]), w = Read(argv[2]); if (!m.bank.Read(reinterpret_cast<const uint8_t*>(b.data()), b.size()) || w.size() < 48000) { std::puts("讀不到檔案"); return 2; }
	constexpr int SR = 48000, B = 768; m.Init(SR); m.chunk = B; const int N = int(w.size() / 8); std::vector<float> o(size_t(N) * 2 + 2 * B); const float* web = reinterpret_cast<const float*>(w.data());
	for (int n = 0; n * B < N; n++)
	{
		const double t = double(n) * B / SR; const bool ab = t > 6 && t < 14; azrsnd::State s; s.active = t < 22; s.throttle = t < 3 ? .5 : t < 6 ? .8 : t < 14 ? 1 : .3; s.ab = ab; s.abLevel = ab ? std::min(1.0, (t - 6) / .8) : 0; s.speed = std::min(1.0, .4 + t * .03);
		s.g = t > 9 && t < 12 ? 8 : 1; s.highG = t > 10 && t < 12; s.stall = t > 19 && t < 21; s.pullUp = t > 15 && t < 18; s.booms = t >= 8; m.Render(s, &o[size_t(n) * B * 2], B);
	}
	double worst = 0, sum = 0; int cnt = 0; const int W = SR / 10;
	for (int i = 0; (i + 1) * W <= N; i++) { double a = 0, c = 0; for (int k = 0; k < 2 * W; k++) { a += double(web[2 * i * W + k]) * web[2 * i * W + k]; c += double(o[2 * i * W + k]) * o[2 * i * W + k]; } a = 10 * std::log10(a / (2 * W) + 1e-12); c = 10 * std::log10(c / (2 * W) + 1e-12); if (a < -70 && c < -70) continue; const double d = c - a; worst = std::max(worst, std::fabs(d)); sum += std::fabs(d); cnt++; if (i % 10 == 5 || std::fabs(d) > 1.5) printf("%5.1f 秒 網頁 %6.1f dB　Unreal %6.1f dB　差 %+.1f\n", i / 10.0, a, c, d); }
	std::ofstream(argv[3], std::ios::binary).write(reinterpret_cast<const char*>(o.data()), std::streamsize(size_t(N) * 8)); printf("平均差 %.2f dB，最大 %.2f dB\n", sum / cnt, worst); return worst > 1.5;
}
