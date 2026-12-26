// 全遊戲共用的「瞬間光」：核爆、爆炸、飛彈尾焰。規格和每一組怎麼用：ue/docs/flash-light.md
//   AAzrWeatherDirector::FlashNow() 每格更新一次。平常是空的：Any() 為 false 時，讀的人整段跳過
#pragma once
#include "CoreMinimal.h"

struct FAzrFlashNow
{
	// ---- 核爆（最多照明一顆：強度 ÷ 距離衰減後最亮的，同網頁版 main.ts updateNuke）
	bool bBlast = false;
	FVector3f BlastAt = FVector3f::ZeroVector;      // 世界座標：東、北、離海面多高（m）
	FVector2f Energy = FVector2f::ZeroVector;      // x＝閃光、y＝餘光，網頁版單位（× 68552＝cd/m²）
	// ---- 爆炸、尾焰（最多 4 盞：強度 ÷ 離鏡頭距離² 最大的，同網頁版 SeaLights.ts packSeaLights）
	int32 LampN = 0;
	FVector4f LampAt[4] = {};      // 世界座標：東、北、高（m）；w＝照到多遠（m），0＝不限
	FVector3f Lamp[4] = {};      // 顏色 × 強度 × 3（uSeaPLGain），網頁版單位
	// ---- 雲被推開的地方（最多 2 處）。座標已扣掉風，跟雲形、雲影圖同一套
	int32 ZoneN = 0;
	FVector4f Zone[2] = {};      // 東、北、洞的半徑、變動到多遠為止（m）。圓外的雲一點都沒變
	float ZoneS[2] = {};      // 還剩幾成被推開：1＝全開、0＝雲已經合回來
	bool bZoneFast = false;      // 洞還在擴大（引爆 45 秒內）
	uint32 CloudSerial = 0;      // 雲一下子變很多時加 1（引爆、清除、變形的時間跳很多）：存著舊雲的人看到它變了，就要重算

	bool Any() const { return bBlast || LampN > 0; }
};
