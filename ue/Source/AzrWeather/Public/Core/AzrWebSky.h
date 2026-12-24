// 網頁版天空／雲光照的換算公式（純 C++，不依賴 UE；雲端用 g++ 測過，見 tools/ue/weather_params_test.cpp）
//   每一個函式都寫明對應的網頁原始碼。對照總表：ue/docs/web-to-ue-sky-mapping.md。
#pragma once

namespace azrw {

struct Rgb { double r = 0, g = 0, b = 0; };

/** 網頁 three-atmosphere 的大氣頂太陽照度（相對單位，solar_irradiance × SUN_SPECTRAL_RADIANCE_TO_LUMINANCE × luminanceScale）：
 *  (1.474, 1.8504, 1.91198) × (98242.8, 69954.4, 66475.0) ÷ 75717 */
Rgb WebSunTopIrradianceRel();
/** 上面那個的亮度（Rec.709 亮度係數 0.2126／0.7152／0.0722）＝1.7505 */
double WebSunTopLuminanceRel();
/** 網頁日光的顏色（最大分量＝1）＝(1, 0.8939, 0.8777)，與它的亮度 0.9153。UE 平行光：顏色＝這個、強度＝照度 ÷ 亮度（亮度不變） */
Rgb WebSunColor();
double WebSunColorLuminance();
/** 第六輪（2026-12-23）：網頁天空與大氣透視的散射光 ÷ UE 的（同一個日光照度、同一份大氣）＝skyRadianceToLuminance ÷ sunRadianceToLuminance（逐色）
 *  ＝(1.17031, 1.01932, 0.98248)，亮度 1.0488。網頁的散射光乘 SKY_SPECTRAL_RADIANCE_TO_LUMINANCE（runtime.glsl:424、flatWorld.ts:214），
 *  日光乘 SUN_…（＝WebSunColor）；UE 的大氣被平行光（顏色＝WebSunColor）照亮，散射光不另外換算 → UE 的天空、遠景、海面的薄霧色偏青（紅少 10%、藍多 7%），
 *  薄霧的飽和度 ×1.9 再放大（tools/ue/sea_colour_check.py：黑海像素色相平均差 −10.6°）。UE 補法：SkyAndAerialPerspectiveLuminanceFactor 乘這個（SkySpectralFix） */
Rgb WebSkySpectralFactor();

/** 網頁 AtmosphereCycle.ts atmTransmittance（瑞利 (5.802, 13.558, 33.1)e-3／km 高度尺度 8 km、米氏消光 4.44e-3／km 1.2 km、
 *  臭氧 (0.65, 1.881, 0.085)e-3／km 中心 25 km 帳篷形；地球 6,360 km、大氣頂 6,420 km；96 段梯形積分）。
 *  mu＝sin(仰角)、heightKm＝觀測點高度（網頁場景日光用 0.5 km；這裡預設 0＝海平面，地面反光、霧用） */
Rgb WebAtmTransmittance(double mu, double heightKm = 0.0);

/** 海平面水平面上的日光照度（lux）：大氣頂照度 × 網頁日光顏色（亮度 1）× 大氣透射 × sin(仰角)；仰角 ≤ 0 時 0。
 *  網頁 takram 的地面反光與霧都用 GetSunAndSkyIrradiance（法線朝上，含 cos）。給 MPC 向量 SunGroundIlluminance 與霧的換算用 */
Rgb SunGroundIlluminance(double topLux, double elevationDeg);

/** 網頁 three-atmosphere 的天光照度（Bruneton 間接照度，水平面；GetIrradiance(r, mu_s)）：
 *  表格＝@takram/three-atmosphere assets/irradiance.bin（tools/ue/export_sky_irradiance.py 轉成 AzrWebSkyIrradianceTable.inc），
 *  取值方式和網頁 GPU 一樣：高度每 4 km 一格、mu_s 64 格，雙線性內插、超出範圍夾在邊上。
 *  回傳「相對亮度」單位（× skyRadianceToLuminance ÷ 太陽單位亮度，網頁 SKY_SPECTRAL_RADIANCE_TO_LUMINANCE）：和 WebSunTopIrradianceRel 同一套，
 *  大氣頂太陽＝1.7505（WebSunTopLuminanceRel）。heightKm＝海平面起算；muS＝sin(太陽仰角) */
Rgb WebSkyIrradianceRel(double heightKm, double muS);
/** 上面那個換成 UE 的 lux（× 大氣頂太陽照度 topLux ÷ 1.7505）：水平面天光照度 E。網頁 clouds.frag 的「scalar」天光＝E × 2π */
Rgb WebSkyIrradianceLux(double topLux, double heightKm, double elevationDeg);
/** 雲材質用的天光表高度格數（0、4、8…24 km，MPC 向量 CloudSkyIrr0～6）與每格的高度（km） */
constexpr int kWebSkyIrrRows = 7;
constexpr double kWebSkyIrrRowKm = 4.0;

/** 網頁 takram 霧（approximateHaze）：密度＝remapClamped(coverage, 0.2, 0.4) × hazeDensityScale（3e-5 × haze，VolumetricSky.ts）
 *  × exp(−高度 m × 1e-3)，消光單位 1/m、底數 e。UE Exponential Height Fog：消光（1/cm）＝FogDensity/1000 × 2^(−FogHeightFalloff/1000 × 高度 cm)，
 *  透射＝2^(−∫)（UE FogRendering 的寫法（UE 5.9 原始碼確認：SceneCore.cpp:405、HeightFogCommon.ush））。
 *  → FogDensity＝3e-4 × haze × modulation ÷ ln2、FogHeightFalloff＝0.01 ÷ ln2（＝0.014427）。 */
double WebHazeFogDensity(double haze, double coverage);
double WebHazeFogHeightFalloff();
/** 網頁 approximateHaze 的門檻：鏡頭高度的密度 < 1e-7 就完全不畫薄霧（晴天約 4,800 m＝15,700 ft 以上）。回傳 0～1，2e-7 → 1e-7 之間平滑淡出
 *  （網頁是直接切掉；淡出是為了爬升時不會突然跳一下【提案】）。UE 高度霧沒有這個門檻，高空的海天交界會多一條淡褐線（ROG 第五輪實拍） */
double WebHazeCutoff(double haze, double coverage, double camHeightM);
/** 網頁霧的單次散射反照率：hazeScatteringCoefficient 0.9 ÷ (hazeAbsorptionCoefficient 0.5 ＋ 0.9)＝0.643（takram 預設值） */
double WebHazeAlbedo();
/** 網頁雙瓣 HG 相位（clouds.frag：dot(HG(g1, g2), (1 − mix, mix))）的平均餘弦＝(1 − mix)·g1 ＋ mix·g2。網頁 0.84／−0.25／0.58 → 0.2078 */
double WebPhaseMeanCosine(double g1, double g2, double mix);

/** 網頁霧的入射光換成 UE 高度霧（不是體積霧的那一段）的兩個顏色（luminance，cd/m²）：
 *  網頁 inscatter＝sunIrradiance × phase(cosθ) ＋ skyIrradiance/(4π) × skyLightScale，× 反照率 0.643。
 *  相位的前向瓣（權重 1 − mix、g1 0.84）→ UE Directional Inscattering：UE 的方向項是「顏色 × max(0, cosθ)^指數」（沒有正規化），
 *    指數 n 取平均餘弦相同：(n＋1)/(n＋2)＝g1 → n＝(2g1−1)/(1−g1)＝4.25；顏色＝照度 × 0.643 × (1 − mix) × (n＋1)/(2π)。
 *  後向瓣（權重 mix、g2 −0.25）近似各向同性 1/(4π) → 併入 Fog Inscattering Luminance：照度 × 0.643 × mix/(4π)。
 *  第五輪：給了 skyScalar（鏡頭高度的天光 scalar 照度，WebHazePostInputs().sky）時，天光項照網頁直接算進各向同性的顏色、skyAmbientScale 0；
 *    不給時（舊做法，ROG 實拍天光太少，1,000 ft 地平線變成褐色帶）天光那一項交給 UE 高度霧的「大氣天光貢獻」（SkyAtmosphereAmbientContributionColorScale，倍率＝0.643 × skyLightScale/4）（UE 5.9：HeightFogCommon.ush:191）。
 *  【提案】這是相位函式的近似（UE 高度霧沒有 HG），只在體積霧範圍以外用。 */
struct FogInscatterUE { Rgb isotropic, directional; double directionalExponent = 4.25; double skyAmbientScale = 0; };
FogInscatterUE WebHazeFogInscatter(const Rgb& sunGroundLux, double skyLightScale, double g1 = 0.84, double g2 = -0.25, double mix = 0.58, const Rgb* skyScalar = nullptr);

/** takram 薄霧後製（SkyHazeMode 1，ue/Shaders/AzrHaze.ush AzrHaze_UE_TakramPost）的輸入，給 MPC 向量 SkyHazePost／SkyHazePostSun／SkyHazePostSky：
 *  網頁 clouds.vert sampleSunSkyIrradiance(鏡頭) → GetSunAndSkyScalarIrradiance：日光＝大氣頂 × 大氣透射（不乘 cos）、天光＝水平天光照度 × 2π（three-atmosphere runtime.glsl:394）；
 *  flatWorld.ts:392 平面世界用「鏡頭高度 max(0, h)」查。大氣透射用 WebAtmTransmittance（網頁 AtmosphereCycle 的同一組係數，96 段積分；
 *  three-atmosphere 的透射表沒有匯出【近似】）。hazeDensityScale＝3e-5×haze（VolumetricSky.ts:1873）、hazeExponent 1e-3（takram 預設）、
 *  skyLightScale＝雲天光×1.36（VolumetricSky.ts:1880）、雲層頂＝三層頂的最大值（takram updateCloudLayerUniforms，高度 > 0 的層都算）、
 *  cameraNear＝網頁主鏡頭 4 m（CameraController.ts:20） */
struct WebHazePost { double densityScale = 0, exponent = 1e-3, coverage = 0, skyLightScale = 0; Rgb sun, sky; double maxHeightM = 0, cameraNearM = 4.0; };
WebHazePost WebHazePostInputs(double topLux, double elevationDeg, double camHeightM, double haze, double coverage, double cloudSkyLight, double maxHeightM);

/** 網頁的曝光（EXPOSURE 10 × 天氣 exp）換成 UE 固定 EV100：
 *  網頁畫面值＝10 × L網頁；UE 的 L＝L網頁 × S（S＝UE 太陽照度 ÷ 網頁大氣頂照度 1.7505），UE 的曝光值＝1/2^EV100
 *  （UE 5.9 原始碼：PostProcessEyeAdaptation.cpp r.EyeAdaptation.LensAttenuation 預設 0.78 → LuminanceMax＝0.78÷0.78＝1，不是舊版的 1.2）→ EV100＝log2(S ÷ 10)。
 *  天氣的 exp 另外走曝光補償 log2(exp)（AutoExposureBias）。SunIntensity 120,000 lux → 12.74 */
double WebFixedEV100(double sunTopLux);
/** 雲曝光倍率 exp → 曝光補償（EV）＝log2(exp)；exp ≤ 0 時當 1e-3 */
double WebExposureBiasEV(double cloudExposure);

/** 網頁最後一道電影調色（PostFX.ts:241 setLook、WorldView.ts:2273 權重、main.ts:2540 暗角）：白天 → 晨昏 → 陰雨 → 夜晚依序混合。
 *  s＝陰影色 rgb＋對比、h＝亮部色 rgb＋飽和度、vignette＝0.22＋陰雨 0.08＋夜晚 0.08（飛彈來襲、紅色脈動、閃光不在這裡） */
struct WebLook { double s[4], h[4], vignette = 0.22; };
WebLook WebLookInputs(double elevationDeg, double storm);

// ---------------------------------------------------------------------------------------------------------------
// 第七輪（2026-12-23）：網頁的夜晚（NightSky.ts、skyLight.ts、WorldView.ts transitionWeather、VolumetricSky.ts 月光照雲）
// ---------------------------------------------------------------------------------------------------------------
/** 網頁的夜晚程度（skyLight.skyBlend nightBase＝1 − solarLighting.daylight）：1 − ease((sin 仰角 ＋ 0.15) ÷ 0.49)。太陽 19.8° 以上 0、−8.6° 以下 1 */
double WebNightAmount(double sunElevationDeg);
/** SkyNightLate：夜空球晚一點才蓋上。late＝0 時和 WebNightAmount 相同 */
double NightDomeAmount(double sunElevationDeg, double late);
/** 網頁 transitionWeather 的暮光 twi(a, b)＝smoothstep((a − 太陽仰角) ÷ (a − b))（星星 −3°～−8°、銀河 −12°～−18°） */
double WebTwilight(double sunElevationDeg, double aDeg, double bDeg);
/** 網頁月亮的時刻：uNightMoon＝solarLighting((時刻＋11.1) mod 24)（WorldView.ts:2260；不分月相，整夜都在） */
double WebMoonHour(double hour);
/** 網頁月光的權重 k（skyLight.moonLight、VolumetricSky.ts 月光照雲同一式）：smooth(clamp((−6 − 太陽仰角)/6)) × smooth(clamp((sin 月亮仰角 − 0.01)/0.2)) */
double WebMoonWeight(double sunElevationDeg, double moonElevationDeg);
/** 網頁月光照雲 uMoonCol＝(0.70, 0.84, 1.15) × min(4, k雲) × 權重，換 UE 單位 × S（S＝大氣頂照度 ÷ 1.7505，和雲的日光、天光同一套） */
Rgb WebMoonCloudColor(double topLux, double sunElevationDeg, double moonElevationDeg, double cloudK = 0.1);
/** 網頁月光的顏色（skyLight.ts _moonCol，線性 (0.55, 0.68, 1.0)）與它的亮度 0.6754 */
Rgb WebMoonLightColor();
double WebMoonLightColorLuminance();
/** 網頁月光照地面的 UE 照度（lux，亮度；垂直於月光的平面）【提案】：
 *  網頁 moonLight 強度＝ground × SUN_K × π × k × (1 − 0.8 × storm)，白天晴天日光＝1.78 × SUN_K × π（顏色 #fff4e0 亮度 0.9134）
 *  → 月光亮度 ÷ 晴天日光亮度＝ground ÷ 1.78 × 0.6754 ÷ 0.9134 × k × (1 − 0.8 storm)（ground 0.24 時 0.0997 × k…）。
 *  網頁白天的日光強度不隨太陽高度變（只換顏色），UE 的日光會被大氣減弱：取 UE 太陽在 25° 時的地面照度當「網頁白天日光」
 *  ＝topLux × 網頁大氣透射（sin 25°、0.5 km，日光顏色加權的亮度）。topLux 120,000 → 約 8,990 lux × k（雲端算的值） */
double WebMoonGroundLux(double topLux, double sunElevationDeg, double moonElevationDeg, double ground, double storm);
/** 網頁畫面值（色調映射前、已乘曝光）→ UE 亮度（cd/m²）＝2^(EV100 − 曝光補償)：UE 的曝光值＝2^補償 ÷ 2^EV100（WebFixedEV100 的同一套） */
double WebDisplayToLuminance(double ev100, double biasEV);

// ---------------------------------------------------------------------------------------------------------------
// 第八輪（2026-12-24）：薄霧的天空色照網頁查表、網頁夜間環境光（島）、月光的雲影
// ---------------------------------------------------------------------------------------------------------------
/** 網頁 DIST_HAZE 的天空色 hzC（VolumetricSky.ts:72 DIST_HAZE_GLSL：FlatSkyRadiance(gFlatCamH, 地平線上 atan 0.035＝2.0045°)）
 *  ＝three-atmosphere GetSkyRadiance（球面查表、鏡頭高度；米氏單次散射從 scattering.a 外插＝網頁執行時 combinedScattering 預設）× SKY_SPECTRAL_RADIANCE_TO_LUMINANCE。
 *  表＝AzrWebSkyHazeTable.inc（tools/ue/sky_horizon_check.py --export 從 assets 的 Bruneton .bin 表 算；網頁執行時是 GPU 用同一組預設參數重算，兩者逐位元相同未驗證）。
 *  回傳相對亮度（大氣頂日光 1.7505，和 WebSkyIrradianceRel 同一套）；高度 0～16 km、太陽仰角 −30°～90°、相對太陽方位 0～180°（超出夾在邊上），三線性內插 */
Rgb WebHazeSkyRel(double camHeightKm, double sunElevationDeg, double relAzimuthDeg);
/** 上面那個換 UE 亮度（cd/m²）：× 大氣頂照度 topLux ÷ 1.7505（不乘 sunK：網頁的天空不受 sunK 影響） */
Rgb WebHazeSkyLux(double topLux, double camHeightKm, double sunElevationDeg, double relAzimuthDeg);
/** MPC 向量 SkyHazeWeb0～8 的方位格數（相對太陽 0、22.5、…、180°） */
constexpr int kWebHazeSkyAz = 9;

/** 網頁場景的天光（skyLight.ts skyBlend＋sceneLights 的 HemisphereLight，WorldView.ts:2341）換成 UE 照度（lux，線性 RGB）：
 *  強度 hemiI＝lerp(NIGHT_AMBIENT 0.36, 天氣 ambient, ambDay) × AMB_K 0.8 × π × (1 − 0.3 rain) × (1 ＋ 0.6 (1 − sunK))；
 *  天空色＝skyHorizon(w, sunY, glow, 0.27)（地平線色往 NIGHT_TINT.horizon 混 1 − ambDay、太陽低時混日光色與散射暖灰）、地面色＝海色往暖灰×0.55 混 0.7×lowSunScatter；
 *  ambDay＝smooth(太陽 −6°～8°)、glow＝smooth(−6°～0°)（AtmosphereCycle.solarLighting）。three.js ColorManagement 關：色碼在 sRGB 值上內插、最後才換線性（色碼 8 位元的捨入沒做）。
 *  天氣：晴（ambient 0.215、地平線 #b9d6ee、海 #1d5682、日光 #fff4e0）和陰雨（0.677、#8c969e、#2b3c47、#cfd6dc、rain 1）照 storm 線性混合【提案】（多雲沒有用）。
 *  換 UE：和月光同一套（WebMoonGroundLux）：÷ 網頁晴天日光 1.78 × SUN_K 1.2 × π × 顏色亮度 0.9134 × UE 太陽 25° 的地面照度。
 *  nightOnly＝true（UE 用的）：再乘 (1 − ambDay)——白天那一份交給 UE 的天光擷取【提案】，太陽 8° 以上是 0。
 *  網頁地形另外有「平地亮度補償」gk（WorldView.ts:2348，夜裡最多 ×1.5、白天約 ×0.69）沒有搬（月光也沒有）——未實測差多少 */
struct WebGroundAmbient { Rgb sky, ground; double ambDay = 1, hemiI = 0; };
WebGroundAmbient WebGroundAmbientLux(double topLux, double sunElevationDeg, double storm, double sunK, bool nightOnly = true);

/** 網頁 45.24 版的月光雲影強度（WorldView.ts:2296 csK、:2512 uCsK）：太陽 −4° 以下而且月亮 sin 仰角 > 0.01 時＝CS_K × 月光權重 k（不乘陰雨），
 *  其他時候雲影沿太陽（月光沒有雲影）→ 0。月亮低時的淡出 smoothstep(0.07, 0.3, sin 月亮仰角) 在著色器（AzrCloud_UE_MoonShadow） */
double WebMoonCloudShadowK(double cloudShadowStrength, double sunElevationDeg, double moonElevationDeg);

}  // namespace azrw
