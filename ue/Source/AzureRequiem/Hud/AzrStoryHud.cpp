// 抬頭顯示的無線電字幕、頭像、戰況訊息、任務目標，和演出（動畫）的畫面：移植自 src/ui/CombatHUD.ts 的 drawLog、drawPortrait、wrap、drawCine（數字照網頁版，不在這裡調）
//   沒有搬：手機版的位置
#include "AzrCombatHudCore.h"
#include "AzrHudPaint.h"
#include "../Sim/AzrRadio.h"
#include "../Game/AzrCineCore.h"

namespace azr {
using namespace hud;
namespace {
using U32 = std::u32string;
U32 Wide(const std::string& s) {
  U32 o; for (size_t i = 0; i < s.size();) { const unsigned char c = (unsigned char)s[i]; const int n = c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4; char32_t v = n == 1 ? c : c & (0xFF >> (n + 1)); for (int j = 1; j < n && i + size_t(j) < s.size(); j++) v = (v << 6) | ((unsigned char)s[i + size_t(j)] & 0x3F); o.push_back(v); i += size_t(n); } return o;
}
std::string Narrow(const U32& s) {
  std::string o; for (const char32_t c : s) { if (c < 0x80) o += char(c); else if (c < 0x800) { o += char(0xC0 | c >> 6); o += char(0x80 | (c & 63)); } else if (c < 0x10000) { o += char(0xE0 | c >> 12); o += char(0x80 | (c >> 6 & 63)); o += char(0x80 | (c & 63)); } else { o += char(0xF0 | c >> 18); o += char(0x80 | (c >> 12 & 63)); o += char(0x80 | (c >> 6 & 63)); o += char(0x80 | (c & 63)); } } return o;
}
/** 字寬：Share Tech Mono 每個字 .54 倍字級，中文和全形一倍 */
double Width(const U32& s, double px) { double w = 0; for (const char32_t c : s) w += c >= 0x2E80 ? 1 : .54; return w * px; }
/** 太長就換行，各行差不多長；標點不放行首 */
std::vector<std::string> Wrap(const std::string& text, double px, double maxW) {
  const U32 T = Wide(text); if (Width(T, px) <= maxW) return {text};
  bool cjk = T.find(U' ') == U32::npos; for (const char32_t c : T) cjk |= c >= 0x4E00 && c <= 0x9FFF;
  std::vector<U32> tok; if (cjk) for (const char32_t c : T) tok.push_back(U32(1, c)); else { U32 cur; for (const char32_t c : T) if (c == U' ') { tok.push_back(cur); cur.clear(); } else cur += c; tok.push_back(cur); }
  const U32 sep = cjk ? U32() : U32(U" "); static const U32 noStart = U"，。、！？：；」』）》,.!?:;)]…—";
  auto greedy = [&](double W) { std::vector<U32> l; U32 cur; for (const U32& t : tok) { const U32 nx = cur.empty() ? t : cur + sep + t; if (!cur.empty() && Width(nx, px) > W && !(cjk && noStart.find(t[0]) != U32::npos)) { l.push_back(cur); cur = t; } else cur = nx; } if (!cur.empty()) l.push_back(cur); return l; };
  std::vector<U32> best = greedy(maxW); const size_t n = best.size();
  if (n > 1) { double lo = Width(T, px) / double(n) * .9, hi = maxW; for (int i = 0; i < 14 && hi - lo > 1; i++) { const double mid = (lo + hi) / 2; auto l = greedy(mid); if (l.size() <= n) { best = std::move(l); hi = mid; } else lo = mid; } }
  std::vector<std::string> o; for (const U32& l : best) o.push_back(Narrow(l)); return o;
}
bool Foe(const std::string& w) { return w == "TY" || w == "CB" || w == "LG" || w == "FC"; }
const char* Face(const std::string& w) { for (const char* n : {"J2", "J3", "J4", "TY", "CB", "LG", "RV"}) if (w == n) return n; return nullptr; }
double Frac(double v) { return v - std::floor(v); }
struct Badge { const char *key, *logo, *title; double logoAsp, titleAsp; HudColor line, text; };      // 寬÷高照圖檔
constexpr Badge kBadge[] = {{"lumen", "lumen_logo", "lumen_title", 1, 427. / 109, HudColor::Gold, HudColor::CineLumen}, {"cerberus", "cerberus_logo", "cerberus_title", 512. / 587, 607. / 120, HudColor::Red, HudColor::CineCerb}, {"anzu", "anzu_logo", "anzu_title", 512. / 538, 339. / 118, HudColor::Steel, HudColor::CineAnzu}};
} // namespace

void CombatHud::Objective(const std::string& en, const std::string& zh, double now) { if (en != obj) { obj = en; objAt = now; } Toast(en + "｜" + zh, 7); }

/** 頭像：切成 44 條左右微微擺動，偶爾一條干擾帶掃過，疊雜訊和掃描線。G＝干擾幾倍，平常 1、訊號很差 5 以上 */
void CombatHud::Portrait(Painter& p, const std::string& who, double px, double py, double sz, double G) {
  const char* name = Face(who); if (!name) return; const double t = clock, k = p.k; constexpr int N = 44;
  const double sweep = Frac(t / 4.2) * 1.3 - .15, burst = G > 1 ? (Frac(t * 7.3) < .35 ? 1 : 0) : std::fmod(t, 6.1) < .15 ? 1 : 0;
  for (int i = 0; i < N; i++) {
    const double y = double(i) / N, in = std::max(0., 1 - std::abs(y - sweep) / .05), dx = (std::sin(t * 1.9 + i * .37) * .7 + in * std::sin(t * 47 + i * 2.1) * 2.6 + burst * std::sin(t * 90 + i * 5.3) * 3.2) * k * G, u = Lim(dx / sz, -1, 1);
    HudImage q; q.name = name; q.x = px + std::max(0., dx); q.w = sz - std::abs(u) * sz; q.y = py + sz * i / N; q.h = sz / N; q.u0 = std::max(0., -u); q.u1 = 1 - std::max(0., u); q.v0 = y; q.v1 = double(i + 1) / N; q.alpha = .75; p.out.images.push_back(q);
  }
  static const char* const kNoise[] = {"noise0", "noise1", "noise2", "noise3"}; const long tick = long(std::floor(t / .06));
  HudImage z; z.name = kNoise[tick % 4]; z.x = px; z.y = py; z.w = z.h = sz; z.u0 = (tick * 37 % 48) / 96.; z.v0 = (tick * 23 % 48) / 96.; z.u1 = z.u0 + .5; z.v1 = z.v0 + .5; z.alpha = std::min(.8, (.05 + burst * .05) * G); p.out.images.push_back(z);
  auto box = [&](double y0, double y1, double a0, double a1, HudColor c) { y0 = Lim(y0, py, py + sz); y1 = Lim(y1, py, py + sz); if (y1 > y0) p.out.quads.push_back({{px, y0, px + sz, y0, px + sz, y1, px, y1}, {a0, a0}, c, {a1, a1}}); };
  if (G > 1 && Frac(t * 11) < .12) box(py, py + sz, .55, .55, HudColor::Black);      // 偶爾整個畫面斷訊一下
  const double b = std::min(.5, .07 * G), m = py + sweep * sz; box(m - .05 * sz, m, 0, b, HudColor::List); box(m, m + .05 * sz, b, 0, HudColor::List);
  for (double y = py; y < py + sz; y += 3 * k) box(y, y + std::max(1., k), .1, .1, HudColor::Black);
}

void CombatHud::Log(Painter& p, sim::Sim& sim, sim::Radio* radio, double portraitY, double emp) {
  const double k = p.k, cx = p.v.w / 2; double y = (sim.s2 && !sim.freeFlight && sim.s2->revealed && sim.s2->stage != "end" ? 82 : 58) * k; const auto cur = radio ? radio->current : std::nullopt;      // ANZU 的耐久條出現時，字幕往下讓
  if (const auto pc = radio ? radio->portraitCue() : std::nullopt; pc && Face(pc->who) && !(sim.cine() && sim.time - sim.cine()->t0 < azrcine::FaceFrom(sim.cine()->name))) {
    const bool foe = Foe(pc->who); const HudColor col = foe ? HudColor::Foe : HudColor::Hud; const double sz = 264 * k, px = p.v.w - 95 * k - sz, py = portraitY >= 0 ? portraitY : 92 * k, q = 21 * k;
    Portrait(p, pc->who, px, py, sz, pc->glitch || emp > .2 ? 5 + 6 * emp : 1); p.Box(px, py, sz, sz, col, 2.4);
    for (const int sx : {0, 1}) for (const int sy : {0, 1}) p.Line({px + sx * sz + (sx ? -q : q), py + sy * sz, px + sx * sz, py + sy * sz, px + sx * sz, py + sy * sz + (sy ? -q : q)}, HudColor::White, 2.4);
    p.Text(pc->name, px + sz / 2, py + sz + 25 * k, 33, col, 0);
  }
  if (cur) {
    const HudColor col = Foe(cur->who) ? HudColor::Foe : cur->who == "WN" ? HudColor::Warn : HudColor::Friend; p.Text(cur->name, cx, y, 28, col, 0);
    const double maxW = p.v.w * .46, e = double(Rounded(26 * k)); const auto en = Wrap(cur->en, e, maxW), zh = cur->zh.empty() ? std::vector<std::string>() : Wrap(cur->zh, double(Rounded(21 * k)), maxW); y += 35 * k;
    for (size_t i = 0; i < en.size(); i++) {
      p.Text(en[i], cx, y, 26, HudColor::White, 0); const double w = Width(Wide(en[i]), e); if (i == 0) p.Text("<<", cx - w / 2 - 12 * k, y, 26, col, 1); if (i + 1 == en.size()) p.Text(">>", cx + w / 2 + 12 * k, y, 26, col, -1); y += 30 * k;
    }
    for (const std::string& l : zh) { p.Text(l, cx, y, 21, HudColor::Soft, 0); y += 26 * k; }
    y += 6 * k;
  } else y = 93 * k;
  logBottom = y; const sim::LogEntry* l = nullptr; for (auto i = sim.log.rbegin(); i != sim.log.rend() && sim.time - i->t < 4.5; ++i) if (i->kind != "radio") { l = &*i; break; }
  if (!l) return; const double at = std::max(y, (cur ? 160 : 93) * k); logBottom = at + 26 * k; p.alpha = Lim((4.5 - (sim.time - l->t)) / .8, 0, 1); p.Text(l->text, cx, at, 23, l->kind == "warn" ? HudColor::Warn : HudColor::Hud, 0); p.alpha = 1;
}

void CombatHud::Story(HudList& out, sim::Sim& sim, sim::Radio* radio, const HudView& view, double emp) {
  Painter p{out, view, view.h / 1080}; Log(p, sim, radio, -1, emp);
  if (!obj.empty()) p.Text("OBJ: " + obj, 97 * p.k, 196 * p.k, 19, sim.time - objAt < 7 ? HudColor::Hud : HudColor::Dim, -1);
}

void CombatHud::Cine(HudList& out, sim::Sim& sim, sim::Radio* radio, const HudView& view, double emp, double dt) {
  out.Clear(); out.cine = true; if (!sim.cine()) return; const auto& c = *sim.cine(); Painter p{out, view, view.h / 1080}; const double k = p.k, W = view.w, H = view.h, u = sim.time - c.t0; clock += dt;
  // 黑邊上下各 20%，字幕長的時候上面那條慢慢加高
  const azrcine::CardTime card = azrcine::Card(c.name); const double ap = Lim(u / .5, 0, 1) * (card.bars > 0 ? 1 - Lim((u - card.bars) / .6, 0, 1) : 1), base = H * .2, want = std::max(base, logBottom + 22 * k); cineTop = u < .05 ? want : cineTop + (want - cineTop) * std::min(1., dt * 6); const double top = cineTop * ap;
  p.Fill(0, 0, W, top, HudColor::Black); p.Fill(0, H - base * ap, W, base * ap, HudColor::Black); Log(p, sim, radio, top + 24 * k, emp);
  const Badge* B = nullptr; for (const Badge& b : kBadge) if (c.logo == b.key) B = &b; // 名稱卡的位置、大小照舊；什麼時候出來看 azrcine::Card
  const double cu = u - card.in, a = Lim((cu - .1) / .6, 0, 1) * (card.out > 0 ? 1 - Lim((u - card.out) / .4, 0, 1) : 1); if (a <= 0 || (!B && c.title.empty())) return;
  const double sz = 300 * k, yB = H - base - 28 * k + (1 - a) * 14 * k; double x = 70 * k; auto image = [&](const char* n, double ix, double iy, double iw, double ih) { HudImage q; q.name = n; q.x = ix; q.y = iy; q.w = iw; q.h = ih; q.alpha = a; out.images.push_back(q); };
  if (B) { image(B->logo, x, yB - sz, sz * B->logoAsp, sz); x += sz * B->logoAsp + 44 * k; }
  const double room = W - 40 * k - x, s1 = 36 * k, s2 = 26 * k; const std::string sub0 = c.sub.size() > 0 ? c.sub[0] : "", sub1 = c.sub.size() > 1 ? c.sub[1] : "";
  double ty = yB - sz / 2 - (120 * k + (sub0.empty() ? 0 : s1 * 1.5) + (sub1.empty() ? 0 : s2 * 1.6) + 16 * k) / 2 + 60 * k; p.alpha = a;
  if (B) { double th = 132 * k, tw = th * B->titleAsp; if (tw > room) { th *= room / tw; tw = room; } image(B->title, x - th * .04, ty - th * .55, tw, th); p.Fill(x, ty + th * .5, tw * .92 * Lim((cu - .3) / .7, 0, 1), std::max(2., 4 * k), B->line); ty += th / 2 + 16 * k; }
  else { p.Text(c.title, x, ty, 120, HudColor::White, -1); out.texts.back().serif = true; ty += 76 * k; }
  p.alpha = a * Lim((cu - .5) / .6, 0, 1); if (p.alpha <= 0 || (sub0.empty() && sub1.empty())) return;      // 介紹在名稱之後才淡入
  // 字的寬度用平均值估（粗襯線字大約 .56 倍字級，加字距）：只用在後面那條淡出的深色底要多長
  auto wide = [&](const std::string& s, double px, double sp) { double w = 0; for (const char32_t ch : Wide(s)) w += (ch >= 0x2E80 ? 1 : .56) * px + sp; return w; };
  const double w0 = std::max(wide(sub0, s1, 4 * k), wide(sub1, s2, 3 * k)), bx = x - 28 * k, bw = std::min(W - bx, w0 + 188 * k), pad = 14 * k, by = ty + 4 * k - pad * .4, bh = (sub0.empty() ? 0 : s1 * 1.5) + (sub1.empty() ? 0 : s2 * 1.6) + pad * 1.4;
  constexpr double St[][2] = {{0, 0}, {.06, .62}, {.75, .5}, {1, 0}}; for (int i = 0; i < 3; i++) { const double l = bx + bw * St[i][0], r = bx + bw * St[i + 1][0]; out.quads.push_back({{l, by, r, by, r, by + bh, l, by + bh}, {St[i][1] * p.alpha, St[i + 1][1] * p.alpha}, HudColor::CineBack}); }
  auto say = [&](const std::string& s, double px, double sp, double lead, HudColor col) { if (s.empty()) return; const double w = wide(s, px * k, sp * k), q = w > room ? px * room / w : px; ty += q * k * lead; p.Text(s, x, ty, q, col, -1); out.texts.back().serif = true; ty += q * k * .75; };
  say(sub0, 36, 4, .75, B ? B->text : HudColor::White); say(sub1, 26, 3, .8, HudColor::CineSub);
}

} // namespace azr
