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
  X(TimeRate,        Time, Float, 0,  0, 3600, 0, 1,          "時間流速", "倍", "預覽器 0（時間停住）；遊戲裡 8 倍（導演 12-27：約真實世界的 6～10 倍）") \
  X(TimeLatitude,    Time, Float, 0,  -90, 90, 25.03, 0.01,   "緯度", "°", "北台灣（設計文件）；網頁太陽模型用 24°") \
  X(TimeLongitude,   Time, Float, 0,  -180, 180, 121.56, 0.01,"經度", "°", "北台灣（設計文件）") \
  X(TimeUtcOffset,   Time, Float, 0,  -12, 14, 8, 0.5,        "時區", "UTC+時", "台灣 UTC+8") \
  /* ---------------- 光照（太陽、月亮） ---------------- */ \
  X(SunIntensity,    Light, Float, FP, 0, 200000, 120000, 100, "太陽照度（大氣頂）", "lux", "網頁不是物理單位（曝光 10 的相對值）；【提案】UE 物理單位") \
  X(SunWeatherScale, Light, Float, FW, 0, 2, 1, 0.01,       "太陽強度倍率（天氣）", "倍", "晴天樣貌 sunK（預設 1）") \
  X(SunDiskAngle,    Light, Float, 0,  0, 5, 1.6071, 0.01,  "太陽視直徑", "°", "網頁 aerial.sunAngularRadius＝0.004675×3（半徑，弧度）→ 直徑 1.6071°（40.7 版放大三倍；亮度兩邊都是總照度不變）。UE 這個值同時決定陰影的柔邊寬度") \
  X(SunDiskBrightness, Light, Float, FP, 0, 1, 1, 0.005, "太陽圓盤亮度倍率", "倍", "【提案】1＝原樣；只改看得到的圓盤，不改照明。圓盤比天空亮一千倍以上，雲透 1% 也還是全白；調低後薄雲處才會變暗、變柔") \
  X(SunWebColor,     Light, Bool,  0,  0, 1, 1, 1,          "日光顏色用網頁的大氣頂光譜", "開關", "開＝顏色 (1, 0.8939, 0.8777)（three-atmosphere solar_irradiance×SUN_SPECTRAL_RADIANCE_TO_LUMINANCE）、不用色溫；強度÷0.9153（亮度不變）。關＝用下面的日光色溫") \
  X(SunCloudShadowStrength, Light, Float, FW, 0, 1, 0.78, 0.01, "地面／海面雲影濃度", "0～1", "CS_K（WorldView.ts：晴 0.78、多雲 0.4、雨 0.2；沒列的天氣 0.6）× 太陽高度 smoothstep(0.07, 0.3, sin 仰角)（linear.ts cloudShadow）→ UE CloudShadowOnSurfaceStrength") \
  X(SunCloudShadowOnAtmosphere, Light, Float, FW, 0, 1, 0, 0.01, "雲影投在大氣（光束）", "0～1", "網頁 lightShafts 關（applyQuality）→ 0；UE 預設 1") \
  X(SunCastCloudShadow, Light, Bool, 0, 0, 1, 1, 1,         "雲影", "開關", "網頁 SHADOW_DIR.on＝開") \
  X(SunManual,       Light, Bool,  0,  0, 1, 0, 1,          "手動太陽位置", "開關", "網頁沒有；關＝依日期時刻經緯度計算") \
  X(SunManualAzimuth,  Light, Angle, 0, 0, 360, 180, 0.1,   "手動太陽方位角", "°", "0＝北、90＝東") \
  X(SunManualElevation,Light, Float, 0, -20, 90, 45, 0.1,   "手動太陽仰角", "°", "") \
  X(MoonIntensity,   Light, Float, FP, 0, 2, 0.3, 0.01,     "月光照度（滿月）", "lux", "網頁 MOON_LIGHT.k 0.1 是相對值；【提案】真實滿月約 0.1～0.3 lux，乘上受光比例") \
  X(MoonDiskAngle,   Light, Float, 0,  0, 5, 0.52, 0.01,    "月亮視直徑", "°", "真實約 0.52°") \
  X(MoonDiskBrightness, Light, Float, FP, 0, 20, 1, 0.01,   "月盤亮度倍率", "倍", "【提案】UE AtmosphereSunDiskColorScale") \
  X(MoonWebSchedule, Light, Bool,  0,  0, 1, 1, 1,          "月亮照網頁（位置、亮度、顏色）", "開關", "第七輪：開＝月亮位置＝太陽 11.1 小時後的位置（網頁 uNightMoon＝solarLighting(時刻＋11.1)，整夜都在、不分月相），月光照地面、照雲照網頁的倍率（MoonWebGround、MoonWebCloud），月光顏色 (0.55, 0.68, 1.0)，月光不進 UE 大氣（不把夜空照亮，月盤由夜空球畫）；關＝真實月亮（星曆、月相 × MoonIntensity、色溫 MoonTemperature、進 UE 大氣）＝第六輪") \
  X(MoonWebGround,   Light, Float, 0,  0, 2, 0.24, 0.01,    "月光照地面（網頁倍率）", "倍", "網頁 MOON_GROUND 0.24（WorldView.ts:72）＝白天直射光（晴天 sunIntensity 1.78）的 0.24 倍 × 月光權重（太陽 −6°～−12°、月亮高度、陰雨 ×(1−0.8×PostWebStorm)，skyLight.ts moonLight）。換成 UE 照度【提案】：× UE 太陽在 25° 的地面照度（azrw::WebMoonGroundLux），太陽 120,000 lux 時約 9,000 lux（真實滿月 0.1～0.3 lux；網頁曝光固定，月光要這麼亮畫面才和網頁一樣）") \
  X(MoonWebCloud,    Light, Float, 0,  0, 4, 0.1, 0.01,     "月光照雲（網頁倍率）", "倍", "網頁 MOON_LIGHT.k 0.1（VolumetricSky.ts:138，上限 4）：雲的月光 uMoonCol＝(0.70, 0.84, 1.15) × k × 權重，UE＝× 太陽照度 ÷ 1.7505（azrw::WebMoonCloudColor）；只在 MoonWebSchedule 開時用（關＝UE 的月光照雲）") \
  X(MoonCloudShadow, Light, Enum,  FM|FP, 0, 1, 1, 1,       "月光的雲影（地面、海面）", "", "第八輪：網頁 45.24 版夜裡雲影沿月亮方向投影（WorldView.ts:2296 csDir＝月亮、csK＝月光權重 k；linear.ts cloudShadow：1 − CS_K×csK×smoothstep(0.07, 0.3, 月亮 sin 仰角)×(1 − e^(−光學深度))）。UE 的雲影圖只給大氣光源，網頁的月光不進大氣（MoonWebSchedule）→ 改用月光的 Light Function 材質 M_AzrMoonCloudShadow（AzrCloud.ush AzrCloud_UE_MoonShadow：地面點往月亮走 16 步、只取天氣圖粗密度×密度剖面，【提案】網頁是完整介質的雲影圖）。0＝第七輪（沒有月光雲影）；1＝開。MoonWebSchedule 關時不作用。【提案】預設開，ROG 未實測") \
  /* ---------------- 色溫 ---------------- */ \
  X(SunTemperature,  ColorTemp, Float, FP, 1700, 12000, 6500, 10, "日光色溫", "K", "【提案】6500 K＝中性白，日出日落的紅化交給 UE 大氣（網頁 sunTransmit 也是由大氣算）") \
  X(MoonTemperature, ColorTemp, Float, FP, 1700, 12000, 4500, 10, "月光色溫", "K", "【提案】") \
  X(PostWhiteTemp,   ColorTemp, Float, 0,  1500, 15000, 6500, 10, "白平衡色溫", "K", "UE 預設 6500 K；網頁沒有白平衡") \
  X(PostWhiteTint,   ColorTemp, Float, 0,  -1, 1, 0, 0.01,       "白平衡色調（綠↔洋紅）", "", "UE 預設 0") \
  /* ---------------- 打光 ---------------- */ \
  X(SkyLightIntensity, Fill, Float, 0, 0, 10, 1, 0.01,      "天光強度", "倍", "UE 預設 1（即時擷取天空）") \
  X(SkyIslandBacklit,   Fill, Float, FM|FP, 0, 1, 0, 0.01,     "逆光的島壓暗", "0～1", "【提案】0＝原樣；1＝太陽低於約 17 度時，島的背光面和岸邊沙石壓到約三成") \
  X(SkyIslandFill,      Fill, Float, FM|FP, 0, 1, 0, 0.01,     "白天島背光坡的補光", "0～1", "【提案】0＝原樣；1＝太陽高於 18 度時背光坡補天光與海面反光，12 度以下完全不作用") \
  X(SkyLightCaptureClouds, Fill, Bool, FP, 0, 1, 1, 1,       "天光擷取包含雲", "開關", "【提案】開（UE 預設，2026-12-22 第四輪改回）：雲的天光已改走網頁天光表（CloudSkyIrradiance 1，不讀 UE 天光），開關不影響雲的光照；開＝海面、地面的天光與反射裡有雲（海面看得到雲的倒影、陰雨天地面被雲擋暗；網頁沒有這兩項＝只會更好）。關＝第三輪的做法（天光是沒有雲的大氣，海面沒有雲的倒影）") \
  X(SkyLightCubemapRes, Fill, Int, 0, 0, 2048, 0, 32,        "天光擷取解析度", "px", "第五輪 ROG A/B 用（海面倒影的網點紋）：0＝不改（UE 天光元件的 CubemapResolution 預設）；其他值＝每面的像素數（要 2 的次方，例如 128、256、512），改了會重新擷取。網頁沒有（網頁海面不反射雲）") \
  X(SkyLightCaptureTimeSlice, Fill, Enum, 0, 0, 2, 0, 1,    "天光即時擷取分格做", "", "第五輪 ROG A/B 用：r.SkyLight.RealTimeReflectionCapture.TimeSlice。0＝不改（UE 預設）、1＝關（每格整張重拍）、2＝開；離開 0 時還原成原本的值") \
  X(SunIndirect,     Fill, Float, 0,  0, 10, 1, 0.01,       "日光間接光倍率", "倍", "UE 預設 1") \
  X(SunSpecular,     Fill, Float, 0,  0, 5, 1, 0.01,        "日光高光倍率", "倍", "UE 預設 1") \
  X(SunVolumetricScatter, Fill, Float, 0, 0, 100, 1, 0.01,   "日光體積霧散射", "倍", "UE 預設 1") \
  X(SunCloudLight,   Fill, Float, FW, 0, 4, 1, 0.01,        "雲受日光倍率", "倍", "cloudSun（晴 1、多雲 0.72、雨 0.5）") \
  X(SkyGroundNightAmbient, Fill, Float, FP, 0, 4, 1, 0.01, "網頁夜間環境光（島）", "倍", "第八輪：網頁地形整夜有 HemisphereLight 環境光（skyLight.ts sceneLights：強度 lerp(NIGHT_AMBIENT 0.36, 天氣 ambient, ambDay)×AMB_K 0.8×π，顏色往 NIGHT_TINT 深藍混），UE 夜裡只有很弱的天光擷取 → 島在月光開始前（18:24、18:48、05:42）幾乎全黑。UE 做法：島材質 Emissive 加「網頁天光 ×（1 − ambDay）× 本值」（azrw::WebGroundAmbientLux，白天 ambDay＝1 → 0，太陽 8° 以上和第七輪相同；天光的白天那一份交給 UE 天光擷取【提案】）。換成 UE 照度和月光同一套（÷ 網頁日光 1.78×1.2×π×0.9134 × UE 太陽 25° 的地面照度）。0＝第七輪") \
  /* ---------------- 大氣（UE Sky Atmosphere） ---------------- */ \
  X(SkyRayleighScale,  Atmos, Float, 0,  0, 0.2, 0.0331, 0.0001, "瑞利散射", "1/km", "ATM_RAY 藍 33.1e-3／km（與 UE 預設相同）") \
  X(SkyRayleighHeight, Atmos, Float, 0, 0.1, 20, 8, 0.1,     "瑞利高度尺度", "km", "8 km") \
  X(SkyHaze,         Atmos, Float, FW, 0, 5, 0.4, 0.01,      "霾（米氏散射）", "網頁單位", "haze（晴 0.4、多雲 0.6、雨 0.7）；0.4 ＝ UE 預設米氏 0.003996＋吸收 0.000444（＝網頁 ATM_MIE 消光 4.44e-3／km）。網頁的 haze 只進薄霧（takram hazeDensityScale＝3e-5×haze），大氣米氏固定：霧照網頁算（FogFromWebHaze）時 UE 也只拿它算霧、米氏固定；關掉時米氏×haze/0.4【提案】") \
  X(SkyMieAnisotropy, Atmos, Float, 0, 0, 0.999, 0.8, 0.001, "米氏前向散射", "", "UE 預設 0.8") \
  X(SkyMieHeight,    Atmos, Float, 0,  0.1, 20, 1.2, 0.1,    "米氏高度尺度", "km", "1.2 km") \
  X(SkyOzone,        Atmos, Float, 0,  0, 0.01, 0.001881, 0.00001, "臭氧吸收", "1/km", "ATM_OZ 綠 1.881e-3／km（與 UE 預設相同）") \
  X(SkyAtmosphereHeight, Atmos, Float, 0, 1, 200, 60, 1,     "大氣厚度", "km", "6420−6360＝60 km") \
  X(SkyMultiScatter, Atmos, Float, 0,   0, 2, 1, 0.01,        "多重散射", "倍", "UE 預設 1") \
  X(SkyDuskGlow, Atmos, Float, 0, 0, 1, 0, 0.01, "日落濃橘範圍", "0～1", "【提案】0＝關；太陽 2 度以下全開、6 度收掉；日落 08 用 1") \
  X(SkyAerial,       Atmos, Float, FW, 0, 3, 0.28, 0.01,     "遠景大氣透視", "倍", "aerial（晴 0.28、多雲 0.42、雨 0.6）＝網頁單位。導演程式換算 UE AerialPerspectiveViewDistanceScale＝值×0.85（網頁 aerialGain＝aerial×0.85，一階相同；推導見 README）【提案，未實測，要並排校正】") \
  X(SkyAerialMode,   Atmos, Enum,  FP, 0, 2, 2, 1,         "雲的大氣透視做法", "", "網頁：雲吃整份大氣透視（clouds.frag applyAerialPerspective，不乘 aerialGain），場景只吃 aerial×0.85（VolumetricSky.ts:644、1887；晴 0.238）。UE 的 AerialPerspectiveViewDistanceScale 整個畫面共用：0＝第三輪（雲與場景都 aerial×0.85，雲的大氣透視比網頁少）；1＝模式 A（全畫面 1：雲＝網頁，場景比網頁濃，材質無法扣回）；2＝模式 B【提案】（全畫面 aerial×0.85＝場景照網頁，雲材質自己補上 s·d→d 那一段，見 AzrCloud.ush AzrCloud_UE_AerialSeg；材質接不上大氣透視節點時等於 0）") \
  X(SkyDistHaze,     Atmos, Bool,  0, 0, 1, 1, 1,           "遠景薄霧（場景）", "開關", "網頁 DIST_HAZE（VolumetricSky.ts:57–82，第 45.28 版）：k 11.4×haze/0.4、最多 37.5%、飽和度 ×1.9、亮度往天空抬 45%，顏色＝同方位地平線上 2° 的天空色；只畫在海面與島（不畫雲）。UE 做法見 ue/Shaders/AzrHaze.ush（光學厚度用平面大氣解析積分、天空色用 UE 大氣的天空亮度節點，近似見該檔）") \
  X(SkyNightDome,    Atmos, Bool,  0, 0, 1, 1, 1,           "網頁夜空", "開關", "第七輪：網頁 NightSky.ts renderNightSky（夜空漸層、星星、銀河照片、月盤與月暈）照網頁的方式蓋在天空上：天空＝mix(UE 物理天空, 夜空, 夜晚程度)，夜晚程度＝1 − ease((sin 太陽仰角＋0.15)/0.49)（太陽 19.8° 以下開始）。UE 做法：鏡頭外 20,000 km 的夜空球（Is Sky 材質 M_AzrNightSky，ue/Shaders/AzrNight.ush），夜晚程度 0 時隱藏（白天和第六輪相同）；關＝UE 物理天空（夜晚幾乎全黑）") \
  X(SkyHorizonCumulus, Atmos, Float, FW|FM|FP, 0, 1, 0, 0.01, "海平線遠方積雲", "0～1", "【提案】0＝關；60 km 以外的一整圈積雲畫在天空球上，雲底一路接到海平線（AzrHorizon.ush、T_AzrHorizon）。給雲塔場景用；元件天空用 CloudRealKitFar，那個開著時這個自動不畫") \
  X(SkyHorizonHaze,  Atmos, Float, FW|FM|FP, 0, 5, 1, 0.05,  "遠方積雲的霧", "倍", "【提案】1＝平常；2～3＝底部整個化進貼海的霧（照片 25、28）") \
  X(SkyNightLate,    Atmos, Float, FW|FM, 0, 1, 0, 0.01,    "夜空晚一點才蓋上", "0～1", "【提案】0＝照網頁（太陽 20 度就開始混進夜空、0 度已 78%）；1＝太陽 -5 度才開始、-11 度蓋滿，中間全是物理天空，也不加畫上去的餘暉") \
  X(SkyNightFine,    Atmos, Float, FW|FM, 0, 1, 0, 0.01,    "星星改成細點", "0～1", "【提案】0＝照網頁的星星（近看又大又亮，像下雪）；1＝每顆一兩個像素，暗的多、亮的少，月亮附近看不到") \
  X(SkyNightStars,   Atmos, Float, FW, 0, 1, 1, 0.01,       "星星清晰度", "0～1", "網頁 uNightClarity.x（WorldView.ts:2277）：晴 1、多雲 0.24、雨 0；× 暮光 smoothstep(太陽 −3°～−8°)。陰 0、雷雨 0、霧 0.24 是【提案】（網頁沒有這三種天氣）") \
  X(SkyNightGalaxy,  Atmos, Float, FW, 0, 1, 1, 0.01,       "銀河清晰度", "0～1", "網頁 uNightClarity.y：晴 1、多雲 0、雨 0；× 暮光 smoothstep(太陽 −12°～−18°)。陰、雷雨、霧 0 是【提案】") \
  X(SkyHazeMode,     Atmos, Enum,  0, 0, 1, 0, 1,          "takram 薄霧的做法", "", "網頁 takram approximateHaze（clouds.frag:654、合成 994：mix(color, haze.rgb, haze.a)，haze.rgb 已乘 a → 加上去的光是 a²）。0＝UE 高度霧（FogFromWebHaze，第四輪；加上去的光是 a）；1＝後製材質 M_AzrWebHaze 照網頁算（AzrHaze.ush AzrHaze_UE_TakramPost，UE 高度霧濃度設 0）。第五輪 ROG 實拍：1 讀不到雲的距離，會把海面遠處的霧蓋在雲上、在地平線切出橫線 → 預設 0；高空的淡褐線改由網頁的密度門檻（WebHazeCutoff）解決") \
  X(SkyAerialLinearFix, Atmos, Bool, FM|FP, 0, 1, 0, 1,     "場景大氣透視照網頁的線性混合", "開關", "網頁場景：L·mix(1, T, g)＋S·g（VolumetricSky.ts:644，g＝aerial×0.85）；UE：L·T^s＋S(s)。開＝海面、島材質補償成網頁的式子（AzrHaze.ush AzrHaze_UE_MulFix／AddFix；海水本體的顏色乘不到）。【提案】預設關，等 ROG 確認") \
  X(SkySpectralFix,  Atmos, Bool,  FP, 0, 1, 1, 1,           "天空散射光照網頁的光譜換算", "開關", "網頁天空與大氣透視的散射光乘 SKY_SPECTRAL_RADIANCE_TO_LUMINANCE、日光乘 SUN_…（three-atmosphere runtime.glsl:424、flatWorld.ts:214）；UE 只有日光色 → 網頁÷UE＝(1.1703, 1.0193, 0.9825)（AzrWebSky.h WebSkySpectralFactor）。開＝SkyAndAerialPerspectiveLuminanceFactor 乘這個（天空、大氣透視、薄霧的天空色一起變）；關＝第五輪。第六輪數值重現（tools/ue/sea_colour_check.py）：黑海偏青綠主要就是這一項。【提案】預設開，ROG 未實測") \
  X(SkyHazeDebug,    Atmos, Enum,  FM, 0, 1, 0, 1,           "薄霧診斷", "", "0＝正常；1＝海面、島整片改畫「薄霧用的天空色」（UE Sky Atmosphere View Luminance 節點往地平線上 2° 取樣，Emissive 扣掉 UE 之後會加的大氣透視，畫面上＝節點值）。和同一張圖地平線上 2° 的天空比：一樣＝節點的方向與單位對；偏暗很多＝節點值有預曝光或單位不同。第六輪 ROG 對照用") \
  X(SkyHazeSkySource, Atmos, Enum, FM|FP, 0, 1, 1, 1,       "薄霧的天空色來源", "", "第八輪：網頁 DIST_HAZE 的 hzC＝FlatSkyRadiance(鏡頭高度, 地平線上 2.005°)（球面 Bruneton 查表、米氏從 scattering.a 外插，three-atmosphere 執行時的預設）。0＝UE Sky Atmosphere View Luminance 節點（第七輪；ROG 第七輪 SkyHazeDebug：節點值 (237,239,224) 偏黃、網頁天空 (231,244,253) 偏藍）；1＝網頁查表（tools/ue/sky_horizon_check.py 從 assets/*.bin 算好的表 AzrWebSkyHazeTable.inc，導演程式依鏡頭高度、太陽仰角每格算 9 個方位放 MPC SkyHazeWeb0～8，材質依方位內插）。【提案】預設 1，ROG 未實測") \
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
  X(FogVolumetricAlbedo, Fog, Float, FW, 0, 1, 1, 0.01,       "體積霧反照率", "", "UE 預設白") \
  X(FogVolumetricExtinction, Fog, Float, FW, 0, 10, 1, 0.01, "體積霧消光倍率", "倍", "UE 預設 1") \
  X(FogVolumetricDistance, Fog, Float, FW, 1000, 50000, 6000, 100, "體積霧範圍", "m", "UE 預設 6000 m") \
  X(FogScatterDistribution, Fog, Float, FW, 0, 0.9, 0.2, 0.01, "體積霧散射方向性", "", "UE 預設 0.2") \
  X(FogSkyCutoffKm,  Fog, Float, FW|FP, 0, 20000, 0, 100,       "霧不畫在比這更遠的地方（天空）", "km", "第八輪 A/B：UE 高度霧 FogCutoffDistance（屬性名稱照 UE 5.x，5.9 未實測）。0＝不設（UE 預設：天空像素也吃霧）；例如 15000＝天空不吃霧、海面（最遠 14,142 km）照吃。網頁的 takram 薄霧畫在天空上是 a²（clouds.frag:994），UE 高度霧是 a；ROG 第七輪「關雲」對照時網頁沒有薄霧、UE 的霧還在，這個開關拿來拆") \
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
  X(CloudSkyIrradiance, Cloud, Enum, FM|FP, 0, 2, 1, 1,      "雲受的天光來源", "", "0＝UE 天光（Sky Light 球諧往正上方的漫射，每一步都一樣）；1＝網頁算式（three-atmosphere 天光照度表 irradiance.bin 依每一步的高度內插，網頁 accurateSunSkyLight 開＝每一步查表，VolumetricSky.ts PERF_BASE）；2＝takram 省略版（只算雲層底與頂兩點、中間線性內插，網頁沒用）。【提案】預設 1。開關 CloudWebAmbient 關掉時不作用") \
  X(CloudDetailDither, Cloud, Bool, FM|FP, 0, 1, 1, 1,       "細節侵蝕分界每像素抖動", "開關", "網頁 takram 的 jitter 是每像素 STBN（clouds.frag getSTBN），細節侵蝕在約 41～183 km 之間逐像素漸少；UE 原本固定 0.5，約 100 km 切出一圈硬邊（遠雲橫線）。開＝每像素每格的 interleaved gradient noise【提案】；關＝固定 0.5（舊做法）") \
  X(CloudSkipEmptyLayers, Cloud, Bool, FM|FP, 0, 1, 1, 1,   "濃度 0 的層不取樣（O1）", "開關", "【提案】開：高積雲量／卷雲量（或雲密度）0 的層不取樣，結果逐位元相同（tools/ue/cloud_parity_test O1 段落），晴天主材質要算的點少約三成；關＝第三輪（每層都取樣），A/B 量顯示卡時間用") \
  X(CloudMoonMarch,  Cloud, Enum,  FM|FP, 0, 2, 2, 1,        "月光照雲的光學深度", "", "網頁（VolumetricSky.ts 第 45.20 版）每一步往月亮走 3 步（takram marchOpticalDepth，每步完整介質）。0＝一律 0.5（takram 步數 0 時的固定值，最省）；1＝往月亮 3 步、只取天氣圖粗密度（不取 3D 雜訊）；2＝往月亮 3 步完整介質＝網頁，預設（ROG 第七輪 22:00 晴 10,000 ft：整格 0＝39.4、1＝47.9、2＝49.1 ms，非獨占量測，參考）") \
  X(CloudPreciseNearKm, Cloud, Float, FM|FP, 0, 50, 4, 0.5, "近處天氣圖全精度距離", "km", "【提案】GPU 過濾天氣圖的精度只有 1/256 格，模糊層 1 格 4～9 km → 每階 17～35 m，近看是直條紋。這個距離以內改用全精度內插；0＝關（舊做法）") \
  X(CloudTopEarlyOut, Cloud, Bool, FM|FP, 0, 1, 1, 1,       "雲頂以上提早結束（E1）", "開關", "【提案】開：沒有雲塔（towerSel＝0）而且高度比例在雲頂上界（單調區間推理，見 AzrCloud.ush）以上時，主雲層一定是 0，保守密度不算完整天氣。tools/ue/cloud_parity_test E1 段落：所有預設天氣＋隨機參數，跳過的點完整計算都是 0、材質輸出逐位元相同；關＝第四輪") \
  X(CloudDebugNoiseSwap, Cloud, Bool, FM, 0, 1, 0, 1,        "診斷：3D 雜訊換軸（pos.xzy）", "開關", "診斷進雲直條紋用（ue/docs/rog-round4-ab.md）：開＝3D 雜訊的北與上對調；條紋跟著轉＝雜訊造成。平常關") \
  X(CloudDebugWeatherOnly, Cloud, Bool, FM, 0, 1, 0, 1,      "診斷：只用天氣圖粗密度", "開關", "診斷進雲直條紋用：開＝消光只用主雲層粗密度（保守密度讀回 CD.y，不經 3D 雜訊）；條紋還在＝天氣圖或引擎的步進造成。平常關") \
  X(CloudMsContribution, Cloud, Float, FM|FP, 0, 1, 0.53, 0.001, "多重散射：每階貢獻", "", "【提案】網頁 8 階（各階 ×0.5）的能量曲線用 UE 3 項擬合，照 UE 5.9 VolumetricCloud.usf 的實際算式（第 2 個額外階是 C³、O³；每步積分用該階變小的消光），每步光學厚度 1 時加權 RMS 5%（tools/ue/cloud_ms_fit.py 的 C）。舊值 0.46／0.244 是用 C²、O² 擬合的，在引擎實際算式下誤差約 52%") \
  X(CloudMsOcclusion, Cloud, Float, FM|FP, 0, 1, 0.386, 0.001, "多重散射：每階遮蔽", "", "【提案】同上擬合；舊值 0.244") \
  X(CloudMsEccentricity, Cloud, Float, FM, 0, 1, 0.5, 0.01,  "多重散射：每階相位衰減", "", "網頁 phase attenuation 0.5（clouds.frag approximateMultipleScattering）") \
  /* ---------------- 高積雲與卷雲 ---------------- */ \
  X(CloudAltoAmount, CloudHigh, Float, FW|FM, 0, 3, 0, 0.01, "高積雲量", "倍", "alto（v2 晴天關 0、多雲 0.7、雨 0）") \
  X(CloudAltoBaseFt, CloudHigh, Float, FW|FM, 5000, 45000, 20900, 10, "高積雲底", "ft", "一般雲頂＋1,500 m（晴 16,000 ft → 約 20,900 ft）") \
  X(CloudAltoThickFt,CloudHigh, Float, FW|FM, 100, 10000, 3280, 10, "高積雲厚度", "ft", "ALTO_H_V2 1,000 m") \
  X(CloudCirrusAmount, CloudHigh, Float, FW|FM, 0, 10, 1, 0.01, "卷雲量", "倍", "cirrus（預設 1、雨 0.5、晴天薄紗樣貌 8）") \
  X(CloudCirrusBaseFt, CloudHigh, Float, FW|FM, 10000, 70000, 50200, 10, "卷雲高度", "ft", "雲塔最高＋2,500 m（42,000 ft → 約 50,200 ft）") \
  X(CloudCirrusThickFt,CloudHigh, Float, FW|FM, 100, 10000, 2300, 10, "卷雲厚度", "ft", "700 m") \
  X(CloudCirrusSparsity, CloudHigh, Float, FW|FM, 0.2, 5, 2.2, 0.01, "卷雲稀疏度", "", "cirrusExp 2.2") \
  /* ---------------- 寫實雲（CloudLook 1；寫進 MPC_AzrCloudArt，名稱＝去掉 CloudReal；全部【提案】） ---------------- */ \
  X(CloudLook, CloudReal, Enum, FP, 0, 1, 0, 1, "雲與光的外觀", "", "0＝網頁雲、1＝寫實雲與光柱（遊戲預設，見 GameDefaults）。切換時重套目前天氣的整組數值") \
  X(CloudRealMapKm, CloudReal, Float, FW|FP, 5, 200, 40, 1, "雲團分布圖一個週期", "km", "【提案】") \
  X(CloudRealSlopeKm, CloudReal, Float, FW|FP, 0.02, 2, 0.18, 0.01, "雲團邊坡（大＝小而陡）", "每 km", "【提案】") \
  X(CloudRealCone, CloudReal, Float, FW|FP, 0, 4, 2, 0.01, "圓頂高寬比（大＝同樣寬的雲長得高）", "倍", "【提案】") \
  X(CloudRealCoverK, CloudReal, Float, FW|FP, 0, 3, 1.35, 0.01, "雲量倍率", "倍", "【提案】") \
  X(CloudRealGapK, CloudReal, Float, FW|FP, 0, 1, 0.9, 0.01, "大尺度疏密", "0～1", "【提案】") \
  X(CloudRealTopVar, CloudReal, Float, FW|FP, 0, 1, 0.7, 0.01, "雲頂高低差", "0～1", "【提案】") \
  X(CloudRealTowerK, CloudReal, Float, FW|FP, 0, 1, 0.3, 0.01, "長成雲塔的比例", "0～1", "【提案】") \
  X(CloudRealTowerH, CloudReal, Float, FW|FP, 0, 1, 0.5, 0.01, "雲塔長到幾成高", "0～1", "【提案】") \
  X(CloudRealBaseRelief, CloudReal, Float, FW|FP, 0, 2000, 250, 10, "雲底起伏", "m", "【提案】") \
  X(CloudRealDeck, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "整片雲層（陰、雨）", "0～1", "【提案】") \
  X(CloudRealLump, CloudReal, Float, FW|FP, 0, 3, 0.2, 0.01, "大泡泡挖深", "倍", "【提案】") \
  X(CloudRealBillow, CloudReal, Float, FW|FP, 0, 6, 1.6, 0.05, "中泡泡挖深", "倍", "【提案】") \
  X(CloudRealFine, CloudReal, Float, FW|FP, 0, 6, 3, 0.05, "小泡泡挖深", "倍", "【提案】") \
  X(CloudRealDens, CloudReal, Float, FW|FP, 0.001, 0.3, 0.05, 0.001, "內部消光", "1/m", "【提案】") \
  X(CloudRealSoftTopM, CloudReal, Float, FW|FP, 5, 1000, 60, 5, "受光面邊緣厚度", "m", "【提案】") \
  X(CloudRealSoftBaseM, CloudReal, Float, FW|FP, 5, 2000, 90, 5, "雲底邊緣厚度", "m", "【提案】") \
  X(CloudRealWispM, CloudReal, Float, FW|FP, 0, 1000, 150, 5, "絲狀拉扯", "m", "【提案】") \
  X(CloudRealNearM, CloudReal, Float, FW|FP, 0, 8000, 2500, 10, "貼近鏡頭時化開的距離", "m", "【提案】") \
  X(CloudRealCavity, CloudReal, Float, FW|FP, 0, 3, 0.8, 0.01, "泡泡之間的溝變暗", "倍", "【提案】") \
  X(CloudRealAmbient, CloudReal, Float, FW|FP, 0, 4, 1.1, 0.01, "天光倍率", "倍", "【提案】") \
  X(CloudRealAmbDepthM, CloudReal, Float, FW|FP, 10, 3000, 400, 10, "天光往內衰減深度", "m", "【提案】") \
  X(CloudRealAmbFloor, CloudReal, Float, FW|FP, 0, 1, 0.45, 0.01, "最深處剩多少天光", "0～1", "【提案】") \
  X(CloudRealBounce, CloudReal, Float, FW|FP, 0, 4, 1, 0.01, "海面反光", "倍", "【提案】") \
  X(CloudRealGrey, CloudReal, Float, FW|FP, -1, 1, 0.25, 0.01, "天光去藍", "0～1", "【提案】") \
  X(CloudRealStratAmt, CloudReal, Float, FW|FP, 0, 1, 0.35, 0.01, "高處長條雲：量", "0～1", "【提案】") \
  X(CloudRealStratThickM, CloudReal, Float, FW|FP, 50, 3000, 500, 10, "高處長條雲：厚度", "m", "【提案】") \
  X(CloudRealStratStretch, CloudReal, Float, FW|FP, 1, 10, 3, 0.1, "高處長條雲：拉長", "倍", "【提案】") \
  X(CloudRealCirAmt, CloudReal, Float, FW|FP, 0, 1, 0.42, 0.01, "卷雲量", "0～1", "【提案】") \
  X(CloudRealRainExt, CloudReal, Float, FW|FP, 0, 0.01, 0.0009, 0.0001, "雨幕濃度", "1/m", "【提案】") \
  X(CloudRealRainSlant, CloudReal, Float, FW|FP, 0, 2, 0.35, 0.01, "雨幕傾斜", "m/m", "【提案】") \
  X(CloudRealCeil, CloudReal, Float, FW|FP, 0, 1.5, 0, 0.01, "有破洞的薄雲頂（光柱）", "倍", "【提案】") \
  X(CloudRealLesKm, CloudReal, Float, FW|FP, 0, 80, 0, 0.1, "物理算出來的雲：一個週期（0＝不用）", "km", "【提案】") \
  X(CloudRealLesGrow, CloudReal, Float, FW|FP, -400, 400, 0, 1, "物理雲：整體長胖", "m", "【提案】") \
  X(CloudRealLesThin, CloudReal, Float, FW|FP, 0, 1, 0.1, 0.01, "物理雲：薄的地方剩多少濃度", "0～1", "【提案】") \
  X(CloudRealLesOffN, CloudReal, Float, FW|FP, -40, 40, 0, 0.1, "物理雲：整片往北移", "km", "【提案】") \
  X(CloudRealLesOffE, CloudReal, Float, FW|FP, -40, 40, 0, 0.1, "物理雲：整片往東移", "km", "【提案】") \
  X(CloudRealLesZ, CloudReal, Float, FW|FP, 0.2, 2, 1, 0.01, "物理雲：壓扁（高度倍率）", "倍", "【提案】") \
  X(CloudRealLesLean, CloudReal, Float, FW|FP, -4, 4, 0, 0.01, "物理雲：越高越往下風偏", "m/m", "【提案】") \
  X(CloudRealLesMix, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "物理雲：兩種大小、方向交錯（打散重複）", "0～1", "【提案】") \
  X(CloudRealSky, CloudReal, Float, FW|FP, 0, 4, 0, 1, "整片天空的布局圖（0＝不用；雲形：1＝一萬呎那套、2＝三萬呎、3＝低空、4＝照鏡頭高度換）", "0／1", "【提案】") \
  X(CloudRealSkyThick, CloudReal, Float, FW|FP, 0.1, 3, 1, 0.01, "布局圖：低雲厚度倍率", "倍", "【提案】") \
  X(CloudRealSkyMid, CloudReal, Float, FW|FP, 0, 3, 1, 0.01, "布局圖：中層薄幕濃度", "倍", "【提案】") \
  X(CloudRealSkyCir, CloudReal, Float, FW|FP, 0, 3, 1, 0.01, "布局圖：卷雲濃度", "倍", "【提案】") \
  X(CloudRealTorn, CloudReal, Float, FW|FP, 0, 1, 0.7, 0.01, "被風撕開的薄絮", "0～1", "【提案】") \
  X(CloudRealWarp, CloudReal, Float, FW|FP, 0, 0.1, 0, 0.001, "雲團外形扭曲", "圖的幾成", "【提案】") \
  X(CloudRealBaseVar, CloudReal, Float, FW|FP, 0, 4000, 0, 10, "每團雲的高低差", "m", "【提案】") \
  X(CloudRealUnderM, CloudReal, Float, FW|FP, 0, 3000, 0, 10, "雲底往下長的深度", "m", "【提案】") \
  X(CloudRealUnderRough, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "雲底的花椰菜", "0～1", "【提案】") \
  X(CloudRealBandK, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "大片聚集成帶狀", "0～1", "【提案】") \
  X(CloudRealPuff, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "雲邊的小碎雲", "0～1", "【提案】") \
  X(CloudRealVolKm, CloudReal, Float, FW|FP, 0, 200, 0, 1, "立體雲形一個週期（0＝舊雲形）", "km", "【提案】") \
  X(CloudRealVolZ, CloudReal, Float, FW|FP, 0.2, 4, 1, 0.01, "立體雲形高度倍率", "倍", "【提案】") \
  X(CloudRealVolGrow, CloudReal, Float, FW|FP, -600, 1000, 80, 10, "立體雲形長胖", "m", "【提案】") \
  X(CloudRealVol2, CloudReal, Float, FW|FP, -1000, 1000, -1000, 10, "第二層雲形（−1000＝沒有）", "m", "【提案】") \
  X(CloudRealMsContribution, CloudReal, Float, FW|FP, 0, 1, 0.6, 0.01, "多重散射：貢獻", "0～1", "【提案】") \
  X(CloudRealMsOcclusion, CloudReal, Float, FW|FP, 0, 1, 0.3, 0.01, "多重散射：遮蔽", "0～1", "【提案】") \
  X(CloudRealMsEccentricity, CloudReal, Float, FW|FP, 0, 1, 0.5, 0.01, "多重散射：方向性", "0～1", "【提案】") \
  X(CloudRealPhaseG, CloudReal, Float, FW|FP, -0.9, 0.95, 0.8, 0.01, "向光散射", "-1～1", "【提案】") \
  X(CloudRealPhaseG2, CloudReal, Float, FW|FP, -0.9, 0.9, -0.2, 0.01, "背光散射", "-1～1", "【提案】") \
  X(CloudRealPhaseBlend, CloudReal, Float, FW|FP, 0, 1, 0.4, 0.01, "兩種散射的比例", "0～1", "【提案】") \
  X(CloudRealKit, CloudReal, Float, FW|FP, 0, 1, 0, 1, "會變化的天空（1＝用雲型元件組天空、0＝原本的天空）", "0／1", "【提案】見 AzrSkyKit.ush") \
  X(CloudRealKitACov, CloudReal, Float, FW|FP, 0, 1, 0.62, 0.01, "連片雲：遮多少天空", "0～1", "【提案】") \
  X(CloudRealKitABaseM, CloudReal, Float, FW|FP, 300, 6000, 1500, 1, "連片雲：高度", "m", "【提案】") \
  X(CloudRealKitAThickM, CloudReal, Float, FW|FP, 50, 3000, 650, 1, "連片雲：最厚", "m", "【提案】") \
  X(CloudRealKitAKm, CloudReal, Float, FW|FP, 10, 200, 64, 1, "連片雲：一張圖多大", "km", "【提案】") \
  X(CloudRealKitADir, CloudReal, Float, FW|FP, -360, 360, 20, 1, "連片雲：走向（方位角）", "度", "【提案】") \
  X(CloudRealKitAOffE, CloudReal, Float, FW|FP, -200, 200, 0, 1, "連片雲：往東移", "km", "【提案】") \
  X(CloudRealKitAOffN, CloudReal, Float, FW|FP, -200, 200, 0, 1, "連片雲：往北移", "km", "【提案】") \
  X(CloudRealKitARag, CloudReal, Float, FW|FP, 0, 3, 1, 0.01, "雲邊扯碎的程度", "倍", "【提案】") \
  X(CloudRealKitBCov, CloudReal, Float, FW|FP, 0, 1, 0.25, 0.01, "中層雲：遮多少天空", "0～1", "【提案】") \
  X(CloudRealKitBBaseM, CloudReal, Float, FW|FP, 800, 9000, 3800, 1, "中層雲：高度", "m", "【提案】") \
  X(CloudRealKitBThickM, CloudReal, Float, FW|FP, 30, 2000, 260, 1, "中層雲：最厚", "m", "【提案】") \
  X(CloudRealKitBKm, CloudReal, Float, FW|FP, 10, 200, 60, 1, "中層雲：一張圖多大", "km", "【提案】") \
  X(CloudRealKitBDir, CloudReal, Float, FW|FP, -360, 360, 50, 1, "中層雲：走向", "度", "【提案】") \
  X(CloudRealKitBOffE, CloudReal, Float, FW|FP, -200, 200, 0, 1, "中層雲：往東移", "km", "【提案】") \
  X(CloudRealKitBOffN, CloudReal, Float, FW|FP, -200, 200, 0, 1, "中層雲：往北移", "km", "【提案】") \
  X(CloudRealKitBMix, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "中層雲：0＝一小團一小團、1＝連片", "0～1", "【提案】") \
  X(CloudRealKitCAmt, CloudReal, Float, FW|FP, 0, 3, 0.6, 0.01, "卷雲：濃度", "倍", "【提案】") \
  X(CloudRealKitCBaseM, CloudReal, Float, FW|FP, 3000, 12000, 8200, 1, "卷雲：高度", "m", "【提案】") \
  X(CloudRealKitCKm, CloudReal, Float, FW|FP, 10, 300, 90, 1, "卷雲：一張圖多大", "km", "【提案】") \
  X(CloudRealKitCDir, CloudReal, Float, FW|FP, -360, 360, 60, 1, "卷雲：走向", "度", "【提案】") \
  X(CloudRealKitCOffE, CloudReal, Float, FW|FP, -200, 200, 0, 1, "卷雲：往東移", "km", "【提案】") \
  X(CloudRealKitCOffN, CloudReal, Float, FW|FP, -200, 200, 0, 1, "卷雲：往北移", "km", "【提案】") \
  X(CloudRealKitUCov, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "散布積雲：量", "0～1", "【提案】") \
  X(CloudRealKitUBaseM, CloudReal, Float, FW|FP, 300, 4000, 900, 1, "散布積雲：雲底高度", "m", "【提案】") \
  X(CloudRealKitUThickM, CloudReal, Float, FW|FP, 100, 5000, 1600, 1, "散布積雲：最高長多高", "m", "【提案】") \
  X(CloudRealKitUKm, CloudReal, Float, FW|FP, 10, 200, 64, 1, "散布積雲：一張圖多大", "km", "【提案】") \
  X(CloudRealKitUDir, CloudReal, Float, FW|FP, -360, 360, 0, 1, "散布積雲：走向", "度", "【提案】") \
  X(CloudRealKitUOffE, CloudReal, Float, FW|FP, -200, 200, 0, 1, "散布積雲：往東移", "km", "【提案】") \
  X(CloudRealKitUOffN, CloudReal, Float, FW|FP, -200, 200, 0, 1, "散布積雲：往北移", "km", "【提案】") \
  X(CloudRealKitDens, CloudReal, Float, FW|FP, 0.001, 0.2, 0.03, 0.001, "雲的濃度", "1/m", "【提案】") \
  X(CloudRealKitShade, CloudReal, Float, FW|FP, 0, 4, 1, 0.01, "暗面亮度", "倍", "【提案】") \
  X(CloudRealKitLit, CloudReal, Float, FW|FP, 0, 2, 0.9, 0.01, "亮面亮度", "倍", "【提案】") \
  X(CloudRealKitWarm, CloudReal, Float, FW|FP, 0, 3, 1, 0.01, "日落時從縫裡透過來的暖光", "倍", "【提案】") \
  X(CloudRealKitRim, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "日落的雲：暗色剪影、薄邊發金", "0～1", "【提案】0＝沒有；日落 08 用 1") \
  X(CloudRealKitFan, CloudReal, Float, FW|FP, 0, 2, 0, 0.01, "日落：太陽往上展開的淡光", "倍", "【提案】0＝沒有；日落 08 用 1") \
  X(CloudRealKitSplit, CloudReal, Float, FW|FP, -1, 1, 0, 0.01, "日落大塊明暗分區", "倍", "【提案】0＝沒有；負＝左右對調；日落 09 用 1") \
  X(CloudRealKitSplitKm, CloudReal, Float, FW|FP, -200, 200, -10.2, 0.1, "明暗分界的位置（太陽右方）", "km", "【提案】每 44 km 重複") \
  X(CloudRealKitBeam, CloudReal, Float, FW|FP, 0, 3, 0, 0.01, "日落的一道寬斜光", "倍", "【提案】0＝沒有；日落 09 用 0.9") \
  X(CloudRealKitBeamOff, CloudReal, Float, FW|FP, -60, 60, 9.66, 0.1, "斜光的擋光點位置", "km", "【提案】每 60 km 重複") \
  X(CloudRealKitUnder, CloudReal, Float, FW|FP, 0, 1.2, 0, 0.01, "日落：雲下的粉紅光帶和往下的光柱", "倍", "【提案】0＝沒有；日落 10 用 1") \
  X(CloudRealKitHaze, CloudReal, Float, FW|FM|FP, 0, 1, 0, 0.01, "日出日落：貼海平線的暗空氣層", "0～1", "【提案】0＝沒有；清澈 0.3、有霧 1") \
  X(CloudRealKitDayTone, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "白天連片雲：亮面奶油白、雲腹藍灰", "0～1", "【提案】0＝原樣") \
  X(CloudRealKitDayVeil, CloudReal, Float, FW|FP, 0, 2, 0, 0.01, "白天連片雲：邊緣透光的碎絮", "倍", "【提案】0＝原樣") \
  X(CloudRealKitUBelly, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "雲海、散布積雲：雲底柔的垂團、薄處透光", "0～1", "【提案】0＝原樣；最多往下垂約 480 m") \
  X(CloudRealKitTwi, CloudReal, Float, FW|FP, 0, 20, 0, 0.1, "日落後雲的天光", "倍", "【提案】0＝原樣；太陽低於 +1 度開始、-3 度加滿") \
  X(CloudRealKitTeal, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "日落雲腹偏青灰", "0～1", "【提案】0＝藍紫（原樣）、1＝青灰") \
  X(CloudRealKitGray, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "白天雲的暗面偏灰", "0～1", "【提案】0＝偏藍（原樣）、1＝中性灰；高空看雲海用") \
  X(CloudRealKitLid, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "兩層雲中間：下層雲頂被上層擋光轉灰", "0～1", "【提案】0＝原樣；照片 95 用 1") \
  X(CloudRealKitRound, CloudReal, Float, FW|FP, 0, 1, 0, 1, "雲和貼海空氣層跟著地球彎，接到真正的海平線", "0／1", "【提案】0＝平的（原樣）；1＝去掉海平線上的細亮線、白帶") \
  X(CloudRealKitFar, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "遠處的雲一路壓到海平線：越遠越密、越平順、越淡", "0～1", "【提案】0＝原樣；要和 KitRound 1、CloudTracingMaxKm 190 一起用") \
  X(CloudRealKitFarMid, CloudReal, Float, FW|FP, 0, 2, 0, 0.01, "約 9 km 以外空著的地方補扁雲，近處不動", "0～2", "【提案】1～2＝往近處拉到約 3.5 km、貼海平線的不再淡掉、最遠的連片雲往下壓到海平線；0＝原樣；要和 KitFar 一起開；白天 05 用 1") \
  X(CloudRealKitPano, CloudReal, Float, FW|FP, 0, 1, 0, 1, "約 40,000 ft（12 km）以外的雲改用遠景圖", "0／1", "【提案】0＝原樣；低空、KitFar 1、KitRound 1、追蹤 100 km 以上才有作用；AzrFarPano.ush") \
  X(CloudRealKitUpDet, CloudReal, Float, FW|FP, 0, 2, 0, 0.01, "抬頭看的近雲補細節", "0～2", "【提案】1～2＝雲腹裡面也加團塊；0＝原樣；約 16 km 內的連片雲邊收緊、大小團有明暗，不像失焦") \
  X(CloudRealKitBLong, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "中層雲當一整塊長雲：底平、頂上一團團", "0～1", "【提案】0＝原樣；日落照片 09 的長雲用 1") \
  X(CloudRealKitSunSoft, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "太陽正前方的遠雲：邊緣參差、慢慢變薄、薄處燒成亮橘", "0～1", "【提案】0＝原樣；低太陽、12 km 外、太陽周圍約 5 度內才有作用") \
  X(CloudRealKitAVary, CloudReal, Float, FW|FP, 0, 2, 0, 0.01, "連片雲打散（平順與鼓團、大小懸殊）", "0～2", "【提案】0＝原樣；1＝去掉滿天一樣大的小坑（斜看像搓衣板）；1～2＝中遠處的碎雲再併成大片") \
  X(CloudRealKitUJoin, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "雲堆長進底下的雲層", "倍", "【提案】0＝原樣；1＝雷雨雲塔改讀專用的分布圖（坡緩、腳邊散進雲層），不是切齊的斷崖") \
  X(CloudRealKitThin, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "連片雲、中層雲厚薄（薄處透光）", "倍", "【提案】0＝原樣；1＝薄的地方半透明、看得到太陽輪廓，厚的地方才全擋") \
  X(CloudRealKitSunGap, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "低太陽前的遠雲露一道縫", "倍", "【提案】0＝原樣；1＝太陽貼海時，海平線的雲帶在太陽前面自然分開，看得到太陽圓盤；兩旁的雲不變") \
  X(CloudRealKitEven, CloudReal, Float, FW|FP, 0, 2, 0, 0.01, "連片雲到處都有（補空著的大片）", "0～2", "【提案】0＝原樣；1＝飛到哪裡抬頭多半有雲，原本有雲的地方不動；1～2＝再補滿一點、太滿的地方收一點；17:54 厚雲不要超過約 0.35") \
  X(CloudRealKitTop, CloudReal, Float, FW|FP, 0, 2, 0, 0.01, "白天剛穿出雲頂：雲頂分成大小雲堆", "倍", "【提案】0＝原樣；1＝雲頂有大有小的雲堆、谷是藍灰色，雲的位置不變；2＝再加上爬過雲頂後低空那片雲留著、大雲堆疊在上面；只在鏡頭高過雲底時有作用") \
  X(CloudRealKitULow, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "雲海低處的明暗：小雲塊頂上白、淺溝藍灰", "0～1", "【提案】0＝原樣；UTuft 1 的雲海才有作用") \
  X(CloudRealKitUNear, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "雲海的雲堆近看：側面鼓進鼓出、暗面透光", "0～1", "【提案】0＝原樣；UTuft 1 的雲海才有作用") \
  X(CloudRealKitUVeil, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "雲海低處變薄：半透明藍灰、透出海，雲頂才白", "0～1", "【提案】0＝原樣；UTuft 1 的雲海才有作用，和 ULow 可同時開") \
  X(CloudRealKitUTuft, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "雲海、小積雲改看第二張分布圖：大小懸殊的雲堆", "0～1", "【提案】0＝原樣") \
  X(CloudRealKitWide, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "連片雲鋪成一整片（邊緣慢慢變薄、撕開）", "0～1", "【提案】0＝原樣") \
  X(CloudRealKitMapB, CloudReal, Float, FW|FP, 0, 1, 0, 1, "連片雲用第二張分布圖", "0／1", "【提案】0＝原樣") \
  X(CloudRealKitBand, CloudReal, Float, FW|FP, 0, 60, 0, 0.1, "連片雲只留一整條雲帶", "半寬 km", "【提案】0＝原樣") \
  X(CloudRealKitBVary, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "中層雲打散（疏密與大小不一）", "倍", "【提案】0＝原樣") \
  X(CloudRealKitRelief, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "從高處看的連片雲：雲堆與谷的明暗", "倍", "【提案】0＝原樣") \
  X(CloudRealKitMoon, CloudReal, Float, FW|FP, 0, 3, 0, 0.01, "夜晚：月亮旁透光的雲", "倍", "【提案】0＝原樣；1＝薄處奶黃、往外褐、厚處近黑") \
  X(CloudRealKitCity, CloudReal, Float, FW|FM|FP, 0, 3, 0, 0.01, "夜晚：城市燈光照亮雲底和低空", "倍", "【提案】0＝沒有") \
  X(CloudRealKitCityE, CloudReal, Float, FW|FM|FP, -200, 200, 0, 0.1, "城市的位置：東", "km", "【提案】") \
  X(CloudRealKitCityN, CloudReal, Float, FW|FM|FP, -200, 200, 0, 0.1, "城市的位置：北", "km", "【提案】") \
  X(CloudRealKitFull, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "陰雨天：連片雲蓋滿整片天，不露藍天", "0～1", "【提案】0＝原樣；要和 Wide 1 一起用") \
  X(CloudRealKitFront, CloudReal, Float, FP, 0, 1, 0, 0.01, "變天時高處的灰雲幕", "0～1", "【提案】平常 0；晴和陰雨互換時由 SkyVariation 自己開關，不用手動調") \
  X(CloudRealKitRain, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "遠方的雨幕", "0～1", "【提案】0＝沒有；雲底掛到海面的灰簾，近處的雨絲是鏡頭特效") \
  X(CloudRealKitFog, CloudReal, Float, FW|FP, 0, 3, 0, 0.01, "山谷雲霧：半山腰一層薄雲，迎坡往上爬", "倍", "【提案】0＝沒有；只在參考島附近") \
  X(CloudRealKitFogTopM, CloudReal, Float, FW|FP, 300, 1600, 620, 10, "山谷雲霧的上緣高度", "m", "【提案】620 約 2,000 ft") \
  X(SkyRealMie, CloudReal, Float, FW|FP, 0, 0.3, 0.004, 0.001, "空氣中的水氣（米氏散射）", "1/km", "【提案】寫實外觀才用") \
  X(SkyDuskMieMin, CloudReal, Float, FW|FP, 0, 0.1, 0.05, 0.001, "日出日落的水氣下限", "1/km", "【提案】0.05＝原樣；調低＝乾淨、透明的清晨與餘暉（海平線不會變暗變濁）") \
  X(SkyDuskRayleigh, CloudReal, Float, FW|FP, 0, 0.2, 0.058, 0.0001, "日落的瑞利散射", "1/km", "【提案】寫實外觀的日落才用；藍光散得多＝橘粉") \
  X(SkyDuskOzone, CloudReal, Float, FW|FP, 0, 0.02, 0.0060, 0.0001, "日落的臭氧", "1/km", "【提案】寫實外觀的日落才用；多＝高處偏紫，少＝高處偏藍綠") \
  X(SkyRealAerial, CloudReal, Float, FW|FP, 0, 5, 0.8, 0.01, "空氣遠近（大氣透視倍率）", "倍", "【提案】寫實外觀才用") \
  X(CloudRealFloorM, CloudReal, Float, FP, 20, 1000, 150, 10, "雲層最低畫到海面上幾公尺", "m", "【提案】預設 150（和以前相同）。積雨雲的雨幕要接到海面時設 20；不影響下雨天氣（本來就是 20）") \
  X(SkyRealAerialHigh, CloudReal, Float, FW|FP, 0, 5, 0, 0.01, "高空的空氣遠近", "倍", "【提案】0＝和低空同一個值；1 左右＝真實的空氣，30,000 ft 看遠處的雲和海會變藍變淡") \
  X(SkyRealHorizon, CloudReal, Float, FW|FP, 0, 3, 1.8, 0.05, "地平線從米白改成淡藍白", "倍", "【提案】寫實外觀的白天才用；0＝不改") \
  X(SunRealShaftBloom, CloudReal, Float, FW|FP, 0, 1, 0, 0.005, "太陽旁光束柔光", "", "【提案】寫實外觀才用（UE Light Shaft Bloom）") \
  X(SunRealShadowKm, CloudReal, Float, FW|FP, 10, 300, 60, 1, "雲影圖範圍（半徑）", "km", "【提案】寫實外觀才用；UE 預設 150。150 時地面雲影被切成一條直線（2026-12-23 單一改動對照確認）") \
  X(PostRainDuskEV, CloudReal, Float, FW|FP, 0, 3, 0, 0.05, "陰雨傍晚補曝光", "EV", "【提案】0＝原樣；曲線見 RainDuskEV，正午和夜晚不變") \
  X(PostRealDuskEV, CloudReal, Float, FW|FP, 0, 3, 1.35, 0.01, "日落後補曝光", "倍", "【提案】寫實外觀才用；曲線見 RealDuskEV") \
  X(PostHighDim, CloudReal, Float, FW|FP, 0, 2, 0, 0.01, "高空收光", "級", "【提案】寫實外觀的白天才用；5,000～14,000 呎之間慢慢收光，雲頂才看得出起伏；0＝關，5,000 呎以下永遠不變") \
  X(PostDuskHiSoft, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "低太陽旁亮部收色", "倍", "【提案】寫實外觀才用；太陽旁邊紅、綠到頂、藍是 0 變成一片死黃時，把亮部飽和度收回來。太陽 6 度以下原本就會自己收，兩者取大的；0＝原樣") \
  X(PostRealDuskGlow, CloudReal, Float, FW|FP, 0, 5, 2.2, 0.01, "日落餘暉照在雲上", "倍", "【提案】寫實外觀才用") \
  X(PostRealRain, CloudReal, Float, FW|FP, 0, 2, 1, 0.01, "鏡頭前的雨（雨絲與水滴）", "倍", "【提案】寫實外觀、下雨、鏡頭在雲底以下才有") \
  X(OceanRealTint, CloudReal, Float, FW|FP, 0, 1, 0, 0.01, "海水碧綠", "0～1", "【提案】寫實外觀才用：0＝原本的深藍、1＝熱帶淺海的碧綠") \
  /* ---------------- 風與演變 ---------------- */ \
  X(CloudWindDir,    CloudWind, Angle, FW|FM|FP, 0, 360, 270, 1, "風向（風從哪裡來）", "°", "網頁只有固定天氣圖漂移（localWeatherVelocity 0.00002）；【提案】西風") \
  X(CloudWindKt,     CloudWind, Float, FW|FM|FP, 0, 200, 20, 0.1, "風速", "kt", "【提案】20 kt") \
  X(CloudShear,      CloudWind, Float, FW|FM|FP, 0, 1, 0.2, 0.01, "風切（雲塔傾斜）", "0～1", "網頁雲塔有風切亂數；【提案】") \
  X(CloudEvolution,  CloudWind, Float, FW|FM|FP, 0, 10, 1, 0.01, "雲的變化速度", "倍", "【提案】1＝真實時間") \
  X(CloudSeed,       CloudWind, Int,   FM, 0, 9999, 0, 1,       "雲的亂數種子", "", "回歸機位用固定種子（tools/regress-cams.json）") \
  /* ---------------- 雲的取樣品質（UE Volumetric Cloud 元件；不准用降畫質換效能） ---------------- */ \
  X(CloudViewSamples,  CloudQuality, Float, 0, 0.05, 128, 21.35, 0.05, "畫面取樣倍率", "倍", "引擎步數＝96×本值、上限 6144（DefaultEngine.ini）。寫實雲用 43（RealGlobals）：2048 步飛近時每步約 49 m，雲面有白色顆粒；4128 步幾乎沒有，沒雲的地方一次跳 4 步，近照時間和以前差不多（2026-12-24 實拍）【提案】") \
  X(CloudShadowSamples,CloudQuality, Float, FP, 0.05, 64, 6.4, 0.05,  "雲自身陰影取樣倍率", "倍", "【提案】UE 5.9 原始碼確認（VolumetricCloudRendering.cpp:1780）：往太陽的步數＝min(10 × 本值, r.VolumetricCloud.Shadow.ViewRaySampleMaxCount 256)，間距照 x² 分布（近密遠疏）。25.6＝256 步") \
  X(CloudShadowMapResolution, CloudQuality, Float, FP, 0.25, 8, 2, 0.05, "雲影圖解析度倍率", "倍", "【提案】UE 平行光 CloudShadowMapResolutionScale（預設 1＝1,024？未實測）；2＝2,048（DefaultEngine.ini ShadowMap.MaxResolution 2048 是上限）。網頁雲影圖 128×3 層（shadow.mapSize），UE 是地面／海面的雲影") \
  X(CloudShadowMapRaySamples, CloudQuality, Float, FP, 0.25, 16, 4, 0.05, "雲影圖取樣倍率", "倍", "【提案】UE 5.9 原始碼確認：基本步數 16（VolumetricCloudRendering.cpp:1897），步數＝16 × 本值，上限 r.VolumetricCloud.ShadowMap.RaySampleMaxCount 256。4＝64 步（要到 256 步得設 16）") \
  X(CloudReflectionSamples, CloudQuality, Float, 0, 0.05, 8, 1, 0.05, "反射取樣倍率", "倍", "UE 預設 1") \
  X(CloudReflectionRayMax, CloudQuality, Int, 0, 0, 1024, 0, 1, "反射（天光擷取）光線最多步數", "步", "第五輪 ROG A/B 用：r.VolumetricCloud.ReflectionRaySampleMaxCount。0＝不改（UE 預設）；離開 0 時還原") \
  X(CloudTracingMaxKm, CloudQuality, Float, 0, 1, 1000, 150, 1,  "最遠追蹤距離", "km", "ROG 對照拍攝：300 km 時每步太長，地平線高度會切出一條橫線，150 km 消失；網頁 maxRayDistance 300 km") \
  X(CloudTracingHighKm, CloudQuality, Float, FP, 0, 1000, 300, 1, "高空時的最遠追蹤距離", "km", "第六輪：鏡頭在一般雲頂（CloudTopFt）以上 300 m 時，追蹤距離改用這個（0＝不改）。平面世界的雲頂在距離 D 以外畫不到，俯角小於 asin(高差/D) 的地方雲海斷掉（陰 30,000 ft：150 km 斷在水平線下 2.1°、約 38 像素；300 km＝網頁 maxRayDistance，1.05°）。雲頂以下照 CloudTracingMaxKm（低空、中空畫面不變）。步數上限、到滿步數的距離、步數倍率一起乘 D/CloudTracingMaxKm（步長不變粗，長光線較貴）；球殼只在雲海頂放不下時才加厚（雲影圖、雲自身陰影的步長不變）。【提案】ROG 未實測（第二輪低空用 300 km 時地平線有橫線，所以只在雲頂以上用）") \
  X(CloudTracingStartKm, CloudQuality, Float, 0, 1, 1000, 350, 1,"追蹤起點最遠距離", "km", "UE 預設 350 km") \
  X(CloudShadowTracingKm, CloudQuality, Float, FP, 1, 100, 50, 0.1, "雲陰影追蹤距離", "km", "UE 預設 15 km；【提案】50 km：雲塔厚 12 km，斜陽時往太陽方向要走 40～60 km 才穿出雲層（網頁雲影圖蓋到雲層頂）") \
  /* ---------------- 天氣 ---------------- */ \
  X(WeatherType,     Weather, Enum,  0, 0, 5, 0, 1,          "天氣", "", "網頁 clear／cloudy／storm（＋黃昏是時刻、不是天氣）；陰、雷雨、霧是新的") \
  X(WeatherTransitionSec, Weather, Float, 0, 0, 1800, 120, 1, "天氣轉換時間", "秒", "晴天樣貌換場 MOOD_BLEND 120 秒（網頁換天氣 30 秒）") \
  X(WeatherSkyAuto,  Weather, Bool,  FP, 0, 1, 0, 1,         "天空自動換", "開關", "【提案】1＝早上、白天、黃昏、夜晚各挑一套（AzrSkyTable.h），0＝不換（原本的天空）。只在寫實外觀的晴天作用") \
  X(WeatherSkyPick,  Weather, Int,   FP, 0, 999, 0, 1,       "指定天空（編號）", "", "【提案】AzrSkyTable.h 的編號，一直用這一套；0＝不指定") \
  X(WeatherSkySeed,  Weather, Int,   FP, 0, 9999, 0, 1,      "天空的種子", "", "【提案】同一個種子、同一天＝同樣的天空") \
  X(WeatherSkyBlendMin, Weather, Float, FP, 0.5, 120, 6, 0.5, "天空過渡時間", "遊戲分鐘", "【提案】時間流速快時也至少 120 現實秒") \
  X(WeatherRain,     Weather, Float, FW|FP, 0, 1, 0, 0.01,   "雨量", "0～1", "【提案】雨的特效之後做（Niagara），目前只傳參數") \
  X(WeatherLightning,Weather, Float, FW|FP, 0, 60, 0, 0.1,   "閃電頻率", "次/分", "【提案】之後做") \
  /* ---------------- 海面 ---------------- */ \
  X(OceanWaveHeightM, Ocean, Float, FW|FM|FP, 0, 15, 1, 0.01, "浪高", "m", "【提案】") \
  X(OceanWaveLengthM, Ocean, Float, FW|FM|FP, 1, 500, 263, 0.1, "最長波的波長", "m", "網頁版最長波 263 m") \
  X(OceanWaveDir,    Ocean, Angle, FW|FM|FP, 0, 360, 270, 1,  "浪的方向（從哪裡來）", "°", "【提案】同風向") \
  X(OceanChoppiness, Ocean, Float, FW|FM|FP, 0, 2, 0.6, 0.01, "浪的尖銳度", "", "【提案】") \
  X(OceanRoughness,  Ocean, Float, FW|FM|FP, 0, 1, 0.05, 0.001,  "海面粗糙度", "", "【提案】") \
  X(OceanFoam,       Ocean, Float, FW|FM|FP, 0, 1, 0.2, 0.01, "浪花", "0～1", "【提案】") \
  X(OceanDeepR,      Ocean, Float, FM, 0, 1, 0.0123, 0.0001,  "深水顏色 R", "線性", "網頁 Water waterColor #1d5682 的線性值（WorldView.ts）") \
  X(OceanDeepG,      Ocean, Float, FM, 0, 1, 0.0931, 0.0001,  "深水顏色 G", "線性", "同上") \
  X(OceanDeepB,      Ocean, Float, FM, 0, 1, 0.2232, 0.0001,  "深水顏色 B", "線性", "同上") \
  X(OceanReflection, Ocean, Float, FM, 0, 2, 1, 0.01,         "反光倍率", "倍", "") \
  X(OceanGrid,       Ocean, Bool,  FM, 0, 1, 1, 1,            "海平面網格", "開關", "預覽器網格（開）") \
  X(OceanGridFineKm, Ocean, Float, FM, 0.1, 10, 1, 0.1,       "細格線間距", "km", "1 km") \
  X(OceanGridCoarseKm, Ocean, Float, FM, 1, 100, 10, 1,       "粗格線間距", "km", "10 km") \
  X(OceanWebPreview, Ocean, Bool,  FM, 0, 1, 0, 1,            "海面照網頁雲預覽器（黑海）", "開關", "網頁 ?cloudview=1 的海是黑的、只有網格（CloudView.ts gridMat）：開＝海水散射、高光、白浪 0、表層不透明（Opacity 1），只剩網格 Emissive＋遠景薄霧＋大氣透視。和網頁預覽器並排比對用；預設關") \
  /* 新海面 OceanV2（ue/docs/ocean-v2-design.md；M_AzrOceanV2、ue/Shaders/AzrOceanV2.ush）。浪高、湧浪波長、浪的方向、尖銳度沿用上面的 OceanWaveHeightM／OceanWaveLengthM／OceanWaveDir／OceanChoppiness */ \
  X(OceanV2,         Ocean, Bool,  FM|FP, 0, 1, 1, 1,         "新海面（頻譜浪＋岸邊）", "開關", "【提案】1＝新海面（三層 FFT 浪、白浪、岸邊碎浪、離岸轉藍）；0＝舊海面（和 r11 相同）") \
  X(OceanV2Swell,    Ocean, Float, FW|FM|FP, 0, 1, 0.5, 0.01, "湧浪佔比", "0～1", "【提案】遠方傳來的長湧浪（波長＝最長波的波長）佔浪能的比例；其餘是本地風浪") \
  X(OceanV2FetchKm,  Ocean, Float, FW|FM|FP, 1, 1000, 120, 1, "風區長度", "km", "【提案】風吹過多遠的海面（JONSWAP）：越長，風浪越長") \
  X(OceanV2Whitecap, Ocean, Float, FW|FM|FP, 0, 3, 1, 0.01,   "白浪", "倍", "【提案】1＝物理覆蓋率（Monahan 1980，隨風速）") \
  X(OceanV2Surf,     Ocean, Float, FW|FM|FP, 0, 3, 0.5, 0.01, "岸邊碎浪高", "m", "【提案】") \
  X(OceanV2ShoreFoam, Ocean, Float, FW|FM|FP, 0, 2, 1, 0.01,  "岸邊泡沫", "倍", "【提案】") \
  X(OceanV2ShallowM, Ocean, Float, FM, 0, 2000, 100, 10,      "離岸幾公尺開始轉藍", "m", "導演 2026-12-23：岸邊是碧綠色，約離岸 100 m 開始轉向藍色海水") \
  X(OceanV2DeepM,    Ocean, Float, FM|FP, 50, 5000, 700, 10,  "離岸幾公尺完全深藍", "m", "【提案】") \
  X(OceanV2CrestSSS, Ocean, Float, FW|FM|FP, 0, 4, 1, 0.01,   "浪頭透光", "倍", "【提案】逆光時浪峰薄處透出的碧綠光") \
  X(OceanV2MinRough, Ocean, Float, FM|FP, 0, 1, 0.03, 0.001,  "新海面最小粗糙度", "", "【提案】新海面的粗糙度由物理算（Cox–Munk 扣掉看得到的浪），這是下限；舊海面的 OceanRoughness 不用") \
  X(OceanSea22Sky,   Ocean, Float, FM|FP, 0, 1, 1, 0.01,      "日落的海：遠海映同方位的天", "0～1", "【提案】太陽 14° 以下、低空：遠海的倒影換成同一方位、仰角約 7.5° 的天色，天空怎麼變海就跟著變；0＝關") \
  X(OceanSea22Spark, Ocean, Float, FM|FP, 0, 1, 1, 0.01,      "日落的海：太陽倒影的碎亮片", "倍", "【提案】越靠近海平線越亮，由很多細碎亮片排成；0＝關") \
  X(OceanSea22Trough, Ocean, Float, FM|FP, 0, 1, 0.7, 0.01, "日落的海：波谷更暗", "0～1", "【提案】朝鏡頭的浪面看進水裡，比較暗；0＝關") \
  X(OceanSea22Isle, Ocean, Float, FM|FP, 0, 1, 1, 0.01, "日落的海：島的倒影", "0～1", "【提案】島逆光時倒影和剪影同色、再暗一點，邊緣跟著波紋碎開；倒影裡不再疊天色；0＝關") \
  X(OceanSea22Haze, Ocean, Float, FM|FP, 0, 1, 0, 0.01, "日落的海：霧", "0～1", "【提案】遠海融進海平線的天色，海天幾乎接在一起；要配合天空的霧才開；0＝關") \
  X(OceanSea22Near, Ocean, Float, FM|FP, 0, 1, 0.7, 0.01, "日落的海：近景暗藍綠", "0～1", "【提案】近處浪面少一點橘、多一點暗藍綠，太陽那一道不變；0＝關") \
  X(OceanSea22Line, Ocean, Float, FM|FP, 0, 1, 0, 0.01, "日落的海：海平線壓暗", "0～1", "【提案】貼海平線的海比天暗一點，留一條乾淨的界線；0＝關") \
  X(OceanSea22Fly, Ocean, Float, FM|FP, 0, 1, 1, 0.01, "日落的海：碎亮片換高度不跳格", "0～1", "【提案】爬升、下降時亮片大小兩級之間漸變；0＝關") \
  X(OceanSea22Grad, Ocean, Float, FM|FP, 0, 1, 1, 0.01, "日落的海：遠海上下漸層", "0～1", "【提案】遠海映的天隨遠近換仰角：海平線映最低的天，往下慢慢映到較高的天；左右照同方位；0＝關") \
  X(OceanSea22Ripple, Ocean, Float, FM|FP, 0, 1, 1, 0.01, "日落的海：遠海細浪紋", "0～1", "【提案】很細的橫向明暗，越遠越密越淡；0＝關") \
  X(OceanSea22Night, Ocean, Float, FM|FP, 0, 1, 0, 0.01, "夜晚的海", "0～1", "【提案】太陽 −4°～−9° 漸入：水色改成很暗的藍黑、映同方位的夜空、月光倒影碎成橫向亮片；0＝關") \
  X(OceanSea22Day, Ocean, Float, FM|FP, 0, 1, 0, 0.01, "陰天與霧白天的海", "0～1", "【提案】白天：天越灰、越白，水色越灰，遠海接到低空的天色；0＝關") \
  X(OceanSea22Glow, Ocean, Float, FM|FP, 0, 1, 1, 0.01, "日落日出的海：太陽那側遠海更亮", "0～1", "【提案】遠海映緊貼海平線、同方位的天，越靠近太陽越亮，往兩側往近處淡掉；太陽在海平線下也有；0＝關") \
  X(OceanSea22Rich, Ocean, Float, FM|FP, 0, 1, 0, 0.01, "日落日出的海：遠海顏色", "0～1", "【提案】遠海顏色濃一點，近太陽亮、兩側暗（要開 Glow）；0＝關") \
  X(OceanSea22Shore, Ocean, Float, FM|FP, 0, 1, 0, 0.01, "日落日出的海：水色與逆光", "0～1", "【提案】島腳不再有純藍邊、太陽 6～18° 的逆光海面不發白；0＝關") \
  X(OceanSea22High, Ocean, Float, FM|FP, 0, 1, 0, 0.01, "日落日出的海：高空往下看", "0～1", "【提案】3,300～8,900 呎漸入：雲塔底下的海是深藍，不是暗紫塊；低空不變；0＝關") \
  X(OceanSea22Even, Ocean, Float, FM|FP, 0, 1, 1, 0.01, "日落日出的海：整片同一套波浪", "0～1", "【提案】亮的一側也看得到浪的明暗；島的倒影柔邊、沒有硬邊黑點；太陽 14° 以上不變；0＝關") \
  X(OceanSea22Fan, Ocean, Float, FM|FP, 0, 1, 1, 0.01, "日落日出的海：太陽倒影越近越散", "0～1", "【提案】從海平線往鏡頭散開成梯形，兩側與近處亮片變疏；要開 Spark；0＝關") \
  X(OceanSea22Real, Ocean, Float, FM|FP, 0, 1, 1, 0.01, "日落日出的海：照真實照片重畫", "0～1", "【提案】整片海同一套橫向細浪和暗谷，海色跟著天空由遠到近漸變，太陽倒影是窄柱、近處拆成短橫亮片；取代 Sky／Glow／Spark／Fan 疊上去的光。這三項全 0 時不作用；0＝關") \
  X(OceanSea22Surf, Ocean, Float, FM|FP, 0, 1, 1, 0.01, "岸邊白浪：不均勻的浪線", "0～1", "【提案】有的岸段空著、有的寬到上百公尺，浪線一道一道往岸推；Sky／Glow／Spark 全 0 時不作用；0＝關") \
  X(OceanSea22Occ, Ocean, Float, FM|FP, 0, 1, 1, 0.01, "日落日出的海：太陽被雲擋住時倒影變暗散開", "0～1", "【提案】照鏡頭往太陽看出去的雲有多厚：露出一兩成以上倒影不變，全被擋才變成一大片柔光；要開 Spark、用會變化的天空；0＝關") \
  /* ---------------- 曝光與調色（UE Post Process Volume） ---------------- */ \
  X(PostExposureMode, Post, Enum,  0, 0, 2, 2, 1,             "曝光模式", "", "0 自動（直方圖）、1 固定 EV100、2 網頁（固定，EV100＝log2(太陽照度÷1.7505÷12)＋log2(CloudExposure)，網頁 EXPOSURE 10×exp，見 AzrWebSky.h）") \
  X(PostExposureBias, Post, Float, FW, -10, 10, 0, 0.05,       "曝光補償", "EV", "網頁 exp 另有雲曝光倍率；UE 預設 0") \
  X(PostEVMin,       Post, Float, FP, -10, 20, -6, 0.1,       "自動曝光最低", "EV100", "【提案】夜晚月光約 −2～−3") \
  X(PostEVMax,       Post, Float, FP, -10, 20, 16, 0.1,       "自動曝光最高", "EV100", "【提案】晴天正午約 15") \
  X(PostManualEV,    Post, Float, FP, -10, 20, 14, 0.1,       "固定曝光", "EV100", "【提案】") \
  X(PostAdaptUp,     Post, Float, 0, 0.02, 20, 3, 0.01,       "變亮適應速度", "", "UE 預設 3") \
  X(PostAdaptDown,   Post, Float, 0, 0.02, 20, 1, 0.01,       "變暗適應速度", "", "UE 預設 1") \
  X(PostWebTonemap,  Post, Bool,  0, 0, 1, 1, 1,             "色調映射照網頁（PBR Neutral）", "開關", "網頁 ExposeToneEffect：Khronos PBR Neutral（0.76／0.15）→ sRGB；UE 用後製材質 M_AzrWebTonemap 取代 UE 的色調映射（Bloom、調色、白平衡在取代後不作用）。關＝UE 的 Filmic") \
  X(PostWebLook,     Post, Bool,  0, 0, 1, 1, 1,             "網頁的電影調色與暗角", "開關", "網頁 PostFX.ts setLook（main.ts:2540；畫質低以外都開）：色調映射、sRGB 之後做飽和度（白天 1.16）、陰影／亮部分色、對比（1.14，支點 0.42）、暗角（0.22）；依太陽仰角混晨昏、夜晚，依 PostWebStorm 混陰雨。要 PostWebTonemap 開") \
  X(PostWebStorm,    Post, Float, 0, 0, 1, 0, 0.01,          "電影調色的陰雨份量", "", "網頁 cgStorm（WorldView.ts:2273）：晴 0、多雲 0.45、雨 1；陰 0.7、霧 0.3 是【提案】（網頁沒有這兩種天氣）") \
  X(PostBloom,       Post, Float, 0, 0, 8, 0, 0.005,          "Bloom 強度", "", "網頁沒有 bloom → 0（UE 預設 0.675）") \
  X(PostBloomThreshold, Post, Float, 0, -1, 8, -1, 0.01,      "Bloom 門檻", "", "UE 預設 −1（不設門檻）") \
  X(PostLensFlare,   Post, Float, 0, 0, 8, 0, 0.01,           "鏡頭光暈強度", "", "網頁沒有鏡頭光暈 → 0（UE 預設 1）") \
  X(PostLensFlareThreshold, Post, Float, 0, 0, 64, 8, 0.1,    "鏡頭光暈門檻", "", "UE 預設 8") \
  X(PostVignette,    Post, Float, 0, 0, 1, 0, 0.01,           "暗角", "", "UE 自己的暗角：0（色調映射換成網頁的之後不作用；網頁的暗角在 PostWebLook）") \
  X(PostSaturation,  Post, Float, FW, 0, 2, 1, 0.01,           "飽和度", "倍", "UE 預設 1") \
  X(PostContrast,    Post, Float, FW, 0, 2, 1, 0.01,           "對比", "倍", "UE 預設 1") \
  X(PostGamma,       Post, Float, 0, 0.2, 3, 1, 0.01,         "Gamma", "", "UE 預設 1") \
  X(PostGain,        Post, Float, 0, 0, 3, 1, 0.01,           "增益", "倍", "UE 預設 1") \
  X(PostFilmGrain,   Post, Float, 0, 0, 1, 0, 0.01,           "底片顆粒", "", "UE 預設 0")
// clang-format on
