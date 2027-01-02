// ue/Shaders/AzrOceanV2.ush 的 CPU 測試用替身：在 ground_hlsl_shim.h 之外補上 Texture3D／Texture2D／SamplerState 與幾個內建函式。
//   Texture3D：每一層 mip 用 2×2×2 平均建好；SampleLevel＝三軸線性內插、重複（wrap），mip 之間再線性內插（和 GPU 的三線性過濾同一個意思）。
//   Texture2D：只有第 0 層、雙線性、夾邊（clamp）。不是真的 GPU：HLSL 專屬的錯誤要到 ROG 才看得到。
#pragma once
#include "ground_hlsl_shim.h"
#include <cmath>
#include <memory>
#include <vector>
using std::log2; using std::atan; using std::tan;
inline float2 lerp(float2 a, float2 b, float t) { return float2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t); }
// 海面 //cu44 讀引擎的貼圖補償：-0.3＝100% 解析度，測試照這個算，等於不變
using std::exp2; inline float lerp(float a, double b, float t) { return a + ((float)b - a) * t; }
inline float4 operator*(float4 a, float b) { return float4(a.x * b, a.y * b, a.z * b, a.w * b); }
inline float4 operator+(float4 a, float4 b) { return float4(a.x + b.x, a.y + b.y, a.z + b.z, a.w + b.w); }

struct SamplerState {};

struct int3 { int x, y, z; int3(int a, int b, int c) : x(a), y(b), z(c) {} };
struct Texture3D {
  void GetDimensions(unsigned& w, unsigned& h, unsigned& d) const { const Level& l = (*pv)[0]; w = unsigned(l.nx); h = unsigned(l.ny); d = unsigned(l.nz); }
  struct Level { int nx = 0, ny = 0, nz = 0; std::vector<float4> v; };
  std::shared_ptr<std::vector<Level>> pv = std::make_shared<std::vector<Level>>();      // 著色器以值傳貼圖：共用指標，不要每次整張複製
  /** 第 0 層：v[(z*ny + y)*nx + x]；建好 mip */
  void Init(int nx, int ny, int nz, const std::vector<float4>& v0) {
    std::vector<Level>& lv = *pv;
    lv.clear(); lv.push_back(Level{nx, ny, nz, v0});
    while (lv.back().nx > 1 || lv.back().ny > 1 || lv.back().nz > 1) {
      const Level& a = lv.back(); Level b;
      b.nx = std::max(1, a.nx / 2); b.ny = std::max(1, a.ny / 2); b.nz = std::max(1, a.nz / 2);
      b.v.resize(size_t(b.nx) * b.ny * b.nz);
      for (int z = 0; z < b.nz; z++) for (int y = 0; y < b.ny; y++) for (int x = 0; x < b.nx; x++) {
        float4 s; int n = 0;
        for (int dz = 0; dz < (a.nz > 1 ? 2 : 1); dz++) for (int dy = 0; dy < (a.ny > 1 ? 2 : 1); dy++) for (int dx = 0; dx < (a.nx > 1 ? 2 : 1); dx++) {
          s = s + a.v[(size_t(z * (a.nz > 1 ? 2 : 1) + dz) * a.ny + size_t(y * (a.ny > 1 ? 2 : 1) + dy)) * a.nx + size_t(x * (a.nx > 1 ? 2 : 1) + dx)]; n++;
        }
        b.v[(size_t(z) * b.ny + y) * b.nx + x] = s * (1.f / n);
      }
      lv.push_back(std::move(b));
    }
  }
  float4 At(const Level& L, int x, int y, int z) const {
    x = ((x % L.nx) + L.nx) % L.nx; y = ((y % L.ny) + L.ny) % L.ny; z = ((z % L.nz) + L.nz) % L.nz;
    return L.v[(size_t(z) * L.ny + y) * L.nx + x];
  }
  float4 Tri(const Level& L, float3 q) const {
    const float fx = q.x * L.nx - 0.5f, fy = q.y * L.ny - 0.5f, fz = q.z * L.nz - 0.5f;
    const int x0 = int(std::floor(fx)), y0 = int(std::floor(fy)), z0 = int(std::floor(fz));
    const float tx = fx - x0, ty = fy - y0, tz = fz - z0;
    float4 r;
    for (int c = 0; c < 8; c++) {
      const int dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
      const float w = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty) * (dz ? tz : 1 - tz);
      r = r + At(L, x0 + dx, y0 + dy, z0 + dz) * w;
    }
    return r;
  }
  float4 SampleLevel(SamplerState, float3 q, float lod) const {
    const std::vector<Level>& lv = *pv;
    lod = std::max(0.f, std::min(float(lv.size() - 1), lod));
    const int l0 = int(std::floor(lod)); const int l1 = std::min(int(lv.size()) - 1, l0 + 1); const float t = lod - l0;
    const float4 a = Tri(lv[size_t(l0)], q);
    if (t <= 0 || l1 == l0) return a;
    const float4 b = Tri(lv[size_t(l1)], q);
    return a * (1 - t) + b * t;
  }
};

struct Texture2D {
  int n = 0; std::vector<float4> v;      // v[j*n + i]：i 沿 u、j 沿 v
  const std::vector<Texture2D>* mip = nullptr;      // 有給＝無縫重複的貼圖，(*mip)[0] 是第 0 級，每級長寬減半；用指標，傳參數時不會整張複製
  float4 SampleLevel(SamplerState, float2 uv, float lod) const {
    if (mip) {
      auto one = [&](size_t k) {
        const Texture2D& m = (*mip)[k]; const int h = int(m.v.size()) / m.n;
        const double fx = (double(uv.x) - std::floor(double(uv.x))) * m.n - 0.5, fy = (double(uv.y) - std::floor(double(uv.y))) * h - 0.5;
        const int x0 = int(std::floor(fx)), y0 = int(std::floor(fy)); const float tx = float(fx - x0), ty = float(fy - y0);
        auto at = [&](int x, int y) { return m.v[size_t((y + h) % h) * m.n + (x + m.n) % m.n]; };
        return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
      };
      const float l = std::min(float(mip->size() - 1), std::max(0.0f, lod)); const size_t k = size_t(l); const float q = l - k;
      return q > 0 ? one(k) * (1 - q) + one(k + 1) * q : one(k);
    }
    if (n == 0) return float4(0, 0, 0, 0);
    const int h = int(v.size()) / n;      // 拼圖不是正方形
    const float fx = uv.x * n - 0.5f, fy = uv.y * h - 0.5f;
    const int x0 = int(std::floor(fx)), y0 = int(std::floor(fy));
    const float tx = fx - x0, ty = fy - y0;
    auto at = [&](int x, int y) { x = std::min(n - 1, std::max(0, x)); y = std::min(h - 1, std::max(0, y)); return v[size_t(y) * n + x]; };
    return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
  }
  void GetDimensions(unsigned& w, unsigned& h) const { w = unsigned(n); h = n ? unsigned(v.size()) / unsigned(n) : 0u; }
  float4 Load(int3 p) const { return v[size_t(p.y) * n + p.x]; }
};

// r12 起 AzrOcean.ush 也讀貼圖（離岸距離圖、斜率圖）：補上 UE 的 Texture2DSample／Texture2DSampleLevel、any() 與 float2 比較
struct bool2 { bool x, y; };
inline bool2 operator<(float2 a, double b) { return bool2{a.x < b, a.y < b}; }
inline bool2 operator>(float2 a, double b) { return bool2{a.x > b, a.y > b}; }
inline bool any(bool2 b) { return b.x || b.y; }
inline float2& operator*=(float2& a, float b) { a.x *= b; a.y *= b; return a; }
inline float2& operator-=(float2& a, float2 b) { a.x -= b.x; a.y -= b.y; return a; }
inline float3& operator*=(float3& a, float3 b) { a.x *= b.x; a.y *= b.y; a.z *= b.z; return a; }
inline float4 Texture2DSampleLevel(const Texture2D& t, SamplerState s, float2 uv, float l) { return t.SampleLevel(s, uv, l); }
inline float4 Texture2DSample(const Texture2D& t, SamplerState s, float2 uv) { return t.SampleLevel(s, uv, 0); }
// r14l：AzrOceanV2.ush 讀引擎的 View 常數（日光方向／顏色、天光球諧、天光顏色）與 PI、refract。測試裡日光、天光顏色預設 0（只驗水色那一段）
#ifndef PI
#define PI 3.1415926535897932f
#endif
inline float3 max(float3 a, float b) { return max(a, float3(b, b, b)); }
inline float dot(float4 a, float4 b) { return a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w; }
inline float3 refract(float3 i, float3 n, float eta) {
  const float c = dot(n, i), k = 1.f - eta * eta * (1.f - c * c);
  return k < 0.f ? float3(0, 0, 0) : i * eta - n * (eta * c + std::sqrt(k));
}
struct AzrTestView { float PreExposure = 1.0f; float3 DirectionalLightDirection = float3(0, 0, -1); float4 DirectionalLightColor; float4 SkyIrradianceEnvironmentMap[7]; float4 SkyLightColor; float MaterialTextureMipBias = -0.3f; };
static AzrTestView View;
