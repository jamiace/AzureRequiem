#include "Core/AzrDuskKeys.h"

#include <algorithm>
#include <cmath>

#include "Core/AzrJsonLite.h"

namespace azrw {
namespace {
double Smooth(double a, double b, double x) { const double t = std::min(1.0, std::max(0.0, (x - a) / (b - a))); return t * t * (3.0 - 2.0 * t); }
double Mix(double a, double b, double t) { return t >= 1.0 ? b : a + (b - a) * t; }
constexpr double kElStep = 0.01;      // 太陽每走 0.01 度才更新一次：大氣查表不用每格重算【提案】
}  // namespace

double DuskSunElevation(const Params& p) {
  return p.B(P::SunManual) ? p[P::SunManualElevation] : SunPosition(JulianDayUT(ToSkyTime(p)), ToGeo(p)).elevationDeg;
}

void BakeRealSkyDusk(Params& p, double el, double camFt) {
  if (p.I(P::CloudLook) != 1 || !(p[P::CloudRealSky] > 0.0)) return;
  // 不夾範圍：導演程式也是直接相乘，海面反光可以超過滑桿上限
  const bool kit = p[P::CloudRealKit] > 0.5;
  const double on = std::min(1.0, p[P::CloudRealSky]);      // 換天空的途中是 0～1
  const double low = on * Smooth(-6.0, 0.0, el), lift = (1.0 - (kit ? Smooth(7.0, 18.0, el) : Smooth(5.0, 15.0, el))) * low;
  const double sea = on * (1.0 - Smooth(7.0, 18.0, el)) * Smooth(-14.0, -8.0, el), air = (1.0 - Smooth(10.0, 18.0, el)) * low;
  const double ozAdd = kit ? 0.0012 * std::min(1.0, std::max(0.0, (el - 4.0) / 2.0)) : 0.0045 * Smooth(6.0, 11.0, el);
  p[P::SkyRayleighScale] = Mix(p[P::SkyRayleighScale], p[P::SkyDuskRayleigh], air);
  p[P::SkyOzone] = Mix(p[P::SkyOzone], p[P::SkyDuskOzone] + ozAdd, air);
  p[P::PostExposureBias] = p[P::PostExposureBias] + 1.25 * lift - 0.6 * on * Smooth(8000.0, 28000.0, camFt) * std::min(1.0, std::max(0.0, (el - 2.0) / 15.0));
  p[P::PostContrast] = Mix(p[P::PostContrast], std::min(p[P::PostContrast], 1.0), lift);
  p[P::SkyLightIntensity] = p[P::SkyLightIntensity] * (1.0 + sea);
  p[P::OceanReflection] = p[P::OceanReflection] * (1.0 + 1.5 * sea);
  p[P::CloudRealSky] = 0.0;
}

void GreyDusk(Params& p, double el) {
  const double k = p.I(P::CloudLook) == 1 && p[P::CloudRealKit] > 0.5 ? p[P::CloudRealKitFull] : 0.0;
  if (!(k > 0)) return;
  // 轉陰、轉雨時雲約 10 秒就蓋滿，海的灰天水色卻要一分鐘才換完，灰天底下留著一片藍（晴轉雨第 5 秒實拍）：跟著雲蓋滿的程度提早換。灰天本身已是 1、雲散開時不變【提案】
  p[P::OceanSea22Day] = std::max(p[P::OceanSea22Day], Smooth(0.03, 0.30, k) * Smooth(0.82, 0.97, p[P::CloudRealKitACov]));
  const double fog = k * Smooth(0.03, 0.15, p[P::SkyRealMie]) * (1.0 - Smooth(2.0, 14.0, el));      // 霧天的濃水氣：太陽低時光走不進來，會一片黑，收淡、改靠雨霧那層灰【提案】
  if (fog > 0) {
    const double d = Smooth(-5.0, -0.5, el);      // 太陽下山後沒有陽光照亮水氣：和其他灰天一樣淡，不然海平線一條深藍黑帶（6c3007f 實拍 18:30）
    p[P::SkyRealMie] = Mix(p[P::SkyRealMie], Mix(0.03, 0.05, d), fog); p[P::SkyRealAerial] = Mix(p[P::SkyRealAerial], Mix(0.6, 1.5, d), fog);
    p[P::SkyMultiScatter] = Mix(p[P::SkyMultiScatter], Mix(1.0, 2.0, d), fog); p[P::CloudRealKitRain] = Mix(p[P::CloudRealKitRain], Mix(0.0, 1.0, d), fog);      // 太陽下山後不要遠方雨幕：雨幕比雲暗，海平線上一段一段的黑帶就是它（18:30 實拍，暗的方位和雨幕完全對得上）
    p[P::PostExposureBias] = p[P::PostExposureBias] + (0.7 * d - 1.0) * fog;      // -1：白天的底加亮了 1 級，傍晚維持原本的亮度
  }
  p[P::SunCloudLight] = p[P::SunCloudLight] * (1.0 - k * (1.0 - Smooth(0.0, 10.0, el)));
  p[P::PostExposureBias] = p[P::PostExposureBias] - 1.6 * k * (1.0 - Smooth(-1.0, 8.0, el)) * Smooth(-5.0, -1.0, el);
}

void NightLook(Params& p, double el, double weight) {
  if (p.I(P::CloudLook) != 1 || !(p[P::CloudRealKit] > 0.5) || !(weight > 0) || el >= -2) return;
  const double grey = p[P::CloudRealKitFull];      // 換天氣的途中是 0～1，光色跟著慢慢換
  const double k = weight * (1.0 - Mix(Smooth(-11.0, -5.0, el), Smooth(-8.0, -2.0, el), grey));      // 灰天沒有晚霞，早一點接上，中間才不會先黑一段
  p[P::OceanSea22Night] = Mix(p[P::OceanSea22Night], 1.0, weight);      // 著色器自己依太陽 -4～-9 度漸入，-2 度就打開不會跳
  const auto to = [&](P q, double v) { p[q] = Mix(p[q], v, k); };
  to(P::PostContrast, 1.0);
  to(P::PostWhiteTemp, 8000);
  to(P::PostSaturation, Mix(1.05, 0.8, grey));
  to(P::PostExposureBias, 0.7);
  to(P::MoonWebGround, Mix(0.24, 0.03, grey));      // 灰雲蓋滿：月亮透不下來，海上也沒有月光路（AzrOceanV2.ush 依照度收掉）
  to(P::SkyNightFine, 1);
}

void CloudTopLight(Params& p, double el, double camFt, double weight) {
  if (p.I(P::CloudLook) != 1 || !(p[P::CloudRealKit] > 0.5)) return;
  const double kit = weight * (1.0 - p[P::CloudRealKitFull]), open = Smooth(0.0, 0.4, p[P::CloudRealKitACov]), h = camFt * 0.3048 - p[P::CloudRealKitABaseM];
  const double night = kit * (1.0 - Smooth(-14.0, -8.0, el));
  const double in = open * Smooth(-300.0, 500.0, h);
  p[P::CloudRealKitTop] = std::max(p[P::CloudRealKitTop], kit);      // 白天的雲頂明暗只交給著色器的 KitTop（它自己依鏡頭高度、太陽高度漸入），這裡不再另外收日光
  // 多雲（連片雲蓋九成以上）的下午：關鍵格的光色是替開闊的天配的，雲底只剩藍天光，一片寶藍；補一點暖、轉灰。太陽貼海時本來就有夕陽，收掉
  const double cloudy = kit * Smooth(0.88, 0.96, p[P::CloudRealKitACov]) * (1.0 - Smooth(9.0, 15.0, el)) * Smooth(0.5, 4.0, el);
  if (cloudy > 0) { p[P::CloudRealKitTeal] = Mix(p[P::CloudRealKitTeal], 0.6, cloudy); p[P::CloudRealKitWarm] = Mix(p[P::CloudRealKitWarm], 0.8, cloudy); }
  if (night > 0) p[P::MoonWebCloud] = p[P::MoonWebCloud] * Mix(1.0, Mix(0.55, 0.25, in), night);
}

bool DuskKeys::Load(const std::string& text, std::string& err) {
  keys_.clear();
  used_.clear();
  json::Value root;
  if (!json::Parse(text, root, err)) return false;
  const json::Value *fmt = root.Find("format"), *list = root.Find("keys"), *start = root.Find("startEl");
  if (!fmt || fmt->str != "AzrDuskKeys") { err = "format 不是 AzrDuskKeys"; return false; }
  if (!list || !list->IsArray() || list->arr.empty()) { err = "沒有 keys"; return false; }
  std::vector<Key> keys;
  bool used[kParamCount] = {};
  for (const json::Value& k : list->arr) {
    const json::Value *el = k.Find("sunEl"), *set = k.Find("params");
    if (!el || !el->IsNumber() || !set || !set->IsObject()) { err = "關鍵點缺 sunEl 或 params"; return false; }
    if (!keys.empty() && !(el->num < keys.back().el)) { err = "sunEl 要由高到低、不能重複"; return false; }
    Key out;
    out.el = el->num;
    for (const auto& kv : set->obj) {
      const int i = FindParam(kv.first);
      if (i < 0 || !kv.second.IsNumber()) { err = "不認得的參數或不是數字：" + kv.first; return false; }
      if (DescAt(i).kind != EKind::Float || static_cast<P>(i) == P::CloudRealSky) { err = "只能內插連續的數值：" + kv.first; return false; }
      if (ClampParam(static_cast<P>(i), kv.second.num) != kv.second.num) { err = "超出範圍：" + kv.first; return false; }
      out.set.emplace_back(static_cast<P>(i), kv.second.num);
      used[i] = true;
    }
    std::sort(out.set.begin(), out.set.end());
    keys.push_back(std::move(out));
  }
  const double s = start ? start->NumberOr(8.0) : 8.0;
  if (!(s > keys.front().el)) { err = "startEl 要高於第一個關鍵點"; return false; }
  startEl_ = s;
  keys_ = std::move(keys);
  for (int i = 0; i < kParamCount; i++) if (used[i]) used_.push_back(static_cast<P>(i));
  return true;
}

double DuskKeys::Value(const Key& k, P p, double base) {
  const auto it = std::lower_bound(k.set.begin(), k.set.end(), p, [](const std::pair<P, double>& a, P b) { return a.first < b; });
  return it != k.set.end() && it->first == p ? it->second : base;
}

bool DuskKeys::Affects(const Params& p, double el) const {
  return enabled && !keys_.empty() && el < startEl_ && p.I(P::CloudLook) == 1 && p[P::CloudRealKit] > 0.5;
}

void DuskKeys::Apply(Params& p, double elIn, double camFt) const {
  if (!Affects(p, elIn)) return;
  const double el = std::round(elIn / kElStep) * kElStep;
  BakeRealSkyDusk(p, el, camFt);
  std::size_t i = 0;      // 第 i 個關鍵點是第一個不高於太陽的
  while (i < keys_.size() && keys_[i].el > el) i++;
  const double hi = i == 0 ? startEl_ : keys_[i - 1].el, t = i == keys_.size() ? 0.0 : std::max(0.0, (hi - el) / (hi - keys_[i].el));
  for (P q : used_) {
    const double base = p[q], a = i == 0 ? base : Value(keys_[i - 1], q, base), b = i == keys_.size() ? a : Value(keys_[i], q, base);
    p[q] = Mix(a, b, t);
  }
  // 關鍵點是照晴天的碎雲配的。多雲幾乎蓋滿：太陽 9 度前後雲底會黑成一片（至少補到 2.6）、滿天雲底藍紫過濃（飽和收三成）、透過整片雲的月光太亮（減半）【提案】
  // 用雲量當開關，換天氣時才不會跳
  const double full = Smooth(0.90, 0.96, p[P::CloudRealKitACov]) * (1.0 - Smooth(8.5, startEl_, el)), lit = 2.6 * full * Smooth(-4.0, 0.0, el);
  if (p[P::CloudRealKitShade] < lit) p[P::CloudRealKitShade] = lit;
  p[P::PostSaturation] = p[P::PostSaturation] * (1.0 - 0.3 * full * Smooth(-9.0, -5.0, el));
  p[P::CloudRealKitMoon] = p[P::CloudRealKitMoon] * (1.0 - 0.5 * full);
}

}  // namespace azrw
