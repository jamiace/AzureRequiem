// 三層浪改讀每格切好的法線貼圖（azr.OceanWave 1）和原本每點讀立體貼圖（0）比：真正的 AzrOceanV2.ush 當 C++ 編譯，真正烘焙的浪。
//   同一個鏡頭畫三張圖：原本、改後、標準（原本那套一個像素取 6×6 點平均）。量每一段俯角的亮度平均、起伏、和標準差多少（＝飛起來會閃的那一份）。
//   天空是簡單的漸層，不是遊戲的顏色，只比兩種做法。用法見 wave_check.sh。
#include "ocean_v2_shim.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <sys/mman.h>
#include <sys/wait.h>
#include <unistd.h>
static float2 gDX, gDY;
#define ddx(p) gDX
#define ddy(p) gDY
#include "AzrFarBend_cpu.h"
#include "AzrOcean_cpu.h"
static long g_wave = 0, g_sky = 0;
#include "AzrOceanV2_count.h"
#undef ddx
#undef ddy
#include "../../ue/Source/AzrWeather/Ground/AzrGroundCore.h"
float g_ddx = 0, g_fw = 0;
static Texture3D g_T[6], g_isle; static Texture2D g_shore, g_rows, g_W[8]; static std::vector<Texture2D> g_mip[8], g_rm; static SamplerState g_s;
static bool Load(Texture3D& t, const std::string& f, int n, int nz) {
  FILE* h = std::fopen(f.c_str(), "rb"); if (!h) return false;
  std::vector<uint16_t> r(size_t(n) * n * nz * 4); const bool ok = std::fread(r.data(), 2, r.size(), h) == r.size(); std::fclose(h);
  std::vector<float4> v(r.size() / 4); for (size_t i = 0; i < v.size(); i++) v[i] = float4(r[i * 4] / 65535.f, r[i * 4 + 1] / 65535.f, r[i * 4 + 2] / 65535.f, r[i * 4 + 3] / 65535.f);
  t.Init(n, n, nz, v); return ok;
}
static void Mips(Texture2D& t, std::vector<Texture2D>& m, int w, std::vector<float4> v) {
  m.clear(); Texture2D a; a.n = w; a.v = std::move(v); m.push_back(a);
  while (m.back().n > 1 || m.back().v.size() > 1) {
    const Texture2D& s = m.back(); const int W = s.n, H = int(s.v.size()) / W, w2 = std::max(1, W / 2), h2 = std::max(1, H / 2); Texture2D b; b.n = w2; b.v.resize(size_t(w2) * h2);
    for (int y = 0; y < h2; y++) for (int x = 0; x < w2; x++) { const int x1 = std::min(2 * x + 1, W - 1), y1 = std::min(2 * y + 1, H - 1); b.v[size_t(y) * w2 + x] = (s.v[size_t(2 * y) * W + 2 * x] + s.v[size_t(2 * y) * W + x1] + s.v[size_t(y1) * W + 2 * x] + s.v[size_t(y1) * W + x1]) * .25f; }
    m.push_back(b);
  }
  t.mip = &m; t.n = w;
}
/** 同 AzrOceanWave.usf 的 WaveCS：第 c 層、第 k 份、時間 T */
static void Slice(int i, int c, int k, float T) {
  const int N = c < 2 ? 256 : 128; g_mip[i].clear();
  for (int m = 0; (N >> m) > 0; m++) {
  const int n = N >> m; std::vector<float4> v(size_t(n) * n);
  if (m < 7) for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) {
    const float Sc = k ? AZR_V2_ALT_S : 1.f, L = AZR_V2_L[c] * Sc; const AzrV2Raw R = AzrV2_Fetch(g_T[c * 2], g_s, g_T[c * 2 + 1], g_s, c, float2((x + .5f) / n * L, (y + .5f) / n * L), T, float(m), Sc, true);
    v[size_t(y) * n + x] = float4(R.s.x, R.s.y, R.h, R.duu + R.dvv);
  }
  Texture2D t; t.n = n; t.v = std::move(v); g_mip[i].push_back(t);
  }
  g_W[i].mip = &g_mip[i]; g_W[i].n = N;
}
static void Waves(float T) { for (int i = 0; i < 6; i++) Slice(i, i / 2, i % 2, T); Slice(6, 1, 0, T - AZR_V2_FOAM_LAG); Slice(7, 1, 1, T - AZR_V2_FOAM_LAG); }

struct Scene { double h, pitch, sun, saz; };
static float4 W, Gain, Fm, Sh, Mi, Sun; static float gT;
static void Setup(const Scene& S, double hs) {
  azr::ground::OceanV2Inputs in; in.hs = hs; in.cloudWind = 8; in.swellFrac = .5; const auto st = azr::ground::OceanV2Compute(in);
  W = float4(float(hs), 263, 250, 8); Gain = float4(float(st.gain[0]), float(st.gain[1]), float(st.gain[2]), float(st.chopEff)); Fm = float4(float(st.jThresh), float(st.jSigma), float(st.coverage), 1); Sh = float4(.5f, 100, 700, 1); Mi = float4(float(st.u10), .03f, 8, 1);
  const float el = float(S.sun * .0174533), az = float(S.saz * .0174533); Sun = float4(std::cos(el) * std::cos(az), std::cos(el) * std::sin(az), std::sin(el), float(S.sun)); const bool night = S.sun < -4;
  View.DirectionalLightDirection = night ? normalize(float3(std::cos(az), std::sin(az), .45f)) : float3(Sun.x, Sun.y, Sun.z); View.DirectionalLightColor = night ? float4(.10f, .12f, .15f, 0) : S.sun < 9 ? float4(8, 4.2f, 1.6f, 0) : float4(9, 8.5f, 8, 0); View.SkyLightColor = float4(1, 1, 1, 1);
  const float B = night ? .004f : S.sun < 9 ? .35f : 1.f; const float3 c = S.sun < 9 && !night ? float3(1.f, .85f, .85f) : float3(.45f, .65f, 1.f), a = S.sun < 9 && !night ? float3(.8f, .35f, 0.f) : float3(.1f, .1f, .1f);
  const float cc[3] = {c.x, c.y, c.z}, aa[3] = {a.x, a.y, a.z}; for (int i = 0; i < 3; i++) View.SkyIrradianceEnvironmentMap[i] = float4(aa[i] * B * std::cos(az), aa[i] * B * std::sin(az), -.45f * B * cc[i], B * cc[i]);
}
static float3 SkyL(float3 n) { const float4 q(n.x, n.y, n.z, 1); return max(float3(dot(View.SkyIrradianceEnvironmentMap[0], q), dot(View.SkyIrradianceEnvironmentMap[1], q), dot(View.SkyIrradianceEnvironmentMap[2], q)), 0.f); }
/** 一個取樣點的顏色；px 是 1920×1080 裡的像素座標，f＝像素縮幾倍 */
static float gSlope, gRough;
static bool Shade(const Scene& S, double mx, double px, double py, double f, float3& C) {
  const double t = std::tan(30 * .0174533), cp = std::cos(S.pitch * .0174533), sp = std::sin(S.pitch * .0174533); double g[3][2];
  for (int q = 0; q < 3; q++) { const double u = ((px + f * (q == 1)) / 960 - 1) * t, v = (1 - (py + f * (q == 2)) / 540) * t * 1080 / 1920, dx = cp - v * sp, dz = sp + v * cp; if (dz > -2e-3) return false; g[q][0] = dx * S.h / -dz; g[q][1] = u * S.h / -dz; }
  gDX = float2(float(g[1][0] - g[0][0]), float(g[1][1] - g[0][1])); gDY = float2(float(g[2][0] - g[0][0]), float(g[2][1] - g[0][1]));
  const float3 Rel(float(g[0][0] * 100), float(g[0][1] * 100), float(-S.h * 100)), P(float((g[0][0] + mx) * 100), Rel.y + 512300.f, 0);
  AZR_SEA_SUN = 1; AZR_SEA55_ON = AzrV2_On55(Sun.w); AZR_SEA22_REAL = 1; AZR_SEA22_VIS = 1; AZR_SEA22_SKY = AZR_SEA22_SPARK = AZR_SEA22_NIGHT = AZR_SEA22_GLOW = 1; AZR_SEA22_HIGH = 1; AzrV2_gUnres = 1; AzrV2_gGust = AzrV2_gEven = AzrV2_gGlow = AzrV2_gBack = 0;
  const AzrV2Out o = AzrOceanV2_Surface(g_T[0], g_s, g_T[1], g_s, g_T[2], g_s, g_T[3], g_s, g_T[4], g_s, g_T[5], g_s, g_shore, g_s, g_rows, g_s, g_rows, g_s, g_rows, g_s, g_isle, g_s, g_W[0], g_W[1], g_W[2], g_W[3], g_W[4], g_W[5], g_W[6], g_W[7], g_s, P, Rel, gT, W, Gain, Fm, Sh, Mi, float4(0, 0, 0, 0),
    float3(.0001f, .0006f, .0007f), float3(.00004f, .0001f, .0003f), float3(.004f, .0009f, .001f), float3(.0033f, .0016f, .0011f), Sun, float3(3, 2.5f, 2));
  gSlope = o.Normal.x / o.Normal.z; gRough = o.Rough;
  const float3 V = normalize(Rel * -1.f), N = o.Normal; float3 R = N * (2 * dot(V, N)) - V; R.z = std::fabs(R.z); const float keep = 1 - AzrV2_gGust, nv = std::max(dot(N, V), 0.02f), Fr = .02f + .98f * std::pow(1 - nv, 5.f), a = std::max(o.Rough * o.Rough, 2e-3f);
  const float3 L = View.DirectionalLightDirection, H = normalize(V + L); const float nh = std::max(dot(N, H), 0.f), d = nh * nh * (a * a - 1) + 1, D = a * a / (3.14159f * d * d), F = .02f + .98f * std::pow(1 - std::max(dot(V, H), 0.f), 5.f);
  const float3 sunC(View.DirectionalLightColor.x, View.DirectionalLightColor.y, View.DirectionalLightColor.z), wat(o.Scat.x / (o.Scat.x + o.Abs.x), o.Scat.y / (o.Scat.y + o.Abs.y), o.Scat.z / (o.Scat.z + o.Abs.z));
  C = (SkyL(R) * Fr + sunC * (L.z > 0 ? std::min(D * F / (4 * nv + .05f), 60.f) : 0.f)) * keep + wat * (SkyL(float3(0, 0, 1)) * .5f + sunC * (.12f * std::max(L.z, 0.f))) + o.Sss; C = C * (1 - o.Foam) + (SkyL(float3(0, 0, 1)) * .6f + sunC * (.2f * std::max(L.z, 0.f))) * o.Foam; return true;
}
static float Lum(float3 c) { return .2126f * c.x + .7152f * c.y + .0722f * c.z; }
static void Set(int m) { AZR_OC_WAVE = m & 1; AZR_OC_TEX = (m >> 1) & 1; AZR_OC_OFF = m & 4 ? 1 : 0; AZR_OC_FILTER = m & 8 ? 1 : 0; }      // 4＝三層浪整個關掉，看它在這個時刻還剩多少作用
/** 閃爍：同一個像素取 16 個位置（像素大小照算），彼此差多少＝平飛時一明一暗的量；標準＝36 個細點的平均。沿視線往下 dn 度、偏離太陽 az 度 */
static void Flicker(double H, double sun, double hs, const std::string& modes) {
  std::printf("%5s %5s |%s\n", "往下", "偏太陽", " 每種方式：坡 看得到/漏掉（比例）、亮度(2 的次方) 看得到/漏掉（比例）、平均亮度比標準、粗糙度");
  for (double az : {0., 40.}) for (double dn : {1., 2., 4., 8., 16., 30.}) {
    const Scene S{H, -dn, sun, az}; Setup(S, hs); std::printf("%5.0f %5.0f |", dn, az); const int np = 160; std::vector<double> ref(np); double rm = 0;
    auto At = [&](int i, double& mx, double& px) { mx = i * 733.7; px = 960 + ((i * 37) % 41 - 20); };
    for (int i = 0; i < np; i++) { double mx, px; At(i, mx, px); float3 c, C(0, 0, 0); Set(0); for (int j = 0; j < 36; j++) { Shade(S, mx, px + (j % 6) / 6., 540 + (j / 6) / 6., 1 / 6., c); C = C + c * (1 / 36.f); } ref[i] = Lum(C); rm += ref[i] / np; }
    for (char m : modes) {
      double in[2] = {}, a1[2] = {}, a2[2] = {}, mean = 0, ro = 0; Set(m - '0');
      for (int i = 0; i < np; i++) { double mx, px, v[2] = {}, w[2] = {}; At(i, mx, px); float3 c; for (int j = 0; j < 16; j++) { Shade(S, mx, px + (j % 4 + .5) / 4, 540 + (j / 4 + .5) / 4, 1, c); const double x[2] = {gSlope, std::log2(Lum(c) + .05 * rm)}; mean += Lum(c) / 16 / np; ro += gRough / 16 / np; for (int k = 0; k < 2; k++) { v[k] += x[k] / 16; w[k] += x[k] * x[k] / 16; } }
        for (int k = 0; k < 2; k++) { in[k] += std::max(0., w[k] - v[k] * v[k]) / np; a1[k] += v[k] / np; a2[k] += v[k] * v[k] / np; } }
      std::printf(" %c", m); for (int k = 0; k < 2; k++) { const double o = std::sqrt(std::max(1e-12, a2[k] - a1[k] * a1[k])), l = std::sqrt(in[k]); std::printf(" %.3f/%.3f(%3.0f%%)", o, l, 100 * l / o); } std::printf(" %.2f %.2f |", mean / rm, ro);
    }
    std::puts("");
  }
}
int main(int argc, char** argv) {
  // wave_check <浪貼圖資料夾> <rows.raw> <輸出前綴> <高 m> <俯角> <太陽> <太陽偏幾度> <浪高> <銳利> <各向異性> <寬> <高> <方式清單> [連續片：幾格 每格幾 m]
  auto F = [&](int i, double d) { return argc > i ? std::atof(argv[i]) : d; };
  const std::string dir = argv[1], out = argv[3]; for (int c = 0; c < 3; c++) for (int k = 0; k < 2; k++) if (!Load(g_T[c * 2 + k], dir + "/" + std::string(k ? "B" : "A") + char('0' + c) + ".raw", c < 2 ? 256 : 128, 64)) { std::puts("讀不到浪貼圖"); return 2; }
  { std::vector<unsigned char> r(256 * 1024 * 4); FILE* f = std::fopen(argv[2], "rb"); if (!f || std::fread(r.data(), 1, r.size(), f) != r.size()) { std::puts("讀不到 rows.raw"); return 2; } std::fclose(f); std::vector<float4> v(256 * 1024); for (size_t i = 0; i < v.size(); i++) v[i] = float4(r[i * 4] / 255.f, r[i * 4 + 1] / 255.f, r[i * 4 + 2] / 255.f, 1); Mips(g_rows, g_rm, 256, v); }
  const Scene S{F(4, 122), F(5, -8), F(6, 3), F(7, 4)}; Setup(S, F(8, 1)); AZR_WV_SHARP = float(F(9, .85)); Texture2D::kAniso = int(F(10, 8)); AZR_OC_SKIP = 1;
  if (out == "閃爍") { AZR_OC_SKIP = 1; gT = 100; Waves(gT); Flicker(S.h, S.sun, F(8, 1), argc > 13 ? argv[13] : "081"); return 0; }
  const int w = int(F(11, 960)), h = int(F(12, 540)), N = int(F(14, 1)); const std::string modes = argc > 13 ? argv[13] : "01t"; const double step = F(15, 2); const int K = 4, nm = int(modes.size());
  float* buf = static_cast<float*>(mmap(nullptr, sizeof(float) * 3 * w * h * nm, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS, -1, 0));
  for (int fr = 0; fr < N; fr++) {
    gT = 100 + fr / 30.f; Waves(gT);
    for (int c = 0; c < K; c++) if (!fork()) {
      for (int y = c; y < h; y += K) for (int x = 0; x < w; x++) for (int m = 0; m < nm; m++) {
        const double px = 960 - w / 2 + x, py = 1080 - h + y; float3 C(0, 0, 0), s; if (modes[m] == 't') { Set(0); for (int j = 0; j < 36; j++) if (Shade(S, fr * step, px + (j % 6) / 6., py + (j / 6) / 6., 1 / 6., s)) C = C + s * (1 / 36.f); } else { Set(modes[m] - '0'); Shade(S, fr * step, px + .5, py + .5, 1, C); }
        float* o = buf + 3 * ((size_t(m) * h + y) * w + x); o[0] = C.x; o[1] = C.y; o[2] = C.z;
      }
      _exit(0);
    }
    while (wait(nullptr) > 0) {}
    char nam[512]; std::snprintf(nam, sizeof nam, "%s_%04d.f32", out.c_str(), fr); FILE* f = std::fopen(nam, "wb"); std::fwrite(buf, 4, size_t(3) * w * h * nm, f); std::fclose(f);
  }
}
