// 天空表：遊戲裡會輪到的天空（純 C++，不依賴 UE）。加一套天空＝在 SkyTable() 裡加一列，其他程式都不用改。
//   一列：{編號, "代號", "名稱", 適用時段, 權重, {參數…}}
//     編號：WeatherSkyPick 用它指定，發出去就不要改、不要重複；0 保留給「原本的天空」
//     時段：Morning、Day、Dusk、Night，可以用 | 合併；權重 0＝不會自動輪到，只能指定
//     參數：K(名稱, 值)＝CloudRealKit 開頭的參數（和拍圖清單的大寫參數同名）；V(名稱, 值)＝其他參數的全名（清單裡 _ 開頭的）
//     高空雲：CDir 的小數選哪一組（.21～.24 長絲卷雲），整數＝轉幾度（0～319，不能用負數）。每套天空的走向和 CAmt 都要不同；CAmt 0.7 以下，三萬呎才不會蓋滿（sky_variation_test 會查）【提案】
//     拍給導演的照片每張一套（編號 11 起）：有時間範圍的，選到那個時刻就是它；沒有範圍的，用 WeatherSkyPick 指定。時間自己流動時不會為了它們一直換雲
//     沒寫的 CloudRealKit* 用總表預設；沒寫的其他參數用遊戲原本的值
//   由拍圖清單產生一列：python tools/ue/sky_row.py <清單.py> <那一張的名字>
#pragma once
#include <utility>
#include <vector>

#include "Core/AzrWeatherParams.h"

namespace azrw {

/** 進遊戲（不是拍圖）時要不要自動換天空。false＝維持原本的天空；命令列 -AzrSky= 永遠優先 */
constexpr bool kSkyAutoInGame = true;

enum : unsigned { Morning = 1u, Day = 2u, Dusk = 4u, Night = 8u };
constexpr int kSkySlots = 4;

struct SkyEntry {
  int id;
  const char* key;
  const char* label;
  unsigned slots;
  int weight;
  std::vector<std::pair<P, double>> ov;
  double from = 99, to = -99;      // 相對日落幾小時（從、到）：剛打開、用選單改時刻時，落在這段就用這一套；預設＝沒有
  bool ownLight = false;      // true＝光色照這一列寫的，不套 AzrDuskKeys.json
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
    {1, "k5a", "平常的藍天（舊，只能指定）", Morning | Day | Night, 0,
      {K(ACov, 0.78), K(ABaseM, 1700), K(AThickM, 720), K(AKm, 87.1), K(ADir, 294.9), K(AOffE, 11.35), K(AOffN, 8.7),
       K(BCov, 0.2), K(BBaseM, 3900), K(BThickM, 220), K(BMix, 1), K(CAmt, 0.45), K(CDir, 140.22), K(Shade, 3), K(Dens, 0.022)}},
    // 在 17.75 時拍過
    {2, "k9b", "紫橘日落（舊，只能指定）", Dusk, 0,
      {K(ACov, 0.66), K(ABaseM, 2400), K(AThickM, 800), K(AKm, 66.8), K(ADir, 327.7), K(AOffE, -7.91), K(AOffN, -39.5),
       K(BCov, 0.3), K(BBaseM, 5200), K(BThickM, 200), K(BMix, 1), K(CAmt, 0.65), K(CDir, 150.23), K(COffE, 10), K(COffN, -14), K(Warm, 0.3), K(Shade, 1.3), V(PostRealDuskEV, 0.2)}},
    // r44 拍照單的 day_1200：16:12 那片雲，加上遠雲接到地平線、近雲細節、高空雲
    {3, "r44_day", "藍天，雲一路排到地平線", Morning | Day | Night, 10,
      {K(Even, 2), K(ACov, 0.84), K(ABaseM, 1300), K(AThickM, 720), K(AKm, 87.1), K(ADir, 294.9), K(AOffE, 30), K(AOffN, 14), K(ARag, 1.4),
       K(BCov, 0.2), K(BBaseM, 3900), K(BThickM, 220), K(BMix, 1), K(CAmt, 0.5), K(CDir, 200.22), K(COffE, 30), K(COffN, -20), K(Shade, 3), K(Dens, 0.022), V(SkyIslandFill, 1), V(SunDiskBrightness, 0.02),
       K(DayTone, 0), K(DayVeil, 0), K(Round, 1), K(Far, 1), K(FarMid, 1), K(UpDet, 1), K(Top, 2), V(CloudTracingMaxKm, 190), V(CloudTracingHighKm, 190), V(SkyRealHorizon, 3), V(SkyDuskOzone, 0.003)}},      // 臭氧用預設 0.006 時，早上 7 點前後（太陽 10～18 度）整片天偏紫
    // r44 拍照單的 dusk_1800～1819 那一組：同一片雲，碎雲併成大片；光色由 AzrDuskKeys.json 跟著太陽走，這裡不寫
    {4, "r44_dusk", "日落，雲一路排到地平線", Dusk, 10,
      {K(ACov, 0.88), K(ABaseM, 1300), K(AThickM, 720), K(AKm, 87.1), K(ADir, 294.9), K(AOffE, 30), K(AOffN, 14), K(ARag, 0.9),
       K(BCov, 0.2), K(BBaseM, 3900), K(BThickM, 220), K(BMix, 1), K(CAmt, 0.7), K(CDir, 75.23), K(COffE, 10), K(Dens, 0.022),
       K(DayTone, 0), K(DayVeil, 0), K(Round, 1), K(Far, 1), K(UpDet, 1), K(SunSoft, 1), V(SunDiskBrightness, 0.05), V(CloudTracingMaxKm, 190), V(CloudTracingHighKm, 190), V(SkyRealHorizon, 3)}},
    // <<拍照單的天空：photo_skies.py 產生，不要手改
    {11, "day_1612", "下午藍天", Day, 0,
      {K(ACov, 0.84), K(ABaseM, 1300), K(AThickM, 720), K(AKm, 87.1), K(ADir, 294.9), K(AOffE, 30), K(AOffN, 14), K(BCov, 0.2), K(BBaseM, 3900), K(BThickM, 220), K(CAmt, 0), K(Shade, 3), K(Dens, 0.022), K(BMix, 1), K(ARag, 1.4), V(SkyRealHorizon, 3), K(UpDet, 0), K(Round, 1), V(CloudTracingMaxKm, 190), K(Far, 1), V(CloudTracingHighKm, 190), K(FarMid, 1), K(Top, 1), V(SunDiskBrightness, 0.02)},
      -3, -1.1, true},
    {12, "dusk_1736", "日落前，長條高空雲", Dusk, 0,
      {K(ACov, 0.84), K(ABaseM, 1300), K(AThickM, 720), K(AKm, 87.1), K(ADir, 294.9), K(AOffE, 30), K(AOffN, 14), K(BCov, 0.2), K(BBaseM, 3900), K(BThickM, 220), K(CAmt, 1), K(Shade, 1.7297143), K(Dens, 0.022), K(BMix, 1), K(ARag, 1.4), V(SkyRealHorizon, 3), K(CDir, 0.21), V(SkyIslandBacklit, 0), K(Round, 1), V(CloudTracingMaxKm, 190), K(Far, 1), V(PostWhiteTemp, 4393.7143), V(SkyLightIntensity, 1.8), V(SkyRayleighScale, 0.082205371), V(SkyMieAnisotropy, 0.78338), V(SkyMieHeight, 5.96386), V(SkyOzone, 0.00094057143), V(SkyMultiScatter, 1.9968), V(SkyNightLate, 1), V(CloudRealSky, 0), K(Lit, 1.3297143), K(Warm, 0.15), K(Rim, 0.3), K(Teal, 0.18), V(SkyRealMie, 0.006), V(SkyDuskMieMin, 0), V(PostRealDuskEV, 0), V(PostExposureBias, -0.26051863), V(PostSaturation, 1.2434286), V(PostContrast, 1.1284693), V(PostDuskHiSoft, 0.74297143), K(SunSoft, 1), V(SunDiskBrightness, 0.05), K(COffE, 0), K(COffN, 0), K(UpDet, 1)},
      -1.1, -0.42, false},
    {13, "dusk_1750", "紫橘日落", Dusk, 0,
      {K(ACov, 0.62), K(ABaseM, 2400), K(AThickM, 950), K(AKm, 66.8), K(ADir, 327.7), K(AOffE, 27), K(AOffN, 13), K(BCov, 0.55), K(BBaseM, 1300), K(BThickM, 520), K(CAmt, 0), V(PostRealDuskEV, 0.1), K(BMix, 1), K(Warm, 0.3), K(Shade, 2.2), K(ARag, 1.4), K(BKm, 62), K(BDir, 250), K(BOffE, 0), K(BOffN, 0), V(PostSaturation, 1.5), V(SkyDuskOzone, 0.0042), V(SkyDuskRayleigh, 0.06), K(Haze, 0), K(Split, 0.6), K(SplitKm, -15), K(Round, 1), V(SkyIslandBacklit, 0), V(CloudTracingMaxKm, 190), V(SkyDuskMieMin, 0), V(SkyRealMie, 0.009), V(SkyMieHeight, 5.5), V(SkyMultiScatter, 1.7), V(SkyNightLate, 1), V(PostExposureBias, -1.2), K(Lit, 1.7), K(Far, 1), V(SunDiskBrightness, 0.12), K(UpDet, 1)},
      -0.42, -0.2, true},
    {14, "dusk_1758", "金色日落", Dusk, 0,
      {K(CAmt, 0), K(UCov, 0), K(ACov, 0.66), K(ABaseM, 2300), K(AThickM, 650), K(AKm, 54.2), K(ADir, 295.4), K(AOffE, 29.69), K(AOffN, 10.86), K(BCov, 0.44), K(BMix, 1), K(BBaseM, 4200), K(BThickM, 450), K(BKm, 69.9), K(BDir, 143), K(BOffE, -4.87), K(BOffN, 27.39), K(ARag, 0.7), K(Shade, 0.9), K(Warm, 0.15), V(CloudRealSky, 0), V(SkyRayleighScale, 0.05), V(SkyOzone, 0.0005), V(SkyRealMie, 0.055), V(PostRealDuskEV, 0.2), V(PostExposureBias, 1.6), V(PostContrast, 1.1), V(PostSaturation, 1.6), V(SkyLightIntensity, 1.8), V(CloudTracingMaxKm, 190), V(PostWhiteTemp, 6000), K(UpDet, 0), K(Round, 1), K(Far, 1), V(CloudTracingHighKm, 190), V(SunDiskBrightness, 0.05), V(SkyIslandBacklit, 0), K(SunGap, 1)},
      -0.2, -0.1, true},
    {21, "dusk_1735", "日落前，厚雲開口", Dusk, 0,
      {K(ACov, 0.5), K(ABaseM, 3400), K(AThickM, 950), K(AKm, 66.8), K(ADir, 327.7), K(AOffE, 30), K(AOffN, 9), K(BCov, 0.85), K(BBaseM, 1000), K(BThickM, 1000), K(CAmt, 0), V(PostRealDuskEV, 0.1), K(BMix, 1), K(Warm, 0.3), K(Shade, 4), K(ARag, 0.9), K(BKm, 147.11), K(BDir, 204.54), K(BOffE, 39.31), K(BOffN, 12.31), V(PostSaturation, 1), V(SkyDuskOzone, 0.0009), V(SkyDuskRayleigh, 0.065), K(Haze, 0), K(Split, 1), K(SplitKm, -10.2), K(Round, 1), V(SkyIslandBacklit, 0), V(CloudTracingMaxKm, 190), V(SkyDuskMieMin, 0), V(SkyRealMie, 0.009), V(SkyMieHeight, 5.5), V(SkyMultiScatter, 1.7), V(SkyNightLate, 1), V(PostExposureBias, -1.6), K(Lit, 2), K(Far, 1), V(SunDiskBrightness, 0.05), K(Rim, 0.8), K(Beam, 0), K(BLong, 0), V(PostWhiteTemp, 5900), K(FarMid, 1.7), K(SunSoft, 1), K(Teal, 0.2), K(UpDet, 1)},
      99, -99, true},
    {22, "dusk_thin_a", "薄雲透出太陽", Dusk, 0,
      {K(ACov, 1), K(ABaseM, 1900), K(AThickM, 850), K(AKm, 90), K(ADir, 268.8), K(AOffE, 3), K(AOffN, 0), K(BCov, 0), K(BBaseM, 1300), K(BThickM, 520), K(CAmt, 0), V(PostRealDuskEV, 0.1), K(BMix, 1), K(Warm, 0.3), K(Shade, 2.2), K(ARag, 0.9), K(BKm, 62), K(BDir, 250), K(BOffE, 0), K(BOffN, 0), V(PostSaturation, 1.42), V(SkyDuskOzone, 0.0042), V(SkyDuskRayleigh, 0.06), K(Haze, 0), K(Split, 0), K(SplitKm, -15), K(Round, 1), V(SkyIslandBacklit, 0), V(CloudTracingMaxKm, 190), V(SkyDuskMieMin, 0), V(SkyRealMie, 0.009), V(SkyMieHeight, 5.5), V(SkyMultiScatter, 1.7), V(SkyNightLate, 1), V(PostExposureBias, -1.8), K(Lit, 1.7), K(Teal, 0.15), V(SunDiskBrightness, 0.16), K(Full, 1), K(Wide, 1), K(UpDet, 0.4), K(Far, 1), K(FarMid, 2), K(Dens, 0.003), K(Thin, 0.4)},
      99, -99, true},
    {23, "dusk_thick", "厚雲擋住太陽", Dusk, 0,
      {K(ACov, 1), K(ABaseM, 1900), K(AThickM, 850), K(AKm, 90), K(ADir, 268.8), K(AOffE, 3), K(AOffN, 0), K(BCov, 0), K(BBaseM, 1300), K(BThickM, 520), K(CAmt, 0), V(PostRealDuskEV, 0.1), K(BMix, 1), K(Warm, 0.3), K(Shade, 2.2), K(ARag, 0.9), K(BKm, 62), K(BDir, 250), K(BOffE, 0), K(BOffN, 0), V(PostSaturation, 1.42), V(SkyDuskOzone, 0.0042), V(SkyDuskRayleigh, 0.06), K(Haze, 0), K(Split, 0), K(SplitKm, -15), K(Round, 1), V(SkyIslandBacklit, 0), V(CloudTracingMaxKm, 190), V(SkyDuskMieMin, 0), V(SkyRealMie, 0.009), V(SkyMieHeight, 5.5), V(SkyMultiScatter, 1.7), V(SkyNightLate, 1), V(PostExposureBias, -1.8), K(Lit, 1.7), K(Teal, 0.15), V(SunDiskBrightness, 0.16), K(Full, 1), K(Wide, 1), K(UpDet, 0.4), K(Far, 1), K(FarMid, 2), K(Dens, 0.03), K(Thin, 0)},
      99, -99, true},
    {24, "broken_side_f", "碎雲側光", Dusk, 0,
      {K(ACov, 0.9), K(ABaseM, 1600), K(AThickM, 900), K(AKm, 80), K(ADir, 300), K(AOffE, -3.682), K(AOffN, 6.062), K(BCov, 0), K(BBaseM, 4000), K(BThickM, 350), K(CAmt, 1.2), V(PostRealDuskEV, 0.1), K(BMix, 1), K(Warm, 0.3), K(Shade, 2.2), K(ARag, 1.5), K(BKm, 66), K(BDir, 250), K(BOffE, 0), K(BOffN, 0), V(PostSaturation, 1.5), V(SkyDuskOzone, 0.0025), V(SkyDuskRayleigh, 0.055), K(SplitKm, -10.2), K(BeamOff, 9.66), K(Split, 0), K(Beam, 0), K(MapB, 0), K(Wide, 0), K(Band, 0), K(Rim, 0.35), V(SkyDuskMieMin, 0), V(SkyRealMie, 0.009), V(SkyMieHeight, 5.5), V(SkyMultiScatter, 1.7), V(SkyNightLate, 1), V(PostExposureBias, -1.2), K(Lit, 1.4), K(Haze, 0), K(Round, 1), V(SkyIslandBacklit, 0), V(CloudTracingMaxKm, 190), K(Far, 1), K(CDir, 0.24), K(FarMid, 1.5), K(UpDet, 1), V(SunDiskBrightness, 0.02), K(Thin, 1), K(COffE, 25), K(COffN, 18), K(Even, 1.5)},
      99, -99, true},
    {25, "overcast_gaps_h", "滿天厚雲留縫", Dusk, 0,
      {K(ACov, 1), K(ABaseM, 2700), K(AThickM, 900), K(AKm, 80), K(ADir, 20), K(AOffE, 15.95229143), K(AOffN, 13.82543271), K(BCov, 0), K(BBaseM, 4000), K(BThickM, 350), K(CAmt, 1), V(PostRealDuskEV, 0.1), K(BMix, 1), K(Warm, 0.3), K(Shade, 2.6), K(ARag, 1.35), K(BKm, 66), K(BDir, 250), K(BOffE, 0), K(BOffN, 0), V(PostSaturation, 1.25), V(SkyDuskOzone, 0.0025), V(SkyDuskRayleigh, 0.055), K(SplitKm, -10.2), K(BeamOff, 9.66), K(Split, 0), K(Beam, 0), K(MapB, 0), K(Wide, 0.65), K(Band, 0), V(SkyDuskMieMin, 0), V(SkyRealMie, 0.009), V(SkyMieHeight, 5.5), V(SkyMultiScatter, 1.7), V(SkyNightLate, 1), V(PostExposureBias, -1.5), K(Lit, 2), K(Haze, 0), K(Round, 1), V(SkyIslandBacklit, 0), V(CloudTracingMaxKm, 190), K(Far, 1), K(CDir, 0.23), K(FarMid, 2), K(UpDet, 0.5), V(SunDiskBrightness, 0.02), K(AVary, 2), K(Thin, 1), K(COffE, 0), K(COffN, 0), K(Even, 1.5)},
      99, -99, true},
    {26, "dusk_1758_purple", "淡紫日落", Dusk, 0,
      {K(CAmt, 1), K(UCov, 0), K(ACov, 0.66), K(ABaseM, 2300), K(AThickM, 650), K(AKm, 54.2), K(ADir, 295.4), K(AOffE, 29.69), K(AOffN, 10.86), K(BCov, 0.44), K(BMix, 1), K(BBaseM, 4200), K(BThickM, 450), K(BKm, 69.9), K(BDir, 143), K(BOffE, -4.87), K(BOffN, 27.39), K(ARag, 0.7), K(Shade, 2.6), K(Warm, 0.15), V(CloudRealSky, 0), V(SkyRayleighScale, 0.0641), V(SkyOzone, 0.0011), V(SkyRealMie, 0.0102), V(PostRealDuskEV, 0), V(PostExposureBias, 0.8), V(PostContrast, 1.1387), V(PostSaturation, 1.5399), V(SkyLightIntensity, 1.8), V(CloudTracingMaxKm, 190), V(PostWhiteTemp, 5792.6674), K(CDir, 0.14), K(Teal, 0), V(SkyDuskRayleigh, 0.0641), V(SkyDuskOzone, 0.0011), V(SkyMieHeight, 5.9795), V(SkyMieAnisotropy, 0.7173), V(SkyMultiScatter, 1.7799), V(SkyDuskMieMin, 0), V(SkyNightLate, 1), V(SkyRealAerial, 0.6), K(Lit, 2), V(SunCloudLight, 4), K(Haze, 0), K(Round, 1), V(SkyIslandBacklit, 0), K(Far, 1), V(SunDiskBrightness, 0.12), K(UpDet, 1), K(SunGap, 1)},
      99, -99, true},
    {27, "sea_14k", "白天雲海", Day, 0,
      {K(ACov, 0), K(CAmt, 0.9), K(BCov, 0), K(ARag, 1.4), V(CloudShadowTracingKm, 3), V(CloudShadowSamples, 1), K(UBaseM, 900), K(UCov, 1), K(UThickM, 5000), K(UKm, 64), K(UOffE, -20), K(UOffN, 10), K(Shade, 4), K(Dens, 0.016), K(Lit, 0.7), K(UTuft, 1), K(UDir, 90), K(CDir, 150.23), V(SkyRealAerialHigh, 0.5), V(SkyRealHorizon, 3), V(PostExposureBias, -0.95), K(Round, 1), K(Gray, 0.6), V(PostWhiteTemp, 6600), K(ULow, 0.8), K(UVeil, 1), K(UNear, 1), V(CloudTracingMaxKm, 190), K(Far, 1), V(CloudTracingHighKm, 190), K(COffE, 0), K(COffN, 0), V(SkyIslandBacklit, 0), K(UpDet, 1)},
      99, -99, true},
    {28, "sea_20k_a", "白天雲海，更高", Day, 0,
      {K(ACov, 0), K(CAmt, 0.8), K(BCov, 0), K(ARag, 1.4), V(CloudShadowTracingKm, 3), V(CloudShadowSamples, 1), K(UBaseM, 900), K(UCov, 1), K(UThickM, 5000), K(UKm, 64), K(UOffE, -20), K(UOffN, 10), K(Shade, 4), K(Dens, 0.016), K(Lit, 0.75), K(UTuft, 1), K(UDir, 90), K(CDir, 300.22), V(SkyRealAerialHigh, 0.5), V(SkyRealHorizon, 3), V(PostExposureBias, -0.75), K(Round, 1), K(Gray, 0.6), V(PostWhiteTemp, 6600), K(ULow, 0.8), K(UVeil, 1), K(UNear, 1), V(CloudTracingHighKm, 190), K(Far, 1), V(CloudTracingMaxKm, 190), K(COffE, 0), K(COffN, 0), V(SkyIslandBacklit, 0), K(UpDet, 1)},
      99, -99, true},
    {29, "sea_30k_1736", "日落前雲海", Dusk, 0,
      {K(ACov, 0), K(CAmt, 1), K(BCov, 0), K(ARag, 1.4), V(CloudShadowTracingKm, 8), V(CloudShadowSamples, 4), K(UBaseM, 900), K(UCov, 1), K(UThickM, 5000), K(UKm, 64), K(UOffE, -20), K(UOffN, 10), K(Shade, 1), K(Dens, 0.017), K(UTuft, 1), K(UDir, 90), K(Lit, 0.7), V(SkyRealAerialHigh, 0.6), K(Round, 1), K(CDir, 0.15), V(CloudRealSky, 0), V(SkyRayleighScale, 0.04279), V(SkyOzone, 0.00124), V(SkyRealMie, 0.0593), V(PostRealDuskEV, 0), V(PostExposureBias, 0.67), V(PostContrast, 1.10114), V(PostSaturation, 1.55), V(SkyLightIntensity, 1.8), V(PostWhiteTemp, 6500), V(SkyDuskRayleigh, 0.04279), V(SkyDuskOzone, 0.00124), V(SkyMieHeight, 0.30975), V(SkyMultiScatter, 1.95971), V(SkyDuskMieMin, 0), V(SkyDuskGlow, 0), K(ULow, 0.8), K(UVeil, 1), K(UNear, 1), K(Far, 1), V(CloudTracingMaxKm, 190), V(CloudTracingHighKm, 190), K(COffE, 0), K(COffN, 0), V(SkyIslandBacklit, 0), K(UpDet, 1)},
      99, -99, true},
    {30, "high_dusk_30k_1804", "日落雲海", Dusk, 0,
      {K(ACov, 0), K(CAmt, 1), K(BCov, 0), K(ARag, 1.4), V(CloudShadowTracingKm, 8), V(CloudShadowSamples, 4), K(UBaseM, 900), K(UCov, 1), K(UThickM, 5000), K(UKm, 64), K(UOffE, -20), K(UOffN, 10), K(Shade, 4), K(Dens, 0.017), V(CloudRealSky, 0), V(SkyMieHeight, 3.457), V(SkyRealMie, 0.08212), V(SkyDuskRayleigh, 0.0638), V(SkyRayleighScale, 0.0638), V(SkyDuskOzone, 0.00044), V(SkyOzone, 0.00044), V(SkyMultiScatter, 1.315), V(PostContrast, 1.231), V(PostSaturation, 1.293), V(PostRealDuskEV, 0), V(PostWhiteTemp, 5578), V(SkyRealAerialHigh, 1.15), V(PostExposureBias, 3.22), K(Lit, 0.6), K(Warm, 0), K(UDir, 90), K(UTuft, 1), K(Round, 1), K(CDir, 20.23), V(SkyNightLate, 1), V(SkyNightStars, 0), V(SkyNightGalaxy, 0), V(SkyDuskMieMin, 0), K(Twi, 2.2), K(Teal, 0.1), K(Far, 1), V(CloudTracingMaxKm, 190), V(CloudTracingHighKm, 190), K(UNear, 1), K(COffE, 0), K(COffN, 0), V(SkyIslandBacklit, 0), K(UpDet, 1)},
      99, -99, true},
    {31, "high_dusk_30k", "日落後雲海", Dusk, 0,
      {K(ACov, 0), K(CAmt, 0.8), K(BCov, 0), K(ARag, 1.4), V(CloudShadowTracingKm, 8), V(CloudShadowSamples, 4), K(UBaseM, 900), K(UCov, 1), K(UThickM, 5000), K(UKm, 64), K(UOffE, -20), K(UOffN, 10), K(Shade, 4), K(Dens, 0.017), V(CloudRealSky, 0), V(SkyMieHeight, 3.457), V(SkyRealMie, 0.08212), V(SkyDuskRayleigh, 0.0638), V(SkyRayleighScale, 0.0638), V(SkyDuskOzone, 0.00044), V(SkyOzone, 0.00044), V(SkyMultiScatter, 1.315), V(PostContrast, 1.231), V(PostSaturation, 1.293), V(PostRealDuskEV, 0), V(PostWhiteTemp, 5578), V(SkyRealAerialHigh, 1.15), V(PostExposureBias, 3.22), K(Lit, 0.6), K(Warm, 0), K(UDir, 90), K(UTuft, 1), K(Round, 1), K(CDir, 250.16), V(SkyNightLate, 1), V(SkyNightStars, 0), V(SkyNightGalaxy, 0), V(SkyDuskMieMin, 0), K(Twi, 2.2), K(Teal, 0.1), K(Far, 1), V(CloudTracingMaxKm, 190), V(CloudTracingHighKm, 190), K(UNear, 1), K(COffE, 0), K(COffN, 0), V(SkyIslandBacklit, 0), K(UpDet, 1)},
      99, -99, true},
    {32, "dusk_long", "厚雲開口", Dusk, 0,
      {K(ACov, 0.5), K(ABaseM, 3400), K(AThickM, 950), K(AKm, 66.8), K(ADir, 327.7), K(AOffE, 30), K(AOffN, 9), K(BCov, 0.85), K(BBaseM, 1000), K(BThickM, 1000), K(CAmt, 0), V(PostRealDuskEV, 0.1), K(BMix, 1), K(Warm, 0.3), K(Shade, 2.2), K(ARag, 0.9), K(BKm, 147.11), K(BDir, 204.54), K(BOffE, 39.31), K(BOffN, 12.31), V(PostSaturation, 1.2), V(SkyDuskOzone, 0.0009), V(SkyDuskRayleigh, 0.0641), K(Haze, 0), K(Split, 1), K(SplitKm, -10.2), K(Round, 1), V(SkyIslandBacklit, 0), V(CloudTracingMaxKm, 190), V(SkyDuskMieMin, 0), V(SkyRealMie, 0.009), V(SkyMieHeight, 5.5), V(SkyMultiScatter, 1.7), V(SkyNightLate, 1), V(PostExposureBias, -0.5), K(Lit, 2), K(Far, 1), V(SunDiskBrightness, 0.05), K(Rim, 0.8), K(Beam, 0), K(BLong, 0), V(PostWhiteTemp, 6000), K(FarMid, 1.7), K(SunSoft, 1), K(UpDet, 1)},
      99, -99, true},
    // 拍照單的天空>>
  };
  return t;
}
/** 多雲、陰、雨、雷雨、霧固定用的天空：換到這種天氣時一定用它（不看 WeatherSkyAuto／WeatherSkyPick）。晴天回傳 nullptr。數值全部【提案】
 *  陰、雨、雷雨、霧的雲用同一份花樣（AKm、ADir、位移相同）：陰→雨→雷雨之間雲不用先散掉，直接變低、變厚、變暗
 *  共同點：連片雲蓋滿（Full 1，只用一層：從下面看和墊兩層一樣，少算一層）、空氣灰（瑞利低、水氣淡而散）、不投光柱 */
inline const SkyEntry* WeatherSky(int type) {
  static const std::vector<std::pair<P, double>> common = {
    K(ACov, 1), K(Full, 1), K(AKm, 90), K(ADir, 268.8), K(AOffE, 3), K(BCov, 0), K(CAmt, 0),
    K(DayTone, 0.6), K(Dens, 0.03), K(Round, 1), K(Far, 1), K(FarMid, 2),
    V(SkyRealMie, 0.03), V(SkyMieAnisotropy, 0.35), V(SkyRealAerial, 0.6), V(CloudTracingMaxKm, 190), V(SunCloudLight, 0.6),
    V(CloudRealMsOcclusion, 0.85), V(SunCloudShadowOnAtmosphere, 0), V(SunRealShaftBloom, 0), V(OceanSea22Day, 1), V(MoonWebCloud, 0.02)};      // 雲蓋滿的夜裡月光只剩一點，不然半夜比黃昏還亮
  auto make = [](int id, const char* key, const char* label, std::vector<std::pair<P, double>> own) {
    for (const auto& c : common) {      // 自己寫了的不用共同值
      bool has = false;
      for (const auto& o : own) if (o.first == c.first) has = true;
      if (!has) own.push_back(c);
    }
    return SkyEntry{id, key, label, Morning | Day | Dusk | Night, 0, own};
  };
  static const SkyEntry overcast = make(9002, "overcast", "陰天：整片灰雲", {
    K(ABaseM, 1250), K(AThickM, 850), K(Shade, 2.6), K(ARag, 0.9), K(UpDet, 0.4), K(Wide, 1), K(Gray, 1), K(Rain, 0.25),      // 很淡的遠方雨霧：傍晚貼海那條才不會被夕陽染紅
   
    V(SkyRayleighScale, 0.012), V(PostExposureBias, -0.4), V(PostContrast, 1.15), V(PostSaturation, 0.8)});
  static const SkyEntry rain = make(9003, "rain", "雨：低灰雲、遠方雨幕", {
    K(ABaseM, 900), K(AThickM, 1000), K(Shade, 2), K(ARag, 0.9), K(UpDet, 0.3), K(Wide, 1), K(Gray, 1), K(Rain, 0.7),
    V(SkyRayleighScale, 0.012), V(PostExposureBias, -0.65), V(PostContrast, 1.2), V(PostSaturation, 0.6), V(PostRainDuskEV, 0.9)});
  static const SkyEntry thunder = make(9004, "thunder", "雷雨：厚暗雲底、濃雨幕、雲塔", {
    K(ABaseM, 950), K(AThickM, 1500), K(Shade, 1.7), K(Lit, 0.5), K(ARag, 1.15), K(UpDet, 1.2), K(Wide, 1), K(Gray, 0.6), K(Rain, 1),
    K(UCov, 0.9), K(UBaseM, 1100), K(UThickM, 5000), K(UKm, 64), K(UDir, 90), K(UOffE, -20), K(UOffN, 10), K(UTuft, 1), K(UJoin, 1), K(ULow, 0.8), K(UNear, 1),      // 從雲層裡翻上來的雲堆（和雲海同一套花椰菜），10,000 ft 以上看得到
    V(SkyRayleighScale, 0.012), V(PostExposureBias, -0.2), V(PostContrast, 1.2), V(PostSaturation, 0.5), V(PostRainDuskEV, 1.38)});
  // 多雲：花樣用陰天那一塊（r44_day 那一塊雲量開到滿，頭上還是一大片藍天，試過不行），光、遠雲和 r44_day 相同；日落以後的光色照 AzrDuskKeys.json
  static const SkyEntry cloudy{9001, "cloudy", "多雲：連片雲佔大半、縫裡是藍天", Morning | Day | Dusk | Night, 0, {
    K(ACov, 0.97), K(ABaseM, 1300), K(AThickM, 820), K(AKm, 90), K(ADir, 268.8), K(AOffE, 3), K(ARag, 1.35),
    K(BCov, 0.35), K(BBaseM, 3900), K(BThickM, 220), K(BMix, 1), K(CAmt, 0.4), K(CDir, 200.22), K(COffE, 30), K(COffN, -20), K(Shade, 2.2), K(Dens, 0.024),
    K(DayTone, 0), K(DayVeil, 0), K(Round, 1), K(Far, 1), K(FarMid, 1), K(UpDet, 0.4), K(AVary, 0.5), K(Top, 2), K(SunSoft, 1), V(CloudTracingMaxKm, 190), V(CloudTracingHighKm, 190), V(SkyRealHorizon, 3),
    V(SkyIslandFill, 1), V(SunDiskBrightness, 0.02), V(SunCloudLight, 4), V(CloudRealMsOcclusion, 0.85), V(SkyRealMie, 0.0015), V(SkyRealAerial, 0.6),
    V(SunCloudShadowOnAtmosphere, 0), V(SunRealShaftBloom, 0), V(OceanRealTint, 0.6), V(SkyDuskOzone, 0.003), V(PostExposureBias, -0.55), V(PostContrast, 1.18), V(PostSaturation, 1.25)}};
  // 霧：低灰雲、又濃又低的水氣，天和海一起淡進灰白（不用 UE 的高度霧）；傍晚的水氣在 GreyDusk() 收淡
  static const SkyEntry fog = make(9006, "fog", "霧：低灰雲、灰白空氣", {
    K(ABaseM, 600), K(AThickM, 700), K(Shade, 1.6), K(ARag, 0.3), K(UpDet, 0), K(Wide, 1), K(Gray, 1), K(Rain, 0.5),
    V(SkyRealMie, 0.15), V(SkyMieHeight, 0.4), V(SkyRealAerial, 0.55), V(SkyDuskMieMin, 0), V(SunDiskBrightness, 0),      // 原本 0.3、3：實拍島整個不見。雲蓋滿又有霧，看不到太陽圓盤
    V(SkyRayleighScale, 0.012), V(PostExposureBias, 0.5), V(PostContrast, 1.05), V(PostSaturation, 0.6), V(PostRainDuskEV, 0.4)});      // 白天原本 -0.5：08:00 實拍一片深灰，像快下大雨；傍晚以後由 GreyDusk() 扣回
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
