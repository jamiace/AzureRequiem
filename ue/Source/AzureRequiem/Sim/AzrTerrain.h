// src/world/terrain.ts（第一、二關的部分）＋ islandData.ts、islandData_d02.ts、nukeCrater.ts 的 C++ 版
//   - 戰場與地形是純函式（模擬與繪圖共用同一份高度資料），全域狀態照網頁版：目前的地圖、島嶼表、快取
//   - 高度圖資料檔（assets/terrain/islands.bin、islands_d02.bin）不在原始碼裡：UE 版在 setTerrainMap 之前用
//     TerrainLoadBinFile（或 TerrainSetBin）讀進來；沒讀就取樣會丟出 std::runtime_error
//   - 省略（第三關專用）：D03 方塊與港口細格、外圈與 8 m 細部區、d03Cover、隧道（tunnel.ts）、機場與水庫整平、
//     mapContours、loadLazyBin／prefetchLazyBin；TERRAIN_EXTRA（第三關建築）保留成可掛的函式，第一、二關是空的
#pragma once
#include "AzrIslandData.generated.h"
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

namespace azr {
namespace sim {

constexpr double ARENA_HALF = 50000;   // 方形作戰區的半邊長 m（100 × 100 公里）
constexpr double ARENA_HARD = 58000;   // 超出這個範圍即判定脫離戰場
constexpr double ARENA_RADIUS = ARENA_HALF, ARENA_HARD_RADIUS = ARENA_HARD;   // 舊名稱
constexpr double CEILING = 15500;
/** 島嶼在平面上可能延伸到的最大範圍（相對於 r）：高度圖涵蓋 [-r×1.75, r×1.75] 的正方形 */
constexpr double ISLAND_EXTENT = 1.75;
/** 離岸夠遠的海底深度（公尺）：高度圖範圍外一律當作這個深度 */
constexpr double SEA_FLOOR = -60;
/** 第三關雷達的內圈等高線高度（保留常數） */
constexpr double D03_RADAR_LEVEL = 400;

struct ArenaLimits { double soft, hard; };
ArenaLimits arenaLimits(bool wide);
/** 與戰場中心的「方形距離」：max(|x|, |z|) */
inline double arenaDist(double x, double z) { const double ax = x < 0 ? -x : x, az = z < 0 ? -z : z; return ax > az ? ax : az; }

struct Island { double x, z, r, h; int seed; };
/** 目前這張地圖的島嶼表（換地圖時換掉內容；碰撞、AI、雷達、畫面全部照它） */
std::vector<Island>& ISLANDS();
using MapId = std::string;            // 'D01' | 'D02'（'D03' 省略，傳進來會丟出 std::invalid_argument）
const MapId& terrainMap();
void setTerrainMap(const MapId& id);

// ---- 資料檔
/** 讀 assets/terrain/islands.bin（mapId = "D01"）或 islands_d02.bin（"D02"）。成功回傳 true */
bool TerrainLoadBinFile(const MapId& mapId, const std::string& path);
void TerrainSetBin(const MapId& mapId, std::vector<uint8_t> bytes);
/** 這張地圖的資料檔至少要多少位元組（最後一座島的 off + n²，每格 2 位元組） */
size_t TerrainBinBytesNeeded(const MapId& mapId);

/** 第 i 座島的原始高度格點（含海面下）：data[iz * n + ix]，涵蓋相對島中心 [-b, b]；沒有這座島 → data == nullptr */
struct HeightGrid { const float* data; int n; double b; };
HeightGrid islandHeightGrid(int i);
double islandHeight(const Island& isl, double x, double z);
/** 畫面上的地表高度（海拔 8 m 以上 +14 m、沙灘平緩接進海裡） */
double visualHeight(double h);
/** 世界座標 (x,z) 含海面下的高度（負值 = 海底） */
double terrainHeightSigned(double x, double z);

/** 打靶場：flat = true 時地表高度一律 0。
 *  height（只有 UE 版有）：遊戲把「畫面上那份山」的高度掛進來（AAzrIslandActor::LandHeightM）。畫面的山是把資料檔削緩再加岩壁做的，
 *  和 islands.bin 不同；沒掛的話飛彈會在空中炸掉或穿進山裡。掛了以後地表、視線、碰撞全部照它；比對測試不掛，照網頁版的資料檔 */
struct TerrainFlags { bool flat = false; std::function<double(double x, double z)> height; };
TerrainFlags& TERRAIN();
/** 地表上的障礙物（第三關的建築；第一、二關是空的） */
struct TerrainExtra {
  std::function<double(double, double)> fn;
  std::function<double(double, double, double)> fn3;
  std::function<double(double, double)> fnStatic;
};
TerrainExtra& TERRAIN_EXTRA();

double terrainHeight(double x, double z);
double staticTopHeight(double x, double z);
/** (x, y, z) 這一點的碰撞用地表高度（第一、二關沒有隧道與橋，等於 terrainHeight，但走 fn3） */
double terrainHeightAt(double x, double y, double z);
/** 只有地形、不含建築的地表高度 */
double groundHeight(double x, double z);
double surfaceBelow(double x, double y, double z);
/** 兩點之間的視線是否被地形擋住（沿線取樣） */
bool lineOfSight(double ax, double ay, double az, double bx, double by, double bz);
struct XYZ { double x, y, z; };
/** PULL UP 警告（HUD 用；第一、二關的版本，沒有隧道判斷） */
bool groundDanger(const XYZ& p, const XYZ& v);

// ---- 雷達、畫面用的輪廓（Float32Array → std::vector<float>，[x0, z0, x1, z1, …] 世界座標）
std::vector<std::vector<float>> islandContours(int i, double level, int step = 2, double tol = 25, double minArea = 40000);
double radarContourLevel(const Island& isl);
/** 只有 UE 版有：同一種輪廓，但高度讀 TERRAIN().height（畫面上的山） */
std::vector<std::vector<float>> shownContours(const Island& isl, double level, int cells = 160, double tol = 25, double minArea = 40000);
void warmIslandContours();
const std::vector<float>& islandCoast(const Island& isl);

// ---- world/nukeCrater.ts：核爆彈坑（碰撞也用同一個函式）
struct NukeScar { double x, z, rc, depth, born; };
struct NukeCraterParams { double rc = 400, depth = 45, maxAgl = 1500; };
const NukeCraterParams& NUKE_CRATER();
std::vector<NukeScar>& NUKE_SCARS();
void addNukeScar(double x, double z, double agl, double t);
void resetNukeScars();
double craterDy(double x, double z);

} // namespace sim
} // namespace azr
