#include "AzrEnvFace.h"

#include "GenerateMips.h"
#include "GlobalShader.h"
#include "RenderGraphUtils.h"
#include "RenderTargetPool.h"
#include "RHIGPUReadback.h"
#include "SceneViewExtension.h"
#include "ShaderParameterStruct.h"

DECLARE_GPU_STAT_NAMED(AzrEnvFace, TEXT("AzrEnvFace"));

namespace
{
class FAzrEnvMixCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrEnvMixCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrEnvMixCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, OldTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, NewTex)
		SHADER_PARAMETER(float, Mix)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutTex)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrEnvMixCS, "/Project/AzrWeather/AzrEnvFace.usf", "MixCS", SF_Compute);

// 新拍的一面和同一面上一次差幾成：分 4×4 塊各取平均再比，雲的顆粒雜訊不算
class FAzrEnvChangeCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrEnvChangeCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrEnvChangeCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, OldTex)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, NewTex)
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWStructuredBuffer<float>, OutChange)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrEnvChangeCS, "/Project/AzrWeather/AzrEnvFace.usf", "ChangeCS", SF_Compute);
}  // namespace

static TAutoConsoleVariable<int32> CVarEnvSky(TEXT("azr.F14EnvSky"), 0, TEXT("拍機身反光的小圖時，引擎會照主畫面的大小另外算一套天空表：1＝那一次用小張的（一面只有 64×64，讀的時候還會抹開），主畫面不變；0＝和主畫面一樣大【提案】"));
namespace
{
// 天空表多大由引擎的幾個開關決定，繪圖執行緒照收到的順序讀：輪到拍攝的畫面時換小的，輪到主畫面時換回來
class FAzrEnvSkyExtension : public FSceneViewExtensionBase
{
	struct FDial { const TCHAR* Name; float Small; IConsoleVariable* Var = nullptr; float Was = 0.f; };
	FDial Dials[4] = {{TEXT("r.SkyAtmosphere.FastSkyLUT.Width"), 96.f}, {TEXT("r.SkyAtmosphere.FastSkyLUT.Height"), 52.f}, {TEXT("r.SkyAtmosphere.AerialPerspectiveLUT.Width"), 16.f}, {TEXT("r.SkyAtmosphere.AerialPerspectiveLUT.DepthResolution"), 32.f}}; bool bSmall = false;
	void Turn(bool bTo)
	{
		if (bTo == bSmall) return; bSmall = bTo;
		for (FDial& D : Dials)
		{
			if (!D.Var) D.Var = IConsoleManager::Get().FindConsoleVariable(D.Name); if (!D.Var) continue;
			const EConsoleVariableFlags By = EConsoleVariableFlags(D.Var->GetFlags() & ECVF_SetByMask); if (bTo) D.Was = D.Var->GetFloat(); D.Var->Set(bTo ? FMath::Min(D.Was, D.Small) : D.Was, By);
		}
	}
public:
	FAzrEnvSkyExtension(const FAutoRegister& R) : FSceneViewExtensionBase(R) {}
	virtual ~FAzrEnvSkyExtension() { if (!IsEngineExitRequested()) Turn(false); }
	virtual void SetupViewFamily(FSceneViewFamily& F) override { Turn(CVarEnvSky.GetValueOnGameThread() > 0 && F.Views.Num() > 0 && F.Views[0] && F.Views[0]->bIsSceneCapture); }
	virtual void SetupView(FSceneViewFamily&, FSceneView&) override {}
	virtual void BeginRenderViewFamily(FSceneViewFamily&) override {}
};
TSharedPtr<FAzrEnvSkyExtension, ESPMode::ThreadSafe>& GEnvSky = *new TSharedPtr<FAzrEnvSkyExtension, ESPMode::ThreadSafe>;
}
void AzrEnvSkyReady() { if (!GEnvSky && CVarEnvSky.GetValueOnGameThread() > 0) GEnvSky = FSceneViewExtensions::NewExtension<FAzrEnvSkyExtension>(); }

FAzrEnvHistory::FAzrEnvHistory() = default;
FAzrEnvHistory::~FAzrEnvHistory() = default;

void AzrPutEnvFace(FRHICommandListImmediate& RHICmdList, FRHITexture* Src, FRHITexture* Dst, int32 Face, float Mix, bool bKeep, bool bBlur, bool bMeasure, FAzrEnvHistory& History)
{
	if (History.bReading && History.Read->IsReady())
	{
		if (const float* V = static_cast<const float*>(History.Read->Lock(sizeof(float)))) History.Change = FMath::Max(History.Change.load(), FMath::IsFinite(*V) ? *V : 1.f);
		History.Read->Unlock(); History.bReading = false;
	}
	FRDGBuilder GB(RHICmdList, RDG_EVENT_NAME("AzrEnvFace"));
	{
	RDG_EVENT_SCOPE_STAT(GB, AzrEnvFace, "AzrEnvFace");
	FRDGTextureRef From = GB.RegisterExternalTexture(CreateRenderTarget(Src, TEXT("AzrF14.EnvFace"))), To = GB.RegisterExternalTexture(CreateRenderTarget(Dst, TEXT("AzrF14.Env")));
	TRefCountPtr<IPooledRenderTarget>& Was = History.Face[Face]; const bool bMix = Mix < 1.f && Was && Was->GetDesc().Extent == From->Desc.Extent;
	if (bMeasure && !History.bReading && Was && Was->GetDesc().Extent == From->Desc.Extent)
	{
		FRDGBufferRef Out = GB.CreateBuffer(FRDGBufferDesc::CreateStructuredDesc(sizeof(float), 1), TEXT("AzrF14.EnvChange"));
		FAzrEnvChangeCS::FParameters* P = GB.AllocParameters<FAzrEnvChangeCS::FParameters>(); P->OldTex = GB.RegisterExternalTexture(Was); P->NewTex = From; P->OutChange = GB.CreateUAV(Out);
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("AzrEnvChange"), TShaderMapRef<FAzrEnvChangeCS>(GetGlobalShaderMap(GMaxRHIFeatureLevel)), P, FIntVector(1, 1, 1));
		if (!History.Read) History.Read = MakeUnique<FRHIGPUBufferReadback>(TEXT("AzrF14.EnvChange"));
		AddEnqueueCopyPass(GB, History.Read.Get(), Out, sizeof(float)); History.bReading = true;
	}
	const int32 Mips = bBlur ? To->Desc.NumMips : 1;
	const FIntPoint Size = From->Desc.Extent; const ETextureCreateFlags Flags = TexCreate_ShaderResource | TexCreate_RenderTargetable | TexCreate_UAV;
	FRDGTextureRef Mid = From;
	if (Mips > 1 || bMix)
	{
		Mid = GB.CreateTexture(FRDGTextureDesc::Create2D(Size, From->Desc.Format, FClearValueBinding::Black, Flags, Mips), TEXT("AzrF14.EnvMips"));
		if (bMix)
		{
			FAzrEnvMixCS::FParameters* P = GB.AllocParameters<FAzrEnvMixCS::FParameters>(); P->OldTex = GB.RegisterExternalTexture(Was); P->NewTex = From; P->Mix = Mix; P->OutTex = GB.CreateUAV(FRDGTextureUAVDesc(Mid, 0));
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("AzrEnvMix"), TShaderMapRef<FAzrEnvMixCS>(GetGlobalShaderMap(GMaxRHIFeatureLevel)), P, FComputeShaderUtils::GetGroupCount(Size, 8));
		}
		else AddCopyTexturePass(GB, From, Mid, FRHICopyTextureInfo());
		if (Mips > 1) FGenerateMips::Execute(GB, GMaxRHIFeatureLevel, Mid, FGenerateMipsParams{SF_Bilinear});
	}
	// 模糊層在平面圖上做好再整串抄進那一面，只動這一面
	FRHICopyTextureInfo Copy; Copy.DestSliceIndex = Face; Copy.NumSlices = 1; Copy.NumMips = Mips; AddCopyTexturePass(GB, Mid, To, Copy);
	if (bKeep)
	{
		FRDGTextureRef Keep = GB.CreateTexture(FRDGTextureDesc::Create2D(Size, From->Desc.Format, FClearValueBinding::Black, Flags), TEXT("AzrF14.EnvWas"));
		AddCopyTexturePass(GB, From, Keep, FRHICopyTextureInfo()); Was = GB.ConvertToExternalTexture(Keep);
	}
	}
	GB.Execute();
}
