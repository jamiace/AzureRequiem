#include "AzrOceanWave.h"

#include "Engine/Texture.h"
#include "Engine/TextureRenderTarget2D.h"
#include "GlobalShader.h"
#include "RenderGraphUtils.h"
#include "RenderingThread.h"
#include "ShaderParameterStruct.h"
#include "TextureResource.h"
#include <atomic>

DECLARE_GPU_STAT_NAMED(AzrOceanWave, TEXT("AzrOceanWave"));      // 逐格紀錄裡有自己的名字，不再算進「沒有名字的」

namespace
{
constexpr int32 kWaveMips = 7;      // 同 AzrOceanWave.usf 的 WaveOut

class FAzrOceanWaveCS : public FGlobalShader
{
	DECLARE_GLOBAL_SHADER(FAzrOceanWaveCS);
	SHADER_USE_PARAMETER_STRUCT(FAzrOceanWaveCS, FGlobalShader);
	BEGIN_SHADER_PARAMETER_STRUCT(FParameters, )
		SHADER_PARAMETER_TEXTURE(Texture3D, WaveA)
		SHADER_PARAMETER_TEXTURE(Texture3D, WaveB)
		SHADER_PARAMETER_SAMPLER(SamplerState, WaveSmp)
		SHADER_PARAMETER(float, WaveT)
		SHADER_PARAMETER(float, WaveSc)
		SHADER_PARAMETER(int32, WaveC)
		SHADER_PARAMETER(int32, WaveN)
		SHADER_PARAMETER_RDG_TEXTURE_UAV_ARRAY(RWTexture2D<float4>, WaveOut, [kWaveMips])
	END_SHADER_PARAMETER_STRUCT()
	static bool ShouldCompilePermutation(const FGlobalShaderPermutationParameters& P) { return IsFeatureLevelSupported(P.Platform, ERHIFeatureLevel::SM5) && !IsMobilePlatform(P.Platform); }
};
IMPLEMENT_GLOBAL_SHADER(FAzrOceanWaveCS, "/Project/AzrWeather/AzrOceanWave.usf", "WaveCS", SF_Compute);

FTextureRHIRef (&GWaveTex)[kAzrWaveNum] = *reinterpret_cast<FTextureRHIRef(*)[kAzrWaveNum]>(new FTextureRHIRef[kAzrWaveNum]);      // 只在繪圖執行緒
float GWaveT = -1.f;
std::atomic<const void*> GWaveDone{nullptr};      // 最後一次算好的是哪一組（第 0 張的資源）
}  // namespace

bool AzrUpdateOceanWave(const FAzrOceanWaveInput& In)
{
	struct FJob { const FTextureResource* Vol[6]; FTextureRenderTargetResource* Out[kAzrWaveNum]; float T; } J;
	J.T = In.TimeSec;
	for (int32 i = 0; i < 6; i++) { J.Vol[i] = In.Vol[i] ? In.Vol[i]->GetResource() : nullptr; if (!J.Vol[i]) return false; }
	for (int32 i = 0; i < kAzrWaveNum; i++) { J.Out[i] = In.Out[i] ? In.Out[i]->GameThread_GetRenderTargetResource() : nullptr; if (!J.Out[i]) return false; }
	ENQUEUE_RENDER_COMMAND(AzrOceanWave)([J](FRHICommandListImmediate& RHICmdList)
	{
		FTextureRHIRef Out[kAzrWaveNum]; bool bNew = false;
		for (int32 i = 0; i < 6; i++) if (!J.Vol[i]->TextureRHI) return;
		for (int32 i = 0; i < kAzrWaveNum; i++) { Out[i] = J.Out[i]->GetRenderTargetTexture(); if (!Out[i]) return; bNew |= Out[i] != GWaveTex[i]; }
		if (!bNew && J.T == GWaveT) return;      // 時間停住：上一格的還能用
		const TShaderMapRef<FAzrOceanWaveCS> CS(GetGlobalShaderMap(GMaxRHIFeatureLevel)); if (!CS.IsValid()) return;
		FRDGBuilder GB(RHICmdList, RDG_EVENT_NAME("AzrOceanWave"));
		{
		RDG_EVENT_SCOPE_STAT(GB, AzrOceanWave, "AzrOceanWave");
		FRDGTextureRef Tos[kAzrWaveNum];
		for (int32 i = 0; i < kAzrWaveNum; i++)
		{
			const int32 c = i < 6 ? i / 2 : 1;
			FRDGTextureRef To = RegisterExternalTexture(GB, Out[i], TEXT("Azr.OceanWave"));
			if (bNew) for (int32 m = 0; m < To->Desc.NumMips; m++) AddClearUAVPass(GB, GB.CreateUAV(FRDGTextureUAVDesc(To, m)), FVector4f(0, 0, 0, 0));
			FAzrOceanWaveCS::FParameters* P = GB.AllocParameters<FAzrOceanWaveCS::FParameters>();
			P->WaveA = J.Vol[c * 2]->TextureRHI; P->WaveB = J.Vol[c * 2 + 1]->TextureRHI; P->WaveSmp = TStaticSamplerState<SF_Trilinear, AM_Wrap, AM_Wrap, AM_Wrap>::GetRHI();
			P->WaveT = i < 6 ? J.T : J.T - 0.7f;      // 同 AzrOceanV2.ush 的 AZR_V2_FOAM_LAG
			P->WaveSc = i % 2 ? 0.7937f : 1.f;        // 同 AZR_V2_ALT_S
			P->WaveC = c; P->WaveN = AzrWaveSize(i);
			for (int32 m = 0; m < kWaveMips; m++) P->WaveOut[m] = GB.CreateUAV(FRDGTextureUAVDesc(To, m));
			FComputeShaderUtils::AddPass(GB, RDG_EVENT_NAME("AzrOceanWave %d", i), CS, P, FComputeShaderUtils::GetGroupCount(FIntPoint(AzrWaveSize(i)), 8));
			Tos[i] = To; GWaveTex[i] = Out[i];
		}
		for (FRDGTextureRef To : Tos) GB.UseExternalAccessMode(To, ERHIAccess::SRVMask);      // 八張都排進去以後才轉成可讀，中間不必互等
		}
		GB.Execute(); GWaveT = J.T; GWaveDone = J.Out[0];
	});
	return GWaveDone.load() == J.Out[0];
}
