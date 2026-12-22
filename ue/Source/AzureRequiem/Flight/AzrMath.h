// three.js r170 的向量／四元數運算（同公式、同順序），給飛控、輸入、鏡頭共用；改這裡要重跑 tools/ue/flight_parity_test.cpp
#pragma once
#include "AzrFlightCore.h"
#include <cmath>

namespace azr {
namespace m {

constexpr double kPi = 3.141592653589793;   // 與 JS 的 Math.PI 相同
constexpr double DEG = kPi / 180;
constexpr double G = 9.81;
inline double kmh(double v) { return v / 3.6; }
inline double clamp(double v, double a, double b) { return v < a ? a : v > b ? b : v; }
inline double lerp(double a, double b, double t) { return a + (b - a) * t; }
inline double invLerp(double a, double b, double v) { return clamp((v - a) / (b - a), 0, 1); }
inline double damp(double cur, double target, double rate, double dt) { return cur + (target - cur) * (1 - std::exp(-rate * dt)); }
inline double sgn(double v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }   // JS Math.sign（±0 視為 0）

// ---- three.js 的向量／四元數（同公式、同順序）----
inline double dot(const V3& a, const V3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline double len(const V3& a) { return std::sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }
inline double lenSq(const V3& a) { return a.x * a.x + a.y * a.y + a.z * a.z; }
inline V3 scale(const V3& a, double s) { return {a.x * s, a.y * s, a.z * s}; }
inline V3 cross(const V3& a, const V3& b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
inline V3 normalize(const V3& a) { double l = len(a); if (l == 0) l = 1; const double k = 1 / l; return {a.x * k, a.y * k, a.z * k}; }   // divideScalar(length() || 1) = multiplyScalar(1 / l)
inline V3 applyQuat(const V3& v, const Q4& q) {
  const double tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x);
  return {v.x + q.w * tx + q.y * tz - q.z * ty, v.y + q.w * ty + q.z * tx - q.x * tz, v.z + q.w * tz + q.x * ty - q.y * tx};
}
inline Q4 axisAngle(const V3& ax, double angle) { const double h = angle / 2, s = std::sin(h); Q4 q; q.x = ax.x * s; q.y = ax.y * s; q.z = ax.z * s; q.w = std::cos(h); return q; }
inline V3 applyAxisAngle(const V3& v, const V3& ax, double angle) { return applyQuat(v, axisAngle(ax, angle)); }
inline Q4 mul(const Q4& a, const Q4& b) {
  Q4 r;
  r.x = a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y;
  r.y = a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z;
  r.z = a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x;
  r.w = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z;
  return r;
}
inline Q4 qnormalize(const Q4& q) {
  double l = std::sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
  if (l == 0) return Q4{};
  l = 1 / l;
  Q4 r; r.x = q.x * l; r.y = q.y * l; r.z = q.z * l; r.w = q.w * l; return r;
}
inline Q4 conj(const Q4& q) { Q4 r; r.x = -q.x; r.y = -q.y; r.z = -q.z; r.w = q.w; return r; }

inline V3 add(const V3& a, const V3& b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline V3 sub(const V3& a, const V3& b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline V3 addScaled(const V3& a, const V3& b, double s) { return {a.x + b.x * s, a.y + b.y * s, a.z + b.z * s}; }
inline V3 lerpV(const V3& a, const V3& b, double t) { return {a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t}; }
/** THREE.Quaternion.setFromEuler（order 'YXZ' 或 'XYZ'） */
inline Q4 eulerQ(double x, double y, double z, bool yxz) {
  const double c1 = std::cos(x / 2), c2 = std::cos(y / 2), c3 = std::cos(z / 2), s1 = std::sin(x / 2), s2 = std::sin(y / 2), s3 = std::sin(z / 2);
  Q4 q;
  if (yxz) { q.x = s1 * c2 * c3 + c1 * s2 * s3; q.y = c1 * s2 * c3 - s1 * c2 * s3; q.z = c1 * c2 * s3 - s1 * s2 * c3; q.w = c1 * c2 * c3 + s1 * s2 * s3; }
  else { q.x = s1 * c2 * c3 + c1 * s2 * s3; q.y = c1 * s2 * c3 - s1 * c2 * s3; q.z = c1 * c2 * s3 + s1 * s2 * c3; q.w = c1 * c2 * c3 - s1 * s2 * s3; }
  return q;
}
/** THREE.Quaternion.setFromRotationMatrix（欄向量 xAxis、yAxis、zAxis） */
inline Q4 quatFromBasis(const V3& xa, const V3& ya, const V3& za) {
  const double m11 = xa.x, m12 = ya.x, m13 = za.x, m21 = xa.y, m22 = ya.y, m23 = za.y, m31 = xa.z, m32 = ya.z, m33 = za.z;
  const double trace = m11 + m22 + m33;
  Q4 q;
  if (trace > 0) { const double s = 0.5 / std::sqrt(trace + 1.0); q.w = 0.25 / s; q.x = (m32 - m23) * s; q.y = (m13 - m31) * s; q.z = (m21 - m12) * s; }
  else if (m11 > m22 && m11 > m33) { const double s = 2.0 * std::sqrt(1.0 + m11 - m22 - m33); q.w = (m32 - m23) / s; q.x = 0.25 * s; q.y = (m12 + m21) / s; q.z = (m13 + m31) / s; }
  else if (m22 > m33) { const double s = 2.0 * std::sqrt(1.0 + m22 - m11 - m33); q.w = (m13 - m31) / s; q.x = (m12 + m21) / s; q.y = 0.25 * s; q.z = (m23 + m32) / s; }
  else { const double s = 2.0 * std::sqrt(1.0 + m33 - m11 - m22); q.w = (m21 - m12) / s; q.x = (m13 + m31) / s; q.y = (m23 + m32) / s; q.z = 0.25 * s; }
  return q;
}
/** THREE.Matrix4.lookAt(eye, target, up) 給物件（鏡頭看 -Z）用的姿態：dir = target - eye */
inline Q4 lookQ(const V3& dir, const V3& upIn) {
  V3 z = scale(dir, -1);
  if (lenSq(z) == 0) z.z = 1;
  z = normalize(z);
  V3 x = cross(upIn, z);
  if (lenSq(x) == 0) { if (std::fabs(upIn.z) == 1) z.x += 0.0001; else z.z += 0.0001; z = normalize(z); x = cross(upIn, z); }
  x = normalize(x);
  const V3 y = cross(z, x);
  return quatFromBasis(x, y, z);
}
/** THREE.Quaternion.slerp */
inline Q4 slerp(const Q4& a, const Q4& b, double t) {
  if (t == 0) return a;
  if (t == 1) return b;
  double cosH = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z;
  Q4 c = b;
  if (cosH < 0) { c.x = -b.x; c.y = -b.y; c.z = -b.z; c.w = -b.w; cosH = -cosH; }
  if (cosH >= 1.0) return a;
  const double sqrSin = 1.0 - cosH * cosH;
  if (sqrSin <= 2.220446049250313e-16) {
    const double s = 1 - t; Q4 r; r.w = s * a.w + t * c.w; r.x = s * a.x + t * c.x; r.y = s * a.y + t * c.y; r.z = s * a.z + t * c.z; return qnormalize(r);
  }
  const double sinH = std::sqrt(sqrSin), hT = std::atan2(sinH, cosH);
  const double rA = std::sin((1 - t) * hT) / sinH, rB = std::sin(t * hT) / sinH;
  Q4 r; r.w = a.w * rA + c.w * rB; r.x = a.x * rA + c.x * rB; r.y = a.y * rA + c.y * rB; r.z = a.z * rA + c.z * rB; return r;
}

} // namespace m
} // namespace azr
