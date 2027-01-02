// AAzrF14 實作
#include "AzrF14.h"
#include "AzrPrewarm.h"
#include "AzrPlaneRig.h"
#include "Core/AzrF14Emitters.h"
#include "AzrCloudPass.h"
#include "AzrEnvFace.h"
#include "AzrPlaneTone.h"
#include "Core/AzrTakeoff.h"
#include "Core/AzrPlaneToneCore.h"
#include "Core/AzrPlaneWeather.h"
#include "AzrTone.h"

#include "AzrWeatherDirector.h"
#include "Ground/AzrStage3Actor.h"
#include "Components/PostProcessComponent.h"
#include "Components/SceneCaptureComponent2D.h"
#include "Components/SceneCaptureComponentCube.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Engine/TextureRenderTargetCube.h"
#include "Materials/Material.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "MeshDescription.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Misc/Paths.h"
#include "RenderingThread.h"
#include "StaticMeshAttributes.h"
#include "ProfilingDebugging/CsvProfiler.h"
#include "TextureResource.h"
#include "UObject/Package.h"
#include "UObject/SavePackage.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrF14, Log, All);

CSV_DEFINE_CATEGORY(AzrPlaneCut, true);

static TAutoConsoleVariable<int32> CVarF14Env(TEXT("azr.F14Env"), 64, TEXT("飛機四周實景一面幾點（起飛前設定）。雲端用 CPU 算圖時改 32；0＝不拍，機身只剩太陽直射（除錯用）"));

static TAutoConsoleVariable<int32> CVarF14EnvFaces(TEXT("azr.F14EnvFaces"), 1, TEXT("飛機四周實景：1＝開場拍滿 60 格後每格只拍一面，六格輪一圈（ROG 12-26 實測每格省 13 ms，反光看不出差別；穿厚雲還沒驗）；0＝每格六面全拍；2＝同 1 但不做模糊層（比對用）"));
static TAutoConsoleVariable<int32> CVarF14NightMoon(TEXT("azr.F14NightMoon"), 1, TEXT("只照飛機的夜間月光（整組照網頁版 aircraftNight）：1＝開、0＝關。太陽 10 度以上沒有作用"));
static TAutoConsoleVariable<float> CVarF14NightTone(TEXT("azr.F14NightTone"), 1.0f, TEXT("量夜裡調色曲線用：月光和夜間補光再乘多少。1＝網頁版原數值，遊戲裡不要改"));
static TAutoConsoleVariable<int32> CVarF14NightCurve(TEXT("azr.F14NightCurve"), 1, TEXT("夜裡的機身照兩邊的調色曲線換算（AzrToneCore.h）：1＝開、0＝關。太陽 −1 度以上沒有作用，白天不動"));
static TAutoConsoleVariable<int32> CVarF14HideSweep(TEXT("azr.F14HideSweep"), 0, TEXT("查問題用：查畫面上某個東西是哪個零件：1＝每格輪流藏一個（記錄裡寫是哪個）；100＋n＝只藏第 n 個；200＝機身全藏"));
static TAutoConsoleVariable<FString> CVarF14Set(TEXT("azr.F14Set"), TEXT(""), TEXT("查問題用：直接改機身材質的數值，例如 Coat=0;Brush=0;BrushFade=0。空的＝照原設定"));
static TAutoConsoleVariable<int32> CVarF14NightPart(TEXT("azr.F14NightPart"), 7, TEXT("拆開量用：1 機身月光＋2 夜間補光＋4 四周實景反光，相加。7＝全部"));
static TAutoConsoleVariable<int32> CVarF14EnvSave(TEXT("azr.F14EnvSave"), 7, TEXT("飛機四周實景省時間，飛行中可以切：0＝照原本；相加：1＝兩格拍一面（中間混過去）、2＝實景裡不畫影子、4＝關掉引擎的半透明受光立體圖（現在沒有東西讀它；開著時，會受光又不是逐像素打光的半透明材質，例如新做的煙，會變黑）；7＝全部。ROG 12-27 白天 911 m 18.00 → 16.27，照導演 15:08 的合併規則先預設開；並排看到變差就改回"));
static TAutoConsoleVariable<int32> CVarF14EnvPace(TEXT("azr.F14EnvPace"), 0, TEXT("飛機四周實景看需要才拍，飛行中可以切：0＝每格都拍一面；N（建議 4【提案】）＝四周沒什麼變時 N 格拍一面、中間慢慢混過去，拍的那一格讓雲影圖等背景工作先停；拍到的和上一圈差很多（進雲、出雲、低飛掠過島）就馬上改回密集拍（照 azr.F14EnvSave：有 1 是兩格一面，沒有就每格一面）"));
static TAutoConsoleVariable<int32> CVarF14EnvSplit(TEXT("azr.F14EnvSplit"), 0, TEXT("飛機四周實景分兩份（要 azr.CloudPass.EnvPair 1）：N＝天、海、島那份每輪到 N 次才真的拍一次，中間只重算雲；7＝約 14 格拍一次、六面一輪約一秒多【提案】。0＝每次都拍。2、3 的倍數會自動加大"));
static TAutoConsoleVariable<float> CVarF14EnvFast(TEXT("azr.F14EnvFast"), .12f, TEXT("azr.F14EnvPace 用：同一面和上一圈差幾成就算變得快，改回每格拍【提案】"));
static const TCHAR* const WarmShadeName = TEXT("飛機自己的影子");
static TAutoConsoleVariable<int32> CVarF14EnvWarm(TEXT("azr.F14EnvWarm"), 60, TEXT("飛機四周實景：開場、瞬間移動、換時間後，六面全拍幾格才改成輪流拍（雲端測試時改小）"));
static TAutoConsoleVariable<float> CVarF14DayFill(TEXT("azr.F14DayFill"), 1.0f, TEXT("白天的機身補光（網頁 45.28 skinFill，朝鏡頭的面多一點，顏色跟著太陽高低）幾成：1＝網頁版原數值、0＝不給"));
static TAutoConsoleVariable<float> CVarF14DayEnv(TEXT("azr.F14DayEnv"), 1.0f, TEXT("白天、傍晚機身映到的天空用網頁版那一片（WorldView.ts buildSkyEnvironment）幾成：1＝網頁版、0＝飛機四周的實景。進雲會自己換回實景，夜裡一律用實景"));
static TAutoConsoleVariable<float> CVarF14DuskReal(TEXT("azr.F14DuskReal"), 1.f, TEXT("日出、傍晚的機身顏色跟著當下真正的天空、海、太陽，不照網頁版那片橘（導演 12-29：「修」）。0＝照網頁版"));
TAutoConsoleVariable<float> CVarF14DaySun(TEXT("azr.F14DaySun"), 1.0f, TEXT("白天、傍晚太陽照到機身的亮度和顏色照網頁版（引擎的太陽 × 網頁÷引擎，影子照舊；天空、海、島不動）幾成：1＝網頁版、0＝引擎的太陽"));
static TAutoConsoleVariable<float> CVarF14Contrast(TEXT("azr.F14Contrast"), 1.5f, TEXT("機身的光影對比幾倍（預設 1.5，導演 12-27 17:07：「F14光影對比加強50%」）：照到光和沒照到光的差距乘這個數，塗裝深淺不動；1＝不加；-1＝核對用，畫出受光多少"));
static TAutoConsoleVariable<int32> CVarF14Rate(TEXT("azr.F14Rate"), 1, TEXT("機身光影幾點算一次（預設 1，導演 12-27 17:07：「F14的光影也是1/4交錯去算」）：1＝每 2×2 點算一點、上下排錯開，中間補過渡；0＝每點都算。太陽直射和影子是引擎整個畫面一起算的，不在裡面。飛行中可以切"));
static TAutoConsoleVariable<float> CVarF14CloudSun(TEXT("azr.F14CloudSun"), 1.f, TEXT("傍晚（太陽 8 度以下，15 度以上不動）飛進厚雲，機身的太陽、補光、橘色調照雲的厚度收掉幾成；0＝照舊【提案】"));
static TAutoConsoleVariable<int32> CVarF14RateShow(TEXT("azr.F14RateShow"), 0, TEXT("核對隔點算用：1＝標出哪些點有算（綠）、哪些自己算（紅）；2＝走同一條路但每點都算；3＝只看這裡算的太陽、6＝只看引擎算的太陽，兩張要一樣；4＝太陽被雲擋剩幾成（白＝全部）"));
static TAutoConsoleVariable<float> CVarF14Sky(TEXT("azr.F14SkyReflect"), .5f, TEXT("機身映天空的比例（預設 .5，導演 12-27 17:15：「你現在天空反射是35%　我要調到50%」）；.35＝網頁版晴天。進雲、夜裡映的是四周實景，座艙罩玻璃另有一組，都不動"));
static TAutoConsoleVariable<float> CVarF14GreyFill(TEXT("azr.F14GreyFill"), 1.f, TEXT("第二關雷雨，飛在雲海和頭上灰雲之間：機身映到的天空、腳下的光換成四周都是雲的樣子幾成；0＝照雲底下那組【提案】"));
static TAutoConsoleVariable<float> CVarF14GreySun(TEXT("azr.F14GreySun"), .1f, TEXT("第二關雷雨，飛在雲海和頭上灰雲之間：機身上的直射陽光再乘幾成。厚雲底下看不到太陽，留太多朝太陽飛時機背會反光發白【提案】"));
static TAutoConsoleVariable<float> CVarF14AboveClear(TEXT("azr.F14AboveClear"), .6f, TEXT("第二關雷雨，飛到頭上那片灰雲上面時，機身的光幾成換回晴天那組【提案】"));
static TAutoConsoleVariable<float> CVarF14GreyGain(TEXT("azr.F14GreyGain"), .73f, TEXT("上面那組再乘幾倍：對著說好的那支（ANZU 登場 1230，機身約 73、80、87）量的，雲端背太陽 .68→61、.74→86，很陡【提案】"));
static TAutoConsoleVariable<float> CVarF14DayTone(TEXT("azr.F14DayTone"), 1.0f, TEXT("白天的機身照網頁版的調色（亮的更亮、暗的更暗）幾成：1＝網頁版、0＝照 Unreal。白天、傍晚都有；太陽 −1～−8 度漸漸交給夜裡那套"));
static TAutoConsoleVariable<int32> CVarF14Weather(TEXT("azr.F14Weather"), 1, TEXT("多雲、陰雨時機身的光照網頁版那兩組（1，預設）；0＝不管什麼天氣都用晴天那組；2＝同 1，但換天氣不用慢慢轉（雲端拍圖用：只拍一兩秒，不設的話拍到的還是晴天的光，機身會白得離譜）"));
static TAutoConsoleVariable<int32> CVarF14EnvLog(TEXT("azr.F14EnvLog"), 0, TEXT("1＝前幾格把四周實景六面的平均亮度寫進記錄（查反光為什麼是黑的）；2＝每格把六面存成 Saved/EnvDump/格數_面.bin（逐點比對用，很慢）"));

uint64 GAzrEnvCapFrame = 0, GAzrSmallFrame = 0;
TAutoConsoleVariable<int32> CVarAzrSmallPace(TEXT("azr.SmallDrawPace"), 0, TEXT("1＝每格在主畫面前面另外畫的小圖（大雲影圖、山坡雲影圖、太陽被雲擋住幾成）不要擠在同一格：山坡雲影圖一輪 .8 秒、太陽那張三格一次【提案】。每多開一張，顯示卡前後就多等約 .2 毫秒。0＝照舊"));

namespace
{
const TCHAR* F14Dir = TEXT("/Game/AzrWeather/F14/");
const TCHAR* F14Bin = TEXT("AzrWeather/F14/f14.bin");      // Content 底下；關節資料從這裡讀，網格讀存好的資產
constexpr double FullSweepDeg = 51.75;      // 掠角 1 時外翼轉幾度（前緣 68 度，同網頁）
// 網頁座標（右 +X、上 +Y、機頭 −Z，公尺，右手系）→ 引擎（機頭 +X、右 +Y、上 +Z，公分，左手系）。軸換邊，所以轉的方向相反
FVector3f ToUe(const float* p) { return FVector3f(-p[2], p[0], p[1]); }
FQuat QuatUe(const float* q) { return FQuat(q[2], -q[0], -q[1], q[3]); }
// 光影對比以多少為準：機身受光（螢幕亮度 ÷ 塗裝亮度，AzrTone_Contrast）的中間值，照太陽仰角；雲端用 azr.F14Contrast -1 逐個時刻量的【提案】
// Storm（晴 0、多雲 .45、陰雨 1）：陰雨機身受光的中間值只有晴天的 .55 倍（15:12 雲端量），不跟著降的話整架都算背光、越拉越黑
// 傍晚、日出用幾成「真正的天空」：太陽 18 度開始、8 度全開，−5 度開始讓給夜裡那套、−8 度關【我們訂的】。白天、夜裡是 0，和以前一樣
float DuskReal(double El) { return FMath::Clamp(CVarF14DuskReal.GetValueOnGameThread(), 0.f, 1.f) * float((1 - FMath::SmoothStep(8.0, 18.0, El)) * FMath::SmoothStep(-8.0, -5.0, El)); }
double Lum(const azrw::plane::V3& C) { return .2126 * C.x + .7152 * C.y + .0722 * C.z; }
FVector2f PlaneContrast(double El, double Storm)
{
	// 太陽仰角、整架受光的中間值、開關每多 1 次方加多少。開關的 1.5＝同一種灰漆「受光面 ÷ 背光面」真的是關掉時的 1.5 倍：白天受光平均，要的次方比夜裡大。四個時刻用雲端的圖量的（37.5、2.3、−29、−40 度），中間用內插【提案】
	static const float T[][3] = {{-65, .40f, 2.8f}, {-40, .40f, 2.8f}, {-29, .25f, 3.2f}, {-13, .32f, 3.3f}, {-2.8f, .37f, 4.f}, {2.3f, .73f, 4.4f}, {5.8f, .80f, 4.8f}, {20, 1.f, 6.6f}, {37.5f, 1.12f, 8.4f}}; int32 I = 0; while (I < 7 && El > T[I + 1][0]) I++;
	const float A = FMath::Clamp((float(El) - T[I][0]) / (T[I + 1][0] - T[I][0]), 0.f, 1.f), P = FMath::Lerp(T[I][1], T[I + 1][1], A), K = CVarF14Contrast.GetValueOnGameThread(); if (K < 0) return FVector2f(K, P);
	const float Ps = P * float(1 - .45 * Storm);
	return FVector2f(1.f + FMath::Max(K - 1.f, 0.f) * FMath::Lerp(T[I][2], T[I + 1][2], A), Ps);
}
FString PartName(int32 I) { return FString::Printf(TEXT("SM_F14_%02d"), I); }
}  // namespace

bool AAzrF14::ReadBin(const FString& Path, TArray<FMat>& Mats, TArray<FNode>& Nodes, TFunction<void(int32, const TArray<FIntVector>&, const float*, int32, const uint32*, int32)> OnMesh)
{
	TArray<uint8> Raw;
	if (!FFileHelper::LoadFileToArray(Raw, *Path, FILEREAD_Silent) || Raw.Num() < 12 || FMemory::Memcmp(Raw.GetData(), "AZF1", 4) != 0) return false;
	int64 O = 4; bool bOk = true;
	const auto Take = [&](int64 N) -> const uint8* { static const uint8 Zero[256] = {}; if (O + N > Raw.Num()) { bOk = false; return Zero; } const uint8* P = Raw.GetData() + O; O += N; return P; };
	const auto I32 = [&]() { int32 V; FMemory::Memcpy(&V, Take(4), 4); return V; };
	const auto F32 = [&]() { float V; FMemory::Memcpy(&V, Take(4), 4); return V; };
	const auto Str = [&]() { return FString(UTF8_TO_TCHAR(reinterpret_cast<const char*>(Take(64)))); };
	const int32 NM = I32(), NN = I32(); if (NM < 0 || NN < 0 || NM > 1000 || NN > 1000) return false;
	for (int32 I = 0; I < NM && bOk; I++) { FMat M; M.Name = Str(); M.Tex = Str(); M.Kind = I32(); M.Rough = F32(); M.Opacity = F32(); Mats.Add(M); }
	for (int32 I = 0; I < NN && bOk; I++)
	{
		FNode N; float P[3], Q[4], A[3]; N.Name = Str(); N.Parent = I32(); for (float& V : P) V = F32(); for (float& V : Q) V = F32();
		N.Part.role = I32(); N.Part.side = I32(); N.Part.idx = I32(); for (float& V : A) V = F32(); N.Part.min = F32(); N.Part.max = F32();
		N.Pos = FVector(ToUe(P)) * 100.0; N.Rest = QuatUe(Q).GetNormalized(); N.Axis = FVector(ToUe(A)).GetSafeNormal();
		const int32 NV = I32(), NT = I32(), NS = I32(); if (!bOk || NV < 0 || NT < 0 || NS < 0 || NS > NM || N.Parent >= I) return false;
		TArray<FIntVector> Sec; for (int32 S = 0; S < NS; S++) { const int32 X = I32(), Y = I32(), Z = I32(); if (X < 0 || X >= NM) return false; Sec.Add(FIntVector(X, Y, Z)); N.Mats.Add(X); }
		if (NV > 0)
		{
			const int64 VB = int64(NV) * 48, IB = int64(NT) * 12; if (O + VB + IB > Raw.Num()) return false;
			if (OnMesh) OnMesh(I, Sec, reinterpret_cast<const float*>(Raw.GetData() + O), NV, reinterpret_cast<const uint32*>(Raw.GetData() + O + VB), NT);
			O += VB + IB;
		}
		Nodes.Add(N);
	}
	return bOk;
}

int32 AAzrF14::SaveMeshes(const FString& BinPath, const FString& Prefix)
{
	int32 Saved = 0;
#if WITH_EDITOR
	TArray<FMat> Ms; TArray<FNode> Ns;
	const bool bOk = ReadBin(BinPath, Ms, Ns, [&](int32 K, const TArray<FIntVector>& Sec, const float* V, int32 NV, const uint32* Idx, int32 NT)
	{
		FMeshDescription MD; FStaticMeshAttributes At(MD); At.Register();
		TVertexAttributesRef<FVector3f> Pos = At.GetVertexPositions(); TVertexInstanceAttributesRef<FVector3f> Nrm = At.GetVertexInstanceNormals(); TVertexInstanceAttributesRef<FVector2f> Uv = At.GetVertexInstanceUVs(); TVertexInstanceAttributesRef<FVector4f> Col = At.GetVertexInstanceColors();
		Uv.SetNumChannels(3); MD.ReserveNewVertices(NV); MD.ReserveNewVertexInstances(NV); MD.ReserveNewTriangles(NT);
		TArray<FVertexInstanceID> Ids; Ids.SetNum(NV);
		for (int32 I = 0; I < NV; I++)      // 每點 12 個數：位置、法線、貼圖座標、噴口收口的位移、看得到幾成天空
		{
			const float* P = V + I * 12; const FVertexID Id = MD.CreateVertex(); Pos[Id] = ToUe(P) * 100.f; const FVertexInstanceID N = MD.CreateVertexInstance(Id); Ids[I] = N; const FVector3f D = ToUe(P + 8) * 100.f;
			Nrm[N] = ToUe(P + 3).GetSafeNormal(); Uv.Set(N, 0, FVector2f(P[6], P[7])); Uv.Set(N, 1, FVector2f(D.X, D.Y)); Uv.Set(N, 2, FVector2f(D.Z, 0.f)); Col[N] = FVector4f(P[11], P[11], P[11], 1.f);
		}
		const FString Path = Prefix.IsEmpty() ? F14Dir + PartName(K) : Prefix + FString::Printf(TEXT("%02d"), K), Name = FPackageName::GetShortName(Path); UPackage* Pkg = CreatePackage(*Path); Pkg->FullyLoad(); UStaticMesh* SM = NewObject<UStaticMesh>(Pkg, *Name, RF_Public | RF_Standalone);
		for (const FIntVector& S : Sec)
		{
			const FPolygonGroupID G = MD.CreatePolygonGroup(); const FName Slot(*Ms[S.X].Name); At.GetPolygonGroupMaterialSlotNames()[G] = Slot; SM->GetStaticMaterials().Add(FStaticMaterial(UMaterial::GetDefaultMaterial(MD_Surface), Slot, Slot));
			for (int32 T = 0; T < S.Z; T++) { const uint32* t = Idx + S.Y + T * 3; const float *A = V + t[0] * 12, *B = V + t[1] * 12, *C = V + t[2] * 12; if (!FMemory::Memcmp(A, B, 12) || !FMemory::Memcmp(B, C, 12) || !FMemory::Memcmp(A, C, 12)) continue; MD.CreateTriangle(G, {Ids[t[0]], Ids[t[1]], Ids[t[2]]}); }
		}
		SM->AddSourceModel(); FMeshBuildSettings& B = SM->GetSourceModel(0).BuildSettings; B.bRecomputeNormals = false; B.bRecomputeTangents = true; B.bUseMikkTSpace = true; B.bGenerateLightmapUVs = false; B.bUseFullPrecisionUVs = true; B.bUseHighPrecisionTangentBasis = true; B.bRemoveDegenerates = true;
		UStaticMesh::FBuildMeshDescriptionsParams BP; BP.bBuildSimpleCollision = false; BP.bMarkPackageDirty = false; BP.bFastBuild = false; BP.bCommitMeshDescription = true; SM->BuildFromMeshDescriptions({&MD}, BP);
		FSavePackageArgs SA; SA.TopLevelFlags = RF_Public | RF_Standalone;
		if (UPackage::SavePackage(Pkg, SM, *FPackageName::LongPackageNameToFilename(Path, FPackageName::GetAssetPackageExtension()), SA)) Saved++; else UE_LOG(LogAzrF14, Error, TEXT("F-14 網格存檔失敗：%s"), *Path);
	});
	if (!bOk) { UE_LOG(LogAzrF14, Error, TEXT("F-14 讀不到或格式不對：%s"), *BinPath); return 0; }
	if (Prefix.IsEmpty()) { TArray<uint8> Raw; FFileHelper::LoadFileToArray(Raw, *BinPath); FFileHelper::SaveArrayToFile(Raw, *(FPaths::ProjectContentDir() / F14Bin)); }
#endif
	return Saved;
}

AAzrF14::AAzrF14()
{
	PrimaryActorTick.bCanEverTick = false;
	Root = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
	RootComponent = Root; Root->SetMobility(EComponentMobility::Movable);
}

bool AAzrF14::ReadF14(TArray<FMat>& Mats, TArray<FNode>& Nodes) { return ReadBin(FPaths::ProjectContentDir() / F14Bin, Mats, Nodes, nullptr); }
UStaticMesh* AAzrF14::MeshF14(int32 I) { return LoadObject<UStaticMesh>(nullptr, *(F14Dir + PartName(I) + TEXT(".") + PartName(I))); }

bool AAzrF14::Wear(const FString& InType)
{
	if (InType == Type && Parts.Num()) return true;
	const bool bF14 = InType == TEXT("F-14"); const azrw::FRig* Rig = azrw::Rigs().FindByPredicate([&](const azrw::FRig& R) { return InType == R.Type; });
	UMaterialInterface *Skin = LoadObject<UMaterialInterface>(nullptr, *(FString(F14Dir) + TEXT("M_AzrF14.M_AzrF14"))), *Glass = LoadObject<UMaterialInterface>(nullptr, *(FString(F14Dir) + TEXT("M_AzrF14Glass.M_AzrF14Glass")));
	if (!Skin || !Glass) { UE_LOG(LogAzrF14, Error, TEXT("缺 M_AzrF14 或 M_AzrF14Glass：先跑 build_f14.py")); return false; }
	// 先全部讀好，缺一樣就不換
	TArray<FMat> Ms; TArray<FNode> Ns; TArray<UStaticMesh*> Me; TArray<UTexture2D*> Tx; const FString File = Rig ? FString(Rig->File) : FString();
	if (bF14)
	{
		if (!ReadF14(Ms, Ns)) { UE_LOG(LogAzrF14, Error, TEXT("缺 F-14 素材（Content/%s）：先跑 build_f14.py"), F14Bin); return false; }
		for (const FMat& M : Ms) { UTexture2D* T = M.Tex.IsEmpty() ? nullptr : LoadObject<UTexture2D>(nullptr, *(F14Dir + M.Tex + TEXT(".") + M.Tex)); if (!T) UE_LOG(LogAzrF14, Warning, TEXT("F-14 材質 %s 沒有貼圖 %s"), *M.Name, *M.Tex); Tx.Add(T); }
	}
	else
	{
		UTexture2D* T = Rig ? LoadObject<UTexture2D>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Planes/T_Plane_%s.T_Plane_%s"), *File, *File)) : nullptr; if (!T) { UE_LOG(LogAzrF14, Error, TEXT("沒有 %s 的貼圖：先跑 build_planes.py"), *InType); return false; }
		for (int32 I = 0; I < Rig->Mats.Num(); I++) { FMat M; M.Kind = I ? 1 : 0; M.Opacity = I ? Rig->Mats[I] : 1; Ms.Add(M); Tx.Add(T); }
		for (const azrw::FRigNode& R : Rig->Nodes) { FNode N; N.Rig = &R; N.Name = R.Name; N.Parent = R.Parent; N.Pos = azrw::RigV(R.Pos) * 100; N.Rest = FQuat(R.Rest[0], R.Rest[1], R.Rest[2], R.Rest[3]).GetNormalized(); N.Axis = azrw::RigV(R.Axis).GetSafeNormal(); Ns.Add(N); }
	}
	for (int32 I = 0; I < Ns.Num(); I++)
	{
		FNode& N = Ns[I]; const bool bMesh = bF14 ? N.Mats.Num() > 0 : N.Rig->bMesh != 0; const FString Nm = FString::Printf(TEXT("SM_%s_%02d"), *File, I);
		UStaticMesh* M = !bMesh ? nullptr : bF14 ? MeshF14(I) : LoadObject<UStaticMesh>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Planes/%s.%s"), *Nm, *Nm));
		if (bMesh && !M) { UE_LOG(LogAzrF14, Error, TEXT("缺 %s 的第 %d 個網格（%s）：先跑 build_f14.py、build_planes.py"), *InType, I, *N.Name); return false; }
		if (!bF14 && M) { int32 G = 0; for (const FStaticMaterial& S : M->GetStaticMaterials()) N.Mats.Add(S.MaterialSlotName.ToString().StartsWith(TEXT("glass")) ? FMath::Min(1 + G++, Ms.Num() - 1) : 0); }
		Me.Add(M);
	}

	for (int32 I = Parts.Num() - 1; I >= 0; I--) if (Parts[I]) Parts[I]->DestroyComponent();
	Parts.Reset(); Mids.Reset(); Mats = MoveTemp(Ms); Nodes = MoveTemp(Ns); Type = InType; Metal = bF14 ? .75f : Rig->Metal; SkyBound = -1; NozzleSet = -1; BayT = 1e9; for (double& X : Slow) X = 0;
	for (int32 I = 0; I < Mats.Num(); I++)
	{
		const FMat& M = Mats[I]; UMaterialInstanceDynamic* D = UMaterialInstanceDynamic::Create(M.Kind == 1 ? Glass : Skin, this); D->SetTextureParameterValue(TEXT("Env"), EnvRT); if (Tx[I]) D->SetTextureParameterValue(TEXT("Base"), Tx[I]);
		// 照網頁版 GltfModels.ts applySkin／prepare：金屬 .75、粗糙 .42（再乘斑駁貼圖）、亮漆 .85 × .95、亮漆粗糙 .07、拉絲法線 .25 × 1.2、各向異性 .35。導演 12-26：依照網頁版，不要自己換。其他飛機的金屬、粗糙照它自己的模型
		if (M.Kind == 1) D->SetScalarParameterValue(TEXT("GlassAlpha"), M.Opacity);
		else { D->SetScalarParameterValue(TEXT("Metal"), Metal); D->SetScalarParameterValue(TEXT("Rough"), bF14 ? .42f : Rig->Rough); D->SetScalarParameterValue(TEXT("Coat"), .8075f); D->SetScalarParameterValue(TEXT("CoatRough"), .07f); }
		Mids.Add(D);
	}
	for (int32 I = 0; I < Nodes.Num(); I++)
	{
		const FNode& N = Nodes[I]; UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this); C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(N.Parent >= 0 ? static_cast<USceneComponent*>(Parts[N.Parent]) : Root.Get()); C->SetRelativeLocationAndRotation(N.Pos, N.Rest);
		if (Me[I]) { C->SetStaticMesh(Me[I]); for (int32 M = 0; M < N.Mats.Num(); M++) C->SetMaterial(M, Mids[N.Mats[M]]); }
		C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetCastShadow(true); C->bCastInsetShadow = true; C->bLightAttachmentsAsGroup = I == 0;      // 機翼、尾翼落在機身上的影子用飛機專用的一張影子圖，才夠細
		C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bAffectDistanceFieldLighting = false; C->bAffectDynamicIndirectLighting = false;
		C->BoundsScale = 1.2f; C->SetVisibility(!Fx.bNose); C->RegisterComponent(); Parts.Add(C);
	}

	// 噴口、翼尖、垂尾：機翼和垂尾的凝結雲只有 F-14 量過噴發點
	const FAzrF14Fx Std; Fx.Hide(); Fx.bOther = !bF14; Fx.bFlat = InType == TEXT("F-22"); Fx.Fins.Reset(); Fx.TipAt.Reset(); HalfSpan = 0;
	if (bF14)
	{
		Fx.NozAt = Std.NozAt; Fx.NozRad = Std.NozRad; for (const azrw::plane::WingTip& W : azrw::plane::Tips) Fx.TipAt.Add({W.node, FVector3f(W.x, W.y, W.z)}); for (int32 I = 0; I < Nodes.Num(); I++) if (Nodes[I].Part.role == 4) Fx.Fins.Add(I);
	}
	else
	{
		Fx.NozAt.Reset(); for (const auto& Z : Rig->Noz) { Fx.NozAt.Add(azrw::RigWeb(Z.At)); Fx.NozRad = Z.R; } for (const auto& P : Rig->Tips) { Fx.TipAt.Add({P.Node, azrw::RigWeb(P.At)}); HalfSpan = FMath::Max(HalfSpan, FMath::Abs(double(P.At[1]))); }
	}
	UE_LOG(LogAzrF14, Display, TEXT("自己開的飛機：%s，%d 個關節節點、%d 種材質"), *Type, Nodes.Num(), Mats.Num()); return true;
}

bool AAzrF14::Build(const FString& InType)
{
	// 飛機四周的實景：每格在飛機的位置拍一圈，機身的環境光和倒影都讀它（AzrAircraft.ush）
	const int32 EnvAsk = CVarF14Env.GetValueOnGameThread(), EnvSize = EnvAsk > 0 ? FMath::Clamp(int32(FMath::RoundUpToPowerOfTwo(EnvAsk)), 16, 512) : 16;
	EnvRT = NewObject<UTextureRenderTargetCube>(this); EnvRT->bHDR = true; EnvRT->bAutoGenerateMips = true; EnvRT->MipsSamplerFilter = TF_Bilinear; EnvRT->Filter = TF_Trilinear; EnvRT->ClearColor = FLinearColor::Black; EnvRT->Init(EnvSize, PF_FloatRGBA); EnvRT->UpdateResourceImmediate(true);
	EnvCap = NewObject<USceneCaptureComponentCube>(this); EnvCap->SetupAttachment(Root); EnvCap->TextureTarget = EnvRT; EnvCap->bCaptureOnMovement = false; EnvCap->bCaptureRotation = false;
	EnvCap->CaptureSource = ESceneCaptureSource::SCS_SceneColorHDRNoAlpha; EnvCap->HiddenActors.Add(this);
	FEngineShowFlags& F = EnvCap->ShowFlags; F.SetAntiAliasing(false); F.SetTemporalAA(false); F.SetMotionBlur(false); F.SetBloom(false); F.SetEyeAdaptation(false); F.SetPostProcessing(false); F.SetLumenGlobalIllumination(false); F.SetLumenReflections(false); F.SetScreenSpaceReflections(false); F.SetAmbientOcclusion(false); F.SetTranslucency(false);
	F.SetAtmosphere(true); F.SetCloud(true); F.SetFog(true);
	// 引擎預設把材質 AO 也乘在自發光上：機身 AO 是 0，四周實景的光會整個被乘掉（12-26 實拍，背光面全黑）。只在有飛機時關掉這個乘法
	UPostProcessComponent* PP = NewObject<UPostProcessComponent>(this); PP->SetupAttachment(Root); PP->bUnbound = true; PP->Priority = 1000.f; PP->Settings.bOverride_AmbientOcclusionStaticFraction = true; PP->Settings.AmbientOcclusionStaticFraction = 0.f; PP->RegisterComponent();
	EnvCap->bCaptureEveryFrame = EnvAsk > 0; EnvCap->RegisterComponent();
	// 每格一面用的鏡頭：設定和上面那圈一樣，拍好再抄進那一面
	EnvHistory = MakeShared<FAzrEnvHistory, ESPMode::ThreadSafe>();
	EnvFaceRT = NewObject<UTextureRenderTarget2D>(this); EnvFaceRT->ClearColor = FLinearColor::Black; EnvFaceRT->InitCustomFormat(EnvSize, EnvSize, PF_FloatRGBA, true); EnvFaceRT->UpdateResourceImmediate(true);
	EnvFaceCap = NewObject<USceneCaptureComponent2D>(this); EnvFaceCap->SetupAttachment(Root); EnvFaceCap->SetUsingAbsoluteRotation(true); EnvFaceCap->TextureTarget = EnvFaceRT; EnvFaceCap->FOVAngle = 90.f;
	EnvFaceCap->bCaptureEveryFrame = false; EnvFaceCap->bCaptureOnMovement = false; EnvFaceCap->CaptureSource = EnvCap->CaptureSource; EnvFaceCap->HiddenActors.Add(this); EnvFaceCap->ShowFlags = F; EnvFaceCap->RegisterComponent();

	if (IConsoleVariable* An = IConsoleManager::Get().FindConsoleVariable(TEXT("r.AnisotropicMaterials"))) An->Set(1, ECVF_SetByCode);      // 機身的拉絲高光要用
	if (!Wear(InType)) return false;
	Fx.Aim = [this](const azrw::plane::PlaneState& S, int32 K, FVector& At, FVector& Aft) { Aim(S, K, At, Aft); };
	Fx.PointAt = [this](const azrw::plane::PlaneState& S, int32 N, const FVector3f& P) { return PointAt(S, N, P); };
	if (!Fx.Build(this, EnvRT)) UE_LOG(LogAzrF14, Error, TEXT("缺後燃器、水氣的材質：先跑 build_f14.py"));
	if (!FAzrPrewarm::Get().Done()) FAzrPrewarm::Get().Add(WarmShadeName);
	return true;
}

double AAzrF14::NodeDeg(const FNode& N, const azrw::plane::PlaneState& S)
{
	const double Sweep = S.sweep * FullSweepDeg; return N.Part.role == 7 ? -Sweep * N.Part.side : azrw::plane::RigAngleDeg(N.Part, S, Sweep);      // 7＝外翼：繞模型的直立軸往後掠
}

bool AAzrF14::Turns(const FNode& N) { return N.Rig ? N.Rig->Role > 0 || N.Rig->Pitch != 0 || N.Rig->Push != 0 || N.Rig->Roll != 0 || N.Rig->Yaw != 0 : N.Part.role >= 1 && N.Part.role <= 7; }
double AAzrF14::Angle(const FNode& N, const azrw::plane::PlaneState& S) const { return !N.Rig ? NodeDeg(N, S) : N.Rig->Role > 0 ? azrw::RigDeg(*N.Rig, S, Fx.bFlat, Slow[0], azrw::BayOpen(BayT)) : N.Rig->bNozzle ? 0 : azrw::RigLinear(*N.Rig, S); }

// Su-57 的噴嘴：上下（拉桿 18 度、滾轉時左右差 10 度，合計最多 20）和左右 15 度（models.ts，同 AAzrPlanes::Pose）
static FQuat SwivelTurn(const azrw::FRigNode& R, const double (&Tv)[3]) { const double Up = FMath::Clamp(Tv[0] * R.Pitch + Tv[1] * R.Roll, -20.0, 20.0), Side = Tv[2] * FMath::Abs(R.Yaw); return FQuat(azrw::RigV(R.Axis).GetSafeNormal(), FMath::DegreesToRadians(-Up)) * FQuat(FVector::UpVector, FMath::DegreesToRadians(-Side)); }

void AAzrF14::Aim(const azrw::plane::PlaneState& S, int32 K, FVector& At, FVector& Aft) const
{
	if (!Fx.NozAt.IsValidIndex(K)) return; const FVector3f& Nz = Fx.NozAt[K]; const FVector Exit = FVector(-Nz.Z, Nz.X, Nz.Y) * 100; FVector Hinge = FVector::ZeroVector; FQuat Q = FQuat::Identity; int32 Num = 0;
	for (const FNode& N : Nodes)
	{
		if (!N.Rig || N.Pos.Y * Exit.Y < 0) continue;
		if (N.Rig->bNozzle) { Hinge = N.Pos; Q = SwivelTurn(*N.Rig, Slow); Num = 1; break; }
		if (N.Rig->Role == azrw::RNozzle) { Hinge += N.Pos; Num++; Q = FQuat(FVector::RightVector, FMath::DegreesToRadians(azrw::plane::Clamp(Slow[0] * 1.5, -1, 1) * 20)); }      // 上下片一起偏：噴流跟著往上（拉桿，機尾被往下推）
	}
	if (!Num) return; Hinge /= Num; Hinge.Y = Exit.Y;
	const FQuat F = FRotationMatrix::MakeFromXZ(FVector(S.fwd.x, S.fwd.y, S.fwd.z), FVector(S.up.x, S.up.y, S.up.z)).ToQuat();
	At = FVector(S.pos.x, S.pos.y, S.pos.z) * 100.0 + F.RotateVector(Hinge + Q.RotateVector(Exit - Hinge)); Aft = F.RotateVector(Q.RotateVector(FVector(-1, 0, 0)));
}

FVector AAzrF14::PointAt(const azrw::plane::PlaneState& S, int32 Node, const FVector3f& Web) const
{
	FVector P(-Web.Z * 100.0, Web.X * 100.0, Web.Y * 100.0);
	for (int32 I = Node; I >= 0; I = Nodes[I].Parent) { const FNode& N = Nodes[I]; const FQuat Q = Turns(N) ? N.Rest * FQuat(N.Axis, FMath::DegreesToRadians(-Angle(N, S))) : N.Rest; P = N.Pos + Q.RotateVector(P); }
	return FVector(S.pos.x, S.pos.y, S.pos.z) * 100.0 + FRotationMatrix::MakeFromXZ(FVector(S.fwd.x, S.fwd.y, S.fwd.z), FVector(S.up.x, S.up.y, S.up.z)).ToQuat().RotateVector(P);
}

static TAutoConsoleVariable<float> CVarF14Beam(TEXT("azr.F14Beam"), 1.f, TEXT("ANZU 的震盪束照在 F-14 上多亮【提案】；0＝不照"));
int32 AAzrF14::EnvBurst = 0; static int32 EnvTurn = 0;
// 上一格拍好的那一面抄進四周實景、重做模糊層，再拍下一面
void AAzrF14::StepEnv(const FVector& At)
{
	if (!EnvCap || !EnvFaceCap || CVarF14Env.GetValueOnGameThread() <= 0 || EnvFrame == GFrameCounter) return;
	EnvFrame = GFrameCounter; AzrEnvSkyReady();
	// 開場、瞬間移動、換時間（太陽一格走超過 0.5 度）：六面都過時，重新拍滿
	const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
	const FVector Sun = Dir ? FRotator(Dir->GetSun().elevationDeg, Dir->GetSun().azimuthDeg, 0.0).Vector() : FVector::UpVector;
	if (FVector::DistSquared(At, EnvAt) > FMath::Square(50000.0) || FVector::DotProduct(Sun, EnvSun) < 0.99996) { EnvWarm = bEnvWarmed ? FMath::Max(CVarF14EnvWarm.GetValueOnGameThread() - 24, 0) : 0; bEnvFresh = true; AzrCloudPassEnvForget(); }      // 開場拍滿 60 格；之後換位置、換時間只要 24 格：重飛的黑幕只有 .9 秒，60 格拍不完，亮回來還有一兩秒每格多十幾毫秒【提案】
	EnvAt = At; EnvSun = Sun;
	if (EnvBurst > 0) { EnvBurst = 0; EnvWarm = FMath::Min(EnvWarm, FMath::Max(CVarF14EnvWarm.GetValueOnGameThread() - 2, 0)); }
	const bool bAll = CVarF14EnvFaces.GetValueOnGameThread() <= 0 || EnvWarm < CVarF14EnvWarm.GetValueOnGameThread();
	EnvWarm++;
	EnvCap->bCaptureEveryFrame = bAll;
	CSV_CUSTOM_STAT(AzrPlaneCut, EnvShot, 0, ECsvCustomStatOp::Set);
	const int32 Save = CVarF14EnvSave.GetValueOnGameThread(), Pace = CVarF14EnvPace.GetValueOnGameThread(); int32 Every = Save & 1 ? 2 : 1;      // 六面照世界方向拍，滾轉不會讓它過時
	for (USceneCaptureComponent* C : {static_cast<USceneCaptureComponent*>(EnvCap.Get()), static_cast<USceneCaptureComponent*>(EnvFaceCap.Get())}) C->ShowFlags.SetDynamicShadows(!(Save & 2));
	// 引擎每個畫面（主畫面、四周實景）都先算一組「半透明東西受光」的立體圖。這個遊戲會受光的半透明只有座艙玻璃，它逐像素打光，不讀這組圖
	if (static IConsoleVariable* const Tv = IConsoleManager::Get().FindConsoleVariable(TEXT("r.TranslucencyLightingVolume")); Tv && bool(Save & 4) != bNoTransVolume) { bNoTransVolume = Save & 4; Tv->Set(bNoTransVolume ? 0 : 1, ECVF_SetByCode); }
	if (bAll) { EnvFace = -1; EnvStep = 0; if (bEnvFresh) EnvHistory = MakeShared<FAzrEnvHistory, ESPMode::ThreadSafe>(); bEnvFresh = false; return; }
	bEnvWarmed = true;
	if (Pace > 0)
	{
		const float Change = EnvHistory->Change.exchange(0.f); if (Change > CVarF14EnvFast.GetValueOnGameThread()) { if (EnvDense <= 0) UE_LOG(LogAzrF14, Verbose, TEXT("四周實景變得快（差 %.2f），改成密集拍"), Change); EnvDense = 30; } else if (EnvDense > 0) EnvDense--;
		if (EnvDense <= 0) Every = FMath::Clamp(Pace, Every, 8);
	}
	if (EnvFace >= 0)      // 上一次拍好的那一面：分 Every 步混進去，最後一步全部換新，同一格再拍下一面
	{
		FTextureRenderTargetResource *Src = EnvFaceRT->GameThread_GetRenderTargetResource(), *Dst = EnvRT->GameThread_GetRenderTargetResource(); EnvStep++;
		if (Src && Dst)
		{
			ENQUEUE_RENDER_COMMAND(AzrF14EnvFace)([Src, Dst, Face = EnvFace, Mix = FMath::Min(float(EnvStep) / Every, 1.f), bKeep = EnvStep >= Every, bBlur = CVarF14EnvFaces.GetValueOnGameThread() != 2, bMeasure = Pace > 0 && EnvStep == 1, H = EnvHistory](FRHICommandListImmediate& RHICmdList)
			{
				// 六面圖的 GetRenderTargetTexture 給的是引擎另開的一張平面暫存圖，抄第 1 面就當掉（12-26 ROG 查到）；要用 GetTextureRHI
				AzrPutEnvFace(RHICmdList, Src->GetRenderTargetTexture(), Dst->GetTextureRHI(), Face, Mix, bKeep, bBlur, bMeasure, *H);
			});
		}
		if (EnvStep < Every) { if (EnvStep + 1 >= Every && (CVarF14EnvSplit.GetValueOnGameThread() <= 1 || EnvTurn + 1 >= CVarF14EnvSplit.GetValueOnGameThread())) GAzrEnvCapFrame = GFrameCounter + 1; return; }
	}
	EnvStep = 0; EnvFace = (EnvFace + 1) % 6;
	static const FVector Fwd[6] = {{1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}}, Up[6] = {{0, 1, 0}, {0, 1, 0}, {0, 0, -1}, {0, 0, 1}, {0, 1, 0}, {0, 1, 0}};      // 引擎六面的朝向（CalcCubeFaceViewRotationMatrix）
	EnvFaceCap->SetWorldRotation(FRotationMatrix::MakeFromXZ(Fwd[EnvFace], Up[EnvFace]).ToQuat());
	// 底（天、海、島）隔幾次才真的拍，中間只重算雲。次數不能是 2、3 的倍數，不然有幾面永遠輪不到
	int32 Split = FMath::Clamp(CVarF14EnvSplit.GetValueOnGameThread(), 0, 25); while (Split > 1 && (Split % 2 == 0 || Split % 3 == 0)) Split++;
	const bool bShot = Split <= 1 || ++EnvTurn >= Split || !AzrCloudPassEnvHeld(EnvFace); if (bShot) EnvTurn = 0;
	ENQUEUE_RENDER_COMMAND(AzrF14EnvTo)([To = EnvFaceRT->GameThread_GetRenderTargetResource(), Face = EnvFace, Eye = EnvFaceCap->GetComponentLocation(), bShot](FRHICommandListImmediate&) { AzrCloudPassEnvFace(To ? To->GetRenderTargetTexture().GetReference() : nullptr, Face, Eye, bShot); });      // 雲和主畫面一起算（azr.CloudPass.EnvPair）
	if (bShot) EnvFaceCap->CaptureSceneDeferred(); if (Every > 1 && Pace > 0) AzrCloudPassRest();
	CSV_CUSTOM_STAT(AzrPlaneCut, EnvShot, bShot ? 1 : 0, ECsvCustomStatOp::Set);      // 這一格有拍四周實景：平均 .5＝兩格一次、.25＝四格一次
}

/**
 * 飛機專用的影子（bCastInsetShadow）投到畫面上時，引擎（ShadowRendering.cpp）會換著色器：影子圖 512 以上、256、128 以下各一份柔邊，鏡頭在影子範圍裡面、外面各一份遮罩。
 * 讀取時鏡頭不動，只會用到其中一種，換鏡頭、轉彎時就漏編 2 個（12-31 遊戲電腦：第一關 0 秒和 35～45 秒、第二關 71 秒、核爆 5.8 和 39.4 秒；雲端第二關 63 秒抓到名字）。
 * 所以讀取時放幾個只投影子、不畫的方塊：五個由小到大，每個大一倍，擺在影子碰不到鏡頭的地方；一個包住鏡頭。大小照畫面比例，解析度多少都輪得到。
 */
void AAzrF14::WarmShade()
{
	const bool bOn = FAzrPrewarm::Get().Drawing(); if (!bOn) { for (UStaticMeshComponent* C : ShadeWarm) if (C) C->DestroyComponent(); ShadeWarm.Reset(); return; }
	const APlayerController* PC = GetWorld()->GetFirstPlayerController(); const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); if (!PC || !PC->PlayerCameraManager || !Dir) return;
	constexpr int32 kSizes = 5; constexpr double kFar = 2000, kMost = .64;      // 方塊離鏡頭 20 公尺，最大的半徑是距離的 .64 倍【提案】
	if (ShadeWarm.IsEmpty())
	{
		UStaticMesh* Box = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube")); if (!Box) return;
		for (int32 I = 0; I <= kSizes; I++)
		{
			UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this); C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(Root); C->SetUsingAbsoluteLocation(true); C->SetUsingAbsoluteRotation(true); C->SetUsingAbsoluteScale(true);
			C->SetStaticMesh(Box); C->SetMaterial(0, UMaterial::GetDefaultMaterial(MD_Surface)); C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetCastShadow(true); C->bCastInsetShadow = true; C->SetRenderInMainPass(false); C->SetRenderInDepthPass(false);
			C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bAffectDistanceFieldLighting = false; C->bAffectDynamicIndirectLighting = false; C->RegisterComponent(); ShadeWarm.Add(C);
		}
	}
	const FVector Eye = PC->PlayerCameraManager->GetCameraLocation(), Fw = PC->PlayerCameraManager->GetCameraRotation().Vector(); const bool bSun = Dir->GetSun().elevationDeg > 0; FVector Li;
	azrw::DirectionFromAzEl(bSun ? Dir->GetSun().azimuthDeg : Dir->GetMoon().azimuthDeg, bSun ? Dir->GetSun().elevationDeg : Dir->GetMoon().elevationDeg, Li.X, Li.Y, Li.Z);
	FVector Side = FVector::CrossProduct(Fw, Li).GetSafeNormal(); if (Side.IsZero()) Side = FVector::RightVector;      // 和陽光垂直的方向移開，影子才不會掃到鏡頭
	for (int32 I = 0; I <= kSizes; I++)
	{
		const double R = I < kSizes ? kFar * kMost / (1 << I) : 200; ShadeWarm[I]->SetWorldLocationAndRotation(I < kSizes ? Eye + Fw * kFar + Side * (R + 200) : Eye + Fw * 20, FQuat::Identity); ShadeWarm[I]->SetWorldScale3D(FVector(R / 86.6));      // 86.6＝引擎方塊（邊長 1 公尺）的外接球半徑
	}
	FAzrPrewarm::Get().Mark(WarmShadeName);
}

void AAzrF14::Apply(const azrw::plane::PlaneState& S)
{
	const FVector F(S.fwd.x, S.fwd.y, S.fwd.z), U(S.up.x, S.up.y, S.up.z);
	// 讀取時單數格停在原地、雙數格照動（再挪 20 公分，停著等的時候也算動），會動和不動兩種著色器都用過一次，起飛那一刻才不會第一次拿出來（12-31 遊戲電腦，同 FAzrCombat::Warm）
	const bool bStay = FAzrPrewarm::Get().Drawing() && GFrameCounter % 2;
	const FVector Nudge = FAzrPrewarm::Get().Drawing() && GFrameCounter % 4 < 2 ? U * 20.0 : FVector::ZeroVector;
	if (!bStay) SetActorLocationAndRotation(FVector(S.pos.x, S.pos.y, S.pos.z) * 100.0 + Nudge, FRotationMatrix::MakeFromXZ(F, U).ToQuat());
	if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()))
	{
		Dir->SetPlaneShade(GetActorLocation(), F, U, HalfSpan > 0 ? HalfSpan : FMath::Lerp(9.8, 5.8, S.sweep));      // F-14 翼展 64 → 38 ft，隨後掠；其他照翼尖
		if (SkyBound != Dir->CurrentSkySerial()) { SkyBound = Dir->CurrentSkySerial(); for (UMaterialInstanceDynamic* I : Mids) Dir->BindSky(I); for (UMaterialInstanceDynamic* I : Guests) Dir->BindSky(I); }
	}
	{ const double Dt = GetWorld()->GetDeltaSeconds(), K = FMath::Min(1.0, Dt * 9), In[3] = {S.pitch, S.roll, S.yaw}; for (int32 I = 0; I < 3; I++) Slow[I] += (In[I] - Slow[I]) * K; BayT += Dt; }
	for (int32 I = 0; I < Nodes.Num(); I++)
	{
		FNode& N = Nodes[I]; if (bStay || !Turns(N)) continue;
		if (N.Rig && N.Rig->bNozzle) { Parts[I]->SetRelativeRotation(SwivelTurn(*N.Rig, Slow)); continue; }
		N.Deg = Angle(N, S);
		Parts[I]->SetRelativeRotation(N.Rest * FQuat(N.Axis, FMath::DegreesToRadians(-N.Deg)));
	}
	StepEnv(GetActorLocation());
	if (CVarF14EnvLog.GetValueOnGameThread() == 2 && EnvRT)
		if (FTextureRenderTargetCubeResource* R = static_cast<FTextureRenderTargetCubeResource*>(EnvRT->GameThread_GetRenderTargetResource()))
			for (int32 K = 0; K < 6; K++) { TArray<FFloat16Color> Px; R->ReadFloat16Pixels(Px, FReadSurfaceDataFlags(RCM_MinMax, ECubeFace(K))); FFileHelper::SaveArrayToFile(TArrayView<const uint8>(reinterpret_cast<const uint8*>(Px.GetData()), Px.Num() * sizeof(FFloat16Color)), *(FPaths::ProjectSavedDir() / FString::Printf(TEXT("EnvDump/%05d_%d.bin"), int32(GFrameCounter), K))); }
	if (CVarF14EnvLog.GetValueOnGameThread() == 1 && EnvRT && ApplyCount++ % 4 == 3 && ApplyCount < 60)
		if (FTextureRenderTargetCubeResource* R = static_cast<FTextureRenderTargetCubeResource*>(EnvRT->GameThread_GetRenderTargetResource()))
			for (int32 K = 0; K < 6; K++)
			{
				TArray<FFloat16Color> Px; R->ReadFloat16Pixels(Px, FReadSurfaceDataFlags(RCM_MinMax, ECubeFace(K))); FVector3d A(0, 0, 0); for (const FFloat16Color& C : Px) A += FVector3d(C.R.GetFloat(), C.G.GetFloat(), C.B.GetFloat()) / FMath::Max(Px.Num(), 1);
				UE_LOG(LogAzrF14, Log, TEXT("四周實景第 %d 面平均 %.3f %.3f %.3f（%d 點）"), K, A.X, A.Y, A.Z, Px.Num());
			}
	WarmShade();
	if (const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()))      // 只照飛機的夜間月光：雲、海、島不吃這道光
	{
		azrw::plane::V3 Su, Mo; azrw::DirectionFromAzEl(Dir->GetSun().azimuthDeg, Dir->GetSun().elevationDeg, Su.x, Su.y, Su.z); azrw::DirectionFromAzEl(Dir->GetMoon().azimuthDeg, Dir->GetMoon().elevationDeg, Mo.x, Mo.y, Mo.z);
		// 天氣：網頁只有晴、多雲、陰雨三組。陰、霧當多雲，雨、雷雨當陰雨【提案】；網頁的 cgStorm：多雲 .45、陰雨 1
		{
			const int32 Ty = CVarF14Weather.GetValueOnGameThread() ? Dir->Target().I(azrw::P::WeatherType) : 0; const double S1 = Ty == int32(azrw::EWeather::Rain) || Ty == int32(azrw::EWeather::Thunderstorm) ? 1 : 0, C1 = Ty != 0 && S1 == 0 ? 1 : 0, Now = GetWorld()->GetTimeSeconds();
			// 換進、換出第二關雷雨那份天空，整片雲是同一格換掉的：機身的光一起換。以前還照換天氣慢慢轉（兩分鐘），開打前兩分鐘天是陰的、機身還是大晴天的光，白得刺眼，之後才越來越暗
			const bool bCut = WxSky != Dir->CurrentSky() && FMath::Max(WxSky, Dir->CurrentSky()) >= azrw::kOldGreySky; WxSky = Dir->CurrentSky();
			const double St = WxC < 0 || bCut || CVarF14Weather.GetValueOnGameThread() == 2 ? 1 : FMath::Max(Now - WxT, 0.0) / FMath::Max(Dir->Applied()[azrw::P::WeatherTransitionSec], .1); WxT = Now; if (WxC < 0) WxC = 0; WxC += FMath::Clamp(C1 - WxC, -St, St); WxS += FMath::Clamp(S1 - WxS, -St, St);
		}
		// 飛到灰雲上面（10,054 m 以上）：頭上是晴天、腳下是亮的雲，機身的光六成換回晴天那組；全換會白得刺眼【提案】
		const double Rainy = 1.0 - Dir->AboveGreyLid() * FMath::Clamp(double(CVarF14AboveClear.GetValueOnGameThread()), 0.0, 1.0), Storm = FMath::Min(WxC * .45 + WxS, 1.0) * Rainy, ElS = Dir->GetSun().elevationDeg; azrw::plane::DayLight Dl; Dl.fill = azrw::plane::DayFill(ElS); azrw::plane::DayHemi(ElS, Dl.hemiSky, Dl.hemiGround); azrw::plane::DaySky(ElS, Dl.sky); Dl.sun = azrw::plane::DaySun(ElS);
		for (azrw::plane::V3& K : Dl.sky) K = K * (FMath::Max(CVarF14Sky.GetValueOnGameThread(), 0.f) / .35);      // DaySky 的表是網頁晴天的 .35 倍；多雲、陰雨的表已經是網頁那時的比例（.70、.54）
		azrw::plane::MixWeather(ElS, WxC * Rainy, WxS * Rainy, Dl);
		if (const double Gb = Dir->BetweenGreyLid() * FMath::Clamp(double(CVarF14GreyFill.GetValueOnGameThread()), 0.0, 1.0); Gb > 0.0)
		{
			// 網頁陰雨那組是照雲底下定的：腳下是黑的海、天頂暗、朝太陽那邊有一塊亮。飛在雲海和灰雲之間，腳下是整片雲海、頭上看不到太陽：上下換成跟地平線差不多亮、太陽的光暈拿掉，背太陽那面才不會全黑、朝太陽的機翼才不會刺白
			const double Gk = CVarF14GreyGain.GetValueOnGameThread(); const auto Mix = [Gb](azrw::plane::V3& A, const azrw::plane::V3& B, double K) { A.x += (B.x * K - A.x) * Gb; A.y += (B.y * K - A.y) * Gb; A.z += (B.z * K - A.z) * Gb; };
			const azrw::plane::V3 Hor = Dl.sky[1], Up = Dl.hemiSky; Mix(Dl.sky[0], Hor, 1.2 * Gk); Mix(Dl.sky[1], Hor, Gk); Mix(Dl.sky[2], Hor, Gk); Mix(Dl.sky[3], Hor, 0.0);      // 第四個是太陽附近的光暈：灰雲擋著，沒有
			Mix(Dl.hemiSky, Up, Gk); Mix(Dl.hemiGround, Up, .8 * Gk);
		}
		azrw::plane::NightLight L = CVarF14NightMoon.GetValueOnGameThread() ? azrw::plane::AircraftNight(Su, Mo, Storm) : azrw::plane::NightLight(); const azrw::plane::V3 DayF = Dl.fill * (L.amb * CVarF14DayFill.GetValueOnGameThread()); const bool bOn = L.dirK < 1 || L.amb > 1 || DayF.x > 0;
		if (CVarF14EnvLog.GetValueOnGameThread() > 0 && ApplyCount % 8 == 1) UE_LOG(LogAzrF14, Log, TEXT("太陽仰角 %.2f 度、方位 %.1f 度"), Dir->GetSun().elevationDeg, Dir->GetSun().azimuthDeg);
		const float Dusk = DuskReal(ElS); const FVector3f SeD = AzrPlaneSun();
		if (Dusk > 0)      // 亮度照舊，顏色換成引擎當下的太陽：只照飛機的那盞光、照到機身的太陽
		{
			const azrw::plane::V3 Sr{SeD.X, SeD.Y, SeD.Z}; const double Ls = Lum(Sr), A = FMath::SmoothStep(.0, .2, Ls); const azrw::plane::V3 White{1, 1, 1}, Ti = White * (1 - A) + Sr * (A / FMath::Max(Ls, 1e-3));      // 太陽沒了就用白的
			L.col = L.col * (1 - Dusk) + Ti * (Lum(L.col) * Dusk); Dl.sun = Dl.sun * (1 - Dusk) + Ti * (Lum(Dl.sun) * Dusk);
		}
		const azrw::ToneTable Tone = AzrToneAt(Dir->GetSun().elevationDeg); Fx.SetTone(AzrFlameToneAt(Dir->GetSun().elevationDeg, Dir->NukeLook()));
		FAzrPlaneToneInput Pt; Pt.Center = GetActorLocation(); ON_SCOPE_EXIT { AzrSetPlaneTone(Pt); };
		{
			Pt.Pts.Reserve(Parts.Num() * 8);      // 舵面、噴嘴會動，每格重算；幾十個零件，只是乘矩陣
			for (const UStaticMeshComponent* C : Parts) if (C && C->GetStaticMesh())
			{
				const FBox B = C->GetStaticMesh()->GetBoundingBox(); const FTransform& T = C->GetComponentTransform();
				for (int32 K = 0; K < 8; K++) Pt.Pts.Add(FVector3f(T.TransformPosition(FVector(K & 1 ? B.Max.X : B.Min.X, K & 2 ? B.Max.Y : B.Min.Y, K & 4 ? B.Max.Z : B.Min.Z)) - Pt.Center));
			}
		}
		Pt.BmGain = CVarF14Beam.GetValueOnGameThread(); Pt.BmK = float(Dir->BeamNow(Pt.BmAt, Pt.BmDir, Pt.BmLen) * Dir->DisplayWhite() * Pt.BmGain);
		{
			const double El = Dir->GetSun().elevationDeg; Pt.W = CVarF14DayTone.GetValueOnGameThread() * float(1 - AzrToneNight(El)); Pt.Kp = PlaneContrast(El, Storm); Pt.Dusk = DuskReal(El);
			if (FAzrPrewarm::Get().Drawing() && CVarF14DayTone.GetValueOnGameThread() > 0) Pt.W = FMath::Max(Pt.W, 1e-4f);      // 夜裡起飛、飛到天亮才第一次用到，讀取時先畫
			if (Pt.W > 0) { const azrw::ToneTable D = azrw::MakeToneTable(El); Pt.I0 = FVector4f(D.i[0], D.i[1], D.i[2], D.i[3]); Pt.I1 = FVector4f(D.i[4], D.i[5], D.i[6], D.i[7]);
				const azrw::PlaneToneParams Q = azrw::MakePlaneTone(El, Storm, DuskReal(El)); const auto V4 = [](const double (&A)[4]) { return FVector4f(A[0], A[1], A[2], A[3]); }; Pt.S = V4(Q.s); Pt.H = V4(Q.h); for (int32 K = 0; K < 3; K++) Pt.Wb[K] = V4(Q.wb[K]); Pt.Cc = V4(Q.cc); Pt.F0 = V4(Q.f0); Pt.F1 = V4(Q.f1); }
			Pt.bLog = CVarF14EnvLog.GetValueOnGameThread() > 0;
		}
		if (bOn || bNightMoon)
		{
			if (bOn != bNightMoon) UE_LOG(LogAzrF14, Display, TEXT("只照飛機的夜間月光%s：太陽（北東上）%.3f %.3f %.3f、月亮 %.3f %.3f %.3f，光的方向 %.3f %.3f %.3f、強度 %.3f %.3f %.3f、四周 × %.3f、直射 × %.3f"), bOn ? TEXT("開") : TEXT("關"), Su.x, Su.y, Su.z, Mo.x, Mo.y, Mo.z, L.dir.x, L.dir.y, L.dir.z, L.col.x, L.col.y, L.col.z, L.amb, L.dirK);
			bNightMoon = bOn; const float EnvK = .78f + .22f * FMath::SmoothStep(-6.f, 8.f, static_cast<float>(Dir->GetSun().elevationDeg));      // 網頁 skyLight.ts envIntensity：夜裡四周實景的倒影 × .78
			// 入夜後網頁版照到飛機的只有場景月光、只照飛機的月光和補光，天空的反光幾乎是 0；所以月光出來幾成（L.moon），引擎的月亮和四周實景就讓出幾成，不會重複算
			const int32 Part = CVarF14NightPart.GetValueOnGameThread(); const float Tn = CVarF14NightTone.GetValueOnGameThread(), Tm = Part & 1 ? Tn : 0.f, Tf = Part & 2 ? Tn : 0.f; const FLinearColor D(L.dir.x, L.dir.y, L.dir.z, Part & 4 ? L.amb * EnvK * (1 - L.moon) * FMath::Lerp(1.f, CVarF14Sky.GetValueOnGameThread() / .95f, Dusk) : 0.f), C(L.col.x * Tm, L.col.y * Tm, L.col.z * Tm, L.dirK * (1 - L.moon)), Mn(Mo.x, Mo.y, Mo.z, .9047787f * L.dirK * L.moonK * Tm), Fi(L.fill.x * Tf + DayF.x, L.fill.y * Tf + DayF.y, L.fill.z * Tf + DayF.z, CVarF14NightCurve.GetValueOnGameThread() ? float(AzrToneNight(Dir->GetSun().elevationDeg)) : 0.f);
			const azrw::plane::V3 Hsv = Dl.hemiSky, Hgv = Dl.hemiGround; const float Hk = L.amb * CVarF14DayFill.GetValueOnGameThread(); const FLinearColor Hs(Hsv.x * Hk, Hsv.y * Hk, Hsv.z * Hk, 0.f), Hg(Hgv.x * Hk, Hgv.y * Hk, Hgv.z * Hk, 0.f);
			// 太陽照到機身：網頁 ÷ 引擎，每色各算；太陽 0 度以下引擎的太陽快沒了，漸漸不換
			const azrw::plane::V3 Sw = Dl.sun; const FVector3f Se = AzrPlaneSun(); const float Kd = Se.X > .01f ? CVarF14DaySun.GetValueOnGameThread() * FMath::SmoothStep(-1.f, 1.f, static_cast<float>(Dir->GetSun().elevationDeg)) : 0.f;
			const auto Kc = [Kd, Dir](double W, float E) { return FMath::Lerp(1.f, FMath::Clamp(float(W) / FMath::Max(E, 1e-3f), 0.f, 3.f), Kd) * Dir->PlaneSunUnderGreyLid() * FMath::Lerp(1.f, FMath::Clamp(CVarF14GreySun.GetValueOnGameThread(), 0.f, 1.f), Dir->BetweenGreyLid()); }; const FLinearColor SunK(Kc(Sw.x, Se.X), Kc(Sw.y, Se.Y), Kc(Sw.z, Se.Z), 1.f);
			const azrw::plane::V3 (&Sk)[4] = Dl.sky; const float Wk = (1 - Dusk) * CVarF14DayEnv.GetValueOnGameThread() * FMath::SmoothStep(-6.f, -1.f, static_cast<float>(Dir->GetSun().elevationDeg)); static const FName SkN[4] = {TEXT("SkyTop"), TEXT("SkyHor"), TEXT("SkyBot"), TEXT("SkySun")};
			const double Rs = L.amb;
			const FVector2f Kp = PlaneContrast(Dir->GetSun().elevationDeg, Storm); Pt.SunInv = FVector3f(1.f / FMath::Max(C.A * SunK.R, .02f), 1.f / FMath::Max(C.A * SunK.G, .02f), 1.f / FMath::Max(C.A * SunK.B, .02f)); Pt.bQuarter = CVarF14Rate.GetValueOnGameThread() > 0 && EnvRT && AzrPlaneQuarterReady(); const FLinearColor Look(Kp.X, Kp.Y, .95f, Pt.bQuarter ? 1.f : 0.f);
			if (Pt.bQuarter)      // 和下面給材質的同一組數字
			{
				for (int32 K = 0; K < 4; K++) Pt.V[K] = FVector4f(Sk[K].x * Rs, Sk[K].y * Rs, Sk[K].z * Rs, Wk);
				for (int32 K = 0; K < 2; K++) Pt.Noz[K] = Fx.NozzleAt(S, FMath::Min(K, Fx.NozAt.Num() - 1));
				Pt.NozAft = -FVector(S.fwd.x, S.fwd.y, S.fwd.z); { const float K = float(Fx.NozRad / .55); Pt.NozRad = K * (47.f - 7.f * float(azrw::plane::NozzleClose(S))); Pt.NozDeep = K * 256.f; }      // 模型量的：開口半徑 .47 m、收口時小 .07、內壁到渦輪 2.55 m
				Pt.V[4] = FVector4f(Su.x, Su.y, Su.z, Dusk); const FLinearColor Lc[] = {Hs, Hg, D, C, Fi, Mn}; for (int32 K = 0; K < 6; K++) Pt.V[5 + K] = FVector4f(Lc[K]); for (int32 K = 0; K < 2; K++) Pt.V[11 + K] = FVector4f(Tone.i[K * 4], Tone.i[K * 4 + 1], Tone.i[K * 4 + 2], Tone.i[K * 4 + 3]);
				Pt.V[13] = FVector4f(Look); Pt.V[14] = FVector4f(SunK); Pt.V[15] = FVector4f(Metal, .8075f, .07f, CVarF14CloudSun.GetValueOnGameThread() * (1 - FMath::SmoothStep(8.f, 15.f, float(ElS))) * FMath::SmoothStep(-6.f, -3.f, float(ElS))); Pt.Env = EnvRT; Pt.Show = CVarF14RateShow.GetValueOnGameThread();
				if (AAzrStage3Actor::TunnelAxis && AAzrStage3Actor::Find(GetWorld()) && AAzrStage3Actor::TunnelAxis(GetActorLocation(), Pt.TunO, Pt.TunA, Pt.TunB)) { Pt.TunB.Z = FMath::SmoothStep(-.02f, .08f, float(-Su.z)); Pt.TunEye = AAzrStage3Actor::EyeLit; }      // 夜裡隧道燈調暗偏暖，和牆面同一條
			}
			const auto Give = [&](UMaterialInstanceDynamic* I, const FLinearColor& Lk) { I->SetVectorParameterValue(TEXT("SunDir"), FLinearColor(Su.x, Su.y, Su.z, 0.f)); for (int32 K = 0; K < 4; K++) I->SetVectorParameterValue(SkN[K], FLinearColor(Sk[K].x * Rs, Sk[K].y * Rs, Sk[K].z * Rs, Wk)); I->SetVectorParameterValue(TEXT("Look"), Lk); I->SetVectorParameterValue(TEXT("MoonDir"), D); I->SetVectorParameterValue(TEXT("SunK"), SunK); I->SetVectorParameterValue(TEXT("HemiSky"), Hs); I->SetVectorParameterValue(TEXT("HemiGround"), Hg); I->SetVectorParameterValue(TEXT("MoonCol"), C); I->SetVectorParameterValue(TEXT("MoonFill"), Fi); I->SetVectorParameterValue(TEXT("MoonScene"), Mn); AzrSetTone(I, Tone); };
			for (UMaterialInstanceDynamic* I : Mids) Give(I, Look); for (UMaterialInstanceDynamic* I : Guests) Give(I, FLinearColor(Look.R, Look.G, Look.B, 0.f));      // 其他飛機在材質裡自己算光，不走隔點算
		}
	}
	if (CVarF14HideSweep.GetValueOnGameThread() > 0 && Parts.Num() > 0)
	{
		static int32 K = 0; const int32 Mode = CVarF14HideSweep.GetValueOnGameThread(), H = Mode >= 100 ? Mode - 100 : K++ % (Parts.Num() + 1); for (int32 I = 0; I < Parts.Num(); I++) if (Parts[I]) Parts[I]->SetVisibility(I != H && Mode != 200);
		if (Mode < 100) UE_LOG(LogAzrF14, Display, TEXT("藏起第 %d 個：%s"), H, H < Parts.Num() ? *Nodes[H].Name : TEXT("（全部顯示）"));
	}
	if (const FString Set = CVarF14Set.GetValueOnGameThread(); !Set.IsEmpty())
	{
		TArray<FString> L; Set.ParseIntoArray(L, TEXT(";")); FString K, V;
		for (const FString& E : L) if (E.Split(TEXT("="), &K, &V)) for (UMaterialInstanceDynamic* I : Mids) I->SetScalarParameterValue(FName(*K), FCString::Atof(*V));
	}
	const double Nz = azrw::plane::NozzleClose(S);
	if (FMath::Abs(Nz - NozzleSet) > .002) { NozzleSet = Nz; for (UMaterialInstanceDynamic* D : Mids) D->SetScalarParameterValue(TEXT("NozzleClose"), static_cast<float>(Nz)); }
}

void AAzrF14::SetNose(bool bOn) { if (bOn == Fx.bNose) return; Fx.bNose = bOn; for (UStaticMeshComponent* C : Parts) if (C) C->SetVisibility(!bOn); }

FString AAzrF14::SurfaceCsv(bool bHeader) const
{
	FString R; for (const FNode& N : Nodes) if (Turns(N)) R += bHeader ? TEXT(",") + N.Name : FString::Printf(TEXT(",%.2f"), N.Deg);
	return R + (bHeader ? FString(TEXT(",nozzle_close")) : FString::Printf(TEXT(",%.3f"), NozzleSet));
}
