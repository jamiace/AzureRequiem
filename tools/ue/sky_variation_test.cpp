// 會變的天空（AzrSkyTable.h、AzrSkyVariation.h）的單元測試（純 C++）。編譯：tools/ue/run-weather-tests.sh
//   --trace  印出一天的過渡過程（每 10 遊戲分鐘一列）
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <map>
#include <set>
#include <string>

#include "Core/AzrSkyVariation.h"

using namespace azrw;
#define K(Name, Value) {P::CloudRealKit##Name, Value}

static int gFail = 0, gPass = 0;
static void Ok(const char* what, bool ok, const std::string& extra = "") {
  std::printf("%s %s%s%s\n", ok ? "PASS" : "FAIL", what, extra.empty() ? "" : "  — ", extra.c_str());
  (ok ? gPass : gFail)++;
}
static std::string Num(const char* f, double a, double b = 0, double c = 0) { char s[200]; std::snprintf(s, sizeof s, f, a, b, c); return s; }

// 四層都會出現、走向都不同的測試表（遊戲的表目前只有兩套，走不到積雲、卷雲、換 B 層的路）
static const std::vector<SkyEntry>& Hard() {
  static const std::vector<SkyEntry> t = {
    {1, "a", "a", Morning | Day, 3, {K(ACov, 0.8), K(ADir, 295), K(AOffE, 11), K(BCov, 0.3), K(BDir, 10), K(CAmt, 1.5), K(CDir, 70)}},
    {2, "b", "b", Dusk | Night, 2, {K(ACov, 0.6), K(ADir, 20), K(AKm, 87), K(BCov, 0.4), K(BDir, 140), K(BOffN, 30), K(CAmt, 0.7), K(CDir, 10), K(ARag, 1.6)}},
    {3, "c", "c", Day | Dusk, 5, {K(ACov, 0), K(ADir, 100), K(UCov, 0.6), K(UDir, 45), K(UThickM, 2400), K(BCov, 0.2), K(CAmt, 0)}},
    {4, "d", "d", Morning | Night, 1, {K(ACov, 0.5), K(UCov, 0.4), K(UDir, 200), K(UOffE, -20), K(UThickM, 900), K(BCov, 0), K(CAmt, 1), {P::PostRealDuskEV, 0.2}}},
  };
  return t;
}
static Params Start(double hour, double rate) {
  Params p = GameDefaults();
  p[P::WeatherSkyAuto] = 1;
  p[P::TimeHour] = hour;
  p[P::TimeRate] = rate;
  return p;
}

struct Watch {      // 每一格都檢查的規則
  long long frames = 0, swaps = 0, capBad = 0, patternBad = 0, bodyBad = 0, twoGone = 0;
  double worst = 0;
  std::string first;
  void See(const SkyVariation& s, const Params& a, const Params& b, double ds) {
    frames++;
    std::set<int> free;
    for (const SkyLayer& l : SkyLayers()) {
      const bool zero = a[l.cov] == 0 && b[l.cov] == 0;
      bool sw = false;
      for (P p : l.pattern) { free.insert(static_cast<int>(p)); if (a[p] != b[p]) { sw = true; if (!zero) { patternBad++; if (first.empty()) first = Desc(p).key; } } }
      swaps += sw;
      if (sw && kSkyADirShared && l.cov == P::CloudRealKitACov && a[P::CloudRealKitADir] != b[P::CloudRealKitADir] && (b[P::CloudRealKitBCov] > 0 || b[P::CloudRealKitUCov] > 0) && a[P::CloudRealKitARag] > 0) { patternBad++; if (first.empty()) first = "ARag"; }
      if (a[l.cov] == 0) for (P p : l.body) free.insert(static_cast<int>(p));      // 上一格看不到這一層
    }
    if (a[P::CloudRealKitUCov] > 0.011 && b[P::CloudRealKitUCov] == 0) bodyBad++;
    if ((a[P::CloudRealKitUCov] > 0) != (b[P::CloudRealKitUCov] > 0) && b[P::CloudRealKitUThickM] > kSkyMinUThickM + 1e-9 && a[P::CloudRealKitUThickM] > kSkyMinUThickM + 1e-9) bodyBad++;
    for (int i = 0; i < kParamCount; i++) {
      const P p = static_cast<P>(i);
      if (!s.Controls(p) || free.count(i)) continue;
      const double r = std::fabs(b[p] - a[p]) / (2.0 * ds * SkyFull(p));
      worst = std::max(worst, r);
      if (r > 1 + 1e-6) { capBad++; if (first.empty()) first = Desc(p).key; }
    }
  }
  bool Good() const { return !capBad && !patternBad && !bodyBad; }
  std::string Text() const { return Num("%.0f 格、換花樣 %.0f 次、最大一步＝上限的 %.3f 倍", double(frames), double(swaps), worst) + (first.empty() ? "" : "，第一個不合：" + first); }
};

/** 照遊戲的方式每格走；回傳每格的雜湊（重現用） */
static std::uint64_t Run(const std::vector<SkyEntry>& table, int seed, double rate, double dt, double hours, Watch* w, std::set<std::string>* seen = nullptr, double hitchEvery = 0) {
  SkyVariation s(table);
  Params base = Start(6, rate);
  base[P::WeatherSkySeed] = seed;
  Params prev;
  std::uint64_t h = 0;
  const long long n = static_cast<long long>(hours * 3600 / rate / dt);
  for (long long i = 0; i < n; i++) {
    const double d = hitchEvery > 0 && i % static_cast<long long>(hitchEvery) == 7 ? 1.5 : dt;
    AdvanceClock(base, d);
    Params a = base;
    s.Tick(a, d, false);
    if (w && i) w->See(s, prev, a, (d > kSkyMaxStepSec ? kSkyMaxStepSec : d) / SkyVariation::BlendRealSec(base));
    if (seen && s.Current()) seen->insert(s.Current()->key);
    for (P p : {P::CloudRealKitACov, P::CloudRealKitADir, P::CloudRealKitBCov, P::CloudRealKitShade}) { std::uint64_t x; std::memcpy(&x, &a[p], 8); h = SkyHash(h ^ x); }
    prev = a;
  }
  return h;
}

static void Trace() {
  SkyVariation s;
  Params base = Start(14, 60);
  std::printf("一般關卡 60 倍、60 格：\n時刻   天空  A量   A走向  A高   扯邊  B量   B高   暗面  濃度   黃昏補曝光  過渡中\n");
  for (int i = 0; i < 6 * 3600; i++) {
    AdvanceClock(base, 1.0 / 60);
    Params a = base;
    s.Tick(a, 1.0 / 60, false);
    if (i % 600 == 599) std::printf("%05.2f  %-4s  %.3f %5.1f  %4.0f  %.2f  %.3f %4.0f  %.2f  %.4f %.2f  %s\n", a[P::TimeHour], s.Current()->key, a[P::CloudRealKitACov], a[P::CloudRealKitADir], a[P::CloudRealKitABaseM],
      a[P::CloudRealKitARag], a[P::CloudRealKitBCov], a[P::CloudRealKitBBaseM], a[P::CloudRealKitShade], a[P::CloudRealKitDens], a[P::PostRealDuskEV], s.Moving() ? "是" : "");
  }
}

int main(int argc, char** argv) {
  if (argc > 1 && std::strcmp(argv[1], "--trace") == 0) { Trace(); return 0; }

  // ---- 天空表自我檢查
  {
    std::set<int> ids; std::set<std::string> keys; unsigned slots = 0; std::string bad;
    for (const SkyEntry& e : SkyTable()) {
      if (e.id < 1 || e.id > Desc(P::WeatherSkyPick).maxV || !ids.insert(e.id).second || !keys.insert(e.key).second || e.weight < 0 || !e.slots || e.slots > 15) bad += std::string(e.key) + "(編號／代號／權重／時段) ";
      if (e.weight > 0) slots |= e.slots;
      std::set<int> once;
      for (const auto& o : e.ov) {
        const ParamDesc& d = Desc(o.first);
        const bool family = !std::strncmp(d.key, "Cloud", 5) || !std::strncmp(d.key, "Post", 4) || !std::strncmp(d.key, "Sky", 3) || !std::strncmp(d.key, "Sun", 3) || !std::strncmp(d.key, "Fog", 3);
        if ((!(e.ownLight || e.from < e.to) && (d.kind != EKind::Float || !family)) || !std::strncmp(d.key, "Ocean", 5) || o.first == P::CloudRealKit || !once.insert(static_cast<int>(o.first)).second || ClampParam(o.first, o.second) != o.second) bad += std::string(e.key) + "." + d.key + " ";
      }
    }
    Ok("表：編號與代號不重複、參數是連續值、在範圍內、同一列不重複", bad.empty(), bad);
    Ok("表：四個時段都有天空", slots == 15);
    // 高空雲：不准用拉長平行絲的那幾組（.05、.09、.11、.13）和沒寫小數的預設；走向、量每套不同；0.7 以下（三萬呎不蓋滿）
    const auto high = [](const std::vector<SkyEntry>& T) {
      std::string e1; std::vector<std::pair<double, double>> used;
      for (const SkyEntry& e : T) {
        if (!e.weight) continue;      // 只能指定的、拍照單的：高空雲照片看過了
        double amt = Desc(P::CloudRealKitCAmt).def, dir = Desc(P::CloudRealKitCDir).def;
        for (const auto& o : e.ov) { if (o.first == P::CloudRealKitCAmt) amt = o.second; if (o.first == P::CloudRealKitCDir) dir = o.second; }
        if (amt <= 0) continue;
        const int n = static_cast<int>(std::lround((dir - std::floor(dir)) * 100));
        if (dir < 0 || dir >= 320 || n < 21 || n > 24 || amt > 0.7) e1 += std::string(e.key) + "(組／角度／量) ";
        for (const auto& u : used) if (std::fabs(std::remainder(std::floor(u.first) - std::floor(dir), 180.0)) < 25 || std::fabs(u.second - amt) < 0.05) e1 += std::string(e.key) + "(和別套太像) ";
        used.push_back({dir, amt});
      }
      return e1;
    };
    Ok("表：高空雲不用平行絲那幾組、每套走向和量都不同、0.7 以下", high(SkyTable()).empty(), high(SkyTable()));
    const auto one = [](double d, double a) { return SkyEntry{1, "x", "x", Day, 1, {{P::CloudRealKitCDir, d}, {P::CloudRealKitCAmt, a}}}; };
    Ok("上一條真的抓得到：.05、負數、沒小數、太濃、兩套太像", !high({one(250.05, .5)}).empty() && !high({one(-60.22, .5)}).empty() && !high({one(60, .5)}).empty() && !high({one(60.22, 1)}).empty() && !high({one(60.22, .5), one(70.23, .7)}).empty() && high({one(60.22, .5), one(120.22, .7)}).empty());
  }

  // ---- 關著＝完全不變
  {
    SkyVariation s; Params p = GameDefaults();
    Ok("預設是關的", p[P::WeatherSkyAuto] == 0 && p[P::WeatherSkyPick] == 0 && p[P::CloudRealKit] == 0);
    Params a = p; s.Tick(a, 0.016, false);
    Ok("關著：參數逐位元不變", a == p && !s.Active());
    p[P::WeatherSkyAuto] = 1; a = p; s.Tick(a, 0.016, false);
    Ok("打開：立刻是元件天空", s.Active() && a[P::CloudRealKit] == 1);
    p[P::WeatherSkyAuto] = 0; a = p; s.Tick(a, 0.016, false);
    Ok("再關掉：逐位元回到原本的天空", a == p && !s.Active());
    bool ok = true;
    p[P::WeatherSkyAuto] = 1;
    for (int t = 1; t <= 5; t++) { Params q = p; ApplyWeatherType(q, t); a = q; SkyVariation z; z.Tick(a, 0.016, false); ok = ok && z.Current() == WeatherSky(t) && WeatherSky(t) && a[P::CloudRealKit] == 1; }
    Ok("選單上除了晴，每種天氣都用自己的元件天空", ok && !WeatherSky(0));
    Params q = p; ApplyLook(q, 0); a = q; s.Tick(a, 0.016, false);
    Ok("網頁雲外觀：不作用", a == q);
    q = p; q[P::WeatherSkyPick] = 999; a = q; s.Tick(a, 0.016, false);
    Ok("指定不存在的編號：用原本的天空", a == q);
  }

  // ---- 指定與拍圖
  {
    for (const SkyEntry& e : SkyTable()) {
      SkyVariation s; Params p = GameDefaults(); p[P::WeatherSkyPick] = e.id; p[P::TimeHour] = 3;
      Params a = p; s.Tick(a, 0.016, true);
      bool ok = a[P::CloudRealKit] == 1 && a[P::PostBloom] == 0.3;
      for (const auto& o : e.ov) ok = ok && a[o.first] == o.second;
      for (int i = 0; i < kParamCount; i++) {
        const P q = static_cast<P>(i);
        if (q == P::CloudRealKitUThickM || q == P::CloudRealKit || q == P::PostBloom) continue;
        if (std::none_of(e.ov.begin(), e.ov.end(), [&](const auto& o) { return o.first == q; })) ok = ok && a[q] == p[q];
      }
      Ok((std::string("指定 ") + e.key + "：和表裡（拍圖清單）的值完全相同，其他參數不動").c_str(), ok);
    }
    SkyVariation s; Params p = Start(12, 0);
    p.Set(P::CloudRealKitACov, 0.41); s.Pin(P::CloudRealKitACov);
    p.Set(P::CloudRealKitADir, 77); s.Pin(P::CloudRealKitADir);
    bool ok = true;
    for (double h : {12.0, 17.75, 21.0, 6.0}) { p[P::TimeHour] = h; Params a = p; s.Tick(a, 0.016, true); ok = ok && a[P::CloudRealKitACov] == 0.41 && a[P::CloudRealKitADir] == 77 && a[P::CloudRealKitABaseM] != p[P::CloudRealKitABaseM]; }
    Ok("固定值優先：拍圖寫的兩個值，換時刻也不被天空表蓋掉", ok);
    s.ClearPins(); s.Pin(P::CloudRealKit); p[P::CloudRealKit] = 0; Params a = p; s.Tick(a, 0.016, true);
    Ok("拍圖寫 CloudRealKit 0：仍然是原本的天空", a[P::CloudRealKit] == 0);
  }
  {
    // 同一個時刻，先後拍過什麼不影響
    SkyVariation s1(Hard()), s2(Hard()); Params p = Start(17.75, 0); Params a = p, b = p;
    s1.Tick(a, 0.016, true);
    for (double h : {3.0, 9.0, 13.0, 17.75}) { b = p; b[P::TimeHour] = h; s2.Tick(b, 0.016, true); }
    Ok("拍圖：同一時刻的結果和前面拍過什麼無關", a == b);
    Params c = p; SkyVariation s3(Hard()); c[P::TimeHour] = 12; s3.Tick(c, 0.016, false); c = p; s3.Tick(c, 0.016, false);
    Ok("改時刻（跳超過 15 分鐘）：直接到位", c == a && !s3.Moving());
  }

  // ---- 時段
  {
    Params p = GameDefaults();
    const SunHours s = SunHoursFor(p);
    Ok("日出日落：3 月 20 日台北 5:58／18:06（±3 分）", std::fabs(s.rise - 5.97) < 0.05 && std::fabs(s.set - 18.1) < 0.05, Num("%.3f %.3f", s.rise, s.set));
    Ok("時段：7 早上、12 白天、16.6 白天、17.75 黃昏、21 與 3 夜晚", SkySlotAt(5, 7, s, 0).slot == 0 && SkySlotAt(5, 12, s, 0).slot == 1 && SkySlotAt(5, 16.6, s, 0).slot == 1 && SkySlotAt(5, 17.75, s, 0).slot == 2 && SkySlotAt(5, 21, s, 0).slot == 3 && SkySlotAt(5, 3, s, 0).slot == 3);
    Ok("午夜不換：23:59 和 00:01 是同一個夜晚", SkySlotAt(5, 23.99, s, 0).day == SkySlotAt(6, 0.01, s, 0).day);
    p[P::TimeLatitude] = 80; p[P::TimeMonth] = 6;
    const SunHours q = SunHoursFor(p);
    Ok("永晝：用 6／18", q.rise == 6 && q.set == 18);
    Ok("日數：跨年連續", SkyDayNumber(2027, 1, 1) - SkyDayNumber(2026, 12, 31) == 1 && SkyDayNumber(2028, 3, 1) - SkyDayNumber(2028, 2, 28) == 2);
  }

  // ---- 種子與權重
  {
    std::map<int, int> n; bool same = true, slotOk = true; int differ = 0;
    for (int d = 0; d < 20000; d++) {
      const SkyEntry* e = PickSky(Hard(), 7, {1, d});
      same = same && e == PickSky(Hard(), 7, {1, d});
      slotOk = slotOk && (e->slots & Day);
      differ += e != PickSky(Hard(), 8, {1, d});
      n[e->id]++;
    }
    Ok("同一種子、同一天：同一套；只挑適用的時段", same && slotOk);
    Ok("權重 3：5 的比例（±2%）", std::fabs(n[1] / 20000.0 - 3.0 / 8) < 0.02, Num("%.0f：%.0f", n[1], n[3]));
    Ok("不同種子：結果不同", differ > 5000);
    const std::vector<SkyEntry> only = {{1, "x", "x", Day, 1, {}}}, none;
    Ok("某時段沒有天空：沿用前一個時段的", PickSky(only, 0, {3, 9}) == &only[0] && PickSky(only, 0, {0, 9}) == &only[0]);
    Ok("空表：不作用", PickSky(none, 0, {1, 9}) == nullptr);
  }
  {
    const std::uint64_t a = Run(Hard(), 5, 60, 1.0 / 60, 48, nullptr), b = Run(Hard(), 5, 60, 1.0 / 60, 48, nullptr), c = Run(Hard(), 6, 60, 1.0 / 60, 48, nullptr);
    Ok("同一種子走兩天：每一格逐位元相同；換種子就不同", a == b && a != c);
  }

  // ---- 每一格的規則：變化量上限、換花樣時雲量必為 0
  {
    struct { const char* name; const std::vector<SkyEntry>* t; double rate, fps, hours, hitch; int seeds; } cs[] = {
      {"遊戲的表，60 倍、60 格，三天", &SkyTable(), 60, 60, 72, 0, 1},
      {"遊戲的表，1 倍、30 格，一天", &SkyTable(), 1, 30, 24, 0, 1},
      {"四層都換的表，60 倍、60 格，十個種子各五天", &Hard(), 60, 60, 120, 0, 10},
      {"四層都換的表，10 倍、30 格，三個種子各五天", &Hard(), 10, 30, 120, 0, 3},
      {"四層都換的表，600 倍（過渡趕不上、中途一直改目標）", &Hard(), 600, 60, 480, 0, 5},
      {"四層都換的表，60 倍、每 100 格卡 1.5 秒", &Hard(), 60, 60, 120, 100, 3},
    };
    for (const auto& c : cs) {
      Watch w; std::set<std::string> seen;
      for (int k = 0; k < c.seeds; k++) Run(*c.t, k, c.rate, 1.0 / c.fps, c.hours, &w, &seen, c.hitch);
      Ok((std::string("每格規則：") + c.name).c_str(), w.Good() && w.swaps > 0 && static_cast<long>(seen.size()) == std::count_if(c.t->begin(), c.t->end(), [](const SkyEntry& e) { return e.weight > 0; }), w.Text());
    }
    // 檢查程式自己抓得到錯
    Watch w; SkyVariation s; Params a = Start(12, 0), b; s.Tick(a, 0.016, true); b = a; b[P::CloudRealKitADir] += 1;
    w.See(s, a, b, 1e-4); const bool one = w.patternBad == 2;      // 雲量不是 0、扯邊也沒收
    b = a; b[P::CloudRealKitShade] += 0.5; w.See(s, a, b, 1e-4);
    Ok("檢查本身有效：故意跳走向、跳亮度都會被抓到", one && w.capBad == 1);
  }

  // ---- 過渡會走完、時間合理；固定住的參數不會卡死
  {
    double worst = 0; bool done = true;
    for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) if (i != j) {
      SkyVariation s(Hard()); Params p = Start(12, 0); p[P::WeatherSkyPick] = i + 1;
      Params a = p; s.Tick(a, 0.016, true);
      p[P::WeatherSkyPick] = j + 1; double t = 0;
      do { a = p; s.Tick(a, 1.0 / 60, false); t += 1.0 / 60; } while (s.Moving() && t < 1000);
      worst = std::max(worst, t); done = done && !s.Moving();
    }
    Ok("四套互換都會走完，最久不超過過渡時間的 3 倍", done && worst < 3 * kSkyMinRealSec, Num("最久 %.0f 秒（基準 %.0f 秒）", worst, kSkyMinRealSec));
    SkyVariation s; Params p = Start(12, 0); p[P::WeatherSkyPick] = 1; Params a = p; s.Tick(a, 0.016, true);
    p[P::WeatherSkyPick] = 2; double t = 0; double low = 1;
    do { a = p; s.Tick(a, 1.0 / 60, false); t += 1.0 / 60; low = std::min(low, a[P::CloudRealKitACov] + a[P::CloudRealKitBCov]); } while (s.Moving() && t < 1000);
    Ok("k5a → k9b：走完，中間天空沒有全空", !s.Moving() && low > 0.15 && t < 1.5 * kSkyMinRealSec, Num("%.0f 秒，A＋B 雲量最低 %.2f", t, low));
    for (P pin : {P::CloudRealKitARag, P::CloudRealKitACov, P::CloudRealKitBCov}) {
      SkyVariation z(Hard()); Params q = Start(12, 0); q[P::WeatherSkyPick] = 1; Params b = q; z.Tick(b, 0.016, true);
      q.Set(pin, 0.5); z.Pin(pin); q[P::WeatherSkyPick] = 2; b = q; z.Tick(b, 0.016, false);
      Params last = b; bool still = true;
      for (int i = 0; i < 60 * 400; i++) { b = q; z.Tick(b, 1.0 / 60, false); if (pin == P::CloudRealKitACov) still = still && b[P::CloudRealKitADir] == last[P::CloudRealKitADir]; }
      const bool cReady = b[P::CloudRealKitCDir] == 10 && b[P::CloudRealKitCAmt] == 0.7;
      Ok((std::string("固定住 ") + Desc(pin).key + "：其他層照樣換完").c_str(), cReady && still && b[pin] == 0.5);
    }
    SkyVariation u; Params r = Start(17.75, 60); r[P::WeatherSkyBlendMin] = 6;
    Ok("過渡時間：1 倍 360 秒、60 倍 120 秒、停住 120 秒", [&] { bool ok = SkyVariation::BlendRealSec(r) == 120; r[P::TimeRate] = 1; ok = ok && SkyVariation::BlendRealSec(r) == 360; r[P::TimeRate] = 0; return ok && SkyVariation::BlendRealSec(r) == 120; }());
  }
  // ---- 陰、雨、雷雨
  {
    const char* names[] = {"", "", "陰", "雨", "雷雨", "霧"};
    for (int t = 2; t <= 5; t++) {
      const SkyEntry& e = *WeatherSky(t);
      std::set<int> once; std::string bad;
      for (const auto& o : e.ov) if (Desc(o.first).kind != EKind::Float && Desc(o.first).kind != EKind::Angle) bad += Desc(o.first).key; else if (!once.insert(static_cast<int>(o.first)).second || ClampParam(o.first, o.second) != o.second) bad += std::string(Desc(o.first).key) + " ";
      Params p = GameDefaults(); ApplyWeatherType(p, t); Params a = p; SkyVariation s; s.Tick(a, 0.016, true);
      bool ok = a[P::CloudRealKit] == 1 && a[P::CloudRealKitFull] == 1 && a[P::WeatherRain] == p[P::WeatherRain] && a[P::SunRealShaftBloom] == 0 && a[P::SunCloudShadowOnAtmosphere] == 0;
      for (const auto& o : e.ov) ok = ok && a[o.first] == o.second;
      Ok((std::string(names[t]) + "：不用打開天空表就有整片灰雲、沒有光柱，數值和表相同").c_str(), ok && bad.empty(), bad);
      Params b = p; SkyVariation z; z.Tick(b, 0.016, false);
      Ok((std::string(names[t]) + "：一開場就是這種天氣時直接到位").c_str(), b == a);
    }
    // 照遊戲的方式換天氣：Blender 換原本的參數，SkyVariation 蓋天空
    struct Sim {
      SkyVariation s; WeatherBlender b; Params slot = GameDefaults(), base, a, prev; double t = 0; bool first = true;
      std::string bad; double minAll = 9, jump = 0; std::string jumpKey; int swaps = 0; double shut = -1, shutMin = 9, front = 0; int dir = 0;
      void To(int type) { ApplyWeatherType(slot, type); b.Begin(s.Active() ? base : a, slot[P::WeatherTransitionSec]); }
      /** 天空被遮住多少：灰雲幕、元件連片雲、原本的雲（剩幾成）取大的 */
      double Shut() const {
        const double old = a[P::CloudRealKit] > 0.5 ? 0 : 0.5 * a[P::CloudRealDens] / std::max(base[P::CloudRealDens], 1e-9);      // 原本的雲只遮得住一部分
        return std::max(a[P::CloudRealKitFront], std::max(old, a[P::CloudRealKit] > 0.5 ? a[P::CloudRealKitACov] : 0.0));
      }
      void Step() {
        const double dt = 1.0 / 60; b.Tick(dt); a = base = b.Applied(slot); s.Tick(a, dt, false); t += dt;
        const double cover = a[P::CloudRealKitACov] + a[P::CloudRealKitBCov] + a[P::CloudRealKitCAmt] + a[P::CloudRealKitRain];
        if (!first) {
          if ((a[P::CloudRealKit] > 0.5) != (prev[P::CloudRealKit] > 0.5)) {
            swaps++;
            const Params& kit = a[P::CloudRealKit] > 0.5 ? a : prev; const Params& old = a[P::CloudRealKit] > 0.5 ? prev : a;
            if (kit[P::CloudRealKitACov] + kit[P::CloudRealKitBCov] + kit[P::CloudRealKitRain] > 0.02 || old[P::CloudRealDens] > 0.0012 || old[P::CloudRealSkyMid] > 0.001) bad += "換材質時還有雲 ";
            if (a[P::CloudRealKitFront] < 1 || prev[P::CloudRealKitFront] < 1) bad += "換材質時灰雲幕沒滿 ";
          }
          for (P p : {P::PostExposureBias, P::PostSaturation, P::PostContrast, P::SkyRayleighScale, P::SkyRealMie, P::SunCloudLight, P::WeatherRain}) {
            const double j = std::fabs(a[p] - prev[p]) / (Desc(p).maxV - Desc(p).minV); if (j > jump) { jump = j; jumpKey = Desc(p).key; }
          }
          if (a[P::WeatherRain] > 0.01 && a[P::CloudRealKit] > 0.5 && a[P::CloudRealKitACov] < 0.5) bad += "雲還沒長滿就下雨 ";
          if (a[P::WeatherRain] > 0.01 && a[P::CloudRealKit] < 0.5 && s.Active()) bad += "沒有雲卻下雨 ";
        }
        if (a[P::CloudRealKit] > 0.5) minAll = std::min(minAll, cover);
        const double now = Shut();
        if (!first && dir > 0 && now < shut - 1e-9) bad += "中途雲變少 ";
        if (!first && dir < 0 && now > std::max(shut, 0.5) + 1e-9) bad += "中途雲變多 ";
        shut = now; front = std::max(front, a[P::CloudRealKitFront]);
        prev = a; first = false;
      }
      void Run(double sec) { for (int i = 0; i < static_cast<int>(sec * 60); i++) Step(); }
      double Finish() { const double t0 = t; Step(); while ((s.Moving() || b.Active()) && t - t0 < 2000) Step(); return t - t0; }
      /** 轉陰、轉雨時沿用原來那片雲的花樣，其他都要和直接切換相同 */
      bool AtDirectButPattern() const { Params d = Direct(); for (P p : SkyLayers()[0].pattern) d[p] = a[p]; return a == d; }
      Params Direct() const { SkyVariation z; Params q = slot; z.Tick(q, 0.016, true); return q; }
    };
    for (int t = 2; t <= 5; t++) {
      Sim m; m.Run(1); m.dir = 1; m.To(t); const double up = m.Finish(); const bool arrived = m.a == m.Direct();
      const int once = m.swaps; m.dir = -1; m.To(0); const double down = m.Finish(); m.Run(1);
      Ok((std::string("晴 → ") + names[t] + " → 晴：會走完、結果和直接切換相同、換材質時下面沒有雲、上面灰雲幕全滿，雲量不會中途倒退、沒有跳動").c_str(),
         arrived && once == 1 && m.swaps == 2 && m.a == m.slot && m.bad.empty() && m.jump < 0.004 && up < 300 && down < 300,
         Num("去 %.0f 秒、回 %.0f 秒、每格最大 %.4f ", up, down, m.jump) + m.jumpKey + " " + m.bad.substr(0, 80));
    }
    Sim m; m.To(2); m.first = true; m.s.Restart(); m.b.Cancel(); m.Run(1); m.minAll = 9;
    m.To(3); m.Finish(); m.To(4); m.Finish(); m.To(2); m.Finish();
    Ok("陰 → 雨 → 雷雨 → 陰：雲一直蓋滿，不會先散開", m.swaps == 0 && m.minAll >= 1 - 1e-9 && m.a == m.Direct() && m.jump < 0.004, Num("雲量最低 %.3f、每格最大 %.4f ", m.minAll, m.jump) + m.jumpKey);
    // 中途反悔：每個時間點都試
    std::string bad;
    for (double cut : {5.0, 20.0, 40.0, 70.0, 110.0}) for (double cut2 : {8.0, 35.0, 80.0}) {
      Sim r; r.Run(1); r.To(3); r.Run(cut); r.To(0); r.Run(cut2); r.To(4); r.Finish();
      const bool there = r.a == r.Direct();
      r.To(0); r.Run(cut2); r.To(1); r.Finish(); r.Run(1);
      if (!there || !(r.a == r.Direct()) || !r.bad.empty() || r.jump > 0.004) bad += Num("%.0f/%.0f 每格 %.4f ", cut, cut2, r.jump) + r.jumpKey + r.bad.substr(0, 60) + (there ? "" : "沒到位 ") + (r.a == r.Direct() ? "" : "最後沒到位 ") + "; ";
    }
    Ok("換到一半改變主意：不跳、都會到位", bad.empty(), bad.substr(0, 500));
    {      // 元件天空（平常的藍天）↔ 雨
      Sim q; q.slot[P::WeatherSkyPick] = 1; q.Run(1); q.dir = 1; q.To(3); q.Finish(); const bool there = q.AtDirectButPattern(); q.dir = 0; q.To(0); q.Finish(); q.Run(1);
      Ok("平常的藍天（元件）→ 雨 → 藍天：不換材質、不用灰雲幕、雲量不會中途倒退、都到位", there && q.swaps == 0 && q.front == 0 && q.bad.empty() && q.a == q.Direct() && q.jump < 0.004, Num("每格最大 %.4f ", q.jump) + q.jumpKey + q.bad.substr(0, 80));
    }
    {      // 電腦版走查的操作：正午雷雨 → 按「晴」→ 1 秒後按「日出」，過渡 8 秒。以前灰雲幕要約 20 秒才收，日出整片天是一格一格的灰板子
      Sim q; q.slot[P::WeatherSkyAuto] = 1; q.slot[P::TimeRate] = 0; q.slot[P::WeatherTransitionSec] = 8; q.slot[P::TimeHour] = 12; q.To(4); q.Finish(); q.front = 0;
      q.To(0); q.Run(1); q.slot[P::TimeHour] = 6.25; q.Run(11);
      Ok("正午雷雨 → 晴 → 日出：沒有灰雲幕，12 秒內完全到位", q.front == 0 && !q.s.Moving() && q.a == q.Direct(), Num("灰雲幕最多 %.2f", q.front));
    }
    {      // 晴天（自動換天空）↔ 多雲：一層一層換、不用灰雲幕，用天氣的過渡時間
      Sim q; q.slot[P::WeatherSkyAuto] = 1; q.slot[P::TimeHour] = 14; q.Run(1); double low = 9; q.To(1); const double t0 = q.t; q.Step();
      while (q.s.Moving() || q.b.Active()) { q.Step(); low = std::min(low, q.a[P::CloudRealKitACov] + q.a[P::CloudRealKitBCov] + q.a[P::CloudRealKitCAmt]); if (q.t - t0 > 1000) break; }
      const double up = q.t - t0; const bool there = q.a == q.Direct(); q.To(0); q.Finish(); q.Run(1);
      Ok("晴 → 多雲 → 晴：不換材質、天空不會全空、都到位", there && q.swaps == 0 && q.bad.empty() && low > 0.2 && q.a == q.Direct() && q.jump < 0.004 && up <= 2 * q.slot[P::WeatherTransitionSec], Num("去 %.0f 秒、雲量最低 %.3f、每格最大 %.4f ", up, low, q.jump) + q.jumpKey + " " + q.bad.substr(0, 80));
    }
    Ok("陰雨傍晚補曝光：正午 0、7 度補滿、-10 度以下 0", RainDuskEV(45) == 0 && RainDuskEV(7) == 1 && RainDuskEV(-10) == 0);
    Params p = GameDefaults(); p[P::WeatherTransitionSec] = 0; SkyVariation z; Params a = p; z.Tick(a, 0.016, false); ApplyWeatherType(p, 3); a = p; z.Tick(a, 0.016, false);
    Ok("轉換時間 0：直接到位", a[P::CloudRealKitACov] == 1 && !z.Moving());
    if (argc > 2 && !std::strcmp(argv[2], "--json")) for (int t = 0; t <= 4; t++) { Params q = GameDefaults(); ApplyWeatherType(q, t); SkyVariation y; y.Tick(q, 0.016, true); if (FILE* f = std::fopen((std::string(argv[3]) + "/w" + char('0' + t) + ".json").c_str(), "w")) { std::fputs(ToJson(q, names[t]).c_str(), f); std::fclose(f); } }
    if (argc > 2 && !std::strcmp(argv[2], "--json")) { Sim q; q.Run(1); q.To(3); for (int i = 0; i <= 9; i++) { if (FILE* f = std::fopen((std::string(argv[3]) + "/t" + char('0' + i) + ".json").c_str(), "w")) { std::fputs(ToJson(q.a, "t").c_str(), f); std::fclose(f); } q.Run(20); } }
  }
  {
    // 日落前 21 分鐘（太陽約 4 度）黃昏的天空要已經換好
    std::string late;
    for (double rate : {1.0, 10.0, 60.0}) {
      SkyVariation s; Params p = Start(13, rate);
      while (p[P::TimeHour] < 17.75) { AdvanceClock(p, 1.0 / 30); Params a = p; s.Tick(a, 1.0 / 30, false); }
      if (s.Moving() || std::strcmp(s.Current()->key, "r44_dusk")) late += Num("%.0f 倍 ", rate);
    }
    Ok("17:45 時黃昏的天空已經到位（1、10、60 倍）", late.empty(), late);
  }

  {
    // 選單切天氣（時刻停住）：六種兩兩切換，任何一格都不能整片換掉、不能跑出原本的舊雲
    std::string bad;
    for (double h : {6.3, 12.0, 17.9, 21.0}) for (int from = 0; from < 6; from++) for (int to = 0; to < 6; to++) {
      if (from == to) continue;
      SkyVariation s; Params p = Start(h, 0); ApplyWeatherType(p, from); p[P::WeatherSkyAuto] = 1;
      WeatherBlender mix; Params a = p, base = p, last;
      s.Tick(a, 1.0 / 30, false); s.Tick(a = p, 1.0 / 30, false);
      base = p; ApplyWeatherType(p, to); p[P::WeatherSkyAuto] = 1; mix.Begin(base, p[P::WeatherTransitionSec]);
      bool old = false; double step = 0, keyW = s.DuskKeyWeight();
      for (int i = 0; i < 30 * 400; i++) {
        last = a; mix.Tick(1.0 / 30); a = mix.Applied(p); s.Tick(a, 1.0 / 30, false); old = old || !(a[P::CloudRealKit] > 0.5);
        for (P q : {P::PostExposureBias, P::PostContrast, P::SkyNightLate, P::CloudRealKitACov, P::CloudRealKitFull, P::SkyIslandFill, P::OceanSea22Day}) step = std::max(step, std::fabs(a[q] - last[q]) / (Desc(q).maxV - Desc(q).minV));
        step = std::max(step, std::fabs(s.DuskKeyWeight() - keyW)); keyW = s.DuskKeyWeight();
      }
      if (old || step > 0.01 || s.Moving()) bad += Num("%.1f 點 ", h) + std::to_string(from) + "→" + std::to_string(to) + (old ? " 舊雲" : "") + (s.Moving() ? " 沒換完" : "") + Num(" %.3f；", step);
    }
    Ok("選單切天氣：六種兩兩切換、四個時刻，每格變化不超過 1%，不會出現舊雲，400 秒內換完", bad.empty(), bad.substr(0, 400));
  }

  {
    // 拍照單的天空：選到那個時刻就是它，時間自己流動時不會一直換
    const auto at = [](double h) { SkyVariation s; Params p = Start(h, 0); s.Tick(p, 0.016, false); return std::string(s.Current()->key); };
    Ok("剛打開：12 點藍天、16:12、17:36、17:50、17:58、18:00 各是照片那一套", at(12) == "r44_day" && at(16.2) == "day_1612" && at(17.6) == "dusk_1736" && at(17.83) == "dusk_1750" && at(17 + 58 / 60.0) == "dusk_1758" && at(18) == "r44_dusk");
    SkyVariation s; Params p = Start(17.6, 0), a = p; s.Tick(a, 0.016, false);
    // 拉時刻：不能一格就換掉（光、雲會跳），3 秒內要到位
    const auto drag = [&](double h, double& step) { p[P::TimeHour] = h; for (int i = 0; i < 180; i++) { const double ev = a[P::PostExposureBias], cov = a[P::CloudRealKitACov]; a = p; s.Tick(a, 1.0 / 60, false); step = std::max({step, std::fabs(a[P::PostExposureBias] - ev), std::fabs(a[P::CloudRealKitACov] - cov)}); } };
    double step = 0; drag(17.83, step); Params d = p; SkyVariation z; z.Tick(d, 0.016, true);
    std::string diff; for (int i = 0; i < kParamCount; i++) if (a.v[i] != d.v[i]) diff += std::string(" ") + DescAt(i).key;
    Ok("選單把 17:36 改成 17:50：3 秒內慢慢到位，每格不跳", a == d && !s.Moving() && s.DuskKeyWeight() == 0 && step < 0.08, Num("每格最多 %.4f", step) + diff + (s.Moving() ? " 還在動" : ""));
    drag(18.2, step); Ok("再改成 18:12：回到會連續變色的日落", std::string(s.Current()->key) == "r44_dusk" && s.DuskKeyWeight() == 1 && !s.Moving());
    std::set<std::string> flow; SkyVariation f; Params q = Start(12, 60); for (int i = 0; i < 30 * 7 * 60; i++) { AdvanceClock(q, 1.0 / 30); a = q; f.Tick(a, 1.0 / 30, false); flow.insert(f.Current()->key); }
    Ok("從 12 點流動到 19 點：只有藍天和日落兩套", flow.size() == 2 && flow.count("r44_day") && flow.count("r44_dusk"));
    std::vector<std::string> order; SkyVariation g; q = Start(17.83, 1); double w = 0, jump = 0; for (int i = 0; i < 10 * 3600; i++) { AdvanceClock(q, 0.1); a = q; g.Tick(a, 0.1, false); if (order.empty() || order.back() != g.Current()->key) order.push_back(g.Current()->key); if (i) jump = std::max(jump, std::fabs(g.DuskKeyWeight() - w)); w = g.DuskKeyWeight(); }
    Ok("17:50 開始照真實時間流動：先維持照片那一套，再慢慢變成日落，只換一次、光色不跳", order.size() == 2 && order[0] == "dusk_1750" && order[1] == "r44_dusk" && w == 1 && jump < 0.01, Num("每格最多 %.4f", jump));
    SkyVariation y; q = Start(17.83, 0); ApplyWeatherType(q, 2); q[P::WeatherSkyAuto] = 1; a = q; y.Tick(a, 0.016, false); ApplyWeatherType(q, 0); q[P::WeatherSkyAuto] = 1; for (int i = 0; i < 60 * 600; i++) { a = q; y.Tick(a, 1.0 / 60, false); }
    Ok("17:50 從陰天換回晴天：回到照片那一套", std::string(y.Current()->key) == "dusk_1750" && !y.Moving());
  }

  std::printf("\n%d passed, %d failed\n", gPass, gFail);
  return gFail ? 1 : 0;
}
