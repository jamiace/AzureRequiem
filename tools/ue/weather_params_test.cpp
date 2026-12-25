// AzrWeather 參數組、JSON、天氣預設、時間流動、天氣轉換、雲層上下界、MPC 清單、自動截圖清單的單元測試（純 C++，雲端 g++ 跑）。
// 編譯：見 tools/ue/run-weather-tests.sh
// 額外用法：
//   weather_params_test --dump-mpc   印出 ue/Config/AzrWeather_MPC.json 應有的內容
//   weather_params_test --dump-md    印出 README 的參數表（Markdown）
//   weather_params_test <repo 根目錄>  一般測試；有給根目錄時也檢查 ue/Config/AzrWeather_MPC.json 和程式一致
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <set>
#include <sstream>
#include <string>

#include "Core/AzrJsonLite.h"
#include "Core/AzrShotList.h"
#include "Core/AzrWeatherMpc.h"
#include "Core/AzrWeatherParams.h"
#include "Core/AzrWebSky.h"

using namespace azrw;

static int gFail = 0, gPass = 0;
static void Ok(const char* what, bool ok, const std::string& extra = "") {
  std::printf("%s %s%s%s\n", ok ? "PASS" : "FAIL", what, extra.empty() ? "" : "  — ", extra.c_str());
  (ok ? gPass : gFail)++;
}
static void Near(const char* what, double got, double want, double tol) {
  char b[160];
  std::snprintf(b, sizeof b, "got %.9g want %.9g", got, want);
  Ok(what, std::fabs(got - want) <= tol, b);
}

static const char* KindName(EKind k) {
  switch (k) { case EKind::Float: return "連續"; case EKind::Int: return "整數"; case EKind::Bool: return "開關"; case EKind::Enum: return "選項"; case EKind::Angle: return "角度"; }
  return "?";
}

static void DumpMarkdown() {
  ECat last = ECat::Count;
  for (int i = 0; i < kParamCount; i++) {
    const ParamDesc& d = DescAt(i);
    if (d.cat != last) {
      last = d.cat;
      std::printf("\n#### %s\n\n| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |\n|---|---|---|---|---|---|---|---|---|\n", CategoryLabel(d.cat));
    }
    std::printf("| `%s` | %s | %s | %s | %s～%s | %s%s | %s | %s | %s |\n", d.key, d.label, d.unit, KindName(d.kind), json::NumberToString(d.minV).c_str(),
                json::NumberToString(d.maxV).c_str(), json::NumberToString(d.def).c_str(), (d.flags & FP) ? "【提案】" : "", (d.flags & FW) ? "✓" : "",
                (d.flags & FM) ? "✓" : "", d.web);
  }
}

int main(int argc, char** argv) {
  if (argc > 1 && std::strcmp(argv[1], "--dump-mpc") == 0) { std::fputs(MpcManifestJson().c_str(), stdout); return 0; }
  if (argc > 1 && std::strcmp(argv[1], "--dump-md") == 0) { DumpMarkdown(); return 0; }

  // ---- 總表自我檢查
  {
    std::set<std::string> keys;
    bool okRange = true, okPrefix = true, okDup = true, okLabel = true;
    std::string bad;
    for (int i = 0; i < kParamCount; i++) {
      const ParamDesc& d = DescAt(i);
      if (!keys.insert(d.key).second) { okDup = false; bad += std::string(d.key) + " "; }
      if (!(d.minV <= d.def && d.def <= d.maxV) || d.step <= 0) { okRange = false; bad += std::string(d.key) + " "; }
      if (d.label[0] == 0) okLabel = false;
      static const char* pre[] = {"Time", "Sun", "Moon", "Sky", "Fog", "Cloud", "Weather", "Ocean", "Post"};
      bool any = false;
      for (const char* p : pre) if (std::strncmp(d.key, p, std::strlen(p)) == 0) any = true;
      if (!any) { okPrefix = false; bad += std::string(d.key) + " "; }
      if ((d.flags & FM) && (std::strncmp(d.key, "Time", 4) == 0 || std::strncmp(d.key, "Weather", 7) == 0)) { okPrefix = false; bad += std::string(d.key) + "(MPC) "; }
      if (FindParam(d.key) != i) okDup = false;
    }
    Ok("table: unique keys", okDup, bad);
    Ok("table: min <= default <= max, step > 0", okRange, bad);
    Ok("table: every key has an MPC/category prefix", okPrefix, bad);
    Ok("table: every label non-empty", okLabel);
    char b[64]; std::snprintf(b, sizeof b, "%d params", kParamCount);
    Ok("table: parameter count", kParamCount > 100, b);
    Ok("FindParam unknown -> -1", FindParam("Nope") == -1);
  }

  // ---- 預設值＝網頁版（雲型 v2 晴天）
  {
    const Params p;
    Near("default CloudBaseFt = web clear 9000", p[P::CloudBaseFt], 9000, 0);
    Near("default CloudTopFt = web clear 16000", p[P::CloudTopFt], 16000, 0);
    Near("default CloudTowerFt = web v2 clear 42000", p[P::CloudTowerFt], 42000, 0);
    Near("default CloudLowFt = web v2 clear 3000", p[P::CloudLowFt], 3000, 0);
    Near("default CloudCoverage = web v2 clear 0.40", p[P::CloudCoverage], 0.4, 0);
    Near("default CloudAltoAmount = web v2 clear 0", p[P::CloudAltoAmount], 0, 0);
    Near("default TimeHour = cloudview 13:00", p[P::TimeHour], 13, 0);
    Near("alto base = top + 1500 m (ft)", p[P::CloudAltoBaseFt], 16000 + 1500 / 0.3048, 25);
    Near("cirrus base = tower + 2500 m (ft)", p[P::CloudCirrusBaseFt], 42000 + 2500 / 0.3048, 25);
  }

  // ---- 網頁天空／光照的換算（AzrWebSky；期望值用 Python 照網頁原始碼另外算的）
  {
    const Params p;
    const Rgb top = WebSunTopIrradianceRel();
    Near("web sun TOA rel R (three-atmosphere solar x sunR2L / 75717)", top.r, 1.912507, 1e-5);
    Near("web sun TOA rel G", top.g, 1.709565, 1e-5);
    Near("web sun TOA rel B", top.b, 1.678597, 1e-5);
    Near("web sun TOA luminance 1.7505", WebSunTopLuminanceRel(), 1.750474, 1e-5);
    const Rgb c = WebSunColor();
    Near("web sun colour G/R 0.8939", c.g, 1.709565 / 1.912507, 1e-6);
    Near("web sun colour B/R 0.8777", c.b, 1.678597 / 1.912507, 1e-6);
    Near("web sun colour luminance 0.9153", WebSunColorLuminance(), 1.750474 / 1.912507, 1e-6);
    // 第六輪：網頁天空散射光 ÷ UE（sky2lum ÷ sun2lum；tools/ue/sea_colour_check.py 同一組數）
    const Rgb sf = WebSkySpectralFactor();
    Near("web sky spectral factor R 1.17031", sf.r, 1.1703141, 1e-6);
    Near("web sky spectral factor G 1.01932", sf.g, 1.0193205, 1e-6);
    Near("web sky spectral factor B 0.98248", sf.b, 0.9824827, 1e-6);
    const Rgb t = WebAtmTransmittance(1.0, 0.5);      // AtmosphereCycle.ts atmTransmittance(1)（H0 0.5 km）
    Near("web atm transmittance zenith R", t.r, 0.9446513, 1e-6);
    Near("web atm transmittance zenith G", t.g, 0.8748642, 1e-6);
    Near("web atm transmittance zenith B", t.b, 0.7760025, 1e-6);
    const Rgb t30 = WebAtmTransmittance(0.5, 0.0);
    Near("web atm transmittance 30 deg sea level B", t30.b, 0.5821585, 1e-6);
    const Rgb g = SunGroundIlluminance(120000, 30);
    Near("sun ground illuminance 30 deg G = 120000/0.9153 x colourG x T x 0.5", g.g, 120000 / (1.750474 / 1.912507) * (1.709565 / 1.912507) * 0.7536911 * 0.5, 1.0);
    Ok("sun ground illuminance below horizon = 0", SunGroundIlluminance(120000, -1).r == 0);
    {
      // 網頁天光表（three-atmosphere irradiance.bin）：格點上＝表值 × skyRadianceToRelativeLuminance（數字由 python numpy 直接讀 bin 算）
      const Rgb e8 = WebSkyIrradianceRel(8.0, 1.0);
      Near("web sky irradiance table 8 km mu 1 R", e8.r, 0.02237074, 2e-7);
      Near("web sky irradiance table 8 km mu 1 B", e8.b, 0.0946055, 5e-7);
      const Rgb e0 = WebSkyIrradianceLux(120000, 0.0, 60.0);
      Near("web sky illuminance sea level sun 60 deg (lux, luminance)", 0.2126 * e0.r + 0.7152 * e0.g + 0.0722 * e0.b, 7046.23, 0.05);
      Ok("web sky illuminance sun -30 deg ~ 0", WebSkyIrradianceLux(120000, 0.0, -30.0).b < 1.0);
      Ok("web sky illuminance falls with height (0 > 8 > 16 km)", WebSkyIrradianceRel(0, 0.8).b > WebSkyIrradianceRel(8, 0.8).b && WebSkyIrradianceRel(8, 0.8).b > WebSkyIrradianceRel(16, 0.8).b);
      const Rgb m = WebSkyIrradianceRel(2.0, 0.8), a0 = WebSkyIrradianceRel(0.0, 0.8), a4 = WebSkyIrradianceRel(4.0, 0.8);
      Near("web sky irradiance: height is linear between 4 km rows (= GPU bilinear)", m.g, 0.5 * (a0.g + a4.g), 1e-12);
      Ok("web sky irradiance: rows 0..6 cover clouds to 24 km", kWebSkyIrrRows == 7 && kWebSkyIrrRowKm == 4.0);
    }
    Near("web haze fog density clear (haze .4, cov .4) = 3e-4*.4/ln2", WebHazeFogDensity(0.4, 0.4), 3e-4 * 0.4 / std::log(2.0), 1e-12);
    Near("web haze fog density cov .3 = half", WebHazeFogDensity(0.4, 0.3), 0.5 * 3e-4 * 0.4 / std::log(2.0), 1e-12);
    Near("web haze fog density cov .2 = 0", WebHazeFogDensity(0.4, 0.2), 0, 0);
    Near("web haze fog falloff 0.01/ln2", WebHazeFogHeightFalloff(), 0.0144269504, 1e-9);
    Near("web haze albedo .9/1.4", WebHazeAlbedo(), 0.9 / 1.4, 1e-12);
    Near("web phase mean cosine .42*.84-.58*.25 = .2078", WebPhaseMeanCosine(0.84, -0.25, 0.58), 0.2078, 1e-12);
    const FogInscatterUE fi = WebHazeFogInscatter({1, 1, 1}, 0.46 * 1.36);
    Near("fog directional exponent (2g-1)/(1-g) = 4.25", fi.directionalExponent, 4.25, 1e-9);
    Near("fog directional colour per lux = .643*.42*5.25/2pi", fi.directional.r, 0.9 / 1.4 * 0.42 * 5.25 / (2 * 3.14159265358979), 1e-9);
    Near("fog isotropic colour per lux = .643*.58/4pi", fi.isotropic.g, 0.9 / 1.4 * 0.58 / (4 * 3.14159265358979), 1e-9);
    Near("fog sky ambient scale = .643*K/4", fi.skyAmbientScale, 0.9 / 1.4 * 0.46 * 1.36 / 4, 1e-12);
    Near("web fixed EV100 (120000 lux) = log2(120000/1.7505/10) = 12.74", WebFixedEV100(120000), 12.7430008, 1e-6);
    Near("web exposure bias exp 0.7 = log2(.7)", WebExposureBiasEV(0.7), std::log2(0.7), 1e-12);
    Near("default SunDiskAngle = web 2 x 0.004675 x 3 rad (deg)", p[P::SunDiskAngle], 2 * 0.004675 * 3 * 180 / 3.14159265358979, 1e-4);
    Near("default OceanDeepR = linear(#1d)", p[P::OceanDeepR], 0.0122865, 1e-4);
    Near("default OceanDeepG = linear(#56)", p[P::OceanDeepG], 0.0930590, 1e-4);
    Near("default OceanDeepB = linear(#82)", p[P::OceanDeepB], 0.2232280, 1e-4);
    Near("default PostExposureMode = 2 (web)", p[P::PostExposureMode], 2, 0);
    Ok("default web switches on (sun colour, cloud ambient, fog, tonemap)", p.B(P::SunWebColor) && p.B(P::CloudWebAmbient) && p.B(P::FogFromWebHaze) && p.B(P::PostWebTonemap));
    Ok("default no bloom / lens flare / vignette (web has none)", p[P::PostBloom] == 0 && p[P::PostLensFlare] == 0 && p[P::PostVignette] == 0);
    Near("default cloud shadow = web CS_K.clear .78", p[P::SunCloudShadowStrength], 0.78, 0);
    Params r; ApplyWeatherType(r, 3);
    Near("rain cloud shadow = web CS_K.storm .2", r[P::SunCloudShadowStrength], 0.2, 0);
    Params cl; ApplyWeatherType(cl, 1);
    Near("cloudy cloud shadow = web CS_K.cloudy .4", cl[P::SunCloudShadowStrength], 0.4, 0);
    // 第五輪：takram 薄霧後製的輸入（鏡頭在海平面時日光＝SunGroundIlluminance ÷ sin 仰角、天光＝水平照度 × 2π）
    Ok("web haze cutoff: full at 10,000 ft, none at 30,000 ft (clear)", WebHazeCutoff(0.4, 0.4, 3048) == 1 && WebHazeCutoff(0.4, 0.4, 9144) == 0);
    const WebLook lk = WebLookInputs(60, 0), lks = WebLookInputs(60, 1), lkn = WebLookInputs(-20, 0);
    Ok("web look: day clear = PostFX.ts base", lk.s[3] == 1.14 && lk.h[3] == 1.16 && lk.s[0] == 0.96 && lk.vignette == 0.22);
    Ok("web look: storm", std::fabs(lks.h[3] - 0.66) < 1e-9 && std::fabs(lks.vignette - 0.30) < 1e-9);
    Ok("web look: night", std::fabs(lkn.s[3] - 1.12) < 1e-9 && std::fabs(lkn.h[3] - 0.80) < 1e-9);
    const WebHazePost hp = WebHazePostInputs(120000, 30, 0, 0.4, 0.4, 0.46, 12802);
    const Rgb sg = SunGroundIlluminance(120000, 30), se = WebSkyIrradianceLux(120000, 0, 30);
    Near("haze post sun scalar at sea level = ground illuminance / sin(30)", hp.sun.g, sg.g / 0.5, 1e-6 * sg.g);
    Near("haze post sky scalar = 2 pi E", hp.sky.b, se.b * 2 * 3.14159265358979, 1e-6 * se.b);
    Near("haze post density scale 3e-5 x haze", hp.densityScale, 1.2e-5, 1e-15);
    Near("haze post sky light scale = 0.46 x 1.36", hp.skyLightScale, 0.46 * 1.36, 1e-12);
    Near("haze post camera near = web 4 m", hp.cameraNearM, 4.0, 0);
    const WebHazePost hp9 = WebHazePostInputs(120000, 30, 9144, 0.4, 0.4, 0.46, 12802);
    Ok("haze post sun brighter at 30,000 ft than sea level", hp9.sun.b > hp.sun.b && hp9.sun.r > hp.sun.r);
    Ok("haze post sun 0 below horizon", WebHazePostInputs(120000, -2, 0, 0.4, 0.4, 0.46, 1).sun.g == 0);
    const FogInscatterUE fw = WebHazeFogInscatter(hp.sun, hp.skyLightScale, 0.84, -0.25, 0.58, &hp.sky);
    Ok("fog inscatter: web sky term folded in, UE ambient off", fw.skyAmbientScale == 0 && fw.isotropic.b > WebHazeFogInscatter(hp.sun, hp.skyLightScale).isotropic.b * 1.2);
    // 第五輪新開關的預設值：不改畫面（E1 例外：結果逐位元相同，見 cloud_parity_test）
    Ok("round 5 defaults: haze mode 0, aerial fix off, ocean web preview off, sky light / reflection knobs untouched",
       p.I(P::SkyHazeMode) == 0 && !p.B(P::SkyAerialLinearFix) && !p.B(P::OceanWebPreview) && p.I(P::SkyLightCubemapRes) == 0 &&
       p.I(P::SkyLightCaptureTimeSlice) == 0 && p.I(P::CloudReflectionRayMax) == 0);
    Ok("round 5 default: cloud top early-out on (proved image-identical)", p.B(P::CloudTopEarlyOut));
    // 第七輪：網頁的夜晚（NightSky.ts、skyLight.ts、WorldView.ts transitionWeather、VolumetricSky.ts 月光照雲）
    Ok("round 7 defaults: web moon, night dome on, moon march 2 (web), web moon k (ground .24, cloud .1)",
       p.B(P::MoonWebSchedule) && p.B(P::SkyNightDome) && p.I(P::CloudMoonMarch) == 2 && p[P::MoonWebGround] == 0.24 && p[P::MoonWebCloud] == 0.1);
    Ok("night clarity: clear 1/1, cloudy .24/0 (web), rain 0/0 (web storm)",
       p[P::SkyNightStars] == 1 && p[P::SkyNightGalaxy] == 1 && cl[P::SkyNightStars] == 0.24 && cl[P::SkyNightGalaxy] == 0 &&
       r[P::SkyNightStars] == 0 && r[P::SkyNightGalaxy] == 0);
    // 第八輪：網頁 hzC 查表、網頁夜間半球環境光、月光雲影強度
    {
      const Rgb hz = WebHazeSkyRel(0.3048, 61.6, 90);      // 參考值：tools/ue/sky_horizon_check.py 直接用 Bruneton 表算（不經過查表）
      Near("web haze sky table R (1,000 ft, sun 61.6, az 90) vs python", hz.r, 0.0952585, 0.02 * 0.0952585);
      Near("web haze sky table G", hz.g, 0.114785, 0.02 * 0.114785);
      Near("web haze sky table B", hz.b, 0.140732, 0.02 * 0.140732);
      const Rgb a = WebHazeSkyRel(1.0, 10, 30), b = WebHazeSkyRel(1.0, 10, -30), c2 = WebHazeSkyRel(1.0, 10, 330);
      Ok("web haze sky table: azimuth folded (30 = -30 = 330)", a.r == b.r && a.b == b.b && a.g == c2.g);
      const Rgb toward = WebHazeSkyRel(0.3, 5, 0), away = WebHazeSkyRel(0.3, 5, 180);
      Ok("web haze sky table: low sun brighter toward the sun", toward.r > away.r && toward.g > away.g);
      const Rgb lx = WebHazeSkyLux(120000, 0.3048, 61.6, 90);
      Near("web haze sky lux = rel x topLux / sun top rel", lx.g, hz.g * 120000 / WebSunTopLuminanceRel(), 1e-9 * lx.g);
      const WebGroundAmbient day = WebGroundAmbientLux(120000, 30, 0, 1), dusk = WebGroundAmbientLux(120000, -3, 0, 1), night = WebGroundAmbientLux(120000, -20, 0, 1);
      Ok("web ground ambient: 0 in daytime (UE sky light covers it)", day.sky.r == 0 && day.ground.b == 0);
      Ok("web ground ambient: dusk between 0 and night", dusk.sky.g > 0 && dusk.ambDay > 0 && dusk.ambDay < 1);
      Near("web ground ambient: night hemi intensity = .36 x .8 x pi x 1.6 (sunK 1 -> 1)", night.hemiI, 0.36 * 0.8 * 3.14159265358979, 1e-9);
      Ok("web ground ambient: night sky colour = 0x192a46 tint (blue > green > red)", night.sky.b > night.sky.g && night.sky.g > night.sky.r);
      const double nlum = 0.2126 * night.sky.r + 0.7152 * night.sky.g + 0.0722 * night.sky.b;
      char nb[96]; std::snprintf(nb, sizeof nb, "night sky lum %.4g lux", nlum);
      Ok("web ground ambient: night magnitude 100..1000 lux (= 1..10% of UE moon ground ~9,000 lux)", nlum > 100 && nlum < 1000, nb);
      const WebGroundAmbient storm = WebGroundAmbientLux(120000, -20, 1, 1);
      Ok("web ground ambient: storm dimmer (x0.7)", std::fabs(storm.hemiI - night.hemiI * 0.7) < 1e-9);
      Ok("moon cloud shadow k: 0 while sun above -4 or moon below", WebMoonCloudShadowK(0.6, -3, 40) == 0 && WebMoonCloudShadowK(0.6, -20, -1) == 0);
      Ok("moon cloud shadow k: night = strength x moon weight", std::fabs(WebMoonCloudShadowK(0.6, -20, 40) - 0.6 * WebMoonWeight(-20, 40)) < 1e-12 && WebMoonCloudShadowK(0.6, -20, 40) > 0);
      Ok("round 8 defaults: web haze sky on, moon cloud shadow on, web night ambient 1, fog sky cutoff 0 (off)",
         p.I(P::SkyHazeSkySource) == 1 && p.I(P::MoonCloudShadow) == 1 && p[P::SkyGroundNightAmbient] == 1 && p[P::FogSkyCutoffKm] == 0);
    }
    Ok("night amount: 0 above sun 19.8 deg, 1 below -8.63 deg", WebNightAmount(19.8) < 1e-4 && WebNightAmount(25) == 0 && WebNightAmount(-8.7) == 1);
    Near("night amount at sunset = 1 - ease(.15/.49)", WebNightAmount(0), 1 - (0.15 / 0.49) * (0.15 / 0.49) * (3 - 2 * 0.15 / 0.49), 1e-12);
    Near("twilight: star fade half way at sun -5.5 deg", WebTwilight(-5.5, -3, -8), 0.5, 1e-12);
    Ok("twilight: 0 above, 1 below", WebTwilight(-2, -3, -8) == 0 && WebTwilight(-9, -3, -8) == 1);
    Near("web moon hour = hour + 11.1 (13:00 -> 0.1)", WebMoonHour(13), 0.1, 1e-9);
    Near("web moon hour 20:00 -> 7.1", WebMoonHour(20), 7.1, 1e-9);
    Ok("moon weight: 0 while sun above -6, 1 at sun -12 & moon high", WebMoonWeight(-5, 60) == 0 && WebMoonWeight(-12, 60) == 1 && WebMoonWeight(-20, 0) == 0);
    {
      const Rgb mc = WebMoonCloudColor(120000, -20, 80, 0.1);
      const double S = 120000 / WebSunTopLuminanceRel();
      Near("moon on clouds R = .70 x .1 x S", mc.r, 0.70 * 0.1 * S, 1e-6 * S);
      Near("moon on clouds B = 1.15 x .1 x S", mc.b, 1.15 * 0.1 * S, 1e-6 * S);
      Near("moon on clouds k capped at 4", WebMoonCloudColor(120000, -20, 80, 9).g, 0.84 * 4 * S, 1e-6 * S);
      Near("moon light colour luminance (.55, .68, 1)", WebMoonLightColorLuminance(), 0.675466, 1e-6);
      const double g0 = WebMoonGroundLux(120000, -20, 80, 0.24, 0), g1 = WebMoonGroundLux(120000, -20, 80, 0.24, 1);
      Ok("moon ground lux: web ratio .0997 x UE sun at 25 deg (between .6 and 1 of .0997 x top)", g0 > 0.0997 * 120000 * 0.6 && g0 < 0.0997 * 120000);
      Near("moon ground lux: storm x .2", g1, g0 * 0.2, 1e-9 * g0);
      Ok("moon ground lux: 0 in daylight", WebMoonGroundLux(120000, 10, 80, 0.24, 0) == 0);
      Near("display -> luminance at web EV = S / 10", WebDisplayToLuminance(WebFixedEV100(120000), 0), S / 10, 1e-6 * S);
      Near("display -> luminance with cloud exposure .7", WebDisplayToLuminance(WebFixedEV100(120000), WebExposureBiasEV(0.7)), S / 10 / 0.7, 1e-6 * S);
      std::printf("  （參考）網頁月光照地面 UE 照度＝%.1f lux（太陽 120,000 lux、權重 1、晴天）；雲的月光 B＝%.1f\n", g0, mc.b);
    }
  }

  // ---- 夾範圍
  {
    Near("clamp coverage 1.7 -> 1", ClampParam(P::CloudCoverage, 1.7), 1, 0);
    Near("clamp coverage -3 -> 0", ClampParam(P::CloudCoverage, -3), 0, 0);
    Near("clamp int month 12.6 -> 12 (round then clamp)", ClampParam(P::TimeMonth, 12.6), 12, 0);
    Near("clamp int day 4.4 -> 4", ClampParam(P::TimeDay, 4.4), 4, 0);
    Near("clamp enum weather 9 -> 5", ClampParam(P::WeatherType, 9), 5, 0);
    Near("clamp bool 0.7 -> 1", ClampParam(P::SunManual, 0.7), 1, 0);
    Near("angle wraps 370 -> 10", ClampParam(P::CloudWindDir, 370), 10, 1e-12);
    Near("angle wraps -30 -> 330", ClampParam(P::CloudWindDir, -30), 330, 1e-12);
    Near("NaN -> default", ClampParam(P::CloudDensity, NAN), 0.1, 0);
  }

  // ---- 內插
  {
    Params a, b;
    a[P::CloudCoverage] = 0.2; b[P::CloudCoverage] = 0.6;
    a[P::CloudWindDir] = 350; b[P::CloudWindDir] = 10;
    a[P::WeatherType] = 0; b[P::WeatherType] = 3;
    a[P::TimeHour] = 10; b[P::TimeHour] = 14;
    Params m = Lerp(a, b, 0.25);
    Near("lerp float 0.25", m[P::CloudCoverage], 0.3, 1e-12);
    Near("lerp angle shortest arc 350->10 at 0.25 = 355", m[P::CloudWindDir], 355, 1e-9);
    Near("lerp enum t<0.5 keeps a", m[P::WeatherType], 0, 0);
    Near("lerp enum t>=0.5 takes b", Lerp(a, b, 0.5)[P::WeatherType], 3, 0);
    Params w = Lerp(a, b, 0.25, FW);
    Near("lerp FW-only: weather field blended", w[P::CloudCoverage], 0.3, 1e-12);
    Near("lerp FW-only: time field = target", w[P::TimeHour], 14, 0);
    Ok("lerp t=0 == a (all)", Lerp(a, b, 0) == a);
    Ok("lerp t=1 == b (all)", Lerp(a, b, 1) == b);
    Near("lerp angle 10->350 at 0.5 = 0", Lerp(b, a, 0.5)[P::CloudWindDir], 0, 1e-9);
  }

  // ---- JSON 往返
  {
    Params p;
    p[P::CloudCoverage] = 0.123456789012345;
    p[P::TimeHour] = 17.25;
    p[P::WeatherType] = 4;
    p[P::SunManual] = 1;
    p[P::CloudWindDir] = 359.999;
    p[P::PostEVMin] = -3.3;
    const std::string js = ToJson(p, "測試\"引號\\斜線");
    Params q;
    const JsonLoadResult r = FromJson(js, q);
    Ok("json roundtrip: ok", r.ok, r.error);
    Ok("json roundtrip: identical (bit-exact)", q == p);
    Ok("json roundtrip: name with quote/backslash/CJK", r.name == "測試\"引號\\斜線", r.name);
    char b[64]; std::snprintf(b, sizeof b, "%d", r.applied);
    Ok("json roundtrip: all params applied", r.applied == kParamCount, b);
    Ok("json roundtrip: no warnings", r.warnings.empty());
    // 每個內建預設也往返
    bool all = true;
    for (const std::string& k : BuiltinPresetKeys()) {
      Params x; BuiltinPreset(k, x);
      Params y; y[P::CloudCoverage] = 0.99;
      if (!FromJson(ToJson(x, k), y).ok || !(y == x)) { all = false; std::printf("  roundtrip fail: %s\n", k.c_str()); }
    }
    Ok("json roundtrip: every builtin preset", all);
  }
  // ---- JSON 讀檔的容錯
  {
    Params p; p[P::CloudDensity] = 0.33;
    JsonLoadResult r = FromJson(R"({"format":"AzrWeatherPreset","version":1,"name":"x","params":{"CloudCoverage":2,"Bogus":1,"SunManual":true,"CloudBaseFt":"a"}})", p);
    Ok("json partial: ok", r.ok, r.error);
    Near("json partial: clamped 2 -> 1", p[P::CloudCoverage], 1, 0);
    Near("json partial: bool true -> 1", p[P::SunManual], 1, 0);
    Near("json partial: missing key keeps old value", p[P::CloudDensity], 0.33, 0);
    Near("json partial: non-number ignored", p[P::CloudBaseFt], 9000, 0);
    Ok("json partial: 3 warnings (clamp, unknown, non-number)", r.warnings.size() == 3, std::to_string(r.warnings.size()));
    Params before = p;
    r = FromJson("{\"params\": {\"CloudCoverage\": 0.5,}}", p);
    Ok("json syntax error rejected", !r.ok, r.error);
    Ok("json syntax error leaves params untouched", p == before);
    r = FromJson(R"({"format":"Other","params":{}})", p);
    Ok("json wrong format rejected", !r.ok, r.error);
    r = FromJson("\xEF\xBB\xBF{\"CloudCoverage\": 0.25}", p);
    Ok("json flat object + UTF-8 BOM accepted", r.ok && p[P::CloudCoverage] == 0.25, r.error);
    json::Value v; std::string err;
    Ok("json \\u escapes incl. surrogate pair", json::Parse(R"(["\u6674\ud83c\udf24"])", v, err) && v.arr[0].str == "晴\xF0\x9F\x8C\xA4", err);
    Ok("json number forms", json::Parse("[-0.5e-3, 1E2, 0]", v, err) && v.arr[0].num == -0.0005 && v.arr[1].num == 100, err);
    Ok("json rejects leading zero / trailing garbage", !json::Parse("[01]", v, err) && !json::Parse("{} x", v, err));
    Ok("number formatting shortest", json::NumberToString(0.1) == "0.1" && json::NumberToString(16000) == "16000" && json::NumberToString(-0.0) == "0");
  }

  // ---- 內建預設
  {
    Params c; Ok("preset clear exists", BuiltinPreset("clear", c));
    Ok("preset clear == defaults", c == Params());
    Params s; BuiltinPreset("rain", s);
    Near("rain = web storm base 2700", s[P::CloudBaseFt], 2700, 0);
    Near("rain = web storm top 25000", s[P::CloudTopFt], 25000, 0);
    Near("rain = web v2 storm tower 45000", s[P::CloudTowerFt], 45000, 0);
    Near("rain = web storm coverage 0.78", s[P::CloudCoverage], 0.78, 0);
    Near("rain WeatherType = 3", s[P::WeatherType], 3, 0);
    Params cl; BuiltinPreset("cloudy", cl);
    Near("cloudy = web cloudy base 5000", cl[P::CloudBaseFt], 5000, 0);
    Near("cloudy = web v2 cloudy low 2500", cl[P::CloudLowFt], 2500, 0);
    Near("cloudy towerForm[3] 0.76", cl[P::CloudUnderside], 0.76, 0);
    Params m; Ok("mood_towering exists", BuiltinPreset("mood_towering", m));
    Near("mood_towering = web tower 1.6", m[P::CloudTowerAmount], 1.6, 0);
    Near("mood_veil = web cirrus 8", (BuiltinPreset("mood_veil", m), m[P::CloudCirrusAmount]), 8, 0);
    Ok("17 builtin presets (6 weather + 11 web moods)", BuiltinPresetKeys().size() == 17, std::to_string(BuiltinPresetKeys().size()));
    Ok("unknown preset -> false", !BuiltinPreset("nope", m));
    // ApplyWeatherType 只改天氣欄位
    Params p; p[P::TimeHour] = 6.5; p[P::PostSaturation] = 1.3; p[P::CloudViewSamples] = 3;
    ApplyWeatherType(p, 3);
    Near("ApplyWeatherType keeps time", p[P::TimeHour], 6.5, 0);
    Near("ApplyWeatherType keeps grading", p[P::PostSaturation], 1.3, 0);
    Near("ApplyWeatherType keeps quality", p[P::CloudViewSamples], 3, 0);
    Near("ApplyWeatherType sets weather fields", p[P::CloudBaseFt], 2700, 0);
    bool inRange = true;
    for (const std::string& k : BuiltinPresetKeys()) { Params x; BuiltinPreset(k, x); Params y = x; y.ClampAll(); if (!(x == y)) { inRange = false; std::printf("  out of range: %s\n", k.c_str()); } }
    Ok("every builtin preset within ranges", inRange);

    // 外觀開關（第九輪）：遊戲預設＝寫實；切回網頁雲要和總表預設完全相同
    Params g = GameDefaults(); Ok("game default look = real", g.I(P::CloudLook) == 1 && !g.B(P::PostWebTonemap));
    ApplyLook(g, 0); Ok("look 0 restores web defaults exactly", g == Params());
    bool same = true, rin = true;
    for (int t = 0; t < static_cast<int>(EWeather::Count); t++) {
      Params a1 = GameDefaults(); ApplyWeatherType(a1, t); Params c1 = a1; c1.ClampAll(); rin = rin && c1 == a1;
      ApplyLook(a1, 0); Params w1; ApplyWeatherType(w1, t); same = same && a1 == w1;
    }
    Ok("look 0 = web values in every weather", same); Ok("real look values within ranges", rin);
    Params ro; BuiltinPreset("overcast", ro, 1); Ok("real overcast closes the deck", ro[P::CloudRealDeck] == 1 && ro.I(P::CloudLook) == 1);
  }

  // ---- 時間流動
  {
    Params p; p[P::TimeRate] = 60; p[P::TimeHour] = 13;
    AdvanceClock(p, 30);      // 30 秒 × 60 倍 ＝ 30 分
    Near("clock 60x 30 s -> +0.5 h", p[P::TimeHour], 13.5, 1e-12);
    p[P::TimeRate] = 3600; p[P::TimeHour] = 23.5; p[P::TimeYear] = 2026; p[P::TimeMonth] = 12; p[P::TimeDay] = 31;
    AdvanceClock(p, 1);       // 3600 倍 × 1 秒 ＝ ＋1 小時 → 2027-01-01 00:30
    Ok("clock new year rollover", p.I(P::TimeYear) == 2027 && p.I(P::TimeMonth) == 1 && p.I(P::TimeDay) == 1 && std::fabs(p[P::TimeHour] - 0.5) < 1e-9);
    p[P::TimeYear] = 2028; p[P::TimeMonth] = 2; p[P::TimeDay] = 28; p[P::TimeHour] = 23;
    AdvanceClock(p, 2);       // ＋2 小時；2028 閏年 → 2/29 01:00
    Ok("clock leap day 2028-02-29", p.I(P::TimeMonth) == 2 && p.I(P::TimeDay) == 29 && std::fabs(p[P::TimeHour] - 1) < 1e-9);
    p[P::TimeYear] = 2026; p[P::TimeMonth] = 2; p[P::TimeDay] = 28; p[P::TimeHour] = 23;
    AdvanceClock(p, 2);
    Ok("clock non-leap 2026-02-28 -> 03-01", p.I(P::TimeMonth) == 3 && p.I(P::TimeDay) == 1);
    p[P::TimeRate] = 3600; p[P::TimeHour] = 0;
    AdvanceClock(p, 72);      // 一次走 72 小時＝3 天
    Ok("clock multi-day jump", p.I(P::TimeDay) == 4 && std::fabs(p[P::TimeHour]) < 1e-6);
    Params z; z[P::TimeRate] = 0; AdvanceClock(z, 100);
    Ok("clock rate 0 = frozen", z == Params());
    Ok("DaysInMonth 1900-02 = 28, 2000-02 = 29", DaysInMonth(1900, 2) == 28 && DaysInMonth(2000, 2) == 29);
    Params d; d[P::TimeMonth] = 2; d[P::TimeDay] = 31;
    Ok("ToSkyTime clamps Feb 31 -> 28", ToSkyTime(d).day == 28);
  }

  // ---- 天氣轉換
  {
    Params from; Params to; ApplyWeatherType(to, 3);
    to[P::TimeHour] = 18;
    WeatherBlender bl;
    bl.Begin(from, 10);
    Ok("blender active", bl.Active());
    Near("blender t=0 -> from coverage", bl.Applied(to)[P::CloudCoverage], 0.4, 1e-12);
    Near("blender non-weather follows target immediately", bl.Applied(to)[P::TimeHour], 18, 0);
    bl.Tick(5);
    Near("blender half time -> eased 0.5 (midpoint)", bl.Applied(to)[P::CloudCoverage], 0.4 + (0.78 - 0.4) * 0.5, 1e-12);
    bl.Tick(2.5);
    Near("blender 75% -> ease(0.75)=0.84375", bl.Applied(to)[P::CloudCoverage], 0.4 + (0.78 - 0.4) * 0.84375, 1e-12);
    to[P::CloudCoverage] = 0.9;      // 轉換中又改目標
    Near("blender retarget mid-way", bl.Applied(to)[P::CloudCoverage], 0.4 + (0.9 - 0.4) * 0.84375, 1e-12);
    bl.Tick(10);
    Ok("blender finished", !bl.Active() && bl.Applied(to) == to);
    WeatherBlender inst; inst.Begin(from, 0);
    Ok("blender 0 s = instant", !inst.Active() && inst.Applied(to) == to);
  }

  // ---- 元件天空的精簡版材質：build_sky_kit.py 寫死成 0 的名單，和 KitLite 檢查的名單要一樣
  if (argc > 1) {
    std::ifstream f(std::string(argv[1]) + "/ue/Scripts/build_sky_kit.py", std::ios::binary);
    std::stringstream ss; ss << f.rdbuf();
    const std::string py = ss.str();
    const char* mats[] = {"\"M_AzrCloudKitDeck\": (", "\"M_AzrCloudKitSea\": ("};
    for (int v = 0; v < 2; v++) {
      const size_t at = py.find(mats[v]);
      std::set<std::string> off;
      if (at != std::string::npos) {
        const std::string l = py.substr(at + std::strlen(mats[v]), py.find(')', at) - at - std::strlen(mats[v]));
        for (size_t i = l.find('"'); i != std::string::npos; i = l.find('"', l.find('"', i + 1) + 1)) off.insert("CloudRealKit" + l.substr(i + 1, l.find('"', i + 1) - i - 1));
      }
      std::string bad;
      Params base;
      for (int i = 0; i < kParamCount; i++) if (off.count(DescAt(i).key)) base[static_cast<P>(i)] = 0;
      base[v == 0 ? P::CloudRealKitThin : P::CloudRealKitUTuft] = 1;      // 只剩這一種版本能用
      if (off.empty() || KitLite(base) != v + 1) bad += "base ";
      for (int i = 0; i < kParamCount; i++) {
        Params q = base; const std::string key = DescAt(i).key;
        if (key.rfind("CloudRealKit", 0) != 0 || q[static_cast<P>(i)] != 0) continue;
        q[static_cast<P>(i)] = 0.01;
        if ((KitLite(q) == v + 1) == (off.count(key) > 0)) bad += key + " ";
      }
      Ok(v == 0 ? "kit lite deck list matches build_sky_kit.py" : "kit lite sea list matches build_sky_kit.py", bad.empty(), bad);
    }
  }

  // ---- 雲層上下界
  {
    const Params p;
    const CloudLayerKm c = CloudLayerExtent(p);
    const double m150 = 150.0 * 150.0 / (2 * 6360.0);      // 追蹤 150 km（總表預設）、R 6,360 km 的球殼餘裕 1.7689 km
    // 下界 = 3000 ft − 1500 m = 914.4 − 1500 → 夾到 150 m；上界 = 卷雲 50,200＋2,300 ft ＝ 52,500 ft ＝ 16,002 m ＋ 300 m ＋ d²/2R
    Near("cloud layer bottom (km) clear", c.bottomKm, 0.15, 1e-12);
    Near("cloud layer flat-world margin = 150^2/(2*6360) km", c.flatMarginKm, m150, 1e-12);
    Near("cloud layer top (km) clear incl. cirrus", c.bottomKm + c.heightKm, (52500 * 0.3048 + 300) / 1000 + m150, 1e-9);
    Params q; q[P::CloudCirrusAmount] = 0; q[P::CloudLowFt] = 9000;
    const CloudLayerKm d = CloudLayerExtent(q);
    Near("cloud layer bottom = low 9000 ft - 1500 m", d.bottomKm, (9000 * 0.3048 - 1500) / 1000, 1e-12);
    Near("cloud layer top = tower 42000 ft + 300 m + d^2/2R (no cirrus)", d.bottomKm + d.heightKm, (42000 * 0.3048 + 300) / 1000 + m150, 1e-9);
    Params t; t[P::CloudTracingMaxKm] = 100;
    Near("cloud layer margin follows CloudTracingMaxKm (100 km -> 0.786 km)", CloudLayerExtent(t).flatMarginKm, 100.0 * 100.0 / 12720.0, 1e-12);
    Near("cloud layer margin follows planet radius (R 3000 km)", CloudLayerExtent(p, 3000.0).flatMarginKm, 150.0 * 150.0 / 6000.0, 1e-12);
    // 第六輪：高空追蹤距離（CloudTracingHighKm）
    // 高空 300 km：晴天卷雲頂 52,500 ft 遠高於雲海頂 16,000 ft ＋ 7.08 km → 球殼不加厚（和 150 km 相同）
    Near("cloud layer high trace 300 km keeps the shell when the deck fits (clear)", CloudLayerExtent(p, 6360.0, 300.0).flatMarginKm, m150, 1e-12);
    Params nc; nc[P::CloudCirrusAmount] = 0; nc[P::CloudAltoAmount] = 0; nc[P::CloudTowerFt] = 16000;      // 最高層＝雲海頂：要整整 d²/2R
    Near("cloud layer high trace 300 km grows the margin when the deck needs it", CloudLayerExtent(nc, 6360.0, 300.0).flatMarginKm, 300.0 * 300.0 / 12720.0, 1e-9);
    {
      const CloudLayerKm hi = CloudLayerExtent(nc, 6360.0, 300.0);
      Ok("cloud layer high trace: deck top at 300 km inside the shell", nc[P::CloudTopFt] * 0.3048 / 1000.0 + 300.0 * 300.0 / 12720.0 <= hi.bottomKm + hi.heightKm + 1e-9);
    }
    Near("cloud layer explicit trace < 0 = table value", CloudLayerExtent(p, 6360.0, -1.0).flatMarginKm, m150, 1e-12);
    {
      // 遠雲（KitFar）、沒有高空雲：雲層頂收到真的有雲的高度；沒給追蹤距離、高空模式、有高空雲時照舊
      Params k; k[P::CloudLook] = 1; k[P::CloudRealKit] = 1; k[P::CloudRealKitRound] = 1; k[P::CloudRealKitFar] = 1; k[P::CloudRealKitCAmt] = 0; k[P::CloudTracingMaxKm] = 190;
      k[P::CloudRealKitACov] = 0.66; k[P::CloudRealKitABaseM] = 2300; k[P::CloudRealKitAThickM] = 650; k[P::CloudRealKitBCov] = 0.44; k[P::CloudRealKitBBaseM] = 4200; k[P::CloudRealKitBThickM] = 450; k[P::CloudRealKitUCov] = 0;
      const auto top = [](const Params& pk, double trace) { const CloudLayerKm e = CloudLayerExtent(pk, 6360.0, trace); return e.bottomKm + e.heightKm - e.flatMarginKm; };
      Near("kit far: layer top tight (sunset 08)", top(k, 190.0), (4200 + 1.3 * 450 + 120 + 300) / 1000.0, 1e-9);
      Ok("kit far: no trace given = old top", top(k, -1.0) > 12.0);
      Ok("kit far: high mode = old top", top(k, 300.0) > 12.0);
      Params h = k; h[P::CloudRealKitHaze] = 1; Near("kit far: haze keeps 5,200 m", top(h, 190.0), 5.5, 1e-9);
      Params hc = k; hc[P::CloudRealKitCAmt] = 0.5; Ok("kit far: high clouds keep old top", top(hc, 190.0) > 12.0);
      Params f = k; f[P::CloudRealKitFar] = 0; Ok("kit far off = old top", top(f, 190.0) > 12.0);
    }
    const double topM = p[P::CloudTopFt] * 0.3048;
    Ok("trace high: below top+300 m stays low", !CloudTraceHigh(p, topM + 299.0, false));
    Ok("trace high: above top+300 m goes high", CloudTraceHigh(p, topM + 301.0, false));
    Ok("trace high: hysteresis keeps high above top+100 m", CloudTraceHigh(p, topM + 101.0, true) && !CloudTraceHigh(p, topM + 99.0, true));
    Near("trace km low = CloudTracingMaxKm", CloudTraceKm(p, false), 150.0, 1e-12);
    Near("trace km high = CloudTracingHighKm", CloudTraceKm(p, true), 300.0, 1e-12);
    Near("trace sample k high = 2", CloudTraceSampleK(p, true), 2.0, 1e-12);
    Near("trace sample k low = 1", CloudTraceSampleK(p, false), 1.0, 1e-12);
    Params h0; h0[P::CloudTracingHighKm] = 0;
    Ok("trace high off (0) never high", !CloudTraceHigh(h0, 20000.0, true) && CloudTraceKm(h0, true) == 150.0 && CloudTraceSampleK(h0, true) == 1.0);
  }

  // ---- 雜訊位移、演變時鐘的折回；雲的成本估計
  {
    Near("wrap 5000 m: 12345 -> 2345", WrapPeriod(12345.0, kCloudNoisePeriodM), 2345.0, 1e-9);
    Near("wrap 5000 m: -1 -> 4999", WrapPeriod(-1.0, kCloudNoisePeriodM), 4999.0, 1e-9);
    Near("wrap 5000 m: -5000 -> 0", WrapPeriod(-5000.0, kCloudNoisePeriodM), 0.0, 0);
    bool inRange = true;
    for (double v = -1e9; v < 1e9; v += 7.77e6) { const double w = WrapPeriod(v, kCloudNoisePeriodM); if (!(w >= 0 && w < kCloudNoisePeriodM)) inRange = false; }
    Ok("wrap always in [0, period)", inRange);
    Near("evolution period x 0.4 m/s = noise period", kCloudEvolutionPeriodSec * 0.4, kCloudNoisePeriodM, 1e-12);
    const Params p;
    Near("cloud cost estimate default = 1", CloudCostEstimate(p), 1.0, 1e-12);
    Params h; h[P::CloudViewSamples] = 32; h[P::CloudShadowSamples] = 8; h[P::CloudShadowTracingKm] = 100; h[P::CloudTracingMaxKm] = 1000;
    Ok("cloud cost estimate extreme panel values > warn level", CloudCostEstimate(h) > kCloudCostWarn, std::to_string(CloudCostEstimate(h)));
  }

  // ---- MPC 清單
  {
    const auto s = MpcScalars();
    std::set<std::string> n;
    bool uniq = true, pref = true;
    for (const auto& e : s) {
      if (!n.insert(e.name).second) uniq = false;
      static const char* pre[] = {"Sky", "Sun", "Moon", "Fog", "Cloud", "Ocean", "Post"};
      bool any = false;
      for (const char* p : pre) if (e.name.compare(0, std::strlen(p), p) == 0) any = true;
      if (!any) pref = false;
    }
    for (const auto& e : MpcVectors()) if (!n.insert(e.name).second) uniq = false;
    Ok("MPC names unique (scalars+vectors)", uniq);
    Ok("MPC names use Sky/Sun/Moon/Fog/Cloud/Ocean/Post prefixes", pref);
    char b[64]; std::snprintf(b, sizeof b, "%zu scalars, %zu vectors", s.size(), MpcVectors().size());
    Ok("MPC scalar count within UE limit (<= 1024)", s.size() <= 1024, b);
    json::Value v; std::string err;
    Ok("MPC manifest is valid JSON", json::Parse(MpcManifestJson(), v, err), err);
    if (argc > 1) {
      std::ifstream f(std::string(argv[1]) + "/ue/Config/AzrWeather_MPC.json", std::ios::binary);
      std::stringstream ss; ss << f.rdbuf();
      Ok("ue/Config/AzrWeather_MPC.json matches code", f.good() || !ss.str().empty() ? ss.str() == MpcManifestJson() : false,
         "不一致時：weather_params_test --dump-mpc > ue/Config/AzrWeather_MPC.json");
    }
  }

  // ---- 自動截圖清單
  {
    ShotList l; std::string err;
    bool ok = ParseShotList(R"({"out_dir":"D:/Azure_Unreal/ue_shots/t","settle_frames":90,"res":[1920,1080],
      "shots":[{"name":"mid down","pos_ft":[100,-200,10000],"yaw":90,"pitch":-35,"time":13,"preset":"clear","date":[2026,3,20]},
               {"name":"hi","pos_m":[0,0,9144],"settle_frames":10}]})", l, err);
    Ok("shots: parse ok", ok, err);
    if (ok) {
      Ok("shots: 2 entries", l.shots.size() == 2);
      Ok("shots: name sanitized 'mid down' -> 'mid_down' + warning", l.shots[0].name == "mid_down" && l.warnings.size() == 1);
      Near("shots: pos_ft -> m (x)", l.shots[0].posM[0], 30.48, 1e-12);
      Near("shots: pos_ft -> m (alt)", l.shots[0].posM[2], 3048, 1e-9);
      Near("shots: yaw", l.shots[0].yawDeg, 90, 0);
      Ok("shots: date", l.shots[0].date[0] == 2026 && l.shots[0].date[1] == 3 && l.shots[0].date[2] == 20);
      Ok("shots: list settings", l.outDir == "D:/Azure_Unreal/ue_shots/t" && l.settleFrames == 90 && l.resX == 1920 && l.resY == 1080);
      Ok("shots: per-shot settle & hour default", l.shots[1].settleFrames == 10 && l.shots[1].hour < 0 && l.shots[1].preset.empty());
    }
    {
      ShotList e; std::string er;
      bool okE = ParseShotList(R"([{"pos_ft":[0,0,1000],"exec":["profilegpu","stat unit"],"cvars":{"r.VolumetricFog":0},"params":{"CloudDebugNoiseSwap":1,"SkyAerialMode":1}}])", e, er);
      Ok("shots: exec / cvars / params parsed", okE && e.shots[0].exec.size() == 2 && e.shots[0].exec[0] == "profilegpu" && e.shots[0].cvars.size() == 1 &&
         e.shots[0].params.size() == 3 && FindParam(e.shots[0].params[0].first) >= 0 && FindParam(e.shots[0].params[1].first) >= 0, er);
      Ok("shots: exec must be string array", !ParseShotList(R"([{"pos_ft":[0,0,1000],"exec":[1]}])", e, er));
    }
    {
      ShotList u; std::string er;
      auto up = [](const ShotSpec& s) { double v = -1; for (const auto& kv : s.params) if (kv.first == "CloudRealKitUpDet") v = kv.second; return v; };
      const bool okU = ParseShotList(R"([{"name":"a","pos_ft":[0,0,400]},{"name":"b","pos_ft":[0,0,400],"params":{"CloudRealKitUpDet":0}},{"name":"c","pos_ft":[0,0,400],"params":{"CloudRealKitUpDet":2}}])", u, er);
      Ok("shots: near cloud detail defaults to 1, explicit value kept", okU && up(u.shots[0]) == 1 && up(u.shots[1]) == 0 && up(u.shots[2]) == 2, er);
    }
    Ok("shots: bare array accepted", ParseShotList(R"([{"pos_ft":[0,0,1000]}])", l, err) && l.shots[0].name == "shot1", err);
    Ok("shots: missing pos rejected", !ParseShotList(R"([{"name":"a"}])", l, err));
    Ok("shots: altitude > 50,000 ft rejected", !ParseShotList(R"([{"pos_ft":[0,0,60000]}])", l, err));
    Ok("shots: duplicate names rejected", !ParseShotList(R"([{"name":"a","pos_ft":[0,0,1]},{"name":"a","pos_ft":[0,0,2]}])", l, err));
    Ok("shots: bad time rejected", !ParseShotList(R"([{"pos_ft":[0,0,1],"time":25}])", l, err));
    Ok("shots: exposure defaults to fixed, ocean_time 0", ParseShotList(R"([{"pos_ft":[0,0,1]}])", l, err) && l.fixedExposure && l.shots[0].fixedExposure < 0 && l.shots[0].oceanTimeSec == 0, err);
    Ok("shots: exposure auto + per-shot fixed + ocean_time + max wait", ParseShotList(R"({"exposure":"auto","max_wait_seconds":90,"shots":[{"pos_ft":[0,0,1],"exposure":"fixed","ocean_time":12.5}]})", l, err)
       && !l.fixedExposure && l.maxWaitSeconds == 90 && l.shots[0].fixedExposure == 1 && l.shots[0].oceanTimeSec == 12.5, err);
    Ok("shots: bad exposure rejected", !ParseShotList(R"({"exposure":"manual","shots":[{"pos_ft":[0,0,1]}]})", l, err));
    {
      Params h; h[P::SkyHorizonCumulus] = 1; h[P::CloudLook] = 1; h[P::CloudRealKit] = 0; h[P::CloudRealKitFar] = 1;
      Ok("horizon cumulus: storm sky keeps it", HorizonCumulusAmount(h) == 1);
      h[P::CloudRealKit] = 1; Ok("horizon cumulus: off when KitFar draws real far clouds", HorizonCumulusAmount(h) == 0);
      h[P::CloudRealKitFar] = 0; Ok("horizon cumulus: kit without KitFar keeps it", HorizonCumulusAmount(h) == 1);
    }
    const ShotList bm = BookmarkShotList();
    Ok("bookmark shot list = 6", bm.shots.size() == 6 && bm.shots[2].name == "mid_down");
  }

  std::printf("\n%d passed, %d failed\n", gPass, gFail);
  return gFail ? 1 : 0;
}
