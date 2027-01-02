// 逐行移植自 src/render/CameraController.ts（47.20）的 chase／nose 部分
#include "AzrCameraCore.h"
#include "AzrMath.h"
#include <algorithm>

namespace azr {
using namespace m;

void ChaseCamera::Reset() { first2 = true; psmCam = 0; first = true; lookYaw = lookPitch = 0; shake = 0; abPrev = 0; abKick = 0; track = 0; tracking = false; }
void ChaseCamera::AddShake(double a) { shake = std::min(1.6, shake + a); }
double ChaseCamera::Rand(double a, double b) { return a + std::uniform_real_distribution<double>(0, 1)(rng) * (b - a); }

/** 注視鏡頭相對地平線最多傾斜 45 度；倒飛時留在原本那一側，不會突然左右顛倒 */
V3 ChaseCamera::LimitRoll(const V3& view, V3 up, double dt) {
  V3 wu = addScaled(V3(0, 1, 0), view, -view.y);
  if (lenSq(wu) < 1e-4) return normalize(addScaled(lastUp, view, -dot(lastUp, view)));
  wu = normalize(wu); const V3 side = cross(view, wu); double a = std::atan2(dot(up, side), dot(up, wu)); const double L = 0.7853981633974483;
  if (std::fabs(a) > 1.5707963267948966 && tracking) a = (trackRoll != 0 ? trackRoll : a) < 0 ? -L : L;
  const double want = clamp(a, -L, L); trackRoll = tracking ? trackRoll + (want - trackRoll) * std::min(1.0, dt * 4) : want; tracking = true;
  return lastUp = normalize(addScaled(scale(wu, std::cos(trackRoll)), side, std::sin(trackRoll)));
}

CameraOut ChaseCamera::Update(double dt, const AircraftState& s, const AircraftDef& def, const FlightCommon& C, const CameraDef& cd,
                              double lookX, double lookY, const std::function<double(double, double)>& groundHeight, const V3* target, bool trackHeld) {
  if (first) { smoothQ = s.quat; first = false; }
  const double ab = s.abVis;
  abKick = damp(abKick, clamp(((ab - abPrev) / std::max(dt, 1e-3)) * 0.1, -0.11, 0.2), 4.5, dt);
  abPrev = ab;
  hg = damp(hg, s.highG || s.psm == PsmPhase::Active ? 1 : 0, 6, dt);
  if (!noseView) {
    V3 vd = s.fwd;
    if (s.speed > 1) {
      V3 v = s.vel;
      if (s.vel.x == s.climbVelocitySample.x && s.vel.y == s.climbVelocitySample.y && s.vel.z == s.climbVelocitySample.z) v = sub(v, s.climbVelocityOffset);
      vd = normalize(v);
    }
    const double psmK = s.psm == PsmPhase::Active ? 1 : s.psm == PsmPhase::Recover ? 1 - clamp(s.psmTimer, 0, 1) : 0;
    psmCam = damp(psmCam, psmK, 5, dt);
    const double climbAlign = s.psm == PsmPhase::None ? clamp((std::fabs(s.PitchAngle()) / DEG - 8) / 22, 0, 1) : 0;
    const double w = std::max(lerp(C.camVelWeight, C.camVelWeightHG, s.hgGain), 0.95 * psmCam) * (1 - climbAlign);
    const V3 tf = normalize(addScaled(scale(s.fwd, 1 - w), vd, w));
    if (s.psm == PsmPhase::Active && !psmUpSet) { psmUp = camUp; psmUpSet = true; }
    if (s.psm == PsmPhase::None) psmUpSet = false;
    V3 tu = lerpV(s.up, psmUp, psmUpSet ? psmCam : 0);
    tu = addScaled(tu, tf, -dot(tu, tf));
    if (lenSq(tu) < 1e-6) tu = camUp;
    tu = normalize(tu);
    if (first2) { camFwd = tf; camUp = tu; first2 = false; }
    camFwd = normalize(lerpV(camFwd, tf, 1 - std::exp(-dt / std::max(0.01, lerp(C.camDirTau, 0.035, climbAlign)))));
    camUp = lerpV(camUp, tu, 1 - std::exp(-dt / std::max(0.01, C.camRollTau)));
    camUp = normalize(addScaled(camUp, camFwd, -dot(camUp, camFwd)));
    smoothQ = lookQ(camFwd, camUp);
  } else smoothQ = slerp(smoothQ, s.quat, 1 - std::exp(-40 * dt));
  lookYaw = damp(lookYaw, -clamp(lookX / 0.95, -1, 1) * 180 * DEG, 9, dt);
  lookPitch = damp(lookPitch, -lookY * (!noseView ? 75 : 60) * DEG, 9, dt);
  track = damp(track, trackHeld && target ? 1 : 0, 7, dt); if (track < 0.001) tracking = false;
  const Q4 look = eulerQ(lookPitch, lookYaw, 0, true);

  const double sc = cd.scale;
  const double spd = clamp(s.speed / VmaxAt(def, s.pos.y), 0, 1);
  const double out62 = fov * viewFov / 62, zoom = viewFov == 62 ? 1 : std::tan(out62 * DEG / 2) / std::tan(fov * DEG / 2);      // zoom：視角縮小多少，鏡頭就退 1/zoom 倍
  const double wing = 5.5 * sc;      // 飛機原點往後這麼多公尺是主翼翼尖：以翼展看起來一樣大為準（只對原點的話，翼展會小兩成，ROG 12-29 量）
  V3 pos; Q4 q;
  if (!noseView) {
    const V3& o = cd.chase;
    q = mul(smoothQ, look);
    const double Z = 1 / 2.1;
    const double back = o.z * Z * (1 + 0.12 * spd + 0.1 * ab + abKick + 0.16 * hg + 0.3 * psmCam) * sc;
    double up = (o.y * Z * 1.35 + 1.2 * hg + 1.5 * psmCam) * sc, far = back;
    if (zoom != 1) { const double w = std::min(wing, back * 0.5), d0 = back - w; far = w + d0 / zoom; up = d0 / zoom * std::tan(std::atan(zoom * std::tan(std::atan(up / d0) - 3.0 * DEG)) + 3.0 * DEG); }      // 鏡頭低頭 3 度：主翼離畫面中心的高度也不變
    const V3 off = applyQuat(V3(o.x, up, far), q);
    pos = add(s.pos, off);
    q = mul(q, eulerQ(-3.0 * DEG, 0, 0, false));
    if (track > 0.001 && target) {      // 鏡頭移到「目標 → 自機」的延長線上，同時看得到自機和目標
      const V3 d = normalize(sub(s.pos, *target)); V3 u = addScaled(s.up, d, -dot(s.up, d)); if (lenSq(u) < 0.04) u = addScaled(s.fwd, d, -dot(s.fwd, d));
      u = LimitRoll(scale(d, -1), normalize(u), dt); const V3 tp = addScaled(addScaled(s.pos, d, wing + (o.z * sc * 0.75 - wing) / zoom), u, o.z * sc * 0.22);
      const Q4 tq = lookQ(normalize(sub(*target, tp)), u); pos = lerpV(pos, tp, track); q = slerp(q, tq, track);
    }
  } else {
    const V3& o = cd.nose;
    pos = add(applyQuat(scale(o, sc), s.quat), s.pos);
    q = mul(s.quat, look);
    if (track > 0.001 && target) { const V3 d = normalize(sub(*target, pos)); q = slerp(q, lookQ(d, LimitRoll(d, s.up, dt)), track); }
  }
  shake = std::max(0.0, shake - dt * 2.2);
  const double flightShake = 0.025 * ab + 0.3 * std::max(0.0, abKick) + C.hgShake * hg + 0.08 * s.buffet + (s.stalled ? 0.1 : 0);
  double amp = shake + flightShake;
  if (!shakeEnabled || dt < 0.001) amp = 0;
  if (amp > 0) {
    const double k = !noseView ? 0.9 : 0.25;
    pos.x += Rand(-1, 1) * amp * k; pos.y += Rand(-1, 1) * amp * k; pos.z += Rand(-1, 1) * amp * k;
    q = mul(q, eulerQ(Rand(-1, 1) * amp * 0.006 * zoom, Rand(-1, 1) * amp * 0.006 * zoom, Rand(-1, 1) * amp * 0.01, false));
  }
  double ground = (groundHeight ? groundHeight(pos.x, pos.z) : -1e9) + 3;
  if (confine) ground = confine(pos, s.pos, ground);
  if (pos.y < ground) pos.y = ground;
  fov = damp(fov, 58 + 8 * spd + 4 * ab + 14 * std::max(0.0, abKick) + 9 * hg, 4, dt);
  CameraOut out; out.pos = pos; out.quat = q; out.fovDeg = fov * viewFov / 62;
  return out;
}

} // namespace azr
