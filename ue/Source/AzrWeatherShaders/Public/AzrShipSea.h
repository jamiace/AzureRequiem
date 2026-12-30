// 問海面在幾個點有多高（公尺），給船跟著浪起伏用。顯示卡照海面材質同一份算式算，過一兩格才有答案；所以問的時候就問「答案到的那時候」的浪
#pragma once

#include "CoreMinimal.h"

class UTexture;

constexpr int32 kAzrShipSeaMax = 64;

struct FAzrShipSeaInput
{
	UTexture* Vol[4] = {};      // A0、B0、A1、B1
	UTexture* Shore = nullptr;      // 離岸距離場
	FVector4f Wave, Gain, ShP, Mi, Box;      // MPC 的 OceanPackWave、OceanV2PackGain、OceanV2PackShore、OceanV2PackMisc、OceanShoreBox
	FVector3f CamCm = FVector3f::ZeroVector;
	float RangeM = 0.f, SunEl = 0.f, TimeSec = 0.f, AskedSec = 0.f;      // 問哪個時間的浪；問的當下是幾秒
	uint32 Key = 0;      // 換了一批船就換號碼，舊的答案不會套到新的船上
	TArray<FVector2f, TInlineAllocator<kAzrShipSeaMax>> AtCm;      // 北、東（公分）
};

/** 遊戲執行緒每格問一次 */
AZRWEATHERSHADERS_API void AzrAskShipSea(const FAzrShipSeaInput& In);
/** 最近一次的答案（Key 對不上就沒有）；TimeSec＝那是哪個時間的浪 */
AZRWEATHERSHADERS_API bool AzrShipSeaAnswer(uint32 Key, TArray<float>& HeightM, float& TimeSec, float& AskedSec);
