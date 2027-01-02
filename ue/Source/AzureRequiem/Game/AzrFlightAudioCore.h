// 飛行聲音的混音，照搬網頁 src/audio/Audio.ts 的 update()／sample()／start()：引擎、氣流、後燃器三條循環，點燃、音爆、PULL UP、失速、墜毀單發、選單的介面音，和戰鬥音效（機砲、飛彈、鎖定、警報、爆炸、核爆；網頁 play()），
//   最後過高頻壓低和壓縮器（算法同瀏覽器的 DynamicsCompressor，實測比對見 tools/ue/audio_parity）。純 C++，不依賴 UE
//   聲音檔由 tools/ue/f14/make_sound.py 從網頁版正在用的音效包轉成一個 f14_snd.bin（不進 repo）
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>
#include "AzrVoiceCore.h"

namespace azrsnd
{
enum Slot { Engine, Wind, Ab, AbKick, Boom, PullUp, Stall, Crash, Explosion, HitMissile, Click,
	GunLoop, LockBeep, LockTone, Alarm1, Alarm2, Alarm3, Jet, TlsLoop, GunTail, GunBurst, Launch, ExplBig, ExplHit, Hit, Spark, Flare, Radio, Select, Select2, SelectSp, Empty, Deny, Defeat, PassMissile, TlsStart, TlsEnd, Cloak, FileCount,
	Eml = FileCount, Ding, Static, BeamBeep, CrSplash, CrEngine, CrSkim, SlotCount };      // 最後七種是程式算的，不在檔案裡
inline constexpr const char* SlotName[SlotCount] = {"引擎", "風", "後燃器", "點火", "音爆", "拉起", "失速", "墜毀", "爆炸", "被飛彈打中", "點擊", "機砲", "鎖定中", "鎖定", "警報1", "警報2", "警報3", "別架飛機", "雷射", "機砲收尾", "遠處機砲", "發射", "大爆炸", "命中", "被機砲打中", "火花", "熱焰彈", "無線電", "換目標", "換兵裝", "換特殊", "沒彈", "不行", "失敗", "飛彈掠過", "雷射開", "雷射關", "匿蹤", "電磁砲", "成功", "干擾", "震盪束鎖定", "落海水花", "墜機引擎", "滑行水聲"};      // 測試記錄用
/** 一聲戰鬥音效：網頁 Audio.ts play() 的名字。dist＝離鏡頭幾公尺（自己的填 0）、pan＝左右（−1～1）、k＝核爆多近、雜訊多大 */
enum class Play : uint8_t { GunFar, Launch, Eml, TlsStart, TlsEnd, Explosion, ExplBig, Hit, HitMissile, Spark, Flare, Radio, Select, Select2, SelectSp, Empty, Deny, ExplHit, Crash, PassMissile, Boom, Victory, Defeat, Cloak, Nuke, NukeRumble, Static, BeamLock, BeamFire, CrashSplash, CrashSlap, CrashPop };
struct Cue { Play what; double dist = 0, pan = 0, k = 1, sec = 3.5; bool fade = false; };      // 墜機演出那三種：k＝多用力、sec＝都普勒的倍率。sec、fade：無線電雜訊放幾秒、越來越弱
struct Clip { int rate = 44100, ch = 1; std::vector<int16_t> d; int Frames() const { return ch > 0 ? int(d.size()) / ch : 0; } };
struct Bank
{
	Clip c[SlotCount];
	/** 'AZS1'、段數，每段：取樣率、聲道、總取樣數、int16 資料；順序同 Slot。舊檔只有前 8 段也收，少的那幾段沒聲音 */
	bool Read(const uint8_t* p, size_t n)
	{
		size_t o = 8; int32_t cnt; if (n < 8 || std::memcmp(p, "AZS1", 4) != 0) return false; std::memcpy(&cnt, p + 4, 4); if (cnt < Crash + 1 || cnt > FileCount) return false;      // 舊檔只有前 8 段：後面幾段沒聲音，其他照播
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
struct State { double crEngine = 0, crSkim = 0, crDist = 0, crPan = 0, crDop = 1; /* ANZU 墜機演出的兩條循環：強度 0～1、離鏡頭幾公尺、左右、都普勒 */ bool active = false, ab = false, highG = false, stall = false, pullUp = false; bool gun = false, laser = false, locking = false, locked = false, missile = false; double missileDist = 1e9, jetDist = 1e9, jetClosing = 0, jetPan = 0, gunVol = 1.6 /* 自己的機砲，設定頁 */; double throttle = 0, abLevel = 0, speed = 0 /* 佔這個高度極速的幾成 */, g = 1, volume = 1, flight = .2 /* 設定的飛行音量預設值 */; uint32_t booms = 0, crashes = 0, bumps = 0, clicks = 0, cuts = 0; double deaf = 1, damp = 0; /* 第三關 Hastur 的聲音干擾：全部的音量、只有音效變悶幾成 */ double sfx = 1, intro = 1 /* 起飛漸大、結束漸小：只乘在無線電上，別的已經乘進 volume */; /* 累計次數，變多就播一次；bumps＝撞地彈回、clicks＝選單；sfx＝設定的戰鬥音效音量 */ };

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
	VoicePlayer radio;      // 無線電的人聲
	void Init(double sr)
	{
		SR = sr; Comp.Init(sr); radio.Init(sr); const double A = std::pow(10, -6 / 40.0), w = 2 * 3.141592653589793 * 4500 / sr, cs = std::cos(w), al = std::sin(w) / 2 * std::sqrt(2.0), q = 2 * std::sqrt(A) * al, a0 = (A + 1) - (A - 1) * cs + q;      // 高頻架：4,500 Hz 以上 −6 dB
		B[0] = A * ((A + 1) + (A - 1) * cs + q) / a0; B[1] = -2 * A * ((A - 1) + (A + 1) * cs) / a0; B[2] = A * ((A + 1) + (A - 1) * cs - q) / a0; B[3] = 2 * ((A - 1) - (A + 1) * cs) / a0; B[4] = ((A + 1) - (A - 1) * cs - q) / a0; Synth(); SynthCrash();
	}
	/** 交錯的雙聲道 */
	void Render(const State& s, float* out, int frames) { for (int o = 0; o < frames;) { const int n = std::min(chunk, frames - o); Update(s, n / SR); Block(s, out + 2 * o, n); o += n; } }
	/** 三條循環現在要去的音量與速度（比對用） */
	struct Loop { double gain = 0, rate = 1, tGain = 0, tRate = 1, cGain = .1, cRate = .1, pos = 0; } loop[3];
	uint32_t shots[SlotCount] = {}; bool fixed = false;      // fixed：比對用，播放速度不隨機
	/** 這一刻發生的事，照先後播（網頁 play()） */
	void Queue(const std::vector<Cue>& q, const State& s) { for (const Cue& c : q) One(c, s); }
private:
	struct Voice { int slot; double gain, pos, rate, pan = 0; bool panned = false, low = false, swell = false; double len = 0; bool fade = false; double b0 = 1, a1 = 0, a2 = 0, z[2][2] = {}; };
	static double Cl(double x, double a, double b) { return std::min(b, std::max(a, x)); }
	void Shot(int slot, double g, double rate = 1) { if (!bank.c[slot].Frames()) return; v.push_back({slot, g, 0, rate}); shots[slot]++; }
	double Rnd(double a, double b) { if (fixed) return (a + b) / 2; seed = seed * 1664525u + 1013904223u; return a + (b - a) * (seed >> 16) / 65535.0; }
	static double Far(double d, double ref) { return 1 / (1 + std::pow(std::max(0.0, d) / ref, 1.35)); }
	/** 網頁 sample()：遠的小聲、悶、分左右。g 已經乘過音量設定和 SlotVol */
	void Sample(int slot, double g, double rate, double d, double pan, double ref)
	{
		const double vol = g * Far(d, ref); if (vol < .004 || !bank.c[slot].Frames() || v.size() > 96) return; Voice q{slot, vol, 0, rate};
		if (d > 150) { const double w = 2 * 3.141592653589793 * Cl(12000 / (1 + d / 450), 220, 12000) / SR, cs = std::cos(w), al = std::sin(w) / (2 * std::pow(10, 1 / 20.0)), a0 = 1 + al; q.low = true; q.b0 = (1 - cs) / 2 / a0; q.a1 = -2 * cs / a0; q.a2 = (1 - al) / a0; }      // BiquadFilter lowpass，Q 預設 1 dB
		if (pan != 0 && d > 30) { q.panned = true; q.pan = Cl(pan, -1, 1) * std::min(1.0, d / 200); }
		v.push_back(q); shots[slot]++;
	}
	/** 雙二階低通的係數（BiquadFilter lowpass，Q 預設 1 dB） */
	void Low(double hz, double& b0, double& a1, double& a2) const { const double w = 2 * 3.141592653589793 * std::min(hz, SR * .49) / SR, cs = std::cos(w), al = std::sin(w) / (2 * std::pow(10, 1 / 20.0)), a0 = 1 + al; b0 = (1 - cs) / 2 / a0; a1 = -2 * cs / a0; a2 = (1 - al) / a0; }
	/** 網頁 crashOneShot()：演出專用的距離曲線 1／(1＋d／700)，不走一般音效的衰減 */
	void Cine(int slot, double g, double rate, double d, double pan)
	{
		Voice q{slot, g / (1 + d / 700), 0, rate}; if (q.gain < .004 || !bank.c[slot].Frames()) return;
		q.low = true; Low(Cl(14000 / (1 + d / 600), 300, 14000), q.b0, q.a1, q.a2); q.panned = true; q.pan = Cl(pan, -1, 1) * .8; v.push_back(q); shots[slot]++;
	}
	void One(const Cue& c, const State& s)
	{
		const double x = s.sfx, d = c.dist, p = c.pan;      // 參考距離照網頁 REF_DIST，沒列的 220；倍率 .625、.2、1.6 是音效包對照表寫的
		switch (c.what)
		{
		case Play::GunFar: if (t - burstT < .35) return; burstT = t; Sample(GunBurst, .7 * x, Rnd(.96, 1.04), d, p, 180); break;
		case Play::Launch: Sample(Launch, .9 * x, Rnd(.96, 1.05), d, p, 210); break;
		case Play::Eml: Sample(Eml, x, Rnd(.97, 1.03), d, p, 480); Sample(Explosion, .55 * x, Rnd(.72, .8), d, p, 330); Sample(ExplBig, .5 * x, Rnd(.55, .62), d, p, 520); break;
		case Play::TlsStart: Sample(TlsStart, .85 * x, Rnd(.97, 1.03), d, p, 420); break;
		case Play::TlsEnd: Sample(TlsEnd, .6 * x, Rnd(.97, 1.03), d, p, 300); break;
		case Play::Explosion: Sample(Explosion, .9 * x, Rnd(.92, 1.06), d, p, 330); break;
		case Play::ExplBig: Sample(ExplBig, x, Rnd(.94, 1.04), d, p, 520); break;
		case Play::Hit: Sample(Hit, .9 * x, Rnd(.94, 1.06), 0, 0, 220); break;
		case Play::HitMissile: Sample(HitMissile, .9 * x, 1, 0, 0, 220); break;
		case Play::Spark: Sample(Spark, .4 * x, Rnd(.9, 1.15), d, p, 110); break;
		case Play::Flare: Sample(Flare, .5 * x, Rnd(.96, 1.06), d, p, 150); break;
		case Play::Radio: Sample(Radio, .4, 1, 0, 0, 220); break;
		case Play::Select: Sample(Select, .5, 1, 0, 0, 220); break;
		case Play::Select2: Sample(Select2, .45, 1, 0, 0, 220); break;
		case Play::SelectSp: Sample(SelectSp, .45, 1, 0, 0, 220); break;
		case Play::Empty: Sample(Empty, .5 * .2, 1, 0, 0, 220); break;
		case Play::Deny: Sample(Deny, .1, 1, 0, 0, 220); break;
		case Play::ExplHit: Sample(ExplHit, .9 * x, Rnd(.95, 1.05), d, p, 330); break;
		case Play::Crash: Sample(Crash, x, 1, d, p, 520); break;
		case Play::PassMissile: Sample(PassMissile, .8 * .625 * x, 1, d, p, 200); break;
		case Play::Boom: Sample(Boom, .5 * s.flight, 1, d, p, 1200); break;
		case Play::Victory: Sample(Ding, .75, 1, 0, 0, 220); break;
		case Play::Defeat: Sample(Defeat, .5 * 1.6, 1, 0, 0, 220); break;
		case Play::Cloak: if (d * 3.28084 > 6000) return; { Voice q{Cloak, 1.5 * std::pow(10, -10 * d * 3.28084 / 6000 / 20) * x, 0, 1}; if (p != 0) { q.panned = true; q.pan = Cl(p, -1, 1) * std::min(1.0, d * 3.28084 / 600); } if (bank.c[Cloak].Frames()) { v.push_back(q); shots[Cloak]++; } } break;
		case Play::Nuke: Sample(Boom, c.k * s.flight, .75, 0, 0, 1200); Sample(ExplBig, 1.6 * c.k * x, .32, 0, 0, 520); Sample(Crash, 1.2 * c.k * x, .45, 0, 0, 520); Sample(ExplBig, c.k * x, .24, 0, 0, 520); break;      // playNuke()
		// 巨響之後拖長的低沉隆隆聲（導演 12-29 准的第 9 項）：網頁版的大爆炸聲放慢到 1/5～1/8、只留低音，五段錯開疊起來，慢慢進、慢慢退。段數、快慢、大小是【提案】
		case Play::NukeRumble:
		{
			static const double R[5][3] = {{.4, .20, .75}, {2.6, .155, .62}, {6.0, .175, .48}, {10.0, .135, .34}, {14.5, .125, .22}}; if (!bank.c[ExplBig].Frames()) break;
			for (const auto& r : R) { Voice q{ExplBig, r[2] * c.k * x, 0, r[1]}; q.pos = -r[0] * r[1] * bank.c[ExplBig].rate; q.swell = q.low = true; const double w = 2 * 3.141592653589793 * 170 / SR, cs = std::cos(w), al = std::sin(w) / 1.4142, a0 = 1 + al; q.b0 = (1 - cs) / 2 / a0; q.a1 = -2 * cs / a0; q.a2 = (1 - al) / a0; v.push_back(q); }
			break;
		}
		case Play::Static: Sample(Static, c.k * .55, 1, 0, 0, 220); if (!v.empty() && v.back().slot == Static) { v.back().len = c.sec * SR; v.back().fade = c.fade; } break;
		case Play::BeamLock: Sample(BeamBeep, .09, 1, 0, 0, 220); break;      // lockTone()
		case Play::BeamFire: { const double q = Cl(p, -.6, .6); Sample(Eml, x, .62, 0, q, 480); Sample(ExplBig, 1.2 * x, .4, 0, q, 520); Sample(Boom, .8 * s.flight, .7, 0, q, 1200); Sample(ExplBig, .8 * x, .28, 0, q, 520); break; }      // playShockwave()
		case Play::CrashSplash: Cine(CrSplash, 1.5, .8 * c.sec, d, p); break;      // crashOneShot()
		case Play::CrashSlap: Cine(CrSplash, .55 + .6 * c.k, Rnd(1.05, 1.3) * c.sec, d, p); break;
		case Play::CrashPop: Cine(Explosion, Rnd(.35, .6) * x, Rnd(.5, .72) * c.sec, d, p); break;
		}
	}
	/** 網頁用程式算的三種：電磁砲 emlBuffer()、任務成功 dingBuffer()、核爆干擾 radioStatic(3.5) */
	void Synth()
	{
		constexpr double Pi2 = 6.283185307179586; const int sr = int(SR); uint32_t h = 20241228; const auto W = [&h] { h = h * 1664525u + 1013904223u; return (h >> 8) / 8388607.5 - 1; };
		const auto Put = [sr](Clip& c, const std::vector<double>& L, const std::vector<double>& R) { c.rate = sr; c.ch = 2; c.d.resize(L.size() * 2); for (size_t i = 0; i < L.size(); i++) { c.d[2 * i] = int16_t(Cl(L[i], -1, 1) * 32767); c.d[2 * i + 1] = int16_t(Cl(R[i], -1, 1) * 32767); } };
		{
			const int n = int(sr * 2.2 + .5); std::vector<double> dry(n), L(n), R(n), e[3]; double ph = 0, lp = 0, lp2 = 0, hp = 0, was = 0, tl = 0, tl2 = 0; static const double ring[4][2] = {{1840, .32}, {2710, .22}, {3965, .15}, {5230, .09}};
			for (int i = 0; i < n; i++)
			{
				const double x = double(i) / sr, w = W(); hp = .92 * (hp + w - was); was = w; const double crack = hp * std::exp(-x / .003) * 1.6 + (i < sr * .0008 ? 1 : 0); lp += .06 * (w - lp); lp2 += .06 * (lp - lp2); ph += Pi2 * (38 + 42 * std::exp(-x / .06)) / sr;
				const double thump = std::sin(ph) * std::exp(-x / .3) * 1.25 * std::min(1.0, x / .002) + std::sin(ph * .62) * std::exp(-x / .5) * .6 * std::min(1.0, x / .01) + lp2 * 6.5 * std::exp(-x / .11); double met = 0; for (const auto& r : ring) met += std::sin(Pi2 * r[0] * x + r[0]) * r[1];
				tl += .02 * (w - tl); tl2 += .02 * (tl - tl2); dry[i] = crack + thump + met * std::exp(-x / .12) * .35 * std::min(1.0, x / .004) + tl2 * 9 * std::exp(-x / .7) * std::min(1.0, x / .05);
			}
			static const double echo[3][3] = {{.16, .32, .6}, {.34, .2, .35}, {.55, .12, .25}}; for (int j = 0; j < 3; j++) { e[j].assign(n, 0); double y = 0; const int o = int(sr * echo[j][0] + .5); for (int i = o; i < n; i++) { y += echo[j][2] * (dry[i - o] - y); e[j][i] = y * echo[j][1]; } }
			double pk = 1e-3; for (int i = 0; i < n; i++) { L[i] = std::tanh((dry[i] + e[0][i] + e[2][i] * .8) * 1.4); R[i] = std::tanh((dry[i] + e[1][i] + e[2][i]) * 1.4); pk = std::max({pk, std::fabs(L[i]), std::fabs(R[i])}); }
			for (int i = 0; i < n; i++) { L[i] *= .95 / pk; R[i] *= .95 / pk; } Put(bank.c[Eml], L, R);
		}
		{ const int n = sr * 2; std::vector<double> L(n); for (int i = 0; i < n; i++) { const double x = double(i) / sr; L[i] = (std::sin(2 * 3.141592653589793 * 740.0 * x) * std::exp(-x / 0.55) + 0.22 * std::sin(2 * 3.141592653589793 * 740.0 * 2 * x) * std::exp(-x / 0.25) + 0.08 * std::sin(2 * 3.141592653589793 * 740.0 * 2.76 * x) * std::exp(-x / 0.12) + 0.12 * std::sin(2 * 3.141592653589793 * 740.0 * 0.5 * x) * std::exp(-x / 0.4)) * std::min(1.0, x / .006) * 0.6; } Put(bank.c[Ding], L, L); }
		{
			const int n = int(sr * 6); std::vector<double> L(n); double lp = 0, cr = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0; const double w0 = Pi2 * 1800 / sr, al = std::sin(w0) / 1.4, a0 = 1 + al, cs = std::cos(w0);
			for (int i = 0; i < n; i++) { const double w = W(); lp += .35 * (w - lp); if ((W() + 1) / 2 < .0009) cr = 1; cr *= .995; const double x = double(i) / sr, in = (lp * .5 * (.55 + .45 * std::sin(x * 7.3) * std::sin(x * 2.1 + 1)) + w * cr * .9) * .6, y = (al * in - al * x2 + 2 * cs * y1 - (1 - al) * y2) / a0; x2 = x1; x1 = in; y2 = y1; y1 = y; L[i] = y; }
			Put(bank.c[Static], L, L);
		}
		{ const int n = int(sr * .3); std::vector<double> L(n); for (const double at : {0.0, .16}) for (int i = 0; i < int(sr * .14); i++) { const double x = double(i) / sr, g = x < .012 ? x / .012 : std::pow(.0008 / .09, std::min(1.0, (x - .012) / .108)); if (const int o = i + int(sr * at); o < n) L[o] += std::sin(Pi2 * 1850 * x) * g; } Put(bank.c[BeamBeep], L, L); }      // 1,850 Hz 短促兩聲
	}
	/** ANZU 墜機的水花、引擎轟鳴、貼海滑行（網頁 splashBuffer()、crashEngineBuffer()、crashSkimBuffer()） */
	void SynthCrash()
	{
		constexpr double Pi2 = 6.283185307179586; const int sr = int(SR); uint32_t h = 44981228; const auto U = [&h] { h = h * 1664525u + 1013904223u; return (h >> 8) / 16777215.0; }; const auto W = [&U] { return U() * 2 - 1; };
		const auto Put = [sr](Clip& c, const std::vector<double>& L, const std::vector<double>& R, bool bEach) { double a = 1e-6, b = 1e-6; for (size_t i = 0; i < L.size(); i++) { a = std::max(a, std::fabs(L[i])); b = std::max(b, std::fabs(R[i])); } if (!bEach) a = b = std::max(a, b); c.rate = sr; c.ch = 2; c.d.resize(L.size() * 2); for (size_t i = 0; i < L.size(); i++) { c.d[2 * i] = int16_t(L[i] / a * 32767); c.d[2 * i + 1] = int16_t(R[i] / b * 32767); } };
		{
			const int n = int(sr * 4.5 + .5); std::vector<double> o[2];
			for (auto& d : o)
			{
				d.resize(n); double lp = 0, lp2 = 0, hp = 0, ph = 0;
				for (int i = 0; i < n; i++)
				{
					const double x = double(i) / sr, w = W(); lp += .05 * (w - lp); lp2 += .05 * (lp - lp2); hp += .5 * (w - hp); ph += Pi2 * (45 + 50 * std::exp(-x / .08)) / sr;
					d[i] = (std::sin(ph) * .9 + lp2 * 8) * std::exp(-x / .25) * std::min(1.0, x / .004) + w * std::exp(-x / .35) * std::min(1.0, x / .01) * .8 + (w - hp) * .9 * std::min(1.0, x / .3) * std::exp(-std::max(0.0, x - .4) / 1.4) * (.7 + .3 * U());
				}
			}
			Put(bank.c[CrSplash], o[0], o[1], true);
		}
		const auto Ring = [&](Clip& c, double sec, auto Gen)      // loopBuf()：頭尾交叉淡化
		{
			const int n = int(sr * sec + .5), fade = int(sr * .08 + .5); std::vector<double> a(n + fade), b(n + fade), L(n), R(n); double st[5] = {};
			for (int i = 0; i < n + fade; i++) Gen(double(i) / sr, W(), W(), st, a[i], b[i]);
			for (int i = 0; i < n; i++) { const double k = i < fade ? double(i) / fade : 1; L[i] = a[i] * k + (i < fade ? a[n + i] * (1 - k) : 0); R[i] = b[i] * k + (i < fade ? b[n + i] * (1 - k) : 0); }
			Put(c, L, R, false);
		};
		Ring(bank.c[CrEngine], 4, [Pi2](double x, double w, double w2, double* st, double& l, double& r)
		{
			st[0] += .02 * (w - st[0]); st[1] += .02 * (st[0] - st[1]); st[2] += .02 * (w2 - st[2]); st[3] += .02 * (st[2] - st[3]); st[4] += .15 * (w - st[4]); const double surge = .65 + .35 * std::sin(Pi2 * x * 3 / 4) * std::sin(Pi2 * x * 7 / 4 + 1.3);
			const double hum = std::sin(Pi2 * 41 * x) * .5 + std::sin(Pi2 * 62 * x + .7) * .3 + std::sin(Pi2 * 83 * x + 1.9) * .18 + std::sin(Pi2 * 124 * x) * .08, m = (hum * .55 + st[4] * (.5 + .5 * std::sin(Pi2 * x * 11 / 4)) * .35) * surge; l = m + st[1] * 7; r = m + st[3] * 7;
		});
		Ring(bank.c[CrSkim], 3, [Pi2](double x, double w, double w2, double* st, double& l, double& r)
		{
			st[0] += .35 * (w - st[0]); st[1] += .25 * (w - st[0] - st[1]); st[2] += .35 * (w2 - st[2]); st[3] += .25 * (w2 - st[2] - st[3]); st[4] += .03 * (w - st[4]);
			const double slosh = .6 + .4 * std::sin(Pi2 * x * 5 / 3) * std::sin(Pi2 * x * 2 / 3 + .4); l = (st[1] + st[4] * 2.5) * slosh; r = (st[3] + st[4] * 2.5) * (1.2 - slosh * .4);
		});
	}
	/** 網頁 crashAudio()：兩條循環的音量、快慢、悶的程度 */
	void Crashing(const State& s)
	{
		const double dg = 1 / (1 + s.crDist / 700), lp = Cl(12000 / (1 + s.crDist / 500), 250, 12000), on = s.active ? 1 : 0;
		const auto Set = [&](int i, double g, double r, double hz) { fallL[i].tGain = g; fallL[i].tRate = r; crHz[i] += (hz - crHz[i]) * (1 - std::exp(-chunk / (SR * .1))); Low(crHz[i], crB[i][0], crB[i][1], crB[i][2]); };
		Set(0, 1.1 * s.crEngine * dg * on, s.crDop, lp); Set(1, .9 * s.crSkim * dg * on, s.crDop * (.9 + .2 * s.crSkim), lp * 1.3); crPanT = Cl(s.crPan, -1, 1) * .8;
	}
	/** 戰鬥的循環：機砲、鎖定、警報、別架飛機、雷射（網頁 update()） */
	void Fight(const State& s, double dt)
	{
		const bool on = s.active; const auto Set = [this](int i, double g, double tg, double r = 1, double tr = .1) { Loop& l = more[i]; l.tGain = g; l.cGain = tg; l.tRate = r; l.cRate = tr; };
		if (!on) { for (Loop& l : more) { l.tGain = 0; l.cGain = .1; } tlsGo = -1; gunWas = tlsWas = false; return; }
		const int stage = !s.missile ? 0 : s.missileDist < 1300 ? 3 : s.missileDist < 3000 ? 2 : 1;      // COMMON.alarmNear、alarmMid
		Set(0, s.gun ? .5 * s.sfx * s.gunVol : 0, .012); Set(1, s.locking && !s.locked ? .22 : 0, .02); Set(2, s.locked ? .2 : 0, .02); for (int i = 0; i < 3; i++) Set(3 + i, stage == i + 1 ? .42 : 0, .03);
		Set(6, 1.1 * s.flight * Far(s.jetDist, 170), .08, Cl(1 + s.jetClosing / 340 * .45, .72, 1.4), .1); panT = Cl(s.jetPan, -1, 1);
		if (!s.gun && gunWas) Sample(GunTail, .45 * std::min(2.0, s.gunVol) * s.sfx, 1, 0, 0, 180); gunWas = s.gun;
		if (s.laser && !tlsWas) { tlsPos = 0; tlsNow = 0; tlsGo = .015; } else if (!s.laser && tlsWas) tlsGo = -.5; tlsWas = s.laser; tlsTo = .75 * s.sfx;      // tlsVolume 用 default-tuning.json 的 .75
	}
	void Update(const State& s, double dt)
	{
		Fight(s, dt); Crashing(s);
		t += dt; auto Set = [this](int i, double g, double tg, double r, double tr) { loop[i].tGain = g; loop[i].cGain = tg; loop[i].tRate = r; loop[i].cRate = tr; };
		if (s.booms != booms) { booms = s.booms; if (t - boomT > 3) { boomT = t; Shot(Boom, .5 * s.flight); } }
		if (s.crashes != crashes) { crashes = s.crashes; Shot(HitMissile, .9 * s.sfx); Shot(Crash, s.sfx); }      // 墜毀那一下也有「被飛彈打中」：網頁 Sim.ts hurtPlayer 先送 damage
		if (s.bumps != bumps) { bumps = s.bumps; seed = seed * 1664525u + 1013904223u; Shot(HitMissile, .9 * s.sfx); Shot(Explosion, .9 * s.sfx, .92 + .14 * (seed >> 16) / 65535.0); }      // 網頁 main.ts:1964、1968，Audio.ts:870、882
		if (s.cuts != cuts) { cuts = s.cuts; v.clear(); }      // 進入演出：正在響的武器音效切掉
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
	/** 瀏覽器的 StereoPannerNode：單聲道等功率，雙聲道把一邊搬到另一邊 */
	static void Pan(double& a, double& b, double p, int ch) { constexpr double H = 1.5707963267948966; if (ch == 1) { const double w = (p + 1) / 2 * H; b = a * std::sin(w); a *= std::cos(w); } else if (p <= 0) { const double w = (p + 1) * H; a += b * std::cos(w); b *= std::sin(w); } else { const double w = p * H; b += a * std::sin(w); a *= std::cos(w); } }
	static double At(const Clip& c, double pos, int ch, bool wrap) { const int n = c.Frames(), i = int(pos), j = i + 1 < n ? i + 1 : wrap ? 0 : i; if (i >= n) return 0; const int k = std::min(ch, c.ch - 1); const double a = c.d[size_t(i) * c.ch + k], b = c.d[size_t(j) * c.ch + k]; return (a + (b - a) * (pos - i)) / 32768; }
	/** 音效變悶（Audio.ts setDampen）：低通 20,000 → 350 Hz、音量降到 15%，.08 秒跟上 */
	void Dampen(double want)
	{
		dampF += (20000 * std::pow(350 / 20000., want) - dampF) * (1 - std::exp(-32 / (SR * .08))); dampG += (1 - .85 * want - dampG) * (1 - std::exp(-32 / (SR * .08))); muffled = want > 0 || dampG < .999; if (!muffled) return;
		const double w = 2 * 3.141592653589793 * std::min(dampF, SR * .49) / SR, cs = std::cos(w), al = std::sin(w) / (2 * std::pow(10, .5 / 20)), a0 = 1 + al; dampB[0] = (1 - cs) / 2 / a0; dampB[1] = -2 * cs / a0; dampB[2] = (1 - al) / a0;
	}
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
			for (int i = 0; i < 7; i++)
			{
				Loop& l = more[i]; const Clip& c = bank.c[GunLoop + i]; if (!c.Frames() || (l.tGain == 0 && l.gain < 1e-5)) continue; l.gain += (l.tGain - l.gain) * (1 - std::exp(-1 / (SR * l.cGain))); l.rate += (l.tRate - l.rate) * (1 - std::exp(-1 / (SR * l.cRate)));
				double a = At(c, l.pos, 0, true) * l.gain, b = At(c, l.pos, 1, true) * l.gain; if (i == 6) { panNow += (panT - panNow) * (1 - std::exp(-1 / (SR * .08))); Pan(a, b, panNow, c.ch); } x[0] += a; x[1] += b; l.pos += l.rate * c.rate / SR; while (l.pos >= c.Frames()) l.pos -= c.Frames();
			}
			if (const Clip& c = bank.c[TlsLoop]; c.Frames() && (tlsWas || tlsNow > 0))      // 雷射：從頭播，前 1.2 秒是啟動，之後只繞最後 473607 個取樣；放開 .5 秒淡掉
			{
				if (tlsGo > 0) { tlsNow += tlsTo / (tlsGo * SR); if (tlsNow >= tlsTo) { tlsNow = tlsTo; tlsGo = 0; } } else if (tlsGo < 0) tlsNow = std::max(0.0, tlsNow - tlsTo / (-tlsGo * SR)); else tlsNow += (tlsTo - tlsNow) * (1 - std::exp(-1 / (SR * .05)));
				x[0] += At(c, tlsPos, 0, false) * tlsNow; x[1] += At(c, tlsPos, 1, false) * tlsNow; tlsPos += double(c.rate) / SR; if (tlsPos >= c.Frames()) tlsPos -= c.Frames() > 473607 ? 473607 : c.Frames();
			}
			if (fallL[0].tGain > 0 || fallL[1].tGain > 0 || fallL[0].gain > 1e-5 || fallL[1].gain > 1e-5)
			{
				if (f == 0) { crKg = 1 - std::exp(-1 / (SR * .08)); crKr = 1 - std::exp(-1 / (SR * .1)); } crPanNow += (crPanT - crPanNow) * crKr;
				for (int i = 0; i < 2; i++)
				{
					Loop& l = fallL[i]; const Clip& c = bank.c[CrEngine + i]; l.gain += (l.tGain - l.gain) * crKg; l.rate += (l.tRate - l.rate) * crKr; double y[2];
					for (int k = 0; k < 2; k++) { const double in = At(c, l.pos, k, true); double* m = crZ[i][k]; y[k] = crB[i][0] * in + m[0]; m[0] = 2 * crB[i][0] * in - crB[i][1] * y[k] + m[1]; m[1] = crB[i][0] * in - crB[i][2] * y[k]; y[k] *= l.gain; }
					Pan(y[0], y[1], crPanNow, 2); x[0] += y[0]; x[1] += y[1]; l.pos += l.rate * c.rate / SR; while (l.pos >= c.Frames()) l.pos -= c.Frames();
				}
			}
			for (Voice& q : v)
			{
				const Clip& c = bank.c[q.slot]; if (q.pos < 0) { q.pos += q.rate * c.rate / SR; continue; }
				double a = At(c, q.pos, 0, false), b = At(c, q.pos, 1, false); q.pos += q.rate * c.rate / SR;
				if (q.low) for (int k = 0; k < 2; k++) { double& y = k ? b : a; const double in = y, o = q.b0 * in + q.z[k][0]; q.z[k][0] = 2 * q.b0 * in - q.a1 * o + q.z[k][1]; q.z[k][1] = q.b0 * in - q.a2 * o; y = o; }
				if (q.swell) { const double u = q.pos / c.Frames(), g = std::min(1.0, u / .06) * std::min(1.0, (1 - u) / .5); a *= g; b *= g; }
				if (q.len > 0) { const double u = q.pos / q.len, g = u >= 1 ? 0 : q.fade ? std::pow(1 - u, 1.6) : 1; if (u >= 1) q.pos = c.Frames(); a *= g; b *= g; }
				a *= q.gain; b *= q.gain; if (q.panned) Pan(a, b, q.pan, c.ch); x[0] += a; x[1] += b;
			}
			if (f % 32 == 0) Dampen(s.damp);
			if (muffled) for (int ch = 0; ch < 2; ch++) { const double in = x[ch], y = dampB[0] * in + dampZ[ch][0]; dampZ[ch][0] = 2 * dampB[0] * in - dampB[1] * y + dampZ[ch][1]; dampZ[ch][1] = dampB[0] * in - dampB[2] * y; x[ch] = y * dampG; }      // 無線電不受影響
			double say = 0, hiss = 0; radio.Next(say, hiss);
			for (int ch = 0; ch < 2; ch++) { const double in = x[ch] * s.volume + hiss * s.intro, y = B[0] * in + z[ch][0]; z[ch][0] = B[1] * in - B[3] * y + z[ch][1]; z[ch][1] = B[2] * in - B[4] * y; x[ch] = y + say * s.intro; }
			Comp.Run(x[0], x[1]); deafNow += (s.deaf - deafNow) * (1 - std::exp(-1 / (SR * .012))); out[2 * f] = float(x[0] * deafNow); out[2 * f + 1] = float(x[1] * deafNow);      // 不在這裡切平：最後一起在 AzrFlightSound 圓圓地壓住
		}
		v.erase(std::remove_if(v.begin(), v.end(), [this](const Voice& q) { return q.pos >= bank.c[q.slot].Frames(); }), v.end());
	}
	Loop fallL[2]; double crHz[2] = {8000, 8000}, crB[2][3] = {}, crZ[2][2][2] = {}, crPanT = 0, crPanNow = 0, crKg = 0, crKr = 0;      // 墜機演出
	Compressor Comp; std::vector<Voice> v; double SR = 48000, B[5] = {1, 0, 0, 0, 0}, z[2][2] = {}, kg[3] = {}, kr[3] = {}, t = 100, boomT = 0, abOff = 0, abKick = 0, voiceT = 0, stallT = 0; uint32_t booms = 0, crashes = 0, bumps = 0, clicks = 0, cuts = 0, seed = 1; bool abPrev = false;
	Loop more[7]; double panT = 0, panNow = 0, tlsPos = 0, tlsNow = 0, tlsGo = 0, tlsTo = 0, burstT = 0; bool gunWas = false, tlsWas = false;
	double deafNow = 1, dampF = 20000, dampG = 1, dampB[3] = {1, 0, 0}, dampZ[2][2] = {}; bool muffled = false;
};

/** 最後一道：太大聲（核爆）時先看到 2 毫秒後的峰值，把音量整個平順地拉低再送出去，波形不變、不會破。以前是把超過的部分壓扁，核爆疊到 1.4 倍時整段都是壓扁的波（ROG 12-29 錄到一萬多個頂到上限的取樣）。上限 .89【提案】 */
struct Limiter
{
	static constexpr int N = 96; float d[N][2] = {}; int at = 0; double env = 0, gain = 1;
	void Run(float& a, float& b)
	{
		constexpr double Top = .89; const double p = std::max(std::fabs(a), std::fabs(b)); env = p > env ? p : env + (p - env) * (1 - std::exp(-1.0 / (48000 * .30))); const double want = env > Top ? Top / env : 1;
		gain += (want - gain) * (want < gain ? 1 - std::exp(-1.0 / 20) : 1 - std::exp(-1.0 / 2400)); std::swap(a, d[at][0]); std::swap(b, d[at][1]); at = (at + 1) % N; a = std::clamp(float(a * gain), -.98f, .98f); b = std::clamp(float(b * gain), -.98f, .98f);
	}
};

/** 突破音速的那一刻（Sim.ts updateBooms）：到 340 m/s 觸發一次，降到 .95 倍以下、隔 20 秒才能再來 */
struct BoomWatch { bool armed = false; double since = 99; bool Step(double speed, double dt) { since += dt; const double m = speed / 340; if (m < .95 && since > 20) armed = true; else if (armed && m >= 1) { armed = false; since = 0; return true; } return false; } };
}  // namespace azrsnd
