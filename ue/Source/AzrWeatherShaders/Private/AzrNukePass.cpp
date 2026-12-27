// 核爆畫面的繪製：每一樣東西一次繪製，先後照網頁版 NukeFX.ts 的 renderOrder；接在自己的雲合成之後，所以煙和雲可以照遠近互相遮
#include "AzrNukePass.h"

#include "Core/AzrNukeShow.h"      // AzrWeather 模組的純數學標頭，不會連到那個模組
#include "GlobalShader.h"
#include "HAL/IConsoleManager.h"
#include "PipelineStateCache.h"
#include "PixelShaderUtils.h"
#include "PostProcess/PostProcessMaterialInputs.h"
#include "RenderGraphUtils.h"
#include "RenderingThread.h"
#include "SceneTextures.h"
#include "SceneView.h"
#include "SceneViewExtension.h"
#include "ScreenPass.h"
#include "ShaderParameterStruct.h"

DECLARE_GPU_STAT_NAMED(AzrNuke, TEXT("AzrNuke"));

static TAutoConsoleVariable<int32> CVarShow(TEXT("azr.Nuke.Show"), 1, TEXT("1＝畫火球、蕈狀雲、衝擊波；0＝只推開雲"), ECVF_RenderThreadSafe);
static TAutoConsoleVariable<int32> CVarGrade(TEXT("azr.Nuke.Grade"), 1, TEXT("1＝核爆時整個畫面偏橘（網頁版 PostFX 的 uGrade）；0＝關"), ECVF_RenderThreadSafe);

namespace
{
enum EKind { Puff, Ball, Wilson, Sea, Shell, Ring, Band, Glow, Flash, KindNum };      // 同 AzrNukePass.usf
constexpr int32 kTris[KindNum] = {2, 64 * 40 * 2, 64 * 40 * 2, 48 * 48 * 2, 64 * 40 * 2, 48 * 48 * 2, 256 * 2, 2, 2};

BEGIN_SHADER_PARAMETER_STRUCT(FAzrNukeParams, )
	SHADER_PARAMETER_STRUCT_REF(FViewUniformShaderParameters, View)
	SHADER_PARAMETER_RDG_BUFFER_SRV(StructuredBuffer<FPuff>, Puffs)
	SHADER_PARAMETER(FVector3f, Center)
	SHADER_PARAMETER(FVector3f, Scale)
	SHADER_PARAMETER(FVector4f, K0)
	SHADER_PARAMETER(FVector4f, K1)
	SHADER_PARAMETER(FVector4f, K2)
	SHADER_PARAMETER(FVector3f, SunDir)
	SHADER_PARAMETER(FVector4f, Haze)
	SHADER_PARAMETER(float, HazeEnd)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D, CloudTex)
	SHADER_PARAMETER_RDG_TEXTURE(Texture2D<float>, DistTex)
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
		RENDER_TARGET_BINDING_SLOTS()
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return Supported(P); }
	static void ModifyCompilationEnvironment(const FGlobalShaderPermutationParameters& P, FShaderCompilerEnvironment& E) { FGlobalShader::ModifyCompilationEnvironment(P, E); E.SetDefine(TEXT("AZRN_GRADE"), 1); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrNukeGradePS, "/Project/AzrWeather/AzrNukePass.usf", "GradePS", SF_Pixel);

FAzrNukeInput G;      // 只在繪圖執行緒用
float GGrade = 0.f;      // 這一格畫面偏橘幾成

FScreenPassTexture GradePass(FRDGBuilder& GB, const FSceneView& View, const FPostProcessMaterialInputs& Inputs)
{
	const FScreenPassTexture In = FScreenPassTexture::CopyFromSlice(GB, Inputs.GetInput(EPostProcessMaterialInput::SceneColor));
	FScreenPassRenderTarget Out = Inputs.OverrideOutput;
	if (!Out.IsValid())
	{
		FRDGTextureDesc D = In.Texture->Desc; D.Flags |= TexCreate_RenderTargetable;
		Out = FScreenPassRenderTarget(GB.CreateTexture(D, TEXT("Azr.NukeGrade")), In.ViewRect, ERenderTargetLoadAction::ENoAction);
	}
	FAzrNukeGradePS::FParameters* X = GB.AllocParameters<FAzrNukeGradePS::FParameters>();
	X->InTex = In.Texture; X->InSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI();
	X->In = GetScreenPassTextureViewportParameters(FScreenPassTextureViewport(In)); X->Output = GetScreenPassTextureViewportParameters(FScreenPassTextureViewport(Out));
	X->Grade = GGrade; X->RenderTargets[0] = Out.GetRenderTargetBinding();
	FPixelShaderUtils::AddFullscreenPass(GB, GetGlobalShaderMap(View.GetFeatureLevel()), RDG_EVENT_NAME("AzrNukeGrade"), TShaderMapRef<FAzrNukeGradePS>(GetGlobalShaderMap(View.GetFeatureLevel())), X, Out.ViewRect);
	return FScreenPassTexture(Out);
}

class FAzrNukeGradeExtension : public FSceneViewExtensionBase
{
public:
	FAzrNukeGradeExtension(const FAutoRegister& R) : FSceneViewExtensionBase(R) {}
	virtual void SetupViewFamily(FSceneViewFamily&) override {}
	virtual void SetupView(FSceneViewFamily&, FSceneView&) override {}
	virtual void BeginRenderViewFamily(FSceneViewFamily&) override {}
	virtual void SubscribeToPostProcessingPass(EPostProcessingPass Pass, const FSceneView& View, FPostProcessingPassDelegateArray& Out, bool) override
	{
		if (Pass == EPostProcessingPass::Tonemap && GGrade > .001f && !View.bIsSceneCapture) Out.Add(FPostProcessingPassDelegate::CreateStatic(&GradePass));
	}
};
TSharedPtr<FAzrNukeGradeExtension, ESPMode::ThreadSafe> GExtension;
}  // namespace

void AzrSetNukes(const FAzrNukeInput& In)
{
	if (In.Shots.Num() > 0 && !GExtension) GExtension = FSceneViewExtensions::NewExtension<FAzrNukeGradeExtension>();
	if (In.Shots.Num() == 0) GExtension.Reset();
	ENQUEUE_RENDER_COMMAND(AzrSetNukes)([In](FRHICommandListImmediate&) { G = In; GGrade = 0.f; });
}

FRDGTextureRef AzrRenderNukes(FRDGBuilder& GB, const FSceneView& View, const TUniformBufferRef<FViewUniformShaderParameters>& ViewUB, FRDGTextureRef Color, FRDGTextureRef Depth, FRDGTextureRef Cloud, FRDGTextureRef Dist, const FIntRect& R, const FVector& CamCm, bool bCover)
{
	if (G.Shots.Num() == 0) return nullptr;
	// 煙透過去幾成：雲、煙不套抗鋸齒（azr.CloudPass.NoAA）時，最後要知道哪裡是煙
	FRDGTextureRef const Cover = bCover ? GB.CreateTexture(FRDGTextureDesc::Create2D(Color->Desc.Extent, PF_R8G8, FClearValueBinding(FLinearColor(1.f, 0.f, 0.f, 0.f)), TexCreate_ShaderResource | TexCreate_RenderTargetable), TEXT("Azr.NukeCover")) : nullptr; if (Cover) AddClearRenderTargetPass(GB, Cover, FLinearColor(1.f, 0.f, 0.f, 0.f));      // r＝背景透過去幾成、g＝幾成是火
	RDG_EVENT_SCOPE_STAT(GB, AzrNuke, "AzrNuke");
	static const azrw::NukeSeeds Seeds;
	const FVector Cam(CamCm.Y * .01, CamCm.X * .01, CamCm.Z * .01), Fwd = View.GetViewDirection();
	const double F[3] = {Fwd.Y, Fwd.X, Fwd.Z};
	const azrw::NukeLight L{G.SunDir.X, G.SunDir.Y, G.SunDir.Z, 1.0};
	FGlobalShaderMap* Map = GetGlobalShaderMap(View.GetFeatureLevel());

	for (const FAzrNukeShot& S : G.Shots)
	{
		std::vector<azrw::NukePuff> Puffs; Puffs.reserve(azrw::kNukePuffs);
		const azrw::NukeShow O = azrw::NukeUpdate(S.Age, S.PosM.X - Cam.X, S.PosM.Y - Cam.Y, S.PosM.Z, Cam.Z, F, S.GroundM, G.Humidity, L, Seeds, Puffs);
		if (CVarGrade.GetValueOnRenderThread() > 0) GGrade = FMath::Max(GGrade, float(azrw::NukeGrade(O.glow, FVector::Dist(S.PosM, Cam))));
		if (S.bWarm) { Puffs.assign(1, azrw::NukePuff{}); GGrade = .0011f; }
		else if (CVarShow.GetValueOnRenderThread() <= 0) continue;

		static_assert(sizeof(azrw::NukePuff) == 48, "要和 AzrNukePass.usf 的 FPuff 一樣大");
		FRDGBufferSRVRef PuffSrv = Puffs.empty() ? nullptr : GB.CreateSRV(CreateStructuredBuffer(GB, TEXT("Azr.NukePuffs"), 48, uint32(Puffs.size()), Puffs.data(), Puffs.size() * 48));
		const auto Draw = [&](EKind Kind, const azrw::NukeShape& Q, const FVector4f& K1, const FVector4f& K2, uint32 Num)
		{
			if (Num == 0) return;
			FAzrNukeParams* X = GB.AllocParameters<FAzrNukeParams>();
			X->View = ViewUB; X->Puffs = PuffSrv; X->Center = FVector3f(Q.e, Q.n, Q.z); X->Scale = FVector3f(Q.sx, Q.sy, Q.sz); X->K0 = FVector4f(Q.k0[0], Q.k0[1], Q.k0[2], Q.k0[3]); X->K1 = K1; X->K2 = K2;
			X->SunDir = FVector3f(G.SunDir.Y, G.SunDir.X, G.SunDir.Z); X->Haze = FVector4f(G.HazeCol, G.HazeM.X); X->HazeEnd = G.HazeM.Y;
			X->CloudTex = Cloud; X->DistTex = Dist; X->ViewMin = R.Min; X->CloudSize = R.Size();
			X->RenderTargets[0] = FRenderTargetBinding(Color, ERenderTargetLoadAction::ELoad);
			if (Cover) X->RenderTargets[1] = FRenderTargetBinding(Cover, ERenderTargetLoadAction::ELoad);
			X->RenderTargets.DepthStencil = FDepthStencilBinding(Depth, ERenderTargetLoadAction::ELoad, ERenderTargetLoadAction::ELoad, FExclusiveDepthStencil::DepthRead_StencilNop);
			FAzrNukeVS::FPermutationDomain Perm; Perm.Set<FAzrNukeKind>(Kind);
			const TShaderMapRef<FAzrNukeVS> VS(Map, Perm); const TShaderMapRef<FAzrNukePS> PS(Map, Perm);
			ClearUnusedGraphResources(VS, PS, X);
			GB.AddPass(RDG_EVENT_NAME("Nuke %d x%u", int32(Kind), Num), X, ERDGPassFlags::Raster, [X, VS, PS, R, Kind, Num](FRDGAsyncTask, FRHICommandList& Cmd)
			{
				Cmd.SetViewport(R.Min.X, R.Min.Y, 0.f, R.Max.X, R.Max.Y, 1.f);
				FGraphicsPipelineStateInitializer Pso; Cmd.ApplyCachedRenderTargets(Pso);
				Pso.BlendState = Kind == Glow || Kind == Flash ? TStaticBlendState<CW_RGB, BO_Add, BF_One, BF_One, BO_Add, BF_Zero, BF_One, CW_NONE>::GetRHI() : TStaticBlendState<CW_RGB, BO_Add, BF_SourceAlpha, BF_InverseSourceAlpha, BO_Add, BF_One, BF_Zero, CW_RG, BO_Add, BF_One, BF_InverseSourceAlpha>::GetRHI();
				Pso.RasterizerState = TStaticRasterizerState<FM_Solid, CM_None>::GetRHI(); Pso.DepthStencilState = TStaticDepthStencilState<false, CF_DepthNearOrEqual>::GetRHI();
				Pso.BoundShaderState.VertexDeclarationRHI = GEmptyVertexDeclaration.VertexDeclarationRHI; Pso.BoundShaderState.VertexShaderRHI = VS.GetVertexShader(); Pso.BoundShaderState.PixelShaderRHI = PS.GetPixelShader(); Pso.PrimitiveType = PT_TriangleList;
				SetGraphicsPipelineState(Cmd, Pso, 0);
				SetShaderParameters(Cmd, VS, VS.GetVertexShader(), *X); SetShaderParameters(Cmd, PS, PS.GetPixelShader(), *X);
				Cmd.DrawPrimitive(0, kTris[Kind], Num);
			});
		};
		const FVector4f Lit(G.SmokeAmb.X + G.SmokeSun.X * .6f, 0, 0, 0), Zero(0, 0, 0, 0);      // 環沒有火光照時多亮（uLit）
		if (S.bWarm) { azrw::NukeShape Q; Q.sx = Q.sy = Q.sz = 0; for (int32 K = 0; K < KindNum; K++) Draw(EKind(K), Q, Zero, Zero, 1); continue; }
		const auto One = [&](EKind Kind, const azrw::NukeShape& Q) { Draw(Kind, Q, Lit, Zero, Q.on ? 1 : 0); };
		One(Sea, O.sea); for (const auto& Q : O.ring) One(Ring, Q); for (const auto& Q : O.band) One(Band, Q);
		One(Glow, O.glowBase); One(Ball, O.ball); One(Flash, O.flash);
		Draw(Puff, azrw::NukeShape(), FVector4f(G.SmokeSun * 1.35f, 0.f), FVector4f(G.SmokeAmb * 1.1f, 0.f), uint32(Puffs.size()));
		One(Wilson, O.wilson); One(Shell, O.shell); One(Glow, O.glowCap);
	}
	return Cover;
}
