#include "AzrPlaneTone.h"

#include "EngineModule.h"
#include "GlobalShader.h"
#include "PixelShaderUtils.h"
#include "RendererInterface.h"
#include "RenderGraphUtils.h"
#include "ScenePrivate.h"
#include "SceneTextureParameters.h"
#include "ShaderParameterStruct.h"

#include <atomic>

DECLARE_GPU_STAT_NAMED(AzrPlaneTone, TEXT("AzrPlaneTone"));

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
		SHADER_PARAMETER(FIntPoint, PtMin)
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
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrPlaneTonePS, "/Project/AzrWeather/AzrPlaneTone.usf", "MainPS", SF_Pixel);

FAzrPlaneToneInput In;
uint32 Last = MAX_uint32;
std::atomic<float> Sun[3];
}  // namespace

void AzrRenderPlaneTone(FPostOpaqueRenderParameters& P)
{
	if (In.W <= 0.f || !P.View || !P.ColorTexture || !P.SceneTexturesUniformParams) return;
	const FSceneView& View = reinterpret_cast<const FSceneView&>(*P.View);
	if (View.bIsReflectionCapture || View.bIsSceneCapture || Last == GFrameNumberRenderThread) return;
	Last = GFrameNumberRenderThread;
	if (const FScene* Scene = View.Family->Scene ? View.Family->Scene->GetRenderScene() : nullptr; Scene && Scene->AtmosphereLights[0] && Scene->AtmosphereLights[0]->Proxy)
	{
		const FLinearColor E = Scene->AtmosphereLights[0]->Proxy->GetSunIlluminanceOnGroundPostTransmittance() * static_cast<const FViewInfo&>(View).PreExposure;
		Sun[0] = E.R; Sun[1] = E.G; Sun[2] = E.B; if (In.bLog && GFrameNumberRenderThread % 8 == 0) UE_LOG(LogTemp, Display, TEXT("[AzrPlaneTone] 照到機身的太陽（網頁單位）%.3f %.3f %.3f"), E.R, E.G, E.B);
	}
	// 飛機在畫面上的範圍；離鏡頭太近就整個畫面
	const FVector4 V = P.ViewMatrix.TransformPosition(In.Center); FIntRect R = P.ViewportRect; const FVector2D Half(R.Width() * .5, R.Height() * .5);
	if (V.Z < -In.Radius) return;
	if (V.Z > In.Radius * 1.2)
	{
		const double Z = V.Z - In.Radius, X = V.X * P.ProjMatrix.M[0][0] / V.Z, Y = V.Y * P.ProjMatrix.M[1][1] / V.Z, Rx = In.Radius * P.ProjMatrix.M[0][0] / Z * 1.15, Ry = In.Radius * P.ProjMatrix.M[1][1] / Z * 1.15;
		FIntRect B(FMath::FloorToInt((X - Rx + 1) * Half.X), FMath::FloorToInt((1 - Y - Ry) * Half.Y), FMath::CeilToInt((X + Rx + 1) * Half.X), FMath::CeilToInt((1 - Y + Ry) * Half.Y)); B += R.Min; B.Clip(R); R = B;
	}
	if (R.Width() <= 0 || R.Height() <= 0) return;
	FRDGBuilder& GB = *P.GraphBuilder; RDG_EVENT_SCOPE_STAT(GB, AzrPlaneTone, "AzrPlaneTone");
	FRDGTextureRef Copy = GB.CreateTexture(FRDGTextureDesc::Create2D(R.Size(), P.ColorTexture->Desc.Format, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_RenderTargetable), TEXT("Azr.PlaneToneColor"));
	FRHICopyTextureInfo C; C.SourcePosition = FIntVector(R.Min.X, R.Min.Y, 0); C.Size = FIntVector(R.Width(), R.Height(), 1); AddCopyTexturePass(GB, P.ColorTexture, Copy, C);
	FAzrPlaneTonePS::FParameters* X = GB.AllocParameters<FAzrPlaneTonePS::FParameters>();
	X->View = TUniformBufferRef<FViewUniformShaderParameters>(P.ViewUniformBuffer); X->SceneTexturesStruct = P.SceneTexturesUniformParams; X->PtColor = Copy; X->PtMin = R.Min; X->PtI0 = In.I0; X->PtI1 = In.I1; X->PtW = In.W;
	X->PtS = In.S; X->PtH = In.H; X->PtWb0 = In.Wb[0]; X->PtWb1 = In.Wb[1]; X->PtWb2 = In.Wb[2]; X->PtCc = In.Cc; X->PtF0 = In.F0; X->PtF1 = In.F1;
	X->RenderTargets[0] = FRenderTargetBinding(P.ColorTexture, ERenderTargetLoadAction::ELoad);
	FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel);
	FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("PlaneTone %dx%d", R.Width(), R.Height()), TShaderMapRef<FAzrPlaneTonePS>(Map), X, R, TStaticBlendState<CW_RGB>::GetRHI());
}

FVector3f AzrPlaneSun() { return FVector3f(Sun[0].load(), Sun[1].load(), Sun[2].load()); }

void AzrSetPlaneTone(const FAzrPlaneToneInput& I)
{
	static bool bHooked = false;
	if (!bHooked && I.W > 0.f) { bHooked = true; GetRendererModule().RegisterPostOpaqueRenderDelegate(FPostOpaqueRenderDelegate::CreateStatic(&AzrRenderPlaneTone)); }
	if (bHooked) { ENQUEUE_RENDER_COMMAND(AzrPlaneToneIn)([I](FRHICommandListImmediate&) { In = I; }); }
}
