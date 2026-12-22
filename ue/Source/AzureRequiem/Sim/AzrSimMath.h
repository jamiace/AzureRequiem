// src/core/math.ts 的 C++ 版（遊戲邏輯共用的小工具），向量運算用 azr3（three.js r170 的逐行對照版）
//   亂數一律走 azr3::Random（全域一個 mulberry32；網頁版測試把 Math.random 換成同一個 mulberry32 → 呼叫順序一致就逐位元一致）
//   注意：C++ 函式引數的求值順序沒有規定，同一個運算式裡呼叫兩次以上 rand()／Random::next() 時一定要先存到區域變數（見 RANDOM_SITES.md）
#pragma once
#include "../Core/azr3.h"
#include <cmath>
#include <cstdint>
#include <functional>
#include <initializer_list>
#include <memory>
#include <limits>

namespace azr {
namespace sim {

using azr3::Vector3;
using azr3::Quaternion;
using azr3::Euler;
using azr3::Matrix4;

/**
 * jsm：網頁版 Math.* 的超越函式一律走這裡（移植時不要直接寫 std::sin 等）。
 *   V8 的 Math.sin／cos／exp／pow／acos／atan2… 是自己的實作（fdlibm／glibc 移植），和 C++ 標準程式庫（glibc、MSVC CRT）
 *   最後一位常常不同（2026-12-20 量：node 22 vs glibc，隨機 2 萬筆 sin 3.5%、exp 9.6%、atan2 17.7% 不是逐位元相同；sqrt 全部相同）。
 *   目前先接標準程式庫；要做整場逐格一致時，把這裡換成和網頁版測試共用的決定性實作（見 PORTING.md「超越函式」），其他檔案不用改。
 */
namespace jsm {
inline double sin(double x) { return std::sin(x); }
inline double cos(double x) { return std::cos(x); }
inline double tan(double x) { return std::tan(x); }
inline double asin(double x) { return std::asin(x); }
inline double acos(double x) { return std::acos(x); }
inline double atan(double x) { return std::atan(x); }
inline double atan2(double y, double x) { return std::atan2(y, x); }
inline double exp(double x) { return std::exp(x); }
inline double log(double x) { return std::log(x); }
inline double pow(double a, double b) { return std::pow(a, b); }
inline double sqrt(double x) { return std::sqrt(x); }      // IEEE 正確捨入，兩邊一定相同
} // namespace jsm

constexpr double kPi = 3.141592653589793;
constexpr double DEG = kPi / 180;
constexpr double G = 9.81;
constexpr double INF = std::numeric_limits<double>::infinity();
inline double kmh(double v) { return v / 3.6; }
inline double toKmh(double v) { return v * 3.6; }

inline double clamp(double v, double a, double b) { return v < a ? a : v > b ? b : v; }
inline double clamp01(double v) { return clamp(v, 0, 1); }
inline double lerp(double a, double b, double t) { return a + (b - a) * t; }
inline double invLerp(double a, double b, double v) { return clamp01((v - a) / (b - a)); }
inline double smooth(double t) { return t * t * (3 - 2 * t); }
/** 與幀率無關的指數逼近 */
inline double damp(double cur, double target, double rate, double dt) { return cur + (target - cur) * (1 - jsm::exp(-rate * dt)); }
inline double approach(double cur, double target, double maxDelta) { return cur < target ? std::min(target, cur + maxDelta) : std::max(target, cur - maxDelta); }
inline double wrapAngle(double a) {
  while (a > kPi) a -= kPi * 2;
  while (a < -kPi) a += kPi * 2;
  return a;
}
/** Math.random()：全域 azr3::Random */
inline double mathRandom() { return azr3::Random::next(); }
inline double rand(double a = 0, double b = 1) { return azr3::rand(a, b); }
inline double randSign() { return azr3::randSign(); }

// ---- JS 的數值語意
/** Math.round（.5 往 +∞；x - floor(x) 是精確的，所以 0.49999999999999994 也對） */
inline double jsRound(double x) { if (!std::isfinite(x)) return x; const double f = std::floor(x); return x - f >= 0.5 ? f + 1 : f; }
/** Math.sign（±0 → 0、NaN → NaN 這裡當 0） */
inline double jsSign(double v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }
/** x | 0（ToInt32） */
inline int32_t toInt32(double x) {
  if (!std::isfinite(x)) return 0;
  const double t = std::trunc(x), m = std::fmod(t, 4294967296.0);
  const double u = m < 0 ? m + 4294967296.0 : m;
  return int32_t(uint32_t(u));
}
/** Math.hypot：照 V8 的實作（src/builtins/math.tq：先除以最大值、Kahan 加總、sqrt × 最大值），和單純的 sqrt(平方和) 最後一位會不同 */
inline double jsHypot(std::initializer_list<double> args) {
  double absv[8]; size_t n = 0; bool nan = false; double mx = 0;
  for (double v : args) { if (v != v) { nan = true; absv[n++] = 0; } else { const double a = std::fabs(v); absv[n++] = a; if (a > mx) mx = a; } }
  if (n == 0) return 0;
  if (mx == INF) return INF;
  if (nan) return std::numeric_limits<double>::quiet_NaN();
  if (mx == 0) return 0;
  double sum = 0, comp = 0;
  for (size_t i = 0; i < n; i++) { const double q = absv[i] / mx, summand = q * q - comp, pre = sum + summand; comp = (pre - sum) - summand; sum = pre; }
  return std::sqrt(sum) * mx;
}
inline double hypot2(double a, double b) { return jsHypot({a, b}); }
inline double hypot3(double a, double b, double c) { return jsHypot({a, b, c}); }
/** a ** b、Math.pow */
inline double jsPow(double a, double b) { return jsm::pow(a, b); }
/** JS 的 % （同 fmod） */
inline double jsMod(double a, double b) { return std::fmod(a, b); }

/** 可重現的亂數（地形、雲層、特殊兵裝用）：mulberry32(seed) 回傳一個產生器 */
inline std::function<double()> mulberry32(uint32_t seed) {
  auto g = std::make_shared<azr3::Mulberry32>(seed);
  return [g]() { return (*g)(); };
}

inline const Vector3& FORWARD() { static const Vector3 v(0, 0, -1); return v; }
inline const Vector3& UP() { static const Vector3 v(0, 1, 0); return v; }
inline const Vector3& RIGHT() { static const Vector3 v(1, 0, 0); return v; }

/** 把 dir 朝 target 旋轉，最多 maxAngle（弧度）。兩者皆需為單位向量。回傳實際轉角。 */
inline double rotateToward(Vector3& dir, const Vector3& target, double maxAngle) {
  const double d = clamp(dir.dot(target), -1, 1);
  const double ang = jsm::acos(d);
  if (ang < 1e-5) { dir.copy(target); return 0; }
  const double step = std::min(ang, maxAngle);
  Vector3 axis; axis.crossVectors(dir, target);
  if (axis.lengthSq() < 1e-10) {
    axis.set(1, 0, 0).cross(dir);
    if (axis.lengthSq() < 1e-6) axis.set(0, 1, 0).cross(dir);
  }
  axis.normalize();
  Quaternion q; q.setFromAxisAngle(axis, step);
  dir.applyQuaternion(q).normalize();
  return step;
}

/** 線段 p0→p1 與球 (c, r) 是否相交 */
inline bool segmentSphere(const Vector3& p0, const Vector3& p1, const Vector3& c, double r) {
  Vector3 d, m;
  d.subVectors(p1, p0);
  m.subVectors(c, p0);
  const double len2 = d.lengthSq();
  const double t = len2 > 0 ? clamp(m.dot(d) / len2, 0, 1) : 0;
  d.multiplyScalar(t).add(p0);
  return d.distanceToSquared(c) <= r * r;
}

/** 航向：0° = 北 (-Z)，90° = 東 (+X) */
inline double headingOf(const Vector3& fwd) {
  double h = jsm::atan2(fwd.x, -fwd.z) / DEG;
  if (h < 0) h += 360;
  return h;
}

} // namespace sim
} // namespace azr
