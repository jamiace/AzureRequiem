// 回收物件的帳：引擎每次回收沒人用的物件時，記下現在有幾個物件、各是哪一類、這次丟掉幾個、主執行緒停多久。查「每隔一陣子卡一格」用，平常不開
//   -AzrGcLog　每次回收都寫進記錄，[AzrGc] 開頭。正式安裝版沒有
#include "CoreMinimal.h"
#if !UE_BUILD_SHIPPING
#include "HAL/PlatformMemory.h"
#include "Misc/CommandLine.h"
#include "Misc/CoreDelegates.h"
#include "Misc/DelayedAutoRegister.h"
#include "Misc/Parse.h"
#include "UObject/Class.h"
#include "UObject/UObjectArray.h"
#include "UObject/UObjectGlobals.h"
#include "UObject/UObjectIterator.h"

namespace
{
using FCount = TMap<FName, int32>;
double GAt = 0, GMark = 0; int32 GTurn = 0; FCount GWas;

FString Top(FCount& C, int32 N)
{
	C.ValueSort(TGreater<int32>()); FString S; for (const auto& K : C) { if (N-- <= 0) break; S += FString::Printf(TEXT(" %s %d"), *K.Key.ToString(), K.Value); } return S;
}

FDelayedAutoRegisterHelper GAzrGcLog(EDelayedRegisterRunPhase::EndOfEngineInit, []
{
	if (!FParse::Param(FCommandLine::Get(), TEXT("AzrGcLog"))) return;
	FCoreUObjectDelegates::GetPreGarbageCollectDelegate().AddLambda([]
	{
		FCount C; int32 All = 0; const int32 First = GUObjectArray.GetFirstGCIndex(); for (FRawObjectIterator It(true); It; ++It) if (const UObject* O = static_cast<const UObject*>(It->GetObject())) { All++; C.FindOrAdd(O->GetClass()->GetFName())++; }
		FCount Up; for (const auto& K : C) if (const int32 D = K.Value - GWas.FindRef(K.Key); GTurn > 0 && D > 0) Up.Add(K.Key, D);
		GWas = C; GTurn++; const double Mb = FPlatformMemory::GetStats().UsedPhysical / 1048576.0;
		UE_LOG(LogTemp, Display, TEXT("[AzrGc] 第 %d 次，第 %llu 格：要掃的物件 %d 個（前面 %d 個開機就固定，不掃），記憶體 %.0f MB。最多的：%s"), GTurn, uint64(GFrameCounter), All, First, Mb, *Top(C, 14));
		UE_LOG(LogTemp, Display, TEXT("[AzrGc] 比上次多：%s"), *Top(Up, 14)); GAt = FPlatformTime::Seconds();
	});
	FCoreUObjectDelegates::PostReachabilityAnalysis.AddLambda([]
	{
		GMark = (FPlatformTime::Seconds() - GAt) * 1000; const double T0 = FPlatformTime::Seconds(); FCount C; int32 Dead = 0;
		for (FRawObjectIterator It(true); It; ++It) if (It->HasAnyFlags(EInternalObjectFlags::Unreachable)) if (const UObject* O = static_cast<const UObject*>(It->GetObject())) { Dead++; C.FindOrAdd(O->GetClass()->GetFName())++; }
		UE_LOG(LogTemp, Display, TEXT("[AzrGc] 找完花 %.2f 毫秒，沒人用的 %d 個：%s"), GMark, Dead, *Top(C, 14)); GAt += FPlatformTime::Seconds() - T0;      // 自己數的時間不算進去
	});
	FCoreUObjectDelegates::GetPostGarbageCollect().AddLambda([] { UE_LOG(LogTemp, Display, TEXT("[AzrGc] 這一格一共停 %.2f 毫秒"), (FPlatformTime::Seconds() - GAt) * 1000); });
});
}  // namespace
#endif
