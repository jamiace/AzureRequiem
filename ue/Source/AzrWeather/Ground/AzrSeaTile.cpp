#include "AzrSeaTile.h"
#include "Engine/World.h"
#include "HAL/IConsoleManager.h"
#include "SceneInterface.h"

static TAutoConsoleVariable<int32> CVarSeaOcclusion(TEXT("azr.SeaOcclusion"), 0, TEXT("1＝海面塊參加遮擋剔除（比對用；下次建海面或海面移動時生效）"));

void UAzrSeaTile::CreateRenderState_Concurrent(FRegisterComponentContext* Context)
{
	Super::CreateRenderState_Concurrent(nullptr);   // 不排隊，當場加進場景，下一行才找得到它
	NeverOccluded();
}

void UAzrSeaTile::SendRenderTransform_Concurrent()
{
	Super::SendRenderTransform_Concurrent();
	NeverOccluded();
}

void UAzrSeaTile::NeverOccluded()
{
	if (CVarSeaOcclusion.GetValueOnAnyThread() || !SceneProxy || !GetWorld() || !GetWorld()->Scene) return;
	GetWorld()->Scene->UpdatePrimitiveOcclusionBoundsSlack(this, 1.0e9f);   // 1 萬公里
}
