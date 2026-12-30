// 無線電的人聲：照網頁版 src/audio/Audio.ts 的 playVoice、radioStatic。人聲不經過壓高頻的濾波，直接進壓縮器；雜訊跟音效走
//   訊號很差時（暴君的遺言、核爆的電磁干擾）：窄頻、破音、斷斷續續，底下墊雜訊。強度 1～3
//   純 C++，不依賴 UE。Mixer（AzrFlightAudioCore.h）每個取樣叫一次 Next；解碼在外面做，這裡只等它好
#pragma once
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <memory>
#include <vector>

namespace azrsnd
{
/** 一段解好的人聲：背景解碼，好了把 state 設成 1；沒有或壞掉設成 2 */
struct VoiceClip { std::vector<int16_t> d; int rate = 48000; std::atomic<int> state{0}; std::atomic<bool> ended{false}; };

/** 要說哪一段。serial 變了就換成這一段（clip 空的＝只有雜訊，兩個都沒有＝停） */
struct VoiceWant { std::shared_ptr<VoiceClip> clip; double vol = 0, glitch = 0, hiss = 0, hissVol = 0; uint32_t serial = 0; bool paused = false; };      // hiss：雜訊幾秒

class VoicePlayer
{
public:
	void Init(double sr) { SR = sr; }
	void Set(const VoiceWant& W)
	{
		Paused = W.paused; if (W.serial == Serial) return; Serial = W.serial; Now = W; Pos = 0; HissAt = 0; GateT = 0; GateTo = 1; Gate = 1; NextGate = .15; bStart = false; for (Biquad* b : {&Hp, &Lp, &Bp}) b->z[0] = b->z[1] = 0;
		const double lv = (std::min(3.0, std::max(1.0, W.glitch)) - 1) / 2; Hp.High(520 + 480 * lv, SR); Lp.Low(2600 - 1000 * lv, SR); Bp.Band(1800, .7, SR);
	}
	/** 下一個取樣：voice 直接進壓縮器，hiss 進音效那一條。沒有東西時回傳 false */
	bool Next(double& voice, double& hiss)
	{
		voice = hiss = 0; if (Paused) return false; bool bOn = false;
		if (Now.clip)
		{
			const int s = Now.clip->state.load(std::memory_order_acquire); if (s == 0) return false; const std::vector<int16_t>& d = Now.clip->d; const size_t i = size_t(Pos);
			if (s == 2 || i >= d.size()) { Now.clip->ended = true; Now.clip.reset(); }
			else
			{
				const double a = d[i], b = i + 1 < d.size() ? d[i + 1] : a, x = (a + (b - a) * (Pos - double(i))) / 32768; Pos += Now.clip->rate / SR; bOn = true;
				if (Now.glitch <= 0) voice = x * Now.vol; else { StepGate(Pos / Now.clip->rate); voice = std::tanh(Lp.Run(Hp.Run(x)) * 4 * std::min(3.0, std::max(1.0, Now.glitch))) * .8 * Gate * Now.vol; }
			}
		}
		if (Now.hiss > 0 && HissAt < Now.hiss)
		{
			const double t = HissAt; HissAt += 1 / SR; const double w = Rnd() * 2 - 1; Brown += .35 * (w - Brown); if (Rnd() < .0009) Crackle = 1; Crackle *= .995;
			hiss = Bp.Run((Brown * .5 * (.55 + .45 * std::sin(t * 7.3) * std::sin(t * 2.1 + 1)) + w * Crackle * .9) * .6) * Now.hissVol * .55; bOn = true;
		}
		return bOn;
	}

private:
	struct Biquad
	{
		double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z[2] = {};
		void Put(double B0, double B1, double B2, double A0, double A1, double A2) { b0 = B0 / A0; b1 = B1 / A0; b2 = B2 / A0; a1 = A1 / A0; a2 = A2 / A0; }
		// 瀏覽器的 lowpass、highpass：Q 是分貝，預設 1；bandpass 的 Q 是倍數
		void Low(double f, double sr) { const double w = Tau * f / sr, c = std::cos(w), al = std::sin(w) / (2 * std::pow(10, 1 / 20.0)); Put((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al); }
		void High(double f, double sr) { const double w = Tau * f / sr, c = std::cos(w), al = std::sin(w) / (2 * std::pow(10, 1 / 20.0)); Put((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al); }
		void Band(double f, double q, double sr) { const double w = Tau * f / sr, c = std::cos(w), al = std::sin(w) / (2 * q); Put(al, 0, -al, 1 + al, -2 * c, 1 - al); }
		double Run(double x) { const double y = b0 * x + z[0]; z[0] = b1 * x - a1 * y + z[1]; z[1] = b2 * x - a2 * y; return y; }
		static constexpr double Tau = 6.283185307179586;
	};
	double Rnd() { Seed = Seed * 1664525u + 1013904223u; return (Seed >> 8) / 16777216.0; }
	/** 斷斷續續：每隔 .12～.45 秒斷 .04～.18 秒，斷的時候全無或剩四分之一，進出各 10 毫秒 */
	void StepGate(double t)
	{
		const double LV = std::min(3.0, std::max(1.0, Now.glitch));
		if (!bStart) { bStart = true; NextGate = .15 + (.12 + Rnd() * .33) / (1 + .6 * (LV - 1)); GateT = 1e9; }
		if (t >= NextGate) { GateTo = Rnd() < .3 ? .25 : 0; const double off = (.04 + Rnd() * .14) * (1 + .75 * (LV - 1)); GateT = t + off; NextGate = GateT + (.12 + Rnd() * .33) / (1 + .6 * (LV - 1)); }
		if (t >= GateT) { GateTo = 1; GateT = 1e9; }
		const double step = 1 / (.01 * SR); Gate = GateTo > Gate ? std::min(GateTo, Gate + step) : std::max(GateTo, Gate - step);
	}
	VoiceWant Now; Biquad Hp, Lp, Bp; double SR = 48000, Pos = 0, HissAt = 0, Gate = 1, GateT = 0, GateTo = 1, NextGate = 0, Brown = 0, Crackle = 0; uint32_t Serial = 0, Seed = 7; bool Paused = false, bStart = false;
};
}  // namespace azrsnd
