// AzrWeather 全部可調參數的總表（純 C++ X-macro；面板、JSON、A/B、天氣轉換、MPC、README 表格全部從這一份產生）。
//
// 欄位：X(識別名, 分類, 種類, 旗標, 最小, 最大, 預設, 步進, "中文標籤", "單位", "網頁版對應")
//   分類：Time 時間、Light 光照、ColorTemp 色溫、Fill 打光、Atmos 大氣、Fog 霧、Cloud 主雲層、CloudHigh 高積雲與卷雲、
//         CloudWind 風與演變、CloudQuality 雲的取樣品質、Weather 天氣、Ocean 海面、Post 曝光與調色
//   種類：Float 連續、Int 整數、Bool 開關（0／1）、Enum 選項（0..N-1）、Angle 角度（0～360 循環，轉換走最短弧）
//   旗標：FW＝屬於「天氣」的參數（天氣預設會改它、換天氣時平滑轉換）；FM＝每格寫進 MPC_AzrWeather（純量，名稱＝識別名）；
//         FP＝預設值是 Claude 自己定的【提案】（網頁版沒有對應值，或單位不同無法直接換算），等導演用面板調好再貼回
//   識別名的開頭就是 MPC 的分類前綴：Sky*、Sun*、Moon*、Fog*、Cloud*、Ocean*、Post*（時間 Time*、天氣 Weather* 不進 MPC）。
//
// 網頁版數值出處：src/render/VolumetricSky.ts（VOL_WEATHER、VOL_V2、ALTO_H_V2、CIRRUS_ABOVE_V2、DETAIL_V2、SHAPE_BIAS_V2、TURB_V2、
//   VOL_TUNE_DEFAULT、maxRayDistance）、src/render/AtmosphereCycle.ts（大氣係數 ATM_*）、src/render/skyMood.ts（晴天樣貌）、
//   src/debug/CloudView.ts（預覽器 13:00、起始 10,000 ft、速度段 ×100）、src/render/FreeCamera.ts（空拍機）。
#pragma once

// clang-format off
#define AZR_WEATHER_PARAMS(X) \
  /* ---------------- 時間 ---------------- */ \
  X(TimeYear,        Time, Int,   0,  1900, 2100, 2026, 1,    "年", "", "網頁：沒有日期（太陽用春分近似，見 AtmosphereCycle.solarLighting）") \
  X(TimeMonth,       Time, Int,   FP, 1, 12, 3, 1,            "月", "", "【提案】3 月 20 日＝春分，和網頁的太陽模型（赤緯 0°）最接近") \
  X(TimeDay,         Time, Int,   FP, 1, 31, 20, 1,           "日", "", "【提案】同上") \
  X(TimeHour,        Time, Float, 0,  0, 24, 13, 0.01,        "時刻", "時", "預覽器固定 13:00") \
  X(TimeRate,        Time, Float, 0,  0, 3600, 0, 1,          "時間流速", "倍", "預覽器 0（時間停住）；一般關卡每小時 60 秒＝60 倍") \
  X(TimeLatitude,    Time, Float, 0,  -90, 90, 25.03, 0.01,   "緯度", "°", "北台灣（設計文件）；網頁太陽模型用 24°") \
  X(TimeLongitude,   Time, Float, 0,  -180, 180, 121.56, 0.01,"經度", "°", "北台灣（設計文件）") \
  X(TimeUtcOffset,   Time, Float, 0,  -12, 14, 8, 0.5,        "時區", "UTC+時", "台灣 UTC+8") \
  /* ---------------- 光照（太陽、月亮） ---------------- */ \
  X(SunIntensity,    Light, Float, FP, 0, 200000, 120000, 100, "太陽照度（大氣頂）", "lux", "網頁不是物理單位（曝光 10 的相對值）；【提案】UE 物理單位") \
  X(SunWeatherScale, Light, Float, FW, 0, 2, 1, 0.01,       "太陽強度倍率（天氣）", "倍", "晴天樣貌 sunK（預設 1）") \
  X(SunDiskAngle,    Light, Float, 0,  0, 5, 1.6071, 0.01,  "太陽視直徑", "°", "網頁 aerial.sunAngularRadius＝0.004675×3（半徑，弧度）→ 直徑 1.6071°（40.7 版放大三倍；亮度兩邊都是總照度不變）。UE 這個值同時決定陰影的柔邊寬度") \
  X(SunWebColor,     Light, Bool,  0,  0, 1, 1, 1,          "日光顏色用網頁的大氣頂光譜", "開關", "開＝顏色 (1, 0.8939, 0.8777)（three-atmosphere solar_irradiance×SUN_SPECTRAL_RADIANCE_TO_LUMINANCE）、不用色溫；強度÷0.9153（亮度不變）。關＝用下面的日光色溫") \
  X(SunCloudShadowStrength, Light, Float, FW, 0, 1, 0.78, 0.01, "地面／海面雲影濃度", "0～1", "CS_K（WorldView.ts：晴 0.78、多雲 0.4、雨 0.2；沒列的天氣 0.6）× 太陽高度 smoothstep(0.07, 0.3, sin 仰角)（linear.ts cloudShadow）→ UE CloudShadowOnSurfaceStrength") \
  X(SunCloudShadowOnAtmosphere, Light, Float, 0, 0, 1, 0, 0.01, "雲影投在大氣（光束）", "0～1", "網頁 lightShafts 關（applyQuality）→ 0；UE 預設 1") \
  X(SunCastCloudShadow, Light, Bool, 0, 0, 1, 1, 1,         "雲影", "開關", "網頁 SHADOW_DIR.on＝開") \
  X(SunManual,       Light, Bool,  0,  0, 1, 0, 1,          "手動太陽位置", "開關", "網頁沒有；關＝依日期時刻經緯度計算") \
  X(SunManualAzimuth,  Light, Angle, 0, 0, 360, 180, 0.1,   "手動太陽方位角", "°", "0＝北、90＝東") \
  X(SunManualElevation,Light, Float, 0, -20, 90, 45, 0.1,   "手動太陽仰角", "°", "") \
  X(MoonIntensity,   Light, Float, FP, 0, 2, 0.3, 0.01,     "月光照度（滿月）", "lux", "網頁 MOON_LIGHT.k 0.1 是相對值；【提案】真實滿月約 0.1～0.3 lux，乘上受光比例") \
  X(MoonDiskAngle,   Light, Float, 0,  0, 5, 0.52, 0.01,    "月亮視直徑", "°", "真實約 0.52°") \
  X(MoonDiskBrightness, Light, Float, FP, 0, 20, 1, 0.01,   "月盤亮度倍率", "倍", "【提案】UE AtmosphereSunDiskColorScale") \
  /* ---------------- 色溫 ---------------- */ \
  X(SunTemperature,  ColorTemp, Float, FP, 1700, 12000, 6500, 10, "日光色溫", "K", "【提案】6500 K＝中性白，日出日落的紅化交給 UE 大氣（網頁 sunTransmit 也是由大氣算）") \
  X(MoonTemperature, ColorTemp, Float, FP, 1700, 12000, 4500, 10, "月光色溫", "K", "【提案】") \
  X(PostWhiteTemp,   ColorTemp, Float, 0,  1500, 15000, 6500, 10, "白平衡色溫", "K", "UE 預設 6500 K；網頁沒有白平衡") \
  X(PostWhiteTint,   ColorTemp, Float, 0,  -1, 1, 0, 0.01,       "白平衡色調（綠↔洋紅）", "", "UE 預設 0") \
  /* ---------------- 打光 ---------------- */ \
  X(SkyLightIntensity, Fill, Float, 0, 0, 10, 1, 0.01,      "天光強度", "倍", "UE 預設 1（即時擷取天空）") \
  X(SkyLightCaptureClouds, Fill, Bool, FP, 0, 1, 0, 1,       "天光擷取包含雲", "開關", "網頁雲與霧的天光是沒有雲的大氣照度（Bruneton irradiance）→ 關；UE 預設開。【提案】關掉後陰雨天地面的天光不會被雲擋暗，待導演看") \
  X(SunIndirect,     Fill, Float, 0,  0, 10, 1, 0.01,       "日光間接光倍率", "倍", "UE 預設 1") \
  X(SunSpecular,     Fill, Float, 0,  0, 5, 1, 0.01,        "日光高光倍率", "倍", "UE 預設 1") \
  X(SunVolumetricScatter, Fill, Float, 0, 0, 10, 1, 0.01,   "日光體積霧散射", "倍", "UE 預設 1") \
  X(SunCloudLight,   Fill, Float, FW, 0, 4, 1, 0.01,        "雲受日光倍率", "倍", "cloudSun（晴 1、多雲 0.72、雨 0.5）") \
  /* ---------------- 大氣（UE Sky Atmosphere） ---------------- */ \
  X(SkyRayleighScale,  Atmos, Float, 0, 0, 0.2, 0.0331, 0.0001, "瑞利散射", "1/km", "ATM_RAY 藍 33.1e-3／km（與 UE 預設相同）") \
  X(SkyRayleighHeight, Atmos, Float, 0, 0.1, 20, 8, 0.1,     "瑞利高度尺度", "km", "8 km") \
  X(SkyHaze,         Atmos, Float, FW, 0, 5, 0.4, 0.01,      "霾（米氏散射）", "網頁單位", "haze（晴 0.4、多雲 0.6、雨 0.7）；0.4 ＝ UE 預設米氏 0.003996＋吸收 0.000444（＝網頁 ATM_MIE 消光 4.44e-3／km）。網頁的 haze 只進薄霧（takram hazeDensityScale＝3e-5×haze），大氣米氏固定：霧照網頁算（FogFromWebHaze）時 UE 也只拿它算霧、米氏固定；關掉時米氏×haze/0.4【提案】") \
  X(SkyMieAnisotropy, Atmos, Float, 0, 0, 0.999, 0.8, 0.001, "米氏前向散射", "", "UE 預設 0.8") \
  X(SkyMieHeight,    Atmos, Float, 0,  0.1, 20, 1.2, 0.1,    "米氏高度尺度", "km", "1.2 km") \
  X(SkyOzone,        Atmos, Float, 0,  0, 0.01, 0.001881, 0.00001, "臭氧吸收", "1/km", "ATM_OZ 綠 1.881e-3／km（與 UE 預設相同）") \
  X(SkyAtmosphereHeight, Atmos, Float, 0, 1, 200, 60, 1,     "大氣厚度", "km", "6420−6360＝60 km") \
  X(SkyMultiScatter, Atmos, Float, 0,  0, 2, 1, 0.01,        "多重散射", "倍", "UE 預設 1") \
  X(SkyAerial,       Atmos, Float, FW, 0, 3, 0.28, 0.01,     "遠景大氣透視", "倍", "aerial（晴 0.28、多雲 0.42、雨 0.6）＝網頁單位。導演程式換算 UE AerialPerspectiveViewDistanceScale＝值×0.85（網頁 aerialGain＝aerial×0.85，一階相同；推導見 README）【提案，未實測，要並排校正】") \
  X(SkyHeightFogContribution, Atmos, Float, 0, 0, 1, 1, 0.01, "高度霧參與大氣", "", "UE 預設 1") \
  X(SkyGroundAlbedo, Atmos, Float, 0, 0, 1, 0.1, 0.01,       "大氣的地面反照率", "", "three-atmosphere ground_albedo 0.1（UE 預設約 0.4）") \
  /* ---------------- 霧（UE Exponential Height Fog） ---------------- */ \
  X(FogFromWebHaze,  Fog, Bool,  FW, 0, 1, 1, 1,             "霧照網頁的薄霧（haze）算", "開關", "開＝濃度、高度衰減、反照率、方向性、入射光都由網頁 takram 的 haze 算式換算（SkyHaze、CloudCoverage、CloudSkyLight，見 AzrWebSky.h），下面幾個霧參數不用；關＝用下面的值") \
  X(FogDensity,      Fog, Float, FW|FP, 0, 0.5, 0.002, 0.0001, "霧濃度", "UE 單位", "（霧照網頁算＝關時才用）網頁沒有高度霧；【提案】") \
  X(FogHeightFalloff,Fog, Float, FW, 0.001, 2, 0.2, 0.001,   "霧高度衰減", "UE 單位", "UE 預設 0.2") \
  X(FogBaseFt,       Fog, Float, FW, -1000, 20000, 0, 10,    "霧的基準高度", "ft", "海平面") \
  X(FogStartDistance,Fog, Float, 0,  0, 100000, 0, 10,       "霧起始距離", "m", "UE 預設 0") \
  X(FogMaxOpacity,   Fog, Float, 0,  0, 1, 1, 0.01,          "霧最大不透明度", "", "UE 預設 1") \
  X(FogVolumetric,   Fog, Bool,  FP,  0, 1, 1, 1,             "體積霧", "開關", "【提案】開") \
  X(FogVolumetricAlbedo, Fog, Float, 0, 0, 1, 1, 0.01,       "體積霧反照率", "", "UE 預設白") \
  X(FogVolumetricExtinction, Fog, Float, FW, 0, 10, 1, 0.01, "體積霧消光倍率", "倍", "UE 預設 1") \
  X(FogVolumetricDistance, Fog, Float, 0, 1000, 50000, 6000, 100, "體積霧範圍", "m", "UE 預設 6000 m") \
  X(FogScatterDistribution, Fog, Float, 0, 0, 0.9, 0.2, 0.01, "體積霧散射方向性", "", "UE 預設 0.2") \
  /* ---------------- 主雲層（雲型 v2） ---------------- */ \
  X(CloudCoverage,   Cloud, Float, FW|FM, 0, 1, 0.4, 0.001,  "雲量", "0～1", "coverage（v2 晴 0.40、多雲 0.52、雨 0.78）") \
  X(CloudDensity,    Cloud, Float, FW|FM, 0, 1, 0.1, 0.001,  "雲密度", "網頁單位", "density（晴 0.1、多雲 0.2、雨 0.43）") \
  X(CloudLowFt,      Cloud, Float, FW|FM, 0, 20000, 3000, 10,"雲最低（低積雲、雲腹）", "ft", "lowFt（晴 3,000、多雲 2,500）") \
  X(CloudBaseFt,     Cloud, Float, FW|FM, 500, 30000, 9000, 10, "一般雲底", "ft", "baseFt（晴 9,000、多雲 5,000、雨 2,700）") \
  X(CloudTopFt,      Cloud, Float, FW|FM, 1000, 45000, 16000, 10, "一般雲頂", "ft", "topFt（晴 16,000、多雲 13,000、雨 25,000）") \
  X(CloudTowerFt,    Cloud, Float, FW|FM, 1000, 60000, 42000, 10, "雲塔最高", "ft", "towerFt（v2 晴 42,000、多雲 32,000、雨 45,000）") \
  X(CloudTowerAmount,Cloud, Float, FW|FM, 0, 3, 1, 0.01,     "雲塔多寡", "倍", "tower（晴天樣貌；預設 1）") \
  X(CloudTowerActivity, Cloud, Float, FW|FM, 0, 2, 0.65, 0.01, "雲塔活躍度", "", "towerForm[0]（晴 0.65、多雲 0.94、雨 1.22）") \
  X(CloudTowerBreadth,  Cloud, Float, FW|FM, 0, 2, 0.8, 0.01,  "雲塔寬度", "", "towerForm[1]（晴 0.80、多雲 1.02、雨 1.16）") \
  X(CloudAnvil,      Cloud, Float, FW|FM, 0, 1, 0.02, 0.01,  "砧狀雲頂", "", "towerForm[2]（晴 0.02、多雲 0.16、雨 1.0）") \
  X(CloudUnderside,  Cloud, Float, FW|FM, 0, 1.5, 0.48, 0.01,"雲底下垂", "", "towerForm[3]（晴 0.48、多雲 0.76、雨 1.0）") \
  X(CloudBaseRelief, Cloud, Float, FW|FM, 0, 2, 1, 0.01,     "雲底立體起伏", "倍", "b3（預設 1）") \
  X(CloudLowCumulus, Cloud, Float, FW|FM|FP, 0, 0.5, 0.1, 0.01, "稀疏低積雲比例", "0～1", "網頁寫死約一成格子（genus < 0.1）") \
  X(CloudStratiform, Cloud, Float, FW|FM|FP, 0, 1, 0, 0.01,  "雲屬分布（積狀↔層狀）", "0～1", "網頁沒有直接對應；【提案】0＝全積狀、1＝整片層狀") \
  X(CloudScale,      Cloud, Float, FW|FM, 0.25, 4, 1, 0.01,  "雲的大小", "倍", "相對網頁 LW_REPEAT_V2＝70（數字越大每朵越大）") \
  X(CloudDetailErosion, Cloud, Float, FW|FM, 0, 1, 0.5, 0.01, "細節侵蝕", "", "DETAIL_V2 0.5") \
  X(CloudShapeBias,  Cloud, Float, FW|FM, 0, 1, 0.55, 0.01,  "垂直外形（最厚處高低）", "", "SHAPE_BIAS_V2 0.55") \
  X(CloudTurbulence, Cloud, Float, FW|FM, 0, 2000, 600, 1,   "亂流位移（絲絮邊）", "m", "TURB_V2 600 m") \
  X(CloudSkyLight,   Cloud, Float, FW|FM, 0, 2, 0.46, 0.01,  "雲受天光", "倍", "skyLight（晴 0.46、多雲 0.75、雨 1.12）") \
  X(CloudSkyGrey,    Cloud, Float, FW|FM, 0, 1, 0, 0.01,     "天光去飽和（陰天灰白）", "0～1", "skyGrey（晴 0、多雲 0.5、雨 0.8）") \
  X(CloudGroundBounce, Cloud, Float, FW|FM, 0, 1, 0.45, 0.01, "地面反光", "", "groundBounce 0.45") \
  X(CloudPowder,     Cloud, Float, FW|FM, 0, 2, 0.8, 0.01,   "邊緣 powder 暗化", "", "powderScale 0.8") \
  X(CloudScattering, Cloud, Float, FW|FM, 0, 2, 1, 0.01,     "散射係數", "倍", "scattering（晴 1、雨 0.2）") \
  X(CloudAbsorption, Cloud, Float, FW|FM, 0, 1, 0, 0.01,     "吸收係數（越大越灰暗）", "", "absorption 0") \
  X(CloudExposure,   Cloud, Float, FW|FM, 0, 2, 1, 0.01,     "雲與天空曝光倍率", "倍", "exp（晴 1、雨 0.7）：網頁整個畫面的曝光 EXPOSURE 10×exp → UE 曝光補償 ＋log2(exp) EV") \
  X(CloudWebAmbient, Cloud, Bool,  FM, 0, 1, 1, 1,            "雲的天光與地面反光照網頁算", "開關", "開＝takram clouds.frag 的天光（skyIrradiance/4π×skyGradient×skyLightScale，不夾 1）與地面反光移植成 Emissive，UE 內建天光 AO＝0；關＝UE 內建天光×AO（夾 0～1）") \
  X(CloudSkyIrradiance, Cloud, Enum, FM|FP, 0, 2, 1, 1,      "雲受的天光來源", "", "0＝UE 天光（Sky Light 在鏡頭高度往上取樣，每一步都一樣）；1＝網頁算式（three-atmosphere 天光照度表 irradiance.bin 依每一步的高度內插，網頁 accurateSunSkyLight 開＝每一步查表，VolumetricSky.ts PERF_BASE）；2＝takram 省略版（只算雲層底與頂兩點、中間線性內插，網頁沒用）。【提案】預設 1。開關 CloudWebAmbient 關掉時不作用") \
  X(CloudDetailDither, Cloud, Bool, FM|FP, 0, 1, 1, 1,       "細節侵蝕分界每像素抖動", "開關", "網頁 takram 的 jitter 是每像素 STBN（clouds.frag getSTBN），細節侵蝕在約 41～183 km 之間逐像素漸少；UE 原本固定 0.5，約 100 km 切出一圈硬邊（遠雲橫線）。開＝每像素每格的 interleaved gradient noise【提案】；關＝固定 0.5（舊做法）") \
  X(CloudMsContribution, Cloud, Float, FM|FP, 0, 1, 0.46, 0.001, "多重散射：每階貢獻", "", "【提案】網頁 8 階（各階 ×0.5）的能量曲線用 UE 3 項擬合，光學深度 0～40、薄雲（0～5）加權 3 倍（tools/ue/cloud_ms_fit.py 假設 A：加權 RMS 11.2%、最大誤差 τ0～5 16%、τ5～40 33%）。舊值 0.38 只擬合 5～40（薄雲少 25%）。若 UE 每階另有往鏡頭的透射（假設 B，未實測）應改 0.134／0.25。ROG 12-22 在舊天光下看圖選過 0.6（深處約網頁 2.3 倍）") \
  X(CloudMsOcclusion, Cloud, Float, FM|FP, 0, 1, 0.244, 0.001, "多重散射：每階遮蔽", "", "【提案】同上擬合（假設 A）；舊值 0.204") \
  X(CloudMsEccentricity, Cloud, Float, FM, 0, 1, 0.5, 0.01,  "多重散射：每階相位衰減", "", "網頁 phase attenuation 0.5（clouds.frag approximateMultipleScattering）") \
  /* ---------------- 高積雲與卷雲 ---------------- */ \
  X(CloudAltoAmount, CloudHigh, Float, FW|FM, 0, 3, 0, 0.01, "高積雲量", "倍", "alto（v2 晴天關 0、多雲 0.7、雨 0）") \
  X(CloudAltoBaseFt, CloudHigh, Float, FW|FM, 5000, 45000, 20900, 10, "高積雲底", "ft", "一般雲頂＋1,500 m（晴 16,000 ft → 約 20,900 ft）") \
  X(CloudAltoThickFt,CloudHigh, Float, FW|FM, 100, 10000, 3280, 10, "高積雲厚度", "ft", "ALTO_H_V2 1,000 m") \
  X(CloudCirrusAmount, CloudHigh, Float, FW|FM, 0, 10, 1, 0.01, "卷雲量", "倍", "cirrus（預設 1、雨 0.5、晴天薄紗樣貌 8）") \
  X(CloudCirrusBaseFt, CloudHigh, Float, FW|FM, 10000, 70000, 50200, 10, "卷雲高度", "ft", "雲塔最高＋2,500 m（42,000 ft → 約 50,200 ft）") \
  X(CloudCirrusThickFt,CloudHigh, Float, FW|FM, 100, 10000, 2300, 10, "卷雲厚度", "ft", "700 m") \
  X(CloudCirrusSparsity, CloudHigh, Float, FW|FM, 0.2, 5, 2.2, 0.01, "卷雲稀疏度", "", "cirrusExp 2.2") \
  /* ---------------- 風與演變 ---------------- */ \
  X(CloudWindDir,    CloudWind, Angle, FW|FM|FP, 0, 360, 270, 1, "風向（風從哪裡來）", "°", "網頁只有固定天氣圖漂移（localWeatherVelocity 0.00002）；【提案】西風") \
  X(CloudWindKt,     CloudWind, Float, FW|FM|FP, 0, 200, 20, 0.1, "風速", "kt", "【提案】20 kt") \
  X(CloudShear,      CloudWind, Float, FW|FM|FP, 0, 1, 0.2, 0.01, "風切（雲塔傾斜）", "0～1", "網頁雲塔有風切亂數；【提案】") \
  X(CloudEvolution,  CloudWind, Float, FW|FM|FP, 0, 10, 1, 0.01, "雲的變化速度", "倍", "【提案】1＝真實時間") \
  X(CloudSeed,       CloudWind, Int,   FM, 0, 9999, 0, 1,       "雲的亂數種子", "", "回歸機位用固定種子（tools/regress-cams.json）") \
  /* ---------------- 雲的取樣品質（UE Volumetric Cloud 元件；不准用降畫質換效能） ---------------- */ \
  X(CloudViewSamples,  CloudQuality, Float, 0, 0.05, 32, 21.35, 0.05, "畫面取樣倍率", "倍", "ROG 對照拍攝：引擎步數＝96×本值、上限 2048；2 倍只有 192 步，是雲面保麗龍顆粒的主因。21.35＝用滿 2048 步，再高沒有作用") \
  X(CloudShadowSamples,CloudQuality, Float, FP, 0.05, 64, 25.6, 0.05,  "雲自身陰影取樣倍率", "倍", "【提案】UE 預設 1。雲端推測（約七成把握，未讀到 UE 5.9 原始碼）：往太陽的步數＝min(10 × 本值, r.VolumetricCloud.Shadow.ViewRaySampleMaxCount 256)；1 倍只有約 10 步走 50 km（每步 5 km）。25.6＝256 步、每步約 200 m（CloudShadowTracingKm 50 km）。ROG 要 A/B 1 對 25.6 並看 GPU 時間") \
  X(CloudShadowMapResolution, CloudQuality, Float, FP, 0.25, 8, 2, 0.05, "雲影圖解析度倍率", "倍", "【提案】UE 平行光 CloudShadowMapResolutionScale（預設 1＝1,024？未實測）；2＝2,048（DefaultEngine.ini ShadowMap.MaxResolution 2048 是上限）。網頁雲影圖 128×3 層（shadow.mapSize），UE 是地面／海面的雲影") \
  X(CloudShadowMapRaySamples, CloudQuality, Float, FP, 0.25, 16, 4, 0.05, "雲影圖取樣倍率", "倍", "【提案】UE 平行光 CloudShadowRaySampleCountScale（預設 1；上限 r.VolumetricCloud.ShadowMap.RaySampleMaxCount 256）。基本步數未實測：4 倍是假設基本約 64 步時剛好到 256") \
  X(CloudReflectionSamples, CloudQuality, Float, 0, 0.05, 8, 1, 0.05, "反射取樣倍率", "倍", "UE 預設 1") \
  X(CloudTracingMaxKm, CloudQuality, Float, 0, 1, 1000, 150, 1,  "最遠追蹤距離", "km", "ROG 對照拍攝：300 km 時每步太長，地平線高度會切出一條橫線，150 km 消失；網頁 maxRayDistance 300 km") \
  X(CloudTracingStartKm, CloudQuality, Float, 0, 1, 1000, 350, 1,"追蹤起點最遠距離", "km", "UE 預設 350 km") \
  X(CloudShadowTracingKm, CloudQuality, Float, FP, 1, 100, 50, 0.1, "雲陰影追蹤距離", "km", "UE 預設 15 km；【提案】50 km：雲塔厚 12 km，斜陽時往太陽方向要走 40～60 km 才穿出雲層（網頁雲影圖蓋到雲層頂）") \
  /* ---------------- 天氣 ---------------- */ \
  X(WeatherType,     Weather, Enum,  0, 0, 5, 0, 1,          "天氣", "", "網頁 clear／cloudy／storm（＋黃昏是時刻、不是天氣）；陰、雷雨、霧是新的") \
  X(WeatherTransitionSec, Weather, Float, 0, 0, 1800, 120, 1, "天氣轉換時間", "秒", "晴天樣貌換場 MOOD_BLEND 120 秒（網頁換天氣 30 秒）") \
  X(WeatherRain,     Weather, Float, FW|FP, 0, 1, 0, 0.01,   "雨量", "0～1", "【提案】雨的特效之後做（Niagara），目前只傳參數") \
  X(WeatherLightning,Weather, Float, FW|FP, 0, 60, 0, 0.1,   "閃電頻率", "次/分", "【提案】之後做") \
  /* ---------------- 海面 ---------------- */ \
  X(OceanWaveHeightM, Ocean, Float, FW|FM|FP, 0, 15, 1, 0.01, "浪高", "m", "【提案】") \
  X(OceanWaveLengthM, Ocean, Float, FW|FM|FP, 1, 500, 263, 0.1, "最長波的波長", "m", "網頁版最長波 263 m") \
  X(OceanWaveDir,    Ocean, Angle, FW|FM|FP, 0, 360, 270, 1,  "浪的方向（從哪裡來）", "°", "【提案】同風向") \
  X(OceanChoppiness, Ocean, Float, FW|FM|FP, 0, 2, 0.6, 0.01, "浪的尖銳度", "", "【提案】") \
  X(OceanRoughness,  Ocean, Float, FM|FP, 0, 1, 0.05, 0.001,  "海面粗糙度", "", "【提案】") \
  X(OceanFoam,       Ocean, Float, FW|FM|FP, 0, 1, 0.2, 0.01, "浪花", "0～1", "【提案】") \
  X(OceanDeepR,      Ocean, Float, FM, 0, 1, 0.0123, 0.0001,  "深水顏色 R", "線性", "網頁 Water waterColor #1d5682 的線性值（WorldView.ts）") \
  X(OceanDeepG,      Ocean, Float, FM, 0, 1, 0.0931, 0.0001,  "深水顏色 G", "線性", "同上") \
  X(OceanDeepB,      Ocean, Float, FM, 0, 1, 0.2232, 0.0001,  "深水顏色 B", "線性", "同上") \
  X(OceanReflection, Ocean, Float, FM, 0, 2, 1, 0.01,         "反光倍率", "倍", "") \
  X(OceanGrid,       Ocean, Bool,  FM, 0, 1, 1, 1,            "海平面網格", "開關", "預覽器網格（開）") \
  X(OceanGridFineKm, Ocean, Float, FM, 0.1, 10, 1, 0.1,       "細格線間距", "km", "1 km") \
  X(OceanGridCoarseKm, Ocean, Float, FM, 1, 100, 10, 1,       "粗格線間距", "km", "10 km") \
  /* ---------------- 曝光與調色（UE Post Process Volume） ---------------- */ \
  X(PostExposureMode, Post, Enum,  0, 0, 2, 2, 1,             "曝光模式", "", "0 自動（直方圖）、1 固定 EV100、2 網頁（固定，EV100＝log2(太陽照度÷1.7505÷12)＋log2(CloudExposure)，網頁 EXPOSURE 10×exp，見 AzrWebSky.h）") \
  X(PostExposureBias, Post, Float, 0, -10, 10, 0, 0.05,       "曝光補償", "EV", "網頁 exp 另有雲曝光倍率；UE 預設 0") \
  X(PostEVMin,       Post, Float, FP, -10, 20, -6, 0.1,       "自動曝光最低", "EV100", "【提案】夜晚月光約 −2～−3") \
  X(PostEVMax,       Post, Float, FP, -10, 20, 16, 0.1,       "自動曝光最高", "EV100", "【提案】晴天正午約 15") \
  X(PostManualEV,    Post, Float, FP, -10, 20, 14, 0.1,       "固定曝光", "EV100", "【提案】") \
  X(PostAdaptUp,     Post, Float, 0, 0.02, 20, 3, 0.01,       "變亮適應速度", "", "UE 預設 3") \
  X(PostAdaptDown,   Post, Float, 0, 0.02, 20, 1, 0.01,       "變暗適應速度", "", "UE 預設 1") \
  X(PostWebTonemap,  Post, Bool,  0, 0, 1, 1, 1,             "色調映射照網頁（PBR Neutral）", "開關", "網頁 ExposeToneEffect：Khronos PBR Neutral（0.76／0.15）→ sRGB；UE 用後製材質 M_AzrWebTonemap 取代 UE 的色調映射（Bloom、調色、白平衡在取代後不作用）。關＝UE 的 Filmic") \
  X(PostBloom,       Post, Float, 0, 0, 8, 0, 0.005,          "Bloom 強度", "", "網頁沒有 bloom → 0（UE 預設 0.675）") \
  X(PostBloomThreshold, Post, Float, 0, -1, 8, -1, 0.01,      "Bloom 門檻", "", "UE 預設 −1（不設門檻）") \
  X(PostLensFlare,   Post, Float, 0, 0, 8, 0, 0.01,           "鏡頭光暈強度", "", "網頁沒有鏡頭光暈 → 0（UE 預設 1）") \
  X(PostLensFlareThreshold, Post, Float, 0, 0, 64, 8, 0.1,    "鏡頭光暈門檻", "", "UE 預設 8") \
  X(PostVignette,    Post, Float, 0, 0, 1, 0, 0.01,           "暗角", "", "網頁沒有暗角 → 0（UE 預設 0.4）") \
  X(PostSaturation,  Post, Float, 0, 0, 2, 1, 0.01,           "飽和度", "倍", "UE 預設 1") \
  X(PostContrast,    Post, Float, 0, 0, 2, 1, 0.01,           "對比", "倍", "UE 預設 1") \
  X(PostGamma,       Post, Float, 0, 0.2, 3, 1, 0.01,         "Gamma", "", "UE 預設 1") \
  X(PostGain,        Post, Float, 0, 0, 3, 1, 0.01,           "增益", "倍", "UE 預設 1") \
  X(PostFilmGrain,   Post, Float, 0, 0, 1, 0, 0.01,           "底片顆粒", "", "UE 預設 0")
// clang-format on
