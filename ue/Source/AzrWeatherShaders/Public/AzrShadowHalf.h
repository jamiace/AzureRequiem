// 太陽、月亮的山影和雲影隔點算（azr.ShadowHalf 1），做法見 AzrShadowHalf.cpp
#pragma once

#include "CoreMinimal.h"

class UMaterialInstanceDynamic;

/** 遊戲執行緒每格呼叫一次。Slot 0＝太陽、1＝月亮；Mid＝掛在燈上的材質，空的＝這盞燈沒有 */
AZRWEATHERSHADERS_API void AzrSetShadowHalf(int32 Slot, UMaterialInstanceDynamic* Mid);
