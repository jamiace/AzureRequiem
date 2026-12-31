// 天氣實驗室的地面參考（海＋第一關一座島）：純 C++17，不依賴 UE（雲端用 g++ 測，見 tools/ue/ground_test.cpp）
//
//   1. 高度圖解碼與取樣：AzureRequiem 模組 Sim/AzrTerrain.cpp 的「最小複本」（只有第一關島嶼的解碼、sampleIsland、
//      terrainHeightSigned、visualHeight）。為什麼複製而不直接連結 AzrTerrain.cpp：
//        - AzrTerrain.cpp 會拉進 AzrSimData／AzrJson／AzrSimMath，而且裡面用 throw（UE 模組預設關閉例外）；
//        - 兩個模組各編一份同名的 azr::sim 函式，遊戲打包成單一執行檔（monolithic）時會重複定義、連結失敗；
//        - 這裡的版本放在 azr::ground 命名空間，運算順序逐行照原版，tools/ue/ground_test.cpp 把兩份編在一起逐點比對（要求逐位元相同）。
//      島嶼高度圖索引（n、b、off、peak、z0）直接 include 原版的 AzrIslandData.generated.h（只有 inline 資料，沒有連結問題）；
//      島嶼位置（x、z、r）在原版是 AzrTerrain.cpp 裡的私有表，這裡複製一份，測試會跟原版的 ISLANDS() 比對。
//   2. 島嶼網格：分塊（tile）＋每塊多層精細度（LOD），每層都預先建好；換層只切換顯示，不重建（遊戲中不會「第一次出現才建立」）。
//      每塊的每一層記錄「跟最細那層比的最大高度誤差」，執行時依螢幕上的誤差（像素）選層；塊與塊之間用裙邊（skirt）蓋住接縫。
//   3. 海面網格：以鏡頭為中心的平面（不用球面）。中間一塊等距方格（有浪的位移），外圈格距等比放大、一路鋪到很遠。
//   4. 海浪表：跟 ue/Shaders/AzrOcean.ush 同一份數字（測試會讀 .ush 逐項比對）。
//
// 座標：網頁版 x 東、y 上、z 南（公尺）→ UE X 北(-z)、Y 東(x)、Z 上（公分）。網格頂點一律輸出 UE 座標（公分，相對島中心）。
// 三角形繞向：UE 的正面是「從正面看，(b-a)×(c-a) 跟法線反向」（引擎 UKismetProceduralMeshLibrary::GenerateBoxMesh 的 +Z 面：
//   頂點 (-1,1)、(1,1)、(-1,-1) 為一個正面三角形，叉積 z = -4）。這裡全部照這個規則，測試逐一檢查；萬一實機相反，演員上有 bFlipWinding。
#pragma once
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace azr {
namespace ground {

// ------------------------------------------------------------------ 常數（照 Sim/AzrTerrain.h）
constexpr double kIslandExtent = 1.75;   // ISLAND_EXTENT：高度圖涵蓋 [-r×1.75, r×1.75]
constexpr double kSeaFloor = -60;        // SEA_FLOOR：高度圖範圍外的海底深度（公尺）
constexpr double kMToCm = 100.0;

/** 第一關的一座島：位置（網頁版世界座標，公尺）＋高度圖索引 */
struct IslandInfo {
  std::string name;
  double x, z, r, peak;   // 中心、半徑、最高點（= 網頁版 Island.h）
  int n; double b; int off; double z0;   // 高度圖：n×n 格、涵蓋中心 ±b 公尺、從第 off 個 uint16 開始、高度 = 值×0.1 + z0
};
/** 第一關（D01）七座島，順序與網頁版 ISLANDS 相同（0 = El Hierro，最大） */
const std::vector<IslandInfo>& D01Islands();
/** 第幾關的島（1＝D01 七座、2＝D02 六座；其他＝沒有島）。順序和高度圖檔、Sim/AzrTerrain 相同 */
const std::vector<IslandInfo>& Islands(int map);
/** 半徑最大的那座島的索引（El Hierro = 0；第二關 Lord Howe = 0） */
int LargestIsland(int map = 1);

/** 解碼後的一關高度圖（第一關 islands.bin、第二關 islands_d02.bin：uint16 小端序） */
class Heightfield {
 public:
  explicit Heightfield(int map = 1) : map_(map) {}
  const std::vector<IslandInfo>& List() const { return Islands(map_); }
  /** 讀入 islands.bin 的全部位元組。太小回傳 false 並寫 err */
  bool Load(const uint8_t* bytes, size_t size, std::string* err = nullptr);
  bool Loaded() const { return !hm_.empty(); }
  static size_t BytesNeeded(int map = 1);
  int Count() const { return int(List().size()); }
  /** 第 i 座島、相對島中心 (dx, dz) 的高度（含海面下）：原版 sampleIsland */
  double SampleIsland(int i, double dx, double dz) const;
  /** 世界座標 (x, z) 含海面下的高度：onlyIsland < 0 → 原版 terrainHeightSigned（所有島取最大）；否則只看那一座島 */
  double SignedHeight(double x, double z, int onlyIsland = -1) const;
  /** 原版 visualHeight：畫面上的地表高度（陸地抬高 14 m、海面下用較陡的坡接下去） */
  static double VisualHeight(double h);
 private:
  int map_ = 1;
  std::vector<std::vector<float>> hm_;
};

// ------------------------------------------------------------------ 島嶼網格
struct TerrainBuildParams {
  int island = 0;            // 哪一座島（D01Islands 的索引）
  bool allIslands = false;   // true：取樣時所有島取最大（原版 terrainHeightSigned，範圍邊緣可能切到鄰島）；false：只取這一座【提案】
  int subdiv = 2;            // 每個高度圖格子再切幾份（2 → 約 27 m 格距；網頁版約 46 m）【提案】
  int tileCells = 128;       // 一塊幾格（2 的次方；128 格 × 27 m ≈ 3.5 km）【提案】
  double skirtMarginM = 2;   // 裙邊在誤差之外多垂下的公尺數【提案】
};

/** 一塊的一層精細度：頂點（UE 座標，公分，相對島中心）、法線、切線（沿 +X）、顏色（sRGB 位元組 RGBA）、索引 */
struct LodMesh {
  int step = 1;                          // 這一層每格跨幾個最細格
  std::vector<float> pos, nrm, tan;      // 每頂點 3 個 float
  std::vector<uint8_t> rgba;             // 每頂點 4 個位元組（sRGB 編碼；材質裡轉回線性）
  std::vector<uint32_t> idx;
  uint32_t skirtFirstVertex = 0, skirtFirstIndex = 0;   // 從這裡開始是裙邊
  double maxErrM = 0;                    // 跟最細那層比的最大高度差（整塊）
  double edgeErrM = 0;                   // 只算四條邊上的最大高度差
  double skirtM = 0;                     // 裙邊垂下幾公尺
};
struct Tile {
  int tx = 0, tz = 0;            // 第幾塊（tx 往東、tz 往南）
  int c0x = 0, c1x = 0, c0z = 0, c1z = 0;   // 涵蓋的最細格線範圍（含）
  float bmin[3] = {0, 0, 0}, bmax[3] = {0, 0, 0};   // 範圍（UE 座標，公分，相對島中心；含裙邊）
  std::vector<LodMesh> lods;
};
struct TerrainMesh {
  int island = 0;
  double centerX = 0, centerZ = 0;   // 島中心（網頁版世界座標，公尺）
  double halfM = 0;                  // 網格涵蓋中心 ±halfM 公尺（= 高度圖的 b）
  int cells = 0;                     // 每邊最細格數
  int tilesPerSide = 0;
  std::vector<Tile> tiles;           // tiles[tz * tilesPerSide + tx]
  /** 第 i 條格線的網頁版世界座標（公尺）。頂點高度就是在這些點取樣 */
  double WorldX(int i) const;
  double WorldZ(int j) const;
  size_t TotalVertices() const;
  size_t TotalTriangles() const;
};
TerrainMesh BuildTerrain(const Heightfield& hf, const TerrainBuildParams& p);

/** 依螢幕誤差選精細度：選「誤差投影到螢幕 ≤ maxPx 像素」的最粗那層（由細往粗找，遇到第一層不合格就停）。
 *  往粗換要更嚴格（≤ maxPx × hysteresis）才換，避免在門檻附近來回跳；往細換立刻換（畫質優先）。
 *  distM：鏡頭到這一塊範圍的距離（公尺）；pixelsPerRadian：(畫面寬/2) / tan(水平視角/2) */
int SelectLod(const std::vector<double>& lodErrM, double distM, double pixelsPerRadian, double maxPx, int current, double hysteresis);
/** 點到軸對齊方塊的距離（同單位） */
double DistanceToBox(const float bmin[3], const float bmax[3], double px, double py, double pz);

// ------------------------------------------------------------------ 海面網格
struct OceanGridParams {
  double innerHalfM = 1600;   // 中間等距方格的半邊長（公尺）【提案】
  double stepM = 8;           // 中間方格的格距（公尺）；海面跟著鏡頭移動時以這個距離對齊【提案】
  double growth = 1.08;       // 外圈每格比前一格大幾倍【提案】
  double fineHalfM = 0;       // 大於 0：中間方格只有這個半邊長以內用 stepM，外面到 innerHalfM 用兩倍（azr.OceanMesh 2；要同時對齊到 2×stepM）；只給 rings 用
  int coarseLevels = 1;       // fineHalfM 大於 0 時，外面包幾層（每層格距、大小都是裡面那層的兩倍；最外層鋪到 innerHalfM；要同時對齊到 2^層數 × stepM）
  int minSide = 100;          // 外圈每邊最少幾格
  double farGrowth = 0;       // 大於 growth：離中心 farFromM 以外改用這個倍數
  double farFromM = 5000;
  bool rings = true;          // true＝外圈一圈圈往外、格數減半（azr.OceanMesh 1）；false＝以前的格線一路拉直
  double outerHalfM = 1.0e7;  // 一路鋪到 ±10,000 km（50,000 ft 高空看，海面邊緣在地平線下約 0.09°）【提案】
};
/** 一個軸上的格線座標（公尺，由小到大，對稱，包含 0） */
std::vector<double> OceanAxis(const OceanGridParams& p);
struct OceanMesh { std::vector<float> pos; std::vector<uint32_t> idx; int nx = 0, rings = 0; };   // pos：UE 座標（公分）；rings：外圈幾圈；nx：舊格線一軸幾條（新的是 0）
/** 中間 ±innerHalfM 是等距方格；外面一圈圈正方形往外，圈的位置＝OceanAxis，每圈的格數隨距離減半（2:1 縫合、共用頂點，沒有裂縫）。
 *  2026-12-26 以前外圈是格線一路拉直：正北、正東…四個方向 20 km 外還是 8 m 寬的細長條，一個像素重複算 1.7 次 */
OceanMesh BuildOcean(const OceanGridParams& p);
/** 海面跟著鏡頭：對齊到 step 的倍數（公分進、公分出），中間方格的頂點在世界上固定，浪不會跟著鏡頭「游動」 */
double SnapToStep(double vCm, double stepCm);
/** 海平面網格的原點：鏡頭所在、邊長 quantumCm 的格子的角（公分）。著色器用「世界座標 − 原點」畫格線（精度夠，且原點晚一幀也不會讓線條移動）。
 *  quantumCm 要是細線、粗線間距的公倍數，線才會落在世界座標的整數倍上（見 GridQuantumCm） */
double GridOrigin(double vCm, double quantumCm = 1.0e6);
/** 細線、粗線間距（km，面板 0.1 km 一格）的最小公倍數（公分）；太大（> 1,000 km）時退回 1,000 km（線仍連續，只在原點換格時跳一次） */
double GridQuantumCm(double fineKm, double coarseKm);
/** 海面時間折回的週期（秒）【提案】4 小時。浪的頻率 √(gk) 彼此沒有公倍數，沒有真週期 → 折回那一格浪的樣子會換一次（每 4 小時一次）。
 *  不折回時 float 的精度隨時間變差（1 天後 0.01 s，最短波紋相位每格跳 0.11 rad、浪會一頓一頓）；4 小時內 ≤ 0.001 s（相位 0.011 rad）。
 *  網頁 WorldView.ts waterTime 不折回（float32 uniform，同樣會變差） */
constexpr double kOceanTimeWrapSec = 14400.0;
/** 海面時間累加後折回到 [0, kOceanTimeWrapSec) */
double WrapOceanTime(double t);

// ------------------------------------------------------------------ 海浪（與 ue/Shaders/AzrOcean.ush 同一份表）
constexpr int kSwellCount = 14;
constexpr int kRippleCount = 16;
/** 長浪：網頁版 WorldView.ts 41.25 版的 14 道浪。波長（公尺，最長 263 → 依 OceanSwellLength 等比縮放）、
 *  方向（相對順風方向的角度，度；由網頁版的方向向量換算：網頁版主方向往東 = 順風方位 90°）、相位（弧度） */
extern const double kSwellWebL[kSwellCount];
extern const double kSwellDirDeg[kSwellCount];
extern const double kSwellPhase[kSwellCount];
/** 短波紋（只影響法線與粗糙度）：波長 10 m → 0.5 m 等比、方向在順風 ±65° 內以黃金比例分散、相位 */
extern const double kRippleL[kRippleCount];
extern const double kRippleDirDeg[kRippleCount];
extern const double kRipplePhase[kRippleCount];

struct OceanWaveParams {
  double hs = 1.0;            // 示性波高 Hs（公尺）＝ MPC OceanWaveHeightM
  double swellLength = 263;   // 最長的浪的波長（公尺）＝ OceanWaveLengthM（網頁版 263）
  double windFromDeg = 270;   // 浪從哪個方位來（度，北 0、東 90，順時針）＝ OceanWaveDir
  double windSpeed = 7;       // 風速（m/s）＝ CloudWindSpeedMS
  double chop = 0.6;          // 浪峰尖銳度（Gerstner 的水平位移比例 0～2）＝ OceanChoppiness
};
/** sqrt(0.5 × Σ(L_i / L_max)²)：讓 4 × sqrt(Σ A²/2) = Hs 的正規化常數 */
double SwellNorm();
/** 第 i 道長浪的振幅（公尺）、波數 k（1/m）、角頻率（rad/s，深水 ω² = g k） */
double SwellAmp(const OceanWaveParams& w, int i);
double SwellK(const OceanWaveParams& w, int i);
/** 實際使用的水平位移比例：chop 夾到 Σ Q k A ≤ 0.9（浪峰不會翻成迴圈） */
double SwellChopEff(const OceanWaveParams& w);
/** Cox–Munk（1954，乾淨海面）總斜率變異數：σ² = 0.003 + 0.00512 U */
double CoxMunkSlopeVar(double windSpeed);
/** 長浪全部看得到時的斜率變異數 Σ (kA)²/2 */
double SwellSlopeVar(const OceanWaveParams& w);
/** 海面某一點的位移（公尺；UE 軸：X 北、Y 東、Z 上；只有長浪、不含雜訊扭曲與浪群，跟著色器 AzrOcean_WPO 的主體相同） */
void GerstnerDisplace(const OceanWaveParams& w, double xM, double yM, double t, double out[3]);

// ------------------------------------------------------------------ 新海面 OceanV2（ue/docs/ocean-v2-design.md；著色器 ue/Shaders/AzrOceanV2.ush）
//   三層離線 FFT 浪（tools/ue/ocean_v2_bake.py）的常數：和 .ush、烘焙工具同一份（ground_test 讀 .ush 逐項比對）
constexpr int kV2Cascades = 3;
extern const double kV2L[kV2Cascades];          // 一格幾公尺
extern const double kV2Res[kV2Cascades];        // 一格幾像素
extern const double kV2Loop[kV2Cascades];       // 一圈幾秒
extern const double kV2SlopeVar[kV2Cascades];   // 單位高度標準差時的斜率變異數
extern const double kV2JSig[kV2Cascades];       // 單位高度標準差時 (∂Du/∂u＋∂Dv/∂v) 的標準差
extern const double kV2LamHi[kV2Cascades];      // 每層浪的波長範圍（m）
extern const double kV2LamLo[kV2Cascades];
constexpr double kV2Frames = 64;
constexpr double kV2CrossHalfLn = 0.12, kV2EdgeHalfLn = 0.15;
/** 海面風（10 m 高）＝雲的風 × 這個倍數【提案】（雲的風在雲底附近，海面風通常是它的六到七成） */
constexpr double kV2SurfaceWindK = 0.7;
/** 第 2 層（4.2～0.7 m）的斜率變異數至少佔 Cox–Munk 總量的幾成【提案】（見 OceanV2Compute） */
constexpr double kV2ShortSlopeShare = 0.25;
/** 第 c 層在波數 k（1/m）分到的能量比例（和 ocean_v2_bake.py band_weight 相同；三層加起來＝1，兩端平滑變 0） */
double V2BandWeight(int c, double k);
/** JONSWAP（Hasselmann 1973）頻譜 S(ω)（m²·s）：U10 m/s、風區 fetchM 公尺；峰值頻率不低於完全發展的 Pierson–Moskowitz（0.855 g/U） */
double JonswapS(double omega, double u10, double fetchM);
/** JONSWAP 的峰值角頻率（rad/s） */
double JonswapPeak(double u10, double fetchM);
/** 物理白浪覆蓋率（Monahan & O'Muircheartaigh 1980）：W = 3.84e-6 U^3.41（0～1） */
double MonahanCoverage(double u10);
/** 標準常態分布的反函數（Acklam 近似，相對誤差 < 1.2e-9） */
double InvNormalCdf(double p);

struct OceanV2Inputs {
  double hs = 1.0;            // 示性波高（m）＝ OceanWaveHeightM
  double swellLambda = 263;   // 湧浪波長（m）＝ OceanWaveLengthM
  double swellFrac = 0.35;    // 湧浪佔總能量的比例＝ OceanV2Swell
  double cloudWind = 10.29;   // 雲的風（m/s）＝ CloudWindSpeedMS；海面風 = × kV2SurfaceWindK
  double fetchKm = 120;       // 風區長度（km）＝ OceanV2FetchKm
  double chop = 0.6;          // 尖銳度＝ OceanChoppiness
  double whitecapK = 1;       // 白浪倍數＝ OceanV2Whitecap（1＝物理覆蓋率）
};
struct OceanV2State {
  double u10 = 0, omegaPeak = 0;
  double energy[kV2Cascades] = {0, 0, 0};   // 每層分到的高度變異數（m²；第 2 層含短浪補強，所以三層加起來可能比 (Hs/4)² 多一點點）
  double gain[kV2Cascades] = {0, 0, 0};     // 每層的高度標準差（m）＝著色器的增益
  double boost2 = 0;                        // 第 2 層短浪補強多加的高度變異數（m²）
  double lost = 0;                          // 比 600 m 長、比 0.7 m 短（不在任何一層）的變異數比例
  double chopEff = 0;                       // 實際尖銳度（夾到 3σ 的 J ≥ −0.3）
  double jSigma = 0;                        // J 的標準差（含尖銳度）
  double coverage = 0;                      // 目標白浪覆蓋率（0～1）
  double jThresh = 0;                       // J 低於這個值就起泡（著色器 Fm.x）
};
/** 依浪高、湧浪、風、風區算三層的增益、尖銳度、白浪門檻（每格呼叫也很便宜：積分 600 點） */
OceanV2State OceanV2Compute(const OceanV2Inputs& in);

// ---- 岸邊距離場（著色器 AzrV2_Shore）
struct ShoreParams {
  int res = 1024;             // 每邊幾格【提案】（El Hierro：(16.6 km＋3 km)×2／1024 ≈ 38 m 一格）
  double marginM = 3000;      // 高度圖範圍外再多幾公尺（外面一律當外海）【提案】
  bool all = false;           // 岸線、水深把鄰島也算進來（第一關 El Hierro 和 Fogo 有 7 平方公里疊在一起）；圓只包自己
  bool snap = false;          // 範圍對齊 kShoreSnapM：好幾座島拼一張圖時，範圍要寫進圖裡
};
/** 一張 res×res 的貼圖：每格 4 個 float（離岸距離 m（陸上為負）、水深 m、離岸方向 X、Y）。索引 j*res + i：i 沿 UE X（北）、j 沿 UE Y（東） */
struct ShoreField {
  int n = 0;
  double x0Cm = 0, y0Cm = 0, sizeCm = 0;   // 左下角（UE 世界座標，公分）與邊長
  std::vector<float> rgba;
  /** 包住所有陸地的圓（UE 世界座標，m；半徑多留兩格給貼圖內插）和最高點（m）。沒有陸地時半徑 0 */
  double discX = 0, discY = 0, discR = 0, discH = 0;
  /** 第 (i, j) 格中心的 UE 世界座標（公分） */
  double CellX(int i) const { return x0Cm + (i + 0.5) * sizeCm / n; }
  double CellY(int j) const { return y0Cm + (j + 0.5) * sizeCm / n; }
};
/** 有號距離：land（n×n，1＝陸地）每格中心到最近的「另一種」格子中心的距離 − 半格（陸上為負），cellM＝格距。精確的歐氏距離（Felzenszwalb–Huttenlocher 2012） */
std::vector<float> SignedDistance(const std::vector<uint8_t>& land, int n, double cellM);
/** 用高度圖（網頁 visualHeight；> 0 為陸地）建第 island 座島的岸邊距離場。島的網頁位置 → UE 世界座標（X＝−z、Y＝x），再加上 offset（公分；島沒有放在網頁位置時用） */
ShoreField BuildShoreField(const Heightfield& hf, int island, int onlyIsland, const ShoreParams& p, double offsetXCm = 0, double offsetYCm = 0);

/** 浪紋雜訊的亂數（0～1），X、Y＝0～288 的整數；和 AzrOceanV2.ush 的 AzrV2_RowHash 同一條，改了要一起改（noise_check.sh 核對） */
inline float OceanRowHash(int X, int Y) { int a = ((34 * X + 1) * X) % 289; a = (a + Y) % 289; a = ((34 * a + 1) * a) % 289; const float v = a * (2.f / 289.f) - 1.f; return 1.f - (v < 0.f ? -v : v); }

/**
 * 島倒影的山高表（著色器 AzrV2_IslandTab，azr.OceanIsleTab 1）：海上每格 × 每個水平方向，站在海平面往那邊看，島的稜線多高。海面每一點查一次，不用再沿倒影走最多 80 步。
 *   範圍是以島的圓（ShoreField::disc）為中心的正方形，邊長 IsleTabSizeM；外面的海沿視線推到邊上再查。離線核對：tools/ue/ocean_perf/isle_tab_check.sh
 */
constexpr int kIsleTabN = 256, kIsleTabA = 128;
/** 表的邊長（m）：島的圓外面再留 8.45 km【提案】；著色器裡同一個式子 */
inline double IsleTabSizeM(double discR) { return 2.0 * (discR + 8450.0); }
/** 烤第 a 個方向（0～kIsleTabA−1，角度＝2π(a＋0.5)／kIsleTabA，從 X 往 Y）：out 是 kIsleTabN² 格 × 3 個數（稜線仰角的正切、正切 × 稜線多遠 m、正切 × 第一塊陸地多遠 m；看不到島＝全 0）。可以好幾條執行緒各烤各的方向 */
void BuildIsleTabDir(const ShoreField& sf, int a, float* out, int n = kIsleTabN);

// ------------------------------------------------------------------ 好幾座島拼在同一張圖
/**
 * 好幾座島拼一張：每座島多大由「一格最多幾公尺」決定，讓誤差和主島（El Hierro，導演認可的那座）差不多；位置由 PackIsles 排，寫進圖裡，著色器照圖上寫的找。
 *   主島固定 N×N；別的島最少 N/2（原本的大小，不因此變粗）、最多 N。影子圖、岸邊距離場、倒影山高表各排各的
 */
struct AtlasTile { int x = 0, y = 0, n = 0; };
struct IslePack { int w = 0, h = 0; std::vector<AtlasTile> t; };
// El Hierro 一格：影子 15.2、岸邊 38.3、倒影 188 m。影子：和 4096 的正解比，Fogo 1024 差 .0035、1536 差 .0018，主島 .0019（仰角 25°，平均差幾成陽光）；
// 倒影：Fogo 每邊 128 和 240 對正解都差 .005（isle_tab_check），所以倒影不用跟主島一樣細
constexpr double kIsleShadowCellM = 18.5, kIsleShoreCellM = 38.5, kIsleTabCellM = 350;
constexpr int kIsleShadowStep = 512;
/** 第 slot 座島的邊長（像素）：sizeM＝範圍的邊長、cellM＝一格最多幾公尺、step＝對齊到幾的倍數 */
int IsleTileN(int slot, int N, double sizeM, double cellM, int step);
/** 排位置：第 0 座在左上角，其他由大到小放進最低的空位；試幾種寬度，取總面積最小的。寬、高不超過 maxDim */
IslePack PackIsles(const std::vector<int>& sizes, int step, int maxDim = 16000);
/** 第 island 座島的岸邊距離場範圍邊長（m） */
double ShoreSizeM(const IslandInfo& I, const ShoreParams& p);
/** 岸邊拼圖最下面多 kShoreTable 列：左邊 kShoreTable×kShoreTable 是「世界這一格歸哪座島」（0＝沒有、k＝第 k−1 座；一格 kShoreOwnerM，中心在原點），
 *  右邊第 kShoreTable＋4k 起四格是第 k 座島的：範圍左下 X、Y、邊長（除以 kShoreSnapM，半精度才存得準）；包住島的圓和最高點（m）；在這張圖裡的左上角和邊長（像素，8 的倍數）；在山高表裡的左上角和邊長 */
constexpr int kShoreTable = 64;
constexpr double kShoreOwnerM = 1536, kShoreSnapM = 32;
struct ShoreAtlas { int w = 0, h = 0; std::vector<float> rgba; IslePack tab; };      // tab＝山高表怎麼排（tabN＝主島那塊的邊長）
/** 把好幾座島的岸邊距離場拼成一張（只有一座＝原樣）。fields 要用 ShoreParams::snap 建 */
ShoreAtlas PackShore(const std::vector<ShoreField>& fields, int tabN = kIsleTabN);

} // namespace ground
} // namespace azr
