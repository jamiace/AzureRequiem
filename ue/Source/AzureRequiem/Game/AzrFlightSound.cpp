// UAzrFlightSound 實作
#include "Game/AzrFlightSound.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"

UAzrFlightSound* UAzrFlightSound::Attach(AActor* Owner)
{
	TArray<uint8> Raw; const FString File = FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Sound/f14_snd.bin"));
	if (!Owner || !FFileHelper::LoadFileToArray(Raw, *File, FILEREAD_Silent)) { UE_LOG(LogTemp, Warning, TEXT("飛行聲音：找不到 %s，這次沒有聲音"), *File); return nullptr; }
	UAzrFlightSound* S = NewObject<UAzrFlightSound>(Owner);
	if (!S->Mix.bank.Read(Raw.GetData(), Raw.Num())) { UE_LOG(LogTemp, Error, TEXT("飛行聲音：%s 壞了"), *File); return nullptr; }
	S->NumChannels = 2; S->bAllowSpatialization = false; S->bAutoActivate = false; S->bIsUISound = true;      // 暫停時由混音自己淡出，不靠引擎停
	S->RegisterComponent(); if (USceneComponent* Root = Owner->GetRootComponent()) S->AttachToComponent(Root, FAttachmentTransformRules::KeepRelativeTransform);
	S->Start(); UE_LOG(LogTemp, Display, TEXT("飛行聲音：開始播")); return S;
}

bool UAzrFlightSound::Init(int32& SampleRate) { NumChannels = 2; Mix.Init(SampleRate); return true; }

int32 UAzrFlightSound::OnGenerateAudio(float* OutAudio, int32 NumSamples) { Mix.Render(Heard, OutAudio, NumSamples / 2); return NumSamples; }

void UAzrFlightSound::Fly(const azr::AircraftState& Air, const azr::AircraftDef& Def, bool bFlying, bool bPullUp, double Dt)
{
	Now.active = bFlying; Now.ab = Air.afterburner; Now.highG = Air.highG; Now.stall = Air.stalled || Air.stallWarn; Now.pullUp = bPullUp && bFlying; Now.throttle = Air.throttle; Now.abLevel = Air.abVis;
	Now.speed = Air.speed / FMath::Max(1.0, azr::VmaxAt(Def, Air.pos.y)); Now.g = Air.g; Now.volume = Volume; Now.flight = FlightVolume;
	if (bFlying && Boom.Step(Air.speed, Dt)) Now.booms++;
	SynthCommand([this, S = Now]() { Heard = S; });
}
