// 自己寫的雲繪製步驟（azr.CloudPass 1）。導演程式每格把雲的貼圖和光送進來，真正的計算在 ue/Shaders/AzrCloudPass.usf
#pragma once

#include "CoreMinimal.h"

class UTexture;
class UTextureRenderTarget2D;

struct FAzrCloudPassInput
{
	bool bOn = false;
	UTexture* VolS = nullptr;
	UTexture* VolV = nullptr;
	UTexture* VolG0 = nullptr;
	UTexture* VolG1 = nullptr;
	UTexture* Shape = nullptr;
	UTexture* VolHi = nullptr;
	UTexture* VolHi2 = nullptr;      // 中層雲的另外兩種分布；沒有就只能用原本那種
	UTexture* VolSun = nullptr;      // 散射兩次以上的陽光；可以沒有
	FVector4f SunVol = FVector4f(0, 0, 0, 1);      // 讀第幾份、混多少、幾成（0＝不用）、引擎雲光倍率，同 MPC_AzrTrueSun
	FVector2D WindM = FVector2D::ZeroVector;      // X＝北、Y＝東（m），同 MPC 的 CloudWindOffsetXM、YM
	float FarNight = 0.f;      // 夜裡幾成：太陽 −.5 度 0、−3.5 度 1
	FVector3f SunDir = FVector3f(0, 0, 1);      // 往主要光源的方向（東、北、高），同 MPC_AzrTrueSun 的 LimbDir
	float High = 1.f;      // 上層雲：0＝沒有、1～3＝中層雲哪一種分布
	FVector4f Sky[6];      // 上、下、＋U、−U、−V、＋V
	FVector4f Band[9];      // 天空切成高、中、低（AzrVolSun_Band）；第一個的 W＝換過去幾成
	FVector4f Lid[6];      // 只給低雲：頭上那幾層雲灑下來的光，順序同 Sky；[1]＝島上比海上多反射上來的
	FVector4f Isle = FVector4f(0, 0, 0, 0);      // 島的位置（東、北，m，沒扣風）、半徑（m）；0＝沒有島
	FVector4f AwayA = FVector4f(0, 0, 0, 0);
	FVector4f AwayB = FVector4f(0, 0, 0, 0);
	FVector4f PlanePos = FVector4f(0, 0, 0, 0);      // 飛機（東、北、高，m，沒扣風；w＝0 沒有飛機）、機鼻、機背，同 MPC_AzrTrueSun
	FVector4f PlaneFwd = FVector4f(0, 0, 0, 0);
	FVector4f PlaneUp = FVector4f(0, 0, 0, 0);
	bool bDisturb = false;      // 現在有沒有核彈推開雲（或火光）；下面六個數的意思在 ue/Shaders/AzrCloudDisturb.ush
	bool bDisturbFast = false;      // 洞還在擴大：少沿用上一格
	FVector4f DisA[2] = {FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0)};
	FVector4f DisB[2] = {FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0)};
	FVector3f DisFireAt = FVector3f(0, 0, 0);
	FVector3f DisFire = FVector3f(0, 0, 0);
	float FlowT = 0.f;      // 雲隨時間變形：過了幾秒；0＝不變形，用沒有這個功能的那一份著色器
	bool bFlowJump = false;      // 時間突然跳了：整份重算
	int32 LampN = 0;      // 照亮附近雲的爆炸、尾焰（最多 4 盞）：位置（東、北、高，m；已扣掉風）＋照到多遠；顏色 × 強度
	FVector4f LampAt[4] = {FVector4f(0, 0, 0, 1), FVector4f(0, 0, 0, 1), FVector4f(0, 0, 0, 1), FVector4f(0, 0, 0, 1)};
	FVector4f Lamp[4] = {FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0)};
	FLinearColor CloudK[2] = {FLinearColor::White, FLinearColor::White};      // 太陽、月亮的 Cloud Scattered Luminance Scale
	UTextureRenderTarget2D* Hide = nullptr;      // 雲完全擋住海的地方＝1（海的材質讀，AzrCloudPass.cpp 填）；約畫面的八分之一大
	UTextureRenderTarget2D* Fx[4] = {};      // 半透明特效要讀的雲（AzrCloudFx.ush）：顏色和透過率、離鏡頭幾公尺，各兩張，照格數單雙輪流。沒有就不給
	UTextureRenderTarget2D* Sh[2] = {nullptr, nullptr};      // 雲影圖上一張、這一張（AzrCloudShadowMap.cpp），耶穌光用；沒有就照高度平均扣
	FVector4f ShC = FVector4f(0, 0, 0, 0);      // 兩張的中心（東、北、東、北，m，已扣掉風）
	FVector3f AirR = FVector3f(.0058f, .0136f, .0331f);      // 空氣分子散射多少（紅綠藍），同引擎大氣
	FVector4f AirM = FVector4f(.004f, .004f, .004f, .8f);      // 霧散射多少；W＝往前散的程度
	UTexture* Mt[2] = {nullptr, nullptr};      // 島影圖兩張（AzrIslandShadowMap.cpp）：太陽低時山影裡的空氣也不亮。沒有就不查
	FVector4f MtBox = FVector4f(0, 0, 1, 0);      // 圖中心（北、東，m）、一邊長、能不能用；下面是兩張圖的橫軸和出圖後的斜度，MtMix＝第二張佔幾成
	FVector4f MtAx[2] = {FVector4f(1, 0, 0, 0), FVector4f(1, 0, 0, 0)};
	float MtMix = 0.f;
	FVector4f ShW = FVector4f(0, 0, 0, 0);      // 第二張佔幾成、能用幾成、兩張各自轉到哪個方位
	float CloudStepM = 12.f;
	float MaxKm = 190.f;
	float StopT = .005f;
};

/** 遊戲執行緒每格呼叫一次。bOn＝false 就完全不畫 */
AZRWEATHERSHADERS_API FIntPoint AzrCloudPassSize();      // 雲上一次實際畫多大（畫面比例不是 100% 時比視窗小）；還沒畫過是 0
AZRWEATHERSHADERS_API void AzrSetCloudPass(const FAzrCloudPassInput& In);
/** azr.CloudPass：1＝用自己的繪製步驟，0＝引擎內建的體積雲 */
AZRWEATHERSHADERS_API bool AzrCloudPassWanted();
/** 這片雲多疏：天光穿得過幾成（顯示卡量的，只跟雲形有關；還沒量到是 1）。導演程式配傍晚曝光用 */
AZRWEATHERSHADERS_API float AzrCloudOpen();
/** 天空拍攝（海面倒影、天光）裡的雲是不是也由這裡畫；是的話引擎那份要關掉 */
AZRWEATHERSHADERS_API bool AzrCloudPassSkyCapture();
/** 海面映的天空小圖（AzrCloudPass.usf 的 SeaSkyPS）：每格給一次目標圖（128×32 RGBA16F），nullptr＝不畫。回傳這張圖是不是已經畫過、可以讀 */
AZRWEATHERSHADERS_API bool AzrSetSeaSky(UTextureRenderTarget2D* RT);
