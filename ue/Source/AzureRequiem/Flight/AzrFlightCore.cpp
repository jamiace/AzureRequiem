// 逐行移植自 src/flight/FlightPhysics.ts（47.20）。運算順序、向量／四元數公式都照 three.js r170，讓結果能和網頁版逐格比對。
// 改這裡之前先改網頁版，再用 tools/ue/flight_parity_test.cpp 確認兩邊一致；不在這裡自己調手感。
#include "AzrFlightCore.h"
#include <algorithm>
#include <cmath>

namespace azr {
namespace {

constexpr double PI = 3.141592653589793;   // 與 JS 的 Math.PI 相同
constexpr double DEG = PI / 180;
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
inline V3 normalize(const V3& a) { double l = len(a); if (l == 0) l = 1; return {a.x / l, a.y / l, a.z / l}; }   // divideScalar(length() || 1)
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

double alphaLim(double a, double sm, double aS, double aH) { return clamp((aH * sm - a) / ((aH - aS) * sm), 0, 1); }
double rateResp(double cur, double tgt, const double k[2], double coast, double dt) {
  const bool same = sgn(tgt) == sgn(cur) || cur == 0;
  const double rate = same && std::fabs(tgt) > std::fabs(cur) ? k[0]
    : (sgn(tgt) == -sgn(cur) && std::fabs(tgt) > 0.02 * std::fabs(cur)) ? k[1] * 1.15 : coast * std::sqrt(k[1] / 10);
  return damp(cur, tgt, rate, dt);
}
double longKOf(const AircraftDef& d, const FlightCommon& C) { return d.id == "UAV" ? 1 : C.longK; }

constexpr double SPEED_REF_ALT = 36000 * 0.3048;
double airT(double h) { return 288.15 - 0.0065 * clamp(h, 0, 11000); }
double refAltK(double h) { return clamp(h / SPEED_REF_ALT, 0, 1); }
double lapse(const AircraftDef& d, double h) { return d.realModel ? std::pow(AirDensityRatio(h), 0.6) : 1; }

} // namespace

double SoundSpeedAt(double h) { return 20.046 * std::sqrt(airT(h)); }
double AirDensityRatio(double h) { return std::pow(airT(h) / 288.15, 4.256); }
double VmaxAt(const AircraftDef& d, double h) { return d.realModel ? lerp(d.maxSpeedSL, d.maxSpeed, refAltK(h)) : d.maxSpeed; }
double VmilAt(const AircraftDef& d, double h) {
  if (!d.realModel) return d.maxSpeed * std::sqrt(d.acceleration / d.afterburnerThrust);
  const double sl = d.hasMilSpeedSL ? d.milSpeedSL : d.maxSpeedSL * 0.8;
  const double hi = d.hasMilSpeed ? d.milSpeed : d.maxSpeed * 0.45;
  return std::min(VmaxAt(d, h) * 0.98, lerp(sl, hi, refAltK(h)));
}
double MilThrustAt(const AircraftDef& d, const FlightCommon& C, double h) { return d.acceleration * lapse(d, h) * C.accelK; }
double AbThrustAt(const AircraftDef& d, const FlightCommon& C, double v, double h) {
  return d.afterburnerThrust * C.accelK * lapse(d, h) * (d.realModel ? 1 + 0.4 * std::max(0.0, v / SoundSpeedAt(h) - 0.5) : 1);
}
double DragAt(const AircraftDef& d, const FlightCommon& C, double v, double h) {
  if (!d.realModel) return (d.afterburnerThrust * C.accelK / (d.maxSpeed * d.maxSpeed)) * v * v;
  const double vm = VmaxAt(d, h), vi = VmilAt(d, h), Dm = MilThrustAt(d, C, h);
  if (v <= vi) return Dm * (v / vi) * (v / vi);
  const double Da = AbThrustAt(d, C, vm, h);
  return Dm + (Da - Dm) * std::pow((v - vi) / std::max(1.0, vm - vi), 1.5);
}

void AircraftState::SetHeading(double deg, double pitchDeg) {
  // THREE.Euler(pitch, -heading, 0, 'YXZ') → Quaternion.setFromEuler
  const double x = pitchDeg * DEG, y = -deg * DEG, z = 0;
  const double c1 = std::cos(x / 2), c2 = std::cos(y / 2), c3 = std::cos(z / 2);
  const double s1 = std::sin(x / 2), s2 = std::sin(y / 2), s3 = std::sin(z / 2);
  quat.x = s1 * c2 * c3 + c1 * s2 * s3;
  quat.y = c1 * s2 * c3 - s1 * c2 * s3;
  quat.z = c1 * c2 * s3 - s1 * s2 * c3;
  quat.w = c1 * c2 * c3 + s1 * s2 * s3;
  UpdateAxes();
}
void AircraftState::UpdateAxes() {
  fwd = applyQuat(V3(0, 0, -1), quat);
  up = applyQuat(V3(0, 1, 0), quat);
  right = applyQuat(V3(1, 0, 0), quat);
}
double AircraftState::Bank() const { return std::atan2(-right.y, up.y); }
double AircraftState::PitchAngle() const { return std::asin(clamp(fwd.y, -1, 1)); }

void StepFlight(AircraftState& s, const AircraftDef& def, const FlightCommon& C, double hardCeilingFt, const ControlInput& input, double dt) {
  s.UpdateAxes();
  // copySteadyVelocity：這一格的速度若還是上一格爬升抖動後的值，先把抖動拿掉
  if (s.vel.x == s.climbVelocitySample.x && s.vel.y == s.climbVelocitySample.y && s.vel.z == s.climbVelocitySample.z) {
    s.vel = V3(s.vel.x - s.climbVelocityOffset.x, s.vel.y - s.climbVelocityOffset.y, s.vel.z - s.climbVelocityOffset.z);
  }
  s.climbVelocityOffset = V3(0, 0, 0);
  double speed = len(s.vel);
  V3 vdir = speed > 1e-3 ? scale(s.vel, 1 / speed) : s.fwd;
  // ---------- 高度限制 ----------
  const double ceilM = def.ceilingFt * 0.3048, hFull = ceilM, hStart = hFull - C.altBandFt * 0.3048, hHard = hardCeilingFt * 0.3048;
  const double hPlat = std::min(C.altPlateauFt * 0.3048, hStart - 300);
  const double bandK = clamp((s.pos.y - hStart) / std::max(1.0, hFull - hStart), 0, 1);
  s.altBand = bandK;
  const double h0 = 20000 * 0.3048;
  const double altK = s.pos.y <= h0 ? 0 : std::min(1.25, std::pow((s.pos.y - h0) / std::max(1.0, ceilM - h0), 1.4));
  const double vmin = def.minControllableSpeed * (1 + 0.55 * altK), vLoss = vmin * C.stallLoss;
  const double alpha = std::atan2(-dot(vdir, s.up), dot(vdir, s.fwd));
  const double beta = std::atan2(dot(vdir, s.right), dot(vdir, s.fwd));

  // ---------- PSM 狀態機 ----------
  s.psmCooldown = std::max(0.0, s.psmCooldown - dt);
  const bool pd = def.supportsPSM;
  if (s.psm == PsmPhase::None) {
    if (input.psm && pd && s.psmCooldown <= 0 && speed <= def.psmMaxEntrySpeed && speed > vLoss) {
      s.psm = PsmPhase::Active; s.psmTimer = 0; s.psmAngle = 0; s.psmReturn = false; s.hgPhase = HgPhase::None; s.hgGain = 0;
    }
  } else if (s.psm == PsmPhase::Active) {
    s.psmTimer += dt;
    bool end = s.psmTimer > def.psmMaxDuration || speed < vLoss * 0.4;
    if (!def.psmKulbit) end = end || (s.psmReturn && alpha < 16 * DEG);
    else end = end || !input.highG || (s.psmAngle > 300 * DEG && std::fabs(alpha) < 30 * DEG);
    if (end) { s.psm = PsmPhase::Recover; s.psmTimer = 0; }
  } else {
    s.psmTimer += dt;
    if (s.psmTimer > 1.0) { s.psm = PsmPhase::None; s.psmCooldown = 3; }
  }

  // ---------- 失速（三層）----------
  if (s.pos.y >= hFull && s.psm != PsmPhase::Active) s.ceilingStall = true;
  else if (s.ceilingStall && s.pos.y < hStart && speed > vmin * def.stallRecoveryFactor) s.ceilingStall = false;
  if (s.psm == PsmPhase::Active) s.stalled = false;
  else if (s.ceilingStall) s.stalled = true;
  else if (!s.stalled && speed < vLoss) s.stalled = true;
  else if (s.stalled && speed > vmin * def.stallRecoveryFactor) s.stalled = false;
  s.stallWarn = s.psm != PsmPhase::Active && (s.stalled || speed < vmin);
  s.buffet = s.psm == PsmPhase::Active ? 0 : clamp(1 - (speed - vmin * 0.9) / (vmin * 0.35), 0, 1);

  // ---------- High-G 狀態機 ----------
  const bool hgOk = !s.stalled && s.psm == PsmPhase::None && speed > vmin * 1.05;
  const bool hgHeld = input.highG && hgOk;
  s.hgTimer += dt;
  if (s.hgPhase == HgPhase::None) { if (hgHeld) { s.hgPhase = HgPhase::Entry; s.hgTimer = 0; } }
  else if (s.hgPhase == HgPhase::Entry) { if (!hgHeld) s.hgPhase = HgPhase::None; else if (s.hgTimer >= def.hgLag) { s.hgPhase = HgPhase::Active; s.hgTimer = 0; } }
  else if (s.hgPhase == HgPhase::Active) { if (!hgHeld) { s.hgPhase = HgPhase::Recover; s.hgTimer = 0; } }
  else { if (hgHeld && s.hgTimer > 0.12) { s.hgPhase = HgPhase::Entry; s.hgTimer = 0; } else if (s.hgGain < 0.01 && !hgHeld) s.hgPhase = HgPhase::None; }
  double hgTarget = 0;
  if (s.hgPhase == HgPhase::Active) hgTarget = s.hgTimer < C.hgFullTime ? 1 : lerp(1, C.hgSustain, clamp(s.hgTimer - C.hgFullTime, 0, 1));
  s.hgGain = damp(s.hgGain, hgTarget, hgTarget > s.hgGain ? 16 : 3 / std::max(0.05, C.hgRelease), dt);
  if (!hgOk) s.hgGain = std::min(s.hgGain, s.psm == PsmPhase::None ? s.hgGain : 0);
  const double hg = s.hgGain * invLerp(vmin * 1.1, vmin * 1.5, speed);
  s.highG = hgHeld;

  // ---------- 舵效與轉向上限 ----------
  const double lsf = lerp(lerp(0.55, 0.95, def.lowSpeedHandling), 1, invLerp(vmin, vmin * 1.5, speed));
  const double hsf = lerp(1, 0.72, invLerp(def.cruiseSpeed * 1.4, def.maxSpeed, speed));
  const double hsfPitch = lerp(1, 0.62, invLerp(def.cruiseSpeed * 1.3, def.maxSpeed, speed));
  const double pathCap = def.pitchRate * DEG * C.pitchMul * lsf * hsfPitch * (1 + (def.highGMultiplier - 1) * hg);
  double pitchMax = pathCap * lerp(C.noseLead, C.noseLeadHG, hg);
  double rollMax = def.rollRate * DEG * C.rollMul * lsf * hsf;
  double yawMax = def.yawRate * DEG * C.yawMul * lsf * hsf;
  if (s.psm == PsmPhase::Recover) { pitchMax *= 0.5; rollMax *= 0.6; yawMax *= 0.6; }
  if (s.stalled) { pitchMax *= C.stallPitch; rollMax *= C.stallRoll; yawMax *= C.stallYaw; }

  // ---------- 操縱輸入（自動回正只是代替玩家輸入）----------
  double p = clamp(input.pitch, -1, 1), r = clamp(input.roll, -1, 1), y = clamp(input.yaw, -1, 1);
  if (input.autoLevel && s.psm == PsmPhase::None) {
    const double bank = s.Bank();
    r = clamp(-bank * 2.2, -1, 1);
    p = clamp(-s.PitchAngle() * 2.6, -1, 1) * std::max(0.0, std::cos(bank));
    y = 0;
  }
  double pitchTarget, rollTarget = r * rollMax, yawTarget = y * yawMax;
  if (s.psm == PsmPhase::Active) {
    const double pm = def.psmPitchRate * DEG;
    if (!def.psmKulbit) {
      if (!s.psmReturn && (alpha > 105 * DEG || !input.highG)) s.psmReturn = true;
      pitchTarget = s.psmReturn ? -pm * 0.85 : pm;
    } else pitchTarget = pm;
    rollTarget *= 0.35; yawTarget *= 2.2;
  } else {
    const double aS = lerp(C.alphaSoft, C.alphaSoftHG, hg) * DEG, aH = lerp(C.alphaHard, C.alphaHardHG, hg) * DEG;
    pitchTarget = p >= 0 ? p * pitchMax * (alpha > aS ? alphaLim(alpha, 1, aS, aH) : 1)
                         : p * pitchMax * 0.55 * (-alpha > aS * 0.6 ? alphaLim(-alpha, 0.6, aS, aH) : 1);
    const double bS = 4 * DEG, bH = 9 * DEG;
    if (sgn(yawTarget) == sgn(beta) && std::fabs(beta) > bS) yawTarget *= clamp((bH - std::fabs(beta)) / (bH - bS), 0, 1);
  }
  s.pitchRate = s.psm == PsmPhase::Active ? damp(s.pitchRate, pitchTarget, 7, dt) : rateResp(s.pitchRate, pitchTarget, def.respPitch, C.coastPitch, dt);
  s.rollRate = rateResp(s.rollRate, rollTarget, def.respRoll, C.coastRoll, dt);
  s.yawRate = rateResp(s.yawRate, yawTarget, def.respYaw, C.coastYaw, dt);

  double extraPitch = 0, extraYaw = 0;
  if (s.stalled) {
    const V3 loc = applyQuat(vdir, conj(s.quat));
    extraPitch = clamp(loc.y * 3, -1, 1) * def.stallNoseDropRate * 0.7;
    extraYaw = clamp(loc.x * 3, -1, 1) * def.stallNoseDropRate * 0.4;
  }

  // ---------- 姿態積分（機體座標角速度）----------
  V3 w(s.pitchRate + extraPitch, -(s.yawRate + extraYaw), -s.rollRate);
  const double wl = len(w);
  if (wl > 1e-6) s.quat = qnormalize(mul(s.quat, axisAngle(scale(w, 1 / wl), wl * dt)));
  if (s.psm == PsmPhase::Active) s.psmAngle += std::max(0.0, s.pitchRate) * dt;
  s.UpdateAxes();
  const double SI = def.stallIntensity;
  double pullRate = 0, pullTo = -(25 + 5 * SI) * DEG;
  if (s.stalled) pullRate = 0.12 * SI;
  else if (s.psm == PsmPhase::Active && s.pos.y >= hFull) pullRate = 0.12 * SI;
  else if (bandK > 0) { pullRate = 0.12 * SI * C.altBandPull * bandK; pullTo = -3 * DEG; }
  if (pullRate > 0 && s.PitchAngle() > pullTo) {
    V3 ax = cross(s.fwd, V3(0, -1, 0));
    if (lenSq(ax) < 1e-8) ax = s.right;
    ax = normalize(ax);
    s.quat = qnormalize(mul(axisAngle(ax, std::min(pullRate * dt, s.PitchAngle() - pullTo)), s.quat));
    s.UpdateAxes();
  }

  // ---------- 航跡追隨 ----------
  double kAlign = C.kAlign, cap = pathCap;
  if (s.psm == PsmPhase::Active) { kAlign = 0.25; cap = 8 * DEG; }
  else if (s.psm == PsmPhase::Recover) { const double t = clamp(s.psmTimer / 1.0, 0, 1); kAlign = lerp(1.2, C.kAlign, t); cap = pathCap * lerp(0.35, 1, t); }
  else if (s.stalled) { kAlign = 1.1; cap = pathCap * 0.4; }
  const double delta = std::acos(clamp(dot(vdir, s.fwd), -1, 1));
  double want = 0;
  V3 ax;
  if (delta > 1e-5) {
    ax = cross(vdir, s.fwd);
    if (lenSq(ax) < 1e-10) ax = s.right;
    ax = normalize(ax);
    want = std::min(cap, kAlign * delta);
  }
  s.pathRate = damp(s.pathRate, want, 20, dt);
  if (delta > 1e-5) vdir = normalize(applyAxisAngle(vdir, ax, std::min(delta, s.pathRate * dt)));
  s.aoa = std::acos(clamp(dot(vdir, s.fwd), -1, 1));
  s.alpha = std::atan2(-dot(vdir, s.up), dot(vdir, s.fwd));

  // ---------- 沿飛行路徑的加減速 ----------
  const double drag = DragAt(def, C, speed, s.pos.y);
  const double milT = MilThrustAt(def, C, s.pos.y), vTop = VmaxAt(def, s.pos.y);
  const double hA = hPlat, fc = std::min(1.0, DragAt(def, C, 170, hFull) / AbThrustAt(def, C, 170, hFull) * 1.05);
  const double altFactor = (s.pos.y <= hA ? 1
    : s.pos.y <= hFull ? 1 - (1 - fc) * std::pow((s.pos.y - hA) / std::max(1.0, hFull - hA), 0.85)
    : fc * std::exp(-(s.pos.y - hFull) / 500)) * lerp(1, C.altBandThrust, bandK);
  double thrust = 0, brake = 0;
  bool ab = false;
  if (input.highG) thrust = milT * lerp(1.0, 0.55, hg);
  else if (input.brake > 0.05 && input.throttle < 0.05) brake = input.brake * def.drag * (6 + 22 * std::pow(speed / def.cruiseSpeed, 2));
  else if (input.throttle > 0.05) {
    ab = input.throttle >= 0.9;
    thrust = ab ? AbThrustAt(def, C, speed, s.pos.y) : lerp(0.35, 1, input.throttle / 0.9) * milT;
  } else thrust = clamp(drag + (def.cruiseSpeed - speed) * 0.35, 0, milT);
  thrust *= altFactor;
  const double eb = def.energyBleed;
  const double turnDrag = eb * C.turnDrag * speed * s.pathRate * s.pathRate;
  const double sa = std::sin(std::min(s.aoa, PI / 2));
  const double aoaDrag = s.psm == PsmPhase::Active ? 0 : eb * C.aoaDrag * speed * speed * sa * sa;
  const double hgDrag = eb * C.hgDrag * hg * (0.35 + 0.65 * std::max(0.0, p));
  const double climbK = s.pos.y <= hA ? 0 : std::min(1.4, (s.pos.y - hA) / std::max(1.0, hFull - hA));
  const double climbCost = G * C.altClimbCost * climbK * climbK * std::max(0.0, vdir.y);
  if (vdir.y < -0.03) s.diveMul = std::min(C.diveMax, s.diveMul + def.speedDownerR * C.diveRamp * dt);
  else s.diveMul = damp(s.diveMul, 1, 2.5, dt);
  const double grav = -G * vdir.y * (vdir.y < 0 ? s.diveMul : 1);
  const double overspeed = std::max(0.0, speed - vTop) * 0.8;
  double accel = longKOf(def, C) * (thrust - drag - brake - overspeed) - turnDrag - aoaDrag - hgDrag - climbCost + grav;
  if (s.psm == PsmPhase::Active) accel = thrust * std::cos(s.aoa) - drag - (def.psmDrag * std::sin(std::min(s.aoa, PI / 2)) + 6) - G * vdir.y;
  speed = std::max(4.0, speed + accel * dt);
  s.vel = scale(vdir, speed);

  if (s.stalled) {
    const double sf = invLerp(vmin * def.stallRecoveryFactor, vmin * 0.5, speed);
    s.vel.y -= G * (0.35 + 0.65 * sf) * dt;
  }
  const double climbTurbulence = s.psm == PsmPhase::None && !s.stalled
    ? invLerp(10 * DEG, 60 * DEG, std::fabs(s.PitchAngle())) * (1 - 0.95 * invLerp(def.cruiseSpeed * 0.9, def.cruiseSpeed * 1.8, speed))
    : 0;
  s.climbBuffetPhase += dt;
  if (climbTurbulence > 0) {
    const double phase = s.climbBuffetPhase;
    const double deviation = 3 * DEG * climbTurbulence;
    const double sideways = std::sin(phase * 1.05) * std::cos(phase * 0.31);
    const double vertical = std::sin(phase * 0.79 + 1.1) * 0.58;
    const double lateralAngle = deviation * sideways * 0.8;
    const double verticalAngle = deviation * vertical;
    const V3 before = s.vel;
    s.vel = applyAxisAngle(applyAxisAngle(s.vel, s.up, lateralAngle), s.right, verticalAngle);
    s.climbVelocityOffset = V3(-before.x + s.vel.x, -before.y + s.vel.y, -before.z + s.vel.z);
    s.climbVelocitySample = s.vel;
  }
  s.pos = V3(s.pos.x + s.vel.x * dt, s.pos.y + s.vel.y * dt, s.pos.z + s.vel.z * dt);
  if (s.pos.y > hHard) {
    s.pos.y = hHard;
    if (s.vel.y > 0) { const double sp = len(s.vel); s.vel.y = 0; if (lenSq(s.vel) > 1e-6) s.vel = scale(normalize(s.vel), sp); }
  }
  s.speed = len(s.vel);
  s.climbRate = s.vel.y;

  // ---------- 顯示／特效用狀態 ----------
  s.afterburner = ab;
  const double abHold = input.highG && input.throttle >= 0.9 ? 0.55 : 0;
  s.abVis = damp(s.abVis, s.afterburner ? 1 : abHold, s.afterburner ? (s.abVis > 0.3 ? 5 : 2.4) : 3.2, dt);
  const double visTarget = s.highG ? (p >= 0 ? C.hgUpDeg : C.hgDownDeg) * DEG * p : 0;
  s.visPitch = damp(s.visPitch, visTarget, s.highG ? 3.2 : 3 / std::max(0.05, C.hgRecover), dt);
  s.ctlPitch = damp(s.ctlPitch, p, 12, dt); s.ctlRoll = damp(s.ctlRoll, r, 14, dt); s.ctlYaw = damp(s.ctlYaw, y, 12, dt);
  s.airbrake = damp(s.airbrake, brake > 0 ? input.brake : 0, 8, dt);
  s.throttle = damp(s.throttle, ab ? 1 : clamp(thrust / std::max(1e-3, milT * altFactor), 0, 1) * 0.8, 5, dt);
  const double gk = (def.maxG - 1) / ((std::max(1e-4, def.pitchRate * DEG * C.pitchMul) * def.cruiseSpeed) / G);
  s.g = damp(s.g, ((s.pathRate * s.speed) / G) * gk + s.up.y, 10, dt);
  if (def.variableSweep) {
    const bool open = s.highG || brake > 0.3;
    s.sweep = damp(s.sweep, open ? 0 : invLerp(kmh(520), kmh(1250), s.speed), open ? 1.1 : 0.8, dt);
  }
}

} // namespace azr
