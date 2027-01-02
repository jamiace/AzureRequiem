// 自己寫的雲繪製步驟（azr.CloudPass 1）。導演程式每格把雲的貼圖和光送進來，真正的計算在 ue/Shaders/AzrCloudPass.usf
#pragma once

#include "CoreMinimal.h"

class UTexture;
class UTextureRenderTarget2D;

/** 雷雨那份天空頭上那片灰雲的底和頂（m）：32,000 ft 起、300 m 厚。跟 AzrCloudPass.usf 的 AZRG_Z0、AZRG_Z1 同一組 */
constexpr float AzrGreyZ0 = 9754.f, AzrGreyZ1 = 10054.f;

struct FAzrCloudPassInput
{
	bool bOn = false;
	int32 SkySerial = 0;      // 第幾次換天空：變了就把照舊雲算的圖全部重算。不能只比貼圖位址，先刪再載時新圖可能剛好拿到同一個位址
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
	float FarNight = 0.f;      // 夜裡幾成：太陽 −4 度 0、−9 度 1
	float SunEl = 45.f;      // 太陽多高（度；夜裡是負的）：圈雲什麼時候用（azr.CloudRing）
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
	float DisturbSec = 0.f;      // 大於 0＝有核彈：立體陽光、天空拍攝最慢幾秒要更新完一輪
	float SkyFastSec = 0.f;      // 大於 0＝剛引爆，天色變得快：海的倒影裡的雲幾秒更新完一輪
	FVector4f DisA[2] = {FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0)};
	FVector4f DisB[2] = {FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0)};
	int32 BeamN = 0;      // ANZU 的震盪束打穿雲（ue/Shaders/AzrCloudBeam.ush）：現在有幾條。只有畫面的雲算它；立體陽光、天空拍攝、海平線那圈都照沒有洞的算，不多花時間和顯示卡記憶體
	bool bBeamFast = false;      // 剛打穿、洞還在變大
	float BeamAge = 1.0e9f;      // 最新那一發開砲後幾秒：雲一瞬間被推開，上一格的雲整張不能用
	static constexpr int32 kBeams = 12;      // 同 AZRB_MAX
	FVector4f BeamA[kBeams], BeamB[kBeams], BeamC[kBeams], BeamD[kBeams], BeamE[kBeams];
	FVector3f DisFireAt = FVector3f(0, 0, 0);
	FVector3f DisFire = FVector3f(0, 0, 0);
	float DisFireW = 1.f;      // 雲裡的火光是照白天的亮度寫死的：夜裡曝光開很大，要跟著縮小，不然雲和天空整片死白
	FVector3f BlastAt = FVector3f(0, 0, 0);      // 同一個火光，照天空用：引擎座標（北、東、高，m，沒扣風）、已換成 nits
	FVector3f BlastRgb = FVector3f(0, 0, 0);
	float BlastDust = 0.f;      // 塵土把火光散到整片天空多少
	float LookUp = 0.f;      // 這份天空的低雲整片移高了幾公尺（tools/ue/cloud_vol/raise_sky.py）：海平線那圈雲和遠霧跟著移
	FVector3f KitTint = FVector3f::ZeroVector;      // 舊陰雨天：雲的天光顏色（KitSky 照 Gray 混成灰）
	FVector4f KitK = FVector4f(1.f, 1.f, 1.f, 0.f);      // 以前的陰雨天的雲底：陽光倍率是現在的幾倍（xyz）、多重散射強度（w）
	float KitMsOcc = 1.f;      // 以前的陰雨天的陽光：二階遮擋
	FVector4f KitPhase = FVector4f(0.f, 0.f, 0.f, 0.f);      // 同上：散射方向 g、g2、混合、二階剩幾成方向性
	FVector3f KitRain = FVector3f::ZeroVector;      // 舊陰雨天的雨幕：多大（照當時雲量開關算好）、雲底多高（m）、Shade（最多 2）
	FVector3f KitSky = FVector3f::ZeroVector;      // 舊陰雨天（Redone＝-1）：當時的雲受多少天光（lux，azrw::WebSkyIrradianceLux，同一張表）
	UTexture* GreyTex = nullptr;      // 雷雨那份天空頭上的灰雲（AzrCloudPass.usf 的 AzrP_GreyLid）：厚薄圖
	FVector4f GreyLid = FVector4f(0.f, 0.f, 0.f, 0.f);      // 那片雲的底有多亮（nits）；w＝有沒有
	float GreyQ = 0.f;      // 厚薄的比例
	float GreyPass = 1.f;      // 雲頂剩下幾成直射的陽光；1＝沒有那片雲
	float LowCover = 0.82f;      // 這份天空的低雲蓋住幾成：白天雲底下的空氣有幾成曬不到太陽，照這個扣
	float Redone = 1.f;      // 1＝這份天空有重做過的那兩處雲（只有第 0 份雲海）
	float FlowT = 0.f;      // 雲隨時間變形：過了幾秒；0＝不變形，用沒有這個功能的那一份著色器
	bool bFlowJump = false;      // 時間突然跳了：整份重算
	int32 LampN = 0;      // 照亮附近雲的爆炸、尾焰（最多 4 盞）：位置（東、北、高，m；已扣掉風）＋照到多遠；顏色 × 強度
	FVector4f LampAt[4] = {FVector4f(0, 0, 0, 1), FVector4f(0, 0, 0, 1), FVector4f(0, 0, 0, 1), FVector4f(0, 0, 0, 1)};
	FVector4f Lamp[4] = {FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0), FVector4f(0, 0, 0, 0)};
	FLinearColor CloudK[2] = {FLinearColor::White, FLinearColor::White};      // 太陽、月亮的 Cloud Scattered Luminance Scale
	UTextureRenderTarget2D* Hide = nullptr;      // 雲完全擋住海的地方＝1（海的材質讀，AzrCloudPass.cpp 填）；約畫面的八分之一大
	UTextureRenderTarget2D* Fx[4] = {};      // 半透明特效要讀的雲（AzrCloudFx.ush）：顏色和透過率、離鏡頭幾公尺，各兩張，照格數單雙輪流。沒有就不給
	FVector3f KitNight = FVector3f::ZeroVector;      // 認可的日落：夜空球蓋上幾成（SkyNightWeb）、網頁畫面值換成亮度的倍率（SkyNightToLum）
	bool bKit = false;      // 1＝畫導演認可的那片日落雲（AzrCloudKit.usf）：VolHi＝分布圖、Shape＝大雜訊、VolS＝細雜訊，其他雲圖不用
	TStaticArray<FVector4f, 20> DuskK{InPlace, FVector4f(0, 0, 0, 0)};
	FVector4f DuskPhase = FVector4f(0, 0, 0, 0);
	FVector4f DuskMs = FVector4f(0, 0, 0, 0);
	float CloudStepM = 12.f;
	float MaxKm = 190.f;
	float StopT = .005f;
};

/** 遊戲執行緒每格呼叫一次。bOn＝false 就完全不畫 */
AZRWEATHERSHADERS_API FIntPoint AzrCloudPassSize();      // 雲上一次實際畫多大（畫面比例不是 100% 時比視窗小）；還沒畫過是 0
AZRWEATHERSHADERS_API void AzrSetCloudPass(const FAzrCloudPassInput& In);
/** 只換光束那幾組數字（其他照舊）：天氣先跑、ANZU 後跑，等下一格才送的話，雲會比光束晚一格才裂開（導演 14:30：沒有時間差） */
AZRWEATHERSHADERS_API void AzrSetCloudBeams(const FAzrCloudPassInput& In);
/** 遊戲執行緒：從 From 往 To（最多 16 點；東、北、高，m，已扣掉風）看，隔著低雲各看得到多遠。過幾格才有答案；自己的雲沒開就一直沒有 */
AZRWEATHERSHADERS_API void AzrCloudAsk(const FVector3f& From, TConstArrayView<FVector3f> To);
/** 最近一次問的有答案了就回傳 true：每個方向看得到幾公尺，沒被擋＝到那一點的距離 */
AZRWEATHERSHADERS_API bool AzrCloudAnswer(TArray<float>& SeeM);
/** 繪圖執行緒呼叫：這一格會拍一面機身反光，拍到 To。雲晚一點和主畫面一起算，再疊回 To（azr.CloudPass.EnvPair） */
AZRWEATHERSHADERS_API void AzrCloudPassEnvFace(class FRHITexture* To, int32 Face, const FVector& At, bool bShot);      // 繪圖執行緒。bShot＝這一格真的拍場景；不拍時拿上次的底、只重算雲
AZRWEATHERSHADERS_API bool AzrCloudPassEnvHeld(int32 Face);      // 這一面有沒有底可以用
AZRWEATHERSHADERS_API void AzrCloudPassEnvForget();      // 換位置、換時間：底都不能用了
/** 遊戲執行緒：這一格照秒數更新的步驟（天空裡的雲、立體陽光資料）先不做，欠著，後面幾格補。拍飛機四周實景的那一格用，免得一格重一格輕 */
AZRWEATHERSHADERS_API void AzrCloudPassRest();
/** 遊戲執行緒：鏡頭快要一格切到 At（UE 座標，cm）去，切之前每格叫一次。遠雲先分兩秒把那邊的一圈畫好，切過去那格直接換上。bHome＝切回飛機（不是切去演出） */
AZRWEATHERSHADERS_API void AzrCloudPassAhead(const FVector& At, bool bHome);
/** azr.CloudPass：1＝用自己的繪製步驟，0＝引擎內建的體積雲 */
AZRWEATHERSHADERS_API bool AzrCloudPassWanted();
/** 天空拍攝（海面倒影、天光）裡的雲是不是也由這裡畫；是的話引擎那份要關掉 */
AZRWEATHERSHADERS_API bool AzrCloudPassSkyCapture();
/** 海面映的天空小圖（AzrCloudPass.usf 的 SeaSkyPS）：每格給一次目標圖（128×32 RGBA16F），nullptr＝不畫。回傳這張圖是不是已經畫過、可以讀 */
AZRWEATHERSHADERS_API bool AzrSetSeaSky(UTextureRenderTarget2D* RT);

/** 這一份著色器是沒打開的功能在用的（雲變形、統計）：讀取時不編。真的打開了，用到時才編 */
AZRWEATHERSHADERS_API bool AzrCloudPassUnused(const class FShaderType* Type, int32 Permutation);
