// 見 AzrOceanActor.h。未實測（盲寫，ROG 整批編譯）。
#include "AzrOceanActor.h"
#include "AzrSeaTile.h"
#include "AzrGroundCore.h"
#include "AzrIslandActor.h"
#include "AzrStage3Actor.h"
#include "AzrWeatherDirector.h"
#include "Core/AzrTrueSun.h"
#include "AzrCloudPass.h"
#include "AzrOceanWave.h"
#include "AzrPrewarm.h"
#include "EngineUtils.h"
#include "Engine/Texture2D.h"
#include "Engine/VolumeTexture.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Camera/PlayerCameraManager.h"
#include "Engine/World.h"
#include "Kismet/GameplayStatics.h"
#include "Kismet/KismetMaterialLibrary.h"
#include "Kismet/KismetRenderingLibrary.h"
#include "Materials/Material.h"
#include "Materials/MaterialInterface.h"
#include "Materials/MaterialParameterCollection.h"
#include "ProceduralMeshComponent.h"
#include "Misc/ScopeExit.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrOcean, Log, All);

namespace
{
	const TCHAR* DefaultOceanMaterial = TEXT("/Game/AzrWeather/Materials/M_AzrOcean.M_AzrOcean");
	const TCHAR* DefaultMPC = TEXT("/Game/AzrWeather/MPC_AzrWeather.MPC_AzrWeather");
	const TCHAR* DefaultOceanMaterialV2 = TEXT("/Game/AzrWeather/Materials/M_AzrOceanV2.M_AzrOceanV2");
	/** 第三關：同一片海，淡水河染成深濁綠（build_ground_content.py 的 build_ocean_v2(river)） */
	const TCHAR* Stage3OceanMaterialV2 = TEXT("/Game/AzrWeather/Materials/M_AzrOceanV2_S3.M_AzrOceanV2_S3");
	// 新海面（OceanV2）的 MPC 名稱
	const FName NV2(TEXT("OceanV2")), NV2Swell(TEXT("OceanV2Swell")), NV2Fetch(TEXT("OceanV2FetchKm")), NV2Cap(TEXT("OceanV2Whitecap")), NV2Surf(TEXT("OceanV2Surf")),
		NV2ShoreFoam(TEXT("OceanV2ShoreFoam")), NV2Shallow(TEXT("OceanV2ShallowM")), NV2Deep(TEXT("OceanV2DeepM")), NV2Sss(TEXT("OceanV2CrestSSS")), NV2MinRough(TEXT("OceanV2MinRough")),
		NV2PackGain(TEXT("OceanV2PackGain")), NV2PackFoam(TEXT("OceanV2PackFoam")), NV2PackShore(TEXT("OceanV2PackShore")), NV2PackMisc(TEXT("OceanV2PackMisc")),
		NShoreBox(TEXT("OceanShoreBox")), NIsleDisc(TEXT("OceanIsleDisc")), NShoreTex(TEXT("OceanShoreTex"));
	// MPC 名稱（先建好 FName，不每格查名稱表）
	const FName NWaveHeight(TEXT("OceanWaveHeightM")), NWaveLength(TEXT("OceanWaveLengthM")), NWaveDir(TEXT("OceanWaveDir")),
		NWind(TEXT("CloudWindSpeedMS")), NChop(TEXT("OceanChoppiness")), NNormalK(TEXT("OceanNormalStrength")), NRough(TEXT("OceanRoughness")),
		NFoam(TEXT("OceanFoam")), NGrid(TEXT("OceanGrid")), NFine(TEXT("OceanGridFineKm")), NCoarse(TEXT("OceanGridCoarseKm")),
		NGridBright(TEXT("OceanGridBrightness")), NTimeScale(TEXT("OceanTimeScale")), NTimeSec(TEXT("OceanTimeSec")),
		NDisplace(TEXT("OceanDisplaceRangeM")), NPackWave(TEXT("OceanPackWave")), NPackShape(TEXT("OceanPackShape")),
		NPackGrid(TEXT("OceanPackGrid")), NGridOrigin(TEXT("OceanGridOrigin")), NSnapDelta(TEXT("OceanSnapDeltaCm"));
	// 省海面的時間：併進來就打開，邊飛邊看，看出變差才關（協調者 12-27 依導演 15:08「為啥一直關著」改的做法）。Skip 2、IsleTab 1、IsleCol 1 要一起開或一起關；OceanWave 1 專家還沒判
	TAutoConsoleVariable<int32> CVarOceanMesh(TEXT("azr.OceanMesh"), 3, TEXT("預設 3（12-27 雲端關雲同機位比過，ROG 還沒看；不對就退回 1；攝影大師 12-27 看過 1 的 ROG 兩段平飛和靜態；雲層專家只看了白天那段；導演 02:41 說遠處網格減半）。海面網格：0＝格線一路拉直（遠處變細長條，同一個像素重複算）；1＝外圈一圈圈減半；2＝再把 800 m 以外的格子放粗一倍、1,600 m 以外（那裡本來就沒有起伏）放寬得更快：3＝格距分三層（400 m 內照舊、800 m 內兩倍、1,600 m 內四倍），1,600 m 以外完全平，只留幾圈大三角形（以前要彎才留很多格）。三角形比一兩個像素還小時，顯示卡同一點會重複算。隨時可切，切的那一格會重建"));
	TAutoConsoleVariable<int32> CVarSeaLamps(TEXT("azr.SeaLamps"), 1, TEXT("爆炸、飛彈尾焰、曳光彈照不照海面（最亮的兩盞，算在海的材質裡）；0＝關，量時間用"));
	TAutoConsoleVariable<int32> CVarOceanSkip(TEXT("azr.OceanSkip"), 2, TEXT("海面著色：1＝結果不會用到的貼圖不讀（看不到的浪、起不了泡的拖尾、日落會被整份換掉的天色）；2＝再加上：太陽 9 度以下、夜裡，島的倒影只走一遍（畫面會有一點不同，要並排看過）；0＝全部照讀"));
	TAutoConsoleVariable<int32> CVarOceanIsleTab(TEXT("azr.OceanIsleTab"), 1, TEXT("海面的島倒影：1＝查事先算好的山高表（每點 1 次，打中島再查 5 次找位置）；0＝沿倒影方向走，最多 80 步【提案】"));
	TAutoConsoleVariable<int32> CVarOceanIsleCol(TEXT("azr.OceanIsleCol"), 1, TEXT("日落、夜晚島的倒影：1＝映出島真正的顏色（抓畫面上那座山，畫面外照天光和太陽算）；0＝照舊，只映一點空氣的顏色"));
	TAutoConsoleVariable<int32> CVarOceanNight(TEXT("azr.OceanNight"), 1, TEXT("預設 1（12-27 晚，雲端開雲並排看過，ROG 沒飛）。夜裡的海（太陽 -4 度以下）：1＝補上海面該映到的夜空（和日落同一段算法）和海水本身的散射，月亮的光路不動；0＝照舊，月光路以外接近全黑"));
	TAutoConsoleVariable<int32> CVarOceanNoise(TEXT("azr.OceanNoise"), 0, TEXT("日落、夜晚的浪紋和碎亮粒：1＝雜訊的亂數查 289×289 的小圖，1 次讀圖換 4 次亂數；0＝每點現算。浪的樣子一樣"));
	TAutoConsoleVariable<float> CVarSeaDuskDim(TEXT("azr.SeaDuskDim"), 1.f, TEXT("日落專用的天空：海面低角度映天空收掉的量，照 AzrTrueSun.cpp 的幾倍（0＝不收）。別份天空本來就是 0"));
	TAutoConsoleVariable<int32> CVarOceanFilter(TEXT("azr.OceanFilter"), 1, TEXT("海面柵紋濾波：1＝浪紋照一點蓋到的海面（沿視線拉長）平均，太細的收進粗糙度，也不用每格換的亂數，中遠景再濾寬 1.6 倍，飛起來不閃；2＝中遠景不加寬（0.60.1 的樣子，只給對照用）；0＝照舊"));
	TAutoConsoleVariable<int32> CVarOceanWave(TEXT("azr.OceanWave"), 1, TEXT("海面的三層浪：1＝每格先切成可拼接的法線貼圖，每點讀 6～8 次平面貼圖，浪紋和 0 一樣；0＝每點讀 12～20 次立體貼圖"));
	TAutoConsoleVariable<int32> CVarOceanSkyTab(TEXT("azr.OceanSkyTab"), 1, TEXT("海面映的天空：1＝左右平均那幾項每格先算成一張 128×32 的小圖，每點只讀一次；0＝每點現算幾十次。要 azr.CloudPass 開著"));
	TAutoConsoleVariable<int32> CVarOceanOff(TEXT("azr.OceanOff"), 0, TEXT("只給量時間用，畫面會不對：把某項關掉，數字相加。1 像素的浪、2 泡沫、4 島的倒影、8 雲影、16 天色與光路、32 水色濃淡、64 頂點起伏"));
}

AAzrOceanActor::AAzrOceanActor()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.bStartWithTickEnabled = true;
	Mesh = CreateDefaultSubobject<UProceduralMeshComponent>(TEXT("OceanMesh"));
	RootComponent = Mesh;
	Mesh->SetCastShadow(false);      // 平的海面投影子沒有意義
	Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
}

void AAzrOceanActor::BeginPlay()
{
	Super::BeginPlay();
	if (!WeatherMPC) WeatherMPC = LoadObject<UMaterialParameterCollection>(nullptr, DefaultMPC);
	if (!WeatherMPC) UE_LOG(LogAzrOcean, Warning, TEXT("找不到 %s（先跑 ue/Scripts/build_ground_content.py）；海面參數不會更新"), DefaultMPC);
	if (WeatherMPC) FAzrPrewarm::Get().Add(TEXT("海浪貼圖"));      // 讀取畫面等到浪的貼圖真的載好、切好才放行
	WaveVolReady();
	RebuildOcean();
	FollowCamera();
	PushParams(0.f);
}

void AAzrOceanActor::RebuildOcean()
{
	// 雲端用 CPU 算頂點，49 萬點的海一格要一分鐘：錄影檢查飛機時放大格距。正式畫面不要設
	static TAutoConsoleVariable<float> CVarStep(TEXT("azr.OceanStepM"), 0.f, TEXT("海面網格的格距 m（建海面之前設定；0＝照演員的設定）"));
	static TAutoConsoleVariable<int32> CVarSeaVolShadow(TEXT("azr.SeaVolShadow"), 1, TEXT("1＝海面自己穿過立體雲算雲影；0＝讀引擎的雲影圖（粗，雲端沒有顯示卡、只看飛機時才用）"));
	if (const float S0 = CVarStep.GetValueOnGameThread(); S0 > 0.f) StepM = FMath::Clamp(S0, 2.f, 200.f);
	azr::ground::OceanGridParams P;
	BuiltMesh = FMath::Clamp(CVarOceanMesh.GetValueOnGameThread(), 0, 3); P.rings = BuiltMesh > 0;
	P.innerHalfM = InnerHalfM; P.stepM = StepM; P.growth = Growth; P.outerHalfM = double(OuterHalfKm) * 1000.0;
	if (BuiltMesh > 1) { P.fineHalfM = 0.5 * InnerHalfM; P.growth = FMath::Max(double(Growth), 1.16); P.farGrowth = 1.4; }      // 【提案】
	if (BuiltMesh > 2) { P.fineHalfM = 0.25 * InnerHalfM; P.coarseLevels = 2; P.growth = P.farGrowth = 3.0; P.minSide = 12; }      // 【提案】
	const azr::ground::OceanMesh M = azr::ground::BuildOcean(P);
	// 切成幾十塊，鏡頭外的整塊不畫（導演 12-26 22:48「在看不見的地方，就不畫 or 省著畫」）：原本一整張 49 萬點，往前看時背後和兩旁也每格都算，機身四周實景那六面還要各算一次。
	// 頂點、三角形跟 BuildOcean 給的一模一樣，只是分開送；塊和塊的邊共用同一個位置，不會有縫
	int32 NV = 0, NT = 0; const int32 VertNum = int32(M.pos.size() / 3), TriNum = int32(M.idx.size() / 3);
	TArray<int32> LineTile;      // 舊格線：一軸上第幾格屬於 6 塊裡的哪一塊
	if (M.nx > 0) { const int32 Cells = M.nx - 1; LineTile.SetNum(Cells); for (int32 K = 0; K < 6; K++) for (int32 I = Cells * K / 6; I < Cells * (K + 1) / 6; I++) LineTile[I] = K; }
	TMap<int32, TArray<int32>> Parts;      // 第幾塊 → 裡面的三角形
	for (int32 K = 0; K < TriNum; K++)
	{
		int32 Key;
		if (M.nx > 0) { const int32 Cell = K / 2, Row = Cell / (M.nx - 1), Column = Cell % (M.nx - 1); Key = LineTile[Row] * 6 + LineTile[Column]; }
		else
		{
			double X = 0, Y = 0;
			for (int32 E = 0; E < 3; E++) { X += M.pos[size_t(M.idx[size_t(K) * 3 + E]) * 3] / 300.0; Y += M.pos[size_t(M.idx[size_t(K) * 3 + E]) * 3 + 1] / 300.0; }
			const double In = FMath::CeilToDouble(double(InnerHalfM) / StepM) * StepM, Far = FMath::Max(FMath::Abs(X), FMath::Abs(Y));
			if (Far < In) Key = FMath::Clamp(int32((Y + In) / (0.5 * In)), 0, 3) * 4 + FMath::Clamp(int32((X + In) / (0.5 * In)), 0, 3);      // 中間 4×4
			else Key = 16 + (Far > 20000.0 ? 8 : 0) + (X > 0 ? 4 : 0) + (Y > 0 ? 2 : 0) + (FMath::Abs(X) > FMath::Abs(Y) ? 1 : 0);      // 外圈：八個方位 × 20 km 內外
		}
		Parts.FindOrAdd(Key).Add(K);
	}
	for (UProceduralMeshComponent* C : Tiles) if (C) C->DestroyComponent();
	Tiles.Reset(); Mesh->ClearAllMeshSections();
	TArray<int32> Local; Local.Init(-1, VertNum); TArray<int32> Used;
	for (const TPair<int32, TArray<int32>>& Part : Parts)
	{
		TArray<FVector> V; TArray<FVector2D> UV; TArray<int32> Idx; Idx.Reserve(Part.Value.Num() * 3); FBox Box(ForceInit);
		for (const int32 K : Part.Value) for (int32 E = 0; E < 3; E++)
		{
			const int32 G = int32(M.idx[size_t(K) * 3 + (bFlipWinding && E > 0 ? 3 - E : E)]);
			if (Local[G] < 0)
			{
				const FVector Q(M.pos[size_t(G) * 3], M.pos[size_t(G) * 3 + 1], 0.0);
				Local[G] = V.Add(Q); Used.Add(G); UV.Add(FVector2D(Q.X / 100000.0, Q.Y / 100000.0)); Box += Q;
			}
			Idx.Add(Local[G]);
		}
		for (const int32 G : Used) Local[G] = -1;
		Used.Reset();
		// 剔除用的範圍：浪會上下左右動，引擎不知道。多放兩個沒有三角形用到的點把範圍撐開 60 m
		V.Add(Box.Min - FVector(6000.0, 6000.0, 6000.0)); V.Add(Box.Max + FVector(6000.0, 6000.0, 6000.0)); UV.Add(FVector2D::ZeroVector); UV.Add(FVector2D::ZeroVector);
		TArray<FVector> N; N.Init(FVector(0, 0, 1), V.Num()); TArray<FProcMeshTangent> Tg; Tg.Init(FProcMeshTangent(FVector(1, 0, 0), false), V.Num()); TArray<FColor> Col; Col.Init(FColor::White, V.Num());
		UProceduralMeshComponent* C = NewObject<UAzrSeaTile>(this);
		C->SetupAttachment(Mesh); C->SetCastShadow(false); C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->RegisterComponent();
		C->CreateMeshSection(0, V, Idx, N, UV, Col, Tg, false); Tiles.Add(C);
		NV += V.Num() - 2; NT += Idx.Num() / 3;
	}
	MakeV2Material();
	// 舊海面平常不畫，卻一直抓著離岸圖等貼圖 21 MB 顯存：遊戲裡先放掉，真的切回舊海面（OceanV2 0）才載
	const UWorld* const World = GetWorld();
	if (MaterialV2 && World && World->IsGameWorld() && GetScalar(NV2, 1.f) > 0.5f) { if (OceanMaterial) OldOcean = OceanMaterial.Get(); OceanMaterial = nullptr; MaterialV1 = nullptr; }
	else LoadOldOcean();
	for (UProceduralMeshComponent* C : Tiles) C->SetMaterial(0, MaterialV1 ? MaterialV1.Get() : static_cast<UMaterialInterface*>(MaterialV2));
	UE_LOG(LogAzrOcean, Log, TEXT("海面網格：%s、%d 頂點、%d 三角形，分 %d 塊"), M.nx > 0 ? TEXT("格線拉直") : TEXT("外圈一圈圈減半"), NV, NT, Tiles.Num());
}

void AAzrOceanActor::LoadOldOcean()
{
	UMaterialInterface* Mat = OceanMaterial;
	if (!Mat && !OldOcean.IsNull()) Mat = OldOcean.LoadSynchronous();
	if (!Mat) Mat = LoadObject<UMaterialInterface>(nullptr, DefaultOceanMaterial);
	if (!Mat)
	{
		UE_LOG(LogAzrOcean, Warning, TEXT("找不到海面材質 %s（先跑 ue/Scripts/build_ground_content.py）；改用引擎預設材質"), DefaultOceanMaterial);
		Mat = UMaterial::GetDefaultMaterial(MD_Surface);
	}
	MaterialV1 = Mat;
}

void AAzrOceanActor::DropIsle()
{
	bShoreBound = bIsleTab = false; ShoreRetry = 0; IsleDisc = FVector4(0, 0, 1e9, 1e9); if (!MaterialV2) return;
	for (const FName N : {NShoreTex, FName(TEXT("OceanIsleTab"))}) if (UTexture* T = nullptr; MaterialV2->GetTextureParameterDefaultValue(FHashedMaterialParameterInfo(N), T) && T) MaterialV2->SetTextureParameterValue(N, T);
}

void AAzrOceanActor::MakeV2Material()
{
	bStage3Sea = AAzrStage3Actor::Find(GetWorld()) != nullptr;
	UMaterialInterface* Mat2 = bStage3Sea ? LoadObject<UMaterialInterface>(nullptr, Stage3OceanMaterialV2, nullptr, LOAD_Quiet | LOAD_NoWarn) : nullptr;
	if (bStage3Sea && !Mat2) UE_LOG(LogAzrOcean, Warning, TEXT("找不到第三關的海面材質 %s（先跑 build_ground_content.py，AZR_GROUND_ONLY=ocean_s3）；河和海同色"), Stage3OceanMaterialV2);
	if (!Mat2) Mat2 = OceanMaterialV2;
	if (!Mat2) Mat2 = LoadObject<UMaterialInterface>(nullptr, DefaultOceanMaterialV2);
	MaterialV2 = Mat2 ? UMaterialInstanceDynamic::Create(Mat2, this) : nullptr;
	if (!MaterialV2) UE_LOG(LogAzrOcean, Warning, TEXT("找不到新海面材質 %s（先跑 ue/Scripts/build_ground_content.py）；OceanV2 開著也只會用舊海面"), DefaultOceanMaterialV2);
	SkyTabRT = nullptr; NoiseTab = nullptr; WaveRT.Reset(); bShoreBound = bIsleTab = false; ShoreRetry = 0; BlastBox = FLinearColor(0, 0, 0, 0); AppliedV2 = -1; SkyBound = -1; bSunVisOn = false;      // 新的材質還接著白圖（＝太陽沒被擋），下一格要重接，不然重建以後倒影不看雲（ROG 12-27 查到）
}

void AAzrOceanActor::FollowCamera()
{
	APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
	if (!Cam) return;
	const FVector C = Cam->GetCameraLocation();      // 這一格讀到的是上一格的鏡頭（鏡頭在所有 Tick 之後才更新）：中間方格比位移範圍大兩格，落後一格看不出來
	const double S = double(StepM) * (BuiltMesh > 2 ? 4.0 : BuiltMesh > 1 ? 2.0 : 1.0) * azr::ground::kMToCm;      // 粗的那層也要在世界上固定
	const FVector Old = GetActorLocation();
	const FVector New(azr::ground::SnapToStep(C.X, S), azr::ground::SnapToStep(C.Y, S), SeaLevelCm);
	SnapDeltaCm = New - Old;
	if (!SnapDeltaCm.IsZero()) SetActorLocation(New);
}

void AAzrOceanActor::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (BuiltMesh >= 0 && FMath::Clamp(CVarOceanMesh.GetValueOnGameThread(), 0, 3) != BuiltMesh) RebuildOcean();
	FollowCamera();
	PushParams(DeltaSeconds);
	UpdateV2();
	UpdateSunVis(DeltaSeconds);
}

void AAzrOceanActor::UpdateSunVis(float DeltaSeconds)
{
	// 只在用得到時畫：新海面、日落日出的碎亮片開著、太陽在 −1.5～14 度（碎亮片只在這段出現）。不是會變化的天空時，導演程式寫進 MPC 的 OceanSea22Occ 是 0      //occ
	static const FName NOcc(TEXT("OceanSea22Occ")), NSpark(TEXT("OceanSea22Spark")), NSun(TEXT("SunDirection")), NTex(TEXT("OceanSunVisTex")), NCam(TEXT("SunVisCamCm")), NMix(TEXT("SunVisMix")), NFrame(TEXT("SunVisFrame"));
	if (!MaterialV2 || !WeatherMPC) return;
	APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
	const float SunEl = UKismetMaterialLibrary::GetVectorParameterValue(this, WeatherMPC, NSun).A;
	const bool bOn = Cam && AppliedV2 == 1 && GetScalar(NOcc, 0.f) > 0.f && GetScalar(NSpark, 0.f) > 0.f && SunEl > -1.5f && SunEl < 14.f;
	// 固定立體雲開著（azr.CloudVol 1）就看那片雲，關掉看舊的雲；中途切換時重新載一次
	static IConsoleVariable* VolVar = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudVol"));
	const bool bVol = VolVar && VolVar->GetInt() > 0;
	// 開場就載入、先畫幾格暖身：等太陽降到 14 度才載，遊戲會停住一下（12-26 入夜錄影 1 分 09 秒那次）
	if (!bSunVisTried || bVol != bSunVisVol)
	{
		bSunVisTried = true;
		bSunVisVol = bVol;
		SunVisWarm = 0;
		bSunVisOn = false;      // 換雲那一格直接換新值，不從舊值慢慢接
		SunVisMat = nullptr;
		UMaterialInterface* M = bVol ? LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrCloudVolVis.M_AzrCloudVolVis")) : nullptr;
		if (bVol && !M) UE_LOG(LogAzrOcean, Warning, TEXT("找不到 M_AzrCloudVolVis（先跑 ue/Scripts/build_cloud_vol_sun.py）；太陽倒影仍看舊的雲"));
		if (!M) M = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Materials/M_AzrSunVis.M_AzrSunVis"));
		if (M)
		{
			SunVisMat = UMaterialInstanceDynamic::Create(M, this); SkyBound = -1;
			if (!SunVisRT) SunVisRT = UKismetRenderingLibrary::CreateRenderTarget2D(this, 4, 4, RTF_R16f, FLinearColor::White);
		}
		else UE_LOG(LogAzrOcean, Warning, TEXT("找不到 M_AzrSunVis（先跑 ue/Scripts/build_sky_kit.py）；太陽倒影不看雲有沒有擋住"));
	}
	const bool bDraw = bOn && SunVisMat && SunVisRT;
	if (bDraw != bSunVisOn)      // 沒在畫時接回白圖＝沒擋
	{
		UTexture* T = bDraw ? static_cast<UTexture*>(SunVisRT) : LoadObject<UTexture>(nullptr, TEXT("/Engine/EngineResources/WhiteSquareTexture.WhiteSquareTexture"));
		if (T) MaterialV2->SetTextureParameterValue(NTex, T);
	}
	if (bDraw)
	{
		const FVector C = Cam->GetCameraLocation();
		const bool bCut = !bSunVisOn || FVector::DistSquared(C, SunVisCam) > FMath::Square(100000.0);      // 剛開始、或一格跳超過 1 km（換鏡頭）：直接換新的，不慢慢接
		SunVisMat->SetVectorParameterValue(NCam, FLinearColor(float(C.X), float(C.Y), float(C.Z), 0.f));
		SunVisMat->SetScalarParameterValue(NFrame, float(SunVisFrame));      // 每格換一組視線，累積起來才平均
		SunVisFrame = (SunVisFrame + 1) % 256;
		SunVisMat->SetScalarParameterValue(NMix, bCut ? 1.f : 1.f - FMath::Exp(-FMath::Max(DeltaSeconds, 0.f) / 0.6f));
		UKismetRenderingLibrary::DrawMaterialToRenderTarget(this, SunVisRT, SunVisMat);
		SunVisCam = C;
	}
	else if (SunVisMat && SunVisRT && Cam && SunVisWarm < 30)
	{
		SunVisWarm++;      // 海面還接著白圖，畫了也看不到；真的用到的第一格會整張換新
		UKismetRenderingLibrary::DrawMaterialToRenderTarget(this, SunVisRT, SunVisMat);
	}
	bSunVisOn = bDraw;
}

bool AAzrOceanActor::WaveVolReady()
{
	if (bWaveVolReady) return true;
	if (WaveVol.Num() == 0)
	{
		for (const TCHAR* N : {TEXT("A0"), TEXT("B0"), TEXT("A1"), TEXT("B1"), TEXT("A2"), TEXT("B2")})
			WaveVol.Add(LoadObject<UTexture>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Textures/OceanV2/VT_AzrOceanV2_%s.VT_AzrOceanV2_%s"), N, N)));
		if (WaveVol.Contains(nullptr)) UE_LOG(LogAzrOcean, Warning, TEXT("azr.OceanWave：找不到浪的立體貼圖，照舊每點讀"));
	}
	for (UTexture* T : WaveVol)
	{
		if (!T || !T->GetResource() || T->HasPendingInitOrStreaming() || !T->IsFullyStreamedIn()) return false;
#if WITH_EDITOR
		if (T->IsDefaultTexture()) return false;      // 編輯器裡貼圖還在編：拿到的是棋盤格代用圖
#endif
	}
	UE_LOG(LogAzrOcean, Display, TEXT("浪的立體貼圖載好了（海開始後 %.1f 秒）"), GetGameTimeSinceCreation());
	return bWaveVolReady = true;
}

void AAzrOceanActor::UpdateWave()
{
	// 浪的立體貼圖還沒載好就切，會切到代用圖：海變成棋盤格，而且時間停住時不會重切（12-27 雲端拍到）
	const bool bVol = WaveVolReady(), bWant = AppliedV2 == 1 && CVarOceanWave.GetValueOnGameThread() > 0;
	bool bReady = false;
	ON_SCOPE_EXIT { if (bVol ? bReady || !bWant || !MaterialV2 : WaveVol.Contains(nullptr)) FAzrPrewarm::Get().Mark(TEXT("海浪貼圖")); };
	if (!MaterialV2) return;
	if (bVol && bWant)
	{
		if (WaveRT.Num() == 0)
		{
			static const TCHAR* const Names[kAzrWaveNum] = {TEXT("AzrOcWaveW0a"), TEXT("AzrOcWaveW0b"), TEXT("AzrOcWaveW1a"), TEXT("AzrOcWaveW1b"), TEXT("AzrOcWaveW2a"), TEXT("AzrOcWaveW2b"), TEXT("AzrOcWaveW1p"), TEXT("AzrOcWaveW1q")};
			for (int32 i = 0; i < kAzrWaveNum; i++)
			{
				UTextureRenderTarget2D* RT = NewObject<UTextureRenderTarget2D>(this);
				RT->ClearColor = FLinearColor::Transparent; RT->AddressX = RT->AddressY = TA_Wrap; RT->bCanCreateUAV = true; RT->bAutoGenerateMips = true;      // 要這個旗標才會配縮小圖的空間；內容由 AzrOceanWave.usf 寫，引擎不會自己重做
				RT->InitCustomFormat(AzrWaveSize(i), AzrWaveSize(i), PF_FloatRGBA, true); RT->UpdateResourceImmediate(true);
				MaterialV2->SetTextureParameterValue(Names[i], RT); WaveRT.Add(RT);
			}
		}
		FAzrOceanWaveInput In; In.TimeSec = float(OceanTime);
		for (int32 i = 0; i < 6; i++) In.Vol[i] = WaveVol[i];
		for (int32 i = 0; i < kAzrWaveNum; i++) In.Out[i] = WaveRT[i];
		bReady = AzrUpdateOceanWave(In);      // 還沒算好的那一格照舊讀立體貼圖，海不會變平
	}
	MaterialV2->SetScalarParameterValue(TEXT("AzrOcWave"), bReady ? 1.f : 0.f);
	MaterialV2->SetScalarParameterValue(TEXT("AzrOcDim"), WeatherMPC ? CVarSeaDuskDim.GetValueOnGameThread() * (float)azrw::TrueSunSeaDim(UKismetMaterialLibrary::GetVectorParameterValue(this, WeatherMPC, TEXT("SunDirection")).A) : 0.f);      // 日落專用的天空才大於 0
}

void AAzrOceanActor::UpdateV2()
{
	if (!WeatherMPC) return;
	if ((AAzrStage3Actor::Find(GetWorld()) != nullptr) != bStage3Sea) MakeV2Material();      // 進出第三關：換一份材質，貼圖、開關全部重接（在讀取畫面後面）
	// 1. 換材質（新海面讀取時就在；舊海面是比對用的，切過去那一次才載）
	const int32 Want = (GetScalar(NV2, 1.f) > 0.5f && MaterialV2) ? 1 : 0;
	if (Want != AppliedV2)
	{
		if (!Want && !MaterialV1) LoadOldOcean();
		for (UProceduralMeshComponent* C : Tiles) C->SetMaterial(0, Want ? static_cast<UMaterialInterface*>(MaterialV2) : static_cast<UMaterialInterface*>(MaterialV1));
		AppliedV2 = Want;
	}
	if (MaterialV2)
	{
		// 隔點算（azr.OceanRate）用引擎內建的著色率：設在海的材質上，切換不用重編著色器。飛機、島、雲的材質都是 1x1，不受影響
		static IConsoleVariable* const RateVar = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.OceanRate")); static IConsoleVariable* const VrsVar = IConsoleManager::Get().FindConsoleVariable(TEXT("r.VRS.Enable")); static IConsoleVariable* const AaVar = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudPass.NoAA"));
		if (UMaterial* const Base = MaterialV2->GetMaterial(); Base && RateVar && VrsVar)
		{
			const int32 Rate = FMath::Clamp(RateVar->GetInt(), 0, 2); const EMaterialShadingRate Msr = Rate == 2 ? MSR_2x2 : Rate == 1 ? MSR_2x1 : MSR_1x1;
			if (Base->ShadingRate != Msr)
			{
				Base->ShadingRate = Msr; VrsVar->Set(Rate > 0 ? 1 : 0, ECVF_SetByCode); for (UProceduralMeshComponent* C : Tiles) C->MarkRenderStateDirty();
				UE_LOG(LogAzrOcean, Display, TEXT("azr.OceanRate %d：海面%s；顯示卡%s"), Rate, Rate == 2 ? TEXT("每 2×2 點算一次") : Rate == 1 ? TEXT("左右每 2 點算一次") : TEXT("每點都算"), GRHISupportsPipelineVariableRateShading ? TEXT("支援") : TEXT("不支援，照舊每點算"));
			}
			MaterialV2->SetScalarParameterValue(TEXT("AzrOcRate"), (GRHISupportsPipelineVariableRateShading ? (float)Rate : 0.f) + (AaVar && AaVar->GetInt() > 0 ? 10.f : 0.f));      // 交錯：著色器要知道一塊幾點；加 10＝海不套抗鋸齒，取樣位置要扣掉鏡頭微偏
		}
		MaterialV2->SetScalarParameterValue(TEXT("AzrOcSkip"), (float)FMath::Clamp(CVarOceanSkip.GetValueOnGameThread(), 0, 2));
		MaterialV2->SetScalarParameterValue(TEXT("AzrOcIsleTab"), bIsleTab && CVarOceanIsleTab.GetValueOnGameThread() > 0 ? 1.f : 0.f);
		const bool bNoise = Want && CVarOceanNoise.GetValueOnGameThread() > 0;
		if (bNoise && !NoiseTab)
		{
			constexpr int32 N = 289;      // 同 AzrOceanV2.ush 的 AzrV2_RowHash：格子編號每 289 格重複
			NoiseTab = UTexture2D::CreateTransient(N, N, PF_G16, TEXT("AzrOcNoise"));
			if (NoiseTab && NoiseTab->GetPlatformData() && NoiseTab->GetPlatformData()->Mips.Num() > 0)
			{
				NoiseTab->SRGB = false; NoiseTab->Filter = TF_Bilinear; NoiseTab->AddressX = NoiseTab->AddressY = TA_Wrap; NoiseTab->CompressionSettings = TC_Grayscale; NoiseTab->NeverStream = true;
				FTexture2DMipMap& Mip = NoiseTab->GetPlatformData()->Mips[0]; uint16* Px = static_cast<uint16*>(Mip.BulkData.Lock(LOCK_READ_WRITE));
				for (int32 Y = 0; Y < N; Y++) for (int32 X = 0; X < N; X++) Px[Y * N + X] = uint16(FMath::RoundToInt(azr::ground::OceanRowHash(X, Y) * 65535.f));
				Mip.BulkData.Unlock(); NoiseTab->UpdateResource();
			}
			else { NoiseTab = nullptr; UE_LOG(LogAzrOcean, Warning, TEXT("azr.OceanNoise：建不出亂數表，照舊每點現算")); }
			if (NoiseTab) MaterialV2->SetTextureParameterValue(TEXT("AzrOcNoiseTex"), NoiseTab);
		}
		MaterialV2->SetScalarParameterValue(TEXT("AzrOcIsleCol"), Want && CVarOceanIsleCol.GetValueOnGameThread() > 0 ? 1.f : 0.f);
		MaterialV2->SetScalarParameterValue(TEXT("AzrOcFilter"), (float)FMath::Clamp(CVarOceanFilter.GetValueOnGameThread(), 0, 2));
		MaterialV2->SetScalarParameterValue(TEXT("AzrOcNight"), CVarOceanNight.GetValueOnGameThread() > 0 ? 1.f : 0.f);
		MaterialV2->SetScalarParameterValue(TEXT("AzrOcNoise"), bNoise && NoiseTab ? 1.f : 0.f);
		// 小圖由雲的繪製步驟每格算（那裡才讀得到引擎的天空圖）；雲沒開就照舊現算
		const bool bTab = Want && CVarOceanSkyTab.GetValueOnGameThread() > 0 && AzrCloudPassWanted();
		if (bTab && !SkyTabRT)
		{
			SkyTabRT = NewObject<UTextureRenderTarget2D>(this); SkyTabRT->ClearColor = FLinearColor::Black; SkyTabRT->AddressX = TA_Wrap; SkyTabRT->AddressY = TA_Clamp;
			SkyTabRT->InitCustomFormat(128, 32, PF_FloatRGBA, true); SkyTabRT->UpdateResourceImmediate(true); MaterialV2->SetTextureParameterValue(TEXT("AzrOcSkyTex"), SkyTabRT);
		}
		// 小圖真的畫過才換過去，不然換的那一格海會全黑
		MaterialV2->SetScalarParameterValue(TEXT("AzrOcSkyTab"), AzrSetSeaSky(bTab ? SkyTabRT.Get() : nullptr) ? 1.f : 0.f);
		MaterialV2->SetScalarParameterValue(TEXT("AzrOcOff"), float(FMath::Clamp(CVarOceanOff.GetValueOnGameThread(), 0, 127)));
	}
	// 2. 參考島的岸邊距離場（島在自己的 BeginPlay 建；先後順序不一定，沒找到就每 30 格再找一次）
	if (const AAzrIslandActor* Isle = bShoreBound ? AAzrIslandActor::Find(GetWorld()) : nullptr; Isle && Isle->GetSerial() != ShoreSerial) { bShoreBound = bIsleTab = false; ShoreRetry = 0; IsleDisc = FVector4(0, 0, 1e9, 1e9); }      // 換關：島重建過
	if (MaterialV2 && !bShoreBound && (ShoreRetry++ % 30) == 0)
	{
		if (const AAzrIslandActor* It = AAzrIslandActor::Find(GetWorld()))
		{
			if (UTexture2D* Tex = It->GetShoreTexture())
			{
				MaterialV2->SetTextureParameterValue(NShoreTex, Tex);
				ShoreBox = It->GetShoreBoxCm(); IsleDisc = It->GetIsleDiscM();
				bShoreBound = true; ShoreSerial = It->GetSerial();
				bIsleTab = It->GetIsleTab() != nullptr;
				if (bIsleTab) MaterialV2->SetTextureParameterValue(TEXT("OceanIsleTab"), It->GetIsleTab());
				UE_LOG(LogAzrOcean, Log, TEXT("新海面：用 %s 的岸邊距離場"), *It->GetName());
			}
		}
		if (const AAzrStage3Actor* S3 = AAzrStage3Actor::Find(GetWorld()); !bShoreBound && S3 && S3->GetShoreTexture())      // 第三關：陸地不是一座島，沒有島的倒影表
		{
			MaterialV2->SetTextureParameterValue(NShoreTex, S3->GetShoreTexture());
			ShoreBox = S3->GetShoreBoxCm(); IsleDisc = FVector4(0, 0, 0, 0); bShoreBound = true; bIsleTab = false; if (const AAzrIslandActor* Isle = AAzrIslandActor::Find(GetWorld())) ShoreSerial = Isle->GetSerial();
			UE_LOG(LogAzrOcean, Log, TEXT("新海面：用第三關的岸邊距離場"));
		}
	}
	SetVector(NIsleDisc, FLinearColor(float(IsleDisc.X), float(IsleDisc.Y), float(IsleDisc.Z), float(IsleDisc.W)));
	SetVector(NShoreBox, bShoreBound ? FLinearColor(float(ShoreBox.X), float(ShoreBox.Y), float(ShoreBox.Z), float(ShoreBox.W)) : FLinearColor(0.f, 0.f, 0.f, 0.f));      // 第四個數＝拼了幾座島
	if (!Want) return;
	// 雲影：固定立體雲開著時，海面自己沿太陽方向穿過那片雲算影子（AzrSeaShadow.ush）；舊的雲讀引擎的雲影圖。上層雲只在 azr.TrueSun 開著時才有
	const auto CVarOn = [](const TCHAR* Name) { const IConsoleVariable* V = IConsoleManager::Get().FindConsoleVariable(Name); return V && V->GetInt() > 0; };
	static const IConsoleVariable* HighVar = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudHigh"));
	MaterialV2->SetScalarParameterValue(TEXT("OceanVolShadow"), !CVarOn(TEXT("azr.CloudVol")) || !CVarOn(TEXT("azr.SeaVolShadow")) ? 0.f : CVarOn(TEXT("azr.TrueSun")) && HighVar ? 1.f + FMath::Clamp(HighVar->GetInt(), 0, 3) : 1.f);      // 2～4＝上層雲用第 1～3 種中層雲分布
	if (const AAzrWeatherDirector* D = AAzrWeatherDirector::Find(GetWorld()))
	{
		// 太陽下山後換月亮：引擎不會把月光上的雲影套到水面，海面自己查同一張雲影圖，把影子裡的月光倒影收掉
		const FLinearColor Moon = D->MoonShadowDir();
		MaterialV2->SetVectorParameterValue(TEXT("AzrOcMoonSh"), Moon);
		// 爆炸、飛彈尾焰、曳光彈照在海上（SeaLights.ts）：海的水沒有漫射，引擎的燈只照得出正下方一條，漫射那份自己算
		static const FName NAt[2] = {TEXT("AzrOcPl0"), TEXT("AzrOcPl1")}, NRgb[2] = {TEXT("AzrOcPl0c"), TEXT("AzrOcPl1c")};
		for (int32 I = 0; I < 2; I++) { FLinearColor At, Rgb; D->SeaLamp(CVarSeaLamps.GetValueOnGameThread() > 0 ? I : -1, At, Rgb); MaterialV2->SetVectorParameterValue(NAt[I], At); MaterialV2->SetVectorParameterValue(NRgb[I], FLinearColor(FMath::Pow(Rgb.R, 1.f / 3.f), FMath::Pow(Rgb.G, 1.f / 3.f), FMath::Pow(Rgb.B, 1.f / 3.f), Rgb.A)); }      // 開立方再傳：材質的參數到了著色器是半精度，超過 65,504 變無限大，整片海一起死白（ROG 12-29，爆後 1.95 秒以前）。一般爆炸的數字更大，一樣會超過。AzrV2_PointLight 裡乘回來
		{ UTexture2D* H = nullptr; FLinearColor Box; if (D->IsleHeightMap(H, Box) && Box != BlastBox) { BlastBox = Box; MaterialV2->SetTextureParameterValue(TEXT("AzrIcH"), H); MaterialV2->SetVectorParameterValue(TEXT("AzrIcBox"), Box); } }      // 核爆的光照在海上時，山後面的海是暗的
		MaterialV2->SetScalarParameterValue(TEXT("OceanVolShadowK"), Moon.A > 0.5f ? D->MoonCloudShadowK() : D->SunCloudShadowK());
		D->ApplyCloudShadowMap(MaterialV2);
		D->ApplyIsleShadow(MaterialV2, true);
		if (SkyBound != D->CurrentSkySerial()) { SkyBound = D->CurrentSkySerial(); D->BindSky(MaterialV2); D->BindSky(SunVisMat); }
	}
	// 3. 三層浪的增益、尖銳度、白浪門檻（AzrGroundCore OceanV2Compute；輸入沒變就不重算）
	azr::ground::OceanV2Inputs In;
	In.hs = GetScalar(NWaveHeight, 1.f);
	In.swellLambda = GetScalar(NWaveLength, 263.f);
	In.swellFrac = GetScalar(NV2Swell, 0.5f);
	In.cloudWind = GetScalar(NWind, 10.29f);
	In.fetchKm = GetScalar(NV2Fetch, 120.f);
	In.chop = GetScalar(NChop, 0.6f);
	In.whitecapK = GetScalar(NV2Cap, 1.f);
	const azr::ground::OceanV2Inputs& L = V2LastIn;
	if (!bV2Have || In.hs != L.hs || In.swellLambda != L.swellLambda || In.swellFrac != L.swellFrac || In.cloudWind != L.cloudWind ||
		In.fetchKm != L.fetchKm || In.chop != L.chop || In.whitecapK != L.whitecapK)
	{
		V2LastSt = azr::ground::OceanV2Compute(In); V2LastIn = In; bV2Have = true;
	}
	const azr::ground::OceanV2State& St = V2LastSt;
	SetVector(NV2PackGain, FLinearColor(float(St.gain[0]), float(St.gain[1]), float(St.gain[2]), float(St.chopEff)));
	SetVector(NV2PackFoam, FLinearColor(float(St.jThresh), float(St.jSigma), float(St.coverage), GetScalar(NV2ShoreFoam, 1.f)));
	SetVector(NV2PackShore, FLinearColor(GetScalar(NV2Surf, 0.5f), GetScalar(NV2Shallow, 100.f), GetScalar(NV2Deep, 700.f), GetScalar(NV2Sss, 1.f)));
	SetVector(NV2PackMisc, FLinearColor(float(St.u10), GetScalar(NV2MinRough, 0.03f), StepM, GetScalar(NNormalK, 1.f)));
}

float AAzrOceanActor::GetScalar(FName Name, float Fallback) const
{
	if (!WeatherMPC || !WeatherMPC->GetScalarParameterByName(Name)) return Fallback;
	return UKismetMaterialLibrary::GetScalarParameterValue(const_cast<AAzrOceanActor*>(this), WeatherMPC, Name);
}
void AAzrOceanActor::SetScalar(FName Name, float Value) const
{
	if (WeatherMPC && WeatherMPC->GetScalarParameterByName(Name)) UKismetMaterialLibrary::SetScalarParameterValue(const_cast<AAzrOceanActor*>(this), WeatherMPC, Name, Value);
}
void AAzrOceanActor::SetVector(FName Name, const FLinearColor& Value) const
{
	if (WeatherMPC && WeatherMPC->GetVectorParameterByName(Name)) UKismetMaterialLibrary::SetVectorParameterValue(const_cast<AAzrOceanActor*>(this), WeatherMPC, Name, Value);
}

void AAzrOceanActor::PushParams(float DeltaSeconds)
{
	if (!WeatherMPC) return;
	// 面板的值（導演程式每格寫進 MPC；沒有導演程式時就是 MPC 的預設值）
	const float Hs = GetScalar(NWaveHeight, 1.f);
	const float Lmax = GetScalar(NWaveLength, 263.f);
	const float Dir = GetScalar(NWaveDir, 270.f);
	const float Wind = GetScalar(NWind, 7.f);
	const float Chop = GetScalar(NChop, 0.6f);
	const float NormalK = GetScalar(NNormalK, 1.f);
	const float MinRough = GetScalar(NRough, 0.05f);
	const float Foam = GetScalar(NFoam, 0.35f);
	const float GridOn = GetScalar(NGrid, 1.f);
	const float FineKm = GetScalar(NFine, 1.f);
	const float CoarseKm = GetScalar(NCoarse, 10.f);
	const float GridBright = GetScalar(NGridBright, 1.f);      // 網頁畫法的亮度 1（2026-12-22 第四輪；舊畫法是 0.5）
	const float TimeScale = GetScalar(NTimeScale, 1.f);

	// 以 4 小時折回（azr::ground::kOceanTimeWrapSec【提案】）：寫進 MPC 的 float 精度不隨時間變差；折回那一格浪的樣子會換一次（浪沒有真週期）
	//   暫停時不動；卡頓後一格最多走 .1 秒，浪才不會跳（同網頁版 src/render/WorldView.ts:1003）
	const AAzrWeatherDirector* Weather = AAzrWeatherDirector::Find(GetWorld());
	if (!bTimeFrozen && !(Weather && Weather->IsWorldPaused())) OceanTime = azr::ground::WrapOceanTime(OceanTime + double(FMath::Clamp(DeltaSeconds, 0.f, 0.1f)) * double(TimeScale));
	SetScalar(NTimeSec, float(OceanTime));
	UpdateWave();
	SetScalar(NDisplace, FMath::Max(InnerHalfM - (BuiltMesh > 2 ? 8.f : BuiltMesh > 1 ? 4.f : 2.f) * StepM, 0.f));
	SetVector(NPackWave, FLinearColor(Hs, Lmax, Dir, Wind));
	SetVector(NPackShape, FLinearColor(Chop, NormalK, MinRough, Foam));
	SetVector(NPackGrid, FLinearColor(GridOn, FineKm, CoarseKm, GridBright));
	// 這一格的跳格位移（材質 Previous Frame Switch 的「上一格」加上它，速度只剩浪的動作）；下一格沒跳就歸零
	SetVector(NSnapDelta, FLinearColor(float(SnapDeltaCm.X), float(SnapDeltaCm.Y), 0.f, 0.f));
	// 網格原點：鏡頭所在、邊長＝兩種間距公倍數的格子角（公分）。材質用 世界座標 − 原點（LWC 相減，精度夠）
	const double Q = azr::ground::GridQuantumCm(FineKm, CoarseKm);
	const FVector L = GetActorLocation();
	SetVector(NGridOrigin, FLinearColor(float(azr::ground::GridOrigin(L.X, Q)), float(azr::ground::GridOrigin(L.Y, Q)), 0.f, 0.f));
}
