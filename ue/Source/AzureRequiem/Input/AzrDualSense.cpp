#include "AzrDualSense.h"
#include <algorithm>
#include <cmath>

namespace azr {

bool ParseDualSense(const uint8_t* b, size_t n, bool bt, StickState& d, bool& simple)
{
  simple = false; size_t o;
  if (n >= 12 && b[0] == 0x31) o = 2;                    // 藍牙完整模式：編號後面還有一個序號
  else if (n >= 11 && b[0] == 0x01) { o = 1; simple = bt; }
  else return false;
  const uint8_t* p = b + o; int l2, r2, b0, b1, b2;
  if (simple) { b0 = p[4]; b1 = p[5]; b2 = p[6]; l2 = p[7]; r2 = p[8]; } else { l2 = p[4]; r2 = p[5]; b0 = p[7]; b1 = p[8]; b2 = p[9]; }
  auto ax = [](int v) { return std::max(-1.0, std::min(1.0, (v - 127.5) / 127.5)); };
  d.vid = kSonyVid; d.kind = StickKind::Pad; d.standard = true; d.has = {1, 1, 1, 1}; d.buttons = 18; for (int i = 0; i < 4; i++) d.ax[i] = ax(p[i]);
  d.l2 = l2 / 255.0; d.r2 = r2 / 255.0; const int hat = b0 & 0x0f;
  const bool k[18] = {(b0 & 0x20) != 0, (b0 & 0x40) != 0, (b0 & 0x10) != 0, (b0 & 0x80) != 0, (b1 & 1) != 0, (b1 & 2) != 0, l2 > 30, r2 > 30, (b1 & 0x10) != 0, (b1 & 0x20) != 0, (b1 & 0x40) != 0, (b1 & 0x80) != 0,
                      hat == 7 || hat == 0 || hat == 1, hat >= 3 && hat <= 5, hat >= 5 && hat <= 7, hat >= 1 && hat <= 3, (b2 & 1) != 0, (b2 & 2) != 0};
  std::copy(k, k + 18, d.btn.begin()); return true;
}

TriggerFx TrigOff() { TriggerFx b{}; b[0] = 0x05; return b; }
TriggerFx TrigWall(double start, int strength)
{
  const int z = std::min(9, std::max(0, int(std::floor(start * 10)))), s = std::min(8, std::max(0, strength)); if (!s) return TrigOff();
  uint32_t active = 0, force = 0; for (int i = z; i < 10; i++) { active |= 1u << i; force |= uint32_t((s - 1) & 7) << (3 * i); }
  TriggerFx b{}; b[0] = 0x21; b[1] = uint8_t(active); b[2] = uint8_t(active >> 8); for (int k = 0; k < 4; k++) b[3 + k] = uint8_t(force >> (8 * k)); return b;
}

std::vector<uint8_t> DualSenseOut(bool bt, uint8_t seq, uint8_t weak, uint8_t strong, const TriggerFx& l, const TriggerFx& r)
{
  std::vector<uint8_t> v(bt ? 78 : 48, 0); v[0] = bt ? 0x31 : 0x02; uint8_t* c = &v[bt ? 3 : 1];
  if (bt) { v[1] = uint8_t(seq << 4); v[2] = 0x10; }
  c[0] = 0x0f; c[2] = weak; c[3] = strong; std::copy(r.begin(), r.end(), c + 10); std::copy(l.begin(), l.end(), c + 21); c[38] = 0x04;
  if (bt)      // 檢查碼：0xA2 加上前 74 個位元組
  {
    uint32_t x = 0xffffffffu; auto Put = [&x](uint8_t y) { x ^= y; for (int k = 0; k < 8; k++) x = x & 1 ? 0xedb88320u ^ (x >> 1) : x >> 1; };
    Put(0xa2); for (int i = 0; i < 74; i++) Put(v[i]); x = ~x; for (int k = 0; k < 4; k++) v[74 + k] = uint8_t(x >> (8 * k));
  }
  return v;
}

void RumbleMix::Pulse(double weak, double strong, double sec, bool decay, double now) { ps.push_back({weak, strong, now, std::max(.016, sec), decay, false}); if (ps.size() > 12) ps.erase(ps.begin()); }
void RumbleMix::Mix(double now, double& weak, double& strong)
{
  weak = contWeak; strong = contStrong;
  for (size_t i = ps.size(); i-- > 0;)
  {
    const double t = (now - ps[i].t0) / ps[i].dur; if (t >= 1 && ps[i].used) { ps.erase(ps.begin() + std::ptrdiff_t(i)); continue; }      // 張數很低時，極短的脈衝也至少送出一次
    ps[i].used = true; const double k = ps[i].decay ? 1 - std::min(t, 1.0) * .75 : 1; weak = std::max(weak, ps[i].weak * k); strong = std::max(strong, ps[i].strong * k);
  }
}
} // namespace azr
