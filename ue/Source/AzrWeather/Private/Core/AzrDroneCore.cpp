// 空拍機飛行邏輯實作（純 C++，對照 src/render/FreeCamera.ts update()）
#include "Core/AzrDroneCore.h"

#include <cmath>

namespace azrw {
namespace {
constexpr double kDegR = 3.14159265358979323846 / 180.0;
inline double Clamp(double v, double lo, double hi) { return v < lo ? lo : v > hi ? hi : v; }
}  // namespace

const double kSpeedSteps[kSpeedStepCount] = {1, 4, 20, 100, 300, 1500};

const Bookmark kBookmarks[kBookmarkCount] = {
  {"low_down", "低空 1,000 ft 近景（往下 35°）", 1000, -35},
  {"low_horizon", "低空 1,000 ft 遠景（地平線）", 1000, 0},
  {"mid_down", "中空 10,000 ft 近景（往下 35°）", 10000, -35},
  {"mid_horizon", "中空 10,000 ft 遠景（地平線）", 10000, 0},
  {"high_down", "高空 30,000 ft 近景（往下 35°）", 30000, -35},
  {"high_horizon", "高空 30,000 ft 遠景（地平線）", 30000, 0},
};

double PadDeadzone(double v) { return std::fabs(v) < 0.15 ? 0.0 : (v - (v > 0 ? 0.15 : -0.15)) / 0.85; }

double DroneStepSpeed(int step) {
  if (step < 0) step = 0;
  if (step >= kSpeedStepCount) step = kSpeedStepCount - 1;
  return kDroneBaseSpeed * kSpeedSteps[step];
}

double HorizontalFovDeg(double verticalFovDeg, double aspect) {
  return 2.0 * std::atan(std::tan(verticalFovDeg * 0.5 * kDegR) * aspect) / kDegR;
}

void DroneStep(DroneState& s, const DroneInput& in, double dt, double floorM) {
  dt = dt > 0.1 ? 0.1 : (dt > 0 ? dt : 0);
  // 網頁：fwd = -ax(1) + W - S（網頁的軸 1 往上推是負；UE 的 Gamepad_LeftY 往上推是正）
  double fwd = PadDeadzone(in.padLY) + in.kW - in.kS;
  double side = PadDeadzone(in.padLX) + in.kD - in.kA + (in.padRB ? 1 : 0) - (in.padLB ? 1 : 0);
  double up = PadDeadzone(in.padRY);      // 網頁 -ax(3)
  const double turn = PadDeadzone(in.padRX) + in.kRight - in.kLeft;
  const double tilt = in.padLT - in.padRT + in.kUp - in.kDown;      // L2 抬頭、R2 低頭
  fwd = Clamp(fwd, -1, 1);
  side = Clamp(side, -1, 1);
  up = Clamp(up, -1, 1);
  // 速度段：按下的那一刻才算
  if ((in.padSpeed && !s.padPrev) || (in.kV && !s.keyPrev)) s.step = (s.step + 1) % kSpeedStepCount;
  s.padPrev = in.padSpeed;
  s.keyPrev = in.kV;
  const double boost = (in.padL3 || in.kShift) ? 4.0 : 1.0;
  // 轉向與仰俯（平滑，放開就停）；網頁 yawV 趨近 -turn*75°，heading＝-yaw → headingV 趨近 +turn*75°
  const double k = 1.0 - std::exp(-dt * 10.0);
  s.headingV += (turn * 75.0 * kDegR - s.headingV) * k;
  s.pitchV += (tilt * 60.0 * kDegR - s.pitchV) * k;
  s.heading += s.headingV * dt;
  s.pitch = Clamp(s.pitch + s.pitchV * dt, -89.5 * kDegR, 89.5 * kDegR);
  // 滑鼠：直接套用，不平滑
  if (in.mouseDX != 0 || in.mouseDY != 0) {
    s.heading += in.mouseDX * 0.0023;
    s.pitch = Clamp(s.pitch - in.mouseDY * 0.0023, -89.5 * kDegR, 89.5 * kDegR);
  }
  s.heading = std::fmod(s.heading, 2.0 * 3.14159265358979323846);
  if (s.heading < 0) s.heading += 2.0 * 3.14159265358979323846;
  const double speed = DroneStepSpeed(s.step) * boost;
  const double fx = std::cos(s.heading), fy = std::sin(s.heading);      // 前方（水平）
  const double rx = -std::sin(s.heading), ry = std::cos(s.heading);     // 右方
  const double kf = in.kW - in.kS, cp = std::cos(s.pitch), sp = std::sin(s.pitch);
  const double fwdMix = fwd - kf + kf * cp;
  const double tx = (fx * fwdMix + rx * side) * speed;
  const double ty = (fy * fwdMix + ry * side) * speed;
  const double tz = (up + in.kE - in.kQ + kf * sp) * speed * 0.7 + kf * sp * speed * 0.3;
  const double a = 1.0 - std::exp(-dt * 6.0);
  s.vx += (tx - s.vx) * a;
  s.vy += (ty - s.vy) * a;
  s.vz += (tz - s.vz) * a;
  s.x += s.vx * dt;
  s.y += s.vy * dt;
  s.z += s.vz * dt;
  const double floor = floorM + 2.0;
  if (s.z < floor) { s.z = floor; if (s.vz < 0) s.vz = 0; }
  if (s.z > kDroneMaxAltM) { s.z = kDroneMaxAltM; if (s.vz > 0) s.vz = 0; }
}

void ApplyBookmark(DroneState& s, int index) {
  if (index < 0 || index >= kBookmarkCount) return;
  const Bookmark& b = kBookmarks[index];
  s.x = 0;
  s.y = 0;
  s.z = b.altFt * 0.3048;
  s.heading = 0;
  s.pitch = b.pitchDeg * kDegR;
  s.vx = s.vy = s.vz = 0;
  s.headingV = s.pitchV = 0;
}

}  // namespace azrw
