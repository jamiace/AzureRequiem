// 遠處下彎，給引擎這邊用的小工具（公式在 Core/AzrFarBendCore.h）。船、建築、飛機、特效的演員每格呼叫 Update 就好；說明見 ue/docs/far-bend.md
#pragma once
#include "CoreMinimal.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/PrimitiveComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Core/AzrFarBendCore.h"

namespace AzrFarBend
{
	/** 物理位置 → 畫面上看到的位置（cm）。準星、目標框、點光源用；不要拿去算碰撞 */
	inline FVector VisualPos(const FVector& WorldCm, const FVector& CamCm)
	{
		return WorldCm - FVector(0.0, 0.0, 100.0 * azr::farbend::DropM(FVector::Dist2D(WorldCm, CamCm) * 0.01));
	}

	/** 每格呼叫。整個在 40 km 內：位移整個關掉，和沒有這個功能時走一樣的路；有一角在外面：打開，並把剔除範圍放大到包得住下移量 */
	inline void Update(UPrimitiveComponent* C, const FVector& CamCm)
	{
		if (!C || !C->IsRegistered()) return;
		const FBoxSphereBounds& B = C->Bounds;
		const double Scale0 = FMath::Max(double(C->BoundsScale), 1.0), R = FVector2D(B.BoxExtent.X, B.BoxExtent.Y).Size() / Scale0;      // 用沒放大過的範圍算距離
		const double FarM = (FVector::Dist2D(B.Origin, CamCm) + R) * 0.01;
		const bool bOn = FarM > azr::farbend::kNearM;
		if (UStaticMeshComponent* S = Cast<UStaticMeshComponent>(C)) if (bool(S->bEvaluateWorldPositionOffset) != bOn) S->SetEvaluateWorldPositionOffset(bOn);
		if (C->IsA<UInstancedStaticMeshComponent>()) return;      // 成千上萬份的（樹）：範圍本來就包住整片，每一份由引擎依材質的最大位移放大
		const double Need = bOn ? 1.0 + 100.0 * azr::farbend::DropM(FarM) / FMath::Max(double(B.BoxExtent.Z) / Scale0, 1.0) : 1.0;
		// 不夠大才放大（一次多給四成）、大太多才縮回來：不要每格都重送
		if (Need > Scale0 || (!bOn && Scale0 > 1.0) || Scale0 > 2.5 * Need) C->SetBoundsScale(bOn ? float(1.0 + 1.4 * (Need - 1.0)) : 1.f);
	}
}
