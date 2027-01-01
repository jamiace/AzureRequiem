// 局部曝光（取代引擎內建那份，鏡頭動的時候雲不會變色），做法見 AzrLocalExposure.cpp
#pragma once

#include "CoreMinimal.h"

/** 遊戲執行緒每格呼叫一次：亮處反差剩幾成、暗處反差剩幾成、小地方的明暗放大幾倍。三個都是 1＝不做 */
AZRWEATHERSHADERS_API void AzrSetLocalExposure(float Highlight, float Shadow, float Detail);
