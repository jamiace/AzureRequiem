// Azure Requiem UE5 驗證：飛行模型（逐行移植自 src/flight/FlightPhysics.ts 的 stepFlight）
//   - 純 C++、double 精度、不依賴 UE，同一份程式給 UE 模組與 tools/ue/flight_parity_test.cpp（和網頁版逐格比對）用
//   - 座標系照網頁版：機鼻 -Z、右翼 +X、上方 +Y，單位公尺、秒；換到 UE（X 前、Y 右、Z 上、公分）只在 UE 那一層做
//   - 數值一律從 AzrFlightData.generated.h（由網頁版實際生效的值產生）來，這裡不放任何調校數字
#pragma once
#include <string>

namespace azr {

struct V3 {
  double x = 0, y = 0, z = 0;
  V3() = default;
  V3(double X, double Y, double Z) : x(X), y(Y), z(Z) {}
};
struct Q4 {
  double x = 0, y = 0, z = 0, w = 1;
};

struct ControlInput {
  double pitch = 0, roll = 0, yaw = 0, throttle = 0, brake = 0;
  bool highG = false, autoLevel = false, psm = false;
};

enum class PsmPhase { None = 0, Active = 1, Recover = 2 };
enum class HgPhase { None = 0, Active = 1, Recover = 2, Entry = 3 };

struct FlightCommon {
  double pitchMul, rollMul, yawMul, alphaSoft, alphaHard, alphaSoftHG, alphaHardHG, noseLead, noseLeadHG, kAlign;
  double coastPitch, coastRoll, coastYaw, altClimbCost, altPlateauFt, altBandFt, longK, accelK, altBandThrust, stallPitch, stallRoll, stallYaw;
  double diveRamp, diveMax, altBandPull, hgFullTime, hgSustain, hgRelease, turnDrag, aoaDrag, hgDrag, stallLoss, hgUpDeg, hgDownDeg, hgRecover;
  double camVelWeight, camVelWeightHG, camDirTau, camRollTau, hgShake;   // 鏡頭用（AzrCameraCore）
};

struct AircraftDef {
  std::string id;
  bool realModel = false;
  double maxSpeed = 0, maxSpeedSL = 0, cruiseSpeed = 0, minControllableSpeed = 0, acceleration = 0, afterburnerThrust = 0;
  bool hasMilSpeed = false, hasMilSpeedSL = false;
  double milSpeed = 0, milSpeedSL = 0;
  double pitchRate = 0, rollRate = 0, yawRate = 0, maxG = 0, highGMultiplier = 1, hgLag = 0, speedDownerR = 0, energyBleed = 1, drag = 1;
  double lowSpeedHandling = 0, ceilingFt = 33000;
  double respPitch[2] = {0, 0}, respRoll[2] = {0, 0}, respYaw[2] = {0, 0};
  double stallNoseDropRate = 0, stallRecoveryFactor = 1, stallIntensity = 5;
  bool supportsPSM = false, psmKulbit = false;
  double psmMaxEntrySpeed = 0, psmPitchRate = 0, psmMaxDuration = 0, psmDrag = 0;
  bool variableSweep = false;
};

/** 一架飛機的完整運動狀態（欄位與網頁版 AircraftState 一一對應） */
struct AircraftState {
  V3 pos, vel;
  Q4 quat;
  double speed = 0;
  double pitchRate = 0, rollRate = 0, yawRate = 0;
  V3 fwd{0, 0, -1}, up{0, 1, 0}, right{1, 0, 0};
  double throttle = 0.5;
  bool afterburner = false;
  double abVis = 0, visPitch = 0, ctlPitch = 0, ctlRoll = 0, ctlYaw = 0, airbrake = 0;
  bool highG = false;
  HgPhase hgPhase = HgPhase::None;
  double hgTimer = 0, hgGain = 0, pathRate = 0, alpha = 0;
  bool stalled = false, stallWarn = false;
  double buffet = 0, psmAngle = 0;
  bool psmReturn = false, ceilingStall = false;
  double altBand = 0, diveMul = 1;
  PsmPhase psm = PsmPhase::None;
  double psmTimer = 0, psmCooldown = 0, g = 1, aoa = 0, sweep = 0, climbRate = 0, climbBuffetPhase = 0;
  V3 climbVelocityOffset, climbVelocitySample;

  void SetHeading(double deg, double pitchDeg = 0);
  void UpdateAxes();
  double Bank() const;
  double PitchAngle() const;
};

void StepFlight(AircraftState& s, const AircraftDef& def, const FlightCommon& C, double hardCeilingFt, const ControlInput& input, double dt);

// 速度模型（網頁版同名函式）
double SoundSpeedAt(double h);
double AirDensityRatio(double h);
double VmaxAt(const AircraftDef& d, double h);
double VmilAt(const AircraftDef& d, double h);
double MilThrustAt(const AircraftDef& d, const FlightCommon& C, double h);
double AbThrustAt(const AircraftDef& d, const FlightCommon& C, double v, double h);
double DragAt(const AircraftDef& d, const FlightCommon& C, double v, double h);

} // namespace azr
