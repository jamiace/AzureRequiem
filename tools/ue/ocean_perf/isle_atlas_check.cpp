// 說明見 isle_atlas_check.sh
#include "ocean_v2_shim.h"
#include <cstdio>
#include <fstream>
#include <iterator>
#include <random>
#include <thread>
static float2 gDX, gDY;
#define ddx(p) gDX
#define ddy(p) gDY
#include "AzrOcean_cpu.h"
#include "AzrOceanV2_isle.h"
#undef ddx
#undef ddy
static SamplerState g_s;
inline float2 operator-(float2 a, double b) { return float2(float(a.x - b), float(a.y - b)); }
#include "AzrIsleShadow_cpu.h"
#include "../../ue/Source/AzrWeather/Ground/AzrGroundCore.h"
#include "../../ue/Source/AzrWeather/Public/Core/AzrIslandShadow.h"
using namespace azr::ground;
float g_ddx = 0, g_fw = 0;
// 顯示卡存的是半精度：拼圖裡的範圍、圓、歸屬都要剛好存得下
static float Half(float v) { if (v == 0) return 0; int e; const float m = std::frexp(v, &e); return std::ldexp(std::round(m * 2048) / 2048, e); }
static Texture2D Tex(int w, const std::vector<float>& p) { Texture2D t; t.n = w; t.v.resize(p.size() / 4); for (size_t i = 0; i < t.v.size(); i++) t.v[i] = float4(Half(p[i * 4]), Half(p[i * 4 + 1]), Half(p[i * 4 + 2]), Half(p[i * 4 + 3])); return t; }
int main(int argc, char** argv) {
  const int map = argc > 2 ? std::atoi(argv[2]) : 1; int bad = 0;
  std::ifstream f(argc > 1 ? argv[1] : "", std::ios::binary); std::vector<uint8_t> b((std::istreambuf_iterator<char>(f)), {}); Heightfield hf(map); std::string err;
  if (!hf.Load(b.data(), b.size(), &err)) { std::printf("讀不到島：%s\n", err.c_str()); return 2; }
  const int C = hf.Count(); std::vector<ShoreField> F(static_cast<size_t>(C)); std::vector<std::thread> th;
  for (int k = 0; k < C; k++) th.emplace_back([&, k] { ShoreParams p; p.snap = p.all = true; p.res = IsleTileN(k, 1024, ShoreSizeM(hf.List()[size_t(k)], p), kIsleShoreCellM, 8); F[size_t(k)] = BuildShoreField(hf, k, k, p); });
  for (auto& t : th) t.join();
  th.clear();
  const ShoreAtlas A = PackShore(F); const Texture2D atlas = Tex(A.w, A.rgba); std::vector<Texture2D> one; for (const auto& q : F) one.push_back(Tex(q.n, q.rgba));
  for (int k = 0; k < C; k++) std::printf("第 %d 座：岸邊 %d 格、一格 %.1f m；山高表 %d 格、一格 %.0f m\n", k, F[k].n, F[k].sizeCm / 100 / F[k].n, A.tab.t[k].n, IsleTabSizeM(F[k].discR) / A.tab.t[k].n);
  std::printf("岸邊 %d×%d（%.0f MB）、山高表 %d×%d×%d（%.0f MB）\n", A.w, A.h, A.w * double(A.h) * 8 / 1048576, A.tab.w, A.tab.h, kIsleTabA, A.tab.w * double(A.tab.h) * kIsleTabA * 4 / 1048576);
  // 山高表：拼圖和單張
  const int N = A.tab.w, D = kIsleTabA, H = A.tab.h; Texture3D big; std::vector<Texture3D> tab(static_cast<size_t>(C)); std::vector<float4> bv(size_t(N) * H * D);
  for (int k = 0; k < C; k++) {
    const AtlasTile t = A.tab.t[size_t(k)]; std::vector<float4> v(size_t(t.n) * t.n * D); std::vector<std::thread> tt;
    for (int w = 0; w < 4; w++) tt.emplace_back([&, w] { std::vector<float> o(size_t(t.n) * t.n * 3); for (int a = w; a < D; a += 4) { BuildIsleTabDir(F[size_t(k)], a, o.data(), t.n); for (int i = 0; i < t.n * t.n; i++) { const float4 q(o[i * 3], o[i * 3 + 1], o[i * 3 + 2], 0); v[size_t(a) * t.n * t.n + i] = q; bv[(size_t(a) * H + t.y + i / t.n) * N + t.x + i % t.n] = q; } } });
    for (auto& q : tt) q.join();
    Texture3D::Level L; L.nx = L.ny = t.n; L.nz = D; L.v = std::move(v); tab[size_t(k)].pv->push_back(std::move(L));
  }
  { Texture3D::Level L; L.nx = N; L.ny = H; L.nz = D; L.v = std::move(bv); big.pv->push_back(std::move(L)); }
  std::mt19937 g(5); std::uniform_real_distribution<float> U(0, 1); const float4 Many(float(F[0].x0Cm), float(F[0].y0Cm), float(F[0].sizeCm), float(C));
  auto single = [&](int k) { AZR_SHORE_TILE = AZR_TAB_TILE = float3(0, 0, 0); AZR_ISLE_DISC = float4(float(F[k].discX), float(F[k].discY), float(F[k].discR), float(F[k].discH)); return float4(float(F[k].x0Cm), float(F[k].y0Cm), float(F[k].sizeCm), 1); };
  AZR_OC_SKIP = 1;
  for (int k = 0; k < C; k++) {
    const ShoreField& q = F[size_t(k)]; double e = 0; int off = 0, m = 0;
    for (int i = 0; i < 20000; i++) {      // 1. 離岸 1 km 內：拼圖查到的和「所有島那幾張裡最近的岸」差不到一格半（每張格子不同大，鄰島會被範圍切掉一塊）
      const float2 P(float(q.x0Cm + U(g) * q.sizeCm), float(q.y0Cm + U(g) * q.sizeCm)); AzrV2Shore a = AzrV2_Shore(one[k], g_s, P, single(k)); for (int j = 0; j < C; j++) if (j != k) { const AzrV2Shore o = AzrV2_Shore(one[j], g_s, P, single(j)); if (o.dist < a.dist) a = o; } if (std::fabs(a.dist) > 1000) continue;
      const AzrV2Shore z = AzrV2_Shore(atlas, g_s, P, Many); m++; const double d = std::fabs(a.dist - z.dist); e = std::max(e, d); off += d > 80;
    }
    double ce = 0; int cb = 0, n = 0; long pick = 0;
    for (int i = 0; i < 20000; i++) {      // 2. 倒影：島外 0.5～25 km 往島看，拼圖和單張蓋住的一樣（別的島擋在前面、或比它高的不比）
      const float az = 6.2831853f * U(g), r = float(q.discR) + 500 + 24500 * U(g), dir = az + 3.14159f + (U(g) - .5f) * .6f; const float2 P(float(q.discX) + std::cos(az) * r, float(q.discY) + std::sin(az) * r);
      bool other = false; for (int j = 0; j < C; j++) if (j != k) { const float cx = float(F[j].discX) - P.x, cy = float(F[j].discY) - P.y, al = cx * std::cos(dir) + cy * std::sin(dir), pe = cx * std::sin(dir) - cy * std::cos(dir); other |= al + F[j].discR > 0 && std::fabs(pe) < F[j].discR; }
      if (other) continue;
      const float3 R = normalize(float3(std::cos(dir), std::sin(dir), .002f + .15f * U(g))); const float J = U(g); float c0, c1, z0, z1;
      for (int o = 0; o < 2; o++) {
        AZR_OC_ISLETAB = float(o); const float4 Bx = single(k); const float4 s0 = AzrV2_IslandReflect(one[k], g_s, tab[k], g_s, P, R, Bx, float3(.7f, 0, .7f), float3(3, 2, 1), float3(1, 1, 1), .06f, J, c0, z0);
        const float4 s1 = AzrV2_IslandReflect(atlas, g_s, big, g_s, P, R, Many, float3(.7f, 0, .7f), float3(3, 2, 1), float3(1, 1, 1), .06f, J, c1, z1);
        const double d = std::max(std::fabs(c0 - c1), std::max(std::fabs(s0.x - s1.x), std::fabs(s0.w - s1.w) / 1000 * (c0 > .01f))); ce = std::max(ce, d); cb += d > .02; n++; pick += c1 > .1f;
      }
    }
    std::printf("第 %d 座：岸邊 %d 點最大差 %.3f m（%d 點 > 80 m）；倒影 %d 點最大差 %.4f（%d 點 > .02，看得到島的 %ld 點）\n", k, m, e, off, n, ce, cb, pick); bad += off > m / 100 || cb > 2 || pick < 200 || m < 200;
  }
  // 3. 離所有島都遠的地方＝外海
  int sea = 0; for (int i = 0; i < 20000; i++) { const float2 P((U(g) - .5f) * 1.6e7f, (U(g) - .5f) * 1.6e7f); bool in = false; for (const auto& q : F) in |= P.x > q.x0Cm && P.y > q.y0Cm && P.x < q.x0Cm + q.sizeCm && P.y < q.y0Cm + q.sizeCm; if (!in) sea += AzrV2_Shore(atlas, g_s, P, Many).dist < 9e4f; }
  std::printf("外海查到島的點：%d\n", sea); bad += sea > 0;
  // 4. 影子圖：拼圖（著色器）和每座島各算一張取最暗的（C++）比
  for (float el : {4.f, 15.f, 50.f}) for (float az : {35.f, 200.f}) {
    std::vector<azrw::IsleHeights> Hs(static_cast<size_t>(C)); std::vector<azrw::IsleShadowArea> Ar(static_cast<size_t>(C)); std::vector<azrw::IsleShadowMap> M[2]; Texture2D t[2]; float most = 0; std::vector<int> Z;
    for (int k = 0; k < C; k++) {      // 圖縮成四分之一，每格的公尺數放大四倍
      const IslandInfo& I = hf.List()[size_t(k)]; azrw::IsleHeights& h = Hs[size_t(k)]; h.n = 300; h.cell = 2 * I.b / 299; h.x0 = -I.z - I.b; h.y0 = I.x - I.b; h.h.resize(90000);
      for (int i = 0; i < 300; i++) for (int j = 0; j < 300; j++) h.h[size_t(i) * 300 + j] = float(Heightfield::VisualHeight(hf.SignedHeight(h.y0 + j * h.cell, -(h.x0 + i * h.cell), k)));
      Ar[size_t(k)] = azrw::FitIsleShadow(h, true); most = std::max(most, float(Ar[size_t(k)].sizeM)); Z.push_back(IsleTileN(k, 512, Ar[size_t(k)].sizeM, kIsleShadowCellM * 4, kIsleShadowStep / 4));
    }
    const IslePack K = PackIsles(Z, kIsleShadowStep / 4); const int W = K.w, R = K.h;
    for (auto& q : t) { q.n = W; q.v.assign(size_t(W) * (R + 1), float4(0, 0, 0, 0)); }
    for (int k = 0; k < C; k++) {
      const azrw::IsleHeights& h = Hs[size_t(k)]; const AtlasTile T = K.t[size_t(k)];
      for (int o = 0; o < 2; o++) {
        M[o].emplace_back(); azrw::BuildIsleShadow(h, Ar[size_t(k)], T.n, az + o * .3, el + o * .1, M[o].back());
        for (int i = 0; i < T.n * T.n; i++) t[o].v[size_t(T.y + i / T.n) * W + T.x + i % T.n] = float4(M[o].back().px[i * 2] / 65535.f, M[o].back().px[i * 2 + 1] / 65535.f, 0, 0);
        t[o].v[size_t(R) * W + k * 3] = float4(float((Ar[k].cx + 65536) / 2 / 65535), float((Ar[k].cy + 65536) / 2 / 65535), 0, 0); t[o].v[size_t(R) * W + k * 3 + 1] = float4(float(Ar[k].sizeM / 2 / 65535), T.n / 65535.f, 0, 0); t[o].v[size_t(R) * W + k * 3 + 2] = float4(T.x / 65535.f, T.y / 65535.f, 0, 0);
      }
    }
    auto Ax = [](const azrw::IsleShadowMap& m) { return float4(float(m.ux), float(m.uy), float(m.tanDark), float(m.tanLit)); }; double e = 0; int off = 0, dark = 0;
    for (int i = 0; i < 40000; i++) {
      const double x = (U(g) - .5) * 9e4, y = (U(g) - .5) * 9e4, z = U(g) < .5f ? 0 : U(g) * 2000; double want = 1; for (int k = 0; k < C; k++) want = std::min(want, azrw::IsleLit(M[0][k], M[1][k], .4, Ar[k], x, y, z));
      const float got = AzrIsle_Lit(float3(float(x * 100), float(y * 100), float(z * 100)), t[0], t[1], float4(0, 0, most, float(C)), Ax(M[0][0]), Ax(M[1][0]), .4f); const double d = std::fabs(got - want); e = std::max(e, d); off += d > .05; dark += want < .5;
    }
    std::printf("影子 仰角 %.0f 方位 %.0f：4 萬點差 > .05 的 %d 點（最大 %.3f），影子裡 %d 點\n", el, az, off, e, dark); bad += off > 40 || dark < 20;
  }
  std::printf(bad ? "== %d 項不對\n" : "== 拼圖和每座島各一張一樣\n", bad); return bad ? 1 : 0;
}
