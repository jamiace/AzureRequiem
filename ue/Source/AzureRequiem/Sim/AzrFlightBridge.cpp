// 遊戲邏輯 ↔ 飛控的接頭（見 AzrFlightBridge.h）
#include "AzrFlightBridge.h"

namespace azr {
namespace sim {

namespace {
inline void v2c(const Vector3& a, azr::V3& b) { b.x = a.x; b.y = a.y; b.z = a.z; }
inline void c2v(const azr::V3& a, Vector3& b) { b.x = a.x; b.y = a.y; b.z = a.z; }
} // namespace

void FlightState::toCore(azr::AircraftState& c) const {
  v2c(pos, c.pos); v2c(vel, c.vel); c.quat.x = quat.x; c.quat.y = quat.y; c.quat.z = quat.z; c.quat.w = quat.w;
  c.speed = speed; c.pitchRate = pitchRate; c.rollRate = rollRate; c.yawRate = yawRate;
  v2c(fwd, c.fwd); v2c(up, c.up); v2c(right, c.right);
  c.throttle = throttle; c.afterburner = afterburner; c.abVis = abVis; c.visPitch = visPitch; c.ctlPitch = ctlPitch; c.ctlRoll = ctlRoll; c.ctlYaw = ctlYaw; c.airbrake = airbrake;
  c.highG = highG; c.hgPhase = hgPhase; c.hgTimer = hgTimer; c.hgGain = hgGain; c.pathRate = pathRate; c.alpha = alpha;
  c.stalled = stalled; c.stallWarn = stallWarn; c.buffet = buffet; c.psmAngle = psmAngle; c.psmReturn = psmReturn; c.ceilingStall = ceilingStall;
  c.altBand = altBand; c.diveMul = diveMul; c.psm = psm; c.psmTimer = psmTimer; c.psmCooldown = psmCooldown; c.g = g; c.aoa = aoa; c.sweep = sweep;
  c.climbRate = climbRate; c.climbBuffetPhase = climbBuffetPhase; v2c(climbVelocityOffset, c.climbVelocityOffset); v2c(climbVelocitySample, c.climbVelocitySample);
}
void FlightState::fromCore(const azr::AircraftState& c) {
  c2v(c.pos, pos); c2v(c.vel, vel); quat.x = c.quat.x; quat.y = c.quat.y; quat.z = c.quat.z; quat.w = c.quat.w;
  speed = c.speed; pitchRate = c.pitchRate; rollRate = c.rollRate; yawRate = c.yawRate;
  c2v(c.fwd, fwd); c2v(c.up, up); c2v(c.right, right);
  throttle = c.throttle; afterburner = c.afterburner; abVis = c.abVis; visPitch = c.visPitch; ctlPitch = c.ctlPitch; ctlRoll = c.ctlRoll; ctlYaw = c.ctlYaw; airbrake = c.airbrake;
  highG = c.highG; hgPhase = c.hgPhase; hgTimer = c.hgTimer; hgGain = c.hgGain; pathRate = c.pathRate; alpha = c.alpha;
  stalled = c.stalled; stallWarn = c.stallWarn; buffet = c.buffet; psmAngle = c.psmAngle; psmReturn = c.psmReturn; ceilingStall = c.ceilingStall;
  altBand = c.altBand; diveMul = c.diveMul; psm = c.psm; psmTimer = c.psmTimer; psmCooldown = c.psmCooldown; g = c.g; aoa = c.aoa; sweep = c.sweep;
  climbRate = c.climbRate; climbBuffetPhase = c.climbBuffetPhase; c2v(c.climbVelocityOffset, climbVelocityOffset); c2v(c.climbVelocitySample, climbVelocitySample);
}

azr::FlightCommon flightCommon() {
  const CommonParams& C = COMMON();
  azr::FlightCommon c;
#define AZR_F(k) c.k = C.k;
  AZR_F(pitchMul) AZR_F(rollMul) AZR_F(yawMul) AZR_F(alphaSoft) AZR_F(alphaHard) AZR_F(alphaSoftHG) AZR_F(alphaHardHG) AZR_F(noseLead) AZR_F(noseLeadHG) AZR_F(kAlign)
  AZR_F(coastPitch) AZR_F(coastRoll) AZR_F(coastYaw) AZR_F(altClimbCost) AZR_F(altPlateauFt) AZR_F(altBandFt) AZR_F(longK) AZR_F(accelK) AZR_F(altBandThrust)
  AZR_F(stallPitch) AZR_F(stallRoll) AZR_F(stallYaw) AZR_F(diveRamp) AZR_F(diveMax) AZR_F(altBandPull) AZR_F(hgFullTime) AZR_F(hgSustain) AZR_F(hgRelease)
  AZR_F(turnDrag) AZR_F(aoaDrag) AZR_F(hgDrag) AZR_F(stallLoss) AZR_F(hgUpDeg) AZR_F(hgDownDeg) AZR_F(hgRecover) AZR_F(camVelWeight) AZR_F(camVelWeightHG) AZR_F(camDirTau) AZR_F(camRollTau) AZR_F(hgShake)
#undef AZR_F
  return c;
}

azr::AircraftDef toFlightDef(const AircraftDefinition& d) {
  azr::AircraftDef o;
  o.id = d.id;
  o.realModel = d.maxSpeedSL.has_value();
  o.maxSpeed = d.maxSpeed; o.maxSpeedSL = d.maxSpeedSL.value_or(0);
  o.cruiseSpeed = d.cruiseSpeed; o.minControllableSpeed = d.minControllableSpeed; o.acceleration = d.acceleration; o.afterburnerThrust = d.afterburnerThrust;
  o.hasMilSpeed = d.milSpeed.has_value(); o.milSpeed = d.milSpeed.value_or(0);
  o.hasMilSpeedSL = d.milSpeedSL.has_value(); o.milSpeedSL = d.milSpeedSL.value_or(0);
  o.pitchRate = d.pitchRate; o.rollRate = d.rollRate; o.yawRate = d.yawRate; o.maxG = d.maxG; o.highGMultiplier = d.highGMultiplier; o.hgLag = d.hgLag;
  o.speedDownerR = d.speedDownerR; o.energyBleed = d.energyBleed; o.drag = d.drag; o.lowSpeedHandling = d.lowSpeedHandling; o.ceilingFt = d.ceilingFt;
  o.respPitch[0] = d.response.pitch[0]; o.respPitch[1] = d.response.pitch[1];
  o.respRoll[0] = d.response.roll[0]; o.respRoll[1] = d.response.roll[1];
  o.respYaw[0] = d.response.yaw[0]; o.respYaw[1] = d.response.yaw[1];
  o.stallNoseDropRate = d.stallBehavior.noseDropRate; o.stallRecoveryFactor = d.stallBehavior.recoveryFactor; o.stallIntensity = d.stallBehavior.intensity;
  o.supportsPSM = d.supportsPSM && d.psm.has_value();
  if (d.psm) { o.psmKulbit = d.psm->type == "kulbit"; o.psmMaxEntrySpeed = d.psm->maxEntrySpeed; o.psmPitchRate = d.psm->pitchRate; o.psmMaxDuration = d.psm->maxDuration; o.psmDrag = d.psm->drag; }
  o.variableSweep = d.wingAnimationType == "variableSweep";
  return o;
}

void stepFlight(FlightState& s, const AircraftDefinition& def, const ControlInput& input, double dt) {
  azr::AircraftState c; s.toCore(c);
  azr::StepFlight(c, toFlightDef(def), flightCommon(), HARD_CEILING_FT, input, dt);
  s.fromCore(c);
}

double soundSpeedAt(double h) { return azr::SoundSpeedAt(h); }
double airDensityRatio(double h) { return azr::AirDensityRatio(h); }
double vmaxAt(const AircraftDefinition& d, double h) { return azr::VmaxAt(toFlightDef(d), h); }
double vmilAt(const AircraftDefinition& d, double h) { return azr::VmilAt(toFlightDef(d), h); }
double milThrustAt(const AircraftDefinition& d, double h) { return azr::MilThrustAt(toFlightDef(d), flightCommon(), h); }
double abThrustAt(const AircraftDefinition& d, double v, double h) { return azr::AbThrustAt(toFlightDef(d), flightCommon(), v, h); }
double turnRef(const AircraftDefinition& d, double v) { return azr::TurnRef(toFlightDef(d), flightCommon(), v); }
double rollRef(const AircraftDefinition& d, double v) { return azr::RollRef(toFlightDef(d), flightCommon(), v); }
double loadLimit(const AircraftDefinition& d, double v) { return azr::LoadLimit(toFlightDef(d), v); }
double fightSpeed(const AircraftDefinition& d) { return azr::FightSpeed(toFlightDef(d)); }
double pullOutHeight(const AircraftDefinition& d, double v, double down) { return azr::PullOutHeight(toFlightDef(d), v, down); }
double dragAt(const AircraftDefinition& d, double v, double h) { return azr::DragAt(toFlightDef(d), flightCommon(), v, h); }

} // namespace sim
} // namespace azr
