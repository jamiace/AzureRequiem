// 配樂：曲目表、交叉淡換、壓低音量，照搬網頁版 src/audio/Music.ts（比對見 tools/ue/ui/music_parity.mjs）。純 C++，不依賴 UE
//   在聲音執行緒裡跑：遊戲只交代「現在要第幾號、音量多少、有沒有暫停」。和網頁版一樣不經過飛行聲音的壓縮器
//   曲子由外面開檔（Open），還沒載好就先安靜地等，淡入照走（同網頁版）
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <memory>
#include <vector>

namespace azrmus
{
enum { MaxCue = 12 };
struct Cue { std::vector<int> list; bool once; };
/** 編號 → 依序播的曲目（檔名開頭兩位數）。一首＝單曲循環；兩首＝輪流循環；once＝只播一次 */
inline const Cue& GetCue(int n)
{
	static const Cue C[MaxCue + 1] = {{{}, false}, {{4}, false}, {{5}, false}, {{6}, false}, {{7}, false}, {{8, 7}, false}, {{2}, false}, {{1}, false}, {{3}, false}, {{9}, true}, {{10}, false}, {{11, 12}, false}, {{13}, true}};
	return C[n < 0 || n > MaxCue ? 0 : n];
}
constexpr double Fade = 3, FadeFrom04 = 1, XFade = 4;      // 換曲秒數、離開 1 號時、同一號裡接下一首

/** 開好的一首曲子，從頭開始讀 */
struct Source { virtual ~Source() {} virtual double Length() const = 0; virtual int Rate() const = 0; /** 交錯雙聲道，到底時循環或補零 */ virtual void Read(float* Out, int Frames, bool bLoop) = 0; };
struct Loading { enum EState { Wait, Ready, Missing }; virtual ~Loading() {} virtual EState State() const = 0; virtual Source* Get() = 0; };

/** 遊戲交代的事 */
struct Want
{
	int cue = 0; double fade = 0;      // 要第幾號（0＝停）；fade＝指定淡換秒數，0＝照規則
	int after = 0; double afterFade = XFade;      // 只播一次的曲子快播完時接第幾號，0＝不接
	bool paused = false, duck = false; double volume = .6, master = 1, level = 1;      // 網頁版設定的預設值；level＝這一首的音量倍率（打輸時結尾那首 .6）
	bool full = false; uint32_t hold = 0;      // full：墜機演出，音量開到 1、台詞不壓低；hold 變了＝正在放的這首播完就好，不再循環（網頁版 fullTarget、holdLoop）
	uint32_t serial = 0;      // 變了才算一次新的指令
};

class Player
{
public:
	std::function<std::shared_ptr<Loading>(int Key)> Open;
	struct Track { std::shared_ptr<Loading> src; double gain, target; int cue, key, idx; bool handed, loop; double fade, pos, vol; double at; float a[2], b[2]; };
	std::vector<Track> tracks; int cue = 0;

	/** 疊加到 Out（交錯雙聲道） */
	void Render(const Want& W, float* Out, int Frames, double SR)
	{
		if (W.serial != Serial) { Serial = W.serial; Level = W.level; Play(W.cue, W.fade); }
		if (W.hold != Held) { Held = W.hold; for (Track& t : tracks) if (t.cue == cue) { t.handed = true; t.loop = false; } }
		Update(W, Frames / SR);
		if (W.paused) return;
		for (Track& t : tracks)
		{
			if (t.src->State() != Loading::Ready) continue;
			Source* S = t.src->Get(); const double Rate = S->Rate() / SR, From = Last(t), To = Volume(W, t); t.vol = To; const double Len = S->Length();
			if (Rate == 1) { Buf.resize(size_t(Frames) * 2); S->Read(Buf.data(), Frames, t.loop); for (int f = 0; f < Frames; f++) { const float g = float(From + (To - From) * (f + 1) / Frames); Out[2 * f] += Buf[2 * f] * g; Out[2 * f + 1] += Buf[2 * f + 1] * g; } }
			else for (int f = 0; f < Frames; f++)      // 裝置不是 48 kHz：兩點之間取直線
			{
				while (t.at >= 1) { t.at -= 1; t.a[0] = t.b[0]; t.a[1] = t.b[1]; S->Read(t.b, 1, t.loop); }
				const float g = float(From + (To - From) * (f + 1) / Frames), k = float(t.at); Out[2 * f] += (t.a[0] + (t.b[0] - t.a[0]) * k) * g; Out[2 * f + 1] += (t.a[1] + (t.b[1] - t.a[1]) * k) * g; t.at += Rate;
			}
			t.pos += Frames / SR; if (t.loop && Len > 0) t.pos = std::fmod(t.pos, Len);
		}
	}
	double Volume(const Want& W, const Track& t) const { return std::max(0.0, std::min(1.0, (W.volume + (1 - W.volume) * Full) * W.master * t.gain * (t.target > 0 ? (Duck + (1 - Duck) * Full) * Level : 1))); }
	/** 只走時間、不出聲（比對用） */
	void Update(const Want& W, double dt)
	{
		Full = W.full ? std::min(1.0, Full + dt / 2) : std::max(0.0, Full - dt / 4);      // 進 2 秒、退 4 秒
		const double To = W.duck ? .5 : 1; Duck += (To - Duck) * std::min(1.0, dt * (To < Duck ? 6 : 2));
		for (size_t i = 0; i < tracks.size(); i++)
		{
			Track& t = tracks[i]; if (t.handed || t.target <= 0 || t.cue != cue) continue; const double L = Len(t); if (L <= 0) continue; const double Left = L - t.pos;
			if (GetCue(cue).once)
			{
				if (L < 20 || Left > 12 || Left > W.afterFade) continue; t.handed = true; if (W.after && W.after != cue) { Level = 1; Play(W.after, std::max(.5, Left)); break; }
			}
			else if (!t.loop && L > XFade * 2 && Left <= XFade) { t.handed = true; t.target = 0; t.fade = XFade; Start(cue, Next(t), 0, XFade); break; }      // Start 會動到 tracks，下一段再看其他首
		}
		for (size_t i = tracks.size(); i-- > 0;)
		{
			Track& t = tracks[i]; const double Step = dt / t.fade; t.gain = t.target > t.gain ? std::min(t.target, t.gain + Step) : std::max(t.target, t.gain - Step);
			const bool bEnd = !t.loop && Len(t) > 0 && t.pos >= Len(t), bMissing = t.src->State() == Loading::Missing; if (!(t.target == 0 && t.gain <= 0) && !bEnd && !bMissing) continue;
			const Track Was = t; tracks.erase(tracks.begin() + i);
			if ((bEnd || bMissing) && !Was.handed && Was.target > 0 && Was.cue == cue && !GetCue(cue).once && !(bMissing && GetCue(cue).list.size() < 2)) Start(cue, Next(Was), Was.gain, Fade);      // 來不及交叉淡換，或檔案不在：直接接下一首
		}
	}
	void Play(int n, double fade)
	{
		if (n == cue) { for (Track& t : tracks) if (t.cue == n && !t.handed) t.target = 1; return; }
		const double F = fade > 0 ? fade : cue == 1 ? FadeFrom04 : Fade; cue = n; for (Track& t : tracks) { t.target = 0; t.fade = F; }
		if (!GetCue(n).list.empty()) Start(n, 0, 0, F);
	}
private:
	static double Len(const Track& t) { return t.src->State() == Loading::Ready ? t.src->Get()->Length() : 0; }
	static double Last(const Track& t) { return t.vol; }
	static int Next(const Track& t) { return (t.idx + 1) % int(GetCue(t.cue).list.size()); }
	void Start(int n, int idx, double gain, double fade)
	{
		const std::vector<int>& L = GetCue(n).list; Track t{Open(L[size_t(idx)]), gain, 1, n, L[size_t(idx)], idx, false, L.size() < 2 && !GetCue(n).once, fade, 0, 0, 2, {0, 0}, {0, 0}}; if (t.src) tracks.push_back(t);
	}
	double Duck = 1, Level = 1, Full = 0; uint32_t Serial = 0, Held = 0; std::vector<float> Buf;
};
}  // namespace azrmus
