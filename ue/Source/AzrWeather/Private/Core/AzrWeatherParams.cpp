// AzrWeather 參數組實作（純 C++）
#include "Core/AzrWeatherParams.h"

#include <cmath>
#include <cstdio>
#include <utility>

#include "Core/AzrJsonLite.h"

namespace azrw {
namespace {

const ParamDesc kDescs[kParamCount] = {
#define AZRW_X_DESC(Id, Cat, Kind, Flags, Min, Max, Def, Step, Label, Unit, Web) \
  {#Id, ECat::Cat, EKind::Kind, static_cast<unsigned>(Flags), double(Min), double(Max), double(Def), double(Step), Label, Unit, Web},
  AZR_WEATHER_PARAMS(AZRW_X_DESC)
#undef AZRW_X_DESC
};

double Wrap360(double d) { d = std::fmod(d, 360.0); return d < 0 ? d + 360.0 : d; }

using Ov = std::pair<P, double>;
void ApplyOverrides(Params& p, const std::vector<Ov>& ov) { for (const Ov& o : ov) p.Set(o.first, o.second); }

/** 網頁版的高積雲底＝一般雲頂＋1,500 m；卷雲＝max(10,500 m, 雲塔＋2,500 m)（VolumetricSky.ts 的雲層設定） */
double WebAltoBaseFt(double topFt) { return topFt + 1500.0 / kFt; }
double WebCirrusBaseFt(double towerFt) { const double m = towerFt * kFt + 2500.0; return (m > 10500.0 ? m : 10500.0) / kFt; }

// 各天氣相對預設值（＝網頁 v2 晴天）的改動。數值出處見每一行；沒有網頁對應的是【提案】
std::vector<Ov> WeatherOverrides(int type) {
  switch (static_cast<EWeather>(type)) {
    case EWeather::Clear: return {};
    case EWeather::Cloudy:      // 網頁 VOL_WEATHER.cloudy＋VOL_V2.cloudy
      return {{P::CloudAltoAmount, 0.7}, {P::CloudBaseFt, 5000}, {P::CloudTopFt, 13000}, {P::CloudTowerFt, 32000}, {P::CloudLowFt, 2500},
              {P::CloudCoverage, 0.52}, {P::CloudDensity, 0.2}, {P::SkyHaze, 0.6}, {P::SkyAerial, 0.42}, {P::CloudSkyLight, 0.75},  // 雲影 0.4＝網頁 CS_K.cloudy
              {P::SunCloudLight, 0.72}, {P::CloudSkyGrey, 0.5}, {P::CloudTowerActivity, 0.94}, {P::CloudTowerBreadth, 1.02},
              {P::CloudAnvil, 0.16}, {P::CloudUnderside, 0.76}, {P::CloudAltoBaseFt, WebAltoBaseFt(13000)},
              {P::CloudCirrusBaseFt, WebCirrusBaseFt(32000)}, {P::OceanWaveHeightM, 1.5}, {P::SunCloudShadowStrength, 0.4}, {P::PostWebStorm, 0.45},
              {P::OceanV2Swell, 0.4}, {P::OceanV2Surf, 0.7},      // 新海面【提案】
              {P::SkyNightStars, 0.24}, {P::SkyNightGalaxy, 0}};      // 星星、銀河＝網頁 uNightClarity.cloudy
    case EWeather::Overcast:    // 【提案】網頁沒有「陰」：介於多雲與雨之間、整片層狀、不下雨；霧照網頁（第六輪 ROG 實拍：原本的 UE 霧會在地平線留一條深藍色的海）、雲影 0.3【提案】
      return {{P::CloudAltoAmount, 0.5}, {P::CloudBaseFt, 3500}, {P::CloudTopFt, 12000}, {P::CloudTowerFt, 20000}, {P::CloudLowFt, 2500},
              {P::CloudCoverage, 0.9}, {P::CloudDensity, 0.3}, {P::SkyHaze, 0.65}, {P::SkyAerial, 0.5}, {P::CloudSkyLight, 1.0},
              {P::SunCloudLight, 0.55}, {P::CloudSkyGrey, 0.7}, {P::CloudTowerActivity, 0.5}, {P::CloudTowerBreadth, 0.9},
              {P::CloudAnvil, 0.1}, {P::CloudUnderside, 0.9}, {P::CloudStratiform, 0.8}, {P::CloudCirrusAmount, 0.3},
              {P::CloudAltoBaseFt, WebAltoBaseFt(12000)}, {P::CloudCirrusBaseFt, WebCirrusBaseFt(20000)}, {P::CloudExposure, 0.85},
              {P::OceanWaveHeightM, 1.8}, {P::FogDensity, 0.004}, {P::SunCloudShadowStrength, 0.3}, {P::PostWebStorm, 0.7},
              {P::OceanV2Swell, 0.35}, {P::OceanV2Surf, 0.8}, {P::OceanV2CrestSSS, 0.6},      // 新海面【提案】
              {P::SkyNightStars, 0}, {P::SkyNightGalaxy, 0}};      // 星星、銀河 0【提案】（整片層狀雲）
    case EWeather::Rain:        // 網頁 VOL_WEATHER.storm＋VOL_V2.storm（網頁的 storm 就是陰雨）；雨量、浪是【提案】；霧照網頁 haze 算（原本的【提案】霧濃度 0.01 拿掉：網頁雨天沒有另外的霧）；雲影 0.2＝網頁 CS_K.storm
      return {{P::CloudAltoAmount, 0}, {P::CloudCirrusAmount, 0.5}, {P::CloudBaseFt, 2700}, {P::CloudTopFt, 25000}, {P::CloudTowerFt, 45000},
              {P::CloudLowFt, 2700}, {P::CloudCoverage, 0.78}, {P::CloudDensity, 0.43}, {P::SkyHaze, 0.7}, {P::SkyAerial, 0.6},
              {P::CloudSkyLight, 1.12}, {P::SunCloudLight, 0.5}, {P::CloudSkyGrey, 0.8}, {P::CloudExposure, 0.7}, {P::CloudScattering, 0.2},
              {P::CloudTowerActivity, 1.22}, {P::CloudTowerBreadth, 1.16}, {P::CloudAnvil, 1.0}, {P::CloudUnderside, 1.0},
              {P::CloudAltoBaseFt, WebAltoBaseFt(25000)}, {P::CloudCirrusBaseFt, WebCirrusBaseFt(45000)},
              {P::WeatherRain, 0.6}, {P::OceanWaveHeightM, 2.5}, {P::OceanFoam, 0.45}, {P::CloudWindKt, 30}, {P::SunCloudShadowStrength, 0.2}, {P::PostWebStorm, 1.0},
              {P::OceanV2Swell, 0.2}, {P::OceanV2Surf, 1.2}, {P::OceanV2FetchKm, 200}, {P::OceanV2CrestSSS, 0.5},      // 新海面【提案】
              {P::SkyNightStars, 0}, {P::SkyNightGalaxy, 0}};      // 星星、銀河＝網頁 uNightClarity.storm
    case EWeather::Thunderstorm:      // 【提案】以雨為底：雲塔更多更活躍、砧狀頂、大雨、閃電；霧照網頁（第六輪，同「陰」）；雲影 0.2＝網頁 CS_K.storm
      return {{P::CloudAltoAmount, 0}, {P::CloudCirrusAmount, 0.5}, {P::CloudBaseFt, 2500}, {P::CloudTopFt, 25000}, {P::CloudTowerFt, 50000},
              {P::CloudLowFt, 2500}, {P::CloudCoverage, 0.82}, {P::CloudDensity, 0.5}, {P::SkyHaze, 0.75}, {P::SkyAerial, 0.6},
              {P::CloudSkyLight, 1.12}, {P::SunCloudLight, 0.45}, {P::CloudSkyGrey, 0.85}, {P::CloudExposure, 0.65}, {P::CloudScattering, 0.2},
              {P::CloudTowerAmount, 1.8}, {P::CloudTowerActivity, 1.4}, {P::CloudTowerBreadth, 1.2}, {P::CloudAnvil, 1.0},
              {P::CloudUnderside, 1.0}, {P::CloudAltoBaseFt, WebAltoBaseFt(25000)}, {P::CloudCirrusBaseFt, WebCirrusBaseFt(50000)},
              {P::WeatherRain, 1.0}, {P::WeatherLightning, 6}, {P::OceanWaveHeightM, 3.0}, {P::OceanFoam, 0.6}, {P::FogDensity, 0.012},
              {P::CloudWindKt, 40}, {P::CloudShear, 0.4}, {P::SunCloudShadowStrength, 0.2}, {P::PostWebStorm, 1.0},
              {P::OceanV2Swell, 0.15}, {P::OceanV2Surf, 1.8}, {P::OceanV2Whitecap, 1.3}, {P::OceanV2FetchKm, 300}, {P::OceanV2CrestSSS, 0.4},      // 新海面【提案】
              {P::SkyNightStars, 0}, {P::SkyNightGalaxy, 0}};      // 星星、銀河 0（同雨）
    case EWeather::Fog:         // 【提案】網頁沒有霧天：低雲量、地面濃霧、遠景白茫茫、幾乎無風；UE 霧（FogFromWebHaze 0）；雲影 0.6＝網頁沒列的天氣的預設
      return {{P::CloudCoverage, 0.25}, {P::CloudTowerAmount, 0.2}, {P::SkyHaze, 1.2}, {P::SkyAerial, 0.6}, {P::FogDensity, 0.08},
              {P::FogHeightFalloff, 0.5}, {P::FogVolumetricExtinction, 2.0}, {P::CloudWindKt, 5}, {P::OceanWaveHeightM, 0.4},
              {P::CloudSkyGrey, 0.3}, {P::SunWeatherScale, 0.85}, {P::FogFromWebHaze, 0}, {P::SunCloudShadowStrength, 0.6}, {P::PostWebStorm, 0.3},
              {P::OceanV2Swell, 0.7}, {P::OceanV2Surf, 0.3}, {P::OceanV2Whitecap, 0.5}, {P::OceanV2FetchKm, 50},      // 新海面【提案】
              {P::SkyNightStars, 0.24}, {P::SkyNightGalaxy, 0}};      // 星星 0.24、銀河 0【提案】（同多雲）
    default: return {};
  }
}

// 陰、雨、雷雨的雲和光色在 AzrSkyTable.h 的 WeatherSky()（SkyVariation 蓋上去）；下面這三種的 CloudReal* 只在拍圖清單寫 CloudRealKit 0 時看得到。
// 寫實外觀（CloudLook 1）各天氣相對網頁值的改動。全部【提案】；2026-12-23 對著導演給的參考圖調
// 晴天的布局天空＋大積雲：白天過關時拍照用的整組數值（r12～r13）搬進遊戲預設。0＝關（其他天氣、天空心情用原本的雲）【提案】
const std::vector<Ov>& RealSkyOverrides() {
  static const std::vector<Ov> o = {
    {P::CloudWindKt, 14}, {P::CloudRealSky, 1}, {P::CloudRealLesKm, 60}, {P::CloudRealLesMix, 0.4}, {P::CloudBaseFt, 5000}, {P::CloudLowFt, 5000}, {P::CloudTopFt, 16000},
    {P::CloudRealSkyMid, 0.03}, {P::CloudRealSkyCir, 0.12}, {P::CloudRealAmbFloor, 0.7}, {P::CloudRealAmbient, 2.15}, {P::CloudRealGrey, -0.4}, {P::CloudRealBounce, 2.9},
    {P::CloudRealLesThin, 0.015}, {P::SkyRealAerial, 0.6}, {P::CloudRealMsOcclusion, 0.85}, {P::SunCloudLight, 4}, {P::PostExposureBias, -0.47}, {P::PostContrast, 1.22}, {P::PostSaturation, 1.38},
    {P::CloudRealTorn, 0.25}, {P::CloudRealWispM, 80}, {P::CloudRealBillow, 1.6}, {P::CloudRealFine, 2.8}, {P::CloudRealSoftTopM, 50}, {P::SkyRealMie, 0.0015},
    {P::OceanWaveHeightM, 3.5}, {P::OceanWaveLengthM, 170}, {P::OceanWaveDir, 315}, {P::OceanV2Swell, 0.65}, {P::OceanChoppiness, 1.1}, {P::OceanV2Whitecap, 3}, {P::OceanV2Surf, 1}, {P::OceanV2ShoreFoam, 1.6}};
  return o;
}
std::vector<Ov> RealOverrides(int type) {
  // 雲縫光柱：水氣（米氏散射）加濃、雲影投進大氣，光柱從天空一直畫到海面與地面。不用體積霧：
  //   2026-12-23 單一改動對照，海平線的暗帶就是高度霧的截止距離造成的（霧關掉暗帶消失、光柱還在）
  const std::vector<Ov> shafts = {{P::FogFromWebHaze, 0}, {P::FogDensity, 0},
      {P::SunCloudShadowOnAtmosphere, 1}, {P::SunCloudShadowStrength, 1},
      {P::SkyRealMie, 0.09}, {P::SkyRealAerial, 1.5}, {P::SunRealShaftBloom, 0.02}};
  std::vector<Ov> o;
  switch (static_cast<EWeather>(type)) {
    case EWeather::Cloudy:
      o = shafts;
      o.insert(o.end(), {{P::CloudBaseFt, 8000}, {P::CloudLowFt, 8000}, {P::CloudTopFt, 17000}, {P::CloudTowerFt, 26000}, {P::CloudAltoBaseFt, 24000}, {P::CloudCirrusBaseFt, 33000},
          {P::CloudRealVolKm, 48}, {P::CloudRealVolZ, 1.1}, {P::CloudRealVolGrow, 320}, {P::CloudRealVol2, 200}, {P::CloudCoverage, 0.8}, {P::CloudRealCoverK, 1.1}, {P::CloudRealMapKm, 26}, {P::CloudRealSlopeKm, 0.28}, {P::CloudRealCirAmt, 0.25}, {P::CloudRealStratAmt, 0.2}, {P::CloudRealAmbient, 1.7}});
      break;
    case EWeather::Overcast:
      o = {{P::CloudBaseFt, 4500}, {P::CloudLowFt, 4500}, {P::CloudRealVolKm, 44}, {P::CloudRealVolZ, 0.7}, {P::CloudRealVolGrow, 100}, {P::CloudRealVol2, 0}, {P::CloudRealTowerH, 0}, {P::CloudTopFt, 9000}, {P::CloudTowerFt, 20000}, {P::CloudAltoBaseFt, 20000}, {P::CloudCirrusBaseFt, 33000}, {P::CloudCoverage, 0.95},
          {P::CloudRealDeck, 1}, {P::CloudRealBaseRelief, 500}, {P::CloudRealStratAmt, 0}, {P::CloudRealCirAmt, 0}, {P::CloudRealGrey, 0.8}, {P::CloudRealAmbient, 1.3}, {P::CloudRealBounce, 1.5}, {P::SunCloudShadowStrength, 1}, {P::SunCloudLight, 0.5}, {P::CloudExposure, 1.25},
          {P::FogFromWebHaze, 0}, {P::FogDensity, 0}};      // 同雨、雷雨：高度霧會在海平線留一條暗帶；遠方灰白由大氣做【提案】
      break;
    case EWeather::Rain:
      o = shafts;
      o.insert(o.end(), {{P::CloudBaseFt, 4000}, {P::CloudLowFt, 4000}, {P::CloudRealVolKm, 50}, {P::CloudRealVolZ, 1.35}, {P::CloudRealVolGrow, 380}, {P::CloudRealVol2, 330}, {P::CloudRealTowerH, 0}, {P::CloudTopFt, 7500}, {P::CloudTowerFt, 30000}, {P::CloudAltoBaseFt, 26000}, {P::CloudCirrusBaseFt, 36000}, {P::CloudCoverage, 0.86},
          {P::CloudRealCoverK, 1.15}, {P::CloudRealMapKm, 55}, {P::CloudRealCone, 0.9}, {P::CloudRealTowerK, 0.2}, {P::CloudRealSlopeKm, 0.35}, {P::CloudRealDeck, 0}, {P::CloudRealRainExt, 0.0014}, {P::SkyRealMie, 0.05}, {P::CloudRealBaseRelief, 700}, {P::CloudRealStratAmt, 0.3}, {P::CloudRealCirAmt, 0.2}, {P::CloudRealGrey, 0.75}, {P::CloudRealAmbient, 1.7}, {P::CloudRealBounce, 1.2}, {P::CloudExposure, 0.95}});
      break;
    case EWeather::Thunderstorm:
      o = shafts;
      o.insert(o.end(), {{P::CloudBaseFt, 3500}, {P::CloudLowFt, 3500}, {P::CloudRealVolKm, 60}, {P::CloudRealVolZ, 1.7}, {P::CloudRealVolGrow, 600}, {P::CloudRealVol2, 600}, {P::CloudTopFt, 7500}, {P::CloudTowerFt, 44000}, {P::CloudAltoBaseFt, 30000}, {P::CloudCirrusBaseFt, 44000}, {P::CloudCoverage, 0.8},
          {P::CloudRealMapKm, 60}, {P::CloudRealSlopeKm, 0.32}, {P::CloudRealDeck, 0}, {P::SkyRealMie, 0.015}, {P::SunWeatherScale, 0.3}, {P::SunRealShaftBloom, 0}, {P::CloudRealBaseRelief, 900}, {P::CloudRealCoverK, 1.1}, {P::CloudRealLump, 1}, {P::CloudRealCone, 0.7}, {P::CloudRealTowerH, 0}, {P::CloudRealStratAmt, 0.35}, {P::CloudRealCirAmt, 0.2}, {P::CloudRealGrey, 0.65}, {P::CloudRealAmbient, 1.4}, {P::CloudRealBounce, 1.4}, {P::CloudRealRainExt, 0.0011}, {P::CloudExposure, 0.95}});
      break;
    case EWeather::Fog: o = {{P::SunCloudShadowStrength, 1}}; break;
    default: o = {{P::SunCloudShadowStrength, 1}, {P::SunCloudLight, 2.8}, {P::CloudRealAmbient, 1.85}, {P::CloudRealAmbFloor, 0.9}, {P::CloudRealMsOcclusion, 0.34}, {P::CloudRealVolKm, 0}, {P::CloudRealLesKm, 60}, {P::CloudRealLesGrow, 140}, {P::CloudRealLesThin, 0.3}, {P::CloudRealLesOffN, 3}, {P::CloudRealLesOffE, 7}, {P::CloudRealWarp, 0}, {P::CloudRealLump, 0.1}, {P::CloudRealBillow, 1.4}, {P::CloudRealFine, 2.2}, {P::CloudRealTorn, 0.8}, {P::CloudRealWispM, 220}, {P::SkyRealMie, 0.002}, {P::OceanRealTint, 0.6}, {P::OceanRoughness, 0.45}, {P::PostSaturation, 1.3}, {P::PostExposureBias, -0.2}, {P::PostContrast, 1.15}, {P::SkyRealAerial, 1.4}, {P::CloudRealGrey, 0}, {P::CloudRealCoverK, 1.22}, {P::CloudRealStratAmt, 0.1}, {P::CloudRealCirAmt, 0.2}, {P::SkyNightStars, 0.6}, {P::SkyNightGalaxy, 0.6},
          // r13 的海：倒影收淡（白雲的倒影抹在海面上會把漸層蓋成灰的）、浪加大、天光擷取加細
          {P::OceanWaveHeightM, 3.5}, {P::OceanWaveLengthM, 170}, {P::OceanV2Swell, 0.65}, {P::OceanChoppiness, 1.1}, {P::OceanV2Whitecap, 3}, {P::OceanV2Surf, 1}, {P::OceanV2ShoreFoam, 1.6}, {P::SkyLightCubemapRes, 1024}}; break;
  }
  return o;
}
// 寫實外觀不分天氣的欄位（切回網頁雲時還原成總表預設）
const std::vector<Ov>& RealGlobals() {
  static const std::vector<Ov> g = {{P::PostWebTonemap, 0}, {P::PostWebLook, 0}, {P::PostExposureBias, -0.6}, {P::SkyDistHaze, 0}, {P::PostBloom, 0.35}, {P::SkyLightCubemapRes, 1024}, {P::OceanGrid, 0}, {P::OceanRoughness, 0.7}, {P::OceanReflection, 0.4}, {P::SkyAerialLinearFix, 0}, {P::PostSaturation, 1.2}, {P::PostContrast, 1.1},
                                    {P::CloudShadowTracingKm, 8}, {P::CloudShadowSamples, 4}, {P::CloudViewSamples, 43}, {P::CloudTracingMaxKm, 100}};
  return g;
}

struct Mood { const char* key; const char* label; std::vector<Ov> ov; };
// 網頁 src/render/skyMood.ts 的 SKY_MOODS（數值照抄；那邊本身就是【提案】）。topFt 有改的，高積雲底跟著網頁公式算
const std::vector<Mood>& Moods() {
  static const std::vector<Mood> m = {
    {"cumulus", "積雲晴天（目前的樣子）", {}},
    {"towering", "午後對流：大塊積雲、雲塔多", {{P::CloudCoverage, 0.46}, {P::CloudTowerAmount, 1.6}, {P::CloudTowerActivity, 0.95}, {P::CloudTowerBreadth, 0.9}, {P::CloudAnvil, 0.02}, {P::CloudUnderside, 0.62}, {P::SkyHaze, 0.45}}},
    {"fair", "淡積雲：滿天小朵平頂積雲", {{P::CloudCoverage, 0.32}, {P::CloudTowerAmount, 0}, {P::CloudTopFt, 11500}, {P::CloudAltoBaseFt, WebAltoBaseFt(11500)}, {P::CloudBaseRelief, 0.6}, {P::CloudTowerActivity, 0.4}, {P::CloudTowerBreadth, 0.75}, {P::CloudAnvil, 0}, {P::CloudUnderside, 0.35}}},
    {"veil", "薄雲舒適晴天：高空一層薄紗，陽光柔和", {{P::CloudCoverage, 0.22}, {P::CloudTowerAmount, 0.2}, {P::CloudCirrusAmount, 8}, {P::CloudCirrusSparsity, 0.8}, {P::SunWeatherScale, 0.72}, {P::SunCloudLight, 0.8}, {P::SkyHaze, 0.55}, {P::CloudSkyLight, 0.58}, {P::CloudSkyGrey, 0.15}}},
    {"cirrus", "卷雲晴天：低空幾乎沒雲、高空一絲絲卷雲", {{P::CloudCoverage, 0.18}, {P::CloudTowerAmount, 0.2}, {P::CloudCirrusAmount, 5}, {P::CloudCirrusSparsity, 1.4}}},
    {"alto", "高積雲晴天：中高空一片片魚鱗狀小雲", {{P::CloudCoverage, 0.24}, {P::CloudTowerAmount, 0.2}, {P::CloudAltoAmount, 1.4}}},
    {"clear", "萬里無雲（近乎）：零星小朵淡積雲", {{P::CloudCoverage, 0.21}, {P::CloudTowerAmount, 0}, {P::CloudTopFt, 11000}, {P::CloudAltoBaseFt, WebAltoBaseFt(11000)}, {P::CloudBaseRelief, 0.6}, {P::CloudCirrusAmount, 0.2}, {P::SkyHaze, 0.25}, {P::SkyAerial, 0.24}, {P::CloudTowerActivity, 0.35}, {P::CloudTowerBreadth, 0.7}, {P::CloudAnvil, 0}, {P::CloudUnderside, 0.3}}},
    {"crisp", "雨後清透：空氣乾淨、遠處清楚、輪廓銳利", {{P::CloudCoverage, 0.36}, {P::CloudTowerAmount, 0.8}, {P::SkyHaze, 0.15}, {P::SkyAerial, 0.2}}},
    {"hazy", "悶熱霾晴：遠處白茫茫、陽光稍弱", {{P::CloudCoverage, 0.3}, {P::CloudTowerAmount, 0.6}, {P::SkyHaze, 0.85}, {P::SkyAerial, 0.42}, {P::SunWeatherScale, 0.88}, {P::CloudSkyGrey, 0.1}}},
    {"broken", "多雲時晴：雲很多、陽光從雲縫照下來", {{P::CloudCoverage, 0.52}, {P::CloudTowerAmount, 0.7}, {P::SunWeatherScale, 0.95}, {P::CloudTowerActivity, 0.7}, {P::CloudTowerBreadth, 0.85}, {P::CloudAnvil, 0.02}, {P::CloudUnderside, 0.7}}},
    {"isolated", "孤立雲塔：天空乾淨，只有零星幾座巨大雲塔", {{P::CloudCoverage, 0.14}, {P::CloudTowerAmount, 0.55}, {P::CloudTowerActivity, 1.0}, {P::CloudTowerBreadth, 0.95}, {P::CloudAnvil, 0.02}, {P::CloudUnderside, 0.6}}},
  };
  return m;
}

const char* const kWeatherKeys[] = {"clear", "cloudy", "overcast", "rain", "thunderstorm", "fog"};
const char* const kWeatherLabels[] = {"晴", "多雲", "陰", "雨", "雷雨", "霧"};

}  // namespace

const ParamDesc& Desc(P p) { return kDescs[static_cast<int>(p)]; }
const ParamDesc& DescAt(int i) { return kDescs[i]; }

int FindParam(const std::string& key) {
  for (int i = 0; i < kParamCount; i++) if (key == kDescs[i].key) return i;
  return -1;
}

const char* CategoryLabel(ECat c) {
  switch (c) {
    case ECat::Time: return "時間";
    case ECat::Light: return "光照（太陽、月亮）";
    case ECat::ColorTemp: return "色溫";
    case ECat::Fill: return "打光";
    case ECat::Atmos: return "大氣";
    case ECat::Fog: return "霧";
    case ECat::Cloud: return "主雲層";
    case ECat::CloudHigh: return "高積雲與卷雲";
    case ECat::CloudReal: return "寫實雲（外觀開關與造形）";
    case ECat::CloudWind: return "風與雲的演變";
    case ECat::CloudQuality: return "雲的取樣品質";
    case ECat::Weather: return "天氣";
    case ECat::Ocean: return "海面";
    case ECat::Post: return "曝光與調色";
    default: return "?";
  }
}

std::vector<const char*> EnumLabels(P p) {
  if (p == P::WeatherType) return {kWeatherLabels[0], kWeatherLabels[1], kWeatherLabels[2], kWeatherLabels[3], kWeatherLabels[4], kWeatherLabels[5]};
  if (p == P::CloudLook) return {"網頁雲", "寫實雲與光柱"};
  if (p == P::PostExposureMode) return {"自動", "固定", "網頁"};
  if (p == P::CloudSkyIrradiance) return {"UE 天光", "網頁（每步依高度）", "網頁省略版（底頂內插）"};
  if (p == P::SkyAerialMode) return {"第三輪（雲與場景同倍率）", "模式 A（全畫面 1）", "模式 B（雲材質補足）"};
  return {};
}

const char* WeatherKey(int type) { return type >= 0 && type < static_cast<int>(EWeather::Count) ? kWeatherKeys[type] : "clear"; }
const char* WeatherLabel(int type) { return type >= 0 && type < static_cast<int>(EWeather::Count) ? kWeatherLabels[type] : "?"; }

double ClampParam(P p, double x) {
  const ParamDesc& d = Desc(p);
  if (!std::isfinite(x)) return d.def;
  if (d.kind == EKind::Angle) return Wrap360(x);
  if (d.kind == EKind::Int || d.kind == EKind::Enum || d.kind == EKind::Bool) x = std::floor(x + 0.5);
  if (x < d.minV) x = d.minV;
  if (x > d.maxV) x = d.maxV;
  return x;
}

Params::Params() { for (int i = 0; i < kParamCount; i++) v[i] = kDescs[i].def; }
void Params::ClampAll() { for (int i = 0; i < kParamCount; i++) v[i] = ClampParam(static_cast<P>(i), v[i]); }
bool Params::operator==(const Params& o) const {
  for (int i = 0; i < kParamCount; i++) if (v[i] != o.v[i]) return false;
  return true;
}

double Ease(double t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }

Params Lerp(const Params& a, const Params& b, double t, unsigned onlyFlags) {
  Params r = b;
  for (int i = 0; i < kParamCount; i++) {
    const ParamDesc& d = kDescs[i];
    if (onlyFlags && !(d.flags & onlyFlags)) continue;
    switch (d.kind) {
      case EKind::Float: r.v[i] = a.v[i] + (b.v[i] - a.v[i]) * t; break;
      case EKind::Angle: {
        double dd = std::fmod(b.v[i] - a.v[i] + 540.0, 360.0) - 180.0;      // 最短弧（−180～180）
        r.v[i] = Wrap360(a.v[i] + dd * t);
        break;
      }
      default: r.v[i] = t >= 0.5 ? b.v[i] : a.v[i]; break;
    }
  }
  return r;
}

void CopyFlagged(Params& dst, const Params& src, unsigned flags) {
  for (int i = 0; i < kParamCount; i++) if (kDescs[i].flags & flags) dst.v[i] = src.v[i];
}
void CopyCategory(Params& dst, const Params& src, ECat c) {
  for (int i = 0; i < kParamCount; i++) if (kDescs[i].cat == c) dst.v[i] = src.v[i];
}

std::string ToJson(const Params& p, const std::string& name) {
  std::string o = "{\n  \"format\": \"AzrWeatherPreset\",\n  \"version\": 1,\n  \"name\": \"" + json::Escape(name) + "\",\n  \"params\": {\n";
  for (int i = 0; i < kParamCount; i++) {
    const ParamDesc& d = kDescs[i];
    const double x = (d.kind == EKind::Float || d.kind == EKind::Angle) ? p.v[i] : std::floor(p.v[i] + 0.5);
    o += "    \"";
    o += d.key;
    o += "\": " + json::NumberToString(x) + (i + 1 < kParamCount ? ",\n" : "\n");
  }
  o += "  }\n}\n";
  return o;
}

JsonLoadResult FromJson(const std::string& text, Params& inout) {
  JsonLoadResult r;
  json::Value root;
  if (!json::Parse(text, root, r.error)) return r;
  if (!root.IsObject()) { r.error = "最外層不是物件"; return r; }
  const json::Value* params = root.Find("params");
  if (const json::Value* f = root.Find("format")) {
    if (!f->IsString() || f->str != "AzrWeatherPreset") { r.error = "format 不是 AzrWeatherPreset"; return r; }
    if (const json::Value* ver = root.Find("version")) {
      if (!ver->IsNumber() || ver->num > 1) r.warnings.push_back("版本比這個程式新（" + json::NumberToString(ver->NumberOr(0)) + "），照第 1 版讀");
    }
    if (!params || !params->IsObject()) { r.error = "缺 params 物件"; return r; }
  } else if (!params) {
    params = &root;      // 直接是 { 識別名: 數值 }
  }
  if (const json::Value* n = root.Find("name")) if (n->IsString()) r.name = n->str;
  Params tmp = inout;
  for (const auto& kv : params->obj) {
    const int idx = FindParam(kv.first);
    if (idx < 0) { r.warnings.push_back("不認得的參數：" + kv.first); continue; }
    double x;
    if (kv.second.IsNumber()) x = kv.second.num;
    else if (kv.second.IsBool()) x = kv.second.b ? 1 : 0;
    else { r.warnings.push_back("不是數字：" + kv.first); continue; }
    const double c = ClampParam(static_cast<P>(idx), x);
    const EKind k = kDescs[idx].kind;
    if (c != x && !(k == EKind::Angle) && !((k == EKind::Int || k == EKind::Enum || k == EKind::Bool) && std::fabs(c - x) < 0.5))
      r.warnings.push_back("超出範圍、已夾住：" + kv.first + " " + json::NumberToString(x) + " → " + json::NumberToString(c));
    tmp.v[idx] = c;
    r.applied++;
  }
  inout = tmp;
  r.ok = true;
  return r;
}

std::vector<std::string> BuiltinPresetKeys() {
  std::vector<std::string> k;
  for (int i = 0; i < static_cast<int>(EWeather::Count); i++) k.push_back(kWeatherKeys[i]);
  for (const Mood& m : Moods()) k.push_back(std::string("mood_") + m.key);
  return k;
}

std::string BuiltinPresetLabel(const std::string& key) {
  for (int i = 0; i < static_cast<int>(EWeather::Count); i++) if (key == kWeatherKeys[i]) return kWeatherLabels[i];
  for (const Mood& m : Moods()) if (key == std::string("mood_") + m.key) return std::string("晴天樣貌：") + m.label;
  return key;
}

static void ApplyWeather(Params& p, int type, bool layoutSky) {
  if (type < 0 || type >= static_cast<int>(EWeather::Count)) type = 0;
  Params w;      // 預設值（晴）
  ApplyOverrides(w, WeatherOverrides(type));
  // 調色與海面粗糙度：寫實外觀先用共同值、天氣可以再改；網頁外觀照舊不動（保留使用者調的值）
  const bool real = p.I(P::CloudLook) == 1;
  for (P f : {P::PostExposureBias, P::PostSaturation, P::PostContrast, P::OceanRoughness}) w[f] = p[f];
  if (real) for (const Ov& o : RealGlobals()) w.Set(o.first, o.second);
  // 寫實外觀：舊海面的白浪畫出來是一條條短白線（2026-12-23 實拍）→ 關；舊海面浪高至少 2 m（不然像鏡子）。
  //   新海面（OceanV2 1）有自己的白浪（OceanV2Whitecap），浪高照天氣（晴 1 m 的平靜海面），不套用這個下限
  if (real) {
    ApplyOverrides(w, RealOverrides(type)); w.Set(P::OceanFoam, 0);
    if (type == 0 && layoutSky) ApplyOverrides(w, RealSkyOverrides());
    if (p.I(P::OceanV2) == 0) w.Set(P::OceanWaveHeightM, w[P::OceanWaveHeightM] < 2 ? 2 : w[P::OceanWaveHeightM]);
  }
  CopyFlagged(p, w, FW);
  p[P::WeatherType] = type;
}

void ApplyWeatherType(Params& p, int type) { ApplyWeather(p, type, true); }

void ApplyLook(Params& p, int look) {
  static const Params d;
  for (const Ov& o : RealGlobals()) p.Set(o.first, look == 1 ? o.second : d[o.first]);
  p[P::CloudLook] = look == 1 ? 1 : 0;
  ApplyWeatherType(p, p.I(P::WeatherType));
}
Params GameDefaults() { Params p; ApplyLook(p, 1); return p; }
double RainDuskEV(double el) { return Ease((18.0 - el) / 11.0) * Ease((el + 10.0) / 8.0); }
double RealDuskEV(double el) {
  auto s = [](double a, double b, double x) { return Ease((x - a) / (b - a)); };
  // 太陽下去以後少補一點（原本 -3 度補到最多，天空反而比日落亮，像白天）；太陽還在時和 -13 度以下不變【提案】
  return 3.0 * s(6.0, -4.0, el) - 0.5 * s(0.0, -4.0, el) - 1.5 * s(-6.0, -13.0, el);
}

bool BuiltinPreset(const std::string& key, Params& out, int look) {
  out = look == 1 ? GameDefaults() : Params();
  for (int i = 0; i < static_cast<int>(EWeather::Count); i++) {
    if (key == kWeatherKeys[i]) { ApplyWeatherType(out, i); return true; }
  }
  for (const Mood& m : Moods()) {
    if (key == std::string("mood_") + m.key) { if (!m.ov.empty()) ApplyWeather(out, 0, false); ApplyOverrides(out, m.ov); out[P::WeatherType] = 0; return true; }
  }
  return false;
}

int DaysInMonth(int year, int month) {
  static const int d[12] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (month < 1 || month > 12) return 31;
  if (month == 2 && ((year % 4 == 0 && year % 100 != 0) || year % 400 == 0)) return 29;
  return d[month - 1];
}

void AdvanceClock(Params& p, double realSeconds) {
  const double rate = p[P::TimeRate];
  if (!(rate > 0) || !(realSeconds > 0)) return;
  double h = p[P::TimeHour] + realSeconds * rate / 3600.0;
  int y = p.I(P::TimeYear), m = p.I(P::TimeMonth), d = p.I(P::TimeDay);
  if (d > DaysInMonth(y, m)) d = DaysInMonth(y, m);
  while (h >= 24.0) {
    h -= 24.0;
    if (++d > DaysInMonth(y, m)) { d = 1; if (++m > 12) { m = 1; y++; } }
  }
  if (y > static_cast<int>(Desc(P::TimeYear).maxV)) { y = static_cast<int>(Desc(P::TimeYear).maxV); m = 12; d = 31; h = 23.99; }
  p[P::TimeYear] = y; p[P::TimeMonth] = m; p[P::TimeDay] = d; p[P::TimeHour] = h;
}

SkyTime ToSkyTime(const Params& p) {
  SkyTime t;
  t.year = p.I(P::TimeYear);
  t.month = p.I(P::TimeMonth);
  t.day = p.I(P::TimeDay);
  const int dim = DaysInMonth(t.year, t.month);
  if (t.day > dim) t.day = dim;      // 2 月 31 日這種面板組合 → 當月最後一天
  t.hourLocal = p[P::TimeHour];
  t.utcOffset = p[P::TimeUtcOffset];
  return t;
}
GeoPos ToGeo(const Params& p) { return GeoPos{p[P::TimeLatitude], p[P::TimeLongitude]}; }

void WeatherBlender::Begin(const Params& fromApplied, double durationSec) {
  from_ = fromApplied;
  t_ = 0;
  dur_ = durationSec;
  active_ = durationSec > 0;
}
void WeatherBlender::Tick(double dt) {
  if (!active_) return;
  t_ += dt > 0 ? dt : 0;
  if (t_ >= dur_) active_ = false;
}
double WeatherBlender::Progress() const { return active_ ? (dur_ > 0 ? t_ / dur_ : 1.0) : 1.0; }
Params WeatherBlender::Applied(const Params& target) const {
  if (!active_) return target;
  return Lerp(from_, target, Ease(Progress()), FW);
}

double HorizonCumulusAmount(const Params& p) {
  return p.I(P::CloudLook) == 1 && p[P::CloudRealKit] > 0.5 && p[P::CloudRealKitFar] > 0.0 ? 0.0 : p[P::SkyHorizonCumulus];
}

bool KitRoundAir(const Params& p) {
  return p.I(P::CloudLook) == 1 && p[P::CloudRealKit] > 0.5 && p[P::CloudRealKitRound] > 0.5 && (p[P::CloudRealKitHaze] > 0.0 || p[P::CloudRealKitCity] > 0.0 || p[P::CloudRealKitUnder] > 0.0 || p[P::CloudRealKitFar] > 0.0);
}

double KitSheetTopM(const Params& p) {
  if (p.I(P::CloudLook) != 1 || p[P::CloudRealKit] <= 0.5 || p[P::CloudRealKitCSheet] <= 0.5 || p[P::CloudRealKitCAmt] <= 0.0) return 0.0;
  // CDir 小數 .01～.25 那一組比較低的一層（m）；量是 0 的層不算
  static const double kLow[25] = {11600, 7800, 8200, 11200, 11600, 8600, 7600, 10800, 11400, 12000, 11600, 10100, 11800, 11800, 11600, 11900, 11800, 11500, 11200, 11600, 11600, 11400, 11800, 11700, 11800};
  const double c = p[P::CloudRealKitCDir];
  const int n = static_cast<int>(std::floor((c - std::floor(c)) * 100.0 + 0.5)) - 1;
  return (n < 0 || n > 24 ? p[P::CloudRealKitCBaseM] : kLow[n]) + 250.0 - 2000.0;      // 2,000＝AZR_KIT_SHEET1
}

double KitFarTopM(const Params& p) {
  if (p.I(P::CloudLook) != 1 || p[P::CloudRealKit] <= 0.5 || p[P::CloudRealKitRound] <= 0.5 || p[P::CloudRealKitFar] <= 0.0 || p[P::CloudRealKitCAmt] > 0.0) return 0.0;
  double top = 500.0;
  const auto up = [&top](double z) { if (z > top) top = z; };
  if (p[P::CloudRealKitACov] > 0.0) up(p[P::CloudRealKitABaseM] + 1.3 * p[P::CloudRealKitAThickM] + 120.0 + 1500.0);      // ＋1,500：爬到雲上時換成高空那一套雲堆
  if (p[P::CloudRealKitBCov] > 0.0) up(p[P::CloudRealKitBBaseM] + 1.3 * p[P::CloudRealKitBThickM] + 120.0);
  if (p[P::CloudRealKitUCov] > 0.0) up(p[P::CloudRealKitUBaseM] + 1.1 * p[P::CloudRealKitUThickM] + 120.0);
  if (p[P::CloudRealKitFront] > 0.0) up(4300.0 + 100.0);
  if (p[P::CloudRealKitFog] > 0.0) up(p[P::CloudRealKitFogTopM] + 410.0);
  if (p[P::CloudRealKitHaze] > 0.0 || p[P::CloudRealKitCity] > 0.0) up(5200.0);      // 貼海的空氣層從鏡頭上方起算：鏡頭在一般雲頂 16,000 ft 以下都要包得到
  return top;
}

int KitLite(const Params& p) {
  static const P both[] = {P::CloudRealKitFog, P::CloudRealKitUnder, P::CloudRealKitHaze, P::CloudRealKitCity, P::CloudRealKitFan, P::CloudRealKitBeam, P::CloudRealKitFront, P::CloudRealKitRain, P::CloudRealKitBand, P::CloudRealKitDayVeil, P::CloudRealKitRelief, P::CloudRealKitUBelly, P::CloudRealKitUJoin};
  static const P deck[] = {P::CloudRealKitUCov, P::CloudRealKitUTuft, P::CloudRealKitUNear, P::CloudRealKitUVeil, P::CloudRealKitULow};
  static const P sea[] = {P::CloudRealKitFull, P::CloudRealKitBLong, P::CloudRealKitSunSoft, P::CloudRealKitSplit, P::CloudRealKitFarMid, P::CloudRealKitAVary, P::CloudRealKitThin};
  for (P q : both) if (p[q] != 0.0) return 0;
  bool d = true, s = true;
  for (P q : deck) d = d && p[q] == 0.0;
  for (P q : sea) s = s && p[q] == 0.0;
  return d ? 1 : s ? 2 : 0;
}

CloudLayerKm CloudLayerExtent(const Params& p, double planetRadiusKm, double traceKm) {
  const double lowest = (p[P::CloudLowFt] < p[P::CloudBaseFt] ? p[P::CloudLowFt] : p[P::CloudBaseFt]) * kFt;
  double bottom = lowest - 1500.0;
  if (p.I(P::CloudLook) == 1) { const double b = lowest - 400.0 - p[P::CloudRealUnderM] - 0.5 * (p[P::CloudRealBaseVar] + p[P::CloudRealBaseRelief]); if (b < bottom) bottom = b; if (p[P::CloudRealVolKm] > 1.0 && lowest - 1700.0 * p[P::CloudRealVolZ] < bottom) bottom = lowest - 1700.0 * p[P::CloudRealVolZ]; }      // 雲往下長
  const double floorM = p.I(P::CloudLook) == 1 ? p[P::CloudRealFloorM] : 150.0;
  if (bottom < floorM) bottom = floorM;
  if (p.I(P::CloudLook) == 1 && p[P::WeatherRain] > 0) bottom = 20.0;      // 雨幕從雲底畫到海面
  if (p.I(P::CloudLook) == 1 && p[P::CloudRealKit] > 0.5 && p[P::CloudRealKitFog] > 0.0 && p[P::CloudRealKitFogTopM] - 570.0 < bottom) bottom = p[P::CloudRealKitFogTopM] - 570.0 > 20.0 ? p[P::CloudRealKitFogTopM] - 570.0 : 20.0;      // 山谷雲霧（AzrValleyFog_In 的下緣）
  if (KitRoundAir(p)) bottom = 20.0;      // 擦過海面的視線在 6～16 km 外只剩幾十公尺高
  double top = p[P::CloudTowerFt];
  if (p[P::CloudTopFt] > top) top = p[P::CloudTopFt];
  if (p[P::CloudAltoAmount] > 0) { const double a = p[P::CloudAltoBaseFt] + p[P::CloudAltoThickFt]; if (a > top) top = a; }
  if (p[P::CloudCirrusAmount] > 0) { const double c = p[P::CloudCirrusBaseFt] + p[P::CloudCirrusThickFt]; if (c > top) top = c; }
  // 平面世界放在 UE 的球殼大氣裡：雲層頂要多留 d²/2R（追蹤距離 d＝300 km、R＝6,360 km → 7.075 km），否則遠處卷雲、塔頂會被切平
  const double R = planetRadiusKm > 1.0 ? planetRadiusKm : kDefaultPlanetRadiusKm;
  const double dLow = p[P::CloudTracingMaxKm];
  const double d = traceKm >= 0.0 ? traceKm : dLow;
  CloudLayerKm r;
  r.flatMarginKm = d * d / (2.0 * R);
  // 第六輪：比 CloudTracingMaxKm 長的追蹤（高空模式）不整層加厚，只保證「一般雲頂（雲海）」在追蹤距離處還在球殼裡：
  //   球殼加厚會讓雲影圖、雲自身陰影的固定步數攤到更厚的一層（步長變粗、雲在雲頂以下的樣子跟著變）。
  //   餘裕＝max(CloudTracingMaxKm²/2R, 雲海頂＋300 m＋d²/2R − 最高層頂 − 300 m)；最高層（卷雲、雲塔）在 CloudTracingMaxKm 以外的頂端可能被切掉一點
  //   （晴天 300 km 處的雲塔頂最多 1.8 km；第五輪是那麼遠根本畫不到）
  if (traceKm > dLow && dLow >= 0.0)
  {
    const double lowM = dLow * dLow / (2.0 * R) * 1000.0;
    const double deckNeedM = p[P::CloudTopFt] * kFt + d * d / (2.0 * R) * 1000.0 - top * kFt;
    r.flatMarginKm = (lowM > deckNeedM ? lowM : deckNeedM) / 1000.0;
  }
  double cloudTopM = top * kFt;
  // 遠雲（KitFar）又沒有高空雲：雲層頂收到真的有雲的高度，斜斜往上看的視線不再把步數花在上面十公里的空氣裡【提案】。
  //   只在有給追蹤距離、又不是高空模式時收；沒給的呼叫（網頁天光用的雲層最高點）照舊
  if (traceKm >= 0.0 && traceKm <= dLow) { const double k = KitFarTopM(p); if (k > 0.0 && k < cloudTopM) cloudTopM = k; }
  const double topM = cloudTopM + 300.0 + r.flatMarginKm * 1000.0;
  r.bottomKm = bottom / 1000.0;
  r.heightKm = (topM - bottom) / 1000.0;
  if (r.heightKm < 0.1) r.heightKm = 0.1;
  return r;
}

bool CloudTraceHigh(const Params& p, double camZM, bool wasHigh) {
  if (!(p[P::CloudTracingHighKm] > p[P::CloudTracingMaxKm])) return false;
  const double top = p[P::CloudTopFt] * kFt;
  return camZM > top + (wasHigh ? 100.0 : 300.0);
}

double CloudTraceKm(const Params& p, bool high) {
  const double lo = p[P::CloudTracingMaxKm], hi = p[P::CloudTracingHighKm];
  return high && hi > lo ? hi : lo;
}

double CloudTraceSampleK(const Params& p, bool high) {
  const double lo = p[P::CloudTracingMaxKm];
  return lo > 0.0 ? CloudTraceKm(p, high) / lo : 1.0;
}

double WrapPeriod(double v, double period) {
  if (!(period > 0)) return v;
  double r = std::fmod(v, period);
  if (r < 0) r += period;
  if (r >= period) r = 0;      // fmod 的進位邊界
  return r;
}

double CloudCostEstimate(const Params& p) {
  const Params d;
  const double view = p[P::CloudViewSamples] / d[P::CloudViewSamples];
  const double shadow = (p[P::CloudShadowSamples] / d[P::CloudShadowSamples]) * (p[P::CloudShadowTracingKm] / d[P::CloudShadowTracingKm]);
  const double dist = std::sqrt(p[P::CloudTracingMaxKm] / d[P::CloudTracingMaxKm]);
  return view * (0.5 + 0.5 * shadow) * dist;
}

}  // namespace azrw
