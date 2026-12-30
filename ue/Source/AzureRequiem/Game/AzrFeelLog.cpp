#include "AzrFeelLog.h"
#include "Async/Async.h"
#include "HAL/PlatformFileManager.h"
#include "Misc/CommandLine.h"
#include "Misc/ScopeExit.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"

namespace { constexpr int64 SegMax = 10 * 1000 * 1000; constexpr int32 HoldMax = 500000; }      // 位元組；記憶體裡最多先放幾個數字（2 MB）

bool FAzrFeelLog::On() { static const bool bOn = !FParse::Param(FCommandLine::Get(), TEXT("AzrNoFeelLog")); return bOn; }

void FAzrFeelLog::FDisk::Write(const TArray<float>& Data)
{
	IPlatformFile& Fs = FPlatformFileManager::Get().GetPlatformFile(); const auto Name = [this](int32 I) { return FString::Printf(TEXT("%s_%d.bin"), *Base, I); }; const int64 Bytes = int64(Data.Num()) * sizeof(float);
	const FTCHARToUTF8 H(*Head); bool bNew = bFresh;
	if (bFresh) { Fs.CreateDirectoryTree(*FPaths::GetPath(Base)); for (int32 I = 0; I < 2; I++) Fs.DeleteFile(*Name(I)); bFresh = false; Size = 0; Seg = 0; }      // 上一趟的到這時才刪：只開到標題就關掉，不會洗掉上一趟
	else if (Size + Bytes > SegMax) { Seg = 1 - Seg; Size = 0; bNew = true; }
	TUniquePtr<IFileHandle> F(Fs.OpenWrite(*Name(Seg), !bNew)); if (!F) return;
	if (bNew) { F->Write(reinterpret_cast<const uint8*>(H.Get()), H.Length()); Size = H.Length(); }
	F->Write(reinterpret_cast<const uint8*>(Data.GetData()), Bytes); Size += Bytes;
}

void FAzrFeelLog::Row(TConstArrayView<float> V, const TCHAR* Cols, TFunctionRef<FString()> Info)
{
	const double Now = FPlatformTime::Seconds(); ON_SCOPE_EXIT { const double Took = (FPlatformTime::Seconds() - Now) * 1000; Rows++; SumMs += Took; MaxMs = FMath::Max(MaxMs, Took); };
	if (!Disk)
	{
		Disk = MakeShared<FDisk, ESPMode::ThreadSafe>(); FString P; if (!FParse::Value(FCommandLine::Get(), TEXT("AzrFeelLog="), P)) P = FPaths::ProjectSavedDir() / TEXT("azr_feel");
		Disk->Base = P; Buf.Reserve(V.Num() * 600); SentAt = Now;
	}
	if (Buf.Num() + V.Num() > HoldMax) { if (!bDropped) { bDropped = true; UE_LOG(LogTemp, Warning, TEXT("手感紀錄：硬碟寫不過來，先丟掉一段")); } Buf.Reset(); }
	Buf.Append(V.GetData(), V.Num());
	if (Now - SentAt < 2 || (Job.IsValid() && !Job.IsReady())) return;      // 上一次還沒寫完就繼續存著
	if (Disk->Head.IsEmpty()) Disk->Head = FString::Printf(TEXT("AZRFEEL1\n%s\n%s\n"), Cols, *Info().Replace(TEXT("\n"), TEXT(" ")));      // 飛了 2 秒才取，手把已經認到了
	SentAt = Now; TArray<float> Out = MoveTemp(Buf); Buf.Reset(); Buf.Reserve(Out.Num() + V.Num() * 60);
	Job = Async(EAsyncExecution::ThreadPool, [D = Disk, Out = MoveTemp(Out)] { D->Write(Out); });
}

void FAzrFeelLog::Close() { if (Job.IsValid()) Job.Wait(); Job = TFuture<void>(); if (Disk && Buf.Num() && !Disk->Head.IsEmpty()) Disk->Write(Buf); Buf.Reset(); if (Rows) UE_LOG(LogTemp, Display, TEXT("手感紀錄：%lld 格，每格平均 %.4f 毫秒、最久 %.3f 毫秒"), Rows, SumMs / Rows, MaxMs); Rows = 0; }
