// 太陽、月亮的山影和雲影隔點算，中間補過渡（導演 2026-12-27：「所有的光線也是一樣」「隔著點算，中間用過渡」「第一排 010101　第二排要101010」）
//   山影圖、雲影圖早就先算好了，還每點都做的是「查圖」：掛在太陽、月亮上的材質整個畫面都跑。這裡在打光以前先跑同一個材質，只算棋盤上的一半，
//   存成半寬的圖；燈光材質再讀這張，空的一半照遠近從上下左右補（AzrShadowHalf.ush）。下一格算另一半。
//   引擎影子圖（飛機、還沒改查圖的島和樹）那一步不經過這裡：引擎內建的降解析（r.Shadow.Virtual.ProjectionResolutionScale）是整齊的格子，不是交錯的
#include "AzrShadowHalf.h"

#include "Engine/TextureRenderTarget2D.h"
#include "HAL/IConsoleManager.h"
#include "MaterialShader.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/MaterialRenderProxy.h"
#include "PixelShaderUtils.h"
#include "RenderGraphUtils.h"
#include "RenderingThread.h"
#include "ScenePrivate.h"
#include "SceneViewExtension.h"
#include "TextureResource.h"
#include "UObject/StrongObjectPtr.h"
#include <atomic>

DECLARE_GPU_STAT_NAMED(AzrShadowHalf, TEXT("AzrShadowHalf"));

namespace
{
TAutoConsoleVariable<int32> CVarHalf(TEXT("azr.ShadowHalf"), 1, TEXT("太陽、月亮的山影和雲影：0＝每點都算、1＝棋盤交錯只算一半（每格對調），空的從上下左右補、2＝查核用（空的塗黑，照到太陽的地方會暗一半）"), ECVF_RenderThreadSafe);

class FAzrShadowHalfPS : public FMaterialShader
{
	DECLARE_SHADER_TYPE(FAzrShadowHalfPS, Material);
public:
	FAzrShadowHalfPS() {}
	FAzrShadowHalfPS(const ShaderMetaType::CompiledShaderInitializerType& I) : FMaterialShader(I) {}
	static bool ShouldCompilePermutation(const FMaterialShaderPermutationParameters& P)
	{
		return P.MaterialParameters.MaterialDomain == MD_LightFunction && IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform);
	}
	static void ModifyCompilationEnvironment(const FMaterialShaderPermutationParameters& P, FShaderCompilerEnvironment& Env)
	{
		FMaterialShader::ModifyCompilationEnvironment(P, Env);
		Env.SetDefine(TEXT("SUBSTRATE_INLINE_SHADING"), 1);
		Env.SetDefine(TEXT("AZR_SHADOW_HALF_PASS"), 1);      // 材質裡看到這個就真的算，不讀半寬的圖
	}
	void Set(FRHIBatchedShaderParameters& B, const FViewInfo& V, const FMaterialRenderProxy* Proxy, const FMaterial& M)
	{
		SetViewParameters(B, V, V.ViewUniformBuffer);
		SetParameters(B, Proxy, M, V);
	}
};
IMPLEMENT_MATERIAL_SHADER_TYPE(, FAzrShadowHalfPS, TEXT("/Project/AzrWeather/AzrShadowHalf.usf"), TEXT("HalfPS"), SF_Pixel);

BEGIN_SHADER_PARAMETER_STRUCT(FAzrShadowHalfParameters, )
	SHADER_PARAMETER_RDG_UNIFORM_BUFFER(FSceneTextureUniformParameters, SceneTextures)
	RENDER_TARGET_BINDING_SLOTS()
END_SHADER_PARAMETER_STRUCT()

struct FSlot { const FMaterialRenderProxy* Proxy = nullptr; FTextureRenderTargetResource* Res = nullptr; } GSlots[2];      // 只在繪圖執行緒用；畫過就清掉，材質沒有再送來就不會用到舊的
std::atomic<uint64> GView{0};      // 主畫面多大（寬 << 32 | 高）
std::atomic<uint32> GDrawn[2];      // 上次畫好是第幾格

class FAzrShadowHalfExtension : public FSceneViewExtensionBase
{
public:
	FAzrShadowHalfExtension(const FAutoRegister& R) : FSceneViewExtensionBase(R) {}
	virtual void SetupViewFamily(FSceneViewFamily&) override {}
	virtual void SetupView(FSceneViewFamily&, FSceneView&) override {}
	virtual void BeginRenderViewFamily(FSceneViewFamily&) override {}
	virtual void PostRenderBasePassDeferred_RenderThread(FRDGBuilder& GB, FSceneView& InV, const FRenderTargetBindingSlots&, TRDGUniformBufferRef<FSceneTextureUniformParameters> Tex) override
	{
		if (InV.bIsSceneCapture || InV.bIsReflectionCapture || !InV.bIsViewInfo) return;
		const FViewInfo& V = static_cast<const FViewInfo&>(InV); const FIntPoint Size = V.ViewRect.Size();
		GView = uint64(Size.X) << 32 | uint64(Size.Y);
		for (int32 I = 0; I < 2; I++)
		{
			const FSlot S = GSlots[I]; GSlots[I] = FSlot();
			if (!S.Proxy || !S.Res || CVarHalf.GetValueOnRenderThread() <= 0) continue;
			const FMaterialRenderProxy* Proxy = S.Proxy; const FMaterial* M = Proxy->GetMaterialNoFallback(V.GetFeatureLevel());
			FMaterialShaderTypes Types; Types.AddShaderType<FAzrShadowHalfPS>(); FMaterialShaders Got;
			if (!M || !M->IsLightFunction() || !M->TryGetShaders(Types, nullptr, Got)) continue;      // 還沒編好：燈光材質照舊每點算
			FRDGTextureRef To = RegisterExternalTexture(GB, S.Res->GetRenderTargetTexture(), TEXT("AzrShadowHalf"));
			const FIntPoint Half((Size.X + 1) / 2, Size.Y); if (To->Desc.Extent.X < Half.X || To->Desc.Extent.Y < Half.Y) continue;
			TShaderRef<FAzrShadowHalfPS> PS; Got.TryGetPixelShader(PS);
			FAzrShadowHalfParameters* P = GB.AllocParameters<FAzrShadowHalfParameters>(); P->SceneTextures = Tex; P->RenderTargets[0] = FRenderTargetBinding(To, ERenderTargetLoadAction::ENoAction);
			RDG_EVENT_SCOPE_STAT(GB, AzrShadowHalf, "AzrShadowHalf"); RDG_GPU_STAT_SCOPE(GB, AzrShadowHalf);
			GB.AddPass(RDG_EVENT_NAME("AzrShadowHalf %d", I), P, ERDGPassFlags::Raster, [&V, PS, Proxy, M, Half](FRDGAsyncTask, FRHICommandList& Cmd)
			{
				Cmd.SetViewport(0.f, 0.f, 0.f, float(Half.X), float(Half.Y), 1.f);
				FGraphicsPipelineStateInitializer Pso; TShaderMapRef<FScreenVertexShaderVS> VS(V.ShaderMap);
				Cmd.ApplyCachedRenderTargets(Pso);
				Pso.BlendState = TStaticBlendState<>::GetRHI(); Pso.RasterizerState = TStaticRasterizerState<>::GetRHI(); Pso.DepthStencilState = TStaticDepthStencilState<false, CF_Always>::GetRHI();
				Pso.BoundShaderState.VertexDeclarationRHI = GFilterVertexDeclaration.VertexDeclarationRHI; Pso.BoundShaderState.VertexShaderRHI = VS.GetVertexShader(); Pso.BoundShaderState.PixelShaderRHI = PS.GetPixelShader(); Pso.PrimitiveType = PT_TriangleList;
				SetGraphicsPipelineState(Cmd, Pso, 0);
				FRHIBatchedShaderParameters& B = Cmd.GetScratchShaderParameters(); PS->Set(B, V, Proxy, *M); Cmd.SetBatchedShaderParameters(PS.GetPixelShader(), B);
				FPixelShaderUtils::DrawFullscreenTriangle(Cmd);
			});
			GB.SetTextureAccessFinal(To, ERHIAccess::SRVMask); GDrawn[I] = GFrameNumberRenderThread;
		}
	}
};
TSharedPtr<FAzrShadowHalfExtension, ESPMode::ThreadSafe>& GExt = *new TSharedPtr<FAzrShadowHalfExtension, ESPMode::ThreadSafe>;
TStrongObjectPtr<UTextureRenderTarget2D> (&GTarget)[2] = *reinterpret_cast<TStrongObjectPtr<UTextureRenderTarget2D>(*)[2]>(new TStrongObjectPtr<UTextureRenderTarget2D>[2]);
}  // namespace

void AzrSetShadowHalf(int32 Slot, UMaterialInstanceDynamic* Mid)
{
	const bool bOn = Mid && CVarHalf.GetValueOnGameThread() > 0;
	if (bOn && !GExt) GExt = FSceneViewExtensions::NewExtension<FAzrShadowHalfExtension>();
	const uint64 View = GView; const int32 W = int32(View >> 32), H = int32(View & 0xffffffffu);
	UTextureRenderTarget2D* T = GTarget[Slot].Get();
	if (bOn && W > 0 && (!T || T->SizeX < (W + 1) / 2 || T->SizeY < H))
	{
		T = NewObject<UTextureRenderTarget2D>(GetTransientPackage()); T->RenderTargetFormat = RTF_RG16f; T->ClearColor = FLinearColor::White; T->bAutoGenerateMips = false; T->Filter = TF_Nearest; T->AddressX = T->AddressY = TA_Clamp;
		T->InitAutoFormat((W + 1) / 2, H); T->UpdateResourceImmediate(true); GTarget[Slot].Reset(T); GDrawn[Slot] = 0;
		Mid->SetTextureParameterValue(TEXT("AzrHalfTex"), T);
	}
	if (Mid)
	{
		// 兩三格以內真的畫過才讀；換關、剛打開、著色器還沒編好時照舊每點算
		const bool bReady = bOn && T && GDrawn[Slot] > 0 && GFrameNumber - GDrawn[Slot] <= 3;
		if (bReady) Mid->SetTextureParameterValue(TEXT("AzrHalfTex"), T);
		Mid->SetVectorParameterValue(TEXT("AzrHalfV"), FLinearColor(0.f, 0.f, 0.f, bReady ? float(CVarHalf.GetValueOnGameThread()) : 0.f));
	}
	FTextureRenderTargetResource* const Res = bOn && T ? T->GameThread_GetRenderTargetResource() : nullptr;
	ENQUEUE_RENDER_COMMAND(AzrShadowHalfSet)([Slot, Res, Proxy = bOn ? Mid->GetRenderProxy() : nullptr](FRHICommandListImmediate&) { GSlots[Slot].Proxy = Proxy; GSlots[Slot].Res = Res; });
}
