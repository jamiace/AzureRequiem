// 預覽用：把島的最細網格攤成方格。輸出 float32：左下角北、東（公尺）、格距、每邊點數、距離場每邊格數、距離場左下角北、東、邊長，再接 (高度, 法線 3, 線性顏色 3)×n²，再接距離場 RGBA×m²
#include <cmath>
#include <cstdio>
#include <vector>
#include "Ground/AzrGroundCore.h"
using namespace azr::ground;
int main(int, char** a) {
  std::vector<uint8_t> raw; if (FILE* f = std::fopen(a[1], "rb")) { std::fseek(f, 0, SEEK_END); raw.resize(size_t(std::ftell(f))); std::rewind(f); if (std::fread(raw.data(), 1, raw.size(), f) != raw.size()) return 1; std::fclose(f); }
  Heightfield h; if (!h.Load(raw.data(), raw.size())) return 1;
  TerrainBuildParams P; P.island = LargestIsland(); P.subdiv = 1; P.tileCells = 128; const TerrainMesh M = BuildTerrain(h, P);
  const int n = M.cells + 1; const double cx = -M.centerZ, cy = M.centerX, st = 2 * M.halfM / M.cells; std::vector<float> g(size_t(n) * size_t(n) * 7);
  for (const Tile& T : M.tiles) { const LodMesh& L = T.lods[0]; for (uint32_t i = 0; i < L.skirtFirstVertex; i++) {
    const long x = std::lround((L.pos[i * 3] / 100 + M.halfM) / st), y = std::lround((L.pos[i * 3 + 1] / 100 + M.halfM) / st); if (x < 0 || y < 0 || x >= n || y >= n) continue; float* o = &g[(size_t(y) * size_t(n) + size_t(x)) * 7];
    o[0] = L.pos[i * 3 + 2] / 100; for (size_t k = 0; k < 3; k++) { o[1 + k] = L.nrm[i * 3 + k]; const float c = L.rgba[i * 4 + k] / 255.f; o[4 + k] = c <= 0.04045f ? c / 12.92f : std::pow((c + 0.055f) / 1.055f, 2.4f); } } }
  ShoreParams Q; Q.res = 512; const ShoreField F = BuildShoreField(h, M.island, M.island, Q);
  const float H[8] = {float(cx - M.halfM), float(cy - M.halfM), float(st), float(n), float(F.n), float(F.x0Cm / 100), float(F.y0Cm / 100), float(F.sizeCm / 100)};
  std::fwrite(H, 4, 8, stdout); std::fwrite(g.data(), 4, g.size(), stdout); std::fwrite(F.rgba.data(), 4, F.rgba.size(), stdout);
}
