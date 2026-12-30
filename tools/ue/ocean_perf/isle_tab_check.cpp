// 說明見 isle_tab_check.sh
#include "ocean_v2_shim.h"
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <random>
#include <thread>
static float2 gDX, gDY;
#define ddx(p) gDX
#define ddy(p) gDY
#include "AzrOcean_cpu.h"
static long g_tap = 0;      // 讀山高圖、山高表幾次
#include "AzrOceanV2_isle.h"
#undef ddx
#undef ddy
#include "../../ue/Source/AzrWeather/Ground/AzrGroundCore.h"
using namespace azr::ground;
float g_ddx = 0, g_fw = 0;
static Texture2D g_shore; static Texture3D g_isle; static SamplerState g_s;
// 顯示卡的 11 位元浮點（6 位尾數）：Unreal 的 FFloat3Packed 直接截掉後面，這裡也截掉
static float Pack(float v, int bits) { if (v <= 0) return 0; int e; const float m = std::frexp(v, &e); return std::ldexp(std::floor(m * (2 << bits)) / (2 << bits), e); }
int main(int argc, char** argv) {
  std::ifstream f(argc > 1 ? argv[1] : "", std::ios::binary); std::vector<uint8_t> b((std::istreambuf_iterator<char>(f)), {}); const int map = argc > 2 ? std::atoi(argv[2]) : 1, isle = argc > 3 ? std::atoi(argv[3]) : 0; Heightfield hf(map); std::string err;
  if (!hf.Load(b.data(), b.size(), &err)) { std::printf("讀不到島：%s\n", err.c_str()); return 2; }
  const ShoreField F = BuildShoreField(hf, isle, isle, ShoreParams());
  g_shore.n = F.n; g_shore.v.resize(size_t(F.n) * F.n); for (size_t i = 0; i < g_shore.v.size(); i++) g_shore.v[i] = float4(F.rgba[i * 4], F.rgba[i * 4 + 1], F.rgba[i * 4 + 2], F.rgba[i * 4 + 3]);
  AZR_ISLE_DISC = float4(float(F.discX), float(F.discY), float(F.discR), float(F.discH)); AZR_OC_SKIP = 1; const float4 Box(float(F.x0Cm), float(F.y0Cm), float(F.sizeCm), 1);
  const int n = argc > 4 ? std::atoi(argv[4]) : IsleTileN(isle, kIsleTabN, IsleTabSizeM(F.discR), kIsleTabCellM, 8), A = kIsleTabA; const auto t0 = std::chrono::steady_clock::now();
  std::vector<float4> v(size_t(n) * n * A); std::vector<std::thread> th;
  for (int k = 0; k < 4; k++) th.emplace_back([&, k] { std::vector<float> o(size_t(n) * n * 3); for (int a = k; a < A; a += 4) { BuildIsleTabDir(F, a, o.data(), n); for (int i = 0; i < n * n; i++) v[size_t(a) * n * n + i] = float4(Pack(o[i * 3], 6), Pack(o[i * 3 + 1], 6), Pack(o[i * 3 + 2], 5), 0); } });
  for (auto& t : th) t.join();
  { Texture3D::Level L; L.nx = L.ny = n; L.nz = A; L.v = std::move(v); g_isle.pv->push_back(std::move(L)); }
  std::printf("烤表 %d×%d×%d：4 條執行緒 %.2f 秒；島半徑 %.0f m、最高 %.0f m\n", n, n, A, std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count(), F.discR, F.discH);
  std::mt19937 g(3); std::uniform_real_distribution<float> U(0, 1); std::normal_distribution<float> G(0, 1); int bad = 0;
  const double cell = F.sizeCm / 100 / F.n;
  auto land = [&](float2 p) { const float4 m = g_shore.SampleLevel(g_s, float2(float((p.x * 100 - Box.x) / Box.z), float((p.y * 100 - Box.y) / Box.z)), 0); return m; };
  for (float alt : {122.f, 914.f, 3048.f}) for (float off : {500.f, 2000.f, 6000.f, 15000.f, 30000.f}) {
    long tap[2] = {}, slow[2] = {}, waves = 0; double e[2] = {}; int m = 0, big[2] = {}, hit = 0, far[2] = {}, look = 0;
    for (int w = 0; w < 150; w++) {
      const float az = 6.2831853f * U(g), yaw = az + 3.14159f + (U(g) - .5f), pit = -U(g) * .3f - .002f; const float2 C(float(F.discX + std::cos(az) * (F.discR + off)), float(F.discY + std::sin(az) * (F.discR + off)));
      long mx[2] = {}; bool any = false;
      for (int q = 0; q < 32; q++) {      // 4×8 個相鄰像素＝顯示卡綁在一起跑的一批
        const float ya = yaw + (q % 8) * .002f, pi = pit - (q / 8) * .002f, t = -alt / std::tan(pi); if (t > 60000) continue;
        const float2 P(C.x + std::cos(ya) * t, C.y + std::sin(ya) * t); const float4 s = land(P); if (s.x < 20) continue;
        const float k = std::fabs(std::tan(-pi + 2 * .06f * G(g))), ra = ya + .06f * G(g), W = AzrV2_ReflWidth(0.35f, t), J = U(g); const float2 d(std::cos(ra), std::sin(ra)); const float3 R = normalize(float3(d.x, d.y, k));
        float eb = -k, tb = 0, hb = 0, th = 0;      // 正解：每 8 m 一步
        { const float cx = float(F.discX) - P.x, cy = float(F.discY) - P.y, al = cx * d.x + cy * d.y, pe = cx * d.y - cy * d.x, hh = float(F.discR * F.discR) - pe * pe; if (hh > 0) for (float x = std::max(al - std::sqrt(hh), 1.f); x < al + std::sqrt(hh); x += 8) { const float4 h = land(P + d * x); if (h.x < 0 && -h.y > 0) { const float ee = -h.y / x - k; if (ee > eb) { eb = ee; tb = x; hb = -h.y; } if (th <= 0 && ee > 0) th = x; } } }
        const float ridge = eb + k, wd = std::min(W, .6f * ridge), ref = hb > 0 ? smoothstep(-wd, wd, eb) : 0.f, rd = th > 0 ? th : tb;
        long c[2]; for (int o = 0; o < 2; o++) { AZR_OC_ISLETAB = float(o); g_tap = 0; float cv, hz; const float4 r = AzrV2_IslandReflect(g_shore, g_s, g_isle, g_s, P, R, Box, float3(.7f, 0, .7f), float3(3, 2, 1), float3(1, 1, 1), W, J, cv, hz);
          c[o] = g_tap; const float dc = std::fabs(cv - ref); e[o] += dc; big[o] += dc > .1f; if (ref > .3f && cv > .3f) { hit += o; far[o] += std::fabs(r.w - rd) > .15f * rd; } }
        m++; if (c[0]) { look++; any = true; } for (int o = 0; o < 2; o++) { tap[o] += c[o]; mx[o] = std::max(mx[o], c[o]); }
      }
      if (any) { waves++; slow[0] += mx[0]; slow[1] += mx[1]; }
    }
    std::printf("高 %4.0f m 離島 %5.0f m：讀圖/要找的像素 %5.1f → %4.1f；一批最慢的 %5.1f → %4.1f；蓋住程度差正解 %.4f → %.4f，差 > .1 %.2f%% → %.2f%%；打中位置差 > 15%% %.1f%% → %.1f%%\n", alt, off, double(tap[0]) / std::max(look, 1), double(tap[1]) / std::max(look, 1),
                double(slow[0]) / std::max(waves, 1l), double(slow[1]) / std::max(waves, 1l), e[0] / m, e[1] / m, 100. * big[0] / m, 100. * big[1] / m, 100. * far[0] / std::max(hit, 1), 100. * far[1] / std::max(hit, 1));
    bad += e[1] / m > .01 || big[1] > .02 * m;
  }
  // 緊貼島腳的海（ROG 12-27 拍到一條黑帶）：離岸 0～2,000 m，鏡頭在外海 122 m 高朝島看；倒影的線往島的方向走，不加亂數，只比蓋住程度和打中的位置
  for (int band = 0; band < 7; band++) {
    static const float Lo[] = {5, 50, 100, 200, 400, 600, 1000, 2000}; int m = 0, over[2] = {}, hit = 0, far[2] = {}; double sg[2] = {}, ab[2] = {}; long tap[2] = {};
    for (int w = 0; w < 400000 && m < 6000; w++) {
      const float a0 = 6.2831853f * U(g), r0 = float(F.discR) * std::sqrt(U(g)) * 1.1f; const float2 P(float(F.discX) + std::cos(a0) * r0, float(F.discY) + std::sin(a0) * r0); const float4 s = land(P); if (s.x < Lo[band] || s.x >= Lo[band + 1]) continue;
      const float D = 1500 + 8000 * U(g), ya = 6.2831853f * U(g); const float2 d(std::cos(ya), std::sin(ya)); if (land(P + d * (s.x + 400)).x > 0) continue;      // 前面就是島
      const float k = 122 / D + .12f * U(g), W = AzrV2_ReflWidth(0.35f, D); const float3 R = normalize(float3(d.x, d.y, k)); float eb = -k, tb = 0, hb = 0, th = 0;
      for (float x = 1; x < 2 * F.discR; x += 8) { const float4 h = land(P + d * x); if (h.x < 0 && -h.y > 0) { const float e = -h.y / x - k; if (e > eb) { eb = e; tb = x; hb = -h.y; } if (th <= 0 && e > 0) th = x; } }
      const float ridge = eb + k, wd = std::min(W, .6f * ridge), ref = hb > 0 ? smoothstep(-wd, wd, eb) : 0.f, rd = th > 0 ? th : tb; m++;
      for (int o = 0; o < 2; o++) { AZR_OC_ISLETAB = float(o); g_tap = 0; float cv, hz; const float4 r = AzrV2_IslandReflect(g_shore, g_s, g_isle, g_s, P, R, Box, float3(.7f, 0, .7f), float3(3, 2, 1), float3(1, 1, 1), W, .5f, cv, hz);
        tap[o] += g_tap; sg[o] += cv - ref; ab[o] += std::fabs(cv - ref); over[o] += std::fabs(cv - ref) > .1f; if (ref > .3f && cv > .3f) { hit += o; far[o] += std::fabs(r.w - rd) > std::max(.15f * rd, 30.f); } }
    }
    std::printf("離岸 %4.0f～%4.0f m（%d 點）：讀圖 %5.1f → %4.1f；蓋住程度多算 %+.4f → %+.4f、平均差 %.4f → %.4f、差 > .1 %.1f%% → %.1f%%；打中位置差 > 15%% %.1f%% → %.1f%%\n", Lo[band], Lo[band + 1], m, double(tap[0]) / m, double(tap[1]) / m, sg[0] / m, sg[1] / m, ab[0] / m, ab[1] / m, 100. * over[0] / m, 100. * over[1] / m, 100. * far[0] / std::max(hit, 1), 100. * far[1] / std::max(hit, 1));
    bad += ab[1] > ab[0] + .01 * m || over[1] > over[0] + .02 * m;
  }
  std::printf(bad ? "== %d 個位置誤差過大（平均 > .01 或差 > .1 的超過 2%%）\n" : "== 全部位置在範圍內\n", bad); return bad ? 1 : 0;
}
