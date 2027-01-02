#pragma once

#include "CoreMinimal.h"

/**
 * 遊戲主執行緒的時間花在哪（1/2）：空戰裡它會突然從 4～5 毫秒變成 20～30 毫秒，連續好幾秒，以前的紀錄只有總數。
 * 每段用 FScope 包起來，一格加一次；AzrRunRecord 每秒平均後寫進 azr_slow.txt。段數固定、只讀兩次時鐘，平常就開著。只准在遊戲主執行緒用。
 */
namespace azrcpu
{
enum EPart { Pilot, Steps, FightDraw, Planes, JetFx, BoomStep, BoomBuild, BoomPut, HudList, HudPaint, Sky, Boss, Units, Sound, Lines, World, View, Num };
inline const TCHAR* Names() { return TEXT("飛機整格,模擬,空戰畫,敵機模型,自機特效,煙火走,煙火算,煙火交,介面列,介面畫,天空,大型機,地面單位,聲音,風線,世界整格,交給繪圖整格"); }
struct FState { double Ms[Num] = {}; int32 Puffs = 0, Verts = 0; };
AZRWEATHER_API FState& Get();
struct FScope { const EPart P; const double T = FPlatformTime::Seconds(); explicit FScope(EPart In) : P(In) {} ~FScope() { Get().Ms[P] += (FPlatformTime::Seconds() - T) * 1000; } };
}
