// 自己寫的雲繪製步驟：接在引擎畫完天空、海、島之後，半透明之前。做法見 ue/Shaders/AzrCloudPass.usf 開頭
#include "AzrCloudPass.h"

#include "BlueNoise.h"
#include "Engine/Texture.h"
#include "EngineModule.h"
#include "GlobalShader.h"
#include "HAL/IConsoleManager.h"
#include "Misc/CoreDelegates.h"
#include "PixelShaderUtils.h"
#include "RenderGraphUtils.h"
#include "RendererInterface.h"
#include "RenderingThread.h"
#include "SceneView.h"
#include "ShaderParameterStruct.h"
#include "TextureResource.h"

DECLARE_GPU_STAT_NAMED(AzrCloud, TEXT("AzrCloud"));
DECLARE_GPU_STAT_NAMED(AzrCloudLight, TEXT("AzrCloudLight"));

static TAutoConsoleVariable<int32> CVarPass(TEXT("azr.CloudPass"), 0, TEXT("（真的太陽光才生效）1＝固定立體雲用自己寫的繪製步驟；0＝引擎內建的體積雲。海面倒影和雲影圖一律還是引擎算【提案】"));
static TAutoConsoleVariable<int32> CVarLightXY(TEXT("azr.CloudPass.LightXY"), 512, TEXT("立體陽光資料水平幾格（一圈 87.1 km）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarLightZ(TEXT("azr.CloudPass.LightZ"), 32, TEXT("立體陽光資料高度幾格（2,048 m）【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarLightFrames(TEXT("azr.CloudPass.LightFrames"), 32, TEXT("立體陽光資料分幾格更新完一輪【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<float> CVarLightTau(TEXT("azr.CloudPass.LightTau"), .4f, TEXT("視線累積多濃（光學厚度）打一次光【提案】"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarExact(TEXT("azr.CloudPass.ExactLight"), 0, TEXT("核對用：1＝不用立體陽光資料，每次打光照原本往太陽取 48 點"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarTiles(TEXT("azr.CloudPass.Tiles"), 4, TEXT("畫雲分幾條橫帶送出：一次送太長，顯示卡會逾時重置"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarDebug(TEXT("azr.CloudPass.Debug"), 0, TEXT("核對用：1＝畫面改成取樣次數（紅＝雲形取樣、綠＝打光次數、藍＝離雲多少 km）"), ECVF_RenderThreadSafe);

bool AzrCloudPassWanted() { return CVarPass.GetValueOnGameThread() > 0; }

namespace
{
BEGIN_SHADER_PARAMETER_STRUCT(FAzrCloudCommon, )
	SHADER_PARAMETER_TEXTURE(Texture3D, VolS)
	SHADER_PARAMETER_TEXTURE(Texture3D, VolV)
	SHADER_PARAMETER_TEXTURE(Texture3D, VolG0)
	SHADER_PARAMETER_TEXTURE(Texture3D, VolG1)
	SHADER_PARAMETER_TEXTURE(Texture3D, Shape)
	SHADER_PARAMETER_TEXTURE(Texture2D, VolHi)
	SHADER_PARAMETER_SAMPLER(SamplerState, Smp)
	SHADER_PARAMETER_SAMPLER(SamplerState, HiSmp)
	SHADER_PARAMETER(FVector3f, CamM)
	SHADER_PARAMETER(FVector3f, SunDir)
	SHADER_PARAMETER(float, HighOn)
	SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
	SHADER_PARAMETER_STRUCT_REF(FBlueNoise, BlueNoise)
END_SHADER_PARAMETER_STRUCT()

bool Supported(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform); }

class FAzrCloudLightCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudLightCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudLightCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture3D<float>, OutTau)
		SHADER_PARAMETER(FUintVector3, LightDim)
		SHADER_PARAMETER(FUintVector2, RowRange)
		SHADER_PARAMETER(uint32, Cascade)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_LIGHT"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudLightCS, "/Project/AzrWeather/AzrCloudPass.usf", "LightCS", SF_Compute);

class FAzrCloudCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_STRUCT_INCLUDE(FAzrCloudCommon, C)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, Tau0)
		SHADER_PARAMETER_RDG_TEXTURE(Texture3D<float>, Tau1)
		SHADER_PARAMETER_SAMPLER(SamplerState, TauSmp)
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, SceneDepth)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutCloud)
		SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float>, OutDist)
		SHADER_PARAMETER(FUintVector2, TileMin)
		SHADER_PARAMETER(FUintVector2, TileMax)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		SHADER_PARAMETER_ARRAY(FVector4f, SkySix, [6])
		SHADER_PARAMETER(FVector4f, AwayA)
		SHADER_PARAMETER(FVector4f, AwayB)
		SHADER_PARAMETER(FVector4f, CloudK0)
		SHADER_PARAMETER(FVector4f, CloudK1)
		SHADER_PARAMETER(float, CloudStepM)
		SHADER_PARAMETER(float, MaxKm)
		SHADER_PARAMETER(float, StopT)
		SHADER_PARAMETER(float, MsOcc)
		SHADER_PARAMETER(FVector4f, PhaseG)
		SHADER_PARAMETER(float, LightTau)
		SHADER_PARAMETER(float, ExactLight)
		SHADER_PARAMETER(float, DebugMode)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_CLOUD"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudCS, "/Project/AzrWeather/AzrCloudPass.usf", "CloudCS", SF_Compute);

class FAzrCloudComposePS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrCloudComposePS);
	SHADER_USE_PARAMETER_STRUCT(FAzrCloudComposePS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_RDG_TEXTURE(Texture2D, CloudTex)
		SHADER_PARAMETER(FIntPoint, ViewMin)
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRP_COMPOSE"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrCloudComposePS, "/Project/AzrWeather/AzrCloudPass.usf", "ComposePS", SF_Pixel);

// ---- 以下只在繪圖執行緒用
struct FState
{
	FAzrCloudPassInput In;
	FTextureReferenceRHIRef Tex[6];
	TRefCountPtr<IPooledRenderTarget> Tau[2];
	FIntVector Dim = FIntVector::ZeroValue;
	int32 Row = 0;      // 下一格從第幾排更新
	FVector3f BakedSun = FVector3f::ZeroVector;      // 上一格的光源方向
	FVector2D BakedAt = FVector2D::ZeroVector;      // 上一格鏡頭在雲座標的哪裡（m）
};
FState G;

constexpr int32 kFullSplit = 16;      // 整份重算時分幾次送出

void Render(FPostOpaqueRenderParameters& P)
{
	if (!G.In.bOn || !P.View || !P.ColorTexture || !P.DepthTexture) return;
	const FSceneView& View = reinterpret_cast<const FSceneView&>(*P.View);
	if (View.bIsReflectionCapture || View.bIsSceneCapture || !View.Family || !View.Family->EngineShowFlags.Cloud) return;
	for (const FTextureReferenceRHIRef& T : G.Tex) if (!T || !T->GetReferencedTexture()) return;
	FRDGBuilder& GB = *P.GraphBuilder;
	FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel);

	const FVector Cam = P.ViewMatrix.Inverse().GetOrigin() * 0.01;      // m
	FAzrCloudCommon C;
	C.VolS = G.Tex[0]; C.VolV = G.Tex[1]; C.VolG0 = G.Tex[2]; C.VolG1 = G.Tex[3]; C.Shape = G.Tex[4]; C.VolHi = G.Tex[5];
	C.Smp = C.HiSmp = TStaticSamplerState<SF_Trilinear, AM_Wrap, AM_Wrap, AM_Wrap>::GetRHI();
	const FVector2D At(Cam.Y - G.In.WindM.Y, Cam.X - G.In.WindM.X);      // 東、北
	C.CamM = FVector3f(FVector(At.X, At.Y, Cam.Z));
	C.SunDir = G.In.SunDir;
	C.HighOn = G.In.bHigh ? 1.f : 0.f;
	C.View = TUniformBufferRef<FViewUniformShaderParameters>(P.ViewUniformBuffer);
	C.BlueNoise = CreateUniformBufferImmediate(GetBlueNoiseGlobalParameters(), EUniformBufferUsage::UniformBuffer_SingleDraw);

	// ---- 立體陽光資料：平常每格更新幾排；第一次、光源或鏡頭突然跳很遠時整份重算
	const FIntVector Dim(FMath::Clamp(CVarLightXY.GetValueOnRenderThread(), 64, 2048), FMath::Clamp(CVarLightXY.GetValueOnRenderThread(), 64, 2048), FMath::Clamp(CVarLightZ.GetValueOnRenderThread(), 8, 128));
	bool bFull = !G.Tau[0] || G.Dim != Dim || (G.BakedAt - At).Size() > 5000.0 || FVector3f::DotProduct(G.BakedSun, G.In.SunDir) < FMath::Cos(FMath::DegreesToRadians(0.5f));
	FRDGTextureRef Tau[2];
	for (int32 I = 0; I < 2; I++)
	{
		if (G.Tau[I] && G.Dim == Dim) Tau[I] = GB.RegisterExternalTexture(G.Tau[I]);
		else { Tau[I] = GB.CreateTexture(FRDGTextureDesc::Create3D(Dim, PF_R16F, FClearValueBinding::Black, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudTau")); G.Tau[I] = GB.ConvertToExternalTexture(Tau[I]); }
	}
	G.Dim = Dim; G.BakedSun = G.In.SunDir; G.BakedAt = At;
	if (CVarExact.GetValueOnRenderThread() == 0)
	{
		RDG_EVENT_SCOPE_STAT(GB, AzrCloudLight, "AzrCloudLight");
		const int32 N = FMath::Clamp(CVarLightFrames.GetValueOnRenderThread(), 1, 256), Rows = FMath::DivideAndRoundUp(Dim.Y, bFull ? kFullSplit : N);
		const TShaderMapRef<FAzrCloudLightCS> CS(Map);
		for (int32 I = 0; I < 2; I++)
		{
			FRDGTextureUAVRef Uav = GB.CreateUAV(Tau[I], ERDGUnorderedAccessViewFlags::SkipBarrier);
			for (int32 S = 0; S < (bFull ? kFullSplit : 1); S++)
			{
				const int32 A = bFull ? S * Rows : G.Row, B = FMath::Min(A + Rows, Dim.Y); if (A >= B) continue;
				FAzrCloudLightCS::FParameters* X = GB.AllocParameters<FAzrCloudLightCS::FParameters>();
				X->C = C; X->OutTau = Uav; X->LightDim = FUintVector3(Dim.X, Dim.Y, Dim.Z); X->RowRange = FUintVector2(A, B); X->Cascade = I;
				FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("LightCS %d rows %d-%d", I, A, B), CS, X, FIntVector(FMath::DivideAndRoundUp(Dim.X, 8), FMath::DivideAndRoundUp(B - A, 8), FMath::DivideAndRoundUp(Dim.Z, 4)));
			}
		}
		if (!bFull) G.Row = G.Row + Rows >= Dim.Y ? 0 : G.Row + Rows;
	}

	// ---- 畫雲
	RDG_EVENT_SCOPE_STAT(GB, AzrCloud, "AzrCloud");
	const FIntRect R = P.ViewportRect; const FIntPoint Size = R.Size();
	FRDGTextureRef Cloud = GB.CreateTexture(FRDGTextureDesc::Create2D(Size, PF_FloatRGBA, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.Cloud"));
	FRDGTextureRef Dist = GB.CreateTexture(FRDGTextureDesc::Create2D(Size, PF_R32_FLOAT, FClearValueBinding::None, TexCreate_ShaderResource | TexCreate_UAV), TEXT("Azr.CloudDist"));
	FRDGTextureUAVRef CloudUav = GB.CreateUAV(Cloud, ERDGUnorderedAccessViewFlags::SkipBarrier), DistUav = GB.CreateUAV(Dist, ERDGUnorderedAccessViewFlags::SkipBarrier);
	const int32 Tiles = FMath::Clamp(CVarTiles.GetValueOnRenderThread(), 1, 64), H = FMath::DivideAndRoundUp(FMath::DivideAndRoundUp(Size.Y, Tiles), 8) * 8;
	const TShaderMapRef<FAzrCloudCS> CS(Map);
	for (int32 Y = 0; Y < Size.Y; Y += H)
	{
		FAzrCloudCS::FParameters* X = GB.AllocParameters<FAzrCloudCS::FParameters>();
		X->C = C; X->Tau0 = Tau[0]; X->Tau1 = Tau[1]; X->TauSmp = TStaticSamplerState<SF_Bilinear, AM_Wrap, AM_Wrap, AM_Clamp>::GetRHI();
		X->SceneDepth = P.DepthTexture; X->OutCloud = CloudUav; X->OutDist = DistUav;
		X->TileMin = FUintVector2(0, Y); X->TileMax = FUintVector2(Size.X, FMath::Min(Y + H, Size.Y)); X->ViewMin = R.Min;
		for (int32 I = 0; I < 6; I++) X->SkySix[I] = G.In.Sky[I];
		X->AwayA = G.In.AwayA; X->AwayB = G.In.AwayB; X->CloudK0 = FVector4f(G.In.CloudK[0]); X->CloudK1 = FVector4f(G.In.CloudK[1]);
		X->CloudStepM = G.In.CloudStepM; X->MaxKm = G.In.MaxKm; X->StopT = G.In.StopT;
		X->MsOcc = .016f; X->PhaseG = FVector4f(.852f, -.46f, .096f, .07f);      // 同 ue/Scripts/build_cloud_vol_sun.py 的 VAO，那邊改了這裡要一起改
		X->LightTau = FMath::Max(CVarLightTau.GetValueOnRenderThread(), .01f); X->ExactLight = CVarExact.GetValueOnRenderThread() ? 1.f : 0.f; X->DebugMode = CVarDebug.GetValueOnRenderThread() ? 1.f : 0.f;
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("CloudCS y%d", Y), CS, X, FComputeShaderUtils::GetGroupCount(FIntPoint(Size.X, FMath::Min(H, Size.Y - Y)), 8));
	}

	FAzrCloudComposePS::FParameters* X = GB.AllocParameters<FAzrCloudComposePS::FParameters>();
	X->CloudTex = Cloud; X->ViewMin = R.Min; X->RenderTargets[0] = FRenderTargetBinding(P.ColorTexture, ERenderTargetLoadAction::ELoad);
	FRHIBlendState* Blend = CVarDebug.GetValueOnRenderThread() ? TStaticBlendState<CW_RGB>::GetRHI() : TStaticBlendState<CW_RGB, BO_Add, BF_One, BF_SourceAlpha>::GetRHI();
	FPixelShaderUtils::AddFullscreenPass(GB, Map, RDG_EVENT_NAME("Compose"), TShaderMapRef<FAzrCloudComposePS>(Map), X, R, Blend);
}
}  // namespace

void AzrSetCloudPass(const FAzrCloudPassInput& In)
{
	static bool bHooked = false;
	if (!bHooked && In.bOn)
	{
		bHooked = true;
		GetRendererModule().RegisterPostOpaqueRenderDelegate(FPostOpaqueRenderDelegate::CreateStatic(&Render));
	}
	if (!bHooked) return;
	FAzrCloudPassInput Copy = In;
	UTexture* const T[6] = {In.VolS, In.VolV, In.VolG0, In.VolG1, In.Shape, In.VolHi};
	TStaticArray<FTextureReferenceRHIRef, 6> Ref;
	for (int32 I = 0; I < 6; I++) if (T[I]) Ref[I] = T[I]->TextureReference.TextureReferenceRHI; else Copy.bOn = false;
	ENQUEUE_RENDER_COMMAND(AzrSetCloudPass)([Copy, Ref](FRHICommandListImmediate&)
	{
		G.In = Copy;
		for (int32 I = 0; I < 6; I++) G.Tex[I] = Ref[I];
		if (!Copy.bOn) { G.Tau[0].SafeRelease(); G.Tau[1].SafeRelease(); }
	});
}
