// UAzrFlightSound：自己開飛機時的聲音。混音全在 AzrFlightAudioCore.h（照搬網頁版），這裡只把飛行狀態交給聲音執行緒、把算好的聲音交給引擎
//   聲音檔 Content/AzrWeather/Sound/f14_snd.bin 由 tools/ue/f14/make_sound.py 產生，不進 repo；沒有這個檔就沒有聲音，遊戲照跑
#pragma once
#include "CoreMinimal.h"
#include "Components/SynthComponent.h"
#include "Flight/AzrFlightCore.h"
#include "Game/AzrFlightAudioCore.h"
#include "AzrFlightSound.generated.h"

UCLASS()
class AZUREREQUIEM_API UAzrFlightSound : public USynthComponent
{
	GENERATED_BODY()

public:
	/** 掛到飛機上開始播；沒有聲音檔傳回 nullptr */
	static UAzrFlightSound* Attach(AActor* Owner);
	/** 每格叫一次。bFlying＝沒有暫停、不在等畫面準備；bPullUp＝快撞地 */
	void Fly(const azr::AircraftState& Air, const azr::AircraftDef& Def, bool bFlying, bool bPullUp);
	/** 墜毀、撞地彈回、自己突破音速：各播一次（網頁版 src/main.ts:1959～1971） */
	void Crash() { Now.crashes++; }
	void Bump() { Now.bumps++; }
	void SonicBoom() { Now.booms++; }
	/** 總音量、飛行音量 0～1（網頁版設定的預設值 1、.2） */
	double Volume = 1, FlightVolume = .2;

protected:
	virtual bool Init(int32& SampleRate) override;
	virtual int32 OnGenerateAudio(float* OutAudio, int32 NumSamples) override;

private:
	azrsnd::State Now;      // 遊戲執行緒寫
	azrsnd::State Heard;      // 聲音執行緒讀
	azrsnd::Mixer Mix;
};
