#include "AzrSticks.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>

namespace azr {
namespace {
double Clamp(double v, double a, double b) { return v < a ? a : v > b ? b : v; }
double Big(double a, double b) { return std::fabs(b) > std::fabs(a) ? b : a; }
const StickState* Find(const std::vector<StickState>& v, const std::string& id) { for (const StickState& d : v) if (d.id == id) return &d; return nullptr; }
bool Sony(const StickState& d) { return d.vid == 0x054C; }
}

std::string BindToText(const StickBind& b) { return !b.Set() ? "" : b.dev + (b.axis >= 0 ? "|a|" + std::to_string(b.axis) + "|" + std::to_string(b.sign) : "|b|" + std::to_string(b.button) + "|1"); }
StickBind BindFromText(const std::string& s)
{
  StickBind b; const size_t c = s.rfind('|'), n = c == std::string::npos || !c ? c : s.rfind('|', c - 1), k = n == std::string::npos || !n ? n : s.rfind('|', n - 1);
  if (c == std::string::npos || n == std::string::npos || k == std::string::npos || n != k + 2) return b;
  const int i = std::atoi(s.substr(n + 1, c - n - 1).c_str()); b.dev = s.substr(0, k); b.sign = std::atoi(s.c_str() + c + 1) < 0 ? -1 : 1;
  if (s[k + 1] == 'a' && i >= 0 && i < 8) b.axis = i; else if (s[k + 1] == 'b' && i >= 0 && i < 128) b.button = i;
  return b;
}

PadBind DefaultPad(PadAct a)
{
  static const int Btn[PA_Count] = {0, 0, 0, 0, 7, 6, 4, 5, 3, 2, 0, 1, 17, 8, 11, 10, 12, 13, 14, 15, 9}, Axis[4] = {1, 0, 2, 3};
  PadBind b; if (a < PA_Throttle) { b.button = false; b.i = Axis[a]; } else b.i = Btn[a]; return b;
}
double ReadPad(const StickState& d, const PadBind& b)
{
  if (b.button) return b.i < 0 || b.i >= d.buttons ? 0 : b.i == 6 && d.l2 > 0 ? d.l2 : b.i == 7 && d.r2 > 0 ? d.r2 : d.btn[b.i] ? 1 : 0;
  const double v = b.i >= 0 && b.i < 8 ? d.ax[b.i] : 0; return b.full ? Clamp((v + 1) / 2, 0, 1) : v * b.s;
}

bool StickMapper::Moved(const StickState& d, int a)
{
  for (Rest& r : rests) if (r.id == d.id) { if (!r.moved[a] && std::fabs(d.ax[a] - r.first[a]) > 0.15) r.moved[a] = true; return r.moved[a]; }
  Rest r; r.id = d.id; r.first = d.ax; rests.push_back(r); return false;
}

StickOut StickMapper::Map(const std::vector<StickState>& devs)
{
  StickOut o; auto Is = [this](int a) { return binds[a].Set(); };
  // 油門推桿是停在哪就是哪：中間 10% 維持速度，往前加速、往後減速【提案】
  auto Lever = [&o](double v) { if (v > 0.1) o.throttle = std::max(o.throttle, (v - 0.1) / 0.9); else if (v < -0.1) o.brake = std::max(o.brake, (-v - 0.1) / 0.9); };
  for (const StickState& d : devs)
  {
    auto B = [&d](int i) { return i < d.buttons && d.btn[i]; };
    if (d.kind == StickKind::Pad)      // 手把：按鍵照網頁版 README 的表
    {
      auto R = [&](PadAct a) { return ReadPad(d, pad[a]); }; auto P = [&](PadAct a) { return R(a) > 0.5; };
      if (!Is(SA_Roll)) o.roll = Big(o.roll, R(PA_Roll));
      if (!Is(SA_Pitch)) o.pitch = Big(o.pitch, R(PA_Pitch));
      o.lookX = Big(o.lookX, R(PA_LookX)); o.lookY = Big(o.lookY, R(PA_LookY));
      if (!Is(SA_Throttle)) { o.throttle = std::max(o.throttle, R(PA_Throttle)); o.brake = std::max(o.brake, R(PA_Brake)); }
      if (!Is(SA_Yaw)) { o.l1 |= P(PA_YawL); o.r1 |= P(PA_YawR); }
      if (!Is(SA_View)) o.view |= P(PA_View);
      o.l3 |= P(PA_L3);
      o.gun |= P(PA_Gun); o.fire |= P(PA_Fire); o.target |= P(PA_Target); o.weapon |= P(PA_Weapon);
      o.radar |= P(PA_Radar); if (!Is(SA_Respawn)) o.respawn |= P(PA_RadarAlt);      // 雷達＝觸控板按下（同網頁版）。Create：網頁也是雷達，這裡已經是換地方重飛，不動【提案】
      o.pause |= P(PA_Pause); o.povX = P(PA_DRight) ? 1 : P(PA_DLeft) ? -1 : o.povX; o.povY = P(PA_DUp) ? 1 : P(PA_DDown) ? -1 : o.povY;
    }
    else if (d.kind == StickKind::Joystick)      // 飛行搖桿：X 滾轉、Y 俯仰、Rz 扭轉＝方向舵；油門先找滑桿，再找 Z
    {
      if (!Is(SA_Roll)) o.roll = Big(o.roll, d.ax[0]);
      if (!Is(SA_Pitch)) o.pitch = Big(o.pitch, d.ax[1]);
      if (!Is(SA_Yaw) && d.has[5]) o.yaw = Big(o.yaw, d.ax[5]);
      const int t = d.has[6] ? 6 : d.has[2] ? 2 : -1; if (!Is(SA_Throttle) && t >= 0 && Moved(d, t)) Lever(-d.ax[t]);      // 推到最前面讀到的是最小值
      if (!Is(SA_View)) o.view |= B(1);
      // 扳機＝機砲，其餘照一般搖桿的按鍵順序【提案】；按 B 可以自己設
      o.gun |= !Is(SA_Gun) && B(0); o.fire |= !Is(SA_Fire) && B(2); o.target |= !Is(SA_Target) && B(3); o.weapon |= !Is(SA_Weapon) && B(4); o.flare |= !Is(SA_Flare) && B(5);
    }
    // 油門座、腳舵的軸每家不同，不猜：按 B 設定
    if (d.pov >= 0 && d.kind != StickKind::Pad) { const double r = d.pov * 0.017453292519943295; o.lookX = Big(o.lookX, std::sin(r)); o.lookY = Big(o.lookY, -std::cos(r)); }
  }
  for (int a = 0; a < SA_Count; a++)
  {
    const StickBind& b = binds[a]; const StickState* d = b.Set() ? Find(devs, b.dev) : nullptr; if (!d) continue;
    const double v = b.axis >= 0 ? d->ax[b.axis] * b.sign : 0; const bool p = b.button >= 0 ? d->btn[b.button] : v > 0.5;
    if (a == SA_Roll) o.roll = Big(o.roll, v); else if (a == SA_Pitch) o.pitch = Big(o.pitch, v); else if (a == SA_Yaw) o.yaw = Big(o.yaw, v);
    else if (a == SA_Throttle) { if (b.button >= 0) o.throttle = std::max(o.throttle, p ? 1.0 : 0.0); else if (Moved(*d, b.axis)) Lever(v); }
    else { bool* const To[] = {&o.view, &o.respawn, &o.gun, &o.fire, &o.target, &o.weapon, &o.flare}; *To[a - SA_View] |= p; }
  }
  o.pitch = Clamp(o.pitch, -1, 1); o.roll = Clamp(o.roll, -1, 1); o.yaw = Clamp(o.yaw, -1, 1); return o;
}

const char* StickWizard::Ask(int a)
{
  static const char* T[SA_Count] = {"把搖桿往右壓到底", "把搖桿往後拉到底（機頭往上）", "踩右舵，或把搖桿往右扭到底", "把油門往前推到底", "按一個鍵當「換鏡頭」", "按一個鍵當「換地方重飛」", "按一個鍵當「機砲」", "按一個鍵當「發射飛彈」", "按一個鍵當「切換目標」", "按一個鍵當「切換兵裝」", "按一個鍵當「熱焰彈」"};
  return a >= 0 && a < SA_Count ? T[a] : "";
}
void StickWizard::Begin(const std::vector<StickState>& devs, const StickBinds& now) { result = now; step = 0; hold = 0; waitRelease = false; base = devs; }
bool StickWizard::Next(const std::vector<StickState>& devs) { step++; hold = 0; waitRelease = true; base = devs; if (step < SA_Count) return false; step = -1; return true; }
bool StickWizard::Skip(const std::vector<StickState>& devs) { if (step < 0) return false; result[step] = StickBind(); return Next(devs); }

bool StickWizard::Update(const std::vector<StickState>& devs, double dt)
{
  if (step < 0) return false;
  if (waitRelease)      // 等上一個動作放開，再記一次每根軸停在哪裡
  {
    double move = 0; bool any = false; hold += dt;
    for (const StickState& d : devs) { if (const StickState* b = Find(base, d.id)) for (int i = 0; i < 8; i++) move = std::max(move, std::fabs(d.ax[i] - b->ax[i])); for (int i = 0; i < d.buttons; i++) any |= d.btn[i]; }
    if (move > 0.03 || any) hold = 0;
    base = devs; if (hold > 0.5) { waitRelease = false; hold = 0; }      // 0.5 秒沒動＝已經放開（油門推桿會停在推到的地方）
    return false;
  }
  for (const StickState& d : devs)
  {
    const StickState* b = Find(base, d.id); if (!b) { base.push_back(d); continue; }
    if (step >= SA_View) { for (int i = 0; i < d.buttons; i++) if (d.btn[i] && !b->btn[i]) { result[step] = {d.id, -1, 1, i}; return Next(devs); } continue; }
    int k = -1; double m = 0.6; for (int i = 0; i < 8; i++) if (d.has[i] && std::fabs(d.ax[i] - b->ax[i]) > m) { m = std::fabs(d.ax[i] - b->ax[i]); k = i; }
    if (k < 0) continue;
    bool used = false; for (int a = 0; a < step; a++) used |= result[a].dev == d.id && result[a].axis == k;
    if (used) continue;
    if ((hold += dt) < 0.15) return false;      // 停一下才算，避免抖動
    result[step] = {d.id, k, d.ax[k] > b->ax[k] ? 1 : -1, -1}; return Next(devs);
  }
  return false;
}

StickState ToStandard(const StickState& r, bool seen)
{
  StickState d = r; d.standard = true; d.kind = StickKind::Pad; d.ax = {}; d.has = {1, 1, 1, 1}; d.btn = {}; d.buttons = 18; d.pov = -1;
  d.ax[0] = r.ax[0]; d.ax[1] = r.ax[1]; d.ax[2] = r.has[2] ? r.ax[2] : 0; d.ax[3] = r.has[5] ? r.ax[5] : 0;
  static const int From[14] = {1, 2, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11, -1, -1};      // PS 與多數 DirectInput 手把：□ × ○ △ L1 R1 L2 R2 Create Options L3 R3 PS 觸控板
  for (int i = 0; i < 12; i++) d.btn[i] = From[i] < r.buttons && r.btn[From[i]];
  d.btn[16] = r.buttons > 12 && r.btn[12]; d.btn[17] = r.buttons > 13 && r.btn[13];
  if (r.pov >= 0) { const int h = ((r.pov + 22) / 45) & 7; d.btn[12] = h == 7 || h <= 1; d.btn[15] = h >= 1 && h <= 3; d.btn[13] = h >= 3 && h <= 5; d.btn[14] = h >= 5 && h <= 7; }
  const bool an = Sony(r) && r.has[3] && r.has[4] && seen;      // PS 手把的扳機有行程（Rx＝L2、Ry＝R2，放開 -1）；沒有行程的手把看按鍵
  d.l2 = an ? (r.ax[3] + 1) / 2 : d.btn[6] ? 1 : 0; d.r2 = an ? (r.ax[4] + 1) / 2 : d.btn[7] ? 1 : 0; return d;
}

std::string Describe(const StickState& d)
{
  auto N = [](double v) { char t[16]; std::snprintf(t, sizeof t, "%+.2f", v); return std::string(t); };
  std::string s = d.name + "　", k;
  if (d.standard) s += "左搖桿 " + N(d.ax[0]) + " " + N(d.ax[1]) + "　右搖桿 " + N(d.ax[2]) + " " + N(d.ax[3]) + "　L2 " + N(d.l2) + "　R2 " + N(d.r2);
  else { static const char* A[8] = {"X", "Y", "Z", "Rx", "Ry", "Rz", "滑桿1", "滑桿2"}; for (int i = 0; i < 8; i++) if (d.has[i]) s += std::string(A[i]) + " " + N(d.ax[i]) + "　"; if (d.pov >= 0) s += "苦力帽 " + std::to_string(d.pov) + "°　"; }
  static const char* K[18] = {"×", "○", "□", "△", "L1", "R1", "L2", "R2", "Create", "Options", "L3", "R3", "上", "下", "左", "右", "PS", "觸控板"};
  for (int i = 0; i < d.buttons; i++) if (d.btn[i]) k += (k.empty() ? "" : "、") + (d.standard && i < 18 ? std::string(K[i]) : std::to_string(i + 1));
  return k.empty() ? s : s + "　按著 " + k;
}
CombatPress CombatKeys::Step(const StickOut& pad, const StickOut& keys, double dt, bool live) {
  CombatPress o; StickOut d; d.gun = pad.gun || keys.gun; d.fire = pad.fire || keys.fire; d.weapon = pad.weapon || keys.weapon; d.target = pad.target || keys.target; d.flare = pad.flare || keys.flare; d.view = pad.view; d.l3 = pad.l3; d.radar = pad.radar || keys.radar; d.povX = pad.povX ? pad.povX : keys.povX; d.povY = pad.povY ? pad.povY : keys.povY;
  if (!live) { locked = true; back = 0; }
  else if (locked) { back += dt; if (back >= .35 && !(d.gun || d.fire || d.weapon || d.target || d.flare || d.view || d.l3)) locked = false; }
  if (locked) { was = d; latch = d.l3 && d.view; longPress = false; r3 = held = -1; return o; }
  o.radar = d.radar && !was.radar; if (d.povY && d.povY != was.povY) o.order = d.povY > 0 ? 'U' : 'D'; else if (d.povX && d.povX != was.povX) o.order = d.povX < 0 ? 'L' : 'R';
  if (d.l3 && d.view) { if (!latch) o.flare = latch = true; r3 = -1; }
  else {
    if (!d.l3 && !d.view) latch = false;
    if (d.view && !was.view && !latch) r3 = 0;
    if (r3 >= 0 && (r3 += dt) > .16) { o.view = true; r3 = -1; }
  }
  if (d.target) { held = held < 0 ? 0 : held + dt; if (held >= .35) longPress = true; o.track = longPress; }
  else { o.target = held >= 0 && !longPress; held = -1; longPress = false; }
  o.gun = d.gun; o.fireHeld = d.fire; o.fire = d.fire && !was.fire; o.weapon = d.weapon && !was.weapon; o.flare |= d.flare && !was.flare; was = d; return o;
}

} // namespace azr
