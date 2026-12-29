#include "AzrWarmCompute.h"

#include "AzrCloudPass.h"
#include "GlobalShader.h"
#include "PipelineStateCache.h"
#include "RenderingThread.h"
#include "RHICommandList.h"
#include <atomic>

namespace
{
	struct FWarm { FShaderType* Type; int32 Perm; };
	TArray<FWarm> List;
	std::atomic<int32> Done{0};
}

int32 AzrWarmComputeNum()
{
	if (List.Num() > 0) return List.Num();
	const FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel);
	for (TLinkedList<FShaderType*>::TIterator It(FShaderType::GetTypeList()); It; It.Next())
	{
		FShaderType* T = *It;
		if (!T->GetGlobalShaderType() || T->GetFrequency() != SF_Compute || !FString(T->GetName()).StartsWith(TEXT("FAzr"))) continue;
		for (int32 P = 0; P < T->GetPermutationCount(); P++) if (Map->HasShader(T, P) && !AzrCloudPassUnused(T, P)) List.Add({T, P});
	}
	return List.Num();
}

void AzrWarmComputeOne(int32 Index)
{
	if (!List.IsValidIndex(Index)) return;
	const FWarm W = List[Index];
	ENQUEUE_RENDER_COMMAND(AzrWarmCompute)([W](FRHICommandListImmediate& RHICmdList)
	{
		const double T0 = FPlatformTime::Seconds();
		const TShaderRef<FShader> S = GetGlobalShaderMap(GMaxRHIFeatureLevel)->GetShader(W.Type, W.Perm);
		if (S.IsValid())
		{
			SetComputePipelineState(RHICmdList, S.GetComputeShader());
			RHICmdList.ImmediateFlush(EImmediateFlushType::FlushRHIThread);
		}
		const double Ms = (FPlatformTime::Seconds() - T0) * 1000;
		if (Ms > 20) UE_LOG(LogTemp, Display, TEXT("[AzrPrewarm] 運算著色器 %s 第 %d 種：%.0f 毫秒"), W.Type->GetName(), W.Perm, Ms);
		Done++;
	});
}

int32 AzrWarmComputeDone() { return Done; }
