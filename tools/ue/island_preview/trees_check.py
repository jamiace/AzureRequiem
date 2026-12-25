# -*- coding: utf-8 -*-
"""種樹規則的檢查：python tools/ue/island_preview/trees_check.py [height.bin]
1 著色器的林地（AzrIsland_Forest）和 C++ 的 ForestAmount 相同；2 平整斜坡不算谷底、谷底算、稜線不算；3 樹離開陡坡；4 有給高度檔時，照 PlantGroves 的原文種一次，數每公頃幾叢。
要 g++ 或 Windows 的 cl（先開 vcvars64）。"""
import os, re, shutil, subprocess, sys
import run

src = r'''#define main preview_main
#include "island_preview.cpp"
#undef main
static int bad = 0;
static void Check(bool ok, const char* s) { std::printf("%s %s\n", ok ? "過" : "沒過", s); if (!ok) bad++; }
int main(int argc, char** argv) {
  double d = 0, st = 0, ge = 0; int n = 0; char s[300];
  for (int i = 0; i < 200; i++) for (int j = 0; j < 200; j++) { const float X = 4000 + (i - 100) * 143.f, Y = -6000 + (j - 100) * 151.f, H = 5 + 13.f * ((i * 7 + j) % 100), Z = 0.55f + 0.0045f * ((i + j * 3) % 100); d = std::max(d, double(std::fabs(AzrIsland_Forest(float2(X, Y), H, Z) - ForestAmount(X, Y, H, Z)))); st += ForestAmount(X, Y, 300, 0.70f); ge += ForestAmount(X, Y, 300, 0.92f); n++; }
  std::snprintf(s, 300, "著色器和 C++ 的林地相同（最大差 %.4f）", d); Check(d < 0.02, s);
  std::snprintf(s, 300, "45 度陡坡的林地 %.3f，不到緩坡 %.3f 的七成五", st / n, ge / n); Check(IslandValleyTrees < 1 || st < 0.75 * ge, s);
  auto Below = [](auto H) { const double R = IslandValleyR; return float(0.25 * (H(-R, 0.0) + H(R, 0.0) + H(0.0, -R) + H(0.0, R)) - H(0.0, 0.0)); };
  const float pl = ValleyAmount(Below([](double x, double y) { return 0.7 * x + 0.3 * y; }), 0.80f), va = ValleyAmount(Below([](double x, double y) { return 0.3 * y + 0.4 * std::fabs(x); }), 0.90f), ri = ValleyAmount(Below([](double x, double y) { return 0.3 * y - 0.4 * std::fabs(x); }), 0.90f), cl = ValleyAmount(30, 0.55f);
  std::snprintf(s, 300, "谷底：斜坡 %.2f、谷 %.2f、稜 %.2f、55 度以上的溝 %.2f", pl, va, ri, cl); Check(pl < 0.01f && va > 0.9f && ri < 0.01f && cl < 0.01f, s);
  if (argc > 1) {
    FILE* fp = std::fopen(argv[1], "rb"); if (!fp || std::fread(&HN, 4, 1, fp) != 1 || std::fread(HO, 4, 3, fp) != 3) return 1; HH.resize(size_t(HN) * HN); if (std::fread(HH.data(), 4, HH.size(), fp) != HH.size()) return 1; std::fclose(fp);
    const Cam c = Look(float3(1e6f, 1e6f, 100), 0, 0, 60, 16, 9); std::vector<Ball> B; size_t groves = 0; std::vector<Inst> NI;
    { using std::cos; using std::sin;
#include "island_plant.h"
    }
    // 每叢樹畫 cnt5×3 顆球，球心離種的點不到 15 m：用球數當樹數的比例
    double A[4] = {}, K[4] = {}; auto Cls = [](double x, double y) { const float h = RockH(x, y); if (h < 8) return 3; const float gx = (RockH(x - 12, y) - RockH(x + 12, y)) / 24, gy = (RockH(x, y - 12) - RockH(x, y + 12)) / 24, nz = 1 / std::sqrt(1 + gx * gx + gy * gy), b = 0.25f * (RockH(x - 75, y) + RockH(x + 75, y) + RockH(x, y - 75) + RockH(x, y + 75)) - h; return nz < 0.76f ? 0 : b > 5 ? 1 : 2; };
    for (double x = HO[0]; x < HO[0] + HN * HO[2]; x += 20) for (double y = HO[1]; y < HO[1] + HN * HO[2]; y += 20) A[Cls(x, y)] += 0.04;
    for (const Ball& b : B) K[Cls(b.c.x, b.c.y)] += 1.0 / 15.6;
    std::printf("樹叢 %zu；每公頃：陡於 40 度 %.1f、谷底 %.1f、其他 %.1f\n", groves, K[0] / A[0], K[1] / A[1], K[2] / A[2]); if (IslandValleyTrees > 0) Check(K[1] / A[1] > 1.8 * K[0] / A[0] && K[0] / A[0] > 5, "谷底的樹至少是陡坡的 1.8 倍密，陡坡每公頃仍有 5 叢以上（不能像禿山）");
  }
  std::printf(bad ? "有 %d 項沒過\n" : "全部通過\n", bad); return bad ? 1 : 0;
}
'''
if __name__ == "__main__":
    d = os.path.dirname(run.build()); f = d + "/trees_check.cpp"; exe = d + "/trees_check.exe"; open(f, "w", encoding="utf-8").write(src)
    if shutil.which("g++"): subprocess.check_call(["g++", "-std=c++17", "-O2", "-w", "-pthread", "-I" + d, "-I" + run.HERE, f, "-o", exe])
    else: subprocess.check_call(["cl", "/nologo", "/std:c++20", "/utf-8", "/EHsc", "/O2", "/w", "/D_USE_MATH_DEFINES", "/DNOMINMAX", "/I" + d, "/I" + run.HERE, f, "/Fe" + exe, "/Fo" + d + "/"])
    sys.exit(subprocess.call([exe] + sys.argv[1:]))
