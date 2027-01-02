#pragma once
#include "AzrHudCore.h"
#include <algorithm>
#include <cmath>
#include <random>

/** 核爆後的電磁干擾：抬頭顯示左右撕開、滾動、斷訊、變暗（搬自 src/ui/CombatHUD.ts empGlitch，數字相同）。
 *  網頁版是把畫好的整張圖切成 80 條橫條各自平移；這裡直接搬動每一條線的點和每一個字，不多畫全螢幕的圖。
 *  因此：一個字整個一起移，不會從中間切開；雜訊顆粒換成同樣平均濃度的變淡；紅、藍殘影只有線有。 */
namespace azr {
class HudGlitch {
public:
  void Reset() { tears.clear(); next = 0; loss = {}; }
  /** k0：干擾強度 0～1；t：秒；w、h：抬頭顯示的大小 */
  void Apply(HudList& L, double k0, double t, double dt, double w, double h)
  {
    if (k0 < .01) { Reset(); return; }
    W = w; H = h; T = t; k = std::min(1.0, k0 * 3); m = std::max(1.0, k0 * 3); s = w / 1280; Plan(std::min(dt, .1));
    for (HudLayer& Y : L.layers)      // 先照框切好再歪，框放寬：不然歪出去的那一截會被原本方方的框切掉
    {
      Box = &Y; Bend(Y.list); Y.x0 -= W; Y.x1 += W; Y.y0 -= H; Y.y1 += H;
    }
    Box = nullptr; for (HudLayer& Y : L.over) Bend(Y.list); Bend(L);
    const double Edge = bandY + bandH * .55; if (Edge > 0 && Edge < H) { HudLine B; B.pts = {{0, Edge}, {W, Edge}}; B.col = HudColor::White; B.width = std::max(1.0, 1.5 * s); B.alpha = .1 + .3 * k; B.plain = true; L.lines.push_back(std::move(B)); }
  }

private:
  struct Tear { double y, h, dx, t0, dur; bool cut; };
  struct Drop { bool on = false; double t0 = 0, dur = 1, roll = 0, slant = 0; };
  std::vector<Tear> tears; Drop loss; double next = 0, W = 1920, H = 1080, T = 0, k = 0, m = 1, s = 1, bandY = 0, bandH = 1, lost = 0, vy = 0, slant = 0, ghost = 0, dim = 1;
  const HudLayer* Box = nullptr;
  bool Out4(double x, double y) const { return Box && (x < Box->x0 || x > Box->x1 || y < Box->y0 || y > Box->y1); }
  /** 線段留框裡的那一截；整段在外面傳回 false */
  bool Clip(std::pair<double, double>& a, std::pair<double, double>& b) const
  {
    double t0 = 0, t1 = 1; const double dx = b.first - a.first, dy = b.second - a.second;
    const double P[4] = {-dx, dx, -dy, dy}, Q[4] = {a.first - Box->x0, Box->x1 - a.first, a.second - Box->y0, Box->y1 - a.second};
    for (int i = 0; i < 4; i++) { if (P[i] == 0) { if (Q[i] < 0) return false; continue; } const double t = Q[i] / P[i]; if (P[i] < 0) t0 = std::max(t0, t); else t1 = std::min(t1, t); }
    if (t0 > t1) return false; const auto o = a;
    if (t0 > 0) a = {o.first + dx * t0, o.second + dy * t0};
    if (t1 < 1) b = {o.first + dx * t1, o.second + dy * t1};
    return true;
  }
  std::mt19937 rng{20241228};
  double R() { return std::uniform_real_distribution<double>(0, 1)(rng); }

  void Plan(double dt)
  {
    if ((next -= dt) <= 0)
    {
      next = (.12 + R() * 1.5) * (1.25 - k);
      if (k > .12)
      {
        if (!loss.on && R() < .1 + .55 * k * k) { loss.on = true; loss.t0 = T; loss.dur = .14 + R() * (.2 + .5 * k); const double Side = R() < .5 ? -1 : 1; loss.roll = Side * (.04 + R() * .22 * k); loss.slant = (R() - .5) * 2; }
        for (int i = 0, n = 1 + int(R() * (1 + 3 * k)); i < n && tears.size() < 8; i++) { Tear C; C.y = R() * H; C.h = (6 + R() * 70 * k) * s; C.dx = (R() - .5) * 2 * (20 + 150 * k) * s; C.t0 = T; C.dur = .06 + R() * .26; C.cut = R() < .35 * k; tears.push_back(C); }
      }
    }
    tears.erase(std::remove_if(tears.begin(), tears.end(), [&](const Tear& C) { return T - C.t0 > C.dur; }), tears.end());
    double flash = 0; lost = vy = slant = 0;      // 失去同步：0 → 1 → 0，最後一小段閃一下
    if (loss.on)
    {
      const double u = (T - loss.t0) / loss.dur;
      if (u >= 1.35) loss.on = false;
      else if (u >= 1) flash = 1 - (u - 1) / .35;
      else { lost = std::pow(std::max(0.0, std::sin(3.14159265 * std::min(1.0, u * 1.15))), .6); vy = loss.roll * H * u * u; slant = loss.slant * (60 + 200 * k) * s * lost; }
    }
    bandY = (std::fmod(T * (.16 + .2 * k), 1.35) - .17) * H; bandH = (.07 + .09 * k) * H;
    ghost = k > .1 ? (3 + 16 * k + 30 * lost) * s * m * (.65 + .35 * std::sin(T * 5.3)) : 0;
    const double Breathe = .5 + .5 * std::sin(T * 11.3) * std::sin(T * 3.7), Grain = .264 * std::min(.9, .2 + .75 * k + .6 * lost);      // .264＝網頁版掃描線加顆粒那張圖的平均濃度
    dim = std::max(.05, (1 - .45 * k * Breathe) * (1 - .85 * lost)) * (1 - Grain) * (1 + .9 * flash);
  }
  /** 這個高度往右移多少；cut＝這一條斷訊 */
  double Row(double y, bool& cut) const
  {
    const double v = y / H, q = (y - bandY) / bandH;
    double d = (std::sin(T * 1.7 + 1.3) * std::sin(T * .63) + .5 * std::sin(T * 4.1)) * 5 * k * s + (1.5 + 13 * k * k) * s * std::sin(v * 9 + T * 6.3) * std::sin(v * 3.1 - T * 2.2) + (.4 + 2.6 * k) * s * std::sin(v * 140 + T * 31);
    if (q > -1 && q < 1) d += (1 - q * q) * (1 - q * q) * (26 + 90 * k) * k * s * std::sin(T * 9 + q * 2.4);
    for (const Tear& C : tears) if (y >= C.y && y < C.y + C.h) { if (C.cut && m > 1) { cut = true; return 0; } d += C.dx * (.4 + .6 * (1 - (T - C.t0) / C.dur)); }
    return (d + slant * (v - .5)) * m;
  }
  double Fade(double y) const { const double q = std::abs(y - bandY) / bandH; return std::min(1.0, dim * (q < 1 ? 1 - (.25 + .5 * k) * (1 - q) : 1)); }
  double Roll(double y) const { const double Y = y + vy; return Y >= H ? -H + vy : Y < 0 ? H + vy : vy; }

  void Bend(HudList& L)
  {
    std::vector<HudLine> Out; Out.reserve(L.lines.size() * 2); const double Step = H / 80;
    for (HudLine& A : L.lines)
    {
      if (A.pts.empty()) continue; if (A.close && A.pts.size() > 2) A.pts.push_back(A.pts[0]); A.close = false; double y0 = 0; for (const auto& Q : A.pts) y0 += Q.second; y0 /= double(A.pts.size());
      const double Up = Roll(y0); A.alpha *= Fade(y0); HudLine B = A; B.pts.clear();
      const auto Put = [&](double x, double y) { bool Cut = false; const double d = Row(y, Cut); if (Cut) { if (B.pts.size() > 1) Out.push_back(B); B.pts.clear(); } else B.pts.push_back({x + d, y + Up}); };
      if (!Out4(A.pts[0].first, A.pts[0].second)) Put(A.pts[0].first, A.pts[0].second);
      for (size_t i = 1; i < A.pts.size(); i++)      // 直的長線切短，才會跟著橫條歪
      {
        auto a = A.pts[i - 1], b = A.pts[i];      // 有框就先切到框裡
        if (Box && !Clip(a, b)) { if (B.pts.size() > 1) Out.push_back(B); B.pts.clear(); continue; }
        if (Box && a != A.pts[i - 1]) { if (B.pts.size() > 1) Out.push_back(B); B.pts.clear(); Put(a.first, a.second); }
        const int n = std::clamp(int(std::abs(b.second - a.second) / Step), 1, 40);
        for (int j = 1; j <= n; j++) { const double u = double(j) / n; Put(a.first + (b.first - a.first) * u, a.second + (b.second - a.second) * u); }
      }
      if (B.pts.size() > 1) Out.push_back(std::move(B));
    }
    if (ghost > 0)      // 紅、藍殘影：左右各一份，沒有光暈
    {
      const size_t N = Out.size(); const double A = std::min(.3, .1 + .22 * k);
      for (size_t i = 0; i < N; i++) for (const double S : {-1.0, 1.0}) { HudLine G = Out[i]; for (auto& Q : G.pts) Q.first += S * ghost; G.col = S < 0 ? HudColor::Tgt : HudColor::Friend; G.alpha = std::min(1.0, A * dim); G.plain = true; Out.push_back(std::move(G)); }
    }
    L.lines = std::move(Out);
    L.texts.erase(std::remove_if(L.texts.begin(), L.texts.end(), [&](HudText& A) { bool Cut = false; Cut |= Out4(A.x, A.y); const double d = Row(A.y, Cut); A.alpha *= Fade(A.y); A.x += d; A.y += Roll(A.y); return Cut; }), L.texts.end());
    for (size_t i = L.fills.size(); i-- > 0;)      // 高的底色（雷達那塊）也要切成一條一條，不然線歪了底還是方的
    {
      const HudFill& A = L.fills[i]; if (A.h < Step * 3) continue;
      HudQuad Q; Q.p[0] = Q.p[6] = A.x; Q.p[2] = Q.p[4] = A.x + A.w; Q.p[1] = Q.p[3] = A.y; Q.p[5] = Q.p[7] = A.y + A.h; Q.a[0] = Q.a[1] = A.alpha; Q.col = A.col; L.quads.insert(L.quads.begin(), Q); L.fills.erase(L.fills.begin() + long(i));
    }
    L.fills.erase(std::remove_if(L.fills.begin(), L.fills.end(), [&](HudFill& A) { bool Cut = false; const double c = A.y + A.h / 2, d = Row(c, Cut); A.alpha *= Fade(c); A.x += d; A.y += Roll(c); return Cut; }), L.fills.end());
    std::vector<HudQuad> Cut; Cut.reserve(L.quads.size() * 8);
    for (const HudQuad& A : L.quads)      // 塗滿的面切成一條一條，各自平移
    {
      const double h = std::max(A.p[7] - A.p[1], A.p[5] - A.p[3]); const int n = std::clamp(int(std::ceil(h / Step)), 1, 80); const double B[2] = {A.b[0] < 0 ? A.a[0] : A.b[0], A.b[0] < 0 ? A.a[1] : A.b[1]};
      for (int i = 0; i < n; i++)
      {
        const double u = double(i) / n, v = double(i + 1) / n; HudQuad Q = A; const auto Mix = [](double x, double y, double g) { return x + (y - x) * g; };
        for (int j = 0; j < 2; j++) { Q.p[j] = Mix(A.p[j], A.p[6 + j], u); Q.p[2 + j] = Mix(A.p[2 + j], A.p[4 + j], u); Q.p[6 + j] = Mix(A.p[j], A.p[6 + j], v); Q.p[4 + j] = Mix(A.p[2 + j], A.p[4 + j], v); }
        if (Box) for (int j = 0; j < 4; j++) { Q.p[j * 2] = std::clamp(Q.p[j * 2], Box->x0, Box->x1); Q.p[j * 2 + 1] = std::clamp(Q.p[j * 2 + 1], Box->y0, Box->y1); }
        const double c = (Q.p[1] + Q.p[5]) / 2, f = Fade(c), Up = Roll(c); bool Gone = false; const double d = Row(c, Gone); if (Gone) continue;
        for (int j = 0; j < 4; j++) { Q.p[j * 2] += d; Q.p[j * 2 + 1] += Up; }
        for (int j = 0; j < 2; j++) { Q.a[j] = Mix(A.a[j], B[j], u) * f; Q.b[j] = Mix(A.a[j], B[j], v) * f; }
        Cut.push_back(Q);
      }
    }
    L.quads = std::move(Cut);
  }
};
}  // namespace azr
