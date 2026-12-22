// 空拍機的飛行邏輯（純 C++，逐行移植 src/render/FreeCamera.ts 的 update；雲端 g++ 測過，見 tools/ue/weather_drone_test.cpp）
//   座標：x＝北、y＝東、z＝上（公尺）；heading＝羅盤方位（弧度，0＝北、往東為正，＝網頁的 −yaw）；pitch 往上為正。
//   和網頁相同：速度段 ×1、×4、×20、×100、×300、×1500（×1＝時速 20 公里），Shift／L3 再 ×4；放開就減速停下（懸停）；
//   鍵盤 W／S 沿鏡頭實際看的方向（抬頭往前就往上），手把維持水平；E／Q 升降；方向鍵轉向（75°/秒）與仰俯（60°/秒）；滑鼠每單位 0.0023 弧度。
//   和網頁不同（照設計文件）：高度上限 50,000 ft（15,240 m；網頁 30,000 m）；地板＝腳下地面（海面 0）＋2 m（網頁相同的 +2 m）。
#pragma once
#include <string>
#include <vector>

namespace azrw {

constexpr int kSpeedStepCount = 6;
extern const double kSpeedSteps[kSpeedStepCount];      // 1, 4, 20, 100, 300, 1500
constexpr double kDroneBaseSpeed = 20.0 / 3.6;          // ×1：時速 20 公里（m/s）
constexpr double kDroneMaxAltM = 50000.0 * 0.3048;      // 50,000 ft

struct DroneInput {
  // 鍵盤（按下 1、放開 0）
  double kW = 0, kS = 0, kA = 0, kD = 0, kE = 0, kQ = 0, kLeft = 0, kRight = 0, kUp = 0, kDown = 0;
  bool kShift = false, kV = false;
  // 手把（UE 的軸向：左搖桿 Y 往上推為正、右搖桿 Y 往上推為正；扳機 0～1）
  double padLX = 0, padLY = 0, padRX = 0, padRY = 0, padLT = 0, padRT = 0;
  bool padLB = false, padRB = false, padL3 = false, padSpeed = false;
  // 滑鼠這一格的位移（往右為正、往下為正——網頁 movementY 的方向；UE 的 MouseY 往上為正，呼叫端要變號）
  double mouseDX = 0, mouseDY = 0;
};

struct DroneState {
  double x = 0, y = 0, z = 10000.0 * 0.3048;      // 預覽器起點：10,000 ft
  double vx = 0, vy = 0, vz = 0;
  double heading = 0, pitch = 0;
  double headingV = 0, pitchV = 0;
  int step = 3;                                   // 預覽器起點：×100
  bool padPrev = false, keyPrev = false;
};

/** 搖桿死區（0.15，外圍重新縮放到 0～1），和網頁相同 */
double PadDeadzone(double v);
/** 一格：dt 秒（上限 0.1）；floorM＝腳下地面高度（公尺） */
void DroneStep(DroneState& s, const DroneInput& in, double dt, double floorM);
/** 目前速度段的最高速度（m/s，不含 Shift） */
double DroneStepSpeed(int step);
/** 垂直視角（網頁 three.js 的 fov＝60°）→ UE 相機用的水平視角（度） */
double HorizontalFovDeg(double verticalFovDeg, double aspect);

/** 固定機位書籤（數字鍵 1～6）：低 1,000 ft／中 10,000 ft／高 30,000 ft，各一張往下 35° 近景與一張往地平線的遠景 */
struct Bookmark {
  const char* key;      // 檔名用
  const char* label;    // 中文
  double altFt;
  double pitchDeg;
};
constexpr int kBookmarkCount = 6;
extern const Bookmark kBookmarks[kBookmarkCount];
/** 套用書籤：位置回到原點上空該高度、朝北【提案】、速度歸零 */
void ApplyBookmark(DroneState& s, int index);

}  // namespace azrw
