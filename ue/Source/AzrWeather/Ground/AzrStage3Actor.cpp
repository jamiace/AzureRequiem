#include "AzrStage3Actor.h"
#include "AzrIslandActor.h"
#include "AzrWeatherDirector.h"
#include "Async/ParallelFor.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "HAL/IConsoleManager.h"
#include "Materials/MaterialParameterCollection.h"
#include "Materials/MaterialParameterCollectionInstance.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Misc/Paths.h"
#include "StaticMeshAttributes.h"
#include "StaticMeshResources.h"
#include "UObject/Package.h"
#include "UObject/SavePackage.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrStage3, Log, All);

static TAutoConsoleVariable<FString> CVarS3Hide(TEXT("azr.S3Hide"), TEXT(""), TEXT("第三關：量時間用，不畫哪幾種（G 地面、B 建築、V 高架、F 港口、R 街道、K 街道的橋、W 內陸水面），例如 BV"));

namespace
{
	const TCHAR* DataPath = TEXT("/Game/AzrWeather/Stage3/DA_AzrStage3.DA_AzrStage3");
	const TCHAR* HeightFile = TEXT("AzrWeather/Stage3/stage3_height.bin");      // Content 底下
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
	AAzrStage3Actor* A = World->SpawnActor<AAzrStage3Actor>();
	if (!A || !A->Build()) { if (A) A->Destroy(); return nullptr; }
	for (TActorIterator<AAzrIslandActor> It(World); It; ++It) It->Destroy();
	return A;
}

void AAzrStage3Actor::BeginPlay() { Super::BeginPlay(); }

bool AAzrStage3Actor::Build()
{
	const double T0 = FPlatformTime::Seconds();
	Data = LoadObject<UAzrStage3Data>(nullptr, DataPath);
	if (!Data) { UE_LOG(LogAzrStage3, Error, TEXT("找不到 %s：先跑 ue/Scripts/build_stage3.py"), DataPath); return false; }
	if (!LoadHeights()) return false;
	BuildShoreTexture();
	int32 Missing = 0;
	for (const FAzrStage3Item& I : Data->Items)
	{
		if (!I.Mesh) { Missing++; continue; }
		UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
		C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(RootComponent); C->SetStaticMesh(I.Mesh); C->SetWorldLocation(I.LocationCm);
		C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetGenerateOverlapEvents(false);
		C->SetCastShadow(I.Kind != TEXT("R") && I.Kind != TEXT("W"));
		if (I.CullCm > 0.f) C->SetCullDistance(I.CullCm);
		C->bAffectDistanceFieldLighting = false; C->bVisibleInRealTimeSkyCaptures = false; C->bVisibleInRayTracing = false;
		C->ComponentTags.Add(I.Kind);
		C->RegisterComponent();
		Parts.Add(C);
	}
	if (Missing) UE_LOG(LogAzrStage3, Error, TEXT("有 %d 塊網格不見了"), Missing);
	UE_LOG(LogAzrStage3, Log, TEXT("第三關地圖：%d 塊，%.2f 秒"), Parts.Num(), FPlatformTime::Seconds() - T0);
	return true;
}

bool AAzrStage3Actor::LoadHeights()
{
	const FString Path = FPaths::Combine(FPaths::ProjectContentDir(), HeightFile);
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

double AAzrStage3Actor::LandHeightM(double NorthM, double EastM) const
{
	const double X = (NorthM - North0) / StepM, Y = (EastM - East0) / StepM;
	if (NN < 2 || X < 0 || Y < 0 || X >= NN - 1 || Y >= NE - 1) return 0.0;
	const int32 I = int32(X), J = int32(Y); const double U = X - I, V = Y - J;
	auto H = [this](int32 A, int32 B) { return double(HeightDm[int64(B) * NN + A]); };
	return FMath::Max(0.0, 0.1 * FMath::Lerp(FMath::Lerp(H(I, J), H(I + 1, J), U), FMath::Lerp(H(I, J + 1), H(I + 1, J + 1), U), V));
}

void AAzrStage3Actor::BuildShoreTexture()
{
	// 海面要的岸邊距離場，格式和第一關的島一樣：離岸距離 m（陸上為負）、水深 m、離岸方向 X、Y；i 沿北、j 沿東
	constexpr int32 R = 2048;
	const double Size = FMath::Max(NN, NE) * StepM, X0 = North0 + 0.5 * (NN * StepM - Size), Y0 = East0 + 0.5 * (NE * StepM - Size);
	UTexture2D* T = UTexture2D::CreateTransient(R, R, PF_FloatRGBA, TEXT("AzrShoreField3"));
	if (!T || !T->GetPlatformData() || T->GetPlatformData()->Mips.Num() == 0) { UE_LOG(LogAzrStage3, Error, TEXT("建不出第三關的岸邊距離場")); return; }
	T->SRGB = false; T->Filter = TF_Bilinear; T->AddressX = TA_Clamp; T->AddressY = TA_Clamp; T->CompressionSettings = TC_HDR; T->NeverStream = true;
	FTexture2DMipMap& Mip = T->GetPlatformData()->Mips[0];
	FFloat16Color* Px = static_cast<FFloat16Color*>(Mip.BulkData.Lock(LOCK_READ_WRITE));
	auto D = [this](double N, double E)
	{
		const double X = FMath::Clamp((N - North0) / StepM, 0.0, NN - 1.001), Y = FMath::Clamp((E - East0) / StepM, 0.0, NE - 1.001);
		const int32 I = int32(X), J = int32(Y); auto S = [this](int32 A, int32 B) { return double(ShoreM[int64(B) * NN + A]); };
		return FMath::Lerp(FMath::Lerp(S(I, J), S(I + 1, J), X - I), FMath::Lerp(S(I, J + 1), S(I + 1, J + 1), X - I), Y - J);
	};
	ParallelFor(R, [&](int32 J)
	{
		const double Cell = Size / R;
		for (int32 I = 0; I < R; I++)
		{
			const double N = X0 + (I + 0.5) * Cell, E = Y0 + (J + 0.5) * Cell, S = D(N, E);
			const FVector2D G = FVector2D(D(N + Cell, E) - D(N - Cell, E), D(N, E + Cell) - D(N, E - Cell)).GetSafeNormal();
			Px[int64(J) * R + I] = FFloat16Color(FLinearColor(float(S), float(FMath::Clamp(S * 0.08, 0.0, 60.0)), float(G.X), float(G.Y)));      // 水深：網頁版沒有海底資料，照離岸距離推【提案】
		}
	});
	Mip.BulkData.Unlock(); T->UpdateResource();
	ShoreTexture = T; ShoreBoxCm = FVector4(X0 * 100.0, Y0 * 100.0, Size * 100.0, 1.0);
}

void AAzrStage3Actor::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	const AAzrWeatherDirector* W = AAzrWeatherDirector::Find(GetWorld());
	if (Data && Data->Params && W)
	{
		// 夜裡熄燈照導演 12-20 的時間（網頁版 d03BldLightsForHour、d03LampForHour）：郊區 21:00～24:00、城市 22:30～02:30，路燈 18:00～06:00
		const double H = FMath::Fmod(FMath::Fmod(double(W->Target()[azrw::P::TimeHour]), 24.0) + 24.0, 24.0);
		auto K = [](double T, double A, double L) { return FMath::Clamp(1.0 - (T - A) / L, 0.0, 1.0); };
		const double Sub = H >= 21 ? K(H, 21, 3) : H < 12 ? 0 : 1, City = H >= 22.5 ? K(H, 22.5, 4) : H < 2.5 ? K(H + 24, 22.5, 4) : H < 12 ? 0 : 1;
		const double Lamp = FMath::Max(FMath::Clamp((H - 17.75) / 0.5, 0.0, 1.0), FMath::Clamp((6.25 - H) / 0.5, 0.0, 1.0));
		if (UMaterialParameterCollectionInstance* I = GetWorld()->GetParameterCollectionInstance(Data->Params)) I->SetVectorParameterValue(TEXT("S3Lights"), FLinearColor(float(Sub), float(City), float(Lamp), 1.f));
	}
	const FString Hide = CVarS3Hide.GetValueOnGameThread();
	for (UStaticMeshComponent* C : Parts) if (C && C->ComponentTags.Num()) C->SetVisibility(!Hide.Contains(C->ComponentTags[0].ToString(), ESearchCase::CaseSensitive));
}

void UAzrStage3Subsystem::OnWorldBeginPlay(UWorld& World)
{
	Super::OnWorldBeginPlay(World);
	if (World.IsGameWorld() && FParse::Param(FCommandLine::Get(), TEXT("AzrStage3"))) AAzrStage3Actor::Open(&World);
}
