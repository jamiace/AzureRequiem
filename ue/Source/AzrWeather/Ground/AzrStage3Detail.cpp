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
#include "Engine/TextureRenderTarget2D.h"
#include "HAL/IConsoleManager.h"
#include "Kismet/KismetRenderingLibrary.h"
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

static TAutoConsoleVariable<int32> CVarSmokeSpread(TEXT("azr.S3SmokeSpread"), 1, TEXT("會議中心倒了以後的煙：1＝整片瓦礫都冒、加貼地薄煙、中性灰（導演 12-31 選右邊這版），0＝照網頁版從五個定點冒"));

namespace
{
	const TCHAR* DetailPath = TEXT("/Game/AzrWeather/Stage3/Detail/DA_AzrStage3Detail.DA_AzrStage3Detail");
	const TCHAR* LampFile = TEXT("AzrWeather/Stage3Data/stage3_lamps.bin");
	const TCHAR* StreetFile = TEXT("AzrWeather/Stage3Data/stage3_street_lamps.bin");
	const TCHAR* const WarmLamp = TEXT("第三關路燈");
	const TCHAR* const WarmChunk = TEXT("第三關倒塌的碎片");
	constexpr double PoleCm = 1800, PoleCullCm = 400000, LampCellM = 1000, HaloM = 2.6, HaloFarM = 1500, StreetPoleM = 2200, StreetFarM = 4500, OwnSizeM = 900;      // 燈桿網格 18 m（實際高度在燈位檔）；4 km 外燈桿不到一個像素，不畫【提案】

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
	PrimaryActorTick.bCanEverTick = true; PrimaryActorTick.TickGroup = TG_PostUpdateWork;      // 等這一格的鏡頭定了才算：切鏡頭那一格，遠近才不會用舊的（近處路燈會變成一大塊）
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
		const AAzrStage3Actor* S = AAzrStage3Actor::Find(GetWorld()); const TArray<FAzrS3Region> None; const TArray<FAzrS3Region>& R = S ? S->GetRegions() : None; RegionLamps.SetNum(R.Num()); RegionK.SetNumZeroed(R.Num());
		LampAt.Reserve(N); LampHead.Reserve(N); TMap<FIntPoint, int32> Cell;
		for (int32 I = 0; I < N; I++)
		{
			float L[6]; FMemory::Memcpy(L, Raw.GetData() + 8 + I * 24, 24); const FVector At = FVector(L[0], L[1], L[2]) * 100; const FQuat Q(FVector::UpVector, L[3]);
			LampAt.Add(FTransform(Q, At, FVector(1, 1, L[4] * 100 / PoleCm))); LampHead.Add(At + Q.GetForwardVector() * 40 + FVector(0, 0, L[4] * 100 - 30));
			for (int32 K = 0; K < R.Num(); K++) if (R[K].bBridge && R[K].BoxNE.IsInside(FVector2D(L[0], L[1])) && S->RegionAt(L[0], L[2], L[1]) == K) { RegionLamps[K].Add(I); break; }
			const FIntPoint Key(FMath::FloorToInt32(L[0] / LampCellM), FMath::FloorToInt32(L[1] / LampCellM)); const int32* C = Cell.Find(Key); const int32 At0 = C ? *C : Cell.Add(Key, Cells.AddDefaulted());
			Cells[At0].Lamps.Add(I); Cells[At0].Box += LampHead.Last();
		}
		Pole = Part<UInstancedStaticMeshComponent>(this, Data->Pole, FVector::ZeroVector, false); Pole->SetCullDistances(int32(PoleCullCm * .9), int32(PoleCullCm)); Pole->RegisterComponent(); Pole->AddInstances(LampAt, false);
		for (FLampCell& C : Cells)
		{
			UInstancedStaticMeshComponent* G = Part<UInstancedStaticMeshComponent>(this, Data->Glow, FVector::ZeroVector, false); TArray<FTransform> X; for (int32 I : C.Lamps) X.Add(FTransform(FQuat::Identity, LampHead[I], FVector(.35)));
			G->RegisterComponent(); G->AddInstances(X, false); G->SetVisibility(false); Glow.Add(G); C.SizeM = .35;
			if (Data->Halo) { UInstancedStaticMeshComponent* A = Part<UInstancedStaticMeshComponent>(this, Data->Halo, FVector::ZeroVector, false); for (FTransform& T : X) T.SetScale3D(FVector(HaloM)); A->RegisterComponent(); A->AddInstances(X, false); A->SetVisibility(false); Halo.Add(A); }
		}
		LoadStreet(); FAzrPrewarm::Get().Add(WarmLamp);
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
	if (!Data || !Lovers) return; LoversK = bGone ? 1 : K;
	// Port03.ts：以橋的中點為支點往一側翻倒、掉進水裡，桅杆跟著倒；燈一開始倒就熄
	Lovers->SetVisibility(!bGone); Lovers->SetWorldLocationAndRotation(Data->LoversCm - FVector(0, 0, (Data->LoversCm.Z + 300) * K), FQuat(Data->LoversAxis.GetSafeNormal(), .5 * K));
	if (LoversMat) LoversMat->SetVectorParameterValue(TEXT("Dmg"), FLinearColor(float(FMath::Max(Scorch, K)), 1, float(1 - FMath::Min(1.0, K * 3)), 0));
}

double AAzrStage3Detail::LoversTopM(double NorthM, double UpM, double EastM) const
{
	double Top = 0; if (!Data || LoversK > .35 || FMath::Abs(NorthM - Data->LoversCm.X * .01) > 170 || FMath::Abs(EastM - Data->LoversCm.Y * .01) > 60) return 0;      // 照 Port03.ts top()：倒過三成五就不擋
	for (int32 I = 0; I < Data->LoversBoxes.Num(); I++) { const FVector4& B = Data->LoversBoxes[I]; if (FMath::Abs(NorthM - B.X) < B.Z && FMath::Abs(EastM - B.Y) < B.Z && Data->LoversBottom.IsValidIndex(I) && UpM >= Data->LoversBottom[I]) Top = FMath::Max(Top, B.W); }
	return Top;
}

void AAzrStage3Detail::StartCollapse(const azrw::fx::Foot& Foot, const FVector& PosM, double Size, bool bBlast)
{
	TActorIterator<AAzrBoom> Boom(GetWorld()); if (!Boom) return;
	Fall.Start(Boom->Sim, Foot, {PosM.X, PosM.Y, PosM.Z}, Size, bBlast);
}

void AAzrStage3Detail::SetBuilding(int32 Building, double K, double Scorch) { if (AAzrStage3Actor* S = AAzrStage3Actor::Find(GetWorld())) S->SetBuildingState(Building, float(K), float(Scorch)); }

static int32 RegionOf(const AAzrStage3Actor* S, const FString& Name) { return S ? S->GetRegions().IndexOfByPredicate([&](const FAzrS3Region& R) { return R.Name == Name; }) : -1; }

void AAzrStage3Detail::SetNamed(const FString& Name, double K, double Scorch, bool bGone)
{
	if (Name == TEXT("center")) { SetConference(K, Scorch, 0, bGone); return; }
	if (Name == TEXT("lovers")) { SetLovers(K, Scorch, bGone); return; }
	AAzrStage3Actor* S = AAzrStage3Actor::Find(GetWorld()); if (const int32 R = RegionOf(S, Name); R >= 0) S->SetRegionState(R, float(K), float(Scorch));
}

void AAzrStage3Detail::FallBuilding(int32 Building, const FVector& AtM, bool bBlast)
{
	FAzrS3Building B; const AAzrStage3Actor* S = AAzrStage3Actor::Find(GetWorld()); if (!S || !S->GetBuilding(Building, B) || B.Outline.Num() < 3) return;
	azrw::fx::Foot F; const FBox2D X(B.Outline); double A = 0; for (int32 I = 0, N = B.Outline.Num(); I < N; I++) A += FVector2D::CrossProduct(B.Outline[I], B.Outline[(I + 1) % N]);
	F.n0 = X.Min.X; F.n1 = X.Max.X; F.e0 = X.Min.Y; F.e1 = X.Max.Y; F.h = B.TopM - B.BaseM; F.r = FMath::Sqrt(FMath::Abs(A) * .5 / PI); F.floor = B.BaseM;
	F.inside = [P = B.Outline](double N, double E) { bool In = false; for (int32 I = 0, J = P.Num() - 1; I < P.Num(); J = I++) if ((P[I].Y > E) != (P[J].Y > E) && N < (P[J].X - P[I].X) * (E - P[I].Y) / (P[J].Y - P[I].Y) + P[I].X) In = !In; return In; };
	StartCollapse(F, AtM, FMath::Min(3.0, .6 + F.r / 18), bBlast);
}

void AAzrStage3Detail::FallNamed(const FString& Name, const FVector& AtM, bool bBlast)
{
	if (!Data) return; azrw::fx::Foot F;
	if (Name == TEXT("center")) { const FVector C = Data->ConferenceCm * .01; F.n0 = C.X - 80; F.n1 = C.X + 80; F.e0 = C.Y - 118; F.e1 = C.Y + 124; F.h = 148; F.r = 100; F.floor = C.Z; }
	else if (Name == TEXT("lovers")) { const FVector C = Data->LoversCm * .01; F.n0 = C.X - 152; F.n1 = C.X + 152; F.e0 = C.Y - 26; F.e1 = C.Y + 26; F.h = C.Z + 60; F.r = 160; F.floor = 0; }
	else
	{
		const AAzrStage3Actor* S = AAzrStage3Actor::Find(GetWorld()); const int32 I = RegionOf(S, Name); if (I < 0) return; const FAzrS3Region& R = S->GetRegions()[I];
		F.n0 = R.BoxNE.Min.X; F.n1 = R.BoxNE.Max.X; F.e0 = R.BoxNE.Min.Y; F.e1 = R.BoxNE.Max.Y; F.h = R.TopM - R.FloorM; F.r = R.RadiusM; F.floor = R.FloorM; F.inside = [S, I, U = R.TopM](double N, double E) { return S->RegionAt(N, U, E) == I; };
	}
	StartCollapse(F, AtM, FMath::Min(3.0, F.r / 25), bBlast);
}

// 測試：conf＝會議中心、b:北:東＝那一點上的建築、其他＝有名字的（danjiang＝第一段）
void AAzrStage3Detail::StepTests(double Dt)
{
	const AAzrStage3Actor* S = AAzrStage3Actor::Find(GetWorld());
	for (FTest& T : Tests)
	{
		const bool bNew = T.T <= 0 && T.T + Dt > 0; T.T += Dt; if (T.T <= 0 || !S) continue; const double K = azrw::fx::Collapse::Ease(T.T), Sc = FMath::Min(1.0, T.T);
		if (bNew)
		{
			TArray<FString> P; T.What.ParseIntoArray(P, TEXT(":")); FVector At = FVector::ZeroVector;
			if (T.What == TEXT("conf")) T.What = TEXT("center");
			if (P.Num() == 3 && P[0] == TEXT("b")) { const double N = FCString::Atod(*P[1]), E = FCString::Atod(*P[2]); const double H = S->RoofHeightM(N, E, &T.Building); FallBuilding(T.Building, FVector(N, E, H * .5), true); }
			else
			{
				if (T.What == TEXT("center")) At = Data->ConferenceCm * .01 + FVector(0, 0, 60); else if (T.What == TEXT("lovers")) At = Data->LoversCm * .01;
				else if (const FAzrS3Region* R = S->GetRegions().FindByPredicate([&](const FAzrS3Region& Q) { return Q.Name.StartsWith(T.What); })) { T.What = R->Name; At = FVector(R->CenterNE, (R->FloorM + R->TopM) / 2); }
				FallNamed(T.What, At, true);
			}
			UE_LOG(LogAzrStage3Detail, Log, TEXT("測試倒塌：%s（棟 %d）"), *T.What, T.Building);
		}
		if (T.Building >= 0) SetBuilding(T.Building, K, Sc); else SetNamed(T.What, K, Sc);
		if (T.T >= 1 && T.T - Dt < 1) { const TActorIterator<AAzrBoom> B(GetWorld()); int32 Np = -1; if (B) { Np = 0; for (const auto& Q : B->Sim.pool) Np += int32(Q.size()); } UE_LOG(LogAzrStage3Detail, Log, TEXT("測試倒塌 1 秒：碎片 %d 塊、煙火 %d 顆（−1＝沒有放煙的那一套）"), int32(Fall.chunks.size()), Np); }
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

// 路燈的光點：畫面上至少約兩個像素寬，遠處才看得到一整排；一個像素大到 6～20 公尺時縮掉（網頁同一個距離，之後只剩路面的光圈）。每 1 公里一批，大小差一成二才改
/** 這盞燈的光點多大（公尺）：真的燈頭大小，遠到不滿一個多像素就放大到剛好看得見 */
static double OwnSize(const FVector& At, const FVector& Eye, double PerM, double MinM) { return FMath::Max(MinM, FVector::Dist(At, Eye) * .01 * PerM * 1.2); }

void AAzrStage3Detail::StepLamps(bool bWarm)
{
	if (Glow.Num() == 0) return;
	if (const AAzrStage3Actor* S = AAzrStage3Actor::Find(GetWorld())) for (int32 R = 0; R < RegionLamps.Num(); R++)      // 橋段倒了：燈熄、燈桿跟著掉
	{
		const double K = S->RegionFallen(R); if (K == RegionK[R] || RegionLamps[R].Num() == 0) continue; RegionK[R] = K;
		const double Floor = S->GetRegions()[R].FloorM * 100; for (int32 I : RegionLamps[R]) { FTransform T = LampAt[I]; FVector L = T.GetLocation(); L.Z -= FMath::Max(0.0, L.Z - Floor) * .88 * K; T.SetLocation(L); Pole->UpdateInstanceTransform(I, T, true, false, true); }
		Pole->MarkRenderStateDirty(); for (FLampCell& C : Cells) if (C.Lamps.ContainsByPredicate([&](int32 I) { return RegionLamps[R].Contains(I); })) { C.SizeM = -1; const int32 J = int32(&C - Cells.GetData()); if (!Halo.IsValidIndex(J)) continue; for (int32 I = 0; I < C.Lamps.Num(); I++) if (RegionLamps[R].Contains(C.Lamps[I])) Halo[J]->UpdateInstanceTransform(I, FTransform(FQuat::Identity, LampHead[C.Lamps[I]], FVector(K > 0 ? .001 : HaloM)), true, true, true); }
	}
	FLinearColor L(0, 0, 0, 0); if (Data && Data->Params) if (const UMaterialParameterCollectionInstance* I = GetWorld()->GetParameterCollectionInstance(Data->Params)) I->GetVectorParameterValue(TEXT("S3Lights"), L);
	const APlayerController* PC = GetWorld()->GetFirstPlayerController(); const bool bOn = L.B > .003f && PC && PC->PlayerCameraManager;
	FVector2D V(1920, 1080); if (GEngine && GEngine->GameViewport) GEngine->GameViewport->GetViewportSize(V);
	const FVector Eye = PC && PC->PlayerCameraManager ? PC->PlayerCameraManager->GetCameraLocation() : FVector::ZeroVector; const double PerM = 2 * FMath::Tan(FMath::DegreesToRadians((PC && PC->PlayerCameraManager ? PC->PlayerCameraManager->GetFOVAngle() : 60) / 2)) / FMath::Max(1.0, V.X);
	bJump = FVector::DistSquared(Eye, LastEye) > FMath::Square(2500.0); LastEye = Eye;      // 切鏡頭、張數很低（一格走超過 25 公尺）：近處的燈當格就重算大小，不等輪到
	for (int32 I = 0; I < Cells.Num(); I++)
	{
		FLampCell& C = Cells[I]; const double Near = FMath::Sqrt(C.Box.ComputeSquaredDistanceToPoint(Eye)) * .01, Px = FMath::Max(Near, FVector::Dist(Eye, C.Box.GetCenter()) * .01) * PerM; const bool bOwn = Near < OwnSizeM;      // 近的一批一盞一盞照自己的距離算：整批同一個大小的話，不是眼前的變成大菱形，就是幾百公尺外的小到看不見
		const double Size = FMath::Max(Near < 300 ? .35 : .6, Px) * (1 - FMath::SmoothStep(6.0, 20.0, Px)); const bool bShow = (bOn && Size > .05) || (bWarm && I == 0);
		if (Halo.IsValidIndex(I)) Halo[I]->SetVisibility((bOn && Near < HaloFarM) || (bWarm && I == 0));
		Glow[I]->SetVisibility(bShow); if (!bShow || (bOwn ? C.SizeM > 0 && C.bOwn && !bJump && (I + GFrameCounter) % 8 != 0 : C.SizeM > 0 && !C.bOwn && FMath::Abs(Size - C.SizeM) < .12 * C.SizeM)) continue;
		TArray<FTransform> X; X.Reserve(C.Lamps.Num()); C.SizeM = Size; C.bOwn = bOwn;
		for (int32 J : C.Lamps) { const bool bOut = RegionLamps.ContainsByPredicate([&](const TArray<int32>& Q) { return RegionK[int32(&Q - RegionLamps.GetData())] > 0 && Q.Contains(J); }); X.Add(FTransform(FQuat::Identity, LampHead[J], FVector(bOut ? .001 : bOwn ? OwnSize(LampHead[J], Eye, PerM, .22) : Size))); }
		Glow[I]->BatchUpdateInstancesTransforms(0, X, true, true, true);
	}
	StepStreet(Eye, bOn, PerM); if (bWarm) FAzrPrewarm::Get().Mark(WarmLamp);
}

// 'S3S1'、格數、盞數（int32）；每格 int32×4：北、東（公里）、第一盞、幾盞；每盞 8 bytes（tools/ue/stage3/street_lamps.py）
void AAzrStage3Detail::LoadStreet()
{
	TArray<uint8> Raw; int32 Head[2] = {0, 0}; const FString Path = FPaths::Combine(FPaths::ProjectContentDir(), StreetFile);
	if (!FFileHelper::LoadFileToArray(Raw, *Path) || Raw.Num() < 12 || FMemory::Memcmp(Raw.GetData(), "S3S1", 4) != 0) { UE_LOG(LogAzrStage3Detail, Error, TEXT("讀不到街道路燈：%s"), *Path); return; }
	FMemory::Memcpy(Head, Raw.GetData() + 4, 8); if (Head[0] <= 0 || Head[1] <= 0 || int64(Raw.Num()) != 12 + int64(Head[0]) * 16 + int64(Head[1]) * 8) { UE_LOG(LogAzrStage3Detail, Error, TEXT("街道路燈的大小不對：%s"), *Path); return; }
	static_assert(sizeof(FStreetLamp) == 8); Street.SetNumUninitialized(Head[1]); FMemory::Memcpy(Street.GetData(), Raw.GetData() + 12 + int64(Head[0]) * 16, int64(Head[1]) * 8);
	for (int32 I = 0; I < Head[0]; I++)
	{
		int32 Q[4]; FMemory::Memcpy(Q, Raw.GetData() + 12 + I * 16, 16); FStreetCell C; C.N = Q[0]; C.E = Q[1]; C.First = Q[2]; C.Num = Q[3]; if (C.First < 0 || C.Num <= 0 || int64(C.First) + C.Num > Head[1]) { Street.Empty(); StreetCells.Empty(); return; }
		double Lo = 1.e9, Hi = -1.e9; for (int32 J = 0; J < C.Num; J++) { const double Z = Street[C.First + J].Z * .05; Lo = FMath::Min(Lo, Z); Hi = FMath::Max(Hi, Z); }
		C.Box = FBox(FVector(C.N * 1000., C.E * 1000., Lo) * 100, FVector(C.N * 1000. + 1000, C.E * 1000. + 1000, Hi + 12) * 100); StreetCells.Add(C);
	}
}

void AAzrStage3Detail::StepStreet(const FVector& Eye, bool bOn, double PerM)
{
	int32 Budget = 2;      // 一格最多放兩批，免得一次放太多卡一下
	const double T0 = FPlatformTime::Seconds(); int32 Put = 0, Held = 0;
	for (FStreetCell& C : StreetCells)
	{
		const double Near = FMath::Sqrt(C.Box.ComputeSquaredDistanceToPoint(Eye)) * .01;
		if (C.Slot >= 0 && Near > StreetFarM * 1.15) { StreetPole[C.Slot]->ClearInstances(); StreetGlow[C.Slot]->ClearInstances(); if (Data->Halo) StreetHalo[C.Slot]->ClearInstances(); FreeSlot.Add(C.Slot); C.Slot = -1; }
		if (C.Slot < 0)
		{
			if (Near > StreetFarM || (Budget <= 0 && Near > 1500)) continue; Budget--; Put++;      // 剛進關、切鏡頭：1.5 公里內的當場放齊
			if (FreeSlot.Num() == 0)
			{
				const auto New = [&](UStaticMesh* M) { UInstancedStaticMeshComponent* P = Part<UInstancedStaticMeshComponent>(this, M, FVector::ZeroVector, false); P->RegisterComponent(); return P; };
				FreeSlot.Add(StreetPole.Add(New(Data->Pole))); StreetGlow.Add(New(Data->Glow)); if (Data->Halo) StreetHalo.Add(New(Data->Halo));
			}
			C.Slot = FreeSlot.Pop(); C.SizeM = .3; C.bOwn = false; TArray<FTransform> P, G, A;
			for (int32 J = 0; J < C.Num; J++)
			{
				const FStreetLamp& L = Street[C.First + J]; const double H = L.H * .1; const FQuat Q(FVector::UpVector, L.Yaw / 256. * UE_DOUBLE_TWO_PI);
				const FVector At = FVector(C.N * 1000. + L.N / 65.535, C.E * 1000. + L.E / 65.535, L.Z * .05) * 100, Hd = L.H == 0 ? At : At + Q.GetForwardVector() * 40 * (H * 100 / PoleCm) + FVector(0, 0, H * 100 - 20);      // 桿高 0＝別的模型已經有桿子（隧道洞口外），只加光
				P.Add(FTransform(Q, At, FVector(L.H == 0 ? .001 : H * 100 / PoleCm))); G.Add(FTransform(FQuat::Identity, Hd, FVector(.3))); A.Add(FTransform(FQuat::Identity, Hd, FVector(HaloM * .8)));
			}
			StreetPole[C.Slot]->AddInstances(P, false); StreetGlow[C.Slot]->AddInstances(G, false); if (Data->Halo) StreetHalo[C.Slot]->AddInstances(A, false);
		}
		const double Px = FMath::Max(Near, FVector::Dist(Eye, C.Box.GetCenter()) * .01) * PerM, Size = FMath::Max(Near < 300 ? .3 : .5, Px) * (1 - FMath::SmoothStep(StreetFarM * .7, StreetFarM, Near)); const bool bShow = bOn && Size > .05;
		StreetPole[C.Slot]->SetVisibility(Near < StreetPoleM); if (Data->Halo) StreetHalo[C.Slot]->SetVisibility(bOn && Near < HaloFarM); StreetGlow[C.Slot]->SetVisibility(bShow); const bool bOwn = Near < OwnSizeM; if (!bShow || (bOwn ? C.bOwn && !bJump && (C.Slot + GFrameCounter) % 8 != 0 : !C.bOwn && FMath::Abs(Size - C.SizeM) < .12 * C.SizeM)) continue;
		C.SizeM = Size; C.bOwn = bOwn; TArray<FTransform> X; X.SetNum(C.Num); for (int32 J = 0; J < C.Num; J++) { StreetGlow[C.Slot]->GetInstanceTransform(J, X[J], true); X[J].SetScale3D(FVector(bOwn ? OwnSize(X[J].GetLocation(), Eye, PerM, .2) : Size)); }
		StreetGlow[C.Slot]->BatchUpdateInstancesTransforms(0, X, true, true, true);
	}
	if (!UE_LOG_ACTIVE(LogAzrStage3Detail, Verbose)) return;      // -LogCmds="LogAzrStage3Detail Verbose"：看同時放著幾盞、這一格花多久
	int32 PoleN = 0; for (const FStreetCell& C : StreetCells) if (C.Slot >= 0) { Held += C.Num; if (StreetPole[C.Slot]->IsVisible()) PoleN += C.Num; }
	UE_LOG(LogAzrStage3Detail, Verbose, TEXT("街道路燈 新放 %d 格、放著 %d 盞（畫燈桿 %d 盞）、%.2f 毫秒"), Put, Held, PoleN, (FPlatformTime::Seconds() - T0) * 1000);
}

void AAzrStage3Detail::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	const bool bWarm = FAzrPrewarm::Get().Drawing();
	StepLamps(bWarm);
	StepTests(DeltaSeconds);
	if (TActorIterator<AAzrBoom> Boom(GetWorld()); Boom)
	{
		Boom->Sim.neutral = CVarSmokeSpread.GetValueOnGameThread() != 0;
		Fall.Step(Boom->Sim, DeltaSeconds);
		if (Data && !bConfGone && ConfDmg > 0) for (int32 I = 0; I < Data->Fires.Num(); I++)      // 會議中心受損：屋頂一處一處冒灰煙
		{
			const FVector4& F = Data->Fires[I]; if (ConfDmg < F.W) continue; const FVector P = Data->ConferenceCm * .01 + FVector(F.X, F.Y, F.Z * (1 - .86 * ConfK));
			const double Size = Data->FireSize.IsValidIndex(I) ? Data->FireSize[I] : 1.5, Dens = FMath::Min(1.0, (ConfDmg - F.W) * 4 + .35);
			// 開關（預設關＝照網頁版：一直從五個定點往上冒，倒了以後是幾根圓頭柱子）。開：倒了以後改從散在整片瓦礫上的 15 處冒，每 6 秒換一下位置，一片一片同一種灰（三片裡一片中灰），再加一層貼著地的薄煙蓋住瓦礫【提案】
			Boom->Sim.bld = true; using FSim = azrw::fx::Sim; const auto Rnd = [](double A, double B) { return A + (B - A) * FMath::FRand(); };
			if (!Boom->Sim.neutral || ConfK <= .5) Boom->Sim.SmokeColumn({P.X, P.Y, P.Z}, Size, DeltaSeconds, Dens, true);
			else
			{
				const FVector Mid = Data->ConferenceCm * .01; const int32 Q = I + 5 * FMath::RandHelper(3); const double Now = Boom->Sim.clock, Slot = FMath::FloorToDouble((Now + Q * 1.3) / 6), H1 = FSim::CellHash(Q * 35.0, 0, 0, Slot), H2 = FSim::CellHash(0, Q * 35.0, 0, Slot);
				const double A = Q * 2.39996 + H1 * .9, Rad = FMath::Sqrt((Q + .5) / 15) * (.85 + .3 * H2); Boom->Sim.tone = FMath::Fmod(FMath::FloorToDouble(Now / 6) + Q / 5, 3.0) < .5 ? 1 : 0;      // 煙往東飄，出煙的中心往西讓 15 公尺；瓦礫往北到 125、往南 80、往東 140、往西 110 公尺
				Boom->Sim.SmokeColumn({Mid.X + 50 * Rad * FMath::Cos(A) + Rnd(-6, 6), Mid.Y - 15 + 80 * Rad * FMath::Sin(A) + Rnd(-6, 6), Mid.Z + 4}, Size * .55 * (.6 + .8 * H2) * Rnd(.8, 1.2), DeltaSeconds * 2.2, Dens * (Boom->Sim.tone ? 1 : .5), true);
				if (FMath::FRand() < DeltaSeconds * 1.5)      // 貼地：一次排成一長條、同一種灰，疊成連著的薄煙，不是一顆一顆
				{
					const double A2 = Rnd(0, UE_DOUBLE_TWO_PI), R2 = FMath::Sqrt(FMath::FRand()), Dir = Rnd(0, UE_DOUBLE_TWO_PI), Cx = Mid.X + 28 + 95 * R2 * FMath::Cos(A2), Cy = Mid.Y + 8 + 115 * R2 * FMath::Sin(A2);
					for (int32 J = -2; J <= 2; J++) Boom->Sim.Emit(azrw::fx::Smoke, {Cx + J * 18 * FMath::Cos(Dir), Cy + J * 18 * FMath::Sin(Dir), Mid.Z + 12}, {.6 * FMath::Cos(Dir), .6 * FMath::Sin(Dir) + 1.2, Rnd(.1, .5)}, Rnd(12, 18), Rnd(24, 34), Rnd(60, 85), 1, 1, 1, Rnd(.16, .28), .2, .06);
				}
			}
			Boom->Sim.tone = -1;
			Boom->Sim.bld = false;
		}
	}
	DrawChunks();
	// 測試用（只有自己開煙火時）：雲關著錄的時候，雲遮住多少的四張圖只有 4×4，超出去的點讀到 0＝整團被雲擋住。放成畫面大小、清成沒有雲
	if (const IConsoleVariable* Cv = OwnBoom ? IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudPass")) : nullptr; Cv && Cv->GetInt() <= 0 && GEngine && GEngine->GameViewport)
	{
		FVector2D V; GEngine->GameViewport->GetViewportSize(V); static const TCHAR* const RT[4] = {TEXT("Cover"), TEXT("Dist"), TEXT("Cover2"), TEXT("Dist2")};
		for (int32 I = 0; I < 4; I++) if (UTextureRenderTarget2D* T = LoadObject<UTextureRenderTarget2D>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Textures/RT_AzrCloud%s.RT_AzrCloud%s"), RT[I], RT[I])); T && V.X > 0 && (T->SizeX != int32(V.X) || T->SizeY != int32(V.Y)))
		{ T->ResizeTarget(int32(V.X), int32(V.Y)); UKismetRenderingLibrary::ClearRenderTarget2D(this, T, I & 1 ? FLinearColor(1.e9f, 0.f, 0.f, 0.f) : FLinearColor(0.f, 0.f, 0.f, 1.f)); }
	}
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
	if (!AAzrStage3Actor::Find(GetWorld())) { bTried = false; return; }      // 離開第三關會整張收掉，再進來要重放
	if (bTried) return;
	bTried = true; if (AAzrStage3Detail* A = GetWorld()->SpawnActor<AAzrStage3Detail>(); A && !A->Build()) A->Destroy();
}
