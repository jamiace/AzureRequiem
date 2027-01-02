// 山坡雲影圖：島有一半的地方高過雲底，大張的雲影圖只對雲底以下有效，那裡原本每個畫面點各自往太陽走幾十步。
//   島不會動，所以改成「每塊地面算一次」：圖固定在島上，每格畫一小塊，三張輪流、前後兩張慢慢混（同 AzrCloudShadowMap.cpp）。算法還是同一條（AzrSeaShadow.ush 的 AzrIC_*）
//   雲飄、太陽走都照當時的位置重畫；一輪 16 格，影子最多慢半秒，雲在那段時間走不到一格圖
//   沒畫好、換時間、換天空：作廢，照舊逐步走，畫好再慢慢換上
#include "AzrWeatherDirector.h"
#include "AzrF14.h"
#include "Async/ParallelFor.h"
#include "Camera/PlayerCameraManager.h"
#include "Kismet/GameplayStatics.h"
#include "Core/AzrIslandShadow.h"
#include "Core/AzrTrueSun.h"
#include "Engine/Canvas.h"
#include "Engine/Texture2D.h"
#include "Engine/TextureRenderTarget2D.h"
#include "EngineUtils.h"
#include "Ground/AzrIslandActor.h"
#include "HAL/IConsoleManager.h"
#include "Kismet/KismetRenderingLibrary.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/ScopeExit.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrIsleCloud, Log, All);

namespace
{
TAutoConsoleVariable<int32> CVarIsleCloud(TEXT("azr.IsleCloudMap"), 1, TEXT("（azr.CloudShadowMap 開著才生效）1＝高過雲底的山坡，雲影查一張固定在島上的圖；0＝每個畫面點自己往太陽逐步走"));
TAutoConsoleVariable<float> CVarKeep(TEXT("azr.IsleShadowKeep"), 0.f, TEXT("（azr.IsleShadowMap 1 時才生效）山影最深處留幾成陽光。預設 0：影子的亮度由天光補（AzrIsland_DayFill），留陽光會偏黃，照片裡的影子是藍的"));
constexpr int32 kSize = 1024, kTile = 256, kRow = kSize / kTile, kTiles = kRow * kRow;
constexpr double kFromM = 500.0;      // 圖要蓋住高過這個的山坡（雲底 700 m，往下 60 m 開始換）
}

// 換到最近的那座島：高度換掉、雲影作廢重畫（畫好以前照舊逐步走，畫面一樣）
void AAzrWeatherDirector::PickIsleCloud()
{
	if (IcIsles.Num() < 2 || !IcHeight) return;
	FVector P = BlastAt.A < 0.f && HasNuke() ? FVector(BlastAt.R, BlastAt.G, 0.0) : FVector::ZeroVector;
	if (!HasNuke()) { const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0); if (!Cam) return; P = Cam->GetCameraLocation() * 0.01; }
	const auto Far = [&](int32 I) { const FVector& B = IcIsles[I].Box; return FMath::Max3(FMath::Abs(P.X - B.X) - 0.5 * B.Z, FMath::Abs(P.Y - B.Y) - 0.5 * B.Z, 0.0); };
	int32 Best = FMath::Max(IcAt, 0); double D = Far(Best) - 1500.0;      // 近 1.5 km 以上才換，不在中間來回跳【提案】
	for (int32 I = 0; I < IcIsles.Num(); I++) if (Far(I) < D) { D = Far(I); Best = I; }
	if (Best == IcAt) return;
	IcAt = Best; IcBox = IcIsles[Best].Box;
	float* Copy = static_cast<float*>(FMemory::Malloc(SIZE_T(kSize) * kSize * 4)); FMemory::Memcpy(Copy, IcIsles[Best].H.GetData(), SIZE_T(kSize) * kSize * 4);
	IcHeight->UpdateTextureRegions(0, 1, new FUpdateTextureRegion2D(0, 0, 0, 0, kSize, kSize), kSize * 4, 4, reinterpret_cast<uint8*>(Copy), [](uint8* Q, const FUpdateTextureRegion2D* R) { FMemory::Free(Q); delete R; });
	if (IcMid) IcMid->SetVectorParameterValue(TEXT("AzrIcBox"), FLinearColor(float(IcBox.X), float(IcBox.Y), float(IcBox.Z), 1.f));
	IcHave = IcTile = 0; IcValid = 0.f;
}

void AAzrWeatherDirector::UpdateIsleCloudMap()
{
	ON_SCOPE_EXIT
	{
		if (SunShadowMid)
		{
			const bool bOk = IcHave > 0;
			if (bOk)
			{
				for (UMaterialInstanceDynamic* M : {SunShadowMid.Get(), IsleMoonMid.Get()})
				{
					if (!M) continue;
					M->SetTextureParameterValue(TEXT("AzrIcA"), IcRT[IcPrev]);
					M->SetTextureParameterValue(TEXT("AzrIcB"), IcRT[IcCur]);
					M->SetVectorParameterValue(TEXT("AzrIcBox"), FLinearColor(float(IcBox.X), float(IcBox.Y), float(IcBox.Z), 1.f));
				}
			}
			// 山影裡陽光的替身：真的山影裡有對面山坡、海、太陽旁邊那片亮天空的光，朝太陽的石頭還是比較亮。原本是 0，整塊只剩天光，看起來像破洞；雲影本來就留三成（AzrSea_Through）
			//   低太陽的光是橘的，留在影子裡會變成橘影子：太陽 18 度以下漸漸收掉，8 度以下不留；月光沒有這個問題
			const float LowSun = SunState.elevationDeg > 0.0 ? FMath::SmoothStep(8.f, 18.f, float(SunState.elevationDeg)) : 1.f;
			const float Keep = IsleShadowReplacesCasters() ? LowSun * FMath::Clamp(CVarKeep.GetValueOnGameThread(), 0.f, 0.6f) : 0.f;
			SunShadowMid->SetVectorParameterValue(TEXT("AzrIcW"), FLinearColor(float(IcTile) / kTiles, bOk ? IcValid : 0.f, Keep, 0.f));
			if (IsleMoonMid) IsleMoonMid->SetVectorParameterValue(TEXT("AzrIcW"), FLinearColor(float(IcTile) / kTiles, bOk ? IcValid : 0.f, Keep, 0.f));
		}
	};
	// 大張的雲影圖作廢（換時間、瞬間移動、太陽太低）時一起作廢
	if (CVarIsleCloud.GetValueOnGameThread() <= 0 || ShHave == 0 || ShRT.Num() < 3) { IcHave = IcTile = 0; IcValid = 0.f; return; }
	const AAzrIslandActor* Isle = AAzrIslandActor::Find(GetWorld());
	if (Isle && Isle->GetSerial() != IcSerial) { bIcTried = false; IcRT.Reset(); IcIsles.Reset(); IcAt = -1; IcHeight = nullptr; IcMid = nullptr; IcPrev = IcCur = IcBuild = IcHave = IcTile = 0; IcValid = 0.f; IcSerial = Isle->GetSerial(); }      // 換關：島重建過
	if (!bIcTried)
	{
		if (!Isle || !Isle->HasActorBegunPlay()) return;
		bIcTried = true;
		const TArray<const AAzrIslandActor*> All = Isle->AllIsles();
		if (All.Num() == 0) return;      // 這一關沒有島
		UMaterialInterface* Mat = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrIsleCloudMap.M_AzrIsleCloudMap"));
		if (!Mat || !All[0]->GetRockHeights()) { UE_LOG(LogAzrIsleCloud, Warning, TEXT("山坡雲影圖沒開：%s。照舊逐步走"), Mat ? TEXT("沒有立體島的高度檔") : TEXT("缺 M_AzrIsleCloudMap（先用 AZR_GROUND_ONLY=ocean_v2 跑 build_ground_content.py）")); return; }
		IcIsles.SetNum(All.Num());
		ParallelFor(All.Num(), [&](int32 Q)
		{
		if (!All[Q]->GetRockHeights()) return;
		const azrw::IsleHeights& H = *All[Q]->GetRockHeights(); FVector& Bx = IcIsles[Q].Box;
		int32 I0 = H.n, I1 = -1, J0 = H.n, J1 = -1;
		for (int32 I = 0; I < H.n; I++) for (int32 J = 0; J < H.n; J++) if (H.h[size_t(I) * H.n + J] > kFromM) { I0 = FMath::Min(I0, I); I1 = FMath::Max(I1, I); J0 = FMath::Min(J0, J); J1 = FMath::Max(J1, J); }
		if (I1 < 0) return;      // 沒有山高過雲底
		Bx = FVector(H.x0 + 0.5 * (I0 + I1) * H.cell, H.y0 + 0.5 * (J0 + J1) * H.cell, FMath::Max(I1 - I0, J1 - J0) * H.cell * 1.06 + 200.0);
		TArray<float>& D = IcIsles[Q].H; D.SetNumUninitialized(kSize * kSize);
		for (int32 V = 0; V < kSize; V++) for (int32 U = 0; U < kSize; U++) D[V * kSize + U] = float(H.At(Bx.X + ((U + 0.5) / kSize - 0.5) * Bx.Z, Bx.Y + ((V + 0.5) / kSize - 0.5) * Bx.Z));
		});
		IcIsles.RemoveAll([](const FIcIsle& O) { return O.H.Num() == 0; });
		if (IcIsles.Num() == 0) return;      // 沒有山高過雲底
		IcAt = 0; IcBox = IcIsles[0].Box;
		IcHeight = UTexture2D::CreateTransient(kSize, kSize, PF_R32_FLOAT);
		IcHeight->SRGB = false; IcHeight->Filter = TF_Nearest; IcHeight->AddressX = IcHeight->AddressY = TA_Clamp; IcHeight->NeverStream = true;
		FTexture2DMipMap& Mip = IcHeight->GetPlatformData()->Mips[0];
		FMemory::Memcpy(Mip.BulkData.Lock(LOCK_READ_WRITE), IcIsles[0].H.GetData(), SIZE_T(kSize) * kSize * 4);
		Mip.BulkData.Unlock();
		IcHeight->UpdateResource();
		for (int32 I = 0; I < 3; I++)
		{
			UTextureRenderTarget2D* RT = NewObject<UTextureRenderTarget2D>(this);
			RT->RenderTargetFormat = RTF_RG16f; RT->AddressX = RT->AddressY = TA_Clamp; RT->Filter = TF_Bilinear; RT->ClearColor = FLinearColor(1.f, 0.f, 0.f, 0.f); RT->bAutoGenerateMips = false;
			RT->InitAutoFormat(kSize, kSize); RT->UpdateResourceImmediate(true); IcRT.Add(RT);
		}
		IcMid = UMaterialInstanceDynamic::Create(Mat, this); BindSky(IcMid);
		IcMid->SetTextureParameterValue(TEXT("AzrIcH"), IcHeight);
		IcMid->SetVectorParameterValue(TEXT("AzrIcBox"), FLinearColor(float(IcBox.X), float(IcBox.Y), float(IcBox.Z), 1.f));
		UE_LOG(LogAzrIsleCloud, Log, TEXT("山坡雲影圖：%d 座島高過雲底，第一座一邊 %.1f km、一格 %.1f m"), IcIsles.Num(), IcBox.Z / 1000.0, IcBox.Z / kSize);
	}
	if (IcRT.Num() < 3) return;
	PickIsleCloud();

	double E, N, U;
	const bool bMoon = CloudShadowFromMoon();      // 和大張的雲影圖朝同一個方向；換的時候大張那邊會整張作廢，這張跟著重來
	azrw::DirectionFromAzEl(bMoon ? MoonState.azimuthDeg : SunState.azimuthDeg, FMath::Max(1.0, bMoon ? MoonState.elevationDeg : SunState.elevationDeg), N, E, U);      // 低於 1 度只有讀取時預熱會遇到（大張那邊平常 1 度以下就不畫）
	IcMid->SetVectorParameterValue(TEXT("AzrShSunL"), FLinearColor(float(E), float(N), float(U), 0.f));
	static const IConsoleVariable* HighVar = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudHigh"));
	static const IConsoleVariable* MapVar = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudShadowMap"));
	IcMid->SetScalarParameterValue(TEXT("SunVolShadow"), VolShadowUp() + (bTrueSunWas && HighVar ? 1.f + FMath::Clamp(HighVar->GetInt(), 0, 3) : 1.f));
	const bool bOnce = MapVar && MapVar->GetInt() == 2;      // 拍照用：一次整張
	if (!bOnce && IcHave > 0 && CVarAzrSmallPace.GetValueOnGameThread() > 0)      // 照秒數畫，和大張雲影圖、拍飛機四周那一格錯開；欠兩塊以上就不再讓
	{
		IcOwe = FMath::Min(IcOwe + FMath::Clamp(GetWorld()->GetDeltaSeconds(), 0.f, .1f) * kTiles / (bDisturb ? .3f : .8f), 3.f);
		if (IcOwe < 1.f || (IcOwe < 2.f && (GAzrSmallFrame == GFrameCounter || GAzrEnvCapFrame == GFrameCounter))) { IcValid = FMath::Min(1.f, IcValid + 1.f / 30.f); return; }
		IcOwe -= 1.f;
	}
	const int32 Count = bOnce ? kTiles : IcHave == 0 ? 4 : 1;      // 16 塊，一輪約 .3 秒，核彈推開雲時也夠快
	UCanvas* Canvas = nullptr;
	FVector2D Size;
	FDrawToRenderTargetContext Ctx;
	UKismetRenderingLibrary::BeginDrawCanvasToRenderTarget(this, IcRT[IcBuild], Canvas, Size, Ctx);
	for (int32 I = 0; I < Count && IcTile < kTiles; I++, IcTile++)
		if (Canvas) Canvas->K2_DrawMaterial(IcMid, FVector2D(IcTile % kRow, IcTile / kRow) * kTile, FVector2D(kTile, kTile), FVector2D(IcTile % kRow, IcTile / kRow) / kRow, FVector2D(1.0 / kRow, 1.0 / kRow));
	UKismetRenderingLibrary::EndDrawCanvasToRenderTarget(this, Ctx);
	if (IcHave > 0) IcValid = bOnce ? 1.f : FMath::Min(1.f, IcValid + 1.f / 30.f);
	if (IcTile < kTiles) return;
	if (IcHave == 0) { UE_LOG(LogAzrIsleCloud, Log, TEXT("山坡雲影圖第一張畫好，開始使用")); IcPrev = IcBuild; if (bOnce) IcValid = 1.f; }
	else IcPrev = IcCur;
	IcCur = IcBuild;
	IcHave = FMath::Min(IcHave + 1, 2);
	IcBuild = IcPrev == IcCur ? (IcCur + 1) % 3 : 3 - IcPrev - IcCur;
	IcTile = 0;
}
