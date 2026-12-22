// AzrWeather 空拍機飛行邏輯的單元測試（純 C++，雲端 g++ 跑）。
//   期望值都是從網頁 src/render/FreeCamera.ts 的公式手算出來的（每項旁邊寫算法）；沒有和網頁逐格比對（網頁的 FreeCamera 依賴 three 與地形）。
// 編譯：g++ -std=c++20 -Wall -Wextra -Wshadow -I ue/Source/AzrWeather/Public tools/ue/weather_drone_test.cpp ue/Source/AzrWeather/Private/Core/AzrDroneCore.cpp
#include "Core/AzrDroneCore.h"

#include <cmath>
#include <cstdio>

using namespace azrw;

static int gFail = 0, gPass = 0;
static void Check(const char* what, double got, double want, double tol) {
  const double err = std::fabs(got - want);
  const bool ok = err <= tol;
  std::printf("%s %-60s got %.6f want %.6f |err| %.2e\n", ok ? "PASS" : "FAIL", what, got, want, err);
  (ok ? gPass : gFail)++;
}
static const double kD = 3.14159265358979323846 / 180.0;

static void Run(DroneState& s, const DroneInput& in, double seconds, double floorM = 0) {
  const int n = static_cast<int>(std::lround(seconds * 60));
  for (int i = 0; i < n; i++) DroneStep(s, in, 1.0 / 60, floorM);
}

int main() {
  // 起點：預覽器 10,000 ft、×100（CloudView.ts 註解）
  { DroneState s; Check("start altitude ft", s.z / 0.3048, 10000, 1e-9); Check("start speed step x100", kSpeedSteps[s.step], 100, 0); }
  Check("speed step x1 = 20 km/h", DroneStepSpeed(0) * 3.6, 20, 1e-9);
  Check("speed step x1500 = 30000 km/h", DroneStepSpeed(5) * 3.6, 30000, 1e-6);

  // W 平飛 3 秒：速度趨近 ×100＝2,000 km/h（速度以 1−e^(−6dt) 追目標，3 秒後誤差 e^−18）
  {
    DroneState s; DroneInput in; in.kW = 1;
    Run(s, in, 3);
    Check("W level: forward speed km/h", std::hypot(s.vx, s.vy) * 3.6, 2000, 0.01);
    Check("W level: heading north -> vy ~ 0", s.vy, 0, 1e-9);
    Check("W level: no climb", s.vz, 0, 1e-9);
  }
  // 抬頭 30° 按 W：沿視線飛（水平 cos30、垂直 sin30，合計仍是全速）
  {
    DroneState s; s.pitch = 30 * kD; DroneInput in; in.kW = 1;
    Run(s, in, 3);
    const double v = DroneStepSpeed(3);
    Check("W pitch30: horizontal = v cos30", s.vx, v * std::cos(30 * kD), 1e-3);
    Check("W pitch30: vertical = v sin30", s.vz, v * std::sin(30 * kD), 1e-3);
  }
  // 手把左搖桿往前（UE LeftY＝+1）：水平飛，不因抬頭而爬升（網頁：手把維持水平移動）
  {
    DroneState s; s.pitch = 30 * kD; DroneInput in; in.padLY = 1;
    Run(s, in, 3);
    Check("pad forward pitch30: horizontal full speed", s.vx, DroneStepSpeed(3), 1e-3);
    Check("pad forward pitch30: no climb", s.vz, 0, 1e-9);
  }
  // E 上升：0.7 倍速度（網頁 (up + E − Q)*speed*0.7）
  { DroneState s; DroneInput in; in.kE = 1; Run(s, in, 3); Check("E climb = 0.7 v", s.vz, 0.7 * DroneStepSpeed(3), 1e-3); }
  // D 平移：往東（heading 0 時右方＝+Y）
  { DroneState s; DroneInput in; in.kD = 1; Run(s, in, 3); Check("D strafe east", s.vy, DroneStepSpeed(3), 1e-3); }
  // Shift ×4
  { DroneState s; s.step = 0; DroneInput in; in.kW = 1; in.kShift = true; Run(s, in, 3); Check("Shift x4 at x1 -> 80 km/h", s.vx * 3.6, 80, 0.01); }
  // 放開就停：從全速放開 2 秒後剩 e^(−12)
  {
    DroneState s; DroneInput in; in.kW = 1; Run(s, in, 3);
    DroneInput none; Run(s, none, 2);
    Check("release: hover (speed decays)", std::hypot(s.vx, s.vy), DroneStepSpeed(3) * std::pow(1 - (1 - std::exp(-6.0 / 60)), 120), 1e-6);
  }
  // V：按下的那一刻才換段，按住不連發；×100 → ×300 → ×1500 → ×1
  {
    DroneState s; DroneInput in; in.kV = true;
    Run(s, in, 0.5);
    Check("V held: one step only (x300)", kSpeedSteps[s.step], 300, 0);
    DroneInput off; DroneStep(s, off, 1.0 / 60, 0);
    DroneStep(s, in, 1.0 / 60, 0); DroneStep(s, off, 1.0 / 60, 0); DroneStep(s, in, 1.0 / 60, 0);
    Check("V twice more: wraps to x1", kSpeedSteps[s.step], 1, 0);
  }
  // 方向鍵右轉 1 秒（60 fps）：網頁的離散算法 v_n = 75°×(1−(1−k)^n)、k = 1−e^(−10/60)，角度 = Σ v_n／60
  {
    const double k = 1 - std::exp(-10.0 / 60);
    double want = 0;
    for (int n = 1; n <= 60; n++) want += 75 * (1 - std::pow(1 - k, n)) / 60;
    DroneState s; DroneInput in; in.kRight = 1; Run(s, in, 1);
    Check("Right arrow 1 s heading deg (web discrete formula)", s.heading / kD, want, 1e-9);
    DroneState t; DroneInput up; up.kUp = 1; Run(t, up, 1);
    Check("Up arrow 1 s pitch deg (60 deg/s)", t.pitch / kD, want * 60 / 75, 1e-9);
  }
  // 仰俯夾在 ±89.5°
  { DroneState s; DroneInput in; in.kDown = 1; Run(s, in, 5); Check("pitch clamp -89.5", s.pitch / kD, -89.5, 1e-9); }
  // 滑鼠：每單位 0.0023 弧度；往下移＝低頭
  {
    DroneState s; DroneInput in; in.mouseDX = 100; in.mouseDY = 50;
    DroneStep(s, in, 1.0 / 60, 0);
    Check("mouse dx 100 -> heading +0.23 rad", s.heading, 0.23, 1e-12);
    Check("mouse dy 50 (down) -> pitch -0.115 rad", s.pitch, -0.115, 1e-12);
  }
  // 地板（地面＋2 m）與高度上限 50,000 ft
  {
    DroneState s; s.z = 5; s.step = 5; DroneInput in; in.kQ = 1; Run(s, in, 2, 0);
    Check("floor = ground + 2 m", s.z, 2, 1e-9);
    DroneState h; h.z = 15000; h.step = 5; DroneInput u; u.kE = 1; Run(h, u, 5, 0);
    Check("ceiling 50,000 ft (m)", h.z, 15240, 1e-9);
  }
  // 死區
  Check("deadzone 0.1 -> 0", PadDeadzone(0.1), 0, 0);
  Check("deadzone 0.575 -> 0.5", PadDeadzone(0.575), 0.5, 1e-12);
  Check("deadzone -1 -> -1", PadDeadzone(-1), -1, 1e-12);
  // 視角：網頁垂直 60°，16:9 → 水平 91.4928°
  Check("HFOV for VFOV 60 @16:9", HorizontalFovDeg(60, 16.0 / 9.0), 91.4928, 1e-3);
  // 書籤
  {
    DroneState s; s.vx = 100; ApplyBookmark(s, 4);
    Check("bookmark 5 = high 30,000 ft", s.z / 0.3048, 30000, 1e-9);
    Check("bookmark 5 pitch -35", s.pitch / kD, -35, 1e-9);
    Check("bookmark resets velocity", s.vx, 0, 0);
    ApplyBookmark(s, 1);
    Check("bookmark 2 = low horizon pitch 0", s.pitch, 0, 0);
    Check("bookmark 2 alt 1,000 ft", s.z / 0.3048, 1000, 1e-9);
  }
  std::printf("\n%d passed, %d failed\n", gPass, gFail);
  return gFail ? 1 : 0;
}
