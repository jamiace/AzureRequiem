// 逐行移植自 src/input/Input.ts（47.20）InputManager.poll 的飛行輸入部分；觸控、鏡頭、武器按鍵不在這裡
#include "AzrInputCore.h"
#include <algorithm>
#include <cmath>

namespace azr {
namespace {
constexpr double COMBO_WINDOW = 0.16;
inline double clamp(double v, double a, double b) { return v < a ? a : v > b ? b : v; }
inline double sgn(double v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }
inline double approach(double cur, double target, double maxDelta) { return cur < target ? std::min(target, cur + maxDelta) : std::max(target, cur - maxDelta); }
}

double FlightInputProcessor::Stick(double v) const {
  const double dz = settings.deadzone, a = std::fabs(v);
  if (a <= dz) return 0;
  const double n = (a - dz) / (1 - dz);
  return sgn(v) * clamp(std::pow(n, 1.35) * settings.sensitivity, 0, 1);
}

// 43.71：搖桿放開回彈時衝過中心的反方向輸入，0.15 秒內先擋住；反方向持續超過 0.07 秒才算真的反打
double FlightInputProcessor::Snap(SnapState& st, double v, double dt) {
  const double pa = std::fabs(st.prev), ps = sgn(st.prev);
  const bool wasOvershoot = st.sign != 0 && ps == -st.sign;
  if (!wasOvershoot && pa > 0.4 && (std::fabs(v) < 0.15 || sgn(v) == -ps)) { st.sign = ps; st.t = 0; st.rev = 0; }
  st.prev = v;
  if (st.sign == 0) return v;
  st.t += dt;
  if (st.t > 0.15) { st.sign = 0; return v; }
  if (v != 0 && sgn(v) == -st.sign) {
    st.rev += dt;
    if (st.rev < 0.07) return 0;
    st.sign = 0; return v;
  }
  st.rev = 0;
  return v;
}

ControlInput FlightInputProcessor::Poll(const RawFlightInput& raw, double dt) {
  ControlInput f;
  const InputSettings& s = settings;
  double throttle = 0, brake = 0, rawThr = 0, rawBrk = 0;
  bool downYawL = false, downYawR = false;
  const double inv = s.invertPitch ? -1 : 1;
  if (raw.hasPad) {
    f.pitch = Snap(snapPitch, Stick(raw.padPitch), dt) * inv;
    f.roll = Snap(snapRoll, Stick(raw.padRoll), dt);
    auto tr = [&](double v) { v = clamp(v, 0, 1); return v <= s.triggerThreshold ? 0.0 : (v - s.triggerThreshold) / (1 - s.triggerThreshold); };
    throttle = tr(raw.padThrottle); brake = tr(raw.padBrake);
    rawThr = clamp(raw.padThrottle, 0, 1); rawBrk = clamp(raw.padBrake, 0, 1);
    downYawL = raw.padL1; downYawR = raw.padR1;
  }
  // 鍵盤：數位輸入做平滑，才不會一按就滿舵
  kPitch = approach(kPitch, ((raw.kPitchUp ? 1 : 0) - (raw.kPitchDown ? 1 : 0)) * inv, dt * 4.5);
  kRoll = approach(kRoll, (raw.kRollR ? 1 : 0) - (raw.kRollL ? 1 : 0), dt * 5.5);
  kThr = approach(kThr, raw.kThrottle ? 1 : 0, dt * 3.5);
  kBrk = approach(kBrk, raw.kBrake ? 1 : 0, dt * 3.5);
  if (std::fabs(kPitch) > std::fabs(f.pitch)) f.pitch = kPitch;
  if (std::fabs(kRoll) > std::fabs(f.roll)) f.roll = kRoll;
  throttle = std::max(throttle, kThr); brake = std::max(brake, kBrk);
  downYawL = downYawL || raw.kYawL; downYawR = downYawR || raw.kYawR;
  heldYawL = downYawL ? heldYawL + dt : 0;
  heldYawR = downYawR ? heldYawR + dt : 0;

  // L2 + R2 = High-G（用扳機的實際行程比較）
  const double hgT = clamp(s.hgTrigger, 0.3, 0.98);
  f.highG = (rawThr > hgT && rawBrk > hgT) || raw.kHighG;
  f.throttle = throttle >= s.abThreshold ? 1 : throttle * 0.89 / s.abThreshold;
  f.brake = brake;
  if (f.highG && raw.kHighG) { f.throttle = 1; f.brake = 1; }
  // PSM：High-G 剛啟動的 0.35 秒內同時滿拉桿才觸發
  highGTime = f.highG ? (highGPrev ? highGTime + dt : 0) : 9;
  highGPrev = f.highG;
  f.psm = f.highG && highGTime < 0.35 && f.pitch > 0.85;

  // L1 + R1 = 自動回正；只按一顆 = 偏航（剛按下的極短時間先不偏航，留給組合鍵）
  f.autoLevel = (downYawL && downYawR) || raw.kAutoLevel;
  if (!f.autoLevel) {
    if (downYawR && !downYawL && heldYawR > COMBO_WINDOW * 0.5) f.yaw += 1;
    if (downYawL && !downYawR && heldYawL > COMBO_WINDOW * 0.5) f.yaw -= 1;
    f.yaw = clamp(f.yaw + (raw.hasPad ? Stick(raw.padYaw) : 0), -1, 1);
  }
  return f;
}

} // namespace azr
