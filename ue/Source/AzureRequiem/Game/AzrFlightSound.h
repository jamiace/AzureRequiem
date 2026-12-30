// UAzrFlightSound：遊戲裡全部的聲音都在這一個元件：飛行、撞擊、選單的介面音，和配樂（AzrMusicCore.h）。
//   配樂在 Content/AzrWeather/Music/01.ogg～13.ogg，由 tools/ue/ui/make_ui.py 從網頁版的 mp3 轉，不進 repo；和網頁版一樣不經過飛行聲音的壓縮器。
//   混音全在 AzrFlightAudioCore.h（照搬網頁版），這裡只把飛行狀態交給聲音執行緒、把算好的聲音交給引擎
//   聲音檔 Content/AzrWeather/Sound/f14_snd.bin 由 tools/ue/f14/make_sound.py 產生，不進 repo；沒有這個檔就沒有聲音，遊戲照跑
#pragma once
#include "CoreMinimal.h"
#include <atomic>
#include "Components/SynthComponent.h"
#include "Flight/AzrFlightCore.h"
#include "Game/AzrFlightAudioCore.h"
#include "Game/AzrMusicCore.h"
#include "AzrFlightSound.generated.h"

UCLASS()
class AZUREREQUIEM_API UAzrFlightSound : public USynthComponent
{
	GENERATED_BODY()

public:
	/** 掛到飛機上開始播；沒有聲音檔也傳回元件，缺的那幾種安靜 */
	static UAzrFlightSound* Attach(AActor* Owner);
	/** 每格叫一次。bFlying＝沒有暫停、不在等畫面準備；bPullUp＝快撞地 */
	void Fly(const azr::AircraftState& Air, const azr::AircraftDef& Def, bool bFlying, bool bPullUp);
	/** 墜毀、撞地彈回、自己突破音速：各播一次（網頁版 src/main.ts:1959～1971）；選單的介面音 */
	void Crash() { Now.crashes++; }
	void Bump() { Now.bumps++; }
	void SonicBoom() { Now.booms++; }
	void Click() { Now.clicks++; }
	void Cut() { Now.cuts++; }
	/** 戰鬥音效：發生的那一刻叫（FAzrCombat），距離、左右照鏡頭；Loops 每格把機砲、鎖定、警報、別架飛機的狀態放進來 */
	void Play(azrsnd::Play What, double DistM = 0, double Pan = 0, double K = 1, double Sec = 3.5, bool bFade = false) { Cues.push_back({What, DistM, Pan, K, Sec, bFade}); }
	azrsnd::State& Loops() { return Now; }
	/** 換到第幾號配樂（0＝停），編號同網頁版 Music.ts；Fade 0＝照規則的淡換秒數；Level＝這一首的音量倍率 */
	void Music(int Cue, double Fade = 0, double Level = 1);
	/** 無線電說話時配樂小聲一半（網頁版 Music.setDuck） */
	void Duck(bool b) { Song.duck = b; }
	/** 墜機演出：配樂開到最大；HoldMusic：這首播完就停，不再循環（網頁版 fullTarget、holdLoop） */
	void FullMusic(bool b) { Song.full = b; }
	void HoldMusic() { Song.hold++; }
	/** 第三關 Hastur 的聲音干擾：Level＝全部（含配樂、無線電）的音量 0～1；Muffle＝音效變悶幾成。只在飛行中有效，暫停時正常 */
	void Deafen(double Level, double Muffle) { DeafLevel = Level; DampLevel = Muffle; }
	/** 無線電的人聲（FAzrRadioVoice） */
	void Say(const azrsnd::VoiceWant& W) { Talk = W; }
	void PauseMusic(bool b) { Song.paused = b; }
	/** 總音量、飛行、戰鬥音效、配樂（網頁版設定的預設值）；Intro＝起飛時漸大，乘在全部上面 */
	double Volume = 1, FlightVolume = .2, SfxVolume = 1, GunVolume = 1.6, MusicVolume = .6, Intro = 1;

protected:
	virtual bool Init(int32& SampleRate) override;
	virtual int32 OnGenerateAudio(float* OutAudio, int32 NumSamples) override;

private:
	std::vector<azrsnd::Cue> Cues;
	azrsnd::State Now;      // 遊戲執行緒寫
	azrsnd::State Heard;      // 聲音執行緒讀
	azrsnd::VoiceWant Talk;
	azrsnd::Mixer Mix; azrsnd::Limiter Limit;
	double DeafLevel = 1, DampLevel = 0; azrmus::Want Song, SongHeard; azrmus::Player Songs; int32 Rate = 48000;
	std::atomic<float> PeakFly{0}, PeakSong{0}; double NextLog = 0;      // -AzrSoundLog 用：這段時間真正送到音效卡的最大音量
};
