#include "AzrShipSea.h"

#include "Engine/Texture.h"
#include "GlobalShader.h"
#include "RHIGPUReadback.h"
#include "RenderGraphUtils.h"
#include "RenderingThread.h"
#include "ShaderParameterStruct.h"
#include "TextureResource.h"

namespace
{
class FAzrShipSeaCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrShipSeaCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrShipSeaCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_TEXTURE(Texture3D, SeaA0)
		SHADER_PARAMETER_TEXTURE(Texture3D, SeaB0)
		SHADER_PARAMETER_TEXTURE(Texture3D, SeaA1)
		SHADER_PARAMETER_TEXTURE(Texture3D, SeaB1)
		SHADER_PARAMETER_TEXTURE(Texture2D, SeaShore)
		SHADER_PARAMETER_SAMPLER(SamplerState, SeaSmp)
		SHADER_PARAMETER_SAMPLER(SamplerState, SeaShoreSmp)
		SHADER_PARAMETER(FVector4f, SeaW)
		SHADER_PARAMETER(FVector4f, SeaGain)
		SHADER_PARAMETER(FVector4f, SeaShP)
		SHADER_PARAMETER(FVector4f, SeaMi)
		SHADER_PARAMETER(FVector4f, SeaBox)
		SHADER_PARAMETER(FVector3f, SeaCam)
		SHADER_PARAMETER(float, SeaT)
		SHADER_PARAMETER(float, SeaRange)
		SHADER_PARAMETER(float, SeaSunEl)
		SHADER_PARAMETER(int32, SeaNum)
		SHADER_PARAMETER_ARRAY(FVector4f, SeaAt, [kAzrShipSeaMax])
		SHADER_PARAMETER_RDG_BUFFER_UAV(RWBuffer<float>, SeaOut)
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrShipSeaCS, "/Project/AzrWeather/AzrShipSea.usf", "ShipSeaCS", SF_Compute);

constexpr int32 kRing = 4;      // 還沒答完的最多留幾題，滿了這一格就不問
struct FAsked { TUniquePtr<FRHIGPUBufferReadback> Back; uint32 Key = 0; int32 Num = 0; float T = 0.f; uint64 Order = 0; float When = 0.f; };
static FAsked (&GAsked)[kRing] = *reinterpret_cast<FAsked(*)[kRing]>(new FAsked[kRing]);      // 不解構：程式結束時顯示卡那邊已經先關了
 uint64 GOrder = 0;      // 只在繪圖執行緒
FCriticalSection GLock; uint32 GKey = 0; float GT = 0.f, GWhen = 0.f; TArray<float> GHeight;
}  // namespace

void AzrAskShipSea(const FAzrShipSeaInput& In)
{
	const FTextureResource* Tex[5]; for (int32 I = 0; I < 5; I++) { const UTexture* X = I < 4 ? In.Vol[I] : In.Shore; Tex[I] = X ? X->GetResource() : nullptr; if (!Tex[I]) return; }
	if (In.AtCm.IsEmpty()) return;
	ENQUEUE_RENDER_COMMAND(AzrShipSea)([In, Tex = TStaticArray<const FTextureResource*, 5>{Tex[0], Tex[1], Tex[2], Tex[3], Tex[4]}](FRHICommandListImmediate& RHICmdList)
	{
		for (bool bMore = true; bMore;)      // 答好的照先後收
		{
			FAsked* Old = nullptr; for (FAsked& A : GAsked) if (A.Back && (!Old || A.Order < Old->Order)) Old = &A;
			bMore = Old && Old->Back->IsReady(); if (!bMore) break;
			const float* H = static_cast<const float*>(Old->Back->Lock(Old->Num * sizeof(float)));
			if (H) { FScopeLock Lock(&GLock); GKey = Old->Key; GT = Old->T; GWhen = Old->When; GHeight = TArray<float>(H, Old->Num); }
			Old->Back->Unlock(); Old->Back.Reset();
		}
		FAsked* Free = nullptr; for (FAsked& A : GAsked) if (!A.Back) { Free = &A; break; }
		for (const FTextureResource* X : Tex) if (!X->TextureRHI) return;
		const TShaderMapRef<FAzrShipSeaCS> CS(GetGlobalShaderMap(GMaxRHIFeatureLevel)); if (!Free || !CS.IsValid()) return;
		FRDGBuilder GB(RHICmdList, RDG_EVENT_NAME("AzrShipSea"));
		FRDGBufferRef Buf = GB.CreateBuffer(FRDGBufferDesc::CreateBufferDesc(sizeof(float), kAzrShipSeaMax), TEXT("Azr.ShipSea"));
		FAzrShipSeaCS::FParameters* P = GB.AllocParameters<FAzrShipSeaCS::FParameters>();
		P->SeaA0 = Tex[0]->TextureRHI; P->SeaB0 = Tex[1]->TextureRHI; P->SeaA1 = Tex[2]->TextureRHI; P->SeaB1 = Tex[3]->TextureRHI; P->SeaShore = Tex[4]->TextureRHI;
		P->SeaSmp = TStaticSamplerState<SF_Trilinear, AM_Wrap, AM_Wrap, AM_Wrap>::GetRHI(); P->SeaShoreSmp = TStaticSamplerState<SF_Bilinear, AM_Clamp, AM_Clamp, AM_Clamp>::GetRHI();
		P->SeaW = In.Wave; P->SeaGain = In.Gain; P->SeaShP = In.ShP; P->SeaMi = In.Mi; P->SeaBox = In.Box; P->SeaCam = In.CamCm; P->SeaT = In.TimeSec; P->SeaRange = In.RangeM; P->SeaSunEl = In.SunEl;
		P->SeaNum = FMath::Min(In.AtCm.Num(), kAzrShipSeaMax); for (int32 I = 0; I < kAzrShipSeaMax; I++) { const FVector2f At = I < P->SeaNum ? In.AtCm[I] : FVector2f::ZeroVector; P->SeaAt[I] = FVector4f(At.X, At.Y, 0.f, 0.f); }
		P->SeaOut = GB.CreateUAV(Buf, PF_R32_FLOAT);
		FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("AzrShipSea"), CS, P, FIntVector(1, 1, 1));
		Free->Back = MakeUnique<FRHIGPUBufferReadback>(TEXT("Azr.ShipSea")); Free->Key = In.Key; Free->Num = P->SeaNum; Free->T = In.TimeSec; Free->When = In.AskedSec; Free->Order = ++GOrder;
		AddEnqueueCopyPass(GB, Free->Back.Get(), Buf, kAzrShipSeaMax * sizeof(float));
		GB.Execute();
	});
}

bool AzrShipSeaAnswer(uint32 Key, TArray<float>& HeightM, float& TimeSec, float& AskedSec)
{
	FScopeLock Lock(&GLock); if (GKey != Key || GHeight.IsEmpty()) return false; HeightM = GHeight; TimeSec = GT; AskedSec = GWhen; return true;
}
