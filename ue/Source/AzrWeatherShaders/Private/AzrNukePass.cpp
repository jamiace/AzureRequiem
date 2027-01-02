// 核爆畫面的繪製：每一樣東西一次繪製，先後照網頁版 NukeFX.ts 的 renderOrder；接在自己的雲合成之後，所以煙和雲可以照遠近互相遮
#include "AzrNukePass.h"

#include "Core/AzrNukeShow.h"      // AzrWeather 模組的純數學標頭，不會連到那個模組
#include "GlobalShader.h"
#include "HAL/IConsoleManager.h"
#include "PipelineStateCache.h"
#include "PixelShaderUtils.h"
#include "PostProcess/PostProcessMaterialInputs.h"
#include "RenderGraphBlackboard.h"
#include "RenderGraphUtils.h"
#include "RenderingThread.h"
#include "SceneTextures.h"
#include "SceneView.h"
#include "SceneViewExtension.h"
#include "ScreenPass.h"
#include "SystemTextures.h"
#include "ShaderParameterStruct.h"

DECLARE_GPU_STAT_NAMED(AzrNuke, TEXT("AzrNuke"));

static TAutoConsoleVariable<int32> CVarShow(TEXT("azr.Nuke.Show"), 1, TEXT("1＝畫火球、蕈狀雲、衝擊波；0＝只推開雲"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarFine(TEXT("azr.Nuke.FineStep"), 1, TEXT("1＝走進煙裡的步子短一點、往太陽的遮光隔一步算一次：近看煙柱沒有一撮撮黑點、橘點；0＝照舊。ROG 毫秒還沒量【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarAir(TEXT("azr.Nuke.Air"), 0.4f, TEXT("核爆外圍的空氣被煙照亮多少（畫面上的亮度，1＝第 9 版第一次試的，太白）；0＝關"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarGrade(TEXT("azr.Nuke.Grade"), 1, TEXT("1＝核爆閃光後鏡頭縮光圈、再慢慢張開；0＝關"), ECVF_RenderThreadSafe);

namespace
{
enum EKind { Sea, Shell, Flash, Wall, Ring, KindNum };      // 同 AzrNukePass.usf
constexpr int32 kTris[KindNum] = {48 * 48 * 2, 64 * 40 * 2, 2, 160 * 6 * 2, 160 * 12 * 2};

BEGIN_SHADER_PARAMETER_STRUCT(FAzrNukeParams, )
	SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
	SHADER_PARAMETER(FVector3f, Center)
	SHADER_PARAMETER(FVector3f, Scale)
	SHADER_PARAMETER(FVector4f, K0)
	SHADER_PARAMETER(FVector4f, Haze)
	SHADER_PARAMETER(float, HazeEnd)
	SHADER_PARAMETER(float, Side)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, CloudTex)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, DistTex)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float2>, SmokeFar)
	SHADER_PARAMETER(FIntPoint, ViewMin)
	SHADER_PARAMETER(FIntPoint, CloudSize)
	RENDER_TARGET_BINDING_SLOTS()
END_SHADER_PARAMETER_STRUCT()

class FAzrNukeKind : SHADER_PERMUTATION_INT("AZRN_KIND", KindNum);
bool Supported(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform); }

class FAzrNukeVS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrNukeVS);
	SHADER_USE_PARAMETER_STRUCT(FAzrNukeVS, FGlobalShader);
	using FParameters = FAzrNukeParams;
	using FPermutationDomain = TShaderPermutationDomain<FAzrNukeKind>;
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRN_DRAW"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrNukeVS, "/Project/AzrWeather/AzrNukePass.usf", "DrawVS", SF_Vertex);

class FAzrNukePS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrNukePS);
	SHADER_USE_PARAMETER_STRUCT(FAzrNukePS, FGlobalShader);
	using FParameters = FAzrNukeParams;
	using FPermutationDomain = TShaderPermutationDomain<FAzrNukeKind>;
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRN_DRAW"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrNukePS, "/Project/AzrWeather/AzrNukePass.usf", "DrawPS", SF_Pixel);

class FAzrNukeBakeCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrNukeBakeCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrNukeBakeCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float>, OutNoise)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRN_BAKE"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrNukeBakeCS, "/Project/AzrWeather/AzrNukePass.usf", "BakeCS", SF_Compute);

class FAzrNukeVolPS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrNukeVolPS);
	SHADER_USE_PARAMETER_STRUCT(FAzrNukeVolPS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE_SRV(Texture3D<float>, NoiseTex)
		SHADER_PARAMETER_SAMPLER(SamplerState, NoiseSmp)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER_ARRAY(FVector4f, V, [6])
		SHADER_PARAMETER(FVector3f, CenterM)
		SHADER_PARAMETER(FVector3f, SunDir)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRN_VOL"), 1); E.SetRenderTargetOutputFormat(1, PF_R32_FLOAT); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrNukeVolPS, "/Project/AzrWeather/AzrNukePass.usf", "VolPS", SF_Pixel);

class FAzrNukeCompPS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrNukeCompPS);
	SHADER_USE_PARAMETER_STRUCT(FAzrNukeCompPS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, CloudTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, DistTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, VolTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float2>, VolFar)
		SHADER_PARAMETER_SAMPLER(SamplerState, VolSmp)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER(FIntPoint, CloudSize)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, FrontTex)
		SHADER_PARAMETER(float, bFront)
		SHADER_PARAMETER(FIntPoint, VolSize)
		SHADER_PARAMETER(FVector2f, VolUv)
		SHADER_PARAMETER(float, VolStep)
		SHADER_PARAMETER(FVector4f, Haze)
		SHADER_PARAMETER(float, HazeEnd)
		SHADER_PARAMETER(float, Fade)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRN_COMP"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrNukeCompPS, "/Project/AzrWeather/AzrNukePass.usf", "CompPS", SF_Pixel);

class FAzrNukeGradePS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrNukeGradePS);
	SHADER_USE_PARAMETER_STRUCT(FAzrNukeGradePS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, InTex)
		SHADER_PARAMETER_SAMPLER(SamplerState, InSmp)
		SHADER_PARAMETER_STRUCT(FScreenPassTextureViewportParameters, In)
		SHADER_PARAMETER_STRUCT(FScreenPassTextureViewportParameters, Output)
		SHADER_PARAMETER(float, Grade)
		SHADER_PARAMETER(FVector4f, Veil)
		SHADER_PARAMETER(FVector3f, RayF)
		SHADER_PARAMETER(FVector3f, RayR)
		SHADER_PARAMETER(FVector3f, RayU)
		SHADER_PARAMETER(FVector4f, Burst)
		SHADER_PARAMETER(FVector2f, Shock)
		SHADER_PARAMETER(FIntVector4, DepthRect)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, CloudTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, DistTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRN_GRADE"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrNukeGradePS, "/Project/AzrWeather/AzrNukePass.usf", "GradePS", SF_Pixel);

FAzrNukeInput& G = *new FAzrNukeInput;      // 只在繪圖執行緒用
float GGrade = 1.f;      // 這一格光圈剩幾成
FVector4f GVeil(0, 0, 0, 0), GBurst(0, 0, 1, 0);      // 閃光後幾秒、多強、震波掃過鏡頭多白；爆心離鏡頭（m，引擎座標）、鏡頭多高
FVector2f GShock(0, 0);
TRefCountPtr<IPooledRenderTarget>& GNoise = *new TRefCountPtr<IPooledRenderTarget>;      // 疙瘩的雜訊，算一次一直留著

// 立體煙：畫在一半解析度的圖上。在雲走步之前畫一次（雲要知道煙有多遠），合成時沿用
constexpr int32 kVolStep = 2;
struct FNukeVol { FVector PosM; double Age = 0; FRDGTextureRef Col = nullptr, Far = nullptr; FIntPoint Size; };
// 同一格裡先做好、後面還要用的東西。放在這一格自己的黑板上，格子結束就跟著丟：以前記在全域、用 GB 的位址認是不是同一格，位址會重複，拿到上一格的圖就當掉（ROG 12-29）
struct FAzrNukeFrame { struct FOne { const FSceneView* View = nullptr; TArray<FNukeVol> Vol; FRDGTextureRef Depth = nullptr, Cloud = nullptr, Dist = nullptr; FIntRect Rect; TUniformBufferRef<FViewUniformShaderParameters> Ub; }; TArray<FOne> Views; };      // Depth、Cloud、Dist：震波扭曲不可以動到飛機和比震波近的雲
}  // namespace
RDG_REGISTER_BLACKBOARD_STRUCT(FAzrNukeFrame)
namespace
{
FAzrNukeFrame::FOne& Frame(FRDGBuilder& GB, const FSceneView& View)
{
	FAzrNukeFrame& F = GB.Blackboard.GetOrCreate<FAzrNukeFrame>(); for (FAzrNukeFrame::FOne& Q : F.Views) if (Q.View == &View) return Q;
	FAzrNukeFrame::FOne& Q = F.Views.AddDefaulted_GetRef(); Q.View = &View; return Q;
}

void BakeNoise(FRDGBuilder& GB, FGlobalShaderMap* Map)
{
	if (GNoise) return;
	FRDGTextureRef N = GB.CreateTexture(FRDGTextureDesc::Create3D(FIntVector(128), PF_R8, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.NukeNoise"));
	auto* B = GB.AllocParameters<FAzrNukeBakeCS::FParameters>(); B->OutNoise = GB.CreateUAV(N);
	FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("NukeNoise"), TShaderMapRef<FAzrNukeBakeCS>(Map), B, FIntVector(32)); GNoise = GB.ConvertToExternalTexture(N);
}

FNukeVol DrawVolume(FRDGBuilder& GB, const FSceneView& View, const TUniformBufferRef<FViewUniformShaderParameters>& ViewUB, FRDGTextureRef Depth, const FAzrNukeShot& S, const FIntRect& Vr, const FVector& Cam)
{
	FGlobalShaderMap* Map = GetGlobalShaderMap(View.GetFeatureLevel()); BakeNoise(GB, Map);
	FNukeVol O; O.PosM = S.PosM; O.Age = S.Age; const FIntPoint Vs = O.Size = FIntPoint(FMath::DivideAndRoundUp(Vr.Width(), kVolStep), FMath::DivideAndRoundUp(Vr.Height(), kVolStep));
	O.Col = GB.CreateTexture(FRDGTextureDesc::Create2D(Vs, PF_FloatRGBA, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_RenderTargetable), TEXT("Azr.NukeVol"));
	O.Far = GB.CreateTexture(FRDGTextureDesc::Create2D(Vs, PF_G32R32F, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_RenderTargetable), TEXT("Azr.NukeVolFar"));
	auto* X = GB.AllocParameters<FAzrNukeVolPS::FParameters>(); const azrw::NukeVol N = azrw::NukeVolume(S.Age, FMath::Max(S.PosM.Z - S.GroundM, 1.0));
	X->View = ViewUB; X->NoiseTex = GB.CreateSRV(GB.RegisterExternalTexture(GNoise)); X->NoiseSmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Wrap, AM_Wrap>::GetRHI(); X->SceneDepth = Depth;
	for (int32 I = 0; I < 4; I++) X->V[I] = FVector4f(N.v[I][0], N.v[I][1], N.v[I][2], N.v[I][3]); X->V[4] = FVector4f(1.25f / float(FMath::Clamp(azrw::NukeExposure(S.Age, FVector::Dist(S.PosM, Cam), azrw::NukeDayAt(G.SunDir.Z, S.Age)), .1, 1.0)), float(kVolStep), N.gone, 0); X->V[5] = FVector4f(N.wave, CVarFine.GetValueOnRenderThread() != 0 ? 1.f : 0.f, 0, 0);
	X->CenterM = FVector3f(float(S.PosM.X - Cam.X), float(S.PosM.Y - Cam.Y), float(S.GroundM - Cam.Z)); X->SunDir = FVector3f(G.SunDir);
	X->RenderTargets[0] = FRenderTargetBinding(O.Col, ERenderTargetLoadAction::ENoAction); X->RenderTargets[1] = FRenderTargetBinding(O.Far, ERenderTargetLoadAction::ENoAction);
	FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("NukeVol %dx%d", Vs.X, Vs.Y), TShaderMapRef<FAzrNukeVolPS>(Map), X, FIntRect(FIntPoint::ZeroValue, Vs));
	return O;
}

FScreenPassTexture GradePass(FRDGBuilder& GB, const FSceneView& View, const FPostProcessMaterialInputs& Inputs)
{
	const FScreenPassTexture In = FScreenPassTexture::CopyFromSlice(GB, Inputs.GetInput(EPostProcessMaterialInput::SceneColor));
	FScreenPassRenderTarget Out = Inputs.OverrideOutput;
	if (!Out.IsValid())
	{
		FRDGTextureDesc D = In.Texture->Desc; D.Flags |= TexCreate_RenderTargetable | TexCreate_ShaderResource; D.NumMips = 1; D.ArraySize = 1; D.Dimension = ETextureDimension::Texture2D; D.Format = PF_FloatRGBA;
		Out = FScreenPassRenderTarget(GB.CreateTexture(D, TEXT("Azr.NukeGrade")), In.ViewRect, ERenderTargetLoadAction::ENoAction);
	}
	FAzrNukeGradePS::FParameters* X = GB.AllocParameters<FAzrNukeGradePS::FParameters>();
	X->InTex = In.Texture; X->InSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI();
	X->In = GetScreenPassTextureViewportParameters(FScreenPassTextureViewport(In)); X->Output = GetScreenPassTextureViewportParameters(FScreenPassTextureViewport(Out));
	X->Grade = GGrade; X->Veil = GVeil; X->Burst = GBurst; X->Shock = GShock;
	const FAzrNukeFrame::FOne& Q = Frame(GB, View); X->View = Q.Depth ? Q.Ub : View.ViewUniformBuffer; if (!Q.Depth) X->Shock.Y = 0.f;
	X->SceneDepth = Q.Depth ? Q.Depth : GSystemTextures.GetBlackDummy(GB); X->DepthRect = FIntVector4(Q.Rect.Min.X, Q.Rect.Min.Y, Q.Rect.Width(), Q.Rect.Height()); const bool bCloud = Q.Cloud && Q.Dist; X->CloudTex = bCloud ? Q.Cloud : GSystemTextures.GetWhiteDummy(GB); X->DistTex = bCloud ? Q.Dist : GSystemTextures.GetWhiteDummy(GB);
	const FMatrix& Pj = View.ViewMatrices.GetProjectionMatrix(); X->RayF = FVector3f(View.GetViewDirection()); X->RayR = FVector3f(View.GetViewRight() / Pj.M[0][0]); X->RayU = FVector3f(View.GetViewUp() / Pj.M[1][1]); X->RenderTargets[0] = Out.GetRenderTargetBinding();
	FPixelShaderUtils::AddFullscreenPass(GB, GetGlobalShaderMap(View.GetFeatureLevel()), RDG_EVENT_NAME("AzrNukeGrade"), TShaderMapRef<FAzrNukeGradePS>(GetGlobalShaderMap(View.GetFeatureLevel())), X, Out.ViewRect);
	return FScreenPassTexture(Out);
}

// 光圈要在轉成螢幕顏色之前縮：之後才縮，火球早就變成全白，再壓暗只剩一片灰
class FAzrNukeGradeExtension : public FSceneViewExtensionBase
{
public:
	FAzrNukeGradeExtension(const FAutoRegister& R) : FSceneViewExtensionBase(R) {}
	virtual int32 GetPriority() const override { return -10; }      // 要排在 CloudNoAA 後面，不然雲會被換回沒縮光圈的
	virtual void SetupViewFamily(FSceneViewFamily&) override {}
	virtual void SetupView(FSceneViewFamily&, FSceneView&) override {}
	virtual void BeginRenderViewFamily(FSceneViewFamily&) override {}
	virtual void SubscribeToPostProcessingPass(EPostProcessingPass Pass, const FSceneView& View, FPostProcessingPassDelegateArray& Out, bool) override
	{
		if (Pass == EPostProcessingPass::MotionBlur && FMath::Abs(GGrade - 1.f) > .001f && !View.bIsSceneCapture) Out.Add(FPostProcessingPassDelegate::CreateStatic(&GradePass));
	}
};
TSharedPtr<FAzrNukeGradeExtension, ESPMode::ThreadSafe>& GExtension = *new TSharedPtr<FAzrNukeGradeExtension, ESPMode::ThreadSafe>;
}  // namespace

void AzrSetNukes(const FAzrNukeInput& In)
{
	if (In.Shots.Num() > 0 && !GExtension) GExtension = FSceneViewExtensions::NewExtension<FAzrNukeGradeExtension>();
	if (In.Shots.Num() == 0) GExtension.Reset();
	ENQUEUE_RENDER_COMMAND(AzrSetNukes)([In](FRHICommandListImmediate&) { G = In; GGrade = 1.f; GVeil = FVector4f(0, 0, 0, 0); GShock = FVector2f(0, 0); });
}

FRDGTextureRef AzrNukeFront(FRDGBuilder& GB, const FSceneView& View, const TUniformBufferRef<FViewUniformShaderParameters>& ViewUB, FRDGTextureRef Depth, const FIntRect& R, const FVector& CamCm)
{
	if (G.Shots.Num() == 0 || CVarShow.GetValueOnRenderThread() <= 0) return nullptr;
	const FVector Cam(CamCm.Y * .01, CamCm.X * .01, CamCm.Z * .01); FRDGTextureRef Best = nullptr; double Near = MAX_dbl;
	RDG_EVENT_SCOPE_STAT(GB, AzrNuke, "AzrNuke");
	TArray<FNukeVol>& Vol = Frame(GB, View).Vol; Vol.Reset();
	for (const FAzrNukeShot& S : G.Shots) { Vol.Add(DrawVolume(GB, View, ViewUB, Depth, S, R, Cam)); const double D = FVector::DistSquared(S.PosM, Cam); if (D < Near) { Near = D; Best = Vol.Last().Far; } }      // 好幾顆時照最近的那顆分前後
	return Best;
}

FRDGTextureRef AzrRenderNukes(FRDGBuilder& GB, const FSceneView& View, const TUniformBufferRef<FViewUniformShaderParameters>& ViewUB, FRDGTextureRef Color, FRDGTextureRef Depth, FRDGTextureRef Cloud, FRDGTextureRef Dist, const FIntRect& R, const FVector& CamCm, bool bCover, FRDGTextureRef CloudFront)
{
	if (G.Shots.Num() == 0) return nullptr;
	{ FAzrNukeFrame::FOne& Q = Frame(GB, View); Q.Depth = Depth; Q.Cloud = Cloud; Q.Dist = Dist; Q.Rect = R; Q.Ub = ViewUB; }
	// 煙透過去幾成：雲、煙不套抗鋸齒（azr.CloudPass.NoAA）時，最後要知道哪裡是煙
	FRDGTextureRef const Cover = bCover ? GB.CreateTexture(FRDGTextureDesc::Create2D(Color->Desc.Extent, PF_R8G8, FClearValueBinding(FLinearColor(1.f, 0.f, 0.f, 0.f)), TexCreate_ShaderResource | TexCreate_RenderTargetable), TEXT("Azr.NukeCover")) : nullptr; if (Cover) AddClearRenderTargetPass(GB, Cover, FLinearColor(1.f, 0.f, 0.f, 0.f));      // r＝背景透過去幾成、g＝幾成是火
	RDG_EVENT_SCOPE_STAT(GB, AzrNuke, "AzrNuke");
	const FVector Cam(CamCm.Y * .01, CamCm.X * .01, CamCm.Z * .01);
	FGlobalShaderMap* Map = GetGlobalShaderMap(View.GetFeatureLevel());

	FRDGTextureRef SmokeFar = GSystemTextures.GetBlackDummy(GB);      // 剛畫好的那朵煙：最前面多遠、透過幾成
	// 煙前面那份雲只照最近的那顆算（AzrNukeFront）：別顆拿去用，沒算到的地方是空的，煙柱一條條深色、雲變灰方塊（ROG 12-30 兩顆同框）。別顆照雲的距離分前後
	FVector NearAt = FVector::ZeroVector; double NearD = MAX_dbl; for (const FAzrNukeShot& S : G.Shots) if (const double D = FVector::DistSquared(S.PosM, Cam); D < NearD) { NearD = D; NearAt = S.PosM; }
	const auto Volume = [&](const FAzrNukeShot& S, const FIntRect& Vr, float Fade)
	{
		FNukeVol O; if (const FNukeVol* Had = !S.bWarm ? Frame(GB, View).Vol.FindByPredicate([&S](const FNukeVol& V) { return V.PosM == S.PosM && V.Age == S.Age; }) : nullptr) O = *Had; else O = DrawVolume(GB, View, ViewUB, Depth, S, Vr, Cam); SmokeFar = O.Far;
		auto* Y = GB.AllocParameters<FAzrNukeCompPS::FParameters>();
		Y->View = ViewUB; Y->CloudTex = Cloud; Y->DistTex = Dist; Y->VolTex = O.Col; Y->VolFar = O.Far; const bool bNear = CloudFront && (S.bWarm || S.PosM == NearAt); Y->FrontTex = bNear ? CloudFront : GSystemTextures.GetBlackDummy(GB); Y->bFront = bNear ? 1.f : 0.f; Y->VolSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI(); Y->SceneDepth = Depth;
		Y->ViewMin = Vr.Min; Y->CloudSize = R.Size(); Y->VolSize = O.Size; Y->VolUv = FVector2f(1.f / O.Size.X, 1.f / O.Size.Y); Y->VolStep = float(kVolStep); Y->Haze = FVector4f(G.HazeCol, G.HazeM.X); Y->HazeEnd = G.HazeM.Y; Y->Fade = Fade;
		Y->RenderTargets[0] = FRenderTargetBinding(Color, ERenderTargetLoadAction::ELoad); if (Cover) Y->RenderTargets[1] = FRenderTargetBinding(Cover, ERenderTargetLoadAction::ELoad);
		FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("NukeComp"), TShaderMapRef<FAzrNukeCompPS>(Map), Y, Vr, TStaticBlendState<CW_RGB, BO_Add, BF_One, BF_SourceAlpha, BO_Add, BF_One, BF_Zero, CW_RG, BO_Add, BF_One, BF_InverseSourceAlpha>::GetRHI());
	};

	for (const FAzrNukeShot& S : G.Shots)
	{
		const azrw::NukeShow O = azrw::NukeUpdate(S.Age, S.PosM.X - Cam.X, S.PosM.Y - Cam.Y, S.PosM.Z, Cam.Z, S.GroundM, G.Humidity);
		if (CVarGrade.GetValueOnRenderThread() > 0) { const float E = float(azrw::NukeExposure(S.Age, FVector::Dist(S.PosM, Cam), azrw::NukeDayAt(G.SunDir.Z, S.Age))); GGrade = E > 1.f || GGrade > 1.f ? FMath::Max(GGrade, E) : FMath::Min(GGrade, E); }
		if (!S.bWarm && CVarGrade.GetValueOnRenderThread() > 0)      // 最新的那顆排第一：閃光、扭曲都看它
		{
			const FVector To(S.PosM.Y - Cam.Y, S.PosM.X - Cam.X, S.PosM.Z - Cam.Z); const double Far = To.Size(); const float Vl = float(azrw::NukeVeil(S.Age, Far)), Ps = float(azrw::NukePass(S.Age, Far));
			if (Vl > GVeil.Y || Ps > GVeil.Z || GShock.Y <= 0.f)
			{
				GVeil = FVector4f(float(S.Age), Vl, FMath::Max(GVeil.Z, Ps), 0); GBurst = FVector4f(FVector3f(To), float(Cam.Z - S.GroundM)); const float Rs = float(azrw::NukeShockR(S.Age));
				GShock = FVector2f(Rs, Rs < Far * .985 && S.Age < 25 ? .050f * float(FMath::Min(1.0, S.Age / .4) * (1.0 - S.Age / 25)) : 0.f); if (GVeil.Y > 0 || GVeil.Z > 0 || GShock.Y > 0) GGrade = FMath::Min(GGrade, .998f);
			}
		}
		// 讀取時關掉 CloudNoAA 的那幾格，核爆調色也要關：兩步都會換掉場景圖，有一步在，引擎就不用 TSR 的半尺寸圖，格式 26 的 FBloomSetupPS 建不到
		static IConsoleVariable* const NoAa = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.CloudPass.NoAA"));
		if (S.bWarm && NoAa && NoAa->GetInt() <= 0) GGrade = 1.f;
		else if (S.bWarm) { GGrade = .998f; GVeil = FVector4f(9, 1e-6f, 0, 0); GShock = FVector2f(1, 1e-9f); }
		if (!S.bWarm && CVarShow.GetValueOnRenderThread() <= 0) continue;

		const float Lift = float(std::pow(1.0 / FMath::Clamp(azrw::NukeExposure(S.Age, FVector::Dist(S.PosM, Cam), azrw::NukeDayAt(G.SunDir.Z, S.Age)), .1, 1.0), 1.0 / 2.2)) * 1.12f;
		const auto Draw = [&](EKind Kind, const azrw::NukeShape& Q, float Side = 0.f)      // Side：1＝只畫朝鏡頭的那一半、-1＝只畫背面那一半、0＝全畫
		{
			FAzrNukeParams* X = GB.AllocParameters<FAzrNukeParams>();
			X->View = ViewUB; X->Center = FVector3f(Q.e, Q.n, Q.z); X->Scale = FVector3f(Q.sx, Q.sy, Q.sz); X->K0 = FVector4f(Q.k0[0], Q.k0[1], Q.k0[2], Lift);
			X->Haze = FVector4f(G.HazeCol, G.HazeM.X); X->HazeEnd = G.HazeM.Y; X->Side = Side; if (Side > 1.5f) X->K0.X *= CVarAir.GetValueOnRenderThread();
			X->CloudTex = Cloud; X->DistTex = Dist; X->SceneDepth = Depth; X->SmokeFar = SmokeFar; X->ViewMin = R.Min; X->CloudSize = R.Size();
			X->RenderTargets[0] = FRenderTargetBinding(Color, ERenderTargetLoadAction::ELoad);
			if (Cover) X->RenderTargets[1] = FRenderTargetBinding(Cover, ERenderTargetLoadAction::ELoad);
			X->RenderTargets.DepthStencil = FDepthStencilBinding(Depth, ERenderTargetLoadAction::ELoad, ERenderTargetLoadAction::ELoad, FExclusiveDepthStencil::DepthRead_StencilNop);
			FAzrNukeVS::FPermutationDomain Perm; Perm.Set<FAzrNukeKind>(Kind);
			const TShaderMapRef<FAzrNukeVS> VS(Map, Perm); const TShaderMapRef<FAzrNukePS> PS(Map, Perm);
			ClearUnusedGraphResources(VS, PS, X);
			GB.AddPass(RDG_EVENT_NAME("Nuke %d", int32(Kind)), X, ERDGPassFlags::Raster, [X, VS, PS, R, Kind, bAir = Side > 1.5f](FRDGAsyncTask, FRHICommandList& Cmd)
			{
				Cmd.SetViewport(R.Min.X, R.Min.Y, 0.f, R.Max.X, R.Max.Y, 1.f);
				FGraphicsPipelineStateInitializer Pso; Cmd.ApplyCachedRenderTargets(Pso);
				Pso.BlendState = Kind == Flash ? TStaticBlendState<CW_RGB, BO_Add, BF_One, BF_One, BO_Add, BF_Zero, BF_One, CW_NONE>::GetRHI() : TStaticBlendState<CW_RGB, BO_Add, BF_SourceAlpha, BF_InverseSourceAlpha, BO_Add, BF_One, BF_Zero, CW_RG, BO_Add, BF_One, BF_InverseSourceAlpha>::GetRHI();
				Pso.RasterizerState = TStaticRasterizerState<FM_Solid, CM_None>::GetRHI(); Pso.DepthStencilState = TStaticDepthStencilState<false, CF_DepthNearOrEqual>::GetRHI();
				Pso.BoundShaderState.VertexDeclarationRHI = GEmptyVertexDeclaration.VertexDeclarationRHI; Pso.BoundShaderState.VertexShaderRHI = VS.GetVertexShader(); Pso.BoundShaderState.PixelShaderRHI = PS.GetPixelShader(); Pso.PrimitiveType = PT_TriangleList;
				if (bAir) Pso.DepthStencilState = TStaticDepthStencilState<false, CF_Always>::GetRHI();      // 空氣的光自己讀深度，算到看得見的那一點為止
				SetGraphicsPipelineState(Cmd, Pso, 0);
				SetShaderParameters(Cmd, VS, VS.GetVertexShader(), *X); SetShaderParameters(Cmd, PS, PS.GetPixelShader(), *X);
				Cmd.DrawPrimitive(0, kTris[Kind], 1);
			});
		};
		if (S.bWarm) { azrw::NukeShape Q; Q.sx = Q.sy = Q.sz = 0; for (int32 K = 0; K < KindNum; K++) Draw(EKind(K), Q); Draw(Flash, Q, 2.f); Volume(S, FIntRect(R.Min, R.Min + FIntPoint(FMath::Min(16, R.Width()), FMath::Min(16, R.Height()))), 0.f); continue; }
		const auto One = [&](EKind Kind, const azrw::NukeShape& Q, float Side = 0.f) { if (Q.on) Draw(Kind, Q, Side); };
		// 半圓殼和水牆的背面那一半在煙的後面，先畫；朝鏡頭的那一半在煙的前面，後畫。以前殼整個最後畫，背面的白霧蓋在煙柱上，海平線的地方切出一條直線（12-29）
		One(Sea, O.sea); One(Shell, O.shell, -1.f); One(Wall, O.wall, -1.f); for (const azrw::NukeShape& Q : O.ring) One(Ring, Q, -1.f); Volume(S, R, 1.f); One(Flash, O.flash); One(Flash, O.air, 2.f);      /* 2＝空氣被煙照亮 */
		for (const azrw::NukeShape& Q : O.ring) One(Ring, Q, 1.f); One(Wall, O.wall, 1.f); One(Shell, O.shell, 1.f);
	}
	return Cover;
}
