// Azure Requiem UE5 驗證：玩家操縱輸入（移植自 src/input/Input.ts 的 InputManager.poll，只取飛行用的部分）
//   搖桿死區與曲線、回彈過衝過濾、鍵盤平滑、扳機門檻、後燃器門檻、L2+R2 High-G、PSM 時間窗、L1+R1 自動回正與偏航組合鍵
//   純 C++、不依賴 UE；UE 那一層只負責把手把／鍵盤的原始值填進 RawFlightInput
#pragma once
#include "../Flight/AzrFlightCore.h"

namespace azr {

/** 玩家設定（網頁版 settings.ts 的預設值） */
struct InputSettings {
  bool invertPitch = false;
  double sensitivity = 1;
  double deadzone = 0.12;
  double triggerThreshold = 0.08;
  double abThreshold = 0.92;
  double hgTrigger = 0.8;     // COMMON.hgTrigger
};

/** 一格的原始輸入。手把軸的方向照網頁版（瀏覽器 Gamepad API）：左搖桿往下拉＝+1（UE 的 Gamepad_LeftY 往上是 +1，要取負號） */
struct RawFlightInput {
  bool hasPad = false;
  double padPitch = 0, padRoll = 0;          // 左搖桿 上下（下＝+1）、左右（右＝+1）
  double padThrottle = 0, padBrake = 0;      // R2、L2 行程 0～1
  bool padL1 = false, padR1 = false;
  double padYaw = 0;                          // 飛行搖桿扭轉或腳舵（右＝+1）；手把沒有這一項
  bool kPitchUp = false, kPitchDown = false, kRollL = false, kRollR = false;   // S、W、A、D
  bool kThrottle = false, kBrake = false, kYawL = false, kYawR = false;        // 左 Shift、X、Q、E
  bool kHighG = false, kAutoLevel = false;                                      // C、H
};

class FlightInputProcessor {
public:
  InputSettings settings;
  ControlInput Poll(const RawFlightInput& raw, double dt);
  /** 死區與曲線（右搖桿看四周也要用，同網頁版） */
  double Stick(double v) const;
private:
  struct SnapState { double prev = 0, sign = 0, t = 0, rev = 0; };
  SnapState snapPitch, snapRoll;
  double kPitch = 0, kRoll = 0, kThr = 0, kBrk = 0;
  double heldYawL = 0, heldYawR = 0;
  double highGTime = 9;
  bool highGPrev = false;
  static double Snap(SnapState& st, double v, double dt);
};

} // namespace azr
