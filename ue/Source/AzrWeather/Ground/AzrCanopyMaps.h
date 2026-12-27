#pragma once
// 島上的樹改用貼圖：把種好的樹叢寫成兩張圖給地面材質（ue/Shaders/AzrCanopy.ush）。離線小樣（tools/ue/island_preview/run.py）直接拿 begin～end 這一段去編譯，不要用引擎的型別。
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>
// @canopy-maps-begin
/** 一格 4 個位元組：樹叢在格子裡的偏移（0～1）、方向（0～1 圈）、1＋種類×50＋大小（0.50～1.35 分 49 級）；0＝沒有 */
inline void AzrCanopyCell(uint8_t* C, double Fx, double Fy, double Turn, int Kind, double Scale) {
  auto U = [](double v) { return uint8_t(std::min(255.0, std::max(0.0, v * 255.0 + 0.5))); };
  C[0] = U(Fx); C[1] = U(Fy); C[2] = uint8_t(int(std::floor((Turn - std::floor(Turn)) * 255.0 + 0.5)) % 255);
  C[3] = uint8_t(1 + Kind * 50 + int(std::min(49.0, std::max(0.0, (Scale - 0.50) / 0.85 * 49.0 + 0.5))));
}
/** 「這一帶蓋住幾成」：R＝樹冠蓋住的比例、G＝附近最高的樹／18 m（0＝附近沒有樹，著色器整段跳過）、B＝林冠一叢叢的深淺（遠處用，再遠 mip 自己平均掉）。回傳每邊幾格 */
inline int AzrCanopyMaps(const std::vector<uint8_t>& Cells, int N, std::vector<uint8_t>& Out) {
  static const double Cover[5] = {0.189, 0.270, 0.116, 0.090, 0.191}, High[5] = {11.2, 13.0, 14.0, 3.1, 15.2};      // canopy_bake.py 印出來的（40 m 見方的比例、最高）
  const int M = 2048; const double S = double(M) / N; std::vector<float> A(size_t(M) * M, 0.f), H(size_t(M) * M, 0.f);
  for (int J = 0; J < N; J++) for (int I = 0; I < N; I++) {
    const uint8_t* C = &Cells[(size_t(J) * N + I) * 4]; if (!C[3]) continue;
    const int K = (C[3] - 1) / 50; const double Sc = 0.50 + 0.85 * ((C[3] - 1) % 50) / 49.0, X = (I + C[0] / 255.0) * S, Y = (J + C[1] / 255.0) * S;
    const double Rad = 13.0 * Sc / 21.0 * S, Full = Cover[K] * 1600.0 * Sc * Sc / (3.14159265 * 169.0 * Sc * Sc);      // 半徑 13 m 的圓裡蓋住幾成
    // 圓盤用 4×4 個點鋪到格子上
    const int Lo = -8, Hi = 8; double Sum = 0; for (int b = Lo; b < Hi; b++) for (int a = Lo; a < Hi; a++) { const double u = (a + 0.5) / Hi, v = (b + 0.5) / Hi; if (u * u + v * v <= 1) Sum += 1; }
    for (int b = Lo; b < Hi; b++) for (int a = Lo; a < Hi; a++) { const double u = (a + 0.5) / Hi, v = (b + 0.5) / Hi; if (u * u + v * v > 1) continue; const int x = int(X + u * Rad), y = int(Y + v * Rad); if (x < 0 || y < 0 || x >= M || y >= M) continue; A[size_t(y) * M + x] += float(Full * 3.14159265 * Rad * Rad / Sum); }
    const int R = int(std::ceil(21.0 * Sc / 21.0 * S)) + 1; for (int y = std::max(0, int(Y) - R); y <= std::min(M - 1, int(Y) + R); y++) for (int x = std::max(0, int(X) - R); x <= std::min(M - 1, int(X) + R); x++) H[size_t(y) * M + x] = std::max(H[size_t(y) * M + x], float(High[K] * Sc / 18.0));
  }
  // 林冠一叢叢的深淺：16、50、150 m 三種大小疊起來。離得越遠，mip 先收掉小的、留下大的，不會一下子變成一片平綠，也不會閃
  auto Rnd = [](int x, int y) { uint32_t q = uint32_t(x) * 374761393u + uint32_t(y) * 668265263u; q = (q ^ (q >> 13)) * 1274126177u; return double((q ^ (q >> 16)) >> 8) / 16777215.0; };
  auto Lat = [&](double x, double y) { const int i = int(std::floor(x)), j = int(std::floor(y)); double u = x - i, v = y - j; u *= u * (3 - 2 * u); v *= v * (3 - 2 * v); return (Rnd(i, j) * (1 - u) + Rnd(i + 1, j) * u) * (1 - v) + (Rnd(i, j + 1) * (1 - u) + Rnd(i + 1, j + 1) * u) * v; };
  auto Clump = [&](int x, int y) { const double a = 0.30 * Rnd(x, y) + 0.38 * Lat(x / 3.1 + 101, y / 3.1 + 57) + 0.32 * Lat(x / 9.3 + 13, y / 9.3 + 211); return std::min(1.0, std::max(0.0, 0.5 + (a - 0.5) * 1.7)); };
  Out.assign(size_t(M) * M * 4, 0);
  for (size_t k = 0; k < A.size(); k++) { Out[k * 4] = uint8_t(255.f * std::min(1.f, 1.f - std::exp(-A[k] * 1.15f)) + 0.5f); Out[k * 4 + 1] = uint8_t(255.f * std::min(1.f, H[k]) + 0.5f); Out[k * 4 + 2] = uint8_t(255.0 * Clump(int(k % M), int(k / M)) + 0.5); Out[k * 4 + 3] = 255; }
  return M;
}
// @canopy-maps-end
