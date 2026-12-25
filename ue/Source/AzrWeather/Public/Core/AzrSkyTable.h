// 天空表：遊戲裡會輪到的天空（純 C++，不依賴 UE）。加一套天空＝在 SkyTable() 裡加一列，其他程式都不用改。
//   一列：{編號, "代號", "名稱", 適用時段, 權重, {參數…}}
//     編號：WeatherSkyPick 用它指定，發出去就不要改、不要重複；0 保留給「原本的天空」
//     時段：Morning、Day、Dusk、Night，可以用 | 合併；權重 0＝不會自動輪到，只能指定
//     參數：K(名稱, 值)＝CloudRealKit 開頭的參數（和拍圖清單的大寫參數同名）；V(名稱, 值)＝其他參數的全名（清單裡 _ 開頭的）
//     沒寫的 CloudRealKit* 用總表預設；沒寫的其他參數用遊戲原本的值
//   由拍圖清單產生一列：python tools/ue/sky_row.py <清單.py> <那一張的名字>
#pragma once
#include <utility>
#include <vector>

#include "Core/AzrWeatherParams.h"

namespace azrw {

/** 進遊戲（不是拍圖）時要不要自動換天空。false＝維持原本的天空；命令列 -AzrSky= 永遠優先 */
constexpr bool kSkyAutoInGame = false;

enum : unsigned { Morning = 1u, Day = 2u, Dusk = 4u, Night = 8u };
constexpr int kSkySlots = 4;

struct SkyEntry {
  int id;
  const char* key;
  const char* label;
  unsigned slots;
  int weight;
  std::vector<std::pair<P, double>> ov;
};

// clang-format off
#define K(Name, Value) {P::CloudRealKit##Name, Value}
#define V(Name, Value) {P::Name, Value}
/** 每一套元件天空共用的值（k1.py 的 kit() 固定帶的） */
inline const std::vector<std::pair<P, double>>& SkyCommon() {
  static const std::vector<std::pair<P, double>> c = {V(PostBloom, 0.3)};
  return c;
}
inline const std::vector<SkyEntry>& SkyTable() {
  static const std::vector<SkyEntry> t = {
    // 只在 16.6 時拍過；早上、夜晚先借用，等那兩個時段有自己的天空再改成只剩 Day
    {1, "k5a", "平常的藍天", Morning | Day | Night, 10,
      {K(ACov, 0.78), K(ABaseM, 1700), K(AThickM, 720), K(AKm, 87.1), K(ADir, 294.9), K(AOffE, 11.35), K(AOffN, 8.7),
       K(BCov, 0.2), K(BBaseM, 3900), K(BThickM, 220), K(BMix, 1), K(CAmt, 0), K(Shade, 3), K(Dens, 0.022)}},
    // 在 17.75 時拍過
    {2, "k9b", "紫橘日落", Dusk, 10,
      {K(ACov, 0.66), K(ABaseM, 2400), K(AThickM, 800), K(AKm, 66.8), K(ADir, 327.7), K(AOffE, -7.91), K(AOffN, -39.5),
       K(BCov, 0.3), K(BBaseM, 5200), K(BThickM, 200), K(BMix, 1), K(CAmt, 0), K(Warm, 0.3), K(Shade, 1.3), V(PostRealDuskEV, 0.2)}},
  };
  return t;
}
/** 陰、雨、雷雨固定用的天空：換到這種天氣時一定用它（不看 WeatherSkyAuto／WeatherSkyPick）。其他天氣回傳 nullptr。數值全部【提案】
 *  三種的雲用同一份花樣（AKm、ADir、位移相同）：陰→雨→雷雨之間雲不用先散掉，直接變低、變厚、變暗
 *  共同點：連片雲蓋滿（Full 1，只用一層：從下面看和墊兩層一樣，少算一層）、空氣灰（瑞利低、水氣淡而散）、不投光柱 */
inline const SkyEntry* WeatherSky(int type) {
  static const std::vector<std::pair<P, double>> common = {
    K(ACov, 1), K(Full, 1), K(AKm, 90), K(ADir, 268.8), K(AOffE, 3), K(BCov, 0), K(CAmt, 0),
    K(DayTone, 0.6), K(Dens, 0.03), K(Round, 1), K(Far, 1), K(FarMid, 2),
    V(SkyRealMie, 0.03), V(SkyMieAnisotropy, 0.35), V(SkyRealAerial, 0.6), V(CloudTracingMaxKm, 190), V(SunCloudLight, 0.6),
    V(CloudRealMsOcclusion, 0.85), V(SunCloudShadowOnAtmosphere, 0), V(SunRealShaftBloom, 0), V(MoonWebCloud, 0.02)};      // 雲蓋滿的夜裡月光只剩一點，不然半夜比黃昏還亮
  auto make = [](int id, const char* key, const char* label, std::vector<std::pair<P, double>> own) {
    own.insert(own.end(), common.begin(), common.end());
    return SkyEntry{id, key, label, Morning | Day | Dusk | Night, 0, own};
  };
  static const SkyEntry overcast = make(9002, "overcast", "陰天：整片灰雲", {
    K(ABaseM, 1250), K(AThickM, 850), K(Shade, 2.6), K(ARag, 0.9), K(UpDet, 0.4), K(Wide, 1), K(Gray, 1), K(Rain, 0.25),      // 很淡的遠方雨霧：傍晚貼海那條才不會被夕陽染紅
   
    V(SkyRayleighScale, 0.012), V(PostExposureBias, -0.4), V(PostContrast, 1.15), V(PostSaturation, 0.8)});
  static const SkyEntry rain = make(9003, "rain", "雨：低灰雲、遠方雨幕", {
    K(ABaseM, 900), K(AThickM, 1000), K(Shade, 2), K(ARag, 1.1), K(UpDet, 0.8), K(Wide, 1), K(Gray, 1), K(Rain, 0.7),
    V(SkyRayleighScale, 0.012), V(PostExposureBias, -0.65), V(PostContrast, 1.2), V(PostSaturation, 0.6)});
  static const SkyEntry thunder = make(9004, "thunder", "雷雨：厚暗雲底、濃雨幕、雲塔", {
    K(ABaseM, 950), K(AThickM, 1500), K(Shade, 1.7), K(Lit, 0.5), K(ARag, 1.15), K(UpDet, 1.2), K(Wide, 1), K(Gray, 0.6), K(Rain, 1),
    K(UCov, 0.9), K(UBaseM, 1100), K(UThickM, 5000), K(UKm, 64), K(UDir, 90), K(UOffE, -20), K(UOffN, 10), K(UTuft, 1), K(ULow, 0.8), K(UNear, 1),      // 從雲層裡翻上來的雲堆（和雲海同一套花椰菜），10,000 ft 以上看得到
    V(SkyRayleighScale, 0.012), V(PostExposureBias, -0.72), V(PostContrast, 1.25), V(PostSaturation, 0.5)});
  // 多雲：和晴天同一種空氣、曝光、海色，雲多很多；日落以後的光色照 AzrDuskKeys.json（DuskKeys::Affects 把多雲算進去）
  static const SkyEntry cloudy{9001, "cloudy", "多雲：連片雲佔大半、縫裡是藍天", Morning | Day | Dusk | Night, 0, {
    K(ACov, 0.93), K(ABaseM, 1500), K(AThickM, 800), K(AKm, 90), K(ADir, 268.8), K(AOffE, 3), K(ARag, 1.1), K(UpDet, 0.4),
    K(BCov, 0.35), K(BBaseM, 4200), K(BThickM, 220), K(BMix, 1), K(CAmt, 0.4), K(Shade, 2.2), K(Dens, 0.025), K(Round, 1), K(Far, 1), K(FarMid, 2),
    V(CloudTracingMaxKm, 190), V(SunCloudLight, 4), V(CloudRealMsOcclusion, 0.85), V(SkyRealMie, 0.0015), V(SkyRealAerial, 0.6),
    V(SunCloudShadowOnAtmosphere, 0), V(SunRealShaftBloom, 0), V(OceanRealTint, 0.6), V(PostExposureBias, -0.6), V(PostContrast, 1.18), V(PostSaturation, 1.25)}};
  // 霧：低灰雲貼近海面；濃霧本身仍由 UE 的高度霧畫（FogDensity），這裡只換雲和空氣
  static const SkyEntry fog = make(9006, "fog", "霧：低灰雲、灰白空氣", {
    K(ABaseM, 600), K(AThickM, 700), K(Shade, 1.6), K(ARag, 0.8), K(UpDet, 0.3), K(Wide, 1), K(Gray, 1), K(Rain, 0.5),
    V(SkyRayleighScale, 0.012), V(PostExposureBias, -0.5), V(PostContrast, 1.05), V(PostSaturation, 0.6)});
  switch (static_cast<EWeather>(type)) {
    case EWeather::Cloudy: return &cloudy;
    case EWeather::Fog: return &fog;
    case EWeather::Overcast: return &overcast;
    case EWeather::Rain: return &rain;
    case EWeather::Thunderstorm: return &thunder;
    default: return nullptr;
  }
}
#undef K
#undef V
// clang-format on

}  // namespace azrw
