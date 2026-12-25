// 會變的天空：依日期種子替早上、白天、黃昏、夜晚各挑一套（AzrSkyTable.h），時段之間慢慢過渡（純 C++，不依賴 UE；測試 tools/ue/sky_variation_test.cpp）。
//   做法：每格把「現在的值」往「目標的值」推一小步，每個參數每格最多走多少有上限。
//     走向、大小、位移：畫面上的雲會整片跳 → 先把那一層的雲量降到 0，隔一格才換，再長回來；一次只換一層，天空不會同時空掉。
//     雲還在、花樣沒換的層，高度、厚度、連片程度連續變；雲量已經 0 的層直接換。
//   不經過過渡、直接到位：剛打開、改時刻或日期（跳超過 15 分鐘）、拍圖（雲的時鐘凍住）。
//   固定值優先：Pin 過的參數（面板拖過、拍圖清單寫的）不會被天空表蓋掉。
//   只在寫實外觀作用。晴天：WeatherSkyAuto／WeatherSkyPick 打開才換。多雲：一定用 WeatherSky() 的天空，和晴天之間不用灰雲幕，一層一層換。關掉時完全不碰參數，畫面和沒有這個功能一樣。
//   陰、雨、雷雨、霧：一定用 WeatherSky() 的天空。換過去時（原本的雲、元件天空都一樣）：高處先長出一層灰雲幕把天遮滿 → 舊雲在它下面淡掉 → 換材質 → 低灰雲從 0 長滿 → 灰雲幕收掉（已經看不到）；換回來反過來，最後才露出藍天。
//     全程天空被雲遮住的程度只增不減（換回來只減不增）。灰雲幕只有一層平的薄板，不用兩種雲同時畫。
//     過渡時間用 WeatherTransitionSec（0＝直接到位）。雲長到夠厚才下雨、打雷，雲散之前雨先停。
#pragma once
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>

#include "Core/AzrSkyTable.h"

namespace azrw {

constexpr double kSkyMinRealSec = 120.0;      // 時間流速再快，一次過渡至少這麼多現實秒【提案】
constexpr double kSkyMaxStepSec = 0.1;        // 卡頓時一格最多當成這麼久
constexpr double kSkyJumpHours = 0.25;        // 時刻跳超過這麼多＝不是正常流動
constexpr double kSkyHandHours = 0.02;      // 時刻和正常流動差超過這麼多＝有人用選單改的
constexpr double kSkyHandSec = 1.0;      // 用選單拉時刻時換天空：一次過渡的現實秒（雲要先散再長的話最多約 2.5 秒）；不要一格就換掉，光和雲會跳【提案】
constexpr double kSkyMinUThickM = 100.0;      // 散布積雲消失前先壓到這麼薄（總表下限）
/** AzrSkyKit.ush 的細節拉伸方向三層共用 ADir：換 A 的走向時，B、U 還看得到的話要先把扯邊（ARag）收到 0。著色器改成各層用自己的走向後，這裡改 false */
constexpr bool kSkyADirShared = true;

inline std::uint64_t SkyHash(std::uint64_t x) {      // splitmix64
  x += 0x9E3779B97F4A7C15ull;
  x = (x ^ (x >> 30)) * 0xBF58476D1CE4E5B9ull;
  x = (x ^ (x >> 27)) * 0x94D049BB133111EBull;
  return x ^ (x >> 31);
}
/** 公曆 → 連續的日數 */
inline long long SkyDayNumber(int y, int m, int d) {
  y -= m <= 2;
  const int era = (y >= 0 ? y : y - 399) / 400;
  const int yoe = y - era * 400, doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  return era * 146097LL + yoe * 365LL + yoe / 4 - yoe / 100 + doy;
}
struct SunHours { double rise = 6, set = 18; };
/** 這一天日出、日落的當地時刻；永晝、永夜或怪時區用 6／18 */
inline SunHours SunHoursFor(const Params& p) {
  SunHours r;
  SkyTime t = ToSkyTime(p);
  const GeoPos g = ToGeo(p);
  auto el = [&](double h) { t.hourLocal = h; return SunPosition(JulianDayUT(t), g).elevationGeomDeg + 0.833; };
  auto cross = [&](double a, double b, double& out) {
    const bool up = el(b) > 0;
    if ((el(a) > 0) == up) return;
    for (int i = 0; i < 24; i++) { const double c = 0.5 * (a + b); ((el(c) > 0) == up ? b : a) = c; }
    out = 0.5 * (a + b);
  };
  cross(0, 12, r.rise);
  cross(12, 24, r.set);
  if (r.rise < 4) r.rise = 4; else if (r.rise > 8.5) r.rise = 8.5;
  if (r.set < 15.5) r.set = 15.5; else if (r.set > 20.5) r.set = 20.5;
  return r;
}

struct SkySlot { int slot = 1; long long day = 0; };      // slot：0 早上、1 白天、2 黃昏、3 夜晚
/** 現在是哪個時段。lead＝過渡要花幾個遊戲小時：早上、黃昏提早開始，太陽貼海平線時已經換好。午夜後到清晨算前一天的夜晚 */
inline SkySlot SkySlotAt(long long day, double hour, const SunHours& s, double lead) {
  const double morning = s.rise - 0.6 - lead, noon = s.rise + 3.0, night = s.set + 0.9;
  double dusk = s.set - 0.9 - lead;
  if (dusk < noon + 0.5) dusk = noon + 0.5;
  if (hour < morning) return {3, day - 1};
  return {hour < noon ? 0 : hour < dusk ? 1 : hour < night ? 2 : 3, day};
}
/** 依權重挑一套；這個時段沒有天空時沿用前一個時段的；整張表都沒有回傳 nullptr */
inline const SkyEntry* PickSky(const std::vector<SkyEntry>& table, int seed, SkySlot at) {
  for (int back = 0; back < kSkySlots; back++) {
    long long total = 0;
    for (const SkyEntry& e : table) if (e.slots & (1u << at.slot)) total += e.weight;
    if (total > 0) {
      const std::uint64_t h = SkyHash(SkyHash(SkyHash(static_cast<std::uint64_t>(seed)) ^ static_cast<std::uint64_t>(at.day)) + static_cast<std::uint64_t>(at.slot));
      long long r = static_cast<long long>(h % static_cast<std::uint64_t>(total));
      for (const SkyEntry& e : table) if (e.slots & (1u << at.slot)) { r -= e.weight; if (r < 0) return &e; }
    }
    if (--at.slot < 0) { at.slot = 3; at.day--; }
  }
  return nullptr;
}

struct SkyLayer { P cov; std::vector<P> pattern, body; };      // pattern＝改了會跳；body＝高度、厚度這類可以連續變的
inline const std::vector<SkyLayer>& SkyLayers() {
  static const std::vector<SkyLayer> l = {
    {P::CloudRealKitACov, {P::CloudRealKitAKm, P::CloudRealKitADir, P::CloudRealKitAOffE, P::CloudRealKitAOffN}, {P::CloudRealKitABaseM, P::CloudRealKitAThickM}},
    {P::CloudRealKitBCov, {P::CloudRealKitBKm, P::CloudRealKitBDir, P::CloudRealKitBOffE, P::CloudRealKitBOffN}, {P::CloudRealKitBBaseM, P::CloudRealKitBThickM, P::CloudRealKitBMix}},
    {P::CloudRealKitUCov, {P::CloudRealKitUKm, P::CloudRealKitUDir, P::CloudRealKitUOffE, P::CloudRealKitUOffN}, {P::CloudRealKitUBaseM, P::CloudRealKitUThickM}},
    {P::CloudRealKitCAmt, {P::CloudRealKitCKm, P::CloudRealKitCDir, P::CloudRealKitCOffE, P::CloudRealKitCOffN}, {P::CloudRealKitCBaseM}},
  };
  return l;
}
/** 半次過渡最多走多少（單位同參數） */
inline double SkyFull(P p) {
  switch (p) {
    case P::CloudRealKitACov: case P::CloudRealKitBCov: case P::CloudRealKitUCov: case P::CloudRealKitBMix: return 1.0;
    case P::CloudRealKitCAmt: return 1.5;
    case P::CloudRealKitFull: return 2.0;      // 轉陰、轉雨時雲要比光色先到，不然頭上先變成一片深藍
    case P::CloudRealKitSunGap: case P::CloudRealKitRain: case P::CloudRealKitSunSoft: case P::CloudRealKitTop: case P::SunDiskBrightness: case P::SkyIslandFill: return 1.0;
    case P::CloudRealKitABaseM: case P::CloudRealKitBBaseM: case P::CloudRealKitUBaseM: case P::CloudRealKitCBaseM: return 800.0;
    case P::CloudRealKitAThickM: case P::CloudRealKitBThickM: return 400.0;
    case P::CloudRealKitUThickM: return 3000.0;
    case P::CloudRealKitDens: return 0.02;
    case P::PostExposureBias: return 2.0;      // 拉時刻時 1 級曝光約走 0.25 秒，不要一閃
    case P::PostRainDuskEV: return 3.8;      // 和 CloudRealKitFull（GreyDusk 收光）同時走完，中間不會先亮起來
    case P::CloudRealKitEven: return 2.0;      // 補雲：和雲量同時走完，不要拖到換完天空以後
    case P::CloudRealKitARag: return 3.0;
    default: return 0.5 * (Desc(p).maxV - Desc(p).minV);      // 走滿整個範圍剛好用完一次過渡的時間
  }
}

class SkyVariation {
public:
  explicit SkyVariation(const std::vector<SkyEntry>& table = SkyTable()) : table_(&table) {
    for (int i = 0; i < kParamCount; i++) if (std::strncmp(DescAt(i).key, "CloudRealKit", 12) == 0) Control(static_cast<P>(i));
    for (const auto& o : SkyCommon()) Control(o.first);
    for (const SkyEntry& e : table) for (const auto& o : e.ov) Control(o.first);
    for (int t = 0; t < static_cast<int>(EWeather::Count); t++) if (const SkyEntry* e = WeatherSky(t)) for (const auto& o : e->ov) Control(o.first);
  }
  /** 天空表會改到的參數 */
  bool Controls(P p) const { return controlled_[static_cast<int>(p)]; }
  void Pin(P p) { pinned_[static_cast<int>(p)] = true; }
  void ClearPins() { for (bool& b : pinned_) b = false; }
  /** 下一格直接到位（重設、A/B 切換、讀檔） */
  void Restart() { entry_ = nullptr; swap_ = primed_ = hold_ = false; wxT_ = 0; }
  /** 正在蓋參數（包括元件雲和原本的雲之間的交接） */
  bool Active() const { return entry_ != nullptr || swap_; }
  const SkyEntry* Current() const { return entry_; }
  /** AzrDuskKeys.json 的光色套幾成：這套天空自己帶光色、或灰雲蓋滿時 0，過渡中慢慢變 */
  double DuskKeyWeight() const { return keyW_; }
  /** 夜晚的光色（NightLook）套幾成：只有自己帶光色的天空是 0 */
  double NightLookWeight() const { return lookW_; }
  /** 還在過渡 */
  bool Moving() const { return moving_; }

  /** 一次過渡幾個現實秒：WeatherSkyBlendMin 個遊戲分鐘，但不短於 kSkyMinRealSec */
  static double BlendRealSec(const Params& p) {
    const double full = p[P::WeatherSkyBlendMin] * 60.0, least = full < kSkyMinRealSec ? full : kSkyMinRealSec, rate = p[P::TimeRate];
    if (!(rate > 0)) return least;
    const double s = rate > 1 ? full / rate : full;
    return s > least ? s : least;
  }

  /** a：進來是遊戲原本要套的參數，出去是蓋上天空之後的。snap＝直接到位（拍圖） */
  void Tick(Params& a, double realDt, bool snap) {
    const SkyEntry* want = Want(a, realDt, snap);
    if (want != entry_ && (IsFixedSky(want) || IsFixedSky(entry_))) wxT_ = 3.0 * a[P::WeatherTransitionSec];      // 換回晴天以後光色還在走：全部走完以前都用天氣的速度
    const bool weather = swap_ || IsFixedSky(want) || IsFixedSky(entry_) || wxT_ > 0;      // 天氣在換：用天氣的過渡時間
    if (weather && !(a[P::WeatherTransitionSec] > 0)) snap = true;
    const double dt = realDt < 0 ? 0 : realDt > kSkyMaxStepSec ? kSkyMaxStepSec : realDt, ds = dt / (handT_ > 0 && !swap_ ? kSkyHandSec : weather && !snap ? a[P::WeatherTransitionSec] : BlendRealSec(a));      // 天氣和時刻一起改（選單）：和拉時刻一樣幾秒內到位
    handT_ = handT_ > dt ? handT_ - dt : 0;
    wxT_ = wxT_ > dt ? wxT_ - dt : 0;
    const bool real = a.I(P::CloudLook) == 1;
    if (!snap && real && (swap_ || ((entry_ || primed_) && IsWeatherSky(want) != IsWeatherSky(entry_) && !(entry_ && want && cur_[P::CloudRealKit] > 0.5)))) {      // 兩邊都是元件雲：不用灰雲幕，下面直接漸變（幕是一格一格重複的灰板子，2026-12-25 走查退件）
      if (!swap_) {
        swap_ = true; old_ = entry_ ? 0 : 1; front_ = 0;
        if (!entry_) for (P p : list_) cur_[p] = a[p];
      }
      Swap(want, a, ds);
      return;
    }
    swap_ = false;
    primed_ = real && !want;
    if (!want) { entry_ = nullptr; moving_ = false; keyW_ = lookW_ = 1; return; }
    if (IsWeatherSky(entry_) && !IsWeatherSky(want)) wetTail_ = true;
    if (!entry_) snap = true;
    if (snap || !IsWeatherSky(want)) hold_ = false;
    else if (!IsWeatherSky(entry_) && cur_[P::CloudRealKitACov] > 0) hold_ = true;
    entry_ = want;
    Params to = Resolve(*want, a);
    if (hold_) for (P p : SkyLayers()[0].pattern) to[p] = cur_[p];      // 轉陰、轉雨：沿用現在這片雲的花樣，直接變厚、連起來，中間不會先散開
    if (snap) cur_ = to; else Step(to, ds);
    moving_ = Weights(want, snap ? 1.0 : 2.0 * ds);
    for (P p : list_) { if (cur_[p] != to[p]) moving_ = true; a[p] = cur_[p]; }
    GateRain(a);
  }

  /** 這一套天空的完整目標值；base＝遊戲原本的值 */
  Params Resolve(const SkyEntry& e, const Params& base) const {
    Params r = base;
    for (P p : list_) if (std::strncmp(Desc(p).key, "CloudRealKit", 12) == 0) r[p] = Desc(p).def;
    r[P::CloudRealKit] = 1;
    for (const auto& o : SkyCommon()) r.Set(o.first, o.second);
    for (const auto& o : e.ov) r.Set(o.first, o.second);
    if (!(r[P::CloudRealKitUCov] > 0)) r[P::CloudRealKitUThickM] = kSkyMinUThickM;      // 沒有積雲時厚度沒有作用；停在最薄，要長出來時才不會一下冒出整朵
    for (P p : list_) if (Pinned(p)) r[p] = base[p];
    return r;
  }

private:
  /** 光色權重往目標走 step；回傳還沒到 */
  bool Weights(const SkyEntry* want, double step) {
    const auto go = [step](double& w, double to) { w = w < to ? std::fmin(to, w + step) : std::fmax(to, w - step); return w != to; };
    const bool own = want && want->ownLight, k = go(keyW_, own || IsWeatherSky(want) ? 0.0 : 1.0), l = go(lookW_, own ? 0.0 : 1.0);
    return k || l;
  }
  /** 灰雲蓋滿的天空（陰、雨、雷雨、霧）：和其他天空之間用灰雲幕交接。多雲不算，它和晴天一樣是一般的元件天空 */
  static bool IsWeatherSky(const SkyEntry* e) { return e && e != WeatherSky(static_cast<int>(EWeather::Cloudy)) && IsFixedSky(e); }
  /** 由天氣決定的天空（多雲、陰、雨、雷雨、霧）：換過去、換回來都用天氣的過渡時間 */
  static bool IsFixedSky(const SkyEntry* e) {
    for (int t = 0; e && t < static_cast<int>(EWeather::Count); t++) if (e == WeatherSky(t)) return true;
    return false;
  }
  static bool IsKit(P p) { return std::strncmp(Desc(p).key, "CloudRealKit", 12) == 0; }
  static bool IsCover(P p) { return p == P::CloudRealKitACov || p == P::CloudRealKitBCov || p == P::CloudRealKitUCov || p == P::CloudRealKitCAmt || p == P::CloudRealKitRain; }

  /** 雲夠厚才下雨、打雷 */
  void GateRain(Params& a) {
    const bool grey = IsWeatherSky(entry_);
    if (grey) wetTail_ = false;
    else if (!(a[P::WeatherRain] > 0) && !(a[P::WeatherLightning] > 0)) wetTail_ = false;
    if (!grey && !wetTail_) return;      // 剛從雨天換過來：雨跟著灰雲一起退，不要落在藍天下
    const double k = Ease((cur_[P::CloudRealKitACov] - 0.5) / 0.4) * cur_[P::CloudRealKitFull];
    if (k >= 1 || (grey && Pinned(P::CloudRealKitACov))) return;
    a[P::WeatherRain] *= k;
    a[P::WeatherLightning] *= k;
  }

  /** 一般天氣 ↔ 陰雨的交接。灰雲幕（front_）沒滿以前，下面的雲只會變多、不會變少；兩種雲是兩個材質，一邊到 0 才換另一邊 */
  void Swap(const SkyEntry* want, Params& a, double ds) {
    if (IsWeatherSky(entry_) && !IsWeatherSky(want)) wetTail_ = true;
    const double rain = a[P::WeatherRain];
    const bool grey = IsWeatherSky(want);
    entry_ = want;
    moving_ = true;
    Params to = want ? Resolve(*want, a) : a;
    if (want && !(to[P::CloudRealKit] > 0.5)) { swap_ = false; return; }      // 拍圖清單固定用原本的雲
    bool on = cur_[P::CloudRealKit] > 0.5, below = false;      // below＝下面的雲已經是目標的樣子
    const bool covered = front_ >= 1;
    if (want && on) {
      bool same = true;
      for (P p : list_) same = same && (cur_[p] == to[p] || p == P::CloudRealKitFront);
      below = same || (grey && cur_[P::CloudRealKitACov] >= 1 && cur_[P::CloudRealKitFull] >= 1 && SamePattern(to));
      if (covered || below) { Step(to, ds); Weights(want, 2.0 * ds); }      // 光色和雲同時換，中間不會一下亮一下暗
      if (same && front_ <= 0) { swap_ = false; moving_ = false; }
    } else if (want) {      // 舊雲淡掉，換成元件雲
      Weights(want, 1.0);      // 元件雲還沒出來，光色檔本來就沒有作用
      for (P p : list_) if (!IsKit(p)) Move(p, to[p], ds);
      if (covered) old_ -= 5.0 * ds;
      if (old_ <= 0) {      // 元件雲的樣子直接到位，雲量從 0 開始
        old_ = 0;
        for (P p : list_) if (IsKit(p)) cur_[p] = IsCover(p) && !Pinned(p) ? 0.0 : to[p];
        if (!Pinned(P::CloudRealKitUThickM)) cur_[P::CloudRealKitUThickM] = kSkyMinUThickM;
      }
    } else if (on) {      // 元件雲散掉，換回原本的雲
      if (covered) {
        bool gone = true;
        for (P p : list_) if (IsKit(p)) to[p] = IsCover(p) ? 0.0 : cur_[p];
        Step(to, ds);
        for (P p : list_) gone = gone && !(IsCover(p) && cur_[p] > 0);
        if (gone) { cur_[P::CloudRealKit] = 0; old_ = 0; }
      }
    } else {
      old_ = old_ + 5.0 * ds < 1 ? old_ + 5.0 * ds : 1;
      bool same = true;
      for (P p : list_) if (!IsKit(p)) { Move(p, a[p], ds); same = same && cur_[p] == a[p]; }
      below = old_ >= 1;
      if (below && same && front_ <= 0 && (rain <= 0 || rain == lastRain_)) { swap_ = false; primed_ = true; moving_ = false; lastRain_ = rain; return; }      // 原本的雨還在退：等它退完
    }
    front_ += (below ? -4.0 : 4.0) * ds;
    front_ = front_ < 0 ? 0 : front_ > 1 ? 1 : front_;
    lastRain_ = rain;
    on = cur_[P::CloudRealKit] > 0.5;
    for (P p : list_) if (on || !IsKit(p)) a[p] = cur_[p];
    a[P::CloudRealKit] = on ? 1 : 0;
    a[P::CloudRealKitFront] = front_;
    const double k = on ? Ease((cur_[P::CloudRealKitACov] - 0.5) / 0.4) * cur_[P::CloudRealKitFull] : 0.0;
    a[P::WeatherRain] *= k;
    a[P::WeatherLightning] *= k;
    if (!on) for (P p : {P::CloudRealDens, P::CloudRealSkyMid, P::CloudRealSkyCir, P::CloudRealCirAmt, P::CloudRealRainExt}) a[p] *= Ease(old_);
  }
  bool SamePattern(const Params& to) const {
    for (P p : SkyLayers()[0].pattern) if (cur_[p] != to[p]) return false;
    return true;
  }

  bool Pinned(P p) const { return pinned_[static_cast<int>(p)]; }
  void Control(P p) { bool& c = controlled_[static_cast<int>(p)]; if (!c) { c = true; list_.push_back(p); } }

  const SkyEntry* Want(const Params& a, double realDt, bool& snap) {
    const int pick = a.I(P::WeatherSkyPick);
    if (a.I(P::CloudLook) != 1) return nullptr;
    const SkyTime t = ToSkyTime(a);
    const long long day = SkyDayNumber(t.year, t.month, t.day);
    const double now = static_cast<double>(day) * 24.0 + t.hourLocal, rate = a[P::TimeRate] > 0 ? a[P::TimeRate] : 0;
    const double off = std::fabs(now - lastHours_ - realDt * rate / 3600.0);
    const bool hand = off > kSkyHandHours;
    lastHours_ = now;      // 固定用一種天空的天氣也要記：不然切回晴天時會以為時刻跳了好幾個小時，整片天空一格就換掉
    if (hand && entry_) handT_ = 3.0 * kSkyHandSec;
    if (const SkyEntry* w = WeatherSky(a.I(P::WeatherType))) return w;
    if ((!a.B(P::WeatherSkyAuto) && pick == 0) || a.I(P::WeatherType) != 0) return nullptr;
    if (off > kSkyJumpHours && !swap_ && !IsFixedSky(entry_)) snap = true;
    if (pick > 0) {
      for (const SkyEntry& e : *table_) if (e.id == pick) return &e;
      return nullptr;      // 沒有這個編號：用原本的天空
    }
    const double key[4] = {static_cast<double>(day), a[P::TimeLatitude], a[P::TimeLongitude], a[P::TimeUtcOffset]};
    if (std::memcmp(key, sunKey_, sizeof key) != 0) { sun_ = SunHoursFor(a); std::memcpy(sunKey_, key, sizeof key); }
    double lead = snap ? 0.0 : BlendRealSec(a) * rate / 3600.0;
    if (lead > 2.5) lead = 2.5;
    // 拍照單的天空：剛打開、用選單改時刻、從陰雨換回晴天時，照時刻挑；之後在它的範圍內維持不變
    const double rel = t.hourLocal - sun_.set;
    const auto in = [rel](const SkyEntry& e) { return rel >= e.from && rel < e.to; };
    if (entry_ && !snap && !hand && !IsWeatherSky(entry_) && in(*entry_)) return entry_;
    if (snap || hand || !entry_ || IsFixedSky(entry_)) for (const SkyEntry& e : *table_) if (in(e)) return &e;
    return PickSky(*table_, a.I(P::WeatherSkySeed), SkySlotAt(day, t.hourLocal, sun_, lead));
  }

  void Move(P p, double to, double ds) {
    const double cap = 2.0 * ds * SkyFull(p), d = to - cur_[p];
    cur_[p] = std::fabs(d) <= cap ? to : cur_[p] + (d > 0 ? cap : -cap);
  }
  void MoveCover(const SkyLayer& l, double to, double ds) {
    if (l.cov == P::CloudRealKitUCov && to <= 0 && cur_[l.cov] > 0 && !Pinned(P::CloudRealKitUThickM)) {
      // 著色器裡積雲的量趨近 0 時，圖上最高的那些仍然在（減的是 0.6）：先壓扁，再關掉
      Move(P::CloudRealKitUThickM, kSkyMinUThickM, ds);
      if (cur_[P::CloudRealKitUThickM] > kSkyMinUThickM) { if (cur_[l.cov] > 0.01) Move(l.cov, 0.01, ds); return; }
    }
    Move(l.cov, to, ds);
  }
  void Step(const Params& to, double ds) {
    for (P p : list_) if (Pinned(p)) cur_[p] = to[p];
    cur_[P::CloudRealKit] = to[P::CloudRealKit];
    bool done[kParamCount] = {}, busy = false, ragOff = false;
    for (const SkyLayer& l : SkyLayers()) {
      done[static_cast<int>(l.cov)] = true;
      for (P p : l.pattern) done[static_cast<int>(p)] = true;
      for (P p : l.body) done[static_cast<int>(p)] = true;
      const bool isA = l.cov == P::CloudRealKitACov, isU = l.cov == P::CloudRealKitUCov;
      bool differ = false;
      for (P p : l.pattern) if (cur_[p] != to[p]) differ = true;
      const bool seen = cur_[l.cov] > 0;
      if (differ && !(seen && Pinned(l.cov))) {
        const bool rag = kSkyADirShared && isA && cur_[P::CloudRealKitADir] != to[P::CloudRealKitADir] && !Pinned(P::CloudRealKitARag) &&
                         cur_[P::CloudRealKitARag] > 0 && (cur_[P::CloudRealKitBCov] > 0 || cur_[P::CloudRealKitUCov] > 0);
        if (seen) {
          if (busy) continue;      // 等前一層換完
          busy = true;
          MoveCover(l, 0, ds);
          if (rag && cur_[l.cov] <= cur_[P::CloudRealKitARag] / 3.0) ragOff = true;      // 和雲量差不多同時到 0
        } else if (rag) {
          ragOff = true;
        } else {      // 上一格就已經是 0：換花樣，這一格仍然是 0，下一格才長出來
          for (P p : l.pattern) cur_[p] = to[p];
          for (P p : l.body) cur_[p] = to[p];
          if (isU) cur_[P::CloudRealKitUThickM] = Pinned(P::CloudRealKitUThickM) ? to[P::CloudRealKitUThickM] : kSkyMinUThickM;
        }
        continue;
      }
      // 花樣一樣（或雲量被固定住、不能降到 0：花樣保持不動）
      const bool growU = isU && !(to[l.cov] > 0);
      for (P p : l.body) {
        if (growU && p == P::CloudRealKitUThickM) continue;      // 由 MoveCover 壓扁
        if (!seen && p != P::CloudRealKitUThickM) cur_[p] = to[p];
        else if (seen) Move(p, to[p], ds);
      }
      if (!seen && isU && !Pinned(P::CloudRealKitUThickM)) cur_[P::CloudRealKitUThickM] = kSkyMinUThickM;
      MoveCover(l, to[l.cov], ds);
    }
    for (P p : list_) if (!done[static_cast<int>(p)]) Move(p, ragOff && p == P::CloudRealKitARag ? 0.0 : to[p], ds);
  }

  const std::vector<SkyEntry>* table_;
  std::vector<P> list_;
  bool controlled_[kParamCount] = {}, pinned_[kParamCount] = {};
  Params cur_;
  const SkyEntry* entry_ = nullptr;
  bool moving_ = false;
  bool swap_ = false, primed_ = false;      // 正在和原本的雲交接；上一格是原本的雲（剛打開時不是，直接到位）
  double old_ = 1, front_ = 0, lastRain_ = 0;      // 原本的雲剩多少、灰雲幕多滿
  double lastHours_ = 0, keyW_ = 1, lookW_ = 1, handT_ = 0, wxT_ = 0;
  bool hold_ = false;      // 灰雲沿用換天氣前那片雲的花樣
  bool wetTail_ = false;      // 換掉雨天的天空了，遊戲原本的雨還在退
  SunHours sun_;
  double sunKey_[4] = {-1, -1, -1, -1};
};

}  // namespace azrw
