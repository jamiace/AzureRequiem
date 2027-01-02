#include "AzrPlaneTone.h"

#include "Engine/TextureRenderTargetCube.h"
#include "EngineModule.h"
#include "ProfilingDebugging/CsvProfiler.h"
#include "GlobalShader.h"
#include "PixelShaderUtils.h"
#include "RendererInterface.h"
#include "RenderGraphUtils.h"
#include "SceneViewExtension.h"
#include "ScenePrivate.h"
#include "SceneTextureParameters.h"
#include "ShaderParameterStruct.h"
#include "SystemTextures.h"

#include <atomic>

DECLARE_GPU_STAT_NAMED(AzrPlaneTone, TEXT("AzrPlaneTone"));
CSV_DEFINE_CATEGORY(AzrPlaneTone, true);

namespace
{
class FAzrPlaneTonePS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrPlaneTonePS);
	SHADER_USE_PARAMETER_STRUCT(FAzrPlaneTonePS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER_RDG_UNIFORM_BUFFER(FSceneTextureUniformParameters, SceneTexturesStruct)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PtColor)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PtNg)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PtBase)
		SHADER_PARAMETER(float, PtNgOn)
		SHADER_PARAMETER(float, PtCloud)
		SHADER_PARAMETER(float, PtDusk)
		SHADER_PARAMETER(FIntPoint, PtMin)
		SHADER_PARAMETER(FIntPoint, PtSize)
		SHADER_PARAMETER(FVector4f, PtI0)
		SHADER_PARAMETER(FVector4f, PtI1)
		SHADER_PARAMETER(FVector4f, PtS)
		SHADER_PARAMETER(FVector4f, PtH)
		SHADER_PARAMETER(FVector4f, PtWb0)
		SHADER_PARAMETER(FVector4f, PtWb1)
		SHADER_PARAMETER(FVector4f, PtWb2)
		SHADER_PARAMETER(FVector4f, PtCc)
		SHADER_PARAMETER(FVector4f, PtF0)
		SHADER_PARAMETER(FVector4f, PtF1)
		SHADER_PARAMETER(float, PtW)
		SHADER_PARAMETER(FVector2f, PtKp)
		SHADER_PARAMETER(FVector3f, PtSunInv)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrPlaneTonePS, "/Project/AzrWeather/AzrPlaneTone.usf", "MainPS", SF_Pixel);

// 機身光影隔點算：三步共用一組參數（AzrPlaneLight.usf）
BEGIN_SHADER_PARAMETER_STRUCT(FAzrPlaneLightParams, )
	SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
	SHADER_PARAMETER_RDG_UNIFORM_BUFFER(FSceneTextureUniformParameters, SceneTexturesStruct)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PlColor)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PlBase)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PlB)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PlD)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PlSun)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PlTg)
	SHADER_PARAMETER(FVector2f, PlEase)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PlX)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, PlY)
	SHADER_PARAMETER_TEXTURE(TextureCube, PlEnv)
	SHADER_PARAMETER_SAMPLER(SamplerState, PlEnvSampler)
	SHADER_PARAMETER(FIntPoint, PlMin)
	SHADER_PARAMETER(FIntPoint, PlMax)
	SHADER_PARAMETER(int32, PlShow)
	SHADER_PARAMETER_ARRAY(FVector4f, PlV, [16])
	SHADER_PARAMETER_ARRAY(FVector4f, PlN, [3])
	SHADER_PARAMETER_ARRAY(FVector4f, PlT, [3])
	SHADER_PARAMETER_ARRAY(FVector4f, PlQ, [3])
	RENDER_TARGET_BINDING_SLOTS()
END_SHADER_PARAMETER_STRUCT()
#define AZR_PLANE_LIGHT(Name) class Name : public FGlobalShader { \
	DECLARE_GLOBAL_SHADER(Name); using FParameters = FAzrPlaneLightParams; SHADER_USE_PARAMETER_STRUCT(Name, FGlobalShader); \
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return FAzrPlaneTonePS::ShouldCompilePermutation(P); } };
AZR_PLANE_LIGHT(FAzrPlaneStashPS)
AZR_PLANE_LIGHT(FAzrPlaneLightPS)
AZR_PLANE_LIGHT(FAzrPlaneJoinPS)
AZR_PLANE_LIGHT(FAzrPlaneEasePS)
IMPLEMENT_GLOBAL_SHADER(FAzrPlaneStashPS, "/Project/AzrWeather/AzrPlaneLight.usf", "StashPS", SF_Pixel);
IMPLEMENT_GLOBAL_SHADER(FAzrPlaneLightPS, "/Project/AzrWeather/AzrPlaneLight.usf", "LightPS", SF_Pixel);
IMPLEMENT_GLOBAL_SHADER(FAzrPlaneJoinPS, "/Project/AzrWeather/AzrPlaneLight.usf", "JoinPS", SF_Pixel);
IMPLEMENT_GLOBAL_SHADER(FAzrPlaneEasePS, "/Project/AzrWeather/AzrPlaneLight.usf", "EasePS", SF_Pixel);

// 貼圖的引用自己放，不接在 FAzrPlaneToneInput 後面繼承：MSVC 會把它塞進那個結構尾端沒填的補位，抄結構時連補位一起抄，引用就變成堆疊裡的殘值，放掉時當機（0.61.2，導演的 Blade15，2027-01-02 01:05）
FAzrPlaneToneInput& In = *new FAzrPlaneToneInput; FTextureReferenceRHIRef& InEnv = *new FTextureReferenceRHIRef;      // 不解構：主函式跑完才輪到全域變數收尾，那時顯示卡那邊早就關了，去減引用計數會當掉（ROG 12-31，結束碼 777003）
uint32 Last = MAX_uint32;
std::atomic<float> Sun[3];

TAutoConsoleVariable<int32> CVarTight(TEXT("azr.F14Tight"), 1, TEXT("機身光影、調色只算畫面上的哪一塊：1＝貼著飛機的每個零件、0＝半徑 15 公尺的球（追尾鏡頭常常蓋到大半個畫面）。顏色一樣"), ECVF_RenderThreadSafe);

bool BoxRect(const FMatrix& ViewM, const FMatrix& Proj, const FIntRect& Full, FIntRect& R)
{
	// 每個零件的八個角投到畫面上；有一個角在鏡頭後面或貼著鏡頭，就不用（回去用球）。不用整架一個大盒子：機尾離鏡頭近、翼展又寬，投出來多一倍
	FVector2D Lo(1e9, 1e9), Hi(-1e9, -1e9); const FVector C0 = FVector(ViewM.TransformPosition(In.Center));
	for (const FVector3f& P : In.Pts)
	{
		const FVector V = C0 + FVector(ViewM.TransformVector(FVector(P))); if (V.Z < 50) return false;
		const FVector2D S((V.X * Proj.M[0][0] / V.Z + 1) * .5 * Full.Width(), (1 - V.Y * Proj.M[1][1] / V.Z) * .5 * Full.Height()); Lo = FVector2D::Min(Lo, S); Hi = FVector2D::Max(Hi, S);
	}
	const FVector2D Pad = (Hi - Lo) * .02 + FVector2D(4, 4); Lo -= Pad; Hi += Pad; const FVector2D Top(Full.Width(), Full.Height()); Lo = FVector2D::Max(Lo, FVector2D(-8, -8)); Hi = FVector2D::Min(Hi, Top + FVector2D(8, 8));      // 先夾住再轉整數，很近時數字會大到爆
	FIntRect B(FMath::FloorToInt(Lo.X), FMath::FloorToInt(Lo.Y), FMath::CeilToInt(Hi.X), FMath::CeilToInt(Hi.Y)); B += Full.Min; B.Clip(Full); R = B; return true;
}

// 抄本、小圖一律開整個畫面那麼大，只算飛機那一塊：照那一塊開的話大小每格都變，引擎每格重配 8 張貼圖，配不到現成的就停下來等（懷疑是 01-02 ROG 空戰單獨一格 20～38 毫秒的原因）。＋2：左上角往雙數靠時多出來的
FIntPoint TexSize(const FIntRect& Full) { return FIntPoint(Full.Width() + 2, Full.Height() + 2); }

bool PlaneRect(const FMatrix& ViewM, const FMatrix& Proj, const FIntRect& Full, FIntRect& R)
{
	// 飛機在畫面上的範圍；離鏡頭太近就整個畫面
	if (CVarTight.GetValueOnRenderThread() != 0 && In.Pts.Num() > 0 && BoxRect(ViewM, Proj, Full, R)) return R.Width() > 0 && R.Height() > 0;
	const FVector4 V = ViewM.TransformPosition(In.Center); R = Full; const FVector2D Half(R.Width() * .5, R.Height() * .5);
	if (V.Z < -In.Radius) return false;
	if (V.Z > In.Radius * 1.2)
	{
		const double Z = V.Z - In.Radius, X = V.X * Proj.M[0][0] / V.Z, Y = V.Y * Proj.M[1][1] / V.Z, Rx = In.Radius * Proj.M[0][0] / Z * 1.15, Ry = In.Radius * Proj.M[1][1] / Z * 1.15;
		FIntRect B(FMath::FloorToInt((X - Rx + 1) * Half.X), FMath::FloorToInt((1 - Y - Ry) * Half.Y), FMath::CeilToInt((X + Rx + 1) * Half.X), FMath::CeilToInt((1 - Y + Ry) * Half.Y)); B += R.Min; B.Clip(R); R = B;
	}
	return R.Width() > 0 && R.Height() > 0;
}

// 進出雲時機身映的天空漸漸換（AzrPlaneLight.usf 的 EasePS）：前一格的結果留著
TAutoConsoleVariable<float> CVarEase(TEXT("azr.F14CloudEase"), .5f, TEXT("進出雲時，機身映的天空（晴空／四周的雲）用幾秒漸漸換過去；0＝照舊，一碰到雲就整架換【秒數是提案】"), ECVF_RenderThreadSafe);
TRefCountPtr<IPooledRenderTarget>& EaseRT = *new TRefCountPtr<IPooledRenderTarget>;      // 不解構，原因同上面的 In（結束碼 777003）
double EaseTime = -1e9;
FVector EaseAt = FVector::ZeroVector;

// 收走的東西只在同一格用
struct FStash { FRDGTextureRef Color = nullptr, Base = nullptr, Ease = nullptr; FIntRect R; FIntPoint Size = FIntPoint::ZeroValue; const FSceneView* View = nullptr; uint32 Frame = MAX_uint32; } Stash;
FRHITexture* EnvTex() { FRHITexture* const T = InEnv.IsValid() ? InEnv->GetReferencedTexture() : nullptr; return T ? T : GBlackTextureCube->TextureRHI.GetReference(); }
void PlaneLightParams(FAzrPlaneLightParams* X, const FSceneView& V, TRDGUniformBufferRef<FSceneTextureUniformParameters> S)
{
	X->View = V.ViewUniformBuffer; X->SceneTexturesStruct = S; X->PlColor = Stash.Color; X->PlBase = Stash.Base; X->PlEnv = EnvTex(); X->PlEnvSampler = TStaticSamplerState<SF_Trilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI();
	X->PlMin = Stash.R.Min; X->PlMax = Stash.R.Max; X->PlShow = In.Show; for (int32 I = 0; I < 16; I++) X->PlV[I] = In.V[I];
	for (int32 I = 0; I < 2; I++) X->PlN[I] = FVector4f(FVector3f(In.Noz[I] + V.ViewMatrices.GetPreViewTranslation()), In.NozRad);
	X->PlN[2] = FVector4f(FVector3f(In.NozAft), In.NozDeep);
	X->PlQ[0] = FVector4f(FVector3f(In.BmAt + V.ViewMatrices.GetPreViewTranslation()), In.BmK); X->PlQ[1] = FVector4f(In.BmDir, In.BmLen); X->PlQ[2] = FVector4f(FVector3f(In.Center + V.ViewMatrices.GetPreViewTranslation()), 0.f);
	X->PlT[0] = FVector4f(FVector3f(In.TunO + V.ViewMatrices.GetPreViewTranslation()), In.TunEye); X->PlT[1] = In.TunA; X->PlT[2] = In.TunB;
}

// 整架的平均（1 個點）：只讀抄本，和 Stash 那一步同時做，後面打光直接拿
FRDGTextureRef CloudEase(FRDGBuilder& GB, const FSceneView& V, TRDGUniformBufferRef<FSceneTextureUniformParameters> S, FRDGTextureRef B)
{
	const float EaseSec = CVarEase.GetValueOnRenderThread(); if (EaseSec <= 0.f) return nullptr;
	// 剛開始、換位置（重飛、換關）、停很久：直接用現在的，不慢慢換
	const double Now = V.Family->Time.GetWorldTimeSeconds(), Dt = Now - EaseTime; const bool bNew = !EaseRT || Dt < 0 || Dt > 1 || FVector::Dist(EaseAt, In.Center) > 2e5; EaseTime = Now; EaseAt = In.Center;
	FRDGTextureRef const Old = EaseRT ? GB.RegisterExternalTexture(EaseRT) : GSystemTextures.GetWhiteDummy(GB), Tg = GB.CreateTexture(FRDGTextureDesc::Create2D(FIntPoint(1, 1), PF_G32R32F, FClearValueBinding::White, TexCreate_ShaderResource | TexCreate_RenderTargetable), TEXT("Azr.PlaneCloudEase"));
	FAzrPlaneLightParams* X = GB.AllocParameters<FAzrPlaneLightParams>(); PlaneLightParams(X, V, S); X->PlB = B; X->PlTg = Old; X->PlEase = FVector2f(1.f, bNew ? 1.f : float(1 - FMath::Exp(-Dt / EaseSec))); X->RenderTargets[0] = FRenderTargetBinding(Tg, ERenderTargetLoadAction::ENoAction);
	FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel); TShaderMapRef<FAzrPlaneEasePS> PS(Map); ClearUnusedGraphResources(PS, X); FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("PlaneCloudEase"), PS, X, FIntRect(0, 0, 1, 1)); GB.QueueTextureExtraction(Tg, &EaseRT); return Tg;
}

class FAzrPlaneLightExtension : public FSceneViewExtensionBase
{
public:
	FAzrPlaneLightExtension(const FAutoRegister& R) : FSceneViewExtensionBase(R) {}
	virtual void SetupViewFamily(FSceneViewFamily&) override {}
	virtual void SetupView(FSceneViewFamily&, FSceneView&) override {}
	virtual void BeginRenderViewFamily(FSceneViewFamily&) override {}
	virtual void PostRenderBasePassDeferred_RenderThread(FRDGBuilder& GB, FSceneView& V, const FRenderTargetBindingSlots&, TRDGUniformBufferRef<FSceneTextureUniformParameters> S) override
	{
		if (!In.bQuarter || V.bIsSceneCapture || V.bIsReflectionCapture || !V.bIsViewInfo || Stash.Frame == GFrameNumberRenderThread) return;
		const FViewInfo& VI = static_cast<const FViewInfo&>(V); const FSceneTextures* const T = VI.GetSceneTexturesChecked(); if (!T || !T->GBufferC || !T->GBufferB || !T->GBufferD) return;
		FIntRect R; if (!PlaneRect(V.ViewMatrices.GetViewMatrix(), V.ViewMatrices.GetProjectionMatrix(), VI.ViewRect, R)) return;
		R.Min.X &= ~1; R.Min.Y &= ~1; RDG_EVENT_SCOPE_STAT(GB, AzrPlaneTone, "AzrPlaneStash");
		Stash.Size = TexSize(VI.ViewRect);
		const auto Copy = [&](FRDGTextureRef From, const TCHAR* Name) { FRDGTextureRef To = GB.CreateTexture(FRDGTextureDesc::Create2D(Stash.Size, From->Desc.Format, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_RenderTargetable | (From->Desc.Flags & TexCreate_SRGB)), Name);      // 塗裝那張硬體會轉 sRGB，抄本也要標，不然讀到的塗裝太白
			FRHICopyTextureInfo C; C.SourcePosition = FIntVector(R.Min.X, R.Min.Y, 0); C.Size = FIntVector(R.Width(), R.Height(), 1); AddCopyTexturePass(GB, From, To, C); return To; };
		Stash.Color = Copy(T->Color.Target, TEXT("Azr.PlaneNg")); Stash.Base = Copy(T->GBufferC, TEXT("Azr.PlaneBase")); Stash.R = R; Stash.View = &V; Stash.Frame = GFrameNumberRenderThread;
		FAzrPlaneLightParams* X = GB.AllocParameters<FAzrPlaneLightParams>(); PlaneLightParams(X, V, S); X->PlB = Copy(T->GBufferB, TEXT("Azr.PlaneB")); FRDGTextureRef const Bc = X->PlB; X->PlD = Copy(T->GBufferD, TEXT("Azr.PlaneD")); Stash.Ease = CloudEase(GB, V, S, Bc);
		X->SceneTexturesStruct = CreateSceneTextureUniformBuffer(GB, T, VI.FeatureLevel, ESceneTextureSetupMode::None);
		X->RenderTargets[0] = FRenderTargetBinding(T->Color.Target, ERenderTargetLoadAction::ELoad); X->RenderTargets[1] = FRenderTargetBinding(T->GBufferC, ERenderTargetLoadAction::ELoad);
		X->RenderTargets[2] = FRenderTargetBinding(T->GBufferB, ERenderTargetLoadAction::ELoad); X->RenderTargets[3] = FRenderTargetBinding(T->GBufferD, ERenderTargetLoadAction::ELoad);
		FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel); TShaderMapRef<FAzrPlaneStashPS> PS(Map); ClearUnusedGraphResources(PS, X); FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("PlaneStash %dx%d", R.Width(), R.Height()), PS, X, R);
	}
};
TSharedPtr<FAzrPlaneLightExtension, ESPMode::ThreadSafe>& GPlaneLight = *new TSharedPtr<FAzrPlaneLightExtension, ESPMode::ThreadSafe>;

void PlaneLight(FPostOpaqueRenderParameters& P, const FSceneView& V)
{
	if (Stash.Frame != GFrameNumberRenderThread || Stash.View != &V) return;
	FRDGBuilder& GB = *P.GraphBuilder; RDG_EVENT_SCOPE_STAT(GB, AzrPlaneTone, "AzrPlaneLight"); FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel);
	const FIntPoint Q = FIntPoint::DivideAndRoundUp(Stash.R.Size(), 2); const FRDGTextureDesc D = FRDGTextureDesc::Create2D(FIntPoint::DivideAndRoundUp(Stash.Size, 2), PF_FloatRGBA, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_RenderTargetable);
	FRDGTextureRef const Tx = GB.CreateTexture(D, TEXT("Azr.PlaneLightX")), Ty = GB.CreateTexture(D, TEXT("Azr.PlaneLightY"));
	const float EaseSec = CVarEase.GetValueOnRenderThread(); FRDGTextureRef const Tg = Stash.Ease ? Stash.Ease : GSystemTextures.GetWhiteDummy(GB);
	const FVector2f Ease(EaseSec > 0.f && Stash.Ease ? 1.f : 0.f, 0.f);
	{
		FAzrPlaneLightParams* X = GB.AllocParameters<FAzrPlaneLightParams>(); PlaneLightParams(X, V, P.SceneTexturesUniformParams); X->PlTg = Tg; X->PlEase = Ease; X->RenderTargets[0] = FRenderTargetBinding(Tx, ERenderTargetLoadAction::EClear); X->RenderTargets[1] = FRenderTargetBinding(Ty, ERenderTargetLoadAction::EClear);
		TShaderMapRef<FAzrPlaneLightPS> PS(Map); ClearUnusedGraphResources(PS, X); FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("PlaneLight 1/4 %dx%d", Q.X, Q.Y), PS, X, FIntRect(FIntPoint::ZeroValue, Q));
	}
	FRDGTextureRef const Sc = GB.CreateTexture(FRDGTextureDesc::Create2D(Stash.Size, P.ColorTexture->Desc.Format, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_RenderTargetable), TEXT("Azr.PlaneSun"));
	FRHICopyTextureInfo C; C.SourcePosition = FIntVector(Stash.R.Min.X, Stash.R.Min.Y, 0); C.Size = FIntVector(Stash.R.Width(), Stash.R.Height(), 1); AddCopyTexturePass(GB, P.ColorTexture, Sc, C);
	FAzrPlaneLightParams* X = GB.AllocParameters<FAzrPlaneLightParams>(); PlaneLightParams(X, V, P.SceneTexturesUniformParams); X->PlX = Tx; X->PlY = Ty; X->PlSun = Sc; X->PlTg = Tg; X->PlEase = Ease; X->RenderTargets[0] = FRenderTargetBinding(P.ColorTexture, ERenderTargetLoadAction::ELoad);
	TShaderMapRef<FAzrPlaneJoinPS> PS(Map); ClearUnusedGraphResources(PS, X); FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("PlaneJoin"), PS, X, Stash.R, TStaticBlendState<CW_RGB>::GetRHI());
}
}  // namespace

bool AzrPlaneQuarterReady()
{
	if (GMaxRHIFeatureLevel < ERHIFeatureLevel::SM5 || IsMobilePlatform(GMaxRHIShaderPlatform) || !GEngine) return false;
	if (!GPlaneLight) GPlaneLight = FSceneViewExtensions::NewExtension<FAzrPlaneLightExtension>(); return true;
}

void AzrRenderPlaneTone(FPostOpaqueRenderParameters& P)
{
	if ((In.W <= 0.f && !In.bQuarter) || !P.View || !P.ColorTexture || !P.SceneTexturesUniformParams) return;
	const FSceneView& View = reinterpret_cast<const FSceneView&>(*P.View);
	if (View.bIsReflectionCapture || View.bIsSceneCapture || Last == GFrameNumberRenderThread) return;
	Last = GFrameNumberRenderThread;
	if (const FScene* Scene = View.Family->Scene ? View.Family->Scene->GetRenderScene() : nullptr; Scene && Scene->AtmosphereLights[0] && Scene->AtmosphereLights[0]->Proxy)
	{
		const FLinearColor E = Scene->AtmosphereLights[0]->Proxy->GetSunIlluminanceOnGroundPostTransmittance() * static_cast<const FViewInfo&>(View).PreExposure;
		Sun[0] = E.R; Sun[1] = E.G; Sun[2] = E.B; if (In.bLog && GFrameNumberRenderThread % 8 == 0) UE_LOG(LogTemp, Display, TEXT("[AzrPlaneTone] 照到機身的太陽（網頁單位）%.3f %.3f %.3f"), E.R, E.G, E.B);
	}
	PlaneLight(P, View); if (Stash.Frame == GFrameNumberRenderThread && Stash.View == &View) { CSV_CUSTOM_STAT(AzrPlaneTone, AreaPct, 100.f * float(Stash.R.Area()) / float(FMath::Max(1, P.ViewportRect.Area())), ECsvCustomStatOp::Set); }      // 這幾步算的那一塊佔畫面幾成
	if (In.W <= 0.f) return;
	FIntRect R; if (!PlaneRect(P.ViewMatrix, P.ProjMatrix, P.ViewportRect, R)) return; R.Min.X &= ~1; R.Min.Y &= ~1;      // 和 Stash 同一塊
	FRDGBuilder& GB = *P.GraphBuilder; RDG_EVENT_SCOPE_STAT(GB, AzrPlaneTone, "AzrPlaneTone");
	FRDGTextureRef Copy = GB.CreateTexture(FRDGTextureDesc::Create2D(TexSize(P.ViewportRect), P.ColorTexture->Desc.Format, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_RenderTargetable), TEXT("Azr.PlaneToneColor"));
	FRHICopyTextureInfo C; C.SourcePosition = FIntVector(R.Min.X, R.Min.Y, 0); C.Size = FIntVector(R.Width(), R.Height(), 1); AddCopyTexturePass(GB, P.ColorTexture, Copy, C);
	FAzrPlaneTonePS::FParameters* X = GB.AllocParameters<FAzrPlaneTonePS::FParameters>();
	X->View = TUniformBufferRef<FViewUniformShaderParameters>(P.ViewUniformBuffer); X->SceneTexturesStruct = P.SceneTexturesUniformParams; X->PtColor = Copy; const bool bNg = Stash.Frame == GFrameNumberRenderThread && Stash.View == &View && Stash.R.Min == R.Min; X->PtNg = bNg ? Stash.Color : Copy; X->PtBase = bNg ? Stash.Base : Copy; X->PtNgOn = bNg ? 1.f : 0.f; X->PtCloud = bNg ? In.V[15].W : 0.f; X->PtDusk = In.Dusk; X->PtMin = R.Min; X->PtSize = R.Size(); X->PtI0 = In.I0; X->PtI1 = In.I1; X->PtW = In.W; X->PtKp = In.Kp; X->PtSunInv = In.SunInv;
	X->PtS = In.S; X->PtH = In.H; X->PtWb0 = In.Wb[0]; X->PtWb1 = In.Wb[1]; X->PtWb2 = In.Wb[2]; X->PtCc = In.Cc; X->PtF0 = In.F0; X->PtF1 = In.F1;
	X->RenderTargets[0] = FRenderTargetBinding(P.ColorTexture, ERenderTargetLoadAction::ELoad);
	FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel);
	FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("PlaneTone %dx%d", R.Width(), R.Height()), TShaderMapRef<FAzrPlaneTonePS>(Map), X, R, TStaticBlendState<CW_RGB>::GetRHI());
}

FVector3f AzrPlaneSun() { return FVector3f(Sun[0].load(), Sun[1].load(), Sun[2].load()); }

void AzrSetPlaneTone(const FAzrPlaneToneInput& I)
{
	static bool bHooked = false;
	if (!bHooked && (I.W > 0.f || I.bQuarter)) { bHooked = true; GetRendererModule().RegisterPostOpaqueRenderDelegate(FPostOpaqueRenderDelegate::CreateStatic(&AzrRenderPlaneTone)); }
	if (bHooked) { FTextureReferenceRHIRef Ref(I.Env ? I.Env->TextureReference.TextureReferenceRHI.GetReference() : nullptr); ENQUEUE_RENDER_COMMAND(AzrPlaneToneIn)([I, Ref = MoveTemp(Ref)](FRHICommandListImmediate&) { In = I; InEnv = Ref; }); }
}

void AzrSetPlaneBeam(const FVector& AtCm, const FVector3f& Dir, float LenCm, float K)
{
	ENQUEUE_RENDER_COMMAND(AzrPlaneBeamIn)([=](FRHICommandListImmediate&) { In.BmAt = AtCm; In.BmDir = Dir; In.BmLen = LenCm; In.BmK = K * In.BmGain; });
}
