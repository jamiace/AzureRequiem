// UE5 移植（邏輯第一階段）：地形取樣（第一、二關）與 core/math.ts 小工具的比對（網頁版 vs C++）
//   兩邊讀同一份合成的高度圖（tools/ue/synthBin.js → export-terrain 寫出的 islands.bin、islands_d02.bin），所有值要完全相同
// 用法：見 ue/Source/AzureRequiem/Sim/PORTING.md
#include "../../ue/Source/AzureRequiem/Sim/AzrJson.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrSimMath.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrTerrain.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <string>

using namespace azr;
using namespace azr::sim;
using json::Value;

static int g_fail = 0, g_n = 0;
static void same(double a, double b, const std::string& what) {
  g_n++;
  if (a == b || (a != a && b != b)) return;
  if (g_fail < 30) std::printf("  不符 %s：網頁版 %s，C++ %s\n", what.c_str(), json::numberToString(a).c_str(), json::numberToString(b).c_str());
  g_fail++;
}
/** 用到 sin、cos、exp、pow、acos、atan2 的值：V8（fdlibm／glibc 移植）和 C++ 的標準程式庫最後一位常常不同（見 PORTING.md 的「超越函式」）。
 *  這些值以相對誤差 1e-12（接近 0 時絕對誤差 1e-12）判定，並另外統計「不是逐位元相同」的筆數 */
static int g_ulp = 0;
static void near(double a, double b, const std::string& what) {
  g_n++;
  if (a == b || (a != a && b != b)) return;
  g_ulp++;
  const double d = std::fabs(a - b), m = std::max(std::fabs(a), std::fabs(b));
  if (d <= 1e-12 * std::max(m, 1.0)) return;      // 相對 1e-12（接近 0 的值：絕對 1e-12）
  if (g_fail < 30) std::printf("  不符 %s：網頁版 %s，C++ %s\n", what.c_str(), json::numberToString(a).c_str(), json::numberToString(b).c_str());
  g_fail++;
}
static void sameB(bool a, bool b, const std::string& what) { same(a ? 1 : 0, b ? 1 : 0, what); }
static void sameF(const Value& g, const std::vector<float>& c, const std::string& what) {
  if (g.size() != c.size()) { same(double(g.size()), double(c.size()), what + " 長度"); return; }
  for (size_t i = 0; i < c.size(); i++) same(g[i].asNumber(), c[i], what + "[" + std::to_string(i) + "]");
}

int main(int argc, char** argv) {
  if (argc < 2) { std::printf("用法：terrain_parity_test <export-terrain 的輸出資料夾>\n"); return 2; }
  const std::string dir = argv[1];
  const Value G = json::parseFile(dir + "/terrain_golden.json");
  if (!TerrainLoadBinFile("D01", dir + "/islands.bin") || !TerrainLoadBinFile("D02", dir + "/islands_d02.bin")) { std::printf("讀不到合成的地形資料檔\n"); return 2; }
  for (const char* map : {"D01", "D02"}) {
    const int f0 = g_fail, n0 = g_n;
    setTerrainMap(map); resetNukeScars();
    const Value& M = G["maps"][map];
    const Value& P = M["pts"];
    for (size_t i = 0; i < P.size(); i++) {
      const double x = P[i][0].asNumber(), z = P[i][1].asNumber(), y = P[i][2].asNumber();
      const std::string w = std::string(map) + " 點" + std::to_string(i);
      same(M["signed"][i].asNumber(), terrainHeightSigned(x, z), w + " terrainHeightSigned");
      same(M["height"][i].asNumber(), terrainHeight(x, z), w + " terrainHeight");
      same(M["ground"][i].asNumber(), groundHeight(x, z), w + " groundHeight");
      same(M["at"][i].asNumber(), terrainHeightAt(x, y, z), w + " terrainHeightAt");
      same(M["staticTop"][i].asNumber(), staticTopHeight(x, z), w + " staticTopHeight");
      same(M["below"][i].asNumber(), surfaceBelow(x, y, z), w + " surfaceBelow");
      same(M["visual"][i].asNumber(), visualHeight(y - 100), w + " visualHeight");
      same(M["arenaDist"][i].asNumber(), arenaDist(x, z), w + " arenaDist");
    }
    const auto& isl = ISLANDS();
    for (size_t k = 0; k < isl.size(); k++)
      for (size_t i = 0; i < 600; i++) {
        const double x = P[i][0].asNumber(), z = P[i][1].asNumber();
        same(M["islandHeight"][k][i].asNumber(), islandHeight(isl[k], isl[k].x + (x / 62000) * isl[k].r * 1.8, isl[k].z + (z / 62000) * isl[k].r * 1.8), std::string(map) + " islandHeight");
      }
    for (size_t i = 0; i < M["losPairs"].size(); i++) {
      const Value& p = M["losPairs"][i];
      sameB(M["los"][i].asBool(), lineOfSight(p[0].asNumber(), p[1].asNumber(), p[2].asNumber(), p[3].asNumber(), p[4].asNumber(), p[5].asNumber()), std::string(map) + " lineOfSight " + std::to_string(i));
    }
    for (size_t i = 0; i < M["gdIn"].size(); i++) {
      const Value& p = M["gdIn"][i];
      sameB(M["gd"][i].asBool(), groundDanger({p[0].asNumber(), p[1].asNumber(), p[2].asNumber()}, {p[3].asNumber(), p[4].asNumber(), p[5].asNumber()}), std::string(map) + " groundDanger " + std::to_string(i));
    }
    { const ArenaLimits a = arenaLimits(true), b = arenaLimits(false);
      same(M["arenaWide"]["soft"].asNumber(), a.soft, "arenaLimits(true).soft"); same(M["arenaWide"]["hard"].asNumber(), a.hard, "arenaLimits(true).hard");
      same(M["arena"]["soft"].asNumber(), b.soft, "arenaLimits(false).soft"); same(M["arena"]["hard"].asNumber(), b.hard, "arenaLimits(false).hard"); }
    int loops = 0;
    for (size_t k = 0; k < isl.size(); k++) {
      sameF(M["coast"][k], islandCoast(isl[k]), std::string(map) + " islandCoast " + std::to_string(k));
      const Value& C = M["contours"][k];
      const auto l0 = islandContours(int(k), 0);
      same(double(C["level0"].size()), double(l0.size()), std::string(map) + " islandContours(0) 條數");
      for (size_t j = 0; j < l0.size() && j < C["level0"].size(); j++) { sameF(C["level0"][j], l0[j], std::string(map) + " contour0"); loops++; }
      same(C["levelR"].asNumber(), radarContourLevel(isl[k]), "radarContourLevel");
      const auto lr = islandContours(int(k), radarContourLevel(isl[k]));
      same(double(C["levelRLoops"].size()), double(lr.size()), std::string(map) + " islandContours(level) 條數");
      for (size_t j = 0; j < lr.size() && j < C["levelRLoops"].size(); j++) { sameF(C["levelRLoops"][j], lr[j], std::string(map) + " contourR"); loops++; }
    }
    const Island i0 = isl[0];
    addNukeScar(i0.x + 300, i0.z - 200, 200, 1); addNukeScar(i0.x - 900, i0.z + 400, 1200, 2); addNukeScar(i0.x + 5000, i0.z, 400, 3);
    for (size_t i = 0; i < M["craterPts"].size(); i++) {
      const double x = M["craterPts"][i][0].asNumber(), z = M["craterPts"][i][1].asNumber();
      near(M["crater"][i].asNumber(), craterDy(x, z), std::string(map) + " craterDy");
      near(M["craterHeight"][i].asNumber(), terrainHeight(x, z), std::string(map) + " terrainHeight（有彈坑）");
    }
    resetNukeScars();
    std::printf("%s：取樣點 %zu、視線 %zu、PULL UP %zu、輪廓 %d 條 → 比對 %d 個值，不符 %d\n", map, P.size(), M["losPairs"].size(), M["gdIn"].size(), loops, g_n - n0, g_fail - f0);
  }
  // ---- core/math.ts
  {
    const int f0 = g_fail, n0 = g_n;
    const Value& A = G["math"];
    { auto m = mulberry32(12345); for (size_t i = 0; i < A["mulberry"].size(); i++) same(A["mulberry"][i].asNumber(), m(), "mulberry32"); }
    for (const auto& r : A["mulberrySeeds"].asArray()) { auto g = mulberry32(uint32_t(r[0].asNumber())); for (int k = 1; k <= 3; k++) same(r[k].asNumber(), g(), "mulberry32(seed)"); }
    { azr3::Random::seed(12345); for (size_t i = 0; i < 50; i++) same(A["mulberry"][i].asNumber(), mathRandom(), "azr3::Random"); }
    for (const auto& r : A["rotate"].asArray()) {
      Vector3 d(r[0].asNumber(), r[1].asNumber(), r[2].asNumber()); const Vector3 t(r[3].asNumber(), r[4].asNumber(), r[5].asNumber());
      const double a = rotateToward(d, t, r[6].asNumber());
      near(r[7].asNumber(), a, "rotateToward 轉角"); near(r[8].asNumber(), d.x, "rotateToward x"); near(r[9].asNumber(), d.y, "rotateToward y"); near(r[10].asNumber(), d.z, "rotateToward z");
    }
    for (const auto& r : A["segSphere"].asArray()) {
      const Vector3 p0(r[0].asNumber(), r[1].asNumber(), r[2].asNumber()), p1(r[3].asNumber(), r[4].asNumber(), r[5].asNumber()), c(r[6].asNumber(), r[7].asNumber(), r[8].asNumber());
      same(r[10].asNumber(), segmentSphere(p0, p1, c, r[9].asNumber()) ? 1 : 0, "segmentSphere");
    }
    for (const auto& r : A["heading"].asArray()) near(r[3].asNumber(), headingOf(Vector3(r[0].asNumber(), r[1].asNumber(), r[2].asNumber())), "headingOf");
    for (const auto& r : A["scalar"].asArray()) {
      const double a = r[0].asNumber(), b = r[1].asNumber(), c = r[2].asNumber(), dt = r[3].asNumber();
      same(r[4].asNumber(), wrapAngle(a), "wrapAngle"); near(r[5].asNumber(), damp(a, b, c, dt), "damp"); same(r[6].asNumber(), approach(a, b, c), "approach");
      same(r[7].asNumber(), smooth(c / 3), "smooth"); same(r[8].asNumber(), invLerp(b, a, c), "invLerp"); same(r[9].asNumber(), clamp(a, b, c), "clamp");
    }
    int naive = 0;
    for (size_t i = 0; i < A["hypotIn"].size(); i++) {
      const double a = A["hypotIn"][i][0].asNumber(), b = A["hypotIn"][i][1].asNumber(), c = A["hypotIn"][i][2].asNumber();
      same(A["hypotCold"][i][0].asNumber(), hypot2(a, b), "Math.hypot(2)（冷）"); same(A["hypotCold"][i][1].asNumber(), hypot3(a, b, c), "Math.hypot(3)（冷）");
      same(A["hypotHot"][i][0].asNumber(), hypot2(a, b), "Math.hypot(2)（熱）"); same(A["hypotHot"][i][1].asNumber(), hypot3(a, b, c), "Math.hypot(3)（熱）");
      if (A["hypotCold"][i][1].asNumber() != std::sqrt(a * a + b * b + c * c)) naive++;
    }
    for (const auto& r : A["toInt32"].asArray()) same(r[1].asNumber(), toInt32(r[0].asNumber()), "x | 0");
    for (const auto& r : A["round"].asArray()) same(r[1].asNumber(), jsRound(r[0].asNumber()), "Math.round");
    std::printf("core/math.ts：比對 %d 個值，不符 %d（Math.hypot 若改用單純 sqrt(平方和)，%d / %zu 筆三引數會差最後一位）\n", g_n - n0, g_fail - f0, naive, A["hypotIn"].size());
  }
  std::printf("其中用到超越函式、以相對誤差 1e-12 判定的值：%d 個不是逐位元相同（其餘全部逐位元相同）\n", g_ulp);
  std::printf(g_fail ? "結果：不通過\n" : "結果：全部通過\n");
  return g_fail ? 1 : 0;
}
