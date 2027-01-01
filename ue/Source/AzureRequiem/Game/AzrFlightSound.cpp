// UAzrFlightSound 實作
#include "Game/AzrFlightSound.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/CommandLine.h"
#include "HAL/PlatformTime.h"
#include "Async/Async.h"
#include "Decoders/VorbisAudioInfo.h"
#include "Interfaces/IAudioFormat.h"
#include <atomic>

namespace
{
/** 引擎內建的 ogg 解碼：整個檔案放記憶體，播到哪解到哪 */
struct FOgg : azrmus::Source
{
	TArray<uint8> File; FVorbisAudioInfo Ogg; FSoundQualityInfo Info = {}; TArray<int16> Pcm; bool bEnd = false;
	bool Load(const FString& Path) { return FFileHelper::LoadFileToArray(File, *Path, FILEREAD_Silent) && Ogg.ReadCompressedInfo(File.GetData(), File.Num(), &Info) && Info.NumChannels == 2 && Info.SampleRate > 0; }
	virtual double Length() const override { return Info.Duration; }
	virtual int Rate() const override { return Info.SampleRate; }
	virtual void Read(float* Out, int Frames, bool bLoop) override
	{
		if (bEnd) { FMemory::Memzero(Out, Frames * 2 * sizeof(float)); return; }
		Pcm.SetNumUninitialized(Frames * 2, EAllowShrinking::No); bEnd = Ogg.ReadCompressedData(reinterpret_cast<uint8*>(Pcm.GetData()), bLoop, Frames * 4) && !bLoop; for (int32 I = 0; I < Frames * 2; I++) Out[I] = Pcm[I] / 32768.f;
	}
};
struct FSong : azrmus::Loading { FOgg Song; std::atomic<int> Now{Wait}; virtual EState State() const override { return EState(Now.load(std::memory_order_acquire)); } virtual azrmus::Source* Get() override { return &Song; } };
/** 在背景讀檔，不擋聲音 */
std::shared_ptr<azrmus::Loading> OpenSong(int Key)
{
	std::shared_ptr<FSong> S = std::make_shared<FSong>(); const FString Path = FPaths::Combine(FPaths::ProjectContentDir(), FString::Printf(TEXT("AzrWeather/Music/%02d.ogg"), Key));
	Async(EAsyncExecution::ThreadPool, [S, Path]() { const bool bOk = S->Song.Load(Path); if (!bOk) UE_LOG(LogTemp, Warning, TEXT("配樂：找不到或讀不了 %s"), *Path); S->Now.store(bOk ? azrmus::Loading::Ready : azrmus::Loading::Missing, std::memory_order_release); });
	return S;
}
}

UAzrFlightSound* UAzrFlightSound::Attach(AActor* Owner)
{
	TArray<uint8> Raw; const FString File = FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Sound/f14_snd.bin"));
	if (!Owner) return nullptr;
	UAzrFlightSound* S = NewObject<UAzrFlightSound>(Owner); LoadVorbisLibraries(); S->Songs.Open = OpenSong;
	if (!FFileHelper::LoadFileToArray(Raw, *File, FILEREAD_Silent)) { UE_LOG(LogTemp, Warning, TEXT("飛行聲音：找不到 %s，這次沒有飛行聲音"), *File); }
	else if (!S->Mix.bank.Read(Raw.GetData(), Raw.Num())) { UE_LOG(LogTemp, Error, TEXT("飛行聲音：%s 壞了"), *File); S->Mix.bank = azrsnd::Bank(); }
	S->NumChannels = 2; S->bAllowSpatialization = false; S->bAutoActivate = false; S->bIsUISound = true;      // 暫停時由混音自己淡出，不靠引擎停
	S->RegisterComponent(); if (USceneComponent* Root = Owner->GetRootComponent()) S->AttachToComponent(Root, FAttachmentTransformRules::KeepRelativeTransform);
	S->Start(); UE_LOG(LogTemp, Display, TEXT("飛行聲音：開始播")); return S;
}

bool UAzrFlightSound::Init(int32& SampleRate) { NumChannels = 2; Rate = SampleRate; Mix.Init(SampleRate); return true; }

int32 UAzrFlightSound::OnGenerateAudio(float* OutAudio, int32 NumSamples) 
{
	static const bool bLog = FParse::Param(FCommandLine::Get(), TEXT("AzrSoundLog")); const auto Peak = [OutAudio, NumSamples]() { float M = 0; for (int32 I = 0; I < NumSamples; I++) M = FMath::Max(M, FMath::Abs(OutAudio[I])); return M; };
	Mix.Render(Heard, OutAudio, NumSamples / 2); if (bLog) PeakFly = FMath::Max(PeakFly.load(), Peak()); Songs.Render(SongHeard, OutAudio, NumSamples / 2, Rate);
	if (bLog) PeakSong = FMath::Max(PeakSong.load(), Peak());
	for (int32 I = 0; I + 1 < NumSamples; I += 2) Limit.Run(OutAudio[I], OutAudio[I + 1]);
	return NumSamples;
}

void UAzrFlightSound::Music(int Cue, double Fade, double Level) { Song.cue = Cue; Song.fade = Fade; Song.level = Level; Song.serial++; }

void UAzrFlightSound::Fly(const azr::AircraftState& Air, const azr::AircraftDef& Def, bool bFlying, bool bPullUp)
{
	Now.active = bFlying; Now.ab = Air.afterburner; Now.highG = Air.highG; Now.stall = Air.stalled || Air.stallWarn; Now.pullUp = bPullUp && bFlying; Now.throttle = Air.throttle; Now.abLevel = Air.abVis;
	Now.speed = Air.speed / FMath::Max(1.0, azr::VmaxAt(Def, Air.pos.y)); Now.g = azr::FeelG(Air.g); Now.volume = Volume * Intro; Now.intro = Intro; Now.flight = FlightVolume; Now.sfx = SfxVolume; Now.gunVol = GunVolume; Song.volume = MusicVolume; Now.deaf = bFlying ? DeafLevel : 1; Now.damp = bFlying ? DampLevel : 0; Song.master = Volume * Intro * Now.deaf;
	if (static const bool bLog = FParse::Param(FCommandLine::Get(), TEXT("AzrSoundLog")); bLog && FPlatformTime::Seconds() > NextLog)      // 測試用：聽不到喇叭時，看記錄就知道有沒有聲音出去
	{ NextLog = FPlatformTime::Seconds() + 5; UE_LOG(LogTemp, Display, TEXT("聲音：配樂 %d 號，這 5 秒最大音量：飛行和音效 %.3f，加上配樂 %.3f"), Song.cue, PeakFly.exchange(0), PeakSong.exchange(0));
		FString Played; for (int32 I = azrsnd::Boom; I < azrsnd::SlotCount; I++) if (const uint32 N = Mix.shots[I]) Played += FString::Printf(TEXT(" %s×%u"), UTF8_TO_TCHAR(azrsnd::SlotName[I]), N); UE_LOG(LogTemp, Display, TEXT("聲音：到現在播過%s；循環 機砲 %d 鎖定中 %d 鎖定 %d 警報 %d（%.0f 公尺）雷射 %d 最近的飛機 %.0f 公尺"), *Played, Now.gun, Now.locking, Now.locked, Now.missile, Now.missileDist, Now.laser, Now.jetDist); }
	SynthCommand([this, S = Now, M = Song, T = Talk, Q = MoveTemp(Cues)]() { Heard = S; Mix.radio.Set(T); SongHeard = M; Mix.Queue(Q, S); }); Cues.clear();
}
