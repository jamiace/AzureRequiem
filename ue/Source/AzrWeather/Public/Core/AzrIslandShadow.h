// 島的影子高度圖（純 C++，不依賴 UE；離線檢查 tools/ue/island_shadow/）。
//   每一格記「這一點上方多高以下照不到太陽」：島不會動，所以沿著陽光的方向從前往後掃一遍就算完，不必每點往太陽逐步找。
//   記兩個高度：太陽盤整個被擋（Dark）、整個露出來（Lit）。中間就是真的半影，離遮擋物越遠越寬（太陽 0.53 度寬，1 km 外約 9 m）。
//   高度跟著太陽連續變，前後兩張直接內插高度，影子就連續移動；不是兩個影子一淡一濃。
//   海、地面、樹、飛機都查同一張：拿自己的高度去比。島的背光側以外沒有東西再擋，出了圖就照直線往下降，不用更大的圖
//   座標：X 北、Y 東（m，網頁版位置換成 UE 的平面座標）。圖的橫軸 U＝背著太陽的方向，縱軸 V＝U 往左轉 90 度（V＝(-U.y, U.x)）
#pragma once
#include <cstdint>
#include <vector>

namespace azrw {

/** 島的高度（m）：n×n 格，第 i 列沿 X、第 j 行沿 Y，左下角 (x0, y0)，一格 cell */
struct IsleHeights {
  int n = 0;
  double x0 = 0, y0 = 0, cell = 0;
  std::vector<float> h;
  double At(double x, double y) const;      // 範圍外＝海底
};

/** 圖的中心和一邊長：包得住整塊陸地，太陽轉到哪個方位都一樣大 */
struct IsleShadowArea { double cx = 0, cy = 0, sizeM = 0; bool ok = false; };
/** bSnap：中心和邊長對齊到 2 m（好幾座島拼一張圖時，要存進圖裡的 16 位元整數） */
IsleShadowArea FitIsleShadow(const IsleHeights& H, bool bSnap = false);

inline constexpr double kIsleShadowBaseM = -128.0, kIsleShadowRangeM = 3072.0;      // 存成 16 位元整數的範圍：一級 0.05 m；第一關的 Fogo 有 2,715 m 高
inline constexpr double kIsleSunHalfDeg = 0.265;                                    // 太陽、月亮盤的半徑
inline constexpr double kIsleMinElDeg = 0.1;                                        // 太陽盤下緣低於這個就停在這裡（影子已經無限長）

struct IsleShadowMap {
  int n = 0;
  double ux = 1, uy = 0;              // U 軸
  double tanDark = 1, tanLit = 1;     // 出了圖以後，每遠 1 m 高度降多少
  std::vector<uint16_t> px;           // n×n×2：Dark、Lit；第 v 列第 u 格＝px[(v*n+u)*2]
};
/** 算一張。azDeg 從正北順時針；elDeg 是盤中心的仰角 */
void BuildIsleShadow(const IsleHeights& H, const IsleShadowArea& A, int n, double azDeg, double elDeg, IsleShadowMap& out);

/** 同一件事分兩步，第 j0～j1 列可以同時算 */
void BeginIsleShadow(int n, double azDeg, double elDeg, IsleShadowMap& out);
void BuildIsleShadowRows(const IsleHeights& H, const IsleShadowArea& A, IsleShadowMap& out, int j0, int j1);

/** 和 ue/Shaders/AzrIsleShadow.ush 同一條式子（離線檢查用）：這一點收到幾成陽光 */
double IsleLit(const IsleShadowMap& a, const IsleShadowMap& b, double mix, const IsleShadowArea& A, double x, double y, double z);
inline constexpr double kIsleBiasM = 4.5, kIsleSoftM = 5.0;      // 圖和看到的地面差幾公尺：放過這麼多，貼著地面才不會有雜點；淡出至少這麼寬【提案】

}  // namespace azrw
