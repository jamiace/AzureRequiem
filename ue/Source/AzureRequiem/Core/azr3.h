// azr3：three.js r170 的 Vector3／Quaternion／Euler／Matrix4（只有遊戲邏輯用到的部分）的 C++ 版
//   目的：把 src/game、src/ai、src/combat 的 TypeScript 逐行移植成 C++，並和網頁版逐格比對結果一致。
//   規則：每個方法都照 node_modules/three/src/math/*.js 的公式與運算順序寫（double），回傳 *this 讓鏈式呼叫照抄；
//         要加新方法時先打開 three 的原始碼照抄，不要自己換成「數學上等價」的寫法（最後一位會不同，逐格比對就對不上）。
#pragma once
#include <cmath>
#include <algorithm>
#include <array>

namespace azr3 {

constexpr double kPi = 3.141592653589793;
constexpr double EPSILON = 2.220446049250313e-16;   // Number.EPSILON
inline double clampd(double v, double a, double b) { return std::max(a, std::min(b, v)); }   // MathUtils.clamp

class Quaternion;
class Matrix4;

class Vector3 {
public:
  double x = 0, y = 0, z = 0;
  Vector3() = default;
  Vector3(double X, double Y, double Z) : x(X), y(Y), z(Z) {}
  Vector3& set(double X, double Y, double Z) { x = X; y = Y; z = Z; return *this; }
  Vector3& setScalar(double s) { x = y = z = s; return *this; }
  Vector3& setX(double v) { x = v; return *this; }
  Vector3& setY(double v) { y = v; return *this; }
  Vector3& setZ(double v) { z = v; return *this; }
  Vector3 clone() const { return *this; }
  Vector3& copy(const Vector3& v) { x = v.x; y = v.y; z = v.z; return *this; }
  Vector3& add(const Vector3& v) { x += v.x; y += v.y; z += v.z; return *this; }
  Vector3& addScalar(double s) { x += s; y += s; z += s; return *this; }
  Vector3& addVectors(const Vector3& a, const Vector3& b) { x = a.x + b.x; y = a.y + b.y; z = a.z + b.z; return *this; }
  Vector3& addScaledVector(const Vector3& v, double s) { x += v.x * s; y += v.y * s; z += v.z * s; return *this; }
  Vector3& sub(const Vector3& v) { x -= v.x; y -= v.y; z -= v.z; return *this; }
  Vector3& subScalar(double s) { x -= s; y -= s; z -= s; return *this; }
  Vector3& subVectors(const Vector3& a, const Vector3& b) { x = a.x - b.x; y = a.y - b.y; z = a.z - b.z; return *this; }
  Vector3& multiply(const Vector3& v) { x *= v.x; y *= v.y; z *= v.z; return *this; }
  Vector3& multiplyScalar(double s) { x *= s; y *= s; z *= s; return *this; }
  Vector3& multiplyVectors(const Vector3& a, const Vector3& b) { x = a.x * b.x; y = a.y * b.y; z = a.z * b.z; return *this; }
  Vector3& divideScalar(double s) { return multiplyScalar(1 / s); }
  Vector3& min(const Vector3& v) { x = std::min(x, v.x); y = std::min(y, v.y); z = std::min(z, v.z); return *this; }
  Vector3& max(const Vector3& v) { x = std::max(x, v.x); y = std::max(y, v.y); z = std::max(z, v.z); return *this; }
  Vector3& negate() { x = -x; y = -y; z = -z; return *this; }
  double dot(const Vector3& v) const { return x * v.x + y * v.y + z * v.z; }
  double lengthSq() const { return x * x + y * y + z * z; }
  double length() const { return std::sqrt(x * x + y * y + z * z); }
  double manhattanLength() const { return std::fabs(x) + std::fabs(y) + std::fabs(z); }
  Vector3& normalize() { const double l = length(); return divideScalar(l != 0 ? l : 1); }
  Vector3& setLength(double l) { return normalize().multiplyScalar(l); }
  Vector3& clampLength(double mn, double mx) { const double l = length(); return divideScalar(l != 0 ? l : 1).multiplyScalar(std::max(mn, std::min(mx, l))); }
  Vector3& lerp(const Vector3& v, double a) { x += (v.x - x) * a; y += (v.y - y) * a; z += (v.z - z) * a; return *this; }
  Vector3& lerpVectors(const Vector3& a, const Vector3& b, double t) { x = a.x + (b.x - a.x) * t; y = a.y + (b.y - a.y) * t; z = a.z + (b.z - a.z) * t; return *this; }
  Vector3& cross(const Vector3& v) { return crossVectors(Vector3(*this), v); }
  Vector3& crossVectors(const Vector3& a, const Vector3& b) {
    const double ax = a.x, ay = a.y, az = a.z, bx = b.x, by = b.y, bz = b.z;
    x = ay * bz - az * by; y = az * bx - ax * bz; z = ax * by - ay * bx; return *this;
  }
  Vector3& projectOnVector(const Vector3& v) {
    const double d = v.lengthSq();
    if (d == 0) return set(0, 0, 0);
    const double s = v.dot(*this) / d;
    return copy(v).multiplyScalar(s);
  }
  Vector3& projectOnPlane(const Vector3& n) { Vector3 t(*this); t.projectOnVector(n); return sub(t); }
  Vector3& reflect(const Vector3& n) { Vector3 t(n); return sub(t.multiplyScalar(2 * dot(n))); }
  double angleTo(const Vector3& v) const {
    const double den = std::sqrt(lengthSq() * v.lengthSq());
    if (den == 0) return kPi / 2;
    return std::acos(clampd(dot(v) / den, -1, 1));
  }
  double distanceToSquared(const Vector3& v) const { const double dx = x - v.x, dy = y - v.y, dz = z - v.z; return dx * dx + dy * dy + dz * dz; }
  double distanceTo(const Vector3& v) const { return std::sqrt(distanceToSquared(v)); }
  bool equals(const Vector3& v) const { return v.x == x && v.y == y && v.z == z; }
  inline Vector3& applyQuaternion(const Quaternion& q);
  inline Vector3& applyAxisAngle(const Vector3& axis, double angle);
  inline Vector3& applyMatrix4(const Matrix4& m);
  inline Vector3& transformDirection(const Matrix4& m);
};

class Euler {
public:
  enum Order { XYZ, YXZ, ZXY, ZYX, YZX, XZY };
  double x = 0, y = 0, z = 0; Order order = XYZ;
  Euler() = default;
  Euler(double X, double Y, double Z, Order o = XYZ) : x(X), y(Y), z(Z), order(o) {}
  Euler& set(double X, double Y, double Z, Order o = XYZ) { x = X; y = Y; z = Z; order = o; return *this; }
};

class Quaternion {
public:
  double x = 0, y = 0, z = 0, w = 1;
  Quaternion() = default;
  Quaternion(double X, double Y, double Z, double W) : x(X), y(Y), z(Z), w(W) {}
  Quaternion& set(double X, double Y, double Z, double W) { x = X; y = Y; z = Z; w = W; return *this; }
  Quaternion clone() const { return *this; }
  Quaternion& copy(const Quaternion& q) { x = q.x; y = q.y; z = q.z; w = q.w; return *this; }
  Quaternion& identity() { return set(0, 0, 0, 1); }
  Quaternion& setFromEuler(const Euler& e) {
    const double c1 = std::cos(e.x / 2), c2 = std::cos(e.y / 2), c3 = std::cos(e.z / 2);
    const double s1 = std::sin(e.x / 2), s2 = std::sin(e.y / 2), s3 = std::sin(e.z / 2);
    switch (e.order) {
      case Euler::XYZ: x = s1 * c2 * c3 + c1 * s2 * s3; y = c1 * s2 * c3 - s1 * c2 * s3; z = c1 * c2 * s3 + s1 * s2 * c3; w = c1 * c2 * c3 - s1 * s2 * s3; break;
      case Euler::YXZ: x = s1 * c2 * c3 + c1 * s2 * s3; y = c1 * s2 * c3 - s1 * c2 * s3; z = c1 * c2 * s3 - s1 * s2 * c3; w = c1 * c2 * c3 + s1 * s2 * s3; break;
      case Euler::ZXY: x = s1 * c2 * c3 - c1 * s2 * s3; y = c1 * s2 * c3 + s1 * c2 * s3; z = c1 * c2 * s3 + s1 * s2 * c3; w = c1 * c2 * c3 - s1 * s2 * s3; break;
      case Euler::ZYX: x = s1 * c2 * c3 - c1 * s2 * s3; y = c1 * s2 * c3 + s1 * c2 * s3; z = c1 * c2 * s3 - s1 * s2 * c3; w = c1 * c2 * c3 + s1 * s2 * s3; break;
      case Euler::YZX: x = s1 * c2 * c3 + c1 * s2 * s3; y = c1 * s2 * c3 + s1 * c2 * s3; z = c1 * c2 * s3 - s1 * s2 * c3; w = c1 * c2 * c3 - s1 * s2 * s3; break;
      case Euler::XZY: x = s1 * c2 * c3 - c1 * s2 * s3; y = c1 * s2 * c3 - s1 * c2 * s3; z = c1 * c2 * s3 + s1 * s2 * c3; w = c1 * c2 * c3 + s1 * s2 * s3; break;
    }
    return *this;
  }
  Quaternion& setFromAxisAngle(const Vector3& a, double angle) { const double h = angle / 2, s = std::sin(h); x = a.x * s; y = a.y * s; z = a.z * s; w = std::cos(h); return *this; }
  inline Quaternion& setFromRotationMatrix(const Matrix4& m);
  Quaternion& setFromUnitVectors(const Vector3& f, const Vector3& t) {
    double r = f.dot(t) + 1;
    if (r < EPSILON) { r = 0; if (std::fabs(f.x) > std::fabs(f.z)) { x = -f.y; y = f.x; z = 0; w = r; } else { x = 0; y = -f.z; z = f.y; w = r; } }
    else { x = f.y * t.z - f.z * t.y; y = f.z * t.x - f.x * t.z; z = f.x * t.y - f.y * t.x; w = r; }
    return normalize();
  }
  double angleTo(const Quaternion& q) const { return 2 * std::acos(std::fabs(clampd(dot(q), -1, 1))); }
  Quaternion& rotateTowards(const Quaternion& q, double step) { const double a = angleTo(q); if (a == 0) return *this; return slerp(q, std::min(1.0, step / a)); }
  Quaternion& invert() { return conjugate(); }
  Quaternion& conjugate() { x *= -1; y *= -1; z *= -1; return *this; }
  double dot(const Quaternion& v) const { return x * v.x + y * v.y + z * v.z + w * v.w; }
  double lengthSq() const { return x * x + y * y + z * z + w * w; }
  double length() const { return std::sqrt(x * x + y * y + z * z + w * w); }
  Quaternion& normalize() {
    double l = length();
    if (l == 0) { x = 0; y = 0; z = 0; w = 1; }
    else { l = 1 / l; x = x * l; y = y * l; z = z * l; w = w * l; }
    return *this;
  }
  Quaternion& multiply(const Quaternion& q) { return multiplyQuaternions(Quaternion(*this), q); }
  Quaternion& premultiply(const Quaternion& p) { return multiplyQuaternions(p, Quaternion(*this)); }
  Quaternion& multiplyQuaternions(const Quaternion& a, const Quaternion& b) {
    const double qax = a.x, qay = a.y, qaz = a.z, qaw = a.w, qbx = b.x, qby = b.y, qbz = b.z, qbw = b.w;
    x = qax * qbw + qaw * qbx + qay * qbz - qaz * qby;
    y = qay * qbw + qaw * qby + qaz * qbx - qax * qbz;
    z = qaz * qbw + qaw * qbz + qax * qby - qay * qbx;
    w = qaw * qbw - qax * qbx - qay * qby - qaz * qbz;
    return *this;
  }
  Quaternion& slerp(const Quaternion& qb, double t) {
    if (t == 0) return *this;
    if (t == 1) return copy(qb);
    const double X = x, Y = y, Z = z, W = w;
    double cosH = W * qb.w + X * qb.x + Y * qb.y + Z * qb.z;
    if (cosH < 0) { w = -qb.w; x = -qb.x; y = -qb.y; z = -qb.z; cosH = -cosH; }
    else copy(qb);
    if (cosH >= 1.0) { w = W; x = X; y = Y; z = Z; return *this; }
    const double sqrSin = 1.0 - cosH * cosH;
    if (sqrSin <= EPSILON) {
      const double s = 1 - t;
      w = s * W + t * w; x = s * X + t * x; y = s * Y + t * y; z = s * Z + t * z;
      normalize(); return *this;
    }
    const double sinH = std::sqrt(sqrSin), hT = std::atan2(sinH, cosH);
    const double rA = std::sin((1 - t) * hT) / sinH, rB = std::sin(t * hT) / sinH;
    w = (W * rA + w * rB); x = (X * rA + x * rB); y = (Y * rA + y * rB); z = (Z * rA + z * rB);
    return *this;
  }
  Quaternion& slerpQuaternions(const Quaternion& a, const Quaternion& b, double t) { return copy(a).slerp(b, t); }
  bool equals(const Quaternion& q) const { return q.x == x && q.y == y && q.z == z && q.w == w; }
};

/** 只放旋轉／基底相關的部分；elements 是 column-major（同 three） */
class Matrix4 {
public:
  std::array<double, 16> e{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
  Matrix4& identity() { e = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1}; return *this; }
  Matrix4& set(double n11, double n12, double n13, double n14, double n21, double n22, double n23, double n24,
               double n31, double n32, double n33, double n34, double n41, double n42, double n43, double n44) {
    e[0] = n11; e[4] = n12; e[8] = n13; e[12] = n14; e[1] = n21; e[5] = n22; e[9] = n23; e[13] = n24;
    e[2] = n31; e[6] = n32; e[10] = n33; e[14] = n34; e[3] = n41; e[7] = n42; e[11] = n43; e[15] = n44; return *this;
  }
  Matrix4& makeBasis(const Vector3& xa, const Vector3& ya, const Vector3& za) {
    return set(xa.x, ya.x, za.x, 0, xa.y, ya.y, za.y, 0, xa.z, ya.z, za.z, 0, 0, 0, 0, 1);
  }
  Matrix4& extractBasis(Vector3& xa, Vector3& ya, Vector3& za) const {
    xa.set(e[0], e[1], e[2]); ya.set(e[4], e[5], e[6]); za.set(e[8], e[9], e[10]); return const_cast<Matrix4&>(*this);
  }
  Matrix4& lookAt(const Vector3& eye, const Vector3& target, const Vector3& up) {
    Vector3 zv, xv, yv;
    zv.subVectors(eye, target);
    if (zv.lengthSq() == 0) zv.z = 1;
    zv.normalize();
    xv.crossVectors(up, zv);
    if (xv.lengthSq() == 0) { if (std::fabs(up.z) == 1) zv.x += 0.0001; else zv.z += 0.0001; zv.normalize(); xv.crossVectors(up, zv); }
    xv.normalize();
    yv.crossVectors(zv, xv);
    e[0] = xv.x; e[4] = yv.x; e[8] = zv.x; e[1] = xv.y; e[5] = yv.y; e[9] = zv.y; e[2] = xv.z; e[6] = yv.z; e[10] = zv.z;
    return *this;
  }
  Matrix4& makeRotationFromQuaternion(const Quaternion& q) {
    // compose(zero, q, one)
    const double x = q.x, y = q.y, z = q.z, w = q.w, x2 = x + x, y2 = y + y, z2 = z + z;
    const double xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    e[0] = (1 - (yy + zz)); e[1] = (xy + wz); e[2] = (xz - wy); e[3] = 0;
    e[4] = (xy - wz); e[5] = (1 - (xx + zz)); e[6] = (yz + wx); e[7] = 0;
    e[8] = (xz + wy); e[9] = (yz - wx); e[10] = (1 - (xx + yy)); e[11] = 0;
    e[12] = 0; e[13] = 0; e[14] = 0; e[15] = 1;
    return *this;
  }
};

inline Vector3& Vector3::applyQuaternion(const Quaternion& q) {
  const double vx = x, vy = y, vz = z, qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const double tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  x = vx + qw * tx + qy * tz - qz * ty; y = vy + qw * ty + qz * tx - qx * tz; z = vz + qw * tz + qx * ty - qy * tx;
  return *this;
}
inline Vector3& Vector3::applyAxisAngle(const Vector3& axis, double angle) { Quaternion q; q.setFromAxisAngle(axis, angle); return applyQuaternion(q); }
inline Vector3& Vector3::applyMatrix4(const Matrix4& m) {
  const double X = x, Y = y, Z = z; const auto& e = m.e;
  const double w = 1 / (e[3] * X + e[7] * Y + e[11] * Z + e[15]);
  x = (e[0] * X + e[4] * Y + e[8] * Z + e[12]) * w; y = (e[1] * X + e[5] * Y + e[9] * Z + e[13]) * w; z = (e[2] * X + e[6] * Y + e[10] * Z + e[14]) * w;
  return *this;
}
inline Vector3& Vector3::transformDirection(const Matrix4& m) {
  const double X = x, Y = y, Z = z; const auto& e = m.e;
  x = e[0] * X + e[4] * Y + e[8] * Z; y = e[1] * X + e[5] * Y + e[9] * Z; z = e[2] * X + e[6] * Y + e[10] * Z;
  return normalize();
}
inline Quaternion& Quaternion::setFromRotationMatrix(const Matrix4& m) {
  const auto& te = m.e;
  const double m11 = te[0], m12 = te[4], m13 = te[8], m21 = te[1], m22 = te[5], m23 = te[9], m31 = te[2], m32 = te[6], m33 = te[10];
  const double trace = m11 + m22 + m33;
  if (trace > 0) { const double s = 0.5 / std::sqrt(trace + 1.0); w = 0.25 / s; x = (m32 - m23) * s; y = (m13 - m31) * s; z = (m21 - m12) * s; }
  else if (m11 > m22 && m11 > m33) { const double s = 2.0 * std::sqrt(1.0 + m11 - m22 - m33); w = (m32 - m23) / s; x = 0.25 * s; y = (m12 + m21) / s; z = (m13 + m31) / s; }
  else if (m22 > m33) { const double s = 2.0 * std::sqrt(1.0 + m22 - m11 - m33); w = (m13 - m31) / s; x = (m12 + m21) / s; y = 0.25 * s; z = (m23 + m32) / s; }
  else { const double s = 2.0 * std::sqrt(1.0 + m33 - m11 - m22); w = (m21 - m12) / s; x = (m13 + m31) / s; y = (m23 + m32) / s; z = 0.25 * s; }
  return *this;
}

/**
 * 亂數：網頁版遊戲邏輯用 Math.random（core/math.ts 的 rand／randSign）。
 * 逐格比對時兩邊都換成同一個 mulberry32（網頁版測試把 Math.random 換掉），呼叫順序一致結果就一致。
 * 正式遊戲用時間當種子。
 */
/** 與 JS 版 core/math.ts 的 mulberry32 逐位元相同（uint32 運算） */
class Mulberry32 {
public:
  explicit Mulberry32(unsigned int seed = 1) : a(seed) {}
  double operator()() {
    a += 0x6D2B79F5u;
    unsigned int t = (a ^ (a >> 15)) * (a | 1u);
    t = (t + (t ^ (t >> 7)) * (t | 61u)) ^ t;
    return double(t ^ (t >> 14)) / 4294967296.0;
  }
private:
  unsigned int a;
};
struct Random {
  static Mulberry32& gen() { static Mulberry32 g(1); return g; }
  static void seed(unsigned int s) { gen() = Mulberry32(s); }
  static double next() { return gen()(); }
};
inline double rand(double a = 0, double b = 1) { return a + Random::next() * (b - a); }
inline double randSign() { return Random::next() < 0.5 ? -1 : 1; }

} // namespace azr3
