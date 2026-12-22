// 見 AzrIslandActor.h。未實測（盲寫，ROG 整批編譯）。
#include "AzrIslandActor.h"
#include "Camera/PlayerCameraManager.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Engine/Engine.h"
#include "HAL/PlatformTime.h"
#include "Kismet/GameplayStatics.h"
#include "Materials/Material.h"
#include "Materials/MaterialInterface.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "ProceduralMeshComponent.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrIsland, Log, All);

namespace
{
	const TCHAR* DefaultTerrainMaterial = TEXT("/Game/AzrWeather/Materials/M_AzrIslandTerrain.M_AzrIslandTerrain");

	/** 鏡頭位置、水平視角（度）、畫面寬（像素） */
	bool GetViewInfo(const UWorld* World, FVector& OutLoc, float& OutFovDeg, float& OutWidthPx)
	{
		OutFovDeg = 90.f; OutWidthPx = 1920.f;
		APlayerCameraManager* Cam = World ? UGameplayStatics::GetPlayerCameraManager(World, 0) : nullptr;
		if (!Cam) return false;
		OutLoc = Cam->GetCameraLocation();
		OutFovDeg = Cam->GetFOVAngle();
		if (World->GetGameViewport())
		{
			FVector2D Size(0, 0);
			World->GetGameViewport()->GetViewportSize(Size);
			if (Size.X > 1) OutWidthPx = float(Size.X);
		}
		return true;
	}
}

AAzrIslandActor::AAzrIslandActor()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.bStartWithTickEnabled = true;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
}

void AAzrIslandActor::BeginPlay()
{
	Super::BeginPlay();
	RebuildIsland();      // 讀取時全部建好（含每一層精細度），之後只切換顯示
}

void AAzrIslandActor::ClearTiles()
{
	for (UProceduralMeshComponent* C : TileComponents) if (C) C->DestroyComponent();
	TileComponents.Reset();
	TileStates.Reset();
}

bool AAzrIslandActor::RebuildIsland()
{
	const double T0 = FPlatformTime::Seconds();
	ClearTiles();
	BuildReport.Reset();
	FString Path = IslandsBinPath;
	if (FPaths::IsRelative(Path)) Path = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir(), Path);
	TArray<uint8> BinBytes;      // 解碼成 float 之後就不需要了
	if (!FFileHelper::LoadFileToArray(BinBytes, *Path))
	{
		BuildReport = FString::Printf(TEXT("讀不到高度圖檔：%s"), *Path);
		UE_LOG(LogAzrIsland, Error, TEXT("%s"), *BuildReport);
		return false;
	}
	Heights = MakeShared<azr::ground::Heightfield>();
	std::string Err;
	if (!Heights->Load(BinBytes.GetData(), size_t(BinBytes.Num()), &Err))
	{
		BuildReport = FString::Printf(TEXT("高度圖檔格式不對：%s（%s）"), UTF8_TO_TCHAR(Err.c_str()), *Path);
		UE_LOG(LogAzrIsland, Error, TEXT("%s"), *BuildReport);
		Heights.Reset();
		return false;
	}

	azr::ground::TerrainBuildParams P;
	P.island = IslandIndex < 0 ? azr::ground::LargestIsland() : FMath::Clamp(IslandIndex, 0, Heights->Count() - 1);
	P.allIslands = bAllIslandsInBox;
	P.subdiv = FMath::Clamp(Subdivide, 1, 4);
	P.tileCells = FMath::Clamp(TileCells, 16, 512);
	const azr::ground::TerrainMesh M = azr::ground::BuildTerrain(*Heights, P);
	BuiltIsland = M.island;
	SampleOnly = P.allIslands ? -1 : M.island;
	CenterX = M.centerX; CenterZ = M.centerZ;

	if (bUseWebWorldPosition)      // 網頁版 (x, 0, z) m → UE (−z, x, 0) cm
		SetActorLocation(FVector(-M.centerZ * azr::ground::kMToCm, M.centerX * azr::ground::kMToCm, 0.0));

	UMaterialInterface* Mat = TerrainMaterial;
	if (!Mat) Mat = LoadObject<UMaterialInterface>(nullptr, DefaultTerrainMaterial);
	if (!Mat)
	{
		UE_LOG(LogAzrIsland, Warning, TEXT("找不到地形材質 %s（先跑 ue/Scripts/build_ground_content.py）；改用引擎預設材質，頂點色不會顯示"), DefaultTerrainMaterial);
		Mat = UMaterial::GetDefaultMaterial(MD_Surface);
	}

	size_t Verts = 0, Tris = 0;
	for (const azr::ground::Tile& T : M.tiles)
	{
		UProceduralMeshComponent* C = NewObject<UProceduralMeshComponent>(this, MakeUniqueObjectName(this, UProceduralMeshComponent::StaticClass(), *FString::Printf(TEXT("IslandTile_%d_%d"), T.tx, T.tz)));      // 重建時舊元件還沒被回收，名稱要唯一
		C->SetupAttachment(RootComponent);
		C->bUseAsyncCooking = true;
		C->SetCastShadow(true);
		C->RegisterComponent();
		AddInstanceComponent(C);

		FTileState S;
		for (int32 L = 0; L < int32(T.lods.size()); L++)
		{
			const azr::ground::LodMesh& Lm = T.lods[size_t(L)];
			const int32 NV = int32(Lm.pos.size() / 3);
			TArray<FVector> V; V.SetNumUninitialized(NV);
			TArray<FVector> N; N.SetNumUninitialized(NV);
			TArray<FProcMeshTangent> Tg; Tg.SetNumUninitialized(NV);
			TArray<FColor> Col; Col.SetNumUninitialized(NV);
			TArray<FVector2D> UV; UV.SetNumUninitialized(NV);
			for (int32 i = 0; i < NV; i++)
			{
				const size_t k = size_t(i) * 3;
				V[i] = FVector(Lm.pos[k], Lm.pos[k + 1], Lm.pos[k + 2]);
				N[i] = FVector(Lm.nrm[k], Lm.nrm[k + 1], Lm.nrm[k + 2]);
				Tg[i] = FProcMeshTangent(FVector(Lm.tan[k], Lm.tan[k + 1], Lm.tan[k + 2]), false);
				// 頂點色存 sRGB 編碼（暗部 8 位元比較細）；材質裡轉回線性（M_AzrIslandTerrain 的 Custom 節點）
				Col[i] = FColor(Lm.rgba[size_t(i) * 4], Lm.rgba[size_t(i) * 4 + 1], Lm.rgba[size_t(i) * 4 + 2], Lm.rgba[size_t(i) * 4 + 3]);
				UV[i] = FVector2D(Lm.pos[k] / 100000.0, Lm.pos[k + 1] / 100000.0);      // 1 km 一個單位（材質目前沒用到）
			}
			TArray<int32> Idx; Idx.SetNumUninitialized(int32(Lm.idx.size()));
			for (int32 i = 0; i < Idx.Num(); i += 3)
			{
				Idx[i] = int32(Lm.idx[size_t(i)]);
				Idx[i + 1] = int32(Lm.idx[size_t(i) + (bFlipWinding ? 2 : 1)]);
				Idx[i + 2] = int32(Lm.idx[size_t(i) + (bFlipWinding ? 1 : 2)]);
			}
			C->CreateMeshSection(L, V, Idx, N, UV, Col, Tg, bCreateCollision && L == 0);
			C->SetMaterial(L, Mat);
			C->SetMeshSectionVisible(L, false);
			S.LodErrM.Add(Lm.maxErrM);
			Verts += size_t(NV); Tris += Lm.idx.size() / 3;
		}
		S.LocalBox = FBox(FVector(T.bmin[0], T.bmin[1], T.bmin[2]), FVector(T.bmax[0], T.bmax[1], T.bmax[2]));
		TileComponents.Add(C);
		TileStates.Add(MoveTemp(S));
	}
	UpdateLods(true);
	const azr::ground::IslandInfo& I = azr::ground::D01Islands()[size_t(M.island)];
	BuildReport = FString::Printf(TEXT("%s：%d×%d 塊、每邊 %d 格（%.1f m）、全部精細度共 %llu 頂點 %llu 三角形、%.2f 秒"),
		UTF8_TO_TCHAR(I.name.c_str()), M.tilesPerSide, M.tilesPerSide, M.cells, 2 * M.halfM / M.cells,
		(unsigned long long)Verts, (unsigned long long)Tris, FPlatformTime::Seconds() - T0);
	UE_LOG(LogAzrIsland, Log, TEXT("%s"), *BuildReport);
	return true;
}

void AAzrIslandActor::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	UpdateLods(false);
}

void AAzrIslandActor::UpdateLods(bool bForce)
{
	if (TileComponents.Num() == 0) return;
	FVector CamW(0, 0, 100000); float Fov = 90.f, Width = 1920.f;
	const bool bHaveCam = GetViewInfo(GetWorld(), CamW, Fov, Width);
	if (!bHaveCam && !bForce) return;
	const FVector CamL = GetActorTransform().InverseTransformPosition(CamW);      // 島的網格不縮放、不旋轉（縮放時距離換算不對）
	const double Ppr = (Width * 0.5) / FMath::Tan(FMath::DegreesToRadians(FMath::Clamp(Fov, 1.f, 170.f)) * 0.5);
	for (int32 t = 0; t < TileComponents.Num(); t++)
	{
		FTileState& S = TileStates[t];
		const float Bmin[3] = {float(S.LocalBox.Min.X), float(S.LocalBox.Min.Y), float(S.LocalBox.Min.Z)};
		const float Bmax[3] = {float(S.LocalBox.Max.X), float(S.LocalBox.Max.Y), float(S.LocalBox.Max.Z)};
		const double DistM = azr::ground::DistanceToBox(Bmin, Bmax, CamL.X, CamL.Y, CamL.Z) / azr::ground::kMToCm;
		const std::vector<double> Err(S.LodErrM.GetData(), S.LodErrM.GetData() + S.LodErrM.Num());
		const int32 L = bHaveCam ? azr::ground::SelectLod(Err, DistM, Ppr, MaxPixelError, S.Current, LodHysteresis) : 0;
		if (L == S.Current) continue;
		if (S.Current >= 0) TileComponents[t]->SetMeshSectionVisible(S.Current, false);
		TileComponents[t]->SetMeshSectionVisible(L, true);
		S.Current = L;
	}
}

float AAzrIslandActor::GroundHeightAt(const FVector& WorldCm) const
{
	if (!Heights.IsValid()) return 0.f;
	// UE (X 北, Y 東) cm → 網頁版 (x 東, z 南) m
	const double X = WorldCm.Y / azr::ground::kMToCm, Z = -WorldCm.X / azr::ground::kMToCm;
	double Wx = X, Wz = Z;
	if (!bUseWebWorldPosition)
	{
		const FVector L = GetActorTransform().InverseTransformPosition(WorldCm);
		Wx = CenterX + L.Y / azr::ground::kMToCm; Wz = CenterZ - L.X / azr::ground::kMToCm;
	}
	return float(azr::ground::Heightfield::VisualHeight(Heights->SignedHeight(Wx, Wz, SampleOnly)) * azr::ground::kMToCm);
}
