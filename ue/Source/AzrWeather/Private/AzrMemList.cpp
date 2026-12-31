// 記憶體清單：現在載在記憶體裡的貼圖、畫布、模型各多大，由大到小。安裝版也能用（引擎自己的 memreport 在安裝版沒有）。
//   -AzrMemList=秒　開遊戲後第幾秒寫一次；主控台 azr.MemList 隨時寫。寫到 Saved/記憶體清單.txt
//   引擎自己的影子圖、畫面緩衝不是 UObject，不在逐項裡，只看得到總數
#include "Containers/Ticker.h"
#include "DynamicRHI.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture.h"
#include "Engine/TextureRenderTarget.h"
#include "HAL/IConsoleManager.h"
#include "HAL/PlatformMemory.h"
#include "Misc/CommandLine.h"
#include "Misc/DelayedAutoRegister.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Rendering/NaniteResources.h"
#include "RHIStats.h"
#include "StaticMeshResources.h"
#include "TextureResource.h"
#include "UObject/UObjectIterator.h"

namespace
{
void WriteMemList()
{
	constexpr double MB = 1048576.0; struct FRow { double Mb; FString Name; }; TArray<FRow> Rows[3]; double Sum[3] = {};
	const auto Add = [&](int32 K, double Bytes, const FString& N) { Rows[K].Add({Bytes / MB, N}); Sum[K] += Bytes / MB; };
	for (TObjectIterator<UTexture> It; It; ++It)
	{
		const UTexture* T = *It; if (!T->GetResource() || !T->GetResource()->TextureRHI) continue;      // 已經從顯示卡拿掉的不算
		Add(T->IsA<UTextureRenderTarget>() ? 1 : 0, RHIComputeMemorySize(T->GetResource()->TextureRHI), T->GetPathName());
	}
	int32 Pages = 0;      // Nanite：全部網格一次全放進顯示卡要幾頁，一頁 128 KB；比預留的池小，池縮了也不會掉細節
	for (TObjectIterator<UStaticMesh> It; It; ++It)
	{
		Add(2, It->GetResourceSizeBytes(EResourceSizeMode::EstimatedTotal), It->GetPathName());
		if (const FStaticMeshRenderData* D = It->GetRenderData(); D && D->NaniteResourcesPtr.IsValid()) Pages += D->NaniteResourcesPtr->PageStreamingStates.Num();
	}
	const FPlatformMemoryStats M = FPlatformMemory::GetStats(); FTextureMemoryStats G; RHIGetTextureMemoryStats(G);
	FString S = FString::Printf(TEXT("電腦記憶體 %.0f MB（最高 %.0f）、含顯示卡在內要走的 %.0f MB（最高 %.0f）\n這張卡總共 %.0f MB（不是用掉的）；引擎記的：貼圖串流 %.0f、其他貼圖 %.0f、畫布 %.0f MB\n"), M.UsedPhysical / MB, M.PeakUsedPhysical / MB, M.UsedVirtual / MB, M.PeakUsedVirtual / MB,
		G.DedicatedVideoMemory / MB, G.StreamingMemorySize / MB, G.NonStreamingMemorySize / MB, (G.TotalGraphicsMemory > 0 ? G.TotalGraphicsMemory : 0) / MB);
	for (const TCHAR* N : {TEXT("r.Nanite.Streaming.StreamingPoolSize"), TEXT("r.Shadow.Virtual.MaxPhysicalPages"), TEXT("r.ScreenPercentage"), TEXT("r.TSR.History.ScreenPercentage"), TEXT("r.Streaming.PoolSize")}) if (const IConsoleVariable* V = IConsoleManager::Get().FindConsoleVariable(N)) S += FString::Printf(TEXT("%s %s\n"), N, *V->GetString());
	S += FString::Printf(TEXT("Nanite 網格全部放進去要 %.0f MB\n"), Pages * 128 / 1024.0);
	const TCHAR* const Title[3] = {TEXT("貼圖"), TEXT("自己的畫布"), TEXT("模型（含電腦記憶體那份）")};
	for (int32 K = 0; K < 3; K++)
	{
		Rows[K].Sort([](const FRow& A, const FRow& B) { return A.Mb > B.Mb; }); S += FString::Printf(TEXT("\n%s：%d 個，共 %.0f MB\n"), Title[K], Rows[K].Num(), Sum[K]);
		for (int32 I = 0; I < Rows[K].Num() && I < 600; I++) S += FString::Printf(TEXT("%8.1f  %s\n"), Rows[K][I].Mb, *Rows[K][I].Name);
	}
	FFileHelper::SaveStringToFile(S, *(FPaths::ProjectSavedDir() / TEXT("記憶體清單.txt")), FFileHelper::EEncodingOptions::ForceUTF8); UE_LOG(LogTemp, Display, TEXT("[AzrMemList]\n%s"), *S);
}
FAutoConsoleCommand CmdMemList(TEXT("azr.MemList"), TEXT("把貼圖、模型各佔多少記憶體寫到 Saved/記憶體清單.txt"), FConsoleCommandDelegate::CreateStatic(&WriteMemList));
FDelayedAutoRegisterHelper Start(EDelayedRegisterRunPhase::EndOfEngineInit, []
{
	if (float Sec = 0; FParse::Value(FCommandLine::Get(), TEXT("AzrMemList="), Sec) && Sec > 0) FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateLambda([](float) { WriteMemList(); return false; }), Sec);
});
}  // namespace
