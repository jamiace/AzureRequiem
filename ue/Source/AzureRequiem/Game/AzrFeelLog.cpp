#include "AzrFeelLog.h"
#include "Async/Async.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformFileManager.h"
#include "Misc/CommandLine.h"
#include "Misc/ScopeExit.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"

namespace { constexpr int64 SegMax = 2 * 1000 * 1000, AllMax = 20 * 1000 * 1000; constexpr int32 TripMax = 3, HoldMax = 1000000; constexpr double ShortTrip = 30; }      // 位元組；記憶體裡最多先放幾個數字（4 MB）；飛不到幾秒不留

bool FAzrFeelLog::On() { static const bool bOn = !FParse::Param(FCommandLine::Get(), TEXT("AzrNoFeelLog")); return bOn; }

/** 開新的一段之前：只留最近三趟（含這一趟），合計加上新的這段不超過 20 MB。檔名是時間，排順序就是新舊 */
void FAzrFeelLog::FDisk::MakeRoom(int64 Need) const
{
	IFileManager& Fm = IFileManager::Get(); const FString Dir = FPaths::GetPath(Base), Pre = FPaths::GetCleanFilename(Base) + TEXT("_"); TArray<FString> Names; Fm.FindFiles(Names, *(Dir / (Pre + TEXT("*.bin"))), true, false); Names.Sort();
	const auto TripOf = [&Pre](const FString& N) { return N.Mid(Pre.Len(), 15); }; TArray<FString> Trips; Trips.Add(Trip); int64 Sum = Need;
	for (int32 I = Names.Num() - 1; I >= 0; I--)
	{
		const FString P = Dir / Names[I]; Trips.AddUnique(TripOf(Names[I])); const int64 Bytes = FMath::Max<int64>(0, Fm.FileSize(*P));
		if (Trips.Num() > TripMax || Sum + Bytes > AllMax) { for (; I >= 0; I--) Fm.Delete(*(Dir / Names[I]), false, true, true); return; }
		Sum += Bytes;
	}
}

void FAzrFeelLog::FDisk::Write(const TArray<float>& Data)
{
	IPlatformFile& Fs = FPlatformFileManager::Get().GetPlatformFile(); const int64 Bytes = int64(Data.Num()) * sizeof(float); const FTCHARToUTF8 H(*Head); const bool bNew = File.IsEmpty() || Size + Bytes > SegMax;
	if (bNew) { Fs.CreateDirectoryTree(*FPaths::GetPath(Base)); MakeRoom(FMath::Max(SegMax, Bytes + H.Length())); File = FString::Printf(TEXT("%s_%s_%03d.bin"), *Base, *Trip, Seg++); Size = 0; }
	TUniquePtr<IFileHandle> F(Fs.OpenWrite(*File, !bNew)); if (!F) return;
	if (bNew) { F->Write(reinterpret_cast<const uint8*>(H.Get()), H.Length()); Size = H.Length(); }
	F->Write(reinterpret_cast<const uint8*>(Data.GetData()), Bytes); Size += Bytes;
}

void FAzrFeelLog::Row(double Real, TConstArrayView<float> V, const TCHAR* Cols, TFunctionRef<FString()> Info)
{
	const double Now = FPlatformTime::Seconds(); ON_SCOPE_EXIT { const double Took = (FPlatformTime::Seconds() - Now) * 1000; Rows++; SumMs += Took; MaxMs = FMath::Max(MaxMs, Took); };
	if (!Disk)
	{
		Disk = MakeShared<FDisk, ESPMode::ThreadSafe>(); FString P; if (!FParse::Value(FCommandLine::Get(), TEXT("AzrFeelLog="), P)) P = FPaths::ProjectSavedDir() / TEXT("azr_feel");
		Disk->Base = P; Disk->Trip = FDateTime::Now().ToString(TEXT("%Y%m%d-%H%M%S")); Buf.Reserve(V.Num() * 600); SentAt = Now;
	}
	if (Buf.Num() + V.Num() > HoldMax) { if (!bDropped) { bDropped = true; UE_LOG(LogTemp, Warning, TEXT("手感紀錄：硬碟寫不過來，先丟掉一段")); } Buf.Reset(); }
	Buf.Append(V.GetData(), V.Num()); Flown += Real;
	if (Flown < ShortTrip || Now - SentAt < 2 || (Job.IsValid() && !Job.IsReady())) return;      // 上一次還沒寫完就繼續存著
	if (Disk->Head.IsEmpty()) Disk->Head = FString::Printf(TEXT("AZRFEEL1\n%s\n%s\n"), Cols, *Info().Replace(TEXT("\n"), TEXT(" ")));      // 飛了 2 秒才取，手把已經認到了
	SentAt = Now; TArray<float> Out = MoveTemp(Buf); Buf.Reset(); Buf.Reserve(Out.Num() + V.Num() * 60);
	Job = Async(EAsyncExecution::ThreadPool, [D = Disk, Out = MoveTemp(Out)] { D->Write(Out); });
}

void FAzrFeelLog::Close() { if (Job.IsValid()) Job.Wait(); Job = TFuture<void>(); if (Disk && Buf.Num() && !Disk->Head.IsEmpty()) Disk->Write(Buf); Buf.Reset(); if (Rows) UE_LOG(LogTemp, Display, TEXT("手感紀錄：%lld 格，每格平均 %.4f 毫秒、最久 %.3f 毫秒"), Rows, SumMs / Rows, MaxMs); Rows = 0; }
