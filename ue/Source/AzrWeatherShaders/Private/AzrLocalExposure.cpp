// 局部曝光：亮的大區塊壓、暗的大區塊提，小地方的明暗另外放大（傍晚、核爆才開，數字在 AzrTrueSun.cpp 的 TrueSunCamera）
//   為什麼不用引擎內建的：它把畫面切成 128 像素一格各自算平均，格子跟著螢幕走，兩格之間直線接。飛機不動、只有鏡頭上下轉，同一朵遠雲的亮度就每 128 像素來回變一次
//   （導演 12-30：「這一大塊會隨著我鏡頭的視角，而有著色的微弱變化，看起來像bug」；雲端 10,532 ft、日落後量到 4～9 階，關掉剩 1 階以下）。
//   這份公式一樣，查平均時改用三次接法；格子縮成畫面高的 1/24、先和鄰格混一次，平均的範圍和引擎那份一樣大。引擎那份同時關掉（三個數字都給 1），不會做兩次
#include "AzrLocalExposure.h"

#include "GlobalShader.h"
#include "PixelShaderUtils.h"
#include "PostProcess/PostProcessMaterialInputs.h"
#include "RenderGraphUtils.h"
#include "RenderingThread.h"
#include "SceneRendering.h"
#include "SceneViewExtension.h"
#include "ScreenPass.h"

DECLARE_GPU_STAT_NAMED(AzrLocalExposure, TEXT("AzrLocalExposure"));

namespace
{
bool LeSupported(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform); }
FVector3f GLook(1.f, 1.f, 1.f);      // 只在繪圖執行緒讀寫
constexpr int32 kBins = 32;      // 同 AzrLocalExposure.usf 的 AZR_LE_BINS

BEGIN_SHADER_PARAMETER_STRUCT(FAzrLeIn, )
	SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, InTex)
	SHADER_PARAMETER_SAMPLER(SamplerState, InSmp)
	SHADER_PARAMETER(FVector4f, InRect)
	SHADER_PARAMETER(FVector2f, InInv)
	SHADER_PARAMETER(float, Cell)
	SHADER_PARAMETER_RDG_BUFFER_SRV(StructuredBuffer<float4>, ExpBuf)
END_SHADER_PARAMETER_STRUCT()

class FAzrLeGridCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrLeGridCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrLeGridCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrLeIn, In)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float2>, OutGrid)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float2>, OutSum)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return LeSupported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZR_LE_GRID"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrLeGridCS, "/Project/AzrWeather/AzrLocalExposure.usf", "GridCS", SF_Compute);

class FAzrLeWideCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrLeWideCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrLeWideCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float2>, SumTex)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float>, OutWide)
		SHADER_PARAMETER(FIntPoint, GridN)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return LeSupported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZR_LE_WIDE"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrLeWideCS, "/Project/AzrWeather/AzrLocalExposure.usf", "WideCS", SF_Compute);

class FAzrLeBlurCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrLeBlurCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrLeBlurCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float2>, GridTex)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float2>, OutBlur)
		SHADER_PARAMETER(FIntPoint, GridN)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return LeSupported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZR_LE_WIDE"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrLeBlurCS, "/Project/AzrWeather/AzrLocalExposure.usf", "BlurCS", SF_Compute);

class FAzrLeApplyPS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrLeApplyPS);
	SHADER_USE_PARAMETER_STRUCT(FAzrLeApplyPS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrLeIn, In)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float2>, Grid)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, Wide)
		SHADER_PARAMETER_SAMPLER(SamplerState, GridSmp)
		SHADER_PARAMETER(FVector2f, GridInv)
		SHADER_PARAMETER(FVector3f, Look)
		SHADER_PARAMETER(FIntPoint, OutMin)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return LeSupported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZR_LE_APPLY"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrLeApplyPS, "/Project/AzrWeather/AzrLocalExposure.usf", "ApplyPS", SF_Pixel);

FScreenPassTexture LocalExposurePass(FRDGBuilder& GB, const FSceneView& InV, const FPostProcessMaterialInputs& Inputs)
{
	const FViewInfo& V = static_cast<const FViewInfo&>(InV); FRDGPooledBuffer* Exp = V.GetEyeAdaptationBuffer();
	if (!Exp) return Inputs.ReturnUntouchedSceneColorForPostProcessing(GB);
	RDG_EVENT_SCOPE_STAT(GB, AzrLocalExposure, "AzrLocalExposure");
	const FScreenPassTexture In = FScreenPassTexture::CopyFromSlice(GB, Inputs.GetInput(EPostProcessMaterialInput::SceneColor)); FGlobalShaderMap* Map = GetGlobalShaderMap(V.GetFeatureLevel());
	const FIntPoint S = In.ViewRect.Size(), E = In.Texture->Desc.Extent; const float Cell = FMath::Max(S.Y / 24.f, 24.f); const FIntPoint N(FMath::CeilToInt(S.X / Cell), FMath::CeilToInt(S.Y / Cell));
	const auto Fill = [&](FAzrLeIn& X)
	{
		X.View = V.ViewUniformBuffer; X.InTex = In.Texture; X.InSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI();
		X.InRect = FVector4f(In.ViewRect.Min.X, In.ViewRect.Min.Y, S.X, S.Y); X.InInv = FVector2f(1.f / E.X, 1.f / E.Y); X.Cell = Cell; X.ExpBuf = GB.CreateSRV(GB.RegisterExternalBuffer(Exp));
	};
	const ETextureCreateFlags Rw = TexCreate_ShaderResource | TexCreate_UAV;
	const FRDGTextureDesc GridD = FRDGTextureDesc::Create3D(FIntVector(N.X, N.Y, kBins), PF_G32R32F, FClearValueBinding::None, Rw); FRDGTextureRef Raw = GB.CreateTexture(GridD, TEXT("Azr.LeGridRaw")), Grid = GB.CreateTexture(GridD, TEXT("Azr.LeGrid")), Sum = GB.CreateTexture(FRDGTextureDesc::Create2D(N, PF_G32R32F, FClearValueBinding::None, Rw), TEXT("Azr.LeSum")), Wide = GB.CreateTexture(FRDGTextureDesc::Create2D(N, PF_R32_FLOAT, FClearValueBinding::None, Rw), TEXT("Azr.LeWide"));
	{
		FAzrLeGridCS::FParameters* X = GB.AllocParameters<FAzrLeGridCS::FParameters>(); Fill(X->In); X->OutGrid = GB.CreateUAV(Raw); X->OutSum = GB.CreateUAV(Sum);
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("LeGrid %dx%d", N.X, N.Y), TShaderMapRef<FAzrLeGridCS>(Map), X, FIntVector(N.X, N.Y, 1));
	}
	{
		FAzrLeBlurCS::FParameters* X = GB.AllocParameters<FAzrLeBlurCS::FParameters>(); X->GridTex = Raw; X->OutBlur = GB.CreateUAV(Grid); X->GridN = N;
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("LeBlur"), TShaderMapRef<FAzrLeBlurCS>(Map), X, FComputeShaderUtils::GetGroupCount(FIntVector(N.X, N.Y, kBins), FIntVector(4)));
	}
	{
		FAzrLeWideCS::FParameters* X = GB.AllocParameters<FAzrLeWideCS::FParameters>(); X->SumTex = Sum; X->OutWide = GB.CreateUAV(Wide); X->GridN = N;
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("LeWide"), TShaderMapRef<FAzrLeWideCS>(Map), X, FComputeShaderUtils::GetGroupCount(N, 8));
	}
	FScreenPassRenderTarget Out = Inputs.OverrideOutput;
	if (!Out.IsValid())
	{
		FRDGTextureDesc D = In.Texture->Desc; D.Flags |= TexCreate_RenderTargetable | TexCreate_ShaderResource; D.NumMips = 1; D.ArraySize = 1; D.Dimension = ETextureDimension::Texture2D; D.Format = PF_FloatRGBA;
		Out = FScreenPassRenderTarget(GB.CreateTexture(D, TEXT("Azr.LocalExposure")), In.ViewRect, ERenderTargetLoadAction::ENoAction);
	}
	FAzrLeApplyPS::FParameters* X = GB.AllocParameters<FAzrLeApplyPS::FParameters>(); Fill(X->In); X->Grid = Grid; X->Wide = Wide; X->GridSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI();
	X->GridInv = FVector2f(1.f / N.X, 1.f / N.Y); X->Look = GLook; X->OutMin = Out.ViewRect.Min; X->RenderTargets[0] = Out.GetRenderTargetBinding();
	FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("LeApply"), TShaderMapRef<FAzrLeApplyPS>(Map), X, Out.ViewRect);
	return FScreenPassTexture(Out);
}

class FAzrLocalExposureExtension : public FSceneViewExtensionBase
{
public:
	FAzrLocalExposureExtension(const FAutoRegister& R) : FSceneViewExtensionBase(R) {}
	virtual int32 GetPriority() const override { return -20; }      // 排在 CloudNoAA（0）、核爆縮光圈（-10）後面：引擎那份也是最後才做
	virtual void SetupViewFamily(FSceneViewFamily&) override {}
	virtual void SetupView(FSceneViewFamily&, FSceneView&) override {}
	virtual void BeginRenderViewFamily(FSceneViewFamily&) override {}
	virtual void SubscribeToPostProcessingPass(EPostProcessingPass Pass, const FSceneView& V, FPostProcessingPassDelegateArray& Out, bool) override
	{
		if (Pass == EPostProcessingPass::MotionBlur && V.bIsViewInfo && !V.bIsSceneCapture && !V.bIsReflectionCapture && !GLook.Equals(FVector3f(1.f, 1.f, 1.f), 1.e-4f)) Out.Add(FPostProcessingPassDelegate::CreateStatic(&LocalExposurePass));
	}
};
TSharedPtr<FAzrLocalExposureExtension, ESPMode::ThreadSafe> GLe;
}  // namespace

void AzrSetLocalExposure(float Highlight, float Shadow, float Detail)
{
	const FVector3f L(Highlight, Shadow, Detail); if (!GLe) { if (L.Equals(FVector3f(1.f, 1.f, 1.f), 1.e-4f)) return; GLe = FSceneViewExtensions::NewExtension<FAzrLocalExposureExtension>(); }
	ENQUEUE_RENDER_COMMAND(AzrSetLocalExposure)([L](FRHICommandListImmediate&) { GLook = L; });
}
