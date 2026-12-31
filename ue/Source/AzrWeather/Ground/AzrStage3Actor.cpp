#include "AzrStage3Actor.h"
#include "AzrIslandActor.h"
#include "AzrWeatherDirector.h"
#include "Algo/BinarySearch.h"
#include "Async/ParallelFor.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "GameFramework/PlayerController.h"
#include "HAL/IConsoleManager.h"
#include "Kismet/GameplayStatics.h"
#include "Camera/PlayerCameraManager.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/MaterialParameterCollection.h"
#include "Materials/MaterialParameterCollectionInstance.h"
#include "Math/Float16Color.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Misc/Paths.h"
#include "StaticMeshAttributes.h"
#include "StaticMeshResources.h"
#include "UObject/Package.h"
#include "UObject/SavePackage.h"
#include "UObject/UObjectIterator.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrStage3, Log, All);

static TAutoConsoleVariable<FString> CVarS3Hide(TEXT("azr.S3Hide"), TEXT(""), TEXT("第三關：量時間用，不畫哪幾種（G 地面、B 建築、V 高架、U 隧道、F 港口、L 吊車燈、R 街道、K 街道的橋、W 內陸水面、A 機場、S 運動場、T 樹），例如 BV"));

static TAutoConsoleVariable<float> CVarS3PhotoMB(TEXT("azr.S3PhotoMB"), 215.f, TEXT("第三關：1080p 時航照最多佔幾 MB 顯示卡記憶體，解析度高會自動加；0＝不管，照引擎的貼圖池"));
static TAutoConsoleVariable<float> CVarS3Shade(TEXT("azr.S3Shade"), 0.30f, TEXT("第三關白天的影子是受光面的幾成（導演 12-27：平常 30%；日出、黃昏、正午自動乘 2/3 變 20%）"));
static TAutoConsoleVariable<float> CVarS3Near(TEXT("azr.S3Near"), 0.f, TEXT("第三關：只在雲端拍圖用，鏡頭多少公里以外的塊不畫（軟體算圖太慢）；0＝全部都畫"));

namespace
{
	const TCHAR* DataPath = TEXT("/Game/AzrWeather/Stage3/DA_AzrStage3.DA_AzrStage3");
	const TCHAR* HeightFile = TEXT("AzrWeather/Stage3Data/stage3_height.bin");      // Content 底下
	const TCHAR* HeightFarFile = TEXT("AzrWeather/Stage3Data/stage3_height_far.bin");
	const TCHAR* SolidFile = TEXT("AzrWeather/Stage3Data/stage3_solid.bin");
	const TCHAR* TreeFile = TEXT("AzrWeather/Stage3Data/stage3_trees.bin");
	constexpr double TreeChunkM = 1008.0, TreeFarM = 7000.0;
	const TCHAR* RoofFile = TEXT("AzrWeather/Stage3Data/stage3_roofs.bin");
	constexpr double RoofCell = 64.0, RoofUnit = 0.05, Rubble = 0.12, TileM = 4032.0;      // 瓦礫剩 12%：網頁版 DES_RUBBLE
	constexpr int32 StateW = 1024, StateH = 256, NumRegionSlots = 256, Region0 = StateW * StateH - NumRegionSlots;      // 和 AzrStage3.ush 一致
}

UStaticMesh* UAzrStage3Data::ImportMesh(const FString& File, const FString& AssetPath, UMaterialInterface* Material, float FallbackPct)
{
#if WITH_EDITOR
	TArray<uint8> Raw;
	if (!FFileHelper::LoadFileToArray(Raw, *File) || Raw.Num() < 12 || FMemory::Memcmp(Raw.GetData(), "S3M1", 4) != 0) { UE_LOG(LogAzrStage3, Error, TEXT("讀不到或格式不對：%s"), *File); return nullptr; }
	int32 NV = 0, NT = 0; FMemory::Memcpy(&NV, Raw.GetData() + 4, 4); FMemory::Memcpy(&NT, Raw.GetData() + 8, 4);
	if (NV <= 0 || NT <= 0 || int64(Raw.Num()) != 12 + int64(NV) * 52 + int64(NT) * 12) { UE_LOG(LogAzrStage3, Error, TEXT("大小不對：%s"), *File); return nullptr; }
	const FVector3f* P = reinterpret_cast<const FVector3f*>(Raw.GetData() + 12); const FVector3f* N = P + NV;
	const FVector2f* Uv[3]; for (int32 K = 0; K < 3; K++) Uv[K] = reinterpret_cast<const FVector2f*>(N + NV) + int64(NV) * K;
	const uint8* C = reinterpret_cast<const uint8*>(Uv[2] + NV); const uint32* Ix = reinterpret_cast<const uint32*>(C + int64(NV) * 4);

	FMeshDescription MD; FStaticMeshAttributes At(MD); At.Register();
	TVertexAttributesRef<FVector3f> Pos = At.GetVertexPositions();
	TVertexInstanceAttributesRef<FVector3f> Nor = At.GetVertexInstanceNormals(); TVertexInstanceAttributesRef<FVector2f> UV = At.GetVertexInstanceUVs(); TVertexInstanceAttributesRef<FVector4f> Col = At.GetVertexInstanceColors();
	UV.SetNumChannels(3);
	MD.ReserveNewVertices(NV); MD.ReserveNewVertexInstances(NV); MD.ReserveNewTriangles(NT);
	TArray<FVertexInstanceID> Ids; Ids.SetNumUninitialized(NV);
	for (int32 I = 0; I < NV; I++)
	{
		const FVertexID V = MD.CreateVertex(); Pos[V] = P[I];
		const FVertexInstanceID Q = MD.CreateVertexInstance(V); Ids[I] = Q;
		Nor[Q] = N[I]; for (int32 K = 0; K < 3; K++) UV.Set(Q, K, Uv[K][I]);
		const FLinearColor L(FColor(C[I * 4], C[I * 4 + 1], C[I * 4 + 2], C[I * 4 + 3])); Col[Q] = FVector4f(L.R, L.G, L.B, L.A);      // 引擎存檔時再轉回 sRGB，位元組不變
	}
	const FPolygonGroupID G = MD.CreatePolygonGroup();
	At.GetPolygonGroupMaterialSlotNames()[G] = TEXT("S3");
	for (int32 T = 0; T < NT; T++)
	{
		const uint32 A = Ix[T * 3], B = Ix[T * 3 + 1], D = Ix[T * 3 + 2];
		if (A == B || B == D || A == D) continue;
		MD.CreateTriangle(G, {Ids[A], Ids[B], Ids[D]});      // 正面由轉出程式照法線排好（座標換到 UE 是鏡像，順序剛好就是 UE 要的）
	}
	const FString Name = FPackageName::GetShortName(AssetPath);
	UPackage* Pkg = CreatePackage(*AssetPath); Pkg->FullyLoad();
	UStaticMesh* SM = FindObject<UStaticMesh>(Pkg, *Name); if (!SM) SM = NewObject<UStaticMesh>(Pkg, *Name, RF_Public | RF_Standalone);
	SM->GetStaticMaterials().Reset(); SM->GetStaticMaterials().Add(FStaticMaterial(Material, TEXT("S3"), TEXT("S3")));
	FMeshNaniteSettings NS = SM->GetNaniteSettings(); NS.bEnabled = true; NS.FallbackTarget = ENaniteFallbackTarget::PercentTriangles; NS.FallbackPercentTriangles = FMath::Clamp(FallbackPct, 0.f, 1.f); SM->SetNaniteSettings(NS);
	SM->SetNumSourceModels(1);
	FMeshBuildSettings& BS = SM->GetSourceModel(0).BuildSettings;
	BS.bRecomputeNormals = false; BS.bRecomputeTangents = false; BS.bGenerateLightmapUVs = false; BS.bUseFullPrecisionUVs = true; BS.bUseHighPrecisionTangentBasis = false; BS.bRemoveDegenerates = false; BS.DistanceFieldResolutionScale = 0.f;
	UStaticMesh::FBuildMeshDescriptionsParams BP; BP.bBuildSimpleCollision = false; BP.bMarkPackageDirty = false; BP.bFastBuild = false; BP.bCommitMeshDescription = true;
	SM->BuildFromMeshDescriptions({&MD}, BP);
	FSavePackageArgs SA; SA.TopLevelFlags = RF_Public | RF_Standalone;
	if (!UPackage::SavePackage(Pkg, SM, *FPackageName::LongPackageNameToFilename(AssetPath, FPackageName::GetAssetPackageExtension()), SA)) { UE_LOG(LogAzrStage3, Error, TEXT("存檔失敗：%s"), *AssetPath); return nullptr; }
	UE_LOG(LogAzrStage3, Log, TEXT("%s：%d 頂點、%d 三角形、Nanite %d 三角形"), *Name, NV, NT, SM->GetRenderData() ? int32(SM->GetNumNaniteTriangles()) : -1);
	return SM;
#else
	return nullptr;
#endif
}

AAzrStage3Actor::AAzrStage3Actor()
{
	PrimaryActorTick.bCanEverTick = true;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
}

AAzrStage3Actor* AAzrStage3Actor::Find(const UWorld* World)
{
	if (!World) return nullptr;
	TActorIterator<AAzrStage3Actor> It(const_cast<UWorld*>(World));
	return It ? *It : nullptr;
}

AAzrStage3Actor* AAzrStage3Actor::Open(UWorld* World)
{
	if (!World) return nullptr;
	if (AAzrStage3Actor* A = Find(World)) return A;
	for (TActorIterator<AAzrIslandActor> It(World); It; ++It) It->UseMap(3);      // 先把島清空再載城市，兩份不要同時佔顯示卡（演員留著，回第一、二關時再蓋）
	AAzrStage3Actor* A = World->SpawnActor<AAzrStage3Actor>();
	if (!A || !A->Build()) { if (A) A->Destroy(); return nullptr; }
	if (GEngine) GEngine->ForceGarbageCollection(true);      // 下一格就真的把島的貼圖、模型還給顯示卡，不等引擎一分鐘一次的清理
	return A;
}

double (*AAzrStage3Actor::TunnelDepth)(const FVector&) = nullptr;
bool (*AAzrStage3Actor::TunnelAxis)(const FVector&, FVector&, FVector4f&, FVector4f&) = nullptr;
float AAzrStage3Actor::EyeGain = 1.f;
float AAzrStage3Actor::EyeLit = 1.f;

void AAzrStage3Actor::EndPlay(const EEndPlayReason::Type Why)
{
	EyeGain = 1.f;
	if (PoolWas >= 0) { if (IConsoleVariable* const V = IConsoleManager::Get().FindConsoleVariable(TEXT("r.Streaming.PoolSize"))) V->Set(PoolWas, ECVF_SetByGameOverride); PoolWas = -1; }
	if (Why == EEndPlayReason::Destroyed && GEngine) GEngine->ForceGarbageCollection(true);      // 離開第三關：城市也是馬上還
	Super::EndPlay(Why);
}

/** 航照全圖最細 499 MB，鏡頭看得到的只要 194 MB（1080p，沿路線算的最大值）。引擎平常把飛過的也留著，直到貼圖池滿；
    這裡把池縮成「其他貼圖全部最細＋看得到的航照＋一成」：離開視野的先丟，看得到的不會變糊。r.Streaming.DropMips 也能做，但安裝版裡沒有 */
void AAzrStage3Actor::FitPhotoPool()
{
	IConsoleVariable* const V = IConsoleManager::Get().FindConsoleVariable(TEXT("r.Streaming.PoolSize")); const float Want = CVarS3PhotoMB.GetValueOnGameThread(); if (!V || Want <= 0.f) return;
	FVector2D View(1920, 1080); if (GEngine && GEngine->GameViewport) GEngine->GameViewport->GetViewportSize(View);
	double Rest = 0.0; int32 N = 0;
	for (TObjectIterator<UTexture2D> It; It; ++It)
	{
		if (!It->IsStreamable() || !It->GetResource()) continue;
		if (It->GetPathName().StartsWith(TEXT("/Game/AzrWeather/Stage3/Photo"))) { N++; continue; }
		Rest += It->CalcTextureMemorySizeEnum(TMC_AllMipsBiased);
	}
	if (N == 0) return;
	const double Photo = Want * FMath::Clamp(1.0 + (View.Y - 1080.0) / 360.0 * 0.34, 1.0, 2.3);      // 1440p 量到 259 MB
	const int32 Pool = FMath::CeilToInt32(Rest / 1048576.0 + Photo + 8.0);      // 8：引擎自己留的餘裕 5 MB＋一點
	if (PoolWas < 0) PoolWas = V->GetInt();
	if (V->GetInt() != FMath::Min(Pool, PoolWas)) { V->Set(FMath::Min(Pool, PoolWas), ECVF_SetByGameOverride); UE_LOG(LogAzrStage3, Log, TEXT("貼圖池 %d MB：航照 %.0f（%d 張）、其他 %.0f"), V->GetInt(), Photo, N, Rest / 1048576.0); }
}

void AAzrStage3Actor::BeginPlay() { Super::BeginPlay(); }

bool AAzrStage3Actor::Build()
{
	const double T0 = FPlatformTime::Seconds();
	Data = LoadObject<UAzrStage3Data>(nullptr, DataPath);
	if (!Data) { UE_LOG(LogAzrStage3, Error, TEXT("找不到 %s：先跑 ue/Scripts/build_stage3.py"), DataPath); return false; }
	if (!Near.Load(HeightFile) || !Far.Load(HeightFarFile) || !LoadRoofs() || !LoadSolid()) return false;
	LoadTrees();
	BuildShoreTexture();
	int32 Missing = 0;
	for (const FAzrStage3Item& I : Data->Items)
	{
		if (!I.Mesh) { Missing++; continue; }
		UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
		C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(RootComponent); C->SetStaticMesh(I.Mesh); C->SetWorldLocation(I.LocationCm);
		C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetGenerateOverlapEvents(false);
		C->SetCastShadow(I.Kind != TEXT("R") && I.Kind != TEXT("W") && I.Kind != TEXT("A") && I.Kind != TEXT("S"));
		if (I.CullCm > 0.f) C->SetCullDistance(I.CullCm);
		C->bAffectDistanceFieldLighting = false; C->bVisibleInRealTimeSkyCaptures = false; C->bVisibleInRayTracing = false;
		C->ComponentTags.Add(I.Kind);
		C->RegisterComponent();
		Parts.Add(C);
		if (I.Kind == TEXT("B")) CityTile.Add(FIntPoint(FMath::FloorToInt32(I.LocationCm.Y / (TileM * 100.0)), FMath::FloorToInt32(-I.LocationCm.X / (TileM * 100.0))), {C, 0});
	}
	for (int32 B = Roofs.Num() - 1; B >= 0; B--) if (TPair<UStaticMeshComponent*, int32>* T = CityTile.Find(FIntPoint(RoofTile[B * 2], RoofTile[B * 2 + 1]))) T->Value = B - (int32(Roofs[B].Id) - 1);
	if (!Data->CityBroken || !Data->ViaductBroken) UE_LOG(LogAzrStage3, Error, TEXT("沒有打壞用的材質：重跑 build_stage3.py 的 M、D"));
	for (const TCHAR* K : {TEXT("B"), TEXT("V")})
	{
		const TObjectPtr<UStaticMeshComponent>* P = Parts.FindByPredicate([K](const UStaticMeshComponent* C) { return C->ComponentHasTag(K); });
		UMaterialInterface* M = *K == TEXT('B') ? Data->CityBroken : Data->ViaductBroken; if (!P || !M) continue;
		UStaticMeshComponent* W = NewObject<UStaticMeshComponent>(this); W->SetMobility(EComponentMobility::Movable); W->SetStaticMesh((*P)->GetStaticMesh()); W->SetMaterial(0, M); W->PrecachePSOs(); Warm.Add(W);      // 不註冊，不會畫
	}
	for (UMaterialInterface* M : TreeMats)      // 開場附近可能沒有樹（在海上起飛），先把樹的管線編好，第一次飛近才不會卡
	{
		UInstancedStaticMeshComponent* W = NewObject<UInstancedStaticMeshComponent>(this); W->SetMobility(EComponentMobility::Movable); W->SetStaticMesh(TreeMesh); W->SetMaterial(0, M); W->SetCastShadow(false); W->PrecachePSOs(); Warm.Add(W);
	}
	if (Missing) UE_LOG(LogAzrStage3, Error, TEXT("有 %d 塊網格不見了"), Missing);
	UE_LOG(LogAzrStage3, Log, TEXT("第三關地圖：%d 塊、%d 棟建築，%.2f 秒"), Parts.Num(), Roofs.Num(), FPlatformTime::Seconds() - T0);
	return true;
}

bool AAzrStage3Actor::FGrid::Load(const TCHAR* File)
{
	const FString Path = FPaths::Combine(FPaths::ProjectContentDir(), File);
	TArray<uint8> Raw;
	// 檔頭：'S3H1'、北邊格數、東邊格數（int32）、起點北、起點東、格距（double，公尺）；接著兩組 int16：高度（0.1 m）、到岸線的距離（m）
	if (!FFileHelper::LoadFileToArray(Raw, *Path) || Raw.Num() < 36 || FMemory::Memcmp(Raw.GetData(), "S3H1", 4) != 0) { UE_LOG(LogAzrStage3, Error, TEXT("讀不到第三關的高度格：%s"), *Path); return false; }
	FMemory::Memcpy(&NN, Raw.GetData() + 4, 4); FMemory::Memcpy(&NE, Raw.GetData() + 8, 4);
	FMemory::Memcpy(&North0, Raw.GetData() + 12, 8); FMemory::Memcpy(&East0, Raw.GetData() + 20, 8); FMemory::Memcpy(&StepM, Raw.GetData() + 28, 8);
	const int64 M = int64(NN) * NE;
	if (NN < 2 || NE < 2 || StepM <= 0 || int64(Raw.Num()) != 36 + M * 4) { UE_LOG(LogAzrStage3, Error, TEXT("第三關的高度格大小不對：%s"), *Path); NN = NE = 0; return false; }
	HeightDm.SetNumUninitialized(M); ShoreM.SetNumUninitialized(M);
	FMemory::Memcpy(HeightDm.GetData(), Raw.GetData() + 36, M * 2); FMemory::Memcpy(ShoreM.GetData(), Raw.GetData() + 36 + M * 2, M * 2);
	return true;
}

bool AAzrStage3Actor::FGrid::At(const TArray<int16>& V, double NorthM, double EastM, double& Out) const
{
	const double X = (NorthM - North0) / StepM, Y = (EastM - East0) / StepM;
	if (NN < 2 || !(X >= 0 && Y >= 0 && X < NN - 1 && Y < NE - 1)) return false;
	const int32 I = int32(X), J = int32(Y);
	auto H = [this, &V](int32 A, int32 B) { return double(V[int64(B) * NN + A]); };
	Out = FMath::Lerp(FMath::Lerp(H(I, J), H(I + 1, J), X - I), FMath::Lerp(H(I, J + 1), H(I + 1, J + 1), X - I), Y - J);
	return true;
}

double AAzrStage3Actor::LandHeightM(double NorthM, double EastM) const
{
	double H = 0.0; if (!Near.At(Near.HeightDm, NorthM, EastM, H)) Far.At(Far.HeightDm, NorthM, EastM, H);
	return FMath::Max(0.0, 0.1 * H);
}

double AAzrStage3Actor::ShoreDistM(double NorthM, double EastM) const
{
	double D = 30000.0; if (!Near.At(Near.ShoreM, NorthM, EastM, D)) Far.At(Far.ShoreM, NorthM, EastM, D);
	return D;
}

bool AAzrStage3Actor::LoadRoofs()
{
	// 格式見 tools/ue/stage3/height.ts 的 saveRoofs
	const FString Path = FPaths::Combine(FPaths::ProjectContentDir(), RoofFile);
	TArray<uint8> Raw; int32 NB = 0, NP = 0;
	if (FFileHelper::LoadFileToArray(Raw, *Path) && Raw.Num() > 12 && FMemory::Memcmp(Raw.GetData(), "S3R2", 4) == 0) { FMemory::Memcpy(&NB, Raw.GetData() + 4, 4); FMemory::Memcpy(&NP, Raw.GetData() + 8, 4); }
	static_assert(sizeof(FRoof) == 24, "屋頂資料的格式");
	if (NB <= 0 || NP <= 0 || int64(Raw.Num()) != 12 + int64(NB) * 30 + int64(NP) * 4) { UE_LOG(LogAzrStage3, Error, TEXT("讀不到第三關的屋頂資料：%s"), *Path); return false; }
	Roofs.SetNumUninitialized(NB); RoofPts.SetNumUninitialized(NP * 2); RoofTile.SetNumUninitialized(NB * 2); RoofWeb.SetNumUninitialized(NB);
	if (NB > Region0) { UE_LOG(LogAzrStage3, Error, TEXT("建築 %d 棟，狀態貼圖放不下"), NB); return false; }
	FMemory::Memcpy(Roofs.GetData(), Raw.GetData() + 12, int64(NB) * 24); FMemory::Memcpy(RoofPts.GetData(), Raw.GetData() + 12 + int64(NB) * 24, int64(NP) * 4); FMemory::Memcpy(RoofTile.GetData(), Raw.GetData() + 12 + int64(NB) * 24 + int64(NP) * 4, int64(NB) * 2);
	FMemory::Memcpy(RoofWeb.GetData(), Raw.GetData() + 12 + int64(NB) * 26 + int64(NP) * 4, int64(NB) * 4);
	const double North0 = Near.North0, East0 = Near.East0; RoofCN = FMath::CeilToInt32(Near.NN * Near.StepM / RoofCell); RoofCE = FMath::CeilToInt32(Near.NE * Near.StepM / RoofCell);
	RoofCells.SetNumZeroed(RoofCN * RoofCE + 1);
	auto Each = [this, North0, East0](auto&& Fn)
	{
		for (int32 B = 0; B < Roofs.Num(); B++)
		{
			const FRoof& R = Roofs[B]; uint16 U = 0, V = 0; for (int32 K = 0; K < R.Num; K++) { U = FMath::Max(U, RoofPts[(R.First + K) * 2]); V = FMath::Max(V, RoofPts[(R.First + K) * 2 + 1]); }
			const int32 I0 = FMath::Clamp(int32((R.N0 - North0) / RoofCell), 0, RoofCN - 1), I1 = FMath::Clamp(int32((R.N0 + U * RoofUnit - North0) / RoofCell), 0, RoofCN - 1), J0 = FMath::Clamp(int32((R.E0 - East0) / RoofCell), 0, RoofCE - 1), J1 = FMath::Clamp(int32((R.E0 + V * RoofUnit - East0) / RoofCell), 0, RoofCE - 1);
			for (int32 J = J0; J <= J1; J++) for (int32 I = I0; I <= I1; I++) Fn(J * RoofCN + I, B);
		}
	};
	Each([this](int32 C, int32) { RoofCells[C + 1]++; });
	for (int32 C = 0; C < RoofCN * RoofCE; C++) RoofCells[C + 1] += RoofCells[C];
	RoofIdx.SetNumUninitialized(RoofCells.Last()); TArray<int32> At(RoofCells);
	Each([this, &At](int32 C, int32 B) { RoofIdx[At[C]++] = B; });
	return true;
}

double AAzrStage3Actor::RoofHeightM(double NorthM, double EastM, int32* OutBuilding) const
{
	const int32 I = FMath::FloorToInt32((NorthM - Near.North0) / RoofCell), J = FMath::FloorToInt32((EastM - Near.East0) / RoofCell); double Best = 0.0;
	if (I < 0 || J < 0 || I >= RoofCN || J >= RoofCE) return 0.0;
	for (int32 Q = RoofCells[J * RoofCN + I]; Q < RoofCells[J * RoofCN + I + 1]; Q++)
	{
		const int32 B = RoofIdx[Q]; const FRoof& R = Roofs[B];
		const double Top = State.Num() ? R.Base + (R.Top - R.Base) * (1.0 - (1.0 - Rubble) * State[B * 2] / 255.0) : R.Top; if (Top <= Best) continue;
		const double X = (NorthM - R.N0) / RoofUnit, Y = (EastM - R.E0) / RoofUnit; bool bIn = false;
		for (int32 K = 0, L = R.Num - 1; K < R.Num; L = K++)
		{
			const double Xi = RoofPts[(R.First + K) * 2], Yi = RoofPts[(R.First + K) * 2 + 1], Xj = RoofPts[(R.First + L) * 2], Yj = RoofPts[(R.First + L) * 2 + 1];
			if ((Yi > Y) != (Yj > Y) && X < (Xj - Xi) * (Y - Yi) / (Yj - Yi) + Xi) bIn = !bIn;
		}
		if (!bIn) continue;
		Best = Top; if (OutBuilding) *OutBuilding = B;
	}
	return Best;
}

bool AAzrStage3Actor::GetBuilding(int32 B, FAzrS3Building& Out) const
{
	if (!Roofs.IsValidIndex(B)) return false;
	const FRoof& R = Roofs[B]; Out.BaseM = R.Base; Out.TopM = R.Top; Out.WebIndex = RoofWeb[B]; Out.Outline.SetNumUninitialized(R.Num);
	for (int32 K = 0; K < R.Num; K++) Out.Outline[K] = FVector2D(R.N0 + RoofPts[(R.First + K) * 2] * RoofUnit, R.E0 + RoofPts[(R.First + K) * 2 + 1] * RoofUnit);
	return true;
}

void AAzrStage3Actor::BuildingsNear(double NorthM, double EastM, double RadiusM, TArray<int32>& Out) const
{
	Out.Reset(); if (RoofCN <= 0) return;
	const int32 I0 = FMath::Max(0, FMath::FloorToInt32((NorthM - RadiusM - Near.North0) / RoofCell)), I1 = FMath::Min(RoofCN - 1, FMath::FloorToInt32((NorthM + RadiusM - Near.North0) / RoofCell)), J0 = FMath::Max(0, FMath::FloorToInt32((EastM - RadiusM - Near.East0) / RoofCell)), J1 = FMath::Min(RoofCE - 1, FMath::FloorToInt32((EastM + RadiusM - Near.East0) / RoofCell));
	for (int32 J = J0; J <= J1; J++) for (int32 I = I0; I <= I1; I++) for (int32 Q = RoofCells[J * RoofCN + I]; Q < RoofCells[J * RoofCN + I + 1]; Q++) Out.Add(RoofIdx[Q]);
	Out.Sort(); int32 W = 0, Last = -1;
	for (int32 K = 0; K < Out.Num(); K++)
	{
		const int32 B = Out[K]; if (B == Last) continue;
		Last = B;
		const FRoof& R = Roofs[B]; double U = 0, V = 0; for (int32 P = 0; P < R.Num; P++) { U = FMath::Max(U, double(RoofPts[(R.First + P) * 2])); V = FMath::Max(V, double(RoofPts[(R.First + P) * 2 + 1])); }
		const double DN = NorthM - FMath::Clamp(NorthM, double(R.N0), R.N0 + U * RoofUnit), DE = EastM - FMath::Clamp(EastM, double(R.E0), R.E0 + V * RoofUnit);
		if (DN * DN + DE * DE <= RadiusM * RadiusM) Out[W++] = B;
	}
	Out.SetNum(W);
}

bool AAzrStage3Actor::LoadSolid()
{
	// 格式見 tools/ue/stage3/solid.ts
	const FString Path = FPaths::Combine(FPaths::ProjectContentDir(), SolidFile);
	TArray<uint8> Raw; int32 NS = 0, NR = 0; static_assert(sizeof(FSpan) == 8, "碰撞資料的格式");
	if (!FFileHelper::LoadFileToArray(Raw, *Path) || Raw.Num() < 44 || FMemory::Memcmp(Raw.GetData(), "S3C1", 4) != 0) { UE_LOG(LogAzrStage3, Error, TEXT("讀不到第三關高架和橋的碰撞：%s"), *Path); return false; }
	const uint8* P = Raw.GetData(); FMemory::Memcpy(&SolidX0, P + 4, 8); FMemory::Memcpy(&SolidZ0, P + 12, 8); FMemory::Memcpy(&SolidStep, P + 20, 8);
	FMemory::Memcpy(&SolidW, P + 28, 4); FMemory::Memcpy(&SolidH, P + 32, 4); FMemory::Memcpy(&NS, P + 36, 4); FMemory::Memcpy(&NR, P + 40, 4);
	if (NS < 0 || NR < 0 || NR > NumRegionSlots || SolidH <= 0 || SolidStep <= 0 || int64(Raw.Num()) != 44 + int64(NR) * 64 + (int64(SolidH) + 1) * 4 + int64(NS) * 8) { UE_LOG(LogAzrStage3, Error, TEXT("第三關高架和橋的碰撞大小不對：%s"), *Path); SolidH = 0; return false; }
	P += 44;
	for (int32 I = 0; I < NR; I++, P += 64)
	{
		float V[10]; FMemory::Memcpy(V, P + 24, 40); FAzrS3Region& R = Regions.AddDefaulted_GetRef(); R.Name = FString(ANSI_TO_TCHAR(reinterpret_cast<const ANSICHAR*>(P)));
		R.BoxNE = FBox2D(FVector2D(-V[3], V[0]), FVector2D(-V[1], V[2])); R.FloorM = V[4]; R.TopM = V[5]; R.Missiles = V[6]; R.CenterNE = FVector2D(-V[8], V[7]); R.RadiusM = V[9]; R.bBridge = R.Name.Contains(TEXT(":"));
	}
	SpanRow.SetNumUninitialized(SolidH + 1); FMemory::Memcpy(SpanRow.GetData(), P, (int64(SolidH) + 1) * 4); P += (int64(SolidH) + 1) * 4;
	Spans.SetNumUninitialized(NS); FMemory::Memcpy(Spans.GetData(), P, int64(NS) * 8);
	return true;
}

double AAzrStage3Actor::StructTopM(double NorthM, double UpM, double EastM, int32* OutRegion) const
{
	const double X = (EastM - SolidX0) / SolidStep, Z = (-NorthM - SolidZ0) / SolidStep;
	if (OutRegion) *OutRegion = -1;
	if (SolidH <= 0 || !(X >= 0 && Z >= 0 && X < SolidW && Z < SolidH)) return 0.0;
	const int32 J = int32(Z), Lo = SpanRow[J], Hi = SpanRow[J + 1]; const uint16 I = uint16(X); double Best = 0.0;
	for (int32 K = Lo + Algo::LowerBoundBy(MakeArrayView(Spans.GetData() + Lo, Hi - Lo), I, &FSpan::Col); K < Hi && Spans[K].Col == I; K++)
	{
		const FSpan& S = Spans[K]; double Top = S.Top * 0.1, Bot = S.Bot * 0.1; const int32 R = int32(S.Region) - 1;
		if (R >= 0 && State.Num())
		{
			const double Fallen = State[(Region0 + R) * 2] / 255.0;
			if (Fallen > 0.0) { if (Regions[R].bBridge) continue; Top = Regions[R].FloorM + (Top - Regions[R].FloorM) * (1.0 - (1.0 - Rubble) * Fallen); Bot = FMath::Min(Bot, Regions[R].FloorM); }
		}
		if (UpM < Bot - 1.5 || Top <= Best) continue;      // 比最低點再低 1.5 m 就不算撞（網頁版 MeshCollider）
		Best = Top; if (OutRegion) *OutRegion = R;
	}
	return Best;
}

bool AAzrStage3Actor::InRegion(int32 Region, double NorthM, double EastM) const
{
	const double X = (EastM - SolidX0) / SolidStep, Z = (-NorthM - SolidZ0) / SolidStep; if (SolidH <= 0 || !(X >= 0 && Z >= 0 && X < SolidW && Z < SolidH)) return false;
	const int32 J = int32(Z), Lo = SpanRow[J], Hi = SpanRow[J + 1]; const uint16 I = uint16(X);
	for (int32 K = Lo + Algo::LowerBoundBy(MakeArrayView(Spans.GetData() + Lo, Hi - Lo), I, &FSpan::Col); K < Hi && Spans[K].Col == I; K++) if (int32(Spans[K].Region) - 1 == Region) return true;
	return false;
}

void AAzrStage3Actor::SetState(int32 Slot, float Fallen, float Scorch, UStaticMeshComponent* Part, int32 Base)
{
	if (State.Num() == 0) State.SetNumZeroed(StateW * StateH * 2);
	if (!StateTexture)
	{
		StateTexture = UTexture2D::CreateTransient(StateW, StateH, PF_R8G8, TEXT("AzrStage3State"));
		if (!StateTexture) return;
		StateTexture->SRGB = false; StateTexture->Filter = TF_Nearest; StateTexture->NeverStream = true;
		FTexture2DMipMap& Mip = StateTexture->GetPlatformData()->Mips[0]; FMemory::Memzero(Mip.BulkData.Lock(LOCK_READ_WRITE), State.Num()); Mip.BulkData.Unlock(); StateTexture->UpdateResource();
	}
	const uint8 A = uint8(FMath::RoundToInt32(FMath::Clamp(Fallen, 0.f, 1.f) * 255.f)), B = uint8(FMath::RoundToInt32(FMath::Clamp(Scorch, 0.f, 1.f) * 255.f));
	if (State[Slot * 2] != A || State[Slot * 2 + 1] != B) { State[Slot * 2] = A; State[Slot * 2 + 1] = B; DirtyLo = FMath::Min(DirtyLo, Slot / StateW); DirtyHi = FMath::Max(DirtyHi, Slot / StateW); }
	if (Part && !Broken.Contains(Part))
	{
		UMaterialInterface* Src = Part->ComponentHasTag(TEXT("B")) ? Data->CityBroken : Data->ViaductBroken;
		UMaterialInstanceDynamic* M = Src ? UMaterialInstanceDynamic::Create(Src, this) : nullptr; if (!M) return;
		M->SetTextureParameterValue(TEXT("State"), StateTexture); M->SetScalarParameterValue(TEXT("StateBase"), float(Base));
		Broken.Add(Part, M); Part->SetMaterial(0, M);
	}
}

void AAzrStage3Actor::SetBuildingState(int32 B, float Fallen, float Scorch)
{
	if (!Roofs.IsValidIndex(B)) return;
	const TPair<UStaticMeshComponent*, int32>* T = CityTile.Find(FIntPoint(RoofTile[B * 2], RoofTile[B * 2 + 1]));
	SetState(B, Fallen, Scorch, T ? T->Key : nullptr, T ? T->Value : 0);
}

void AAzrStage3Actor::SetRegionState(int32 R, float Fallen, float Scorch)
{
	if (!Regions.IsValidIndex(R)) return;
	const FBox2D Box = Regions[R].BoxNE.ExpandBy(Regions[R].bBridge ? 1000.0 : 0.0);      // 鋼索整組在同一塊，離橋段可以到 1 km
	SetState(Region0 + R, Fallen, Scorch, nullptr, 0);
	for (UStaticMeshComponent* C : Parts)
	{
		if (!C || !C->ComponentHasTag(TEXT("V")) || Broken.Contains(C)) continue;
		const FBox W = C->Bounds.GetBox(); if (Box.Intersect(FBox2D(FVector2D(W.Min) * 0.01, FVector2D(W.Max) * 0.01))) SetState(Region0 + R, Fallen, Scorch, C, 0);
	}
}

void AAzrStage3Actor::ResetDamage()
{
	if (State.Num() == 0) return;
	FMemory::Memzero(State.GetData(), State.Num()); DirtyLo = 0; DirtyHi = StateH - 1; FlushState();
	for (auto& P : Broken) if (P.Key) P.Key->SetMaterial(0, nullptr);      // 拿掉蓋上去的，回到網格自己的材質
	Broken.Reset();
}

void AAzrStage3Actor::FlushState()
{
	if (DirtyHi < DirtyLo || !StateTexture) return;
	const int32 Rows = DirtyHi - DirtyLo + 1; const uint32 Pitch = StateW * 2;
	uint8* Copy = static_cast<uint8*>(FMemory::Malloc(int64(Rows) * Pitch)); FMemory::Memcpy(Copy, State.GetData() + int64(DirtyLo) * Pitch, int64(Rows) * Pitch);
	FUpdateTextureRegion2D* Rg = new FUpdateTextureRegion2D(0, DirtyLo, 0, 0, StateW, Rows);
	StateTexture->UpdateTextureRegions(0, 1, Rg, Pitch, 2, Copy, [](uint8* D, const FUpdateTextureRegion2D* Q) { FMemory::Free(D); delete Q; });
	DirtyLo = MAX_int32; DirtyHi = -1;
}

void AAzrStage3Actor::BuildShoreTexture()
{
	// 海面要的岸邊距離場，格式和第一關的島一樣：離岸距離 m（陸上為負）、水深 m、離岸方向 X、Y；i 沿北、j 沿東
	constexpr int32 R = 2048;
	const FGrid& G = Near; const double Size = FMath::Max(G.NN, G.NE) * G.StepM, X0 = G.North0 + 0.5 * (G.NN * G.StepM - Size), Y0 = G.East0 + 0.5 * (G.NE * G.StepM - Size);
	UTexture2D* T = UTexture2D::CreateTransient(R, R, PF_FloatRGBA, TEXT("AzrShoreField3"));
	if (!T || !T->GetPlatformData() || T->GetPlatformData()->Mips.Num() == 0) { UE_LOG(LogAzrStage3, Error, TEXT("建不出第三關的岸邊距離場")); return; }
	T->SRGB = false; T->Filter = TF_Bilinear; T->AddressX = TA_Clamp; T->AddressY = TA_Clamp; T->CompressionSettings = TC_HDR; T->NeverStream = true;
	FTexture2DMipMap& Mip = T->GetPlatformData()->Mips[0];
	FFloat16Color* Px = static_cast<FFloat16Color*>(Mip.BulkData.Lock(LOCK_READ_WRITE));
	auto D = [this](double N, double E) { return ShoreDistM(N, E); };
	ParallelFor(R, [&](int32 J)
	{
		const double Cell = Size / R;
		for (int32 I = 0; I < R; I++)
		{
			const double N = X0 + (I + 0.5) * Cell, E = Y0 + (J + 0.5) * Cell, S = D(N, E);
			const FVector2D Dir = FVector2D(D(N + Cell, E) - D(N - Cell, E), D(N, E + Cell) - D(N, E - Cell)).GetSafeNormal();
			Px[int64(J) * R + I] = FFloat16Color(FLinearColor(float(S), float(FMath::Clamp(S * 0.08, 0.0, 60.0)), float(Dir.X), float(Dir.Y)));      // 水深：網頁版沒有海底資料，照離岸距離推【提案】
		}
	});
	Mip.BulkData.Unlock(); T->UpdateResource();
	ShoreTexture = T; ShoreBoxCm = FVector4(X0 * 100.0, Y0 * 100.0, Size * 100.0, 1.0);
}

void AAzrStage3Actor::LoadTrees()
{
	// 格式見 tools/ue/stage3/trees.ts。缺檔、缺樹圖片只是沒有樹，地圖照開
	const FString Path = FPaths::Combine(FPaths::ProjectContentDir(), TreeFile); TArray<uint8> Raw; int32 N = 0; static_assert(sizeof(FTree) == 8, "樹資料的格式");
	if (FFileHelper::LoadFileToArray(Raw, *Path) && Raw.Num() > 24 && FMemory::Memcmp(Raw.GetData(), "S3T1", 4) == 0)
	{
		const uint8* P = Raw.GetData(); FMemory::Memcpy(&TreeI0, P + 4, 4); FMemory::Memcpy(&TreeJ0, P + 8, 4); FMemory::Memcpy(&TreeW, P + 12, 4); FMemory::Memcpy(&TreeH, P + 16, 4); FMemory::Memcpy(&N, P + 20, 4);
	}
	if (N <= 0 || TreeW <= 0 || TreeH <= 0 || int64(Raw.Num()) != 24 + (int64(TreeW) * TreeH + 1) * 4 + int64(N) * 8) { UE_LOG(LogAzrStage3, Error, TEXT("讀不到第三關的樹：%s"), *Path); TreeW = TreeH = 0; return; }
	TreeMesh = LoadObject<UStaticMesh>(nullptr, TEXT("/Game/AzrWeather/Meshes/SM_AzrGroveCard.SM_AzrGroveCard"), nullptr, LOAD_Quiet | LOAD_NoWarn);
	for (const TCHAR* K : {TEXT("A"), TEXT("B"), TEXT("C"), TEXT("D"), TEXT("E")}) if (UMaterialInterface* M = LoadObject<UMaterialInterface>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Materials/M_S3GroveCard_%s.M_S3GroveCard_%s"), K, K), nullptr, LOAD_Quiet | LOAD_NoWarn)) TreeMats.Add(M);
	if (!TreeMesh || TreeMats.Num() < 5) { UE_LOG(LogAzrStage3, Error, TEXT("缺樹的圖片（SM_AzrGroveCard、M_S3GroveCard 的五個實例）：第三關不種樹。先跑 tools/ue/canopy_bake.py 和 build_island_real.py（AZR_ISLE_ONLY=stage3）")); TreeW = TreeH = 0; return; }
	const int64 Cells = int64(TreeW) * TreeH + 1; TreeCells.SetNumUninitialized(Cells); FMemory::Memcpy(TreeCells.GetData(), Raw.GetData() + 24, Cells * 4);
	Trees.SetNumUninitialized(N); FMemory::Memcpy(Trees.GetData(), Raw.GetData() + 24 + Cells * 4, int64(N) * 8);
}

void AAzrStage3Actor::BuildTreeChunk(int32 Cell)
{
	FTreeChunk& Q = TreeChunks.Add(Cell); const double E0 = (TreeI0 + Cell % TreeW) * TreeChunkM, Z0 = (TreeJ0 + Cell / TreeW) * TreeChunkM; TArray<FTransform> Rows[5];
	for (int32 K = TreeCells[Cell]; K < TreeCells[Cell + 1]; K++)
	{
		const FTree& T = Trees[K]; const int32 Kind = FMath::Min(T.Kind & 7, 4);
		Rows[Kind].Emplace(FQuat(FVector::UpVector, (T.Kind >> 3) * UE_TWO_PI / 32.0), FVector(-(Z0 + T.South / 64.0), E0 + T.East / 64.0, T.Dm * 0.1) * 100.0, FVector(T.Size * 0.01));
	}
	for (int32 K = 0; K < 5; K++)
	{
		if (Rows[K].Num() == 0) continue;
		UInstancedStaticMeshComponent* C = TreePool.Num() ? TreePool.Pop(EAllowShrinking::No).Get() : nullptr;
		if (!C)
		{
			C = NewObject<UInstancedStaticMeshComponent>(this); C->SetStaticMesh(TreeMesh); C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(RootComponent); C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
			C->SetCullDistances(550000, 700000); C->SetCastShadow(false);      // 和第一關的島一樣，樹圖片不投影子
			C->bAffectDistanceFieldLighting = false; C->bAffectDynamicIndirectLighting = false; C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bVisibleInRayTracing = false;
			C->RegisterComponent();
		}
		C->SetMaterial(0, TreeMats[K]); C->AddInstances(Rows[K], false, true, false); C->SetVisibility(true); Q.Parts.Add(C);
	}
}

void AAzrStage3Actor::UpdateTrees(const FVector& EyeCm, bool bAll)
{
	if (TreeW <= 0) return;
	const double E = EyeCm.Y * 0.01, Z = -EyeCm.X * 0.01, Up = EyeCm.Z * 0.01;
	auto Dist = [&](int32 C) { const double X0 = (TreeI0 + C % TreeW) * TreeChunkM, Y0 = (TreeJ0 + C / TreeW) * TreeChunkM; return FMath::Sqrt(FMath::Square(E - FMath::Clamp(E, X0, X0 + TreeChunkM)) + FMath::Square(Z - FMath::Clamp(Z, Y0, Y0 + TreeChunkM)) + FMath::Square(FMath::Max(0.0, Up - 1200.0))); };
	for (auto It = TreeChunks.CreateIterator(); It; ++It)
		if (Dist(It.Key()) > TreeFarM + 800.0)
		{
			for (TWeakObjectPtr<UInstancedStaticMeshComponent>& P : It.Value().Parts) if (P.IsValid()) { P->ClearInstances(); P->SetVisibility(false); TreePool.Add(P.Get()); }
			It.RemoveCurrent(); break;      // 一格拆一塊
		}
	const int32 I0 = FMath::Max(0, FMath::FloorToInt32((E - TreeFarM) / TreeChunkM) - TreeI0), I1 = FMath::Min(TreeW - 1, FMath::FloorToInt32((E + TreeFarM) / TreeChunkM) - TreeI0), J0 = FMath::Max(0, FMath::FloorToInt32((Z - TreeFarM) / TreeChunkM) - TreeJ0), J1 = FMath::Min(TreeH - 1, FMath::FloorToInt32((Z + TreeFarM) / TreeChunkM) - TreeJ0);
	int32 Best = -1; double Near1 = TreeFarM;
	for (int32 J = J0; J <= J1; J++) for (int32 I = I0; I <= I1; I++)
	{
		const int32 C = J * TreeW + I; if (TreeChunks.Contains(C)) continue;
		const double D = Dist(C); if (D >= TreeFarM) continue;
		if (bAll) BuildTreeChunk(C); else if (D < Near1) { Near1 = D; Best = C; }
	}
	if (Best >= 0) BuildTreeChunk(Best);
	if (bAll) { int32 N = 0, P = 0; for (const auto& Q : TreeChunks) { N += TreeCells[Q.Key + 1] - TreeCells[Q.Key]; P += Q.Value.Parts.Num(); } UE_LOG(LogAzrStage3, Log, TEXT("第三關的樹：全部 %d 叢，鏡頭附近先建 %d 塊、%d 叢、%d 份元件"), Trees.Num(), TreeChunks.Num(), N, P); }
}

void AAzrStage3Actor::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	FlushState(); if ((PoolWait -= DeltaSeconds) <= 0.f) { PoolWait = 5.f; FitPhotoPool(); }
	const AAzrWeatherDirector* W = AAzrWeatherDirector::Find(GetWorld());
	double Night = 0.0;
	if (Data && Data->Params && W)
	{
		// 夜裡熄燈照導演 12-20 的時間（網頁版 d03BldLightsForHour、d03LampForHour）：郊區 21:00～24:00、城市 22:30～02:30，路燈 18:00～06:00
		const double H = FMath::Fmod(FMath::Fmod(double(W->Target()[azrw::P::TimeHour]), 24.0) + 24.0, 24.0);
		auto K = [](double T, double A, double L) { return FMath::Clamp(1.0 - (T - A) / L, 0.0, 1.0); };
		const double Sub = H >= 21 ? K(H, 21, 3) : H < 12 ? 0 : 1, City = H >= 22.5 ? K(H, 22.5, 4) : H < 2.5 ? K(H + 24, 22.5, 4) : H < 12 ? 0 : 1;
		const double Lamp = FMath::Max(FMath::Clamp((H - 17.75) / 0.5, 0.0, 1.0), FMath::Clamp((6.25 - H) / 0.5, 0.0, 1.0));
		// 影子是受光面的幾成：導演 12-27「現在30%的亮度」，日出、黃昏、正午「最黑用20%」；太陽高度怎麼換和第一關的島同一條（ShadowFill）
		const double Top = azrw::SunMaxElevation(azrw::JulianDayUT(azrw::ToSkyTime(W->Applied())), azrw::ToGeo(W->Applied())), Shade = CVarS3Shade.GetValueOnGameThread() * azrw::ShadowFill(W->GetSun().elevationDeg, Top, 2.0 / 3.0, 2.0 / 3.0);
		if (UMaterialParameterCollectionInstance* I = GetWorld()->GetParameterCollectionInstance(Data->Params)) I->SetVectorParameterValue(TEXT("S3Lights"), FLinearColor(float(Sub), float(City), float(Lamp), float(Shade)));
		Night = Lamp; LampNow = float(Lamp);
	}
	double Gain = 1.0, Seen = 0.0;
	if (const APlayerCameraManager* Cam = TunnelDepth ? UGameplayStatics::GetPlayerCameraManager(this, 0) : nullptr)
		if (const double In = TunnelDepth(Cam->GetCameraLocation()); In > 0.0) { Gain += 0.8 * FMath::SmoothStep(15.0, 185.0, In) * (1.0 - 0.85 * Night); Seen = FMath::SmoothStep(0.0, 80.0, In); }
	EyeGain += float(Gain - EyeGain) * (1.f - FMath::Exp(-FMath::Min(DeltaSeconds, 0.25f) / (Gain > EyeGain ? 1.2f : 0.4f)));
	// 白天站在外面看隧道裡是暗的（導演 12-30 的照片：北側洞裡畫面亮度約 8／255、南側約 57）；進洞後跟著眼睛適應變亮，但停在 0.50，洞裡要比洞外的大太陽暗；夜裡不變。0.10、0.50【提案】
	EyeSeen += float(Seen - EyeSeen) * (1.f - FMath::Exp(-FMath::Min(DeltaSeconds, 0.25f) / 0.35f));
	EyeLit = FMath::Lerp(FMath::Lerp(0.10f, 0.50f, EyeSeen), 1.f, float(Night));      // 牆面和機身用同一個，一起暗、一起亮
	if (Data && Data->Params) if (UMaterialParameterCollectionInstance* I = GetWorld()->GetParameterCollectionInstance(Data->Params)) I->SetVectorParameterValue(TEXT("S3Eye"), FLinearColor(EyeLit, 0.f, 0.f, 0.f));
	const FString Hide = CVarS3Hide.GetValueOnGameThread(); const double NearCm = CVarS3Near.GetValueOnGameThread() * 1e5;
	const APlayerController* PC = GetWorld()->GetFirstPlayerController(); FVector Eye = FVector::ZeroVector; FRotator Rot; if (PC) PC->GetPlayerViewPoint(Eye, Rot);
	if (PC) { UpdateTrees(Hide.Contains(TEXT("T"), ESearchCase::CaseSensitive) ? FVector(0, 0, 1e12) : Eye, bTreesFirst); bTreesFirst = false; }
	for (UStaticMeshComponent* C : Parts) if (C && C->ComponentTags.Num()) C->SetVisibility(!Hide.Contains(C->ComponentTags[0].ToString(), ESearchCase::CaseSensitive) && (!PC || NearCm <= 0 || C->Bounds.GetBox().ComputeSquaredDistanceToPoint(Eye) < NearCm * NearCm));
}

void UAzrStage3Subsystem::OnWorldBeginPlay(UWorld& World)
{
	Super::OnWorldBeginPlay(World);
	if (World.IsGameWorld() && FParse::Param(FCommandLine::Get(), TEXT("AzrStage3"))) AAzrStage3Actor::Open(&World);
}

// 測試用。azr.S3Break 北 東 半徑 倒幾成 燒黑幾成：打壞範圍內的建築、橋段；azr.S3Probe 北 高 東：印出這一點的地面、屋頂、結構物
static FAutoConsoleCommandWithWorldAndArgs GS3Break(TEXT("azr.S3Break"), TEXT("第三關測試：打壞一圈。北 東 半徑（公尺） 倒幾成 燒黑幾成（0～1）"), FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>& A, UWorld* W)
{
	AAzrStage3Actor* S = AAzrStage3Actor::Find(W); if (!S || A.Num() < 5) return;
	const double N = FCString::Atod(*A[0]), E = FCString::Atod(*A[1]), R = FCString::Atod(*A[2]); const float K = FCString::Atof(*A[3]), C = FCString::Atof(*A[4]);
	const double T0 = FPlatformTime::Seconds(); TArray<int32> B; S->BuildingsNear(N, E, R, B); for (int32 I : B) S->SetBuildingState(I, K, C);
	int32 Q = 0; for (int32 I = 0; I < S->GetRegions().Num(); I++) if (FVector2D::Distance(S->GetRegions()[I].CenterNE, FVector2D(N, E)) < R) { S->SetRegionState(I, K, C); Q++; }
	UE_LOG(LogAzrStage3, Log, TEXT("測試打壞：%d 棟、%d 區，%.2f 毫秒"), B.Num(), Q, (FPlatformTime::Seconds() - T0) * 1000.0);
}));
static FAutoConsoleCommandWithWorldAndArgs GS3Probe(TEXT("azr.S3Probe"), TEXT("第三關測試：這一點的高度。北 高 東（公尺）"), FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>& A, UWorld* W)
{
	const AAzrStage3Actor* S = AAzrStage3Actor::Find(W); if (!S || A.Num() < 3) return;
	const double N = FCString::Atod(*A[0]), U = FCString::Atod(*A[1]), E = FCString::Atod(*A[2]); int32 B = -1, R = -1; const double Roof = S->RoofHeightM(N, E, &B), Top = S->StructTopM(N, U, E, &R); FAzrS3Building Q; S->GetBuilding(B, Q);
	UE_LOG(LogAzrStage3, Log, TEXT("探點 %.1f %.1f %.1f：地面 %.2f、離岸 %.1f、屋頂 %.2f（第 %d 棟，網頁版 %d）、結構物 %.2f（區 %d）"), N, U, E, S->LandHeightM(N, E), S->ShoreDistM(N, E), Roof, B, Q.WebIndex, Top, R);
}));
