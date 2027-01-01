// 遊戲邏輯 ↔ 飛控（Flight/AzrFlightCore）的接頭
//   AzrFlightCore 用自己的 V3／Q4，遊戲邏輯用 azr3::Vector3／Quaternion（three.js 對照版）。FlightState 的欄位與網頁版
//   AircraftState（src/flight/FlightPhysics.ts）一一對應；stepFlight 把狀態逐欄複製給 AzrFlightCore 再複製回來（double 原樣複製，不會有誤差）
#pragma once
#include "../Flight/AzrFlightCore.h"
#include "AzrSimData.h"
#include "AzrSimMath.h"

namespace azr {
namespace sim {

using azr::ControlInput;
inline ControlInput neutralInput() { return ControlInput{}; }
/** 'none' | 'active' | 'recover' */
using azr::PsmPhase;
/** 'none' | 'entry' | 'active' | 'recover' */
using azr::HgPhase;

/** AircraftState：一架飛機的完整運動狀態（網頁版同名類別） */
class FlightState {
public:
  Vector3 pos;
  Quaternion quat;
  Vector3 vel;
  double speed = 0;
  double pitchRate = 0, rollRate = 0, yawRate = 0;
  Vector3 fwd{0, 0, -1}, up{0, 1, 0}, right{1, 0, 0};
  double throttle = 0.5;
  bool afterburner = false;
  double abVis = 0, visPitch = 0;
  double ctlPitch = 0, ctlRoll = 0, ctlYaw = 0;
  double airbrake = 0;
  bool highG = false;
  HgPhase hgPhase = HgPhase::None;
  double hgTimer = 0, hgGain = 0, pathRate = 0, alpha = 0;
  bool stalled = false, stallWarn = false;
  double buffet = 0, psmAngle = 0;
  bool psmReturn = false, ceilingStall = false;
  double altBand = 0, diveMul = 1;
  PsmPhase psm = PsmPhase::None;
  double psmTimer = 0, psmCooldown = 0, g = 1, aoa = 0, sweep = 0, climbRate = 0, climbBuffetPhase = 0;
  Vector3 climbVelocityOffset, climbVelocitySample;

  Vector3& copySteadyVelocity(Vector3& out) const {
    out.copy(vel);
    if (vel.equals(climbVelocitySample)) out.sub(climbVelocityOffset);
    return out;
  }
  void setHeading(double deg, double pitchDeg = 0) {
    const Euler e(pitchDeg * DEG, -deg * DEG, 0, Euler::YXZ);
    quat.setFromEuler(e);
    updateAxes();
  }
  void updateAxes() {
    fwd.set(0, 0, -1).applyQuaternion(quat);
    up.set(0, 1, 0).applyQuaternion(quat);
    right.set(1, 0, 0).applyQuaternion(quat);
  }
  /** 右翼向下為正 */
  double bank() const { return jsm::atan2(-right.y, up.y); }
  double pitchAngle() const { return jsm::asin(clamp(fwd.y, -1, 1)); }

  void toCore(azr::AircraftState& c) const;
  void fromCore(const azr::AircraftState& c);
};

/** 共通參數（COMMON）→ 飛控用的 FlightCommon（每次都從目前的 COMMON 取，參數面板改了立刻生效） */
azr::FlightCommon flightCommon();
/** 機體資料 → 飛控用的 AircraftDef（同 tools/ue/export-flight.ts 的對應） */
azr::AircraftDef toFlightDef(const AircraftDefinition& d);
/** 網頁版 stepFlight(s, def, input, dt) */
void stepFlight(FlightState& s, const AircraftDefinition& def, const ControlInput& input, double dt);

// ---- FlightPhysics.ts 其他給 AI 用的函式
inline double cornerSpeed(const AircraftDefinition& def) { return std::max(def.minControllableSpeed * 1.9, def.cruiseSpeed * 0.6); }
inline double longKOf(const AircraftDefinition& def) { return def.id == "UAV" ? 1 : COMMON().longK; }
double soundSpeedAt(double h);
double airDensityRatio(double h);
double vmaxAt(const AircraftDefinition& d, double h);
double vmilAt(const AircraftDefinition& d, double h);
double milThrustAt(const AircraftDefinition& d, double h);
double abThrustAt(const AircraftDefinition& d, double v, double h);
/** 這個速度平常拉滿桿每秒轉幾弧度、滾幾弧度、幾 G；纏鬥速度；拉平要多少高度。網頁版的轉法（azr::RealTurn() 關掉）時和網頁版原本的式子相同 */
double turnRef(const AircraftDefinition& d, double v);
double rollRef(const AircraftDefinition& d, double v);
double loadLimit(const AircraftDefinition& d, double v);
double fightSpeed(const AircraftDefinition& d);
double pullOutHeight(const AircraftDefinition& d, double v, double down);
double dragAt(const AircraftDefinition& d, double v, double h);

} // namespace sim
} // namespace azr
