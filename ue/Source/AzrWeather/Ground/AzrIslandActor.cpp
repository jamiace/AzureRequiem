// 見 AzrIslandActor.h。未實測（盲寫，ROG 整批編譯）。
#include "AzrIslandActor.h"
#include "AzrPrewarm.h"
#include "AzrWeatherDirector.h"
#include "AzrCanopyMaps.h"
#include "Async/ParallelFor.h"
#include "Camera/PlayerCameraManager.h"
#include "Components/HierarchicalInstancedStaticMeshComponent.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/VolumeTexture.h"
#include "Math/PackedVector.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "Engine/Engine.h"
#include "HAL/PlatformTime.h"
#include "Kismet/GameplayStatics.h"
#include "Materials/Material.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/MaterialInterface.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "ProceduralMeshComponent.h"
#include "RenderUtils.h"
#include "RHIGlobals.h"
#include "Components/StaticMeshComponent.h"
#include "MeshDescription.h"
#include "StaticMeshAttributes.h"
#include "Misc/PackageName.h"
#include "UObject/Package.h"
#include "UObject/SavePackage.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrIsland, Log, All);

namespace
{
	// 手機版：高度圖不在 D 槽，改讀下載到手機裡的檔（AzrMobileGameMode 進關前設定）；空＝照原本的路徑
	TAutoConsoleVariable<FString> CVarIslandFile(TEXT("azr.IslandFile"), TEXT(""), TEXT("島的高度圖檔（完整路徑，空＝預設）"));
	TAutoConsoleVariable<FString> CVarRockFile(TEXT("azr.RockHeightFile"), TEXT(""), TEXT("岩石高度檔（完整路徑，空＝預設）"));
	// 量時間、比省法用的開關（tools/ue/island_perf/README.md）：遊戲中改就生效；預設＝現在的樣子
	TAutoConsoleVariable<int32> CVarTrees(TEXT("azr.IsleTrees"), 1, TEXT("島上的樹：1 畫、0 不畫"));
	TAutoConsoleVariable<int32> CVarTreeShadow(TEXT("azr.IsleTreeShadow"), 1, TEXT("樹投影子：1 投、0 不投"));
	TAutoConsoleVariable<int32> CVarRock(TEXT("azr.IsleRock"), 1, TEXT("立體島（岩壁和地面）：1 畫、0 不畫"));
	TAutoConsoleVariable<int32> CVarRockShadow(TEXT("azr.IsleRockShadow"), 1, TEXT("立體島投影子：1 投、0 不投"));
	TAutoConsoleVariable<int32> CVarGround(TEXT("azr.IsleGround"), 4, TEXT("地面材質：0 原本的（同一個地表函式算五次）、1 五個輸出一次算完（ROG 五個機位的畫面差不超過同設定重拍，地面省 1.9～4 毫秒）、2 沒有近景細節（只量時間，只有編輯器有）、3 引擎的灰格子（只量時間，打包版也有）、4 和 1 同一條式子但少讀一半的圖（預設；要先跑 make_island_slope.py 和 build_island_real.py；ROG 三個機位整格再省 .55～1.06 毫秒，雲端並排看不出差別，兩位專家還沒判）"));
	TAutoConsoleVariable<int32> CVarTrim(TEXT("azr.IsleTrim"), 0, TEXT("1＝島的地面不算「乘上去是 0」的東西：樹冠蓋滿處的長影子、沒有樹冠處的樹色、800 公尺內的水氣；0＝照舊。要重建島的地面材質（AZR_ISLE_ONLY=tree）才有用【提案】"));
	TAutoConsoleVariable<int32> CVarTreeMesh(TEXT("azr.IsleTreeMesh"), 0, TEXT("樹的網格：0 現在的（遠處保面積）、1 遠處換成 Unreal 內建的體素替身"));
	TAutoConsoleVariable<int32> CVarTreeTiles(TEXT("azr.IsleTreeTiles"), 8, TEXT("樹分成幾乘幾塊：8 分 64 塊（看不見的塊整塊不畫）、1 整座島一份（以前的）"));
	TAutoConsoleVariable<int32> CVarTreePaint(TEXT("azr.IsleTreePaint"), 1, TEXT("島上的樹怎麼畫：1 樹冠畫在地面上、4.8 km 內加樹的圖片（導演 12-27：不要真的用多邊形的樹）、0 多邊形的樹（以前的，只拿來對照）、2 沒有 Nanite 的機器也用貼圖（雲端拍圖用）"));
	TAutoConsoleVariable<int32> CVarTreeCards(TEXT("azr.IsleTreeCards"), 1, TEXT("貼圖的樹：近處的樹圖片 1 畫、0 不畫（只給量時間用，畫面會不對：地面那邊仍然讓位給圖片）"));
	TAutoConsoleVariable<int32> CVarIsles(TEXT("azr.Isles"), 1, TEXT("一關的島放幾座：1 全部（沒有 Nanite 的機器，例如手機，只放主島）、0 只放主島、2 沒有 Nanite 也放全部（雲端拍圖用）。建島時才讀"));
	TAutoConsoleVariable<int32> CVarIslandMap(TEXT("azr.IslandMap"), 0, TEXT("第幾關的島：0＝照演員的設定、1、2。進場時讀一次（遊戲中換關呼叫 UseMap）"));
	const TCHAR* DefaultTerrainMaterial = TEXT("/Game/AzrWeather/Materials/M_AzrIslandReal_TreeFast.M_AzrIslandReal_TreeFast");      // 島剛建好、還沒套外觀時掛的：就是玩的時候那份。舊的 M_AzrIslandTerrain 不進安裝檔（導演 01-01 01:00「舊的檔案如果是不行的就不要包進去」）

	// 林地分布：和 ue/Shaders/AzrIslandReal.ush 的 AzrIsland_Forest 同一條式子（改一邊要改另一邊）
	float Hash01(int32 X, int32 Y)
	{
		uint32 A = uint32(X) * 1664525u + 1013904223u, B = uint32(Y) * 1664525u + 1013904223u;
		A += B * 1664525u; B += A * 1664525u;
		A ^= A >> 16; B ^= B >> 16;
		A += B * 1664525u;
		A ^= A >> 16;
		return float(A & 0xffffffu) / 16777215.f;
	}
	float Noise01(double X, double Y)
	{
		const int32 I = FMath::FloorToInt32(X), J = FMath::FloorToInt32(Y);
		float U = float(X - I), V = float(Y - J);
		U = U * U * (3.f - 2.f * U); V = V * V * (3.f - 2.f * V);
		return FMath::Lerp(FMath::Lerp(Hash01(I, J), Hash01(I + 1, J), U), FMath::Lerp(Hash01(I, J + 1), Hash01(I + 1, J + 1), U), V);
	}
	/** 新崩塌的疤：AzrIsland_Scar */
	float ScarAmount(double X, double Y)
	{
		return FMath::SmoothStep(0.69f, 0.76f, 0.62f * Noise01(X / 830.0 + 31.0, Y / 830.0 + 31.0) + 0.38f * Noise01(X / 240.0 + 7.0, Y / 240.0 + 7.0));
	}
	/** 樹集中在谷底與緩坡（AzrIslandReal.ush 的 AZR_ISL_EARTH 要一起改）；0＝原樣【提案】 */
	constexpr float IslandValleyTrees = 1.f;
	/** 這裡比四周（IslandValleyR 公尺外四個點的平均）低多少公尺 → 像不像谷底 0～1；平整的斜坡是 0，稜線是 0 */
	constexpr double IslandValleyR = 75.0;
	constexpr float IslandRidgeM = 6.f;      // 比四周高幾公尺以上算稜線：上面的樹要看到 9 km，山的輪廓才有樹形【提案】
	float ValleyAmount(float Below, float Nz)
	{
		return FMath::SmoothStep(1.5f, 9.f, Below) * FMath::SmoothStep(0.62f, 0.76f, Nz);
	}
	float ForestAmount(double X, double Y, float H, float Nz)
	{
		float N = 0.55f * Noise01(X / 1300.0, Y / 1300.0) + 0.3f * Noise01(X / 370.0 + 17.0, Y / 370.0 + 17.0) + 0.15f * Noise01(X / 110.0 + 53.0, Y / 110.0 + 53.0);
		const float High = FMath::SmoothStep(950.f, 1350.f, H);      // 高處台地：樹林收成一叢叢
		N = FMath::Lerp(N, float(0.40f * Noise01(X / 610.0 + 61.0, Y / 610.0 + 61.0) + 0.35f * Noise01(X / 170.0 + 29.0, Y / 170.0 + 29.0) + 0.25f * Noise01(X / 58.0 + 83.0, Y / 58.0 + 83.0)), High);
		const float Band = FMath::SmoothStep(8.f, 60.f, H), Steep = 1.f - FMath::SmoothStep(0.80f, 0.92f, Nz);
		const float Wet = 0.10f * FMath::SmoothStep(150.f, 700.f, H) + 0.10f * Steep * (1.f - IslandValleyTrees);      // 以前陡坡樹反而多；現在陡坡只剩草和灌叢
		return FMath::SmoothStep(FMath::Lerp(0.40f, 0.70f, High), FMath::Lerp(0.52f, 0.78f, High), N + Wet) * Band * FMath::SmoothStep(0.60f, 0.71f, Nz) * (1.f - ScarAmount(X, Y) * Steep) * FMath::Lerp(1.f, FMath::Lerp(0.62f, 1.f, FMath::SmoothStep(0.70f, 0.84f, Nz)), IslandValleyTrees);
	}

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
	RealTerrainMaterial = FSoftObjectPath(TEXT("/Game/AzrWeather/Materials/M_AzrIslandReal.M_AzrIslandReal"));
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.bStartWithTickEnabled = true;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
}

void AAzrIslandActor::BeginPlay()
{
	Super::BeginPlay();
	if (CVarIslandMap.GetValueOnGameThread() > 0 && !Lead.IsValid()) IslandMap = CVarIslandMap.GetValueOnGameThread();
	if (!Lead.IsValid() && !azr::ground::Islands(IslandMap).empty()) RebuildIsland();      // 讀取時全部建好（含每一層精細度），之後只切換顯示。別人生出來的島由主島建。-AzrStage3 開場先開了第三關的地圖，這裡就不建島（以前會當掉）
}

void AAzrIslandActor::EndPlay(const EEndPlayReason::Type Reason)
{
	DropMates();
	Super::EndPlay(Reason);
}

AAzrIslandActor* AAzrIslandActor::Find(const UWorld* World)
{
	if (World) for (TActorIterator<AAzrIslandActor> It(const_cast<UWorld*>(World)); It; ++It) if (!It->Lead.IsValid() && !It->IsActorBeingDestroyed()) return *It;
	return nullptr;
}

TArray<const AAzrIslandActor*> AAzrIslandActor::AllIsles() const
{
	TArray<const AAzrIslandActor*> Out;
	if (bBuilt) Out.Add(this);
	for (const AAzrIslandActor* M : Mates) if (IsValid(M) && M->bBuilt) Out.Add(M);
	return Out;
}

bool AAzrIslandActor::UseMap(int32 Map)
{
	if (Lead.IsValid()) return Lead->UseMap(Map);
	if (bBuilt && MapNow == Map) return true;
	IslandMap = Map; IslandIndex = -1;
	if (azr::ground::Islands(Map).empty()) { DropMates(); ClearTiles(); Heights.Reset(); ShoreTexture = nullptr; IsleTab = nullptr; ShoreBoxCm = IsleDiscM = FVector4(0, 0, 0, 0); IslandHalfM = 0; AtlasCount = 0; BuiltIsland = -1; MapNow = Map; Serial++; return true; }
	return RebuildIsland();
}

void AAzrIslandActor::DropMates()
{
	for (AAzrIslandActor* M : Mates) if (IsValid(M)) M->Destroy();
	Mates.Reset();
}

void AAzrIslandActor::SpawnMates()
{
	DropMates();
	UWorld* World = GetWorld();
	const int32 Want = CVarIsles.GetValueOnGameThread();
	if (!World || !World->IsGameWorld() || Lead.IsValid() || !bUseWebWorldPosition || Want <= 0 || (Want == 1 && !DoesPlatformSupportNanite(GMaxRHIShaderPlatform))) return;
	for (int32 I = 0; I < Heights->Count(); I++)
	{
		if (I == BuiltIsland) continue;
		AAzrIslandActor* M = World->SpawnActorDeferred<AAzrIslandActor>(GetClass(), FTransform::Identity, nullptr, nullptr, ESpawnActorCollisionHandlingMethod::AlwaysSpawn);
		if (!M) continue;
		M->Lead = this; M->Heights = Heights; M->IslandMap = MapNow; M->IslandIndex = I;
		M->TerrainMaterial = TerrainMaterial; M->RealTerrainMaterial = RealTerrainMaterial; M->GroveSpacingM = GroveSpacingM; M->Subdivide = Subdivide; M->TileCells = TileCells;
		M->FinishSpawning(FTransform::Identity);
		if (M->RebuildIsland()) Mates.Add(M); else M->Destroy();
	}
	// 每座島要有自己的樹木分布圖；共用一張就會有樹影沒有樹（12-30 出過一次）
	TSet<const UTexture2D*> Seen; Seen.Add(CanopyCells);
	for (const AAzrIslandActor* M : Mates) { if (!M->CanopyCells) continue; bool bHad = false; Seen.Add(M->CanopyCells, &bHad); if (bHad) UE_LOG(LogAzrIsland, Error, TEXT("第 %d 座島和別座島用到同一張樹木分布圖：樹影和遠處林色會是別座島的"), M->IslandIndex); }
}

FString AAzrIslandActor::HeightFile() const
{
	FString Path = IslandsBinPath;
	if (!SoftIslandsBinPath.IsEmpty() && FPaths::FileExists(SoftIslandsBinPath)) Path = SoftIslandsBinPath;      // 峭壁削緩過的高度（只有 Unreal 用）
	if (const FString F = CVarIslandFile.GetValueOnGameThread(); !F.IsEmpty()) Path = F;
	if (MapNow == 2)      // 第二關的檔和第一關放在一起；削緩過的優先（soften_islands.py 最後加 D02）
	{
		const FString Dir = FPaths::GetPath(Path); Path = Dir / TEXT("islands_soft_d02.bin");
		if (!FPaths::FileExists(Path)) Path = Dir / TEXT("islands_d02.bin");
	}
	return FPaths::IsRelative(Path) ? FPaths::ConvertRelativePathToFull(FPaths::ProjectDir(), Path) : Path;
}

void AAzrIslandActor::ClearTiles()
{
	for (UProceduralMeshComponent* C : TileComponents) if (C) C->DestroyComponent();
	TileComponents.Reset();
	ClearGroves();
	for (UStaticMeshComponent* C : ShadowTiles) if (C) C->DestroyComponent();
	ShadowTiles.Reset();
	for (UStaticMeshComponent* C : RockTiles) if (C) C->DestroyComponent();
	RockTiles.Reset(); RockMap.Reset(); bBuilt = false;
	LookApplied = -1;
	TileStates.Reset();
}

bool AAzrIslandActor::RebuildIsland()
{
	const double T0 = FPlatformTime::Seconds();
	ClearTiles();
	BuildReport.Reset();
	const bool bMate = Lead.IsValid();
	MapNow = IslandMap;
	if (!bMate)      // 別的島共用主島讀好的那一份
	{
		DropMates(); Serial++;
		const FString Path = HeightFile();
		TArray<uint8> BinBytes;      // 解碼成 float 之後就不需要了
		if (!FFileHelper::LoadFileToArray(BinBytes, *Path))
		{
			BuildReport = FString::Printf(TEXT("讀不到高度圖檔：%s"), *Path);
			UE_LOG(LogAzrIsland, Error, TEXT("%s"), *BuildReport);
			return false;
		}
		Heights = MakeShared<azr::ground::Heightfield>(MapNow);
		std::string Err;
		if (!Heights->Load(BinBytes.GetData(), size_t(BinBytes.Num()), &Err))
		{
			BuildReport = FString::Printf(TEXT("高度圖檔格式不對：%s（%s）"), UTF8_TO_TCHAR(Err.c_str()), *Path);
			UE_LOG(LogAzrIsland, Error, TEXT("%s"), *BuildReport);
			Heights.Reset();
			return false;
		}
	}

	azr::ground::TerrainBuildParams P;
	P.island = IslandIndex < 0 ? azr::ground::LargestIsland(MapNow) : FMath::Clamp(IslandIndex, 0, Heights->Count() - 1);
	P.allIslands = bAllIslandsInBox;
	P.subdiv = FMath::Clamp(Subdivide, 1, 4);
	P.tileCells = FMath::Clamp(TileCells, 16, 512);
	BuiltIsland = P.island;
	SampleOnly = P.allIslands ? -1 : P.island;
	const azr::ground::IslandInfo& Info = Heights->List()[size_t(P.island)];
	CenterX = Info.x; CenterZ = Info.z; IslandHalfM = Info.b;
	AddRockTiles();
	azr::ground::TerrainMesh M;      // 別的島有立體網格就不必再建這份分塊地形（主島照舊建著，外觀開關關掉時要用）
	if (!bMate || RockTiles.Num() == 0) M = azr::ground::BuildTerrain(*Heights, P);

	if (bUseWebWorldPosition)      // 網頁版 (x, 0, z) m → UE (−z, x, 0) cm
		SetActorLocation(FVector(-CenterZ * azr::ground::kMToCm, CenterX * azr::ground::kMToCm, 0.0));

	UMaterialInterface* Mat = TerrainMaterial;
	if (!Mat) Mat = LoadObject<UMaterialInterface>(nullptr, DefaultTerrainMaterial);
	if (!Mat)
	{
		UE_LOG(LogAzrIsland, Warning, TEXT("找不到地形材質 %s（先跑 ue/Scripts/build_island_real.py）；改用引擎預設材質"), DefaultTerrainMaterial);
		Mat = UMaterial::GetDefaultMaterial(MD_Surface);
	}

	size_t Verts = 0, Tris = 0;
	for (const azr::ground::Tile& T : M.tiles)
	{
		UProceduralMeshComponent* C = NewObject<UProceduralMeshComponent>(this, MakeUniqueObjectName(this, UProceduralMeshComponent::StaticClass(), *FString::Printf(TEXT("IslandTile_%d_%d"), T.tx, T.tz)));      // 重建時舊元件還沒被回收，名稱要唯一
		C->SetupAttachment(RootComponent);
		C->bUseAsyncCooking = true;
		C->SetCastShadow(!DoesPlatformSupportNanite(GMaxRHIShaderPlatform));      // 影子交給 ShadowTiles；沒有 Nanite 的平台（手機）沒有虛擬陰影，地形自己投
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
			if (L == FMath::Min(1, int32(T.lods.size()) - 1)) AddShadowTile(V, N, Idx, FString::Printf(TEXT("SM_AzrShadow_%s%d_%d_%d"), MapNow == 1 ? TEXT("") : *FString::Printf(TEXT("D%02d_"), MapNow), int32(M.island), T.tx, T.tz));
			S.LodErrM.Add(Lm.maxErrM);
			Verts += size_t(NV); Tris += Lm.idx.size() / 3;
		}
		S.LocalBox = FBox(FVector(T.bmin[0], T.bmin[1], T.bmin[2]), FVector(T.bmax[0], T.bmax[1], T.bmax[2]));
		TileComponents.Add(C);
		TileStates.Add(MoveTemp(S));
	}
	UpdateLods(true);
	PlantGroves();
	if (!RockMap && DoesPlatformSupportNanite(GMaxRHIShaderPlatform) && bMate)      // 還沒有立體網格的島：影子圖、撞地照畫出來的那份分塊地形
	{
		RockMap = MakeShared<azrw::IsleHeights>(); azrw::IsleHeights& R = *RockMap; R.n = 1024; R.cell = 2 * IslandHalfM / (R.n - 1); R.x0 = -CenterZ - IslandHalfM; R.y0 = CenterX - IslandHalfM; R.h.resize(size_t(R.n) * R.n);
		ParallelFor(R.n, [&](int32 A) { for (int32 B = 0; B < R.n; B++) R.h[size_t(A) * R.n + B] = GroundHeightAt(FVector(R.x0 + A * R.cell, R.y0 + B * R.cell, 0.0) * 100.0) / 100.f; });
	}
	bBuilt = true;
	if (!bMate) SpawnMates();      // 樹的材質共用主島的：主島先種
	if (!bMate) BuildShoreTexture();
	UpdateLook();
	const azr::ground::IslandInfo& I = Info;
	BuildReport = FString::Printf(TEXT("%s：%d×%d 塊、每邊 %d 格（%.1f m）、全部精細度共 %llu 頂點 %llu 三角形、%.2f 秒"),
		UTF8_TO_TCHAR(I.name.c_str()), M.tilesPerSide, M.tilesPerSide, M.cells, 2 * IslandHalfM / FMath::Max(1, M.cells),
		(unsigned long long)Verts, (unsigned long long)Tris, FPlatformTime::Seconds() - T0);
	UE_LOG(LogAzrIsland, Log, TEXT("%s"), *BuildReport);
	return true;
}

static bool GAzrSaveShadow = false;
static int32 GAzrSavedShadow = 0;

int32 AAzrIslandActor::SaveShadowTiles()
{
#if WITH_EDITOR
	GAzrSaveShadow = true; GAzrSavedShadow = 0; RebuildIsland(); GAzrSaveShadow = false;
	return GAzrSavedShadow;
#else
	return 0;
#endif
}

void AAzrIslandActor::AddShadowTile(const TArray<FVector>& V, const TArray<FVector>& N, const TArray<int32>& Idx, const FString& Name)
{
	// ProceduralMesh 不會畫進虛擬陰影貼圖：海上只剩樹的影子，像一片碎斑（2026-12-24 分開關樹影、地形影確認）。
	// 用一份簡化的 Nanite 網格投影子；一般靜態網格實拍也不投（原因未查到）。Nanite 只有編輯器版能當場建，打包版讀先存好的資產（SaveShadowTiles）
	double Top = -1e9; for (const FVector& P : V) Top = FMath::Max(Top, P.Z);
	if (Top < 800.0) return;      // 整塊在水下：不投影子
	if (!DoesPlatformSupportNanite(GMaxRHIShaderPlatform)) return;      // 手機：地形自己投影子
	const FString Path = TEXT("/Game/AzrWeather/Ground/Shadow/") + Name;
	UStaticMesh* SM = GAzrSaveShadow ? nullptr : LoadObject<UStaticMesh>(nullptr, *(Path + TEXT(".") + Name), nullptr, LOAD_NoWarn | LOAD_Quiet);
#if WITH_EDITOR
	if (!SM)
	{
		FMeshDescription MD; FStaticMeshAttributes At(MD); At.Register();
		TVertexAttributesRef<FVector3f> Pos = At.GetVertexPositions();
		MD.ReserveNewVertices(V.Num()); MD.ReserveNewTriangles(Idx.Num() / 3); MD.ReserveNewVertexInstances(Idx.Num());
		TArray<FVertexID> Ids; Ids.Reserve(V.Num());
		// 沿地表往裡縮 12 m 再往下 3 m：只往下沉的話，直的懸崖上會露出來，變成一條條直的暗紋【提案】
		for (int32 i = 0; i < V.Num(); i++) { const FVertexID Id = MD.CreateVertex(); Pos[Id] = FVector3f(V[i] - N[i].GetSafeNormal() * 1200.0 - FVector(0, 0, 300)); Ids.Add(Id); }
		const FPolygonGroupID G = MD.CreatePolygonGroup();
		for (int32 i = 0; i + 2 < Idx.Num(); i += 3)
		{
			if (Idx[i] == Idx[i + 1] || Idx[i + 1] == Idx[i + 2] || Idx[i] == Idx[i + 2]) continue;
			const FVertexInstanceID A = MD.CreateVertexInstance(Ids[Idx[i]]), B = MD.CreateVertexInstance(Ids[Idx[i + 1]]), D = MD.CreateVertexInstance(Ids[Idx[i + 2]]);
			for (const FVertexInstanceID Q : {A, B, D}) At.GetVertexInstanceNormals()[Q] = FVector3f(0.f, 0.f, 1.f);
			MD.CreateTriangle(G, {A, B, D});
		}
		UPackage* Pkg = GAzrSaveShadow ? CreatePackage(*Path) : nullptr;
		SM = Pkg ? NewObject<UStaticMesh>(Pkg, *Name, RF_Public | RF_Standalone) : NewObject<UStaticMesh>(this);
		SM->GetStaticMaterials().Add(FStaticMaterial(UMaterial::GetDefaultMaterial(MD_Surface)));
		FMeshNaniteSettings NS = SM->GetNaniteSettings(); NS.bEnabled = true; SM->SetNaniteSettings(NS);
		SM->AddSourceModel(); FMeshBuildSettings& B = SM->GetSourceModel(0).BuildSettings; B.bRecomputeNormals = false; B.bRecomputeTangents = false; B.bGenerateLightmapUVs = false;
		UStaticMesh::FBuildMeshDescriptionsParams BP; BP.bBuildSimpleCollision = false; BP.bMarkPackageDirty = false; BP.bFastBuild = false; BP.bCommitMeshDescription = true;
		SM->BuildFromMeshDescriptions({&MD}, BP);
		if (Pkg)
		{
			FSavePackageArgs SA; SA.TopLevelFlags = RF_Public | RF_Standalone;
			const bool bOk = UPackage::SavePackage(Pkg, SM, *FPackageName::LongPackageNameToFilename(Path, FPackageName::GetAssetPackageExtension()), SA);
			if (bOk) GAzrSavedShadow++; else UE_LOG(LogAzrIsland, Error, TEXT("影子地形存檔失敗：%s"), *Path);
		}
	}
#endif
	if (!SM) { UE_LOG(LogAzrIsland, Warning, TEXT("缺影子地形 %s：這一塊不投影子（先跑 build_ground_content.py）"), *Path); return; }
	UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
	C->SetMobility(EComponentMobility::Movable);
	C->SetupAttachment(RootComponent);
	C->SetStaticMesh(SM);
	C->SetCollisionEnabled(ECollisionEnabled::NoCollision);      // 藏在地表下，看不到；主畫面那一趟不能關，關了就不投影子（實拍確認）
	C->SetCastShadow(true); C->bCastShadowAsTwoSided = true;
	C->bAffectDistanceFieldLighting = false; C->bAffectDynamicIndirectLighting = false; C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bVisibleInRayTracing = false;
	C->RegisterComponent();
	ShadowTiles.Add(C);
}

namespace
{
	const TCHAR* RockDir = TEXT("/Game/AzrWeather/Ground/Rock/");
}

// 第一關主島照原本的名字；其他的島多寫第幾關、第幾座
FString AAzrIslandActor::RockName(int32 K) const
{
	return MapNow == 1 && BuiltIsland <= 0 ? FString::Printf(TEXT("SM_AzrRock_%02d"), K) : FString::Printf(TEXT("SM_AzrRock_D%02d_%d_%02d"), MapNow, BuiltIsland, K);
}
FString AAzrIslandActor::RockHeightPath() const      // Content 底下；沒有就用原本的高度種樹
{
	if (MapNow == 1 && BuiltIsland <= 0) return CVarRockFile.GetValueOnGameThread().IsEmpty() ? FPaths::ProjectContentDir() / TEXT("AzrWeather/Ground/rock_height.bin") : CVarRockFile.GetValueOnGameThread();
	return FPaths::ProjectContentDir() / FString::Printf(TEXT("AzrWeather/Ground/rock_height_D%02d_%d.bin"), MapNow, BuiltIsland);
}

int32 AAzrIslandActor::SaveRockTiles(const FString& Folder)
{
	int32 Saved = 0;
#if WITH_EDITOR
	MapNow = IslandMap; BuiltIsland = FMath::Max(0, IslandIndex);
	UMaterialInterface* Mat = Cast<UMaterialInterface>(RealTerrainMaterial.TryLoad());
	for (int32 K = 0; K < 64; K++)
	{
		TArray<uint8> Raw; if (!FFileHelper::LoadFileToArray(Raw, *(Folder / FString::Printf(TEXT("tile_%02d.bin"), K)), FILEREAD_Silent) || Raw.Num() < 8) continue;
		const int32 NV = reinterpret_cast<const int32*>(Raw.GetData())[0], NT = reinterpret_cast<const int32*>(Raw.GetData())[1];
		if (int64(Raw.Num()) != 8 + int64(NV) * 24 + int64(NT) * 12) { UE_LOG(LogAzrIsland, Error, TEXT("立體島第 %d 塊大小不對"), K); continue; }
		const FVector3f* P = reinterpret_cast<const FVector3f*>(Raw.GetData() + 8); const FVector3f* N = P + NV; const int32* T = reinterpret_cast<const int32*>(N + NV);
		FMeshDescription MD; FStaticMeshAttributes At(MD); At.Register();
		TVertexAttributesRef<FVector3f> Pos = At.GetVertexPositions(); TVertexInstanceAttributesRef<FVector3f> Nrm = At.GetVertexInstanceNormals();
		MD.ReserveNewVertices(NV); MD.ReserveNewTriangles(NT); MD.ReserveNewVertexInstances(NV);
		TArray<FVertexInstanceID> Ids; Ids.SetNum(NV);
		for (int32 i = 0; i < NV; i++) { const FVertexID V = MD.CreateVertex(); Pos[V] = P[i]; Ids[i] = MD.CreateVertexInstance(V); Nrm[Ids[i]] = N[i]; }
		const FPolygonGroupID G = MD.CreatePolygonGroup();
		for (int32 i = 0; i < NT; i++) { const int32* t = T + i * 3; if (P[t[0]] == P[t[1]] || P[t[1]] == P[t[2]] || P[t[0]] == P[t[2]]) continue; MD.CreateTriangle(G, {Ids[t[0]], Ids[t[2]], Ids[t[1]]}); }
		const FString Name = RockName(K), Path = RockDir + Name;
		UPackage* Pkg = CreatePackage(*Path); Pkg->FullyLoad();
		UStaticMesh* SM = NewObject<UStaticMesh>(Pkg, *Name, RF_Public | RF_Standalone);
		SM->GetStaticMaterials().Add(FStaticMaterial(Mat ? Mat : UMaterial::GetDefaultMaterial(MD_Surface)));
		FMeshNaniteSettings NS = SM->GetNaniteSettings(); NS.bEnabled = true; NS.FallbackPercentTriangles = 0.01f;
		// 雲端沒有 Nanite，畫的是替代網格：AZR_ROCK_FB＝留幾成三角形（例如 0.1）。只給雲端拍圖，不可拿去打包
		if (const float Fb = FCString::Atof(*FPlatformMisc::GetEnvironmentVariable(TEXT("AZR_ROCK_FB"))); Fb > 0) { NS.FallbackTarget = ENaniteFallbackTarget::PercentTriangles; NS.FallbackPercentTriangles = Fb; NS.FallbackRelativeError = 0; } SM->SetNaniteSettings(NS);
		SM->AddSourceModel(); FMeshBuildSettings& B = SM->GetSourceModel(0).BuildSettings; B.bRecomputeNormals = false; B.bRecomputeTangents = false; B.bGenerateLightmapUVs = false;
		UStaticMesh::FBuildMeshDescriptionsParams BP; BP.bBuildSimpleCollision = false; BP.bMarkPackageDirty = false; BP.bFastBuild = false; BP.bCommitMeshDescription = true;
		SM->BuildFromMeshDescriptions({&MD}, BP);
		FSavePackageArgs SA; SA.TopLevelFlags = RF_Public | RF_Standalone;
		if (UPackage::SavePackage(Pkg, SM, *FPackageName::LongPackageNameToFilename(Path, FPackageName::GetAssetPackageExtension()), SA)) Saved++; else UE_LOG(LogAzrIsland, Error, TEXT("立體島存檔失敗：%s"), *Path);
	}
	TArray<uint8> Hb; if (Saved > 0 && FFileHelper::LoadFileToArray(Hb, *(Folder / TEXT("height.bin")))) FFileHelper::SaveArrayToFile(Hb, *RockHeightPath());
	UE_LOG(LogAzrIsland, Log, TEXT("立體島：存了 %d 塊"), Saved);
#endif
	return Saved;
}

void AAzrIslandActor::AddRockTiles()
{
	RockMap.Reset();
	for (int32 K = 0; K < 64; K++)
	{
		const FString Name = RockName(K);
		UStaticMesh* SM = LoadObject<UStaticMesh>(nullptr, *(RockDir + Name + TEXT(".") + Name), nullptr, LOAD_NoWarn | LOAD_Quiet);
		if (!SM) { if (Lead.IsValid()) break; continue; }      // 別的島從 0 號起連號，沒有就是沒了
		UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
		C->SetMobility(EComponentMobility::Movable);
		C->SetupAttachment(RootComponent);
		C->SetStaticMesh(SM);
		C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		C->SetCastShadow(true);
		C->bAffectDistanceFieldLighting = false; C->bAffectDynamicIndirectLighting = false; C->bVisibleInRayTracing = false;
		C->SetVisibility(false);
		C->RegisterComponent();
		RockTiles.Add(C);
	}
	TArray<uint8> Hb;
	if (RockTiles.Num() > 0 && FFileHelper::LoadFileToArray(Hb, *RockHeightPath(), FILEREAD_Silent) && Hb.Num() > 16)
	{
		const int32 N = *reinterpret_cast<const int32*>(Hb.GetData()); FVector3f O; FMemory::Memcpy(&O, Hb.GetData() + 4, 12);
		if (N > 1 && N < 20000 && int64(Hb.Num()) == 16 + int64(N) * N * 4)
		{
			RockMap = MakeShared<azrw::IsleHeights>(); RockMap->n = N; RockMap->x0 = O.X; RockMap->y0 = O.Y; RockMap->cell = O.Z;
			RockMap->h.resize(size_t(N) * N); FMemory::Memcpy(RockMap->h.data(), Hb.GetData() + 16, SIZE_T(N) * N * 4);
		}
	}
	if (RockTiles.Num() > 0 && !RockMap) UE_LOG(LogAzrIsland, Error, TEXT("有立體島但讀不到它的高度檔 %s：撞地、影子會和看到的山對不上"), *RockHeightPath());
	UE_LOG(LogAzrIsland, Log, TEXT("第 %d 關第 %d 座島：立體島 %d 塊、高度 %d 格"), MapNow, BuiltIsland, RockTiles.Num(), RockMap ? RockMap->n : 0);
}


double AAzrIslandActor::RockHeight(double Xm, double Ym) const
{
	const azrw::IsleHeights& R = *RockMap;
	const double U = FMath::Clamp((Xm - R.x0) / R.cell, 0.0, R.n - 1.001), V = FMath::Clamp((Ym - R.y0) / R.cell, 0.0, R.n - 1.001);
	const int32 I = int32(U), J = int32(V); const float* D = R.h.data() + int64(I) * R.n + J;
	return FMath::Lerp(FMath::Lerp(D[0], D[R.n], U - I), FMath::Lerp(D[1], D[R.n + 1], U - I), V - J);
}

void AAzrIslandActor::BuildShoreTexture()
{
	// 新海面（OceanV2）的岸邊距離場：讀取時建一次，遊戲中不再建。好幾座島拼成一張（排法 azr::ground::PackIsles），著色器先查「這一格歸哪座島」
	ShoreTexture = nullptr; IsleTab = nullptr; ShoreBoxCm = FVector4(0, 0, 0, 0); AtlasCount = 0;
	if (!Heights.IsValid() || BuiltIsland < 0) return;
	using namespace azr::ground;
	TArray<int32> Isles; Isles.Add(BuiltIsland);      // 主島在最前面，用大的那一格
	for (const AAzrIslandActor* M : Mates) if (IsValid(M)) Isles.Add(M->BuiltIsland);
	const int32 Count = Isles.Num(), Big = FMath::Clamp(ShoreFieldRes, 64, 4096) & ~1;
	const bool bAtlas = Count > 1;
	// 島沒有放在網頁位置時（bUseWebWorldPosition 關），整張距離場跟著演員平移（不支援旋轉、縮放）
	const FVector WebCm(-CenterZ * kMToCm, CenterX * kMToCm, 0.0);
	const FVector Off = bUseWebWorldPosition ? FVector::ZeroVector : GetActorLocation() - WebCm;
	std::vector<ShoreField> Fields((size_t(Count)));
	ParallelFor(Count, [&](int32 K)
	{
		ShoreParams SP; SP.snap = SP.all = bAtlas; SP.res = IsleTileN(K, Big, ShoreSizeM(Heights->List()[size_t(Isles[K])], SP), kIsleShoreCellM * 1024.0 / Big, 8);
		Fields[size_t(K)] = BuildShoreField(*Heights, Isles[K], bAtlas ? Isles[K] : SampleOnly, SP, Off.X, Off.Y);
	});
	for (const ShoreField& F : Fields) if (F.n <= 0) return;
	const ShoreField& F0 = Fields[0];
	const ShoreAtlas Atlas = PackShore(Fields); const int32 W = Atlas.w, H = Atlas.h;
	UTexture2D* T = UTexture2D::CreateTransient(W, H, PF_FloatRGBA, TEXT("AzrShoreField"));
	if (!T || !T->GetPlatformData() || T->GetPlatformData()->Mips.Num() == 0) { UE_LOG(LogAzrIsland, Warning, TEXT("建不出岸邊距離場貼圖：新海面沒有岸邊效果")); return; }
	T->SRGB = false;
	T->Filter = TF_Bilinear;
	T->AddressX = TA_Clamp; T->AddressY = TA_Clamp;
	T->CompressionSettings = TC_HDR;
	T->NeverStream = true;
	FTexture2DMipMap& Mip = T->GetPlatformData()->Mips[0];
	FFloat16Color* Px = static_cast<FFloat16Color*>(Mip.BulkData.Lock(LOCK_READ_WRITE));
	for (int32 k = 0; k < W * H; k++) Px[k] = FFloat16Color(FLinearColor(Atlas.rgba[size_t(k) * 4], Atlas.rgba[size_t(k) * 4 + 1], Atlas.rgba[size_t(k) * 4 + 2], Atlas.rgba[size_t(k) * 4 + 3]));      // 第 k 格 = (i = k % 寬 沿 UE X ＝ 貼圖 u, j = k / 寬 沿 UE Y ＝ 貼圖 v)
	Mip.BulkData.Unlock();
	T->UpdateResource();
	ShoreTexture = T; AtlasCount = Count;
	ShoreBoxCm = FVector4(F0.x0Cm, F0.y0Cm, F0.sizeCm, double(Count)); IsleDiscM = FVector4(F0.discX, F0.discY, F0.discR, F0.discH);
	UE_LOG(LogAzrIsland, Log, TEXT("岸邊距離場：%d 座島、%d×%d、主島一格 %.1f m；主島在半徑 %.0f m 的圓裡、最高 %.0f m"), Count, W, H, F0.sizeCm / 100.0 / F0.n, F0.discR, F0.discH);
	// 島倒影的山高表：載入時烤一次，分給所有執行緒
	const double T0 = FPlatformTime::Seconds();
	const int32 TabW = Atlas.tab.w, TabH = Atlas.tab.h;
	UVolumeTexture* V = UVolumeTexture::CreateTransient(TabW, TabH, kIsleTabA, PF_FloatR11G11B10, TEXT("AzrIsleTab"));
	if (!V || !V->GetPlatformData() || V->GetPlatformData()->Mips.Num() == 0) { UE_LOG(LogAzrIsland, Warning, TEXT("建不出島倒影的山高表：azr.OceanIsleTab 1 沒有作用")); return; }
	V->SRGB = false; V->Filter = TF_Bilinear; V->AddressMode = TA_Wrap; V->CompressionSettings = TC_HDR; V->NeverStream = true;
	FTexture2DMipMap& VMip = V->GetPlatformData()->Mips[0];
	FFloat3Packed* Out = static_cast<FFloat3Packed*>(VMip.BulkData.Lock(LOCK_READ_WRITE));
	FMemory::Memzero(Out, SIZE_T(TabW) * TabH * kIsleTabA * sizeof(FFloat3Packed));
	ParallelFor(kIsleTabA * Count, [&Fields, &Atlas, Out, TabW, TabH](int32 Q)
	{
		const int32 A = Q % kIsleTabA, K = Q / kIsleTabA; const AtlasTile B = Atlas.tab.t[size_t(K)];
		std::vector<float> D(size_t(B.n) * B.n * 3);
		BuildIsleTabDir(Fields[size_t(K)], A, D.data(), B.n);
		for (int32 J = 0; J < B.n; J++) for (int32 I = 0; I < B.n; I++) { const float* P = &D[(size_t(J) * B.n + I) * 3]; Out[(size_t(A) * TabH + B.y + J) * TabW + B.x + I] = FFloat3Packed(FLinearColor(P[0], P[1], P[2])); }
	});
	VMip.BulkData.Unlock();
	V->UpdateResource();
	IsleTab = V;
	UE_LOG(LogAzrIsland, Log, TEXT("島倒影的山高表：%d×%d×%d，烤了 %.2f 秒"), TabW, TabH, kIsleTabA, FPlatformTime::Seconds() - T0);
}

void AAzrIslandActor::UpdateLook()
{
	const AAzrWeatherDirector* D = AAzrWeatherDirector::Find(GetWorld());
	const int32 Look = D ? D->Target().I(azrw::P::CloudLook) : 0;
	if (!bBuilt) return;
	const int32 Tiles = FMath::Clamp(CVarTreeTiles.GetValueOnGameThread(), 1, 16), TreeMesh = CVarTreeMesh.GetValueOnGameThread(), Ground = CVarGround.GetValueOnGameThread();
	const bool bTrees = CVarTrees.GetValueOnGameThread() != 0, bMap = D && D->IsleShadowReplacesCasters(), bTreeShadow = !bMap && CVarTreeShadow.GetValueOnGameThread() != 0, bRockOn = CVarRock.GetValueOnGameThread() != 0, bRockShadow = !bMap && CVarRockShadow.GetValueOnGameThread() != 0;      // bMap＝影子改查算好的圖（azr.IsleShadowMap 1）
	const FIntVector4 Key(Tiles, TreeMesh, Ground, (bTrees ? 1 : 0) | (bTreeShadow ? 2 : 0) | (bRockOn ? 4 : 0) | (bRockShadow ? 8 : 0) | (CVarTrim.GetValueOnGameThread() != 0 ? 16 : 0) | (CVarTreeCards.GetValueOnGameThread() != 0 ? 32 : 0) | (FMath::Clamp(CVarTreePaint.GetValueOnGameThread(), 0, 2) << 6));
	if (Look == LookApplied && Key == SwitchApplied) return;
	if (LookApplied >= 0 && (Tiles != SwitchApplied.X || TreeMesh != SwitchApplied.Y || (Key.W >> 6) != (SwitchApplied.W >> 6)))      // 換網格、換分塊要重種（只有量測時才會改）
	{
		ClearGroves();
		PlantGroves();
	}
	LookApplied = Look; SwitchApplied = Key;
	UMaterialInterface* Real = Look == 1 ? Cast<UMaterialInterface>(RealTerrainMaterial.TryLoad()) : nullptr;
	if (Real && bPainted && bTrees && Ground != 2 && Ground != 3)      // 2、3 只給量地面的時間用：沒有樹冠
	{
		const TCHAR* Path = Ground == 4 ? TEXT("/Game/AzrWeather/Materials/M_AzrIslandReal_TreeFast.M_AzrIslandReal_TreeFast") : TEXT("/Game/AzrWeather/Materials/M_AzrIslandReal_Tree.M_AzrIslandReal_Tree");
		if (UMaterialInterface* T = LoadObject<UMaterialInterface>(nullptr, Path)) Real = T;
		else UE_LOG(LogAzrIsland, Error, TEXT("找不到 %s：島上看不到樹。先跑 canopy_bake.py 和 build_island_real.py（azr.IsleGround 4 還要 make_island_slope.py 的兩張圖）"), Path);
	}
	else if (Real && (Ground == 1 || Ground == 2 || Ground == 4))
	{
		const TCHAR* Path = Ground == 4 ? TEXT("/Game/AzrWeather/Materials/M_AzrIslandReal_Fast.M_AzrIslandReal_Fast") : Ground == 1 ? TEXT("/Game/AzrWeather/Materials/M_AzrIslandReal_One.M_AzrIslandReal_One") : TEXT("/Game/AzrWeather/Materials/M_AzrIslandReal_NoNear.M_AzrIslandReal_NoNear");
		if (UMaterialInterface* T = LoadObject<UMaterialInterface>(nullptr, Path)) Real = T;
		else UE_LOG(LogAzrIsland, Error, TEXT("找不到 %s：地面還是現在的材質，這一項的數字不算（1、4 要先跑 build_island_real.py，4 還要 make_island_slope.py 的兩張圖，2 要加 AZR_ISLE_TESTS=1）"), Path);
	}
	UMaterialInterface* Mat = Real ? Real : TerrainMaterial ? TerrainMaterial.Get() : LoadObject<UMaterialInterface>(nullptr, DefaultTerrainMaterial);
	GroundMid = Real ? WithCanopy(Real, bPainted && bTrees) : nullptr;
	if (GroundMid) { Mat = GroundMid; GroundMid->SetScalarParameterValue(TEXT("IsleTrim"), CVarTrim.GetValueOnGameThread() != 0 ? 1.f : 0.f); }
	if (Ground == 3) Mat = UMaterial::GetDefaultMaterial(MD_Surface);      // 只量時間：引擎的灰格子，看島的形狀和地面材質各花多少
	for (UProceduralMeshComponent* C : TileComponents) for (int32 L = 0; L < C->GetNumSections(); L++) C->SetMaterial(L, Mat);
	for (UInstancedStaticMeshComponent* C : Groves) { C->SetVisibility(Real != nullptr && bTrees); C->SetCastShadow(bTreeShadow); }
	for (UInstancedStaticMeshComponent* C : Cards) C->SetVisibility(Real != nullptr && bTrees && CVarTreeCards.GetValueOnGameThread() != 0);
	const bool bRock = RockTiles.Num() > 0 && (Real || TileComponents.Num() == 0);      // 真立體的島自己投影子：看到的和投影子的是同一份，影子才不會一塊塊忽有忽無
	for (UStaticMeshComponent* C : RockTiles) { C->SetMaterial(0, Mat); C->SetVisibility(bRock && bRockOn); C->SetCastShadow(bRockShadow); }
	for (UProceduralMeshComponent* C : TileComponents) C->SetVisibility(!bRock);
	for (UStaticMeshComponent* C : ShadowTiles) { if (TerrainMaterial) C->SetMaterial(0, TerrainMaterial); C->SetVisibility(!bRock); }
}

void AAzrIslandActor::ClearGroves()
{
	for (UInstancedStaticMeshComponent* C : Groves) if (C) C->DestroyComponent();
	for (UInstancedStaticMeshComponent* C : Cards) if (C) C->DestroyComponent();
	Groves.Reset(); Cards.Reset(); bPainted = false;
}

UMaterialInstanceDynamic* AAzrIslandActor::WithCanopy(UMaterialInterface* M, bool bTreesOn)
{
	UMaterialInstanceDynamic* D = M ? UMaterialInstanceDynamic::Create(M, this) : nullptr;
	if (!D || !bTreesOn) return D;
	D->SetTextureParameterValue(TEXT("CanopyCells"), CanopyCells); D->SetTextureParameterValue(TEXT("CanopyCover"), CanopyCover); D->SetVectorParameterValue(TEXT("CanopyGrid"), CanopyGrid);
	return D;
}

namespace
{
	/** 開場時在記憶體裡建一張 RGBA 圖（線性）。bMips＝遠看要平均的，存成 R5G6B5（一半大；A 沒有用到，G 是 0 才跳過，所以不是 0 的不能捨成 0） */
	UTexture2D* MakeTexture(const TCHAR* Name, const std::vector<uint8_t>& Rgba, int32 N, bool bMips)
	{
		UTexture2D* T = UTexture2D::CreateTransient(N, N, bMips ? PF_R5G6B5_UNORM : PF_R8G8B8A8, MakeUniqueObjectName(GetTransientPackage(), UTexture2D::StaticClass(), Name));      // 同名會蓋掉前一座島的那張：每座島都變成最後一座的樹影、遠處林色
		if (!T || !T->GetPlatformData() || T->GetPlatformData()->Mips.Num() == 0 || Rgba.size() != size_t(N) * N * 4) return nullptr;
		T->SRGB = false; T->Filter = bMips ? TF_Trilinear : TF_Nearest; T->AddressX = TA_Clamp; T->AddressY = TA_Clamp; T->CompressionSettings = TC_VectorDisplacementmap; T->NeverStream = true;
		std::vector<uint8_t> Lv = Rgba;
		for (int32 S = N, L = 0;; L++)
		{
			FTexture2DMipMap* Mip = L == 0 ? &T->GetPlatformData()->Mips[0] : new FTexture2DMipMap(S, S, 1);
			if (L > 0) T->GetPlatformData()->Mips.Add(Mip);
			std::vector<uint16_t> Pk; if (bMips) { Pk.resize(Lv.size() / 4); for (size_t k = 0; k < Pk.size(); k++) { const uint8_t* q = &Lv[k * 4]; Pk[k] = uint16_t((q[0] * 31 + 127) / 255 << 11 | (q[1] ? std::max(1, (q[1] * 63 + 127) / 255) : 0) << 5 | (q[2] * 31 + 127) / 255); } }
			const void* Src = bMips ? static_cast<const void*>(Pk.data()) : Lv.data(); const int64 Bytes = bMips ? int64(Pk.size()) * 2 : int64(Lv.size());
			void* P = L == 0 ? Mip->BulkData.Lock(LOCK_READ_WRITE) : (Mip->BulkData.Lock(LOCK_READ_WRITE), Mip->BulkData.Realloc(Bytes));
			FMemory::Memcpy(P, Src, Bytes); Mip->BulkData.Unlock();
			if (!bMips || S <= 1) break;
			const int32 H = S / 2; std::vector<uint8_t> Q(size_t(H) * H * 4);
			for (int32 y = 0; y < H; y++) for (int32 x = 0; x < H; x++) for (int32 c = 0; c < 4; c++)
				Q[(size_t(y) * H + x) * 4 + c] = uint8_t((Lv[(size_t(y * 2) * S + x * 2) * 4 + c] + Lv[(size_t(y * 2) * S + x * 2 + 1) * 4 + c] + Lv[(size_t(y * 2 + 1) * S + x * 2) * 4 + c] + Lv[(size_t(y * 2 + 1) * S + x * 2 + 1) * 4 + c] + 2) / 4);
			Lv.swap(Q); S = H;
		}
		T->UpdateResource();
		return T;
	}
}

UMaterialInstanceDynamic* AAzrIslandActor::CardMid(int32 G, UMaterialInterface* M)
{
	if (Lead.IsValid()) return Lead->CardMid(G, M);      // 每座島的樹長一樣：共用主島的十份，每格只要寫一次
	if (CardMids.Num() < 10) CardMids.SetNum(10);
	if (!CardMids[G]) { CardMids[G] = UMaterialInstanceDynamic::Create(M, this); if (G >= 5) CardMids[G]->SetScalarParameterValue(TEXT("CardRidge"), 1.f); }
	return CardMids[G];
}

void AAzrIslandActor::PlantGroves()
{
	TArray<UStaticMesh*> Meshes;
	// 樹改用貼圖：不載入多邊形的樹。手機另外一套，不走這裡
	const int32 Paint = CVarTreePaint.GetValueOnGameThread(); const bool bPaint = Paint == 2 || (Paint == 1 && DoesPlatformSupportNanite(GMaxRHIShaderPlatform));
	bPainted = false;
	const int32 Tiles = FMath::Clamp(CVarTreeTiles.GetValueOnGameThread(), 1, 16);
	const TCHAR* Prefix = CVarTreeMesh.GetValueOnGameThread() == 1 ? TEXT("SM_AzrGroveVox_") : TEXT("SM_AzrGrove_");
	if (!bPaint) for (const TCHAR* K : {TEXT("A"), TEXT("B"), TEXT("C"), TEXT("D"), TEXT("E")})      // 闊葉混合、平頂寬冠、松、灌叢、高矮雜木（tools/ue/make_grove_meshes.py）
		if (UStaticMesh* S = LoadObject<UStaticMesh>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Meshes/%s%s.%s%s"), Prefix, K, Prefix, K), nullptr, LOAD_Quiet | LOAD_NoWarn)) Meshes.Add(S);
	UStaticMesh* CardMesh = nullptr; TArray<UMaterialInterface*> CardMats;
	if (bPaint)
	{
		CardMesh = LoadObject<UStaticMesh>(nullptr, TEXT("/Game/AzrWeather/Meshes/SM_AzrGroveCard.SM_AzrGroveCard"), nullptr, LOAD_Quiet | LOAD_NoWarn);
		for (const TCHAR* K : {TEXT("A"), TEXT("B"), TEXT("C"), TEXT("D"), TEXT("E")}) if (UMaterialInterface* I = LoadObject<UMaterialInterface>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Materials/M_AzrGroveCard_%s.M_AzrGroveCard_%s"), K, K), nullptr, LOAD_Quiet | LOAD_NoWarn)) CardMats.Add(I);
		if (!CardMesh || CardMats.Num() < 5) { UE_LOG(LogAzrIsland, Error, TEXT("缺樹的圖片（SM_AzrGroveCard、M_AzrGroveCard 的五個實例）：島上不種樹。先跑 tools/ue/canopy_bake.py 和 ue/Scripts/build_island_real.py")); return; }
	}
	else if (Meshes.Num() < 5) { UE_LOG(LogAzrIsland, Warning, TEXT("沒有樹的網格（先跑 ue/Scripts/build_island_real.py）：島上不種樹")); return; }
	const FVector C0 = GetActorLocation() * 0.01;
	const double Step = GroveSpacingM;
	const int32 N = FMath::CeilToInt32(2.0 * IslandHalfM / Step);
	std::vector<uint8_t> Cells4; if (bPaint) Cells4.assign(size_t(N) * N * 4, 0);
	TArray<TArray<FTransform>> Rows[10];      // 後五組：稜線上的樹圖片（只有貼圖的樹分出來）
	for (auto& R : Rows) R.SetNum(N);
	ParallelFor(N, [&](int32 J)
	{
		for (int32 I = 0; I < N; I++)
		{
			const double X = C0.X - IslandHalfM + (I + 0.15 + 0.7 * Hash01(I, J + 7001)) * Step, Y = C0.Y - IslandHalfM + (J + 0.15 + 0.7 * Hash01(I + 9001, J)) * Step;
			auto H = [this](double A, double B) { if (RockMap) return float(RockHeight(A, B)); return GroundHeightAt(FVector(A, B, 0.0) * 100.0) * 0.01f; };
			const float Z = H(X, Y);
			if (Z < 6.f) continue;
			const FVector Nrm = FVector(H(X - 12, Y) - H(X + 12, Y), H(X, Y - 12) - H(X, Y + 12), 24.0).GetSafeNormal();
			const float Bowl = 0.25f * (H(X - IslandValleyR, Y) + H(X + IslandValleyR, Y) + H(X, Y - IslandValleyR) + H(X, Y + IslandValleyR)) - Z;      // 四周平均比這裡高多少公尺；負的＝這裡是稜線
			const float Valley = ValleyAmount(Bowl, float(Nrm.Z)) * FMath::SmoothStep(8.f, 30.f, Z), F0 = ForestAmount(X, Y, Z, float(Nrm.Z));
			const float F = FMath::Lerp(F0, FMath::Max(F0 * FMath::Lerp(0.88f, 1.f, Valley), 0.92f * Valley), IslandValleyTrees);      // 谷底連成一條林帶，坡面上變疏
			// 林子裡種滿；陡坡上散著灌叢；草地上零星幾叢
			const float Pick = Hash01(I + 313, J + 717), Scatter = FMath::Lerp(FMath::Lerp(0.16f, 0.13f, IslandValleyTrees), 0.035f, FMath::SmoothStep(0.78f, 0.90f, float(Nrm.Z))) * FMath::SmoothStep(0.56f, 0.70f, float(Nrm.Z)) * (1.f - 0.9f * ScarAmount(X, Y)) * FMath::Lerp(1.f, 2.4f * FMath::SmoothStep(0.45f, 0.75f, float(Noise01(X / 230.0 + 3.0, Y / 230.0 + 3.0))), FMath::SmoothStep(950.f, 1350.f, Z));      // 高處的散樹一群一群，中間留空地
			if (Pick > FMath::Max(F * 0.96f, Scatter)) continue;
			const float K = Hash01(I + 41, J + 97);
			// 林緣、陡坡、零星的多半是灌叢
			const float Low = FMath::Lerp(0.62f, 0.10f, FMath::SmoothStep(0.25f, 0.75f, F)) + 0.25f * (1.f - FMath::SmoothStep(0.66f, 0.80f, float(Nrm.Z)));
			// 緩草坡上孤零零的一叢不用矮灌叢：它很扁，斜看像樹被切掉只剩一截
			const float Lone = FMath::SmoothStep(0.80f, 0.90f, float(Nrm.Z)) * (1.f - FMath::SmoothStep(0.15f, 0.45f, F));
			// 樹種照第三關林地（導演 12-20 17:51；網頁版 TreeField.ts 的 islandTreeKind）：160 m 一片，低處有成片竹林、高處有成片針葉林，其餘兩種闊葉大樹；陡坡、林緣的矮灌叢照舊
			const double Wx = X + 46.0 * FMath::Sin(Y * 0.019 + 1.3) + 23.0 * FMath::Sin(Y * 0.061 + X * 0.013), Wy = Y + 46.0 * FMath::Sin(X * 0.021 + 0.7) + 23.0 * FMath::Sin(X * 0.057 - Y * 0.011);
			const float Patch = Hash01(FMath::FloorToInt32(Wx / 160.0) + 2003, FMath::FloorToInt32(Wy / 160.0) + 4001), R1 = Hash01(I + 613, J + 11);
			const int32 Kind = Z < 380.f && Patch < 0.12f && Lone < 0.5f ? (R1 < 0.8f ? 4 : 1) : K < Low * (1.f - Lone) ? 3 : Z > 650.f && Patch > 0.62f ? (R1 < 0.85f ? 2 : 0) : R1 < 0.53f ? 0 : 1;
			const FQuat Q = FQuat::FindBetweenNormals(FVector::UpVector, Nrm) * FQuat(FVector::UpVector, Hash01(I, J) * UE_TWO_PI);
			if (bPaint) { const double Sc = FMath::Lerp(0.75f, 1.3f, Hash01(I + 5, J + 5)) * FMath::Lerp(0.7f, 1.f, F); AzrCanopyCell(&Cells4[(size_t(J) * N + I) * 4], (X - (C0.X - IslandHalfM)) / Step - I, (Y - (C0.Y - IslandHalfM)) / Step - J, Hash01(I, J), Kind, Sc); }
			Rows[bPaint && Kind != 3 && Bowl < -IslandRidgeM ? Kind + 5 : Kind][J].Emplace(Q, FVector(X, Y, Z) * 100.0, FVector(FMath::Lerp(0.75f, 1.3f, Hash01(I + 5, J + 5)) * FMath::Lerp(0.7f, 1.f, F)));
		}
	});
	int32 Total = 0;
	if (bPaint)
	{
		const double T0 = FPlatformTime::Seconds(); std::vector<uint8_t> Cover; const int32 M = AzrCanopyMaps(Cells4, N, Cover, Lead.IsValid() ? FMath::Clamp(FMath::DivideAndRoundUp(N * 1293, 64000) * 64, 256, 2048) : 2048);      // 別的島：一格和主島一樣約 16 m，看起來才一樣，也省約 70 MB
		CanopyCells = MakeTexture(TEXT("AzrCanopyCells"), Cells4, N, false); CanopyCover = MakeTexture(TEXT("AzrCanopyCover"), Cover, M, true);
		if (!CanopyCells || !CanopyCover) { UE_LOG(LogAzrIsland, Error, TEXT("建不出樹冠分布圖：島上不種樹")); return; }
		CanopyGrid = FLinearColor(float(C0.X - IslandHalfM), float(C0.Y - IslandHalfM), float(Step), float(N)); bPainted = true;
		UE_LOG(LogAzrIsland, Log, TEXT("樹冠分布圖：%d×%d、%d×%d，%.2f 秒"), N, N, M, M, FPlatformTime::Seconds() - T0);
	}
	const double TileCm = 200.0 * IslandHalfM / Tiles;
	for (int32 G = 0; G < 10; G++)
	{
		const int32 K = G % 5; const bool bRidge = G >= 5; int32 Num = 0; for (const TArray<FTransform>& R : Rows[G]) Num += R.Num();
		if (Num == 0) continue;
		UMaterialInterface* CardMat = bPaint ? CardMats[K] : nullptr;
		if (CardMat) CardMat = CardMid(G, CardMat);
		if (bRidge) UE_LOG(LogAzrIsland, Log, TEXT("稜線上的樹：第 %d 種 %d 叢"), K, Num);
		// 分塊時每一塊自己的範圍比較小：鏡頭外的整塊不送；樹的位置、大小完全一樣
		TArray<TArray<FTransform>> Cells; Cells.SetNum(Tiles * Tiles);
		for (TArray<FTransform>& R : Rows[G]) for (const FTransform& T : R)
		{
			const FVector P = T.GetLocation();
			const int32 U = FMath::Clamp(int32((P.X - (C0.X - IslandHalfM) * 100.0) / TileCm), 0, Tiles - 1), V = FMath::Clamp(int32((P.Y - (C0.Y - IslandHalfM) * 100.0) / TileCm), 0, Tiles - 1);
			Cells[U * Tiles + V].Add(T);
		}
		for (const TArray<FTransform>& All : Cells)
		{
			if (All.Num() == 0) continue;
			if (bPaint)
			{
				UInstancedStaticMeshComponent* C = NewObject<UInstancedStaticMeshComponent>(this);
				C->SetStaticMesh(CardMesh); C->SetMaterial(0, CardMat);
				C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(RootComponent); C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
				C->SetCullDistances(890000, 902000);      // 著色器在 9 km 剛好淡完（AZR_CARD_DIST、AZR_CARD_FAR），再遠的一片都不送
				FBox Bx(ForceInit); for (const FTransform& T : All) Bx += T.GetLocation();
				C->SetCachedMaxDrawDistance(float(912000.0 + Bx.GetExtent().Size() + 3000.0));      // 整塊都在 9 km 外就連送都不送：七座島幾十萬片，不必叫顯示卡一片片丟
				C->SetCastShadow(false);      // 影子由地面那層的樹冠貼圖畫（AzrCanopy.ush），不用再畫一次陰影貼圖
				C->bAffectDistanceFieldLighting = false; C->bAffectDynamicIndirectLighting = false; C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bVisibleInRayTracing = false;
				C->RegisterComponent();
				C->AddInstances(All, false, true, false);
				Cards.Add(C); Total += All.Num();
				continue;
			}
			// 有 Nanite 時引擎自己依遠近簡化；沒有的平台（手機）改用會依距離換網格、整群剔除的元件，不然每一叢都畫滿
			UInstancedStaticMeshComponent* C = NewObject<UInstancedStaticMeshComponent>(this, DoesPlatformSupportNanite(GMaxRHIShaderPlatform) ? UInstancedStaticMeshComponent::StaticClass() : UHierarchicalInstancedStaticMeshComponent::StaticClass());
			C->SetStaticMesh(Meshes[K]);
			C->SetMobility(EComponentMobility::Movable);
			C->SetupAttachment(RootComponent);
			C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
			C->bAffectDistanceFieldLighting = false;
			C->bAffectDynamicIndirectLighting = false;
			C->RegisterComponent();
			C->AddInstances(All, false, true, false);
			Groves.Add(C);
			Total += All.Num();
		}
	}
	UE_LOG(LogAzrIsland, Log, TEXT("樹叢 %d 叢、%d 份元件（%s，每叢 4～8 棵加灌木；灌叢沒有喬木）"), Total, bPaint ? Cards.Num() : Groves.Num(), bPaint ? TEXT("貼圖") : Prefix);
}

void AAzrIslandActor::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	UpdateLook();
	if (const AAzrWeatherDirector* D = AAzrWeatherDirector::Find(GetWorld()))
	{      // 別的島沒有自己的 CardMids（CardMid）
		D->ApplyIsleShadowNow(GroundMid);
		for (UMaterialInstanceDynamic* M : CardMids) D->ApplyIsleShadowNow(M);
	}
	UpdateLods(false);
	if (!Lead.IsValid()) WarmCards();
}

// 樹離鏡頭 9 公里內才畫，讀取時島都在遠處，一片也沒畫到；飛近島時才第一次用到那幾個著色器（12-31 遊戲電腦：第一關 36 秒、第二關 71 秒、核爆 39 秒）。
// 讀取時把每種樹各擺一片在前方 150 公尺（讀取頁蓋著），兩格動、兩格不動，做法同 AAzrGroundUnits::Warm。真的擺了才登記：先登記、後來換成沒有島的第三關，會永遠等不到、不能起飛
void AAzrIslandActor::WarmCards()
{
	static const TCHAR* const WarmName = TEXT("島上的樹");
	if (FAzrPrewarm::Get().Done()) { for (UInstancedStaticMeshComponent* C : CardWarm) if (C) C->DestroyComponent(); CardWarm.Reset(); return; }
	if (!bPainted || CardMids.Num() == 0) return;
	if (!FAzrPrewarm::Get().Drawing()) return;
	const APlayerController* PC = GetWorld()->GetFirstPlayerController(); if (!PC || !PC->PlayerCameraManager) return;
	const FVector Eye = PC->PlayerCameraManager->GetCameraLocation(); FVector Fw = PC->PlayerCameraManager->GetCameraRotation().Vector(), Rt = (FVector::UpVector ^ Fw).GetSafeNormal(); if (Rt.IsZero()) Rt = FVector::RightVector;
	if (CardWarm.IsEmpty())
	{
		UStaticMesh* Mesh = nullptr; for (const UInstancedStaticMeshComponent* C : Cards) if (C) { Mesh = C->GetStaticMesh(); break; }
		for (UMaterialInstanceDynamic* M : CardMids)
		{
			if (!M || !Mesh) continue;
			UInstancedStaticMeshComponent* C = NewObject<UInstancedStaticMeshComponent>(this); C->SetStaticMesh(Mesh); C->SetMaterial(0, M); C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(RootComponent); C->SetUsingAbsoluteLocation(true); C->SetUsingAbsoluteRotation(true); C->SetUsingAbsoluteScale(true);
			C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetCastShadow(false); C->bAffectDistanceFieldLighting = false; C->bAffectDynamicIndirectLighting = false; C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bVisibleInRayTracing = false;
			C->RegisterComponent(); C->AddInstance(FTransform::Identity); CardWarm.Add(C);
		}
	}
	// 單數格停在原地（同 FAzrCombat::Warm）
	const double Nudge = GFrameCounter % 4 < 2 ? 50 : 0; if (GFrameCounter % 2 == 0) for (int32 I = 0; I < CardWarm.Num(); I++) CardWarm[I]->SetWorldLocation(Eye + Fw * 15000 + Rt * ((I - 4.5) * 1200 + Nudge));
	if (!CardWarm.IsEmpty()) { FAzrPrewarm::Get().Add(WarmName); FAzrPrewarm::Get().Mark(WarmName); }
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

double AAzrIslandActor::OwnHeightM(double NorthM, double EastM) const
{
	if (RockMap)
	{
		const azrw::IsleHeights& R = *RockMap; const double End = (R.n - 1) * R.cell;
		if (NorthM >= R.x0 && EastM >= R.y0 && NorthM <= R.x0 + End && EastM <= R.y0 + End) return FMath::Max(0.0, RockHeight(NorthM, EastM));
		if (bUseWebWorldPosition) return 0.0;      // 立體島的高度檔蓋住整座島，外面是海
	}
	return FMath::Max(0.0, GroundHeightAt(FVector(NorthM, EastM, 0.0) * 100.0) / 100.0);
}

double AAzrIslandActor::LandHeightM(double NorthM, double EastM) const
{
	if (Lead.IsValid()) return Lead->LandHeightM(NorthM, EastM);
	double H = OwnHeightM(NorthM, EastM);
	for (const AAzrIslandActor* M : Mates) if (IsValid(M)) H = FMath::Max(H, M->OwnHeightM(NorthM, EastM));
	return H;
}

#if !UE_BUILD_SHIPPING
#include "StaticMeshResources.h"
// azr.IslandCheck：畫面上每座島的每個岩面頂點（世界座標）和 LandHeightM（撞地、敵機、飛彈、雷達、地面砲讀的）差多少，寫進記錄
static FAutoConsoleCommandWithWorld GAzrIslandCheck(TEXT("azr.IslandCheck"), TEXT("看得到的岩面和 LandHeightM 逐頂點比"), FConsoleCommandWithWorldDelegate::CreateLambda([](UWorld* W)
{
	const AAzrIslandActor* A = AAzrIslandActor::Find(W);
	if (!A) { UE_LOG(LogAzrIsland, Error, TEXT("[島核對] 沒有島")); return; }
	for (const AAzrIslandActor* M : A->AllIsles())
	{
		TInlineComponentArray<UStaticMeshComponent*> Cs(M); TArray<float> D; double TopSee = 0, TopRead = 0; FBox B(ForceInit); int32 Under = 0;      // Under＝埋在別座島底下、看不到的點
		for (const UStaticMeshComponent* C : Cs)
		{
			const UStaticMesh* S = C->GetStaticMesh();
			if (!S || !S->GetName().StartsWith(TEXT("SM_AzrRock_")) || !S->GetRenderData()) continue;
			const FPositionVertexBuffer& P = S->GetRenderData()->LODResources[0].VertexBuffers.PositionVertexBuffer; const FTransform T = C->GetComponentTransform();
			for (uint32 I = 0; I < P.GetNumVertices(); I++)
			{
				const FVector V = T.TransformPosition(FVector(P.VertexPosition(I))) / 100.0;
				if (V.Z < 2) continue;
				const double H = A->LandHeightM(V.X, V.Y);
				if (H > M->OwnHeightM(V.X, V.Y) + .01) { Under++; continue; }
				D.Add(float(FMath::Abs(H - V.Z))); TopSee = FMath::Max(TopSee, V.Z); TopRead = FMath::Max(TopRead, H); B += V;
			}
		}
		if (D.Num() == 0) { UE_LOG(LogAzrIsland, Error, TEXT("[島核對] %s：沒有岩面頂點"), *M->GetName()); continue; }
		D.Sort();
		UE_LOG(LogAzrIsland, Log, TEXT("[島核對] 中心 北 %.0f 東 %.0f：%d 點（另有 %d 點埋在別座島裡），差 中位 %.2f、九成 %.2f、99%% %.2f、最大 %.1f m；最高 看到 %.1f、讀到 %.1f m"), B.GetCenter().X, B.GetCenter().Y, D.Num(), Under, D[D.Num() / 2], D[D.Num() * 9 / 10], D[int64(D.Num()) * 99 / 100], D.Last(), TopSee, TopRead);
	}
}));
// azr.IslandUse 1／2／0：飛行中直接換關的島（測試用；正式換關在讀取畫面後面叫 UseMap）
static FAutoConsoleCommandWithWorldAndArgs GAzrIslandUse(TEXT("azr.IslandUse"), TEXT("換成第幾關的島"), FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>& Args, UWorld* W)
{
	if (AAzrIslandActor* A = AAzrIslandActor::Find(W)) { const double T0 = FPlatformTime::Seconds(); const bool bOk = Args.Num() > 0 && A->UseMap(FCString::Atoi(*Args[0])); UE_LOG(LogAzrIsland, Log, TEXT("換關的島：%s，%d 座，%.1f 秒"), bOk ? TEXT("成功") : TEXT("失敗"), A->AllIsles().Num(), FPlatformTime::Seconds() - T0); }
}));
#endif
