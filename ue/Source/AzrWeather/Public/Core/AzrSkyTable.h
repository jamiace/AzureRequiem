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
#undef K
#undef V
// clang-format on

}  // namespace azrw
