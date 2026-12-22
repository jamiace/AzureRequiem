// MPC_AzrWeather（/Game/AzrWeather/MPC_AzrWeather）的參數名稱清單（純 C++；UE 那邊的 FName 在 AzrWeatherParamNames.h）。
//   純量 = 總表裡帶 FM 旗標的參數（名稱＝識別名、值＝面板上的值、單位照總表）＋下面這些由導演程式每格算出來的值。
//   向量 = 下面的 AZR_MPC_VECTORS。
//   ue/Config/AzrWeather_MPC.json 是這份清單的檔案版（給 ue/Scripts 建 MPC 資產用；tools/ue/weather_params_test.cpp 檢查兩邊一致，
//   不一致就印出新內容：weather_params_test --dump-mpc > ue/Config/AzrWeather_MPC.json）。
#pragma once
#include <string>
#include <vector>

// clang-format off
/** 導演程式算出來的純量：X(名稱, 預設值, "說明")（預設值給建 MPC 資產用） */
#define AZR_MPC_DERIVED_SCALARS(X) \
  X(CloudLayerBottomKm, 0.15, "UE 雲層下界（km，海平面起算）＝CloudLayerExtent") \
  X(CloudLayerHeightKm, 15.85, "UE 雲層厚度（km）") \
  X(CloudTimeSec, 0, "雲的演變時鐘（秒；乘過 CloudEvolution，以 12,500 s 折回＝雜訊週期，自動截圖時固定）") \
  X(CloudWindOffsetXM, 0, "風把天氣圖吹走的累積位移 X（m，UE +X＝北；不折回）") \
  X(CloudWindOffsetYM, 0, "風把天氣圖吹走的累積位移 Y（m，UE +Y＝東；不折回）") \
  X(CloudNoiseShiftXM, 0, "同一段風的位移，以 3D 雜訊週期 5,000 m 折回 X（m，北）") \
  X(CloudNoiseShiftYM, 0, "同一段風的位移，以 3D 雜訊週期 5,000 m 折回 Y（m，東）") \
  X(CloudWindSpeedMS, 10.29, "風速（m/s）") \
  X(SunElevationDeg, 60, "太陽仰角（度，含折射）") \
  X(SunAzimuthDeg, 180, "太陽方位角（度，0＝北、90＝東）") \
  X(MoonElevationDeg, -30, "月亮仰角（度，站心、含折射）") \
  X(MoonAzimuthDeg, 0, "月亮方位角（度）") \
  X(MoonIllumination, 0, "月亮受光比例 0～1") \
  X(SkyNight, 0, "夜晚程度 0（白天）～1（太陽在地平線下 12° 以下）") \
  X(SkyWeatherBlend, 1, "天氣轉換進度 0～1（沒有轉換時 1）") \
  X(CloudFrameIndex, 0, "格數 0～63（導演程式每格 +1、以 64 折回；雲的細節侵蝕每像素抖動換花樣用）") \
  X(CloudStepM, 24.4, "雲視線每一步的長度（m；光線不超過 CloudStepFullKm 時）＝DistanceToSampleMaxCount ÷ min(96×CloudViewSamples, ViewRaySampleMaxCount)。0＝不校正 Emissive（azr.CloudEmissiveFix 0）") \
  X(CloudStepFullKm, 50, "光線比這個長（km）時步數已到上限、每一步按比例變長（r.VolumetricCloud.DistanceToSampleMaxCount）") \
  X(CloudTraceMaxKm, 150, "雲視線最長追蹤距離（km）＝CloudTracingMaxKm") \
  X(SkyPlanetRadiusKm, 6360, "UE 大氣的星球半徑（km，SkyAtmosphere BottomRadius）。雲的 Emissive 校正算光線長度用") \
  X(CloudAerialK, 0, "雲的大氣透視補足（SkyAerialMode 2）：遠點距離倍率 K＝1 ÷ (aerial×0.85)；0＝不補（模式 0、1）") \
  X(SkyAerialScaleUE, 0.238, "UE 大氣實際用的 AerialPerspectiveViewDistanceScale s（SkyAerialMode 1＝1；0、2＝aerial×0.85）。海面、島的 SkyAerialLinearFix 用") \
  X(SkyAerialWebGain, 0.238, "網頁場景的大氣透視倍率 g＝aerial×0.85（VolumetricSky.ts:1887）。海面、島的 SkyAerialLinearFix 用") \
  X(SkyNightWeb, 0, "網頁的夜晚程度 n＝1 − ease((sin 太陽仰角＋0.15)/0.49)（skyLight.skyBlend nightBase，太陽 19.8° 以下開始）。SkyNightDome 關＝0（夜空球隱藏）") \
  X(SkyNightToLum, 6855, "網頁畫面值 → UE 亮度（cd/m²）＝2^(EV100 − 曝光補償)（網頁的夜空直接寫畫面值；UE 之後乘曝光 → 畫面上一樣）") \
  X(SkyNightSpin, 3.40, "星空繞北天極轉的角度（弧度）＝時刻 × π/12（網頁 uNightSpin）") \
  X(SkyNightStarK, 0, "星星強度＝SkyNightStars × 暮光 smoothstep(太陽 −3°～−8°)（網頁 uNightClarity.x）") \
  X(SkyNightGalaxyK, 0, "銀河強度＝SkyNightGalaxy × 暮光 smoothstep(太陽 −12°～−18°)（網頁 uNightClarity.y）") \
  X(MoonCloudShadowK, 0, "第八輪：月光雲影強度＝CS_K（SunCloudShadowStrength）× 月光權重 k（太陽 −4° 以下、月亮在地平線上；azrw::WebMoonCloudShadowK）。MoonCloudShadow 關、MoonWebSchedule 關＝0（M_AzrMoonCloudShadow 回傳 1）")
/** 向量：X(名稱, "說明") */
#define AZR_MPC_VECTORS(X) \
  X(SunDirection, "指向太陽的單位向量 (X 北, Y 東, Z 上)，W＝仰角（度）") \
  X(MoonDirection, "指向月亮的單位向量，W＝受光比例") \
  X(CloudWindDirection, "風往哪裡吹的水平單位向量 (X, Y)，Z＝風速 m/s，W＝0") \
  X(OceanDeepColor, "深水顏色 (OceanDeepR, OceanDeepG, OceanDeepB, 1)") \
  X(SunGroundIlluminance, "海平面水平面上的日光照度 (R, G, B，lux；大氣頂照度×網頁日光顏色×網頁大氣透射×sin 仰角，azrw::SunGroundIlluminance)，W＝0。雲的地面反光用") \
  X(CloudSkyIrr0, "網頁天光表（three-atmosphere irradiance.bin）在海平面的水平面天光照度 (R, G, B，lux，azrw::WebSkyIrradianceLux)，W＝高度 km。雲的天光與地面反光用") \
  X(CloudSkyIrr1, "同上，高度 4 km") \
  X(CloudSkyIrr2, "同上，高度 8 km") \
  X(CloudSkyIrr3, "同上，高度 12 km") \
  X(CloudSkyIrr4, "同上，高度 16 km") \
  X(CloudSkyIrr5, "同上，高度 20 km") \
  X(CloudSkyIrr6, "同上，高度 24 km") \
  X(SkyHazeParams, "遠景薄霧（網頁 DIST_HAZE）：(k＝11.4×haze/0.4（SkyDistHaze 關＝0）, 最大濃度 0.375, 飽和度 1.9, 亮度抬升 0.45)。海面、島材質用（ue/Shaders/AzrHaze.ush）") \
  X(SkyHazeRayleigh, "遠景薄霧的光學厚度：瑞利散射 (R, G, B，1/km＝SkyRayleighScale × UE 預設顏色 (0.175287, 0.409607, 1))，W＝高度尺度 km（SkyRayleighHeight）") \
  X(SkyHazeMie, "遠景薄霧的光學厚度：(米氏消光 1/km＝(0.003996＋0.000444)×霾倍率, 高度尺度 km（SkyMieHeight）, 0, 0)，和導演設給 UE 大氣的米氏相同") \
  X(SkyHazePost, "takram 薄霧後製（SkyHazeMode 1，M_AzrWebHaze）：(hazeDensityScale＝3e-5×haze, hazeExponent 1e-3, 雲量 coverage, skyLightScale＝雲天光×1.36)") \
  X(SkyHazePostSun, "takram 薄霧後製：鏡頭高度的日光 scalar 照度 (R, G, B，lux，不乘 cos；azrw::WebHazePostInputs)，W＝雲層頂 maxHeight（m）") \
  X(SkyHazePostSky, "takram 薄霧後製：鏡頭高度的天光 scalar 照度＝水平天光照度 × 2π (R, G, B，lux)，W＝cameraNear（m）") \
  X(PostWebLookS, "網頁電影調色（PostFX.ts setLook，M_AzrWebTonemap）：陰影色 (R, G, B)，W＝對比") \
  X(PostWebLookH, "網頁電影調色：亮部色 (R, G, B)，W＝飽和度") \
  X(PostWebLookV, "網頁電影調色：(暗角強度, 0, 開關（PostWebLook）, 0)") \
  X(MoonCloudLight, "網頁月光照雲 uMoonCol × S（R, G, B；S＝太陽照度 ÷ 1.7505，azrw::WebMoonCloudColor），W＝往月亮的步數上限 3（網頁 min(maxIterationCountToSun, 3)）。MoonWebSchedule 關＝0") \
  X(CloudNightAmbient, "網頁夜間雲的環境光（R, G, B，cd/m²）＝(0.012, 0.021, 0.034) × 夜晚程度 × SkyNightToLum（VolumetricSky.ts aerial 合成補丁），W＝0。SkyNightDome 關＝0") \
  X(SkyHazeWeb0, "第八輪 SkyHazeSkySource 1：網頁薄霧的天空色 hzC（cd/m²，azrw::WebHazeSkyLux：鏡頭高度、太陽仰角、相對太陽方位 0°），W＝SkyHazeSkySource（0＝材質用 UE 節點）") \
  X(SkyHazeWeb1, "同上，相對太陽方位 22.5°") \
  X(SkyHazeWeb2, "同上，45°") \
  X(SkyHazeWeb3, "同上，67.5°") \
  X(SkyHazeWeb4, "同上，90°") \
  X(SkyHazeWeb5, "同上，112.5°") \
  X(SkyHazeWeb6, "同上，135°") \
  X(SkyHazeWeb7, "同上，157.5°") \
  X(SkyHazeWeb8, "同上，180°（背對太陽）") \
  X(GroundWebAmbientSky, "第八輪：網頁夜間環境光（HemisphereLight）的天空色照度 (R, G, B，lux，azrw::WebGroundAmbientLux × (1 − ambDay) × SkyGroundNightAmbient)，W＝0。島材質 Emissive＝底色 × lerp(地面色, 天空色, 0.5＋0.5 法線.z) ÷ π") \
  X(GroundWebAmbientGround, "第八輪：同上的地面色照度 (R, G, B，lux)，W＝0")
// clang-format on

namespace azrw {

struct MpcEntry { std::string name; std::string note; double def = 0; };
/** 全部純量（先總表 FM 參數、再算出來的） */
std::vector<MpcEntry> MpcScalars();
std::vector<MpcEntry> MpcVectors();
/** ue/Config/AzrWeather_MPC.json 的內容（含每個純量的預設值） */
std::string MpcManifestJson();

}  // namespace azrw
