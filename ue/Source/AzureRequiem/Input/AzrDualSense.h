// PS5 DualSense（054C:0CE6、Edge 0DF2）：HID 報告的讀法和震動、自適應扳機的寫法。照網頁版 src/input/Haptics.ts 搬，數值不改
//   純 C++、不依賴 UE；開裝置在 AzrStickDevices.cpp
#pragma once
#include "AzrSticks.h"
#include <cstddef>
#include <cstdint>

namespace azr {

constexpr int kSonyVid = 0x054C;
inline bool IsDualSense(int vid, int pid) { return vid == kSonyVid && (pid == 0x0CE6 || pid == 0x0DF2); }

/** b＝整份報告（第 0 個位元組是報告編號）。bt＝這個連線是藍牙。
 *  0x31＝藍牙完整模式；USB 的 0x01＝完整；藍牙的 0x01＝精簡模式（要再讀一次功能報告 0x05 切換），這時 simple 會是 true
 *  Windows 會把短的報告補滿到同一個長度，所以不能照長度分辨 USB 和藍牙精簡模式，由呼叫的人告訴這裡 */
bool ParseDualSense(const uint8_t* b, size_t n, bool bt, StickState& d, bool& simple);

using TriggerFx = std::array<uint8_t, 11>;
TriggerFx TrigOff();
/** 從 start（0～1，扳機行程位置）起的阻力牆，strength 1～8 */
TriggerFx TrigWall(double start, int strength);
/** 整份輸出報告（含第 0 個位元組的編號），USB 48、藍牙 78 位元組 */
std::vector<uint8_t> DualSenseOut(bool bt, uint8_t seq, uint8_t weak, uint8_t strong, const TriggerFx& l, const TriggerFx& r);

/** 震動：持續（後燃器、High-G）和脈衝（音爆、撞地）取大的 */
class RumbleMix {
public:
  double contWeak = 0, contStrong = 0;
  void Pulse(double weak, double strong, double sec, bool decay, double now);
  void Mix(double now, double& weak, double& strong);
private:
  struct P { double weak, strong, t0, dur; bool decay, used; };
  std::vector<P> ps;
};

} // namespace azr
