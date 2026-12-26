// 飛行聲音的混音，照搬網頁 src/audio/Audio.ts 的 update()／sample()／start()：引擎、氣流、後燃器三條循環，點燃、音爆、PULL UP、失速、墜毀單發、選單的介面音，
//   最後過高頻壓低和壓縮器（算法同瀏覽器的 DynamicsCompressor，實測比對見 tools/ue/audio_parity）。純 C++，不依賴 UE
//   聲音檔由 tools/ue/f14/make_sound.py 從網頁版正在用的音效包轉成一個 f14_snd.bin（不進 repo）
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>

namespace azrsnd
{
enum Slot { Engine, Wind, Ab, AbKick, Boom, PullUp, Stall, Crash, Explosion, HitMissile, Click, SlotCount };
struct Clip { int rate = 44100, ch = 1; std::vector<int16_t> d; int Frames() const { return ch > 0 ? int(d.size()) / ch : 0; } };
struct Bank
{
	Clip c[SlotCount];
	/** 'AZS1'、段數，每段：取樣率、聲道、總取樣數、int16 資料；順序同 Slot。舊檔只有前 8 段也收，少的那幾段沒聲音 */
	bool Read(const uint8_t* p, size_t n)
	{
		size_t o = 8; int32_t cnt; if (n < 8 || std::memcmp(p, "AZS1", 4) != 0) return false; std::memcpy(&cnt, p + 4, 4); if (cnt < Crash + 1 || cnt > SlotCount) return false;      // 舊檔只有前 8 段：後面幾段沒聲音，其他照播
		for (int i = 0; i < cnt; i++)
		{
			Clip& k = c[i];
			int32_t h[3]; if (n - o < 12) return false; std::memcpy(h, p + o, 12); o += 12; if (h[0] < 8000 || h[1] < 1 || h[1] > 2 || h[2] < 2 || size_t(h[2]) * 2 > n - o) return false;
			k.rate = h[0]; k.ch = h[1]; k.d.resize(h[2]); std::memcpy(k.d.data(), p + o, size_t(h[2]) * 2); o += size_t(h[2]) * 2;
		}
		return true;
	}
};

/** 這一刻的飛行狀態（網頁版 AudioState 裡飛行用得到的） */
struct State { bool active = false, ab = false, highG = false, stall = false, pullUp = false; double throttle = 0, abLevel = 0, speed = 0 /* 佔這個高度極速的幾成 */, g = 1, volume = 1, flight = .2 /* 設定的飛行音量預設值 */; uint32_t booms = 0, crashes = 0, bumps = 0, clicks = 0; double sfx = 1; /* 累計次數，變多就播一次；bumps＝撞地彈回、clicks＝選單；sfx＝設定的戰鬥音效音量 */ };

/** 瀏覽器的壓縮器（Blink DynamicsCompressorKernel）：門檻 −20、膝 18、比例 3.5、6 毫秒、.28 秒，含自動補償音量；前視 6 毫秒 */
class Compressor
{
public:
	void Init(double sr)
	{
		SR = sr; Lin = Un(Thr); K = AtSlope(1 / Ratio); YKnee = Db(Knee(Un(Thr + KneeDb))); Makeup = std::pow(1 / Sat(1), .6); Pre.assign(size_t(std::max(1.0, .006 * sr)), {0, 0});
		const double r = .28 * sr, y1 = r * .09, y2 = r * .16, y3 = r * .42, y4 = r * .98; A[0] = y1; A[1] = -1.5788320352845888 * y1 + 2.3305837032074286 * y2 - .9141194204840429 * y3 + .1623677525612032 * y4;
		A[2] = .5334142869106424 * y1 - 1.272736789213631 * y2 + .9258856042207512 * y3 - .18656310191776226 * y4; A[3] = .08783463138207234 * y1 - .1694162967925622 * y2 + .08588057951595272 * y3 - .00429891410546283 * y4;
		A[4] = -.042416883008123074 * y1 + .1115693827987602 * y2 - .09764676325265872 * y3 + .028494263462021576 * y4;
	}
	void Run(double& l, double& r)
	{
		if (N++ % 32 == 0)
		{
			const double want = std::asin(std::min(1.0, Det)) / (HalfPi), diff = Db(Gain / std::max(want, 1e-9));
			if (want > Gain) { MaxAtt = -1; const double x = .25 * (std::min(0.0, std::max(-12.0, diff)) + 12), f = A[0] + x * (A[1] + x * (A[2] + x * (A[3] + x * A[4]))); Env = Un(5 / f); Up = true; }
			else { if (MaxAtt < 0 || MaxAtt < diff) MaxAtt = diff; Env = 1 - std::pow(.25 / std::max(.5, MaxAtt), 1 / (.006 * SR)); Up = false; }
			Want = want;
		}
		const double a = std::max(std::fabs(l), std::fabs(r)), at = a <= .0001 ? 1 : Sat(a) / a; const bool rel = at > Det; const double satRate = Un(std::max(2.0, -Db(at)) / (.0025 * SR)) - 1;
		Det = std::min(1.0, Det + (at - Det) * (rel ? satRate : 1)); Gain = Up ? std::min(1.0, Gain * Env) : Gain + (Want - Gain) * Env;
		std::swap(l, Pre[P].l); std::swap(r, Pre[P].r); P = (P + 1) % Pre.size(); const double g = Makeup * std::sin(HalfPi * Gain); l *= g; r *= g;
	}
private:
	static constexpr double Thr = -20, KneeDb = 18, Ratio = 3.5, HalfPi = 1.5707963267948966;
	static double Un(double db) { return std::pow(10, db / 20); }
	static double Db(double v) { return 20 * std::log10(std::max(v, 1e-12)); }
	double Knee(double x) const { return x < Lin ? x : Lin + (1 - std::exp(-K * (x - Lin))) / K; }
	double Sat(double x) const { return x < Un(Thr + KneeDb) ? Knee(x) : Un(YKnee + (Db(x) - Thr - KneeDb) / Ratio); }
	double AtSlope(double want) { double lo = .1, hi = 10000; const double x = Un(Thr + KneeDb); K = 5; for (int i = 0; i < 15; i++) { const double s = (Db(Knee(x * 1.001)) - Db(Knee(x))) / (Db(x * 1.001) - Db(x)); (s < want ? hi : lo) = K; K = std::sqrt(lo * hi); } return K; }
	struct F { double l, r; }; std::vector<F> Pre{{0, 0}}; size_t P = 0; uint64_t N = 0;
	double SR = 48000, Lin = .1, K = 5, YKnee = 0, Makeup = 1, A[5] = {}, Det = 0, Gain = 1, MaxAtt = -1, Env = 0, Want = 1; bool Up = false;
};

class Mixer
{
public:
	Bank bank; int chunk = 256;      // 幾個取樣更新一次狀態
	void Init(double sr)
	{
		SR = sr; Comp.Init(sr); const double A = std::pow(10, -6 / 40.0), w = 2 * 3.141592653589793 * 4500 / sr, cs = std::cos(w), al = std::sin(w) / 2 * std::sqrt(2.0), q = 2 * std::sqrt(A) * al, a0 = (A + 1) - (A - 1) * cs + q;      // 高頻架：4,500 Hz 以上 −6 dB
		B[0] = A * ((A + 1) + (A - 1) * cs + q) / a0; B[1] = -2 * A * ((A - 1) + (A + 1) * cs) / a0; B[2] = A * ((A + 1) + (A - 1) * cs - q) / a0; B[3] = 2 * ((A - 1) - (A + 1) * cs) / a0; B[4] = ((A + 1) - (A - 1) * cs - q) / a0;
	}
	/** 交錯的雙聲道 */
	void Render(const State& s, float* out, int frames) { for (int o = 0; o < frames;) { const int n = std::min(chunk, frames - o); Update(s, n / SR); Block(s, out + 2 * o, n); o += n; } }
	/** 三條循環現在要去的音量與速度（比對用） */
	struct Loop { double gain = 0, rate = 1, tGain = 0, tRate = 1, cGain = .1, cRate = .1, pos = 0; } loop[3];
	uint32_t shots[SlotCount] = {};
private:
	struct Voice { int slot; double gain, pos, rate; };
	static double Cl(double x, double a, double b) { return std::min(b, std::max(a, x)); }
	void Shot(int slot, double g, double rate = 1) { if (!bank.c[slot].Frames()) return; v.push_back({slot, g, 0, rate}); shots[slot]++; }
	void Update(const State& s, double dt)
	{
		t += dt; auto Set = [this](int i, double g, double tg, double r, double tr) { loop[i].tGain = g; loop[i].cGain = tg; loop[i].tRate = r; loop[i].cRate = tr; };
		if (s.booms != booms) { booms = s.booms; if (t - boomT > 3) { boomT = t; Shot(Boom, .5 * s.flight); } }
		if (s.crashes != crashes) { crashes = s.crashes; Shot(HitMissile, .9 * s.sfx); Shot(Crash, s.sfx); }      // 墜毀那一下也有「被飛彈打中」：網頁 Sim.ts hurtPlayer 先送 damage
		if (s.bumps != bumps) { bumps = s.bumps; seed = seed * 1664525u + 1013904223u; Shot(HitMissile, .9 * s.sfx); Shot(Explosion, .9 * s.sfx, .92 + .14 * (seed >> 16) / 65535.0); }      // 網頁 main.ts:1964、1968，Audio.ts:870、882
		if (s.clicks != clicks) { clicks = s.clicks; Shot(Click, .4); }      // 選單每次移動、確定都是這一聲，只受總音量影響；音效包另外寫的 .175 倍做檔時已經乘進去
		if (!s.active) { for (Loop& l : loop) { l.tGain = 0; l.cGain = .1; } abPrev = false; return; }
		const double thr = Cl(s.throttle, 0, 1), sp = Cl(s.speed, 0, 1), gl = Cl((std::fabs(s.g) - 5) / 9, 0, 1), fv = s.flight;
		Set(Engine, (.22 + .2 * thr) * fv, .25, .92 + .16 * thr + .06 * sp, .4); Set(Wind, (.05 + .16 * sp + (s.highG ? .3 : .16 * gl)) * fv, .2, s.highG ? .8 : .95 + .2 * sp, .3); Set(Ab, .6 * Cl(s.abLevel, 0, 1) * fv, .12, 1, .1);
		if (s.ab && !abPrev && t - abOff > 1.2 && t - abKick > 2) { Shot(AbKick, .5 * fv); abKick = t; }
		if (!s.ab && abPrev) abOff = t;
		abPrev = s.ab; voiceT -= dt; stallT -= dt;
		if (s.pullUp && voiceT <= 0) { Shot(PullUp, .75); voiceT = 1.8; }
		else if (s.stall && !s.pullUp && stallT <= 0) { Shot(Stall, .14); stallT = 1; }
	}
	static double At(const Clip& c, double pos, int ch, bool wrap) { const int n = c.Frames(), i = int(pos), j = i + 1 < n ? i + 1 : wrap ? 0 : i; if (i >= n) return 0; const int k = std::min(ch, c.ch - 1); const double a = c.d[size_t(i) * c.ch + k], b = c.d[size_t(j) * c.ch + k]; return (a + (b - a) * (pos - i)) / 32768; }
	void Block(const State& s, float* out, int n)
	{
		for (int f = 0; f < n; f++)
		{
			double x[2] = {0, 0};
			for (int i = 0; i < 3; i++)
			{
				Loop& l = loop[i]; const Clip& c = bank.c[i]; if (!c.Frames()) continue;
				if (f == 0) { kg[i] = 1 - std::exp(-1 / (SR * l.cGain)); kr[i] = 1 - std::exp(-1 / (SR * l.cRate)); }
				l.gain += (l.tGain - l.gain) * kg[i]; l.rate += (l.tRate - l.rate) * kr[i]; const double m = At(c, l.pos, 0, true) * l.gain; x[0] += m; x[1] += m; l.pos += l.rate * c.rate / SR; while (l.pos >= c.Frames()) l.pos -= c.Frames();
			}
			for (Voice& q : v) { const Clip& c = bank.c[q.slot]; x[0] += At(c, q.pos, 0, false) * q.gain; x[1] += At(c, q.pos, 1, false) * q.gain; q.pos += q.rate * c.rate / SR; }
			for (int ch = 0; ch < 2; ch++) { const double in = x[ch] * s.volume, y = B[0] * in + z[ch][0]; z[ch][0] = B[1] * in - B[3] * y + z[ch][1]; z[ch][1] = B[2] * in - B[4] * y; x[ch] = y; }
			Comp.Run(x[0], x[1]); out[2 * f] = float(Cl(x[0], -1, 1)); out[2 * f + 1] = float(Cl(x[1], -1, 1));
		}
		v.erase(std::remove_if(v.begin(), v.end(), [this](const Voice& q) { return q.pos >= bank.c[q.slot].Frames(); }), v.end());
	}
	Compressor Comp; std::vector<Voice> v; double SR = 48000, B[5] = {1, 0, 0, 0, 0}, z[2][2] = {}, kg[3] = {}, kr[3] = {}, t = 100, boomT = 0, abOff = 0, abKick = 0, voiceT = 0, stallT = 0; uint32_t booms = 0, crashes = 0, bumps = 0, clicks = 0, seed = 1; bool abPrev = false;
};

/** 突破音速的那一刻（Sim.ts updateBooms）：到 340 m/s 觸發一次，降到 .95 倍以下、隔 20 秒才能再來 */
struct BoomWatch { bool armed = false; double since = 99; bool Step(double speed, double dt) { since += dt; const double m = speed / 340; if (m < .95 && since > 20) armed = true; else if (armed && m >= 1) { armed = false; since = 0; return true; } return false; } };
}  // namespace azrsnd
