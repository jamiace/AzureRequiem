#include "AzrCloudMotion.h"
#include "DataDrivenShaderPlatformInfo.h"
#include "Engine/Engine.h"
#include "Engine/Texture.h"
#include "Engine/World.h"
#include "FXRenderingUtils.h"
#include "GlobalShader.h"
#include "PostProcess/PostProcessInputs.h"
#include "RenderGraphUtils.h"
#include "SceneRenderTargetParameters.h"
#include "SceneView.h"
#include "SceneViewExtension.h"
#include "ScreenPass.h"
#include "TextureResource.h"

BEGIN_SHADER_PARAMETER_STRUCT(FAzrCloudMotionCommon, )
	SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
	SHADER_PARAMETER_TEXTURE(Texture3D, VolS)
	SHADER_PARAMETER_TEXTURE(Texture3D, VolV)
	SHADER_PARAMETER_TEXTURE(Texture3D, Shape)
	SHADER_PARAMETER_SAMPLER(SamplerState, VolSampler)
	SHADER_PARAMETER(FVector3f, CamCm)
	SHADER_PARAMETER(FVector4f, WindM)
	SHADER_PARAMETER(FVector4f, ViewRectMinSize)
END_SHADER_PARAMETER_STRUCT()

class FAzrCloudTraceCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudTraceCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudTraceCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudMotionCommon, Common)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float>, RWDist)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZR_TRACE"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudTraceCS, "/Project/AzrWeather/AzrCloudMotion.usf", "TraceCS", SF_Compute);

class FAzrCloudVelocityPS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudVelocityPS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudVelocityPS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudMotionCommon, Common)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, DistTexture)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepthTexture)
		SHADER_PARAMETER(FVector4f, DistSize)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E)
	{
		FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZR_TRACE"), 0); E.SetRenderTargetOutputFormat(0, PF_A16B16G16R16);
	}
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudVelocityPS, "/Project/AzrWeather/AzrCloudMotion.usf", "VelocityPS", SF_Pixel);

namespace
{
struct FAzrMotionData { FTextureResource* S = nullptr; FTextureResource* V = nullptr; FTextureResource* N = nullptr; FVector4f Wind = FVector4f(0, 0, 0, 0); };

class FAzrCloudMotionExtension : public FWorldSceneViewExtension
{
public:
	FAzrCloudMotionExtension(const FAutoRegister& R, UWorld* W) : FWorldSceneViewExtension(R, W) {}
	FAzrMotionData Game;      // Game 執行緒
	FVector2D LastWind = FVector2D::ZeroVector; bool bHaveWind = false;
	virtual void SetupViewFamily(FSceneViewFamily&) override {}
	virtual void SetupView(FSceneViewFamily&, FSceneView&) override {}
	virtual void BeginRenderViewFamily(FSceneViewFamily&) override
	{
		ENQUEUE_RENDER_COMMAND(AzrCloudMotion)([Self = StaticCastSharedRef<FAzrCloudMotionExtension>(AsShared()), D = Game](FRHICommandListImmediate&) { Self->Render = D; });
	}
	// 畫面上沒有會動的東西時，引擎整張移動量貼圖都不產生，後面就沒得寫：先清成「沒有」
	virtual void PostRenderBasePassDeferred_RenderThread(FRDGBuilder& G, FSceneView& View, const FRenderTargetBindingSlots&, TRDGUniformBufferRef<FSceneTextureUniformParameters>) override
	{
		if (!Active(View)) return;
		FRDGTextureRef T = UE::FXRenderingUtils::GetSceneVelocityTexture(View);
		if (T && !HasBeenProduced(T)) AddClearRenderTargetPass(G, T);
	}
	virtual void PrePostProcessPass_RenderThread(FRDGBuilder& G, const FSceneView& View, const FPostProcessingInputs& In) override
	{
		if (!Active(View)) return;
		FRDGTextureRef Velocity = (*In.SceneTextures)->GBufferVelocityTexture, Depth = (*In.SceneTextures)->SceneDepthTexture;
		if (!Velocity || !Depth || Velocity != UE::FXRenderingUtils::GetSceneVelocityTexture(View)) return;      // 不是真的移動量貼圖（引擎的黑色替身）就不寫
		RDG_EVENT_SCOPE(G, "AzrCloudMotion");
		const FIntRect Rect = UE::FXRenderingUtils::GetRawViewRectUnsafe(View);
		const FIntPoint Q = FIntPoint::DivideAndRoundUp(Rect.Size(), 4);
		FGlobalShaderMap* Map = GetGlobalShaderMap(View.GetFeatureLevel());
		FAzrCloudMotionCommon C;
		C.View = View.ViewUniformBuffer; C.VolS = Render.S->TextureRHI; C.VolV = Render.V->TextureRHI; C.Shape = Render.N->TextureRHI;
		C.VolSampler = TStaticSamplerState<SF_Trilinear, AM_Wrap, AM_Wrap, AM_Wrap>::GetRHI();
		C.CamCm = FVector3f(View.ViewLocation); C.WindM = Render.Wind; C.ViewRectMinSize = FVector4f(Rect.Min.X, Rect.Min.Y, Rect.Width(), Rect.Height());
		FRDGTextureRef Dist = G.CreateTexture(FRDGTextureDesc::Create2D(Q, PF_R32_FLOAT, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("AzrCloudDist"));
		{
			auto* P = G.AllocParameters<FAzrCloudTraceCS::FParameters>(); P->Common = C; P->RWDist = G.CreateUAV(Dist);
			FComputeShaderUtils::AddPass(G, RDG_EVENT_NAME("Trace %dx%d", Q.X, Q.Y), TShaderMapRef<FAzrCloudTraceCS>(Map), P, FComputeShaderUtils::GetGroupCount(Q, 8));
		}
		auto* P = G.AllocParameters<FAzrCloudVelocityPS::FParameters>(); P->Common = C; P->DistTexture = Dist; P->SceneDepthTexture = Depth; P->DistSize = FVector4f(Q.X, Q.Y, 0, 0);
		P->RenderTargets[0] = FRenderTargetBinding(Velocity, ERenderTargetLoadAction::ELoad);
		const FScreenPassTextureViewport VP(Velocity, Rect);
		AddDrawScreenPass(G, RDG_EVENT_NAME("Velocity"), FScreenPassViewInfo(View), VP, VP, TShaderMapRef<FAzrCloudVelocityPS>(Map), P);
	}

private:
	FAzrMotionData Render;      // Render 執行緒
	bool Active(const FSceneView& View) const { return View.bIsViewInfo && View.State && !View.bIsSceneCapture && !View.bIsReflectionCapture && Render.S && Render.V && Render.N && Render.S->TextureRHI && Render.V->TextureRHI && Render.N->TextureRHI; }
};
TSharedPtr<FAzrCloudMotionExtension, ESPMode::ThreadSafe> GMotion;
TWeakObjectPtr<UWorld> GMotionWorld;
}

void AzrSetCloudMotion(UWorld* World, UTexture* VolS, UTexture* VolV, UTexture* Shape, FVector2D Wind)
{
	check(IsInGameThread());
	const bool bOn = World && VolS && VolV && Shape;
	if (!bOn) { GMotion.Reset(); return; }
	if (!GMotion || GMotionWorld.Get() != World) { GMotion = FSceneViewExtensions::NewExtension<FAzrCloudMotionExtension>(World); GMotionWorld = World; }
	const FVector2D D = GMotion->bHaveWind ? Wind - GMotion->LastWind : FVector2D::ZeroVector;
	GMotion->LastWind = Wind; GMotion->bHaveWind = true;
	GMotion->Game = {VolS->GetResource(), VolV->GetResource(), Shape->GetResource(), FVector4f(Wind.X, Wind.Y, D.X, D.Y)};
}
