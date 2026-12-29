// 讓 ue/Shaders/AzrOcean.ush、AzrHaze.ush 能用 g++ 編譯、測試的最小 HLSL 替身（float2/3/4、常用內建函式）。
//   tools/ue/ground_run.sh 先把 .ush 的 swizzle 改寫成函式呼叫（.xy → .xy()、.rgb → .xyz()、.a → .w），再 include 這個檔之後 include 它。
//   ddx／ddy 回傳 (g_ddx, 0)／(0, g_ddx)（一個像素跨過的公尺數；0 = 沒有頻寬限制），fwidth 回傳 (g_fw, g_fw)（測試自己設）。不是真的 GPU 編譯：HLSL 專屬的錯誤要到 ROG 才看得到。
#pragma once
#include <algorithm>
#include <cmath>
struct float2 {
  float x, y;
  float2() : x(0), y(0) {}
  float2(float a, float b) : x(a), y(b) {}
  explicit float2(float a) : x(a), y(a) {}
};
struct float3;
struct XyRef { float& x; float& y; XyRef& operator+=(const float2& o) { x += o.x; y += o.y; return *this; } operator float2() const { return float2(x, y); } };
struct float3 {
  float x, y, z;
  float3() : x(0), y(0), z(0) {}
  float3(float a, float b, float c) : x(a), y(b), z(c) {}
  float3(const float2& a, float c) : x(a.x), y(a.y), z(c) {}
  XyRef xy() { return XyRef{x, y}; }
  float2 xy() const { return float2(x, y); }
  float3 xyz() const { return *this; }
  float3& operator+=(const float3& o) { x += o.x; y += o.y; z += o.z; return *this; }
};
struct float4 {
  float x, y, z, w;
  float4() : x(0), y(0), z(0), w(0) {}
  float4(float a, float b, float c, float d) : x(a), y(b), z(c), w(d) {}
  float4(const float3& a, float d) : x(a.x), y(a.y), z(a.z), w(d) {}
  float2 gb() const { return float2(y, z); }
  float2 xy() const { return float2(x, y); }
  float3 xyz() const { return float3(x, y, z); }
};
#define OP2(op) inline float2 operator op(float2 a, float2 b) { return float2(a.x op b.x, a.y op b.y); } \
  inline float2 operator op(float2 a, float b) { return float2(a.x op b, a.y op b); } inline float2 operator op(float a, float2 b) { return float2(a op b.x, a op b.y); } \
  inline float3 operator op(float3 a, float3 b) { return float3(a.x op b.x, a.y op b.y, a.z op b.z); } \
  inline float3 operator op(float3 a, float b) { return float3(a.x op b, a.y op b, a.z op b); } inline float3 operator op(float a, float3 b) { return float3(a op b.x, a op b.y, a op b.z); }
OP2(+) OP2(-) OP2(*) OP2(/)
inline float2 operator-(float2 a) { return float2(-a.x, -a.y); }
inline float3 operator-(float3 a) { return float3(-a.x, -a.y, -a.z); }
inline float2& operator+=(float2& a, float2 b) { a.x += b.x; a.y += b.y; return a; }
inline float3& operator*=(float3& a, float b) { a.x *= b; a.y *= b; a.z *= b; return a; }
#define F1(name, expr) inline float name(float v) { return expr; } inline float2 name(float2 v) { return float2(name(v.x), name(v.y)); } inline float3 name(float3 v) { return float3(name(v.x), name(v.y), name(v.z)); }
F1(frac, v - std::floor(v)) F1(saturate, std::min(1.f, std::max(0.f, v)))
using std::sin; using std::cos; using std::sqrt; using std::floor; using std::abs; using std::pow;
inline float2 floor(float2 v) { return float2(std::floor(v.x), std::floor(v.y)); }
using std::exp; using std::log; using std::acos;
inline float3 exp(float3 v) { return float3(std::exp(v.x), std::exp(v.y), std::exp(v.z)); }
inline float3 max(float3 a, float3 b) { return float3(a.x > b.x ? a.x : b.x, a.y > b.y ? a.y : b.y, a.z > b.z ? a.z : b.z); }
inline float2 abs(float2 v) { return float2(std::fabs(v.x), std::fabs(v.y)); }
inline float max(float a, float b) { return a > b ? a : b; } inline float min(float a, float b) { return a < b ? a : b; }
inline float2 max(float2 a, float2 b) { return float2(max(a.x, b.x), max(a.y, b.y)); } inline float2 min(float2 a, float2 b) { return float2(min(a.x, b.x), min(a.y, b.y)); }
inline float clamp(float v, float a, float b) { return std::min(b, std::max(a, v)); }
inline float lerp(float a, float b, float t) { return a + (b - a) * t; }
inline float3 lerp(float3 a, float3 b, float t) { return a + (b - a) * t; }
inline float smoothstep(float a, float b, float x) { const float t = saturate((x - a) / (b - a)); return t * t * (3 - 2 * t); }
inline float2 smoothstep(float2 a, float2 b, float2 x) { return float2(smoothstep(a.x, b.x, x.x), smoothstep(a.y, b.y, x.y)); }
inline float dot(float2 a, float2 b) { return a.x * b.x + a.y * b.y; }
inline float dot(float3 a, float3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline float length(float2 a) { return std::sqrt(dot(a, a)); } inline float length(float3 a) { return std::sqrt(dot(a, a)); }
inline float3 normalize(float3 a) { return a / length(a); }
inline float3 reflect(float3 i, float3 n) { return i - n * (2.0f * dot(i, n)); }
inline float radians(float d) { return d * 0.017453292f; }
extern float g_ddx, g_fw;
inline float2 ddx(float2) { return float2(g_ddx, 0); } inline float2 ddy(float2) { return float2(0, g_ddx); }
inline float2 fwidth(float2) { return float2(g_fw, g_fw); }
inline float2 lerp(float2 a, float2 b, float2 t) { return float2(lerp(a.x, b.x, t.x), lerp(a.y, b.y, t.y)); }
