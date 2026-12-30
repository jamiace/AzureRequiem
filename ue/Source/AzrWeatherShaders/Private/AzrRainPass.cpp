#include "AzrRainPass.h"

#include "DataDrivenShaderPlatformInfo.h"
#include "GlobalShader.h"
#include "CommonRenderResources.h"
#include "PipelineStateCache.h"
#include "RenderGraphUtils.h"
#include "RenderingThread.h"
#include "SceneView.h"
#include "ShaderParameterStruct.h"

namespace
{
	constexpr int32 kLines = 1600;      // 同網頁版
	FAzrRain GRain;                     // 只給繪圖執行緒

	BEGIN_SHADER_PARAMETER_STRUCT(FAzrRainParams, )
		SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
		SHADER_PARAMETER(FVector3f, RainBox)
		SHADER_PARAMETER(FVector3f, RainDrift)
		SHADER_PARAMETER(FVector3f, RainCam)
		SHADER_PARAMETER(FVector3f, RainTail)
		SHADER_PARAMETER(FVector3f, RainLum)
		SHADER_PARAMETER(float, RainAlpha)
		SHADER_PARAMETER(FVector2f, RainPx)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, RainDepth)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()

	class FAzrRainVS : public FGlobalShader
	{
		DECLARE_GLOBAL_SHADER(FAzrRainVS); SHADER_USE_PARAMETER_STRUCT(FAzrRainVS, FGlobalShader); using FParameters = FAzrRainParams;
		static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5); }
	};
	class FAzrRainPS : public FGlobalShader
	{
		DECLARE_GLOBAL_SHADER(FAzrRainPS); SHADER_USE_PARAMETER_STRUCT(FAzrRainPS, FGlobalShader); using FParameters = FAzrRainParams;
		static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5); }
	};
	IMPLEMENT_GLOBAL_SHADER(FAzrRainVS, "/Project/AzrWeather/AzrRainPass.usf", "RainVS", SF_Vertex);
	IMPLEMENT_GLOBAL_SHADER(FAzrRainPS, "/Project/AzrWeather/AzrRainPass.usf", "RainPS", SF_Pixel);
}

void AzrSetRain(const FAzrRain& In) { ENQUEUE_RENDER_COMMAND(AzrSetRain)([In](FRHICommandListImmediate&) { GRain = In; }); }

void AzrRenderRain(FRDGBuilder& GB, const FSceneView& View, FRDGTextureRef Color, FRDGTextureRef Depth, const FIntRect& R)
{
	if (!GRain.bOn) return;
	FAzrRainParams* X = GB.AllocParameters<FAzrRainParams>(); X->View = View.ViewUniformBuffer;
	X->RainBox = GRain.BoxM; X->RainDrift = GRain.DriftM; X->RainCam = GRain.CamM; X->RainTail = GRain.TailM; X->RainLum = GRain.Lum; X->RainAlpha = GRain.Amount * .16f;      // 網頁版 .32 × .5
	X->RainPx = FVector2f(2.f / R.Width(), 2.f / R.Height()); X->RainDepth = Depth; X->RenderTargets[0] = FRenderTargetBinding(Color, ERenderTargetLoadAction::ELoad);
	const TShaderMapRef<FAzrRainVS> VS(GetGlobalShaderMap(GMaxRHIFeatureLevel)); const TShaderMapRef<FAzrRainPS> PS(GetGlobalShaderMap(GMaxRHIFeatureLevel));
	const int32 N = GRain.Amount > .01f ? kLines : 1;      // 高空沒有雨時也畫一條全透明的：讀取畫面就把這個著色器建好，下降進雨裡才不會卡
	GB.AddPass(RDG_EVENT_NAME("AzrRain"), X, ERDGPassFlags::Raster, [X, VS, PS, R, N](FRHICommandList& Cmd)
	{
		Cmd.SetViewport(float(R.Min.X), float(R.Min.Y), 0.f, float(R.Max.X), float(R.Max.Y), 1.f);
		FGraphicsPipelineStateInitializer S; Cmd.ApplyCachedRenderTargets(S);
		S.BlendState = TStaticBlendState<CW_RGB, BO_Add, BF_SourceAlpha, BF_InverseSourceAlpha>::GetRHI(); S.RasterizerState = TStaticRasterizerState<FM_Solid, CM_None>::GetRHI(); S.DepthStencilState = TStaticDepthStencilState<false, CF_Always>::GetRHI();
		S.BoundShaderState.VertexDeclarationRHI = GEmptyVertexDeclaration.VertexDeclarationRHI; S.BoundShaderState.VertexShaderRHI = VS.GetVertexShader(); S.BoundShaderState.PixelShaderRHI = PS.GetPixelShader(); S.PrimitiveType = PT_TriangleList;
		SetGraphicsPipelineState(Cmd, S, 0); SetShaderParameters(Cmd, VS, VS.GetVertexShader(), *X); SetShaderParameters(Cmd, PS, PS.GetPixelShader(), *X);
		Cmd.DrawPrimitive(0, 2, N);
	});
}
