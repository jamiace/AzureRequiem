// AzrDuskKeys（日落到入夜的光色內插）的單元測試。編譯：見 tools/ue/run-weather-tests.sh。用法：dusk_keys_test <repo 根目錄>
//   --at <太陽仰角> ：印出那個太陽高度套用後的參數（JSON），給雲端預覽用
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>

#include "Core/AzrDuskKeys.h"
#include "Core/AzrSkyVariation.h"
#include "Core/AzrJsonLite.h"

using namespace azrw;

static int gFail = 0, gPass = 0;
static void Ok(const char* what, bool ok, const std::string& extra = "") {
  std::printf("%s %s%s%s\n", ok ? "PASS" : "FAIL", what, extra.empty() ? "" : "  — ", extra.c_str());
  (ok ? gPass : gFail)++;
}
static double Sm(double a, double b, double x) { const double t = std::min(1.0, std::max(0.0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

// 導演程式最後真的送進引擎的值（照 AzrWeatherDirector.cpp 的 DuskLift、DuskSea、SkyRayleighAt、SkyOzoneAt、曝光、對比重寫）
struct Eff { double ray, oz, ev, con, sky, sea; };
static Eff Effective(const Params& p, double el, double ft) {
  const bool sky = p[P::CloudRealSky] > 0.5, kit = p[P::CloudRealKit] > 0.5;
  const double lift = sky ? (1 - (kit ? Sm(7, 18, el) : Sm(5, 15, el))) * Sm(-6, 0, el) : 0, sea = sky ? (1 - Sm(7, 18, el)) * Sm(-14, -8, el) : 0, air = sky ? (1 - Sm(10, 18, el)) * Sm(-6, 0, el) : 0;
  const double oz1 = p[P::SkyDuskOzone] + (kit ? 0.0012 * std::min(1.0, std::max(0.0, (el - 4) / 2)) : 0.0045 * Sm(6, 11, el));
  auto lerp = [](double a, double b, double t) { return a + (b - a) * t; };
  return {lerp(p[P::SkyRayleighScale], p[P::SkyDuskRayleigh], air), lerp(p[P::SkyOzone], oz1, air),
          p[P::PostExposureBias] + 1.25 * lift - (sky ? 0.6 * Sm(8000, 28000, ft) * std::min(1.0, std::max(0.0, (el - 2) / 15)) : 0),
          lerp(p[P::PostContrast], std::min(p[P::PostContrast], 1.0), lift), p[P::SkyLightIntensity] * (1 + sea), p[P::OceanReflection] * (1 + 1.5 * sea)};
}
static double Diff(const Eff& a, const Eff& b) {
  return std::max({std::fabs(a.ray - b.ray) / 0.05, std::fabs(a.oz - b.oz) / 0.005, std::fabs(a.ev - b.ev), std::fabs(a.con - b.con), std::fabs(a.sky - b.sky), std::fabs(a.sea - b.sea)});
}

int main(int argc, char** argv) {
  const std::string root = argc > 1 ? argv[1] : ".";
  std::ifstream f(root + "/ue/Config/AzrDuskKeys.json");
  std::stringstream ss;
  ss << f.rdbuf();
  const std::string text = ss.str();
  DuskKeys k;
  std::string err;
  const bool loaded = k.Load(text, err);
  Params base;
  base = GameDefaults();
  base[P::CloudRealKit] = 1;
  if (argc > 3 && std::strcmp(argv[2], "--at") == 0) {
    k.enabled = true;
    const double el = std::atof(argv[3]);
    k.Apply(base, el);
    std::printf("%s\n", ToJson(base, "dusk").c_str());
    return loaded ? 0 : 1;
  }
  Ok("讀 ue/Config/AzrDuskKeys.json", loaded, err);
  Ok("預設天氣：晴、寫實外觀、CloudRealSky 1", base.I(P::CloudLook) == 1 && base.I(P::WeatherType) == 0 && base[P::CloudRealSky] == 1);

  bool same = true;
  for (double el = -40; el <= 60; el += 0.5) { Params p = base; k.Apply(p, el); same = same && p == base; }
  Ok("預設關閉：所有太陽高度都逐位元不變", same && !k.enabled);
  k.enabled = true;
  same = true;
  for (double el = k.StartEl(); el <= 80; el += 0.25) { Params p = base; k.Apply(p, el); same = same && p == base; }
  Ok("打開：開始角以上逐位元不變（平常白天 05）", same);
  same = true;
  for (int w = 2; w < 6; w++) { Params q = base; ApplyWeatherType(q, w); q.Set(P::WeatherSkyAuto, 1); SkyVariation v; v.Tick(q, 0, true); same = same && v.DuskKeyWeight() == 0 && v.NightLookWeight() == 1; }      // 由天氣的天空決定不套（導演程式照這個比例混）
  { Params q = base; q[P::CloudRealKit] = 0; Params p = q; k.Apply(p, -3); same = same && p == q; }
  { Params q = base; q[P::CloudLook] = 0; Params p = q; k.Apply(p, -3); same = same && p == q; }
  Ok("打開：陰、雨、雷雨、霧、沒有元件天空、網頁外觀都不變", same);
  { Params q = base; ApplyWeatherType(q, 1); q[P::CloudRealKit] = 1; q[P::WeatherRain] = 0; Params p = q; k.Apply(p, -3); Ok("打開：多雲的日落和晴天用同一組光色", !(p == q) && k.Affects(q, -3)); }
  {      // GreyDusk：雲蓋滿的天空
    Params clear = base, grey = base; grey[P::CloudRealKit] = 1; grey[P::CloudRealKitFull] = 1; bool keep = true; double worst = 0, prev = 0;
    for (double el = -40; el <= 60; el += 0.5) { Params p = clear; GreyDusk(p, el); keep = keep && p == clear; if (el >= 10) { p = grey; GreyDusk(p, el); keep = keep && p == grey; } }
    for (double el = -20; el <= 20; el += 0.05) { Params p = grey; GreyDusk(p, el); if (el > -20) worst = std::max(worst, std::fabs(p[P::PostExposureBias] - prev)); prev = p[P::PostExposureBias]; }
    Params p = grey; GreyDusk(p, -0.5);
    Ok("灰天的日落：沒蓋滿、太陽 10 度以上不變；貼海時雲不受日光；連續", keep && p[P::SunCloudLight] == 0 && worst < 0.06);
  }
  {      // 霧天：濃水氣隨太陽高度連續收淡；其他灰天（水氣 0.03）不變
    Params mist = base; mist[P::CloudRealKit] = 1; mist[P::CloudRealKitFull] = 1; mist[P::SkyRealMie] = 0.15; mist[P::SkyRealAerial] = 0.55; Params o = mist; o[P::SkyRealMie] = 0.03;
    double worst = 0; bool keepGrey = true; Params q = mist; GreyDusk(q, -20);
    for (double el = -19.98; el < 30; el += 0.02) { Params p = mist; GreyDusk(p, el); worst = std::max({worst, std::fabs(p[P::SkyRealMie] - q[P::SkyRealMie]) / 0.3, std::fabs(p[P::SkyRealAerial] - q[P::SkyRealAerial]) / 5, std::fabs(p[P::PostExposureBias] - q[P::PostExposureBias])}); q = p; Params g = o; GreyDusk(g, el); keepGrey = keepGrey && g[P::SkyRealMie] == o[P::SkyRealMie] && g[P::SkyRealAerial] == o[P::SkyRealAerial]; }
    Params p = mist; GreyDusk(p, 30);
    Ok("霧天水氣：白天濃、傍晚收淡，太陽每動 0.02 度變化不到 1.5%；陰雨不變", worst < 0.015 && keepGrey && p[P::SkyRealMie] == 0.15 && p[P::SkyRealAerial] == 0.55, json::NumberToString(worst));
  }
  {      // CloudTopLight：爬升穿出雲頂
    Params day = base; day[P::CloudRealKit] = 1; day[P::CloudRealKitACov] = 0.6; day[P::CloudRealKitABaseM] = 1300; Params grey = day; grey[P::CloudRealKitFull] = 1;
    bool keep = true; double worst = 0;
    for (double el : {-3.0, 0.7, 5.0, 25.0, 60.0}) { Params p = day; CloudTopLight(p, el, 400); p[P::CloudRealKitTop] = day[P::CloudRealKitTop]; keep = keep && p == day; p = grey; CloudTopLight(p, el, 8000); keep = keep && p == grey; p = day; CloudTopLight(p, el, 8000, 0); keep = keep && p == day; }
    for (double el : {60.0, -40.0}) { Params q = day; CloudTopLight(q, el, 0); for (double ft = 20; ft <= 30000; ft += 20) { Params p = day; CloudTopLight(p, el, ft); worst = std::max({worst, std::fabs(p[P::CloudRealKitTop] - q[P::CloudRealKitTop]), std::fabs(p[P::MoonWebCloud] - q[P::MoonWebCloud]) / day[P::MoonWebCloud]}); q = p; } }
    Params p = day; CloudTopLight(p, 60, 8000);
    Ok("雲頂收光：400 ft、灰天、自己帶光色的天空都不變；每爬 20 ft 變化不到 1.5%", keep && worst < 0.015 && p[P::CloudRealKitTop] == 1 && p[P::SunCloudLight] == day[P::SunCloudLight], json::NumberToString(worst));
  }
  {      // NightLook：夜晚看得見海和島
    Params clear = base, grey = base; clear[P::CloudRealKit] = grey[P::CloudRealKit] = 1; grey[P::CloudRealKitFull] = 1; bool keep = true; double worst = 0;
    for (double el = -5; el <= 60; el += 0.25) { Params p = clear; NightLook(p, el); p[P::OceanSea22Night] = 0; keep = keep && p == clear; if (el >= -2) { p = grey; NightLook(p, el); keep = keep && p == grey; } }
    { Params p = clear; NightLook(p, -30, 0); keep = keep && p == clear; NightLook(p, -2); keep = keep && p == clear; p = base; p[P::CloudRealKit] = 0; const Params q = p; NightLook(p, -30); keep = keep && p == q; }
    for (const Params& from : {clear, grey}) { double pc = 0, pe = 0; for (double el = -20; el <= 5; el += 0.05) { Params p = from; NightLook(p, el); if (el > -20) worst = std::max({worst, std::fabs(p[P::PostContrast] - pc), std::fabs(p[P::PostExposureBias] - pe)}); pc = p[P::PostContrast]; pe = p[P::PostExposureBias]; } }
    Params p = clear, g = grey; NightLook(p, -30); NightLook(g, -30);
    Ok("夜晚：太陽 -5 度以上（灰天 -2 度）、自己帶光色的天空、沒有元件天空都不變；六種天氣都開夜海；灰天月光弱；連續",
       keep && p[P::OceanSea22Night] == 1 && g[P::OceanSea22Night] == 1 && p[P::PostContrast] == 1 && g[P::MoonWebGround] < p[P::MoonWebGround] && worst < 0.03, json::NumberToString(worst));
  }

  double worst = 0;
  for (double ft : {400.0, 20000.0, 30000.0}) for (double el = -16; el <= 20; el += 0.1) { Params p = base; BakeRealSkyDusk(p, el, ft); worst = std::max(worst, Diff(Effective(p, el, ft), Effective(base, el, ft))); }
  Ok("換成 CloudRealSky 0 前後，送進引擎的值相同", worst < 1e-9, json::NumberToString(worst));

  // 由開始角上面 1 度走到 -20 度，每 0.01 度一步：每個參數每步的變化都很小（沒有跳），CloudRealSky 以外的整數、開關不變
  for (double ft : {400.0, 30000.0}) {
    double jump = 0, effJump = 0;
    std::string who;
    bool disc = true;
    Params prev = base;
    for (int i = static_cast<int>(k.StartEl() * 100) + 100; i >= -2000; i--) {
      const double el = i * 0.01;
      Params p = base;
      k.Apply(p, el, ft);
      effJump = std::max(effJump, Diff(Effective(p, el, ft), Effective(prev, el + 0.01, ft)));
      for (int j = 0; j < kParamCount; j++) {
        const P q = static_cast<P>(j);
        if (q == P::CloudRealSky) continue;
        if (DescAt(j).kind != EKind::Float) { disc = disc && p.v[j] == base.v[j]; continue; }
        if (q == P::SkyRayleighScale || q == P::SkyOzone || q == P::PostExposureBias || q == P::PostContrast || q == P::SkyLightIntensity || q == P::OceanReflection) continue;      // 換算過，看上面的 effJump
        const double d = std::fabs(p.v[j] - prev.v[j]) / (DescAt(j).maxV - DescAt(j).minV);
        if (d > jump) { jump = d; who = DescAt(j).key; }
      }
      prev = p;
    }
    Ok("開始角上面 1 度到 -20 度：每 0.01 度的變化不超過滑桿全長的 0.5%", jump < 0.005, who + " " + json::NumberToString(jump));
    Ok("開始角上面 1 度到 -20 度：曝光、散射、對比、天光、海面反光沒有跳", effJump < 0.03, json::NumberToString(effJump));
    Ok("整數、開關都不變", disc);
  }
  {
    Params a = base, b = base, c = base;
    k.Apply(a, -4.5); k.Apply(b, -14); k.Apply(c, -50);
    Ok("走到關鍵點時等於檔案裡的值", std::fabs(a[P::PostExposureBias] - 4.34) < 1e-9 && std::fabs(b[P::SkyNightStars] - 0.4) < 1e-9 && b[P::PostWhiteTemp] == base[P::PostWhiteTemp]);
    Ok("最後一個關鍵點以下維持不變", b == c);
  }
  {
    // 雲形、時刻、天氣不可以被動到
    Params p = base;
    k.Apply(p, -4);
    bool ok = p[P::TimeHour] == base[P::TimeHour] && p[P::CloudRealKitACov] == base[P::CloudRealKitACov];
    for (int j = 0; j < kParamCount; j++) {
      const std::string key = DescAt(j).key;
      const bool shape = key.rfind("CloudRealKit", 0) == 0 && key.size() > 12 && std::strchr("ABCU", key[12]) && key != "CloudRealKitBeam" && key != "CloudRealKitBeamOff";
      if ((shape || key.rfind("Time", 0) == 0 || key.rfind("Weather", 0) == 0) && p.v[j] != base.v[j]) { ok = false; std::printf("  動到 %s\n", key.c_str()); }
    }
    Ok("不動雲形、時刻、天氣", ok);
  }
  {
    // 時鐘真的走過傍晚
    Params clock = base;
    clock[P::TimeHour] = 17; clock[P::TimeRate] = 60;
    double worstEv = 0, last = 0;
    int n = 0;
    for (int i = 0; i < 60 * 180; i++) {      // 60 倍速、每格 1/60 秒 → 每格 1 遊戲秒，走 3 小時
      AdvanceClock(clock, 1.0 / 60.0);
      Params p = clock;
      const double el = DuskSunElevation(p);
      k.Apply(p, el);
      const double ev = Effective(p, el, 0).ev;
      if (i) worstEv = std::max(worstEv, std::fabs(ev - last));
      last = ev;
      n += k.Affects(clock, el);
    }
    Ok("17:00 走到 20:00（60 倍速）：每格曝光變化小於 0.02 級", worstEv < 0.02 && n > 1000, json::NumberToString(worstEv));
  }
  for (const char* bad : {"{", "{\"format\":\"x\",\"keys\":[]}", "{\"format\":\"AzrDuskKeys\",\"keys\":[{\"sunEl\":1,\"params\":{\"沒有這個\":1}}]}",
                          "{\"format\":\"AzrDuskKeys\",\"keys\":[{\"sunEl\":1,\"params\":{}},{\"sunEl\":2,\"params\":{}}]}",
                          "{\"format\":\"AzrDuskKeys\",\"keys\":[{\"sunEl\":1,\"params\":{\"CloudRealSky\":0.5}}]}",
                          "{\"format\":\"AzrDuskKeys\",\"keys\":[{\"sunEl\":1,\"params\":{\"PostContrast\":99}}]}"}) {
    DuskKeys b;
    b.enabled = true;
    std::string e;
    const bool r = b.Load(bad, e);
    Params p = base;
    b.Apply(p, -3);
    Ok("壞檔：拒收、說原因、不作用", !r && !e.empty() && p == base, e);
  }
  std::printf("\n%d passed, %d failed\n", gPass, gFail);
  return gFail ? 1 : 0;
}
