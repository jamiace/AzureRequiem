#include "AzrStage3Detail.h"
#include "AzrBoom.h"
#include "AzrPrewarm.h"
#include "AzrStage3Actor.h"
#include "AzrWeatherDirector.h"
#include "Camera/PlayerCameraManager.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "GameFramework/PlayerController.h"
#include "HAL/IConsoleManager.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/MaterialParameterCollection.h"
#include "Materials/MaterialParameterCollectionInstance.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrStage3Detail, Log, All);

namespace
{
	const TCHAR* DetailPath = TEXT("/Game/AzrWeather/Stage3/Detail/DA_AzrStage3Detail.DA_AzrStage3Detail");
	const TCHAR* LampFile = TEXT("AzrWeather/Stage3/stage3_lamps.bin");
	const TCHAR* const WarmLamp = TEXT("第三關路燈");
	const TCHAR* const WarmChunk = TEXT("第三關倒塌的碎片");
	constexpr double PoleCm = 1800, PoleCullCm = 400000;      // 燈桿 18 m；4 km 外燈桿不到一個像素，不畫【提案】

	template <class T> T* Part(AActor* Owner, UStaticMesh* Mesh, const FVector& At, bool bShadow)
	{
		T* C = NewObject<T>(Owner); C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(Owner->GetRootComponent()); C->SetStaticMesh(Mesh); C->SetWorldLocation(At);
		C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetGenerateOverlapEvents(false); C->SetCastShadow(bShadow);
		C->bAffectDistanceFieldLighting = false; C->bVisibleInRealTimeSkyCaptures = false; C->bVisibleInRayTracing = false;
		return C;
	}
	void ForBreak(const TArray<FString>& Args, UWorld* World);
}

struct FAzrS3BreakTest { static void Add(AAzrStage3Detail* A, const FString& What) { A->Tests.Add({What, 0}); } };

static FAutoConsoleCommandWithWorldAndArgs CmdS3Break(TEXT("azr.S3Fall"), TEXT("第三關測試：把東西打垮。conf＝會議中心、lovers＝情人橋"), FConsoleCommandWithWorldAndArgsDelegate::CreateStatic(&ForBreak));
namespace { void ForBreak(const TArray<FString>& Args, UWorld* World) { if (AAzrStage3Detail* A = AAzrStage3Detail::Find(World)) for (const FString& S : Args) FAzrS3BreakTest::Add(A, S); } }

AAzrStage3Detail::AAzrStage3Detail()
{
	PrimaryActorTick.bCanEverTick = true;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
}

AAzrStage3Detail* AAzrStage3Detail::Find(const UWorld* World)
{
	if (!World) return nullptr;
	TActorIterator<AAzrStage3Detail> It(const_cast<UWorld*>(World));
	return It ? *It : nullptr;
}

bool AAzrStage3Detail::Build()
{
	Data = LoadObject<UAzrStage3DetailData>(nullptr, DetailPath);
	if (!Data) { UE_LOG(LogAzrStage3Detail, Error, TEXT("找不到 %s：先跑 ue/Scripts/build_stage3_detail.py"), DetailPath); return false; }
	for (UStaticMesh* M : Data->Conference)
	{
		if (!M) { UE_LOG(LogAzrStage3Detail, Error, TEXT("會議中心少一塊")); continue; }
		UStaticMeshComponent* C = Part<UStaticMeshComponent>(this, M, Data->ConferenceCm, true); C->RegisterComponent(); Conf.Add(C); ConfMat.Add(C->CreateAndSetMaterialInstanceDynamic(0));
	}
	if (Data->Lovers) { Lovers = Part<UStaticMeshComponent>(this, Data->Lovers, Data->LoversCm, true); Lovers->RegisterComponent(); LoversMat = Lovers->CreateAndSetMaterialInstanceDynamic(0); }

	// 'S3L1'、盞數（int32）；每盞 f32×6：北、東、高（公尺）、往路內側的方向（弧度）、燈桿高、路的半寬
	TArray<uint8> Raw; int32 N = 0; const FString Path = FPaths::Combine(FPaths::ProjectContentDir(), LampFile);
	if (FFileHelper::LoadFileToArray(Raw, *Path) && Raw.Num() >= 8 && FMemory::Memcmp(Raw.GetData(), "S3L1", 4) == 0) FMemory::Memcpy(&N, Raw.GetData() + 4, 4);
	if (N <= 0 || int64(Raw.Num()) != 8 + int64(N) * 24) { UE_LOG(LogAzrStage3Detail, Error, TEXT("讀不到路燈位置，或大小不對：%s"), *Path); N = 0; }
	if (N > 0 && Data->Pole && Data->Glow)
	{
		TArray<FTransform> P, G; P.Reserve(N); G.Reserve(N);
		for (int32 I = 0; I < N; I++)
		{
			float L[6]; FMemory::Memcpy(L, Raw.GetData() + 8 + I * 24, 24); const FVector At = FVector(L[0], L[1], L[2]) * 100; const FQuat Q(FVector::UpVector, L[3]); const double Hk = L[4] * 100 / PoleCm;
			P.Add(FTransform(Q, At, FVector(1, 1, Hk))); G.Add(FTransform(FQuat::Identity, At + Q.GetForwardVector() * 40 + FVector(0, 0, L[4] * 100 - 20)));
		}
		Pole = Part<UInstancedStaticMeshComponent>(this, Data->Pole, FVector::ZeroVector, false); Pole->SetCullDistances(int32(PoleCullCm * .9), int32(PoleCullCm)); Pole->RegisterComponent(); Pole->AddInstances(P, false);
		Glow = Part<UInstancedStaticMeshComponent>(this, Data->Glow, FVector::ZeroVector, false); Glow->RegisterComponent(); Glow->AddInstances(G, false);
		FAzrPrewarm::Get().Add(WarmLamp);
	}
	if (Data->Chunk) { Chunk = Part<UInstancedStaticMeshComponent>(this, Data->Chunk, FVector::ZeroVector, true); Chunk->SetNumCustomDataFloats(3); Chunk->RegisterComponent(); Chunk->SetVisibility(false); FAzrPrewarm::Get().Add(WarmChunk); }
	// 測試：-AzrS3Break=conf@5,lovers@8（起飛後幾秒打垮誰）。照路線錄影時沒有飛機，爆炸和煙的那一套要自己開
	if (FString A; FParse::Value(FCommandLine::Get(), TEXT("AzrS3Break="), A, false))
	{
		TArray<FString> L; A.ParseIntoArray(L, TEXT(",")); for (const FString& Q : L) { FString N0, T0; if (Q.Split(TEXT("@"), &N0, &T0)) Tests.Add({N0, -FCString::Atod(*T0)}); else Tests.Add({Q, 0}); }
		if (!TActorIterator<AAzrBoom>(GetWorld())) { OwnBoom = GetWorld()->SpawnActor<AAzrBoom>(); if (OwnBoom && !OwnBoom->Build(nullptr)) { OwnBoom->Destroy(); OwnBoom = nullptr; } }
	}
	UE_LOG(LogAzrStage3Detail, Log, TEXT("第三關細部：會議中心 %d 塊、路燈 %d 盞"), Conf.Num(), N);
	return true;
}

void AAzrStage3Detail::SetConference(double K, double Scorch, double Lost, bool bGone)
{
	if (!Data) return;
	// 照 ConferenceView.ts update：打塌時整棟壓扁成瓦礫、微微歪掉；受損整體變暗、窗燈變暗
	const double Dmg = FMath::Max3(Lost, Scorch, K), Sc = FMath::Min(1.0, FMath::Max3(Scorch, K, Lost * .8)); ConfK = K; ConfDmg = Dmg; bConfGone = bGone;
	const FQuat Q = FQuat(FVector::ForwardVector, .035 * K) * FQuat(FVector::RightVector, .02 * K);
	for (UStaticMeshComponent* C : Conf) if (C) { C->SetVisibility(!bGone); C->SetWorldTransform(FTransform(Q, Data->ConferenceCm, FVector(1, 1, 1 - .86 * K))); }
	for (UMaterialInstanceDynamic* M : ConfMat) if (M) M->SetVectorParameterValue(TEXT("Dmg"), FLinearColor(float(Sc), float(1 - .4 * FMath::Min(1.0, Dmg * 1.2)), float(1 - FMath::Min(1.0, Dmg * 1.5)), float(Data->ConferenceCm.Z * .01)));
}

void AAzrStage3Detail::SetLovers(double K, double Scorch, bool bGone)
{
	if (!Data || !Lovers) return;
	// Port03.ts：以橋的中點為支點往一側翻倒、掉進水裡，桅杆跟著倒；燈一開始倒就熄
	Lovers->SetVisibility(!bGone); Lovers->SetWorldLocationAndRotation(Data->LoversCm - FVector(0, 0, (Data->LoversCm.Z + 300) * K), FQuat(Data->LoversAxis.GetSafeNormal(), .5 * K));
	if (LoversMat) LoversMat->SetVectorParameterValue(TEXT("Dmg"), FLinearColor(float(FMath::Max(Scorch, K)), 1, float(1 - FMath::Min(1.0, K * 3)), 0));
}

void AAzrStage3Detail::StartCollapse(const azrw::fx::Foot& Foot, const FVector& PosM, double Size)
{
	TActorIterator<AAzrBoom> Boom(GetWorld()); if (!Boom) return;
	Fall.Start(Boom->Sim, Foot, {PosM.X, PosM.Y, PosM.Z}, Size);
}

void AAzrStage3Detail::StepTests(double Dt)
{
	for (FTest& T : Tests)
	{
		const bool bNew = T.T <= 0 && T.T + Dt > 0; T.T += Dt; if (T.T <= 0) continue; const double K = azrw::fx::Collapse::Ease(T.T); if (!Data) continue;
		if (T.What == TEXT("conf"))
		{
			const FVector C = Data->ConferenceCm * .01; if (bNew) { azrw::fx::Foot F; F.n0 = C.X - 80; F.n1 = C.X + 80; F.e0 = C.Y - 118; F.e1 = C.Y + 124; F.h = 148; F.r = 100; F.floor = C.Z; StartCollapse(F, C + FVector(0, 0, 60), 3); }
			SetConference(K, FMath::Min(1.0, T.T));
		}
		else if (T.What == TEXT("lovers"))
		{
			const FVector C = Data->LoversCm * .01; if (bNew) { azrw::fx::Foot F; F.n0 = C.X - 152; F.n1 = C.X + 152; F.e0 = C.Y - 26; F.e1 = C.Y + 26; F.h = C.Z + 60; F.r = 160; F.floor = 0; StartCollapse(F, C, 3); }
			SetLovers(K, FMath::Min(1.0, T.T));
		}
	}
	Tests.RemoveAll([](const FTest& T) { return T.T > 3; });
}

void AAzrStage3Detail::DrawChunks()
{
	if (!Chunk) return;
	const bool bWarm = FAzrPrewarm::Get().Drawing(); const int32 N = int32(Fall.chunks.size());
	if (bWarm)      // 讀取時在鏡頭前面真的畫一塊 1 公分的
	{
		const APlayerController* C = GetWorld()->GetFirstPlayerController(); if (!C || !C->PlayerCameraManager) return;
		const FTransform X(FQuat::Identity, C->PlayerCameraManager->GetCameraLocation() + C->PlayerCameraManager->GetCameraRotation().Vector() * 5000, FVector(.01)); if (Chunk->GetInstanceCount() == 0) Chunk->AddInstance(X, true); else Chunk->UpdateInstanceTransform(0, X, true, true, true);
		Chunk->SetVisibility(true); FAzrPrewarm::Get().Mark(WarmChunk); return;
	}
	if (N == 0) { if (Chunk->GetInstanceCount()) { Chunk->ClearInstances(); Chunk->SetVisibility(false); } return; }
	TArray<FTransform> X; X.SetNumUninitialized(N); TArray<float> Col; Col.SetNumUninitialized(N * 3);
	for (int32 I = 0; I < N; I++)
	{
		const azrw::fx::Collapse::Chunk& Q = Fall.chunks[I]; const double S = azrw::fx::Collapse::Shrink(Q);
		X[I] = FTransform(FQuat(FVector::UpVector, Q.rot.z) * FQuat(FVector::RightVector, Q.rot.y) * FQuat(FVector::ForwardVector, Q.rot.x), FVector(Q.p.x, Q.p.y, Q.p.z) * 100, FVector(Q.s.x, Q.s.y, Q.s.z) * S);
		Col[I * 3] = Q.r; Col[I * 3 + 1] = Q.g; Col[I * 3 + 2] = Q.b;
	}
	if (Chunk->GetInstanceCount() != N) { Chunk->ClearInstances(); Chunk->AddInstances(X, false, true); } else Chunk->BatchUpdateInstancesTransforms(0, X, true, true, true);
	for (int32 I = 0; I < N; I++) Chunk->SetCustomData(I, MakeArrayView(&Col[I * 3], 3), false);
	Chunk->MarkRenderStateDirty(); Chunk->SetVisibility(true);
}

void AAzrStage3Detail::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	const bool bWarm = FAzrPrewarm::Get().Drawing();
	if (Glow)      // 白天路燈沒亮，光點整批不畫；讀取時一定畫一次
	{
		FLinearColor L(0, 0, 0, 0); if (Data && Data->Params) if (const UMaterialParameterCollectionInstance* I = GetWorld()->GetParameterCollectionInstance(Data->Params)) I->GetVectorParameterValue(TEXT("S3Lights"), L);
		Glow->SetVisibility(L.B > .003f || bWarm); if (bWarm) FAzrPrewarm::Get().Mark(WarmLamp);
	}
	StepTests(DeltaSeconds);
	if (TActorIterator<AAzrBoom> Boom(GetWorld()); Boom)
	{
		Fall.Step(Boom->Sim, DeltaSeconds);
		if (Data && !bConfGone && ConfDmg > 0) for (int32 I = 0; I < Data->Fires.Num(); I++)      // 會議中心受損：屋頂一處一處冒灰煙
		{
			const FVector4& F = Data->Fires[I]; if (ConfDmg < F.W) continue; const FVector P = Data->ConferenceCm * .01 + FVector(F.X, F.Y, F.Z * (1 - .86 * ConfK));
			Boom->Sim.bld = true; Boom->Sim.SmokeColumn({P.X, P.Y, P.Z}, Data->FireSize.IsValidIndex(I) ? Data->FireSize[I] : 1.5, DeltaSeconds, FMath::Min(1.0, (ConfDmg - F.W) * 4 + .35)); Boom->Sim.bld = false;
		}
	}
	DrawChunks();
	if (OwnBoom) if (const APlayerController* C = GetWorld()->GetFirstPlayerController(); C && C->PlayerCameraManager)
	{
		const AAzrWeatherDirector* W = AAzrWeatherDirector::Find(GetWorld()); const FVector2D V = GEngine && GEngine->GameViewport ? [] { FVector2D S; GEngine->GameViewport->GetViewportSize(S); return S; }() : FVector2D(16, 9);
		const double H = C->PlayerCameraManager->GetFOVAngle(), Fv = 2 * FMath::RadiansToDegrees(FMath::Atan(FMath::Tan(FMath::DegreesToRadians(H / 2)) * V.Y / FMath::Max(1.0, V.X)));
		OwnBoom->Draw(DeltaSeconds, C->PlayerCameraManager->GetCameraLocation() * .01, C->PlayerCameraManager->GetCameraRotation(), Fv, W ? W->DisplayWhite() : 1, false);
	}
}

void UAzrStage3DetailSubsystem::Tick(float DeltaTime)
{
	Super::Tick(DeltaTime);
	if (bTried || !AAzrStage3Actor::Find(GetWorld())) return;
	bTried = true; if (AAzrStage3Detail* A = GetWorld()->SpawnActor<AAzrStage3Detail>(); A && !A->Build()) A->Destroy();
}
