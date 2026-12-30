#include "Game/AzrRadioVoice.h"

#include "Async/Async.h"
#include "AudioDevice.h"
#include "Engine/Engine.h"
#include "Decoders/VorbisAudioInfo.h"
#include "Game/AzrFlightSound.h"
#include "Interfaces/IAudioFormat.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Sim/AzrJson.h"

bool FAzrRadioVoice::Load()
{
	if (HasPack()) return true; const FString File = FPaths::Combine(FPaths::ProjectContentDir(), TEXT("AzrWeather/Story/voice.bin")); TSharedPtr<TArray<uint8>, ESPMode::ThreadSafe> P = MakeShared<TArray<uint8>, ESPMode::ThreadSafe>(); uint32 N = 0;
	if (!FFileHelper::LoadFileToArray(*P, *File, FILEREAD_Silent) || P->Num() < 12 || FMemory::Memcmp(P->GetData(), "ARVOGG01", 8) || (FMemory::Memcpy(&N, P->GetData() + 8, 4), int64(N) + 12 > P->Num())) { UE_LOG(LogTemp, Warning, TEXT("無線電：讀不到 %s（要先跑 make_story.py），只有字幕"), *File); return false; }
	try
	{
		const azr::json::Value J = azr::json::parse(std::string(reinterpret_cast<const char*>(P->GetData()) + 12, N)); const azr::json::Value& F = J["files"]; const int64 Base = 12 + int64(N);
		for (size_t I = 0; I < F.size(); I++) { const FLine L{Base + int64(F[I][1].asNumber()), int32(F[I][2].asNumber()), F[I][3].asNumber()}; if (L.At + L.Size <= P->Num()) Lines.Add(UTF8_TO_TCHAR(F[I][0].asString().c_str()), L); }
	}
	catch (const std::exception& E) { UE_LOG(LogTemp, Error, TEXT("無線電：語音包的索引壞了：%s"), UTF8_TO_TCHAR(E.what())); Lines.Reset(); return false; }
	Pack = P; UE_LOG(LogTemp, Display, TEXT("無線電：語音 %d 段，%.1f MB"), Lines.Num(), P->Num() / 1048576.0); return HasPack();
}

void FAzrRadioVoice::Speaker(UAzrFlightSound* S) { Sound = S; }

const FAzrRadioVoice::FLine* FAzrRadioVoice::Find(const std::string& File) const { FString F = UTF8_TO_TCHAR(File.c_str()); F.RemoveFromEnd(TEXT(".mp3")); return Lines.Find(F); }

void FAzrRadioVoice::Send() { if (Sound.IsValid()) Sound->Say(Want); }

bool FAzrRadioVoice::play(const std::string& File, double Vol, double Glitch, std::function<void()> OnEnd)
{
	const FLine* L = Find(File); if (!L || !Sound.IsValid()) return false;
	std::shared_ptr<azrsnd::VoiceClip> C = std::make_shared<azrsnd::VoiceClip>();
	Async(EAsyncExecution::ThreadPool, [C, P = Pack, At = L->At, Size = L->Size, Name = FString(UTF8_TO_TCHAR(File.c_str()))]()
	{
		FVorbisAudioInfo Ogg; FSoundQualityInfo Info = {}; bool bOk = Ogg.ReadCompressedInfo(P->GetData() + At, Size, &Info) && Info.NumChannels == 1 && Info.SampleRate > 0 && Info.SampleDataSize > 0;
		if (bOk) { C->d.assign(Info.SampleDataSize / 2, 0); C->rate = Info.SampleRate; Ogg.ReadCompressedData(reinterpret_cast<uint8*>(C->d.data()), false, uint32(C->d.size() * 2)); } else UE_LOG(LogTemp, Warning, TEXT("無線電：%s 解不開"), *Name);
		C->state.store(bOk ? 1 : 2, std::memory_order_release);
	});
	const double LV = Glitch > 0 ? FMath::Clamp(Glitch, 1.0, 3.0) : 0; Want.clip = C; Want.vol = Vol; Want.glitch = LV; Want.hiss = LV > 0 ? L->Sec + .3 : 0; Want.hissVol = Vol * (1 + .9 * (LV - 1)); Want.serial++; End = MoveTemp(OnEnd); Left = L->Sec; Played++; Send(); return true;
}

void FAzrRadioVoice::radioStatic(double Sec, double Vol) { Want.clip.reset(); End = nullptr; Want.hiss = Sec; Want.hissVol = Vol; Want.serial++; Send(); }
void FAzrRadioVoice::stop() { Want.clip.reset(); End = nullptr; Want.hiss = 0; Want.serial++; Send(); }
void FAzrRadioVoice::setPaused(bool b) { Want.paused = b; Send(); }

void FAzrRadioVoice::Tick(double Dt)
{
	if (!Want.clip) return; if (!GEngine || !GEngine->GetMainAudioDevice().IsValid()) { if ((Left -= Dt) > 0) return; } else if (!Want.clip->ended) return; Want.clip.reset(); const std::function<void()> F = MoveTemp(End); End = nullptr; if (F) F();      // F 裡面可能馬上又叫 play
}
