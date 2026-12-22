// UE5 體積雲：網頁版（雲型 v2 GLSL，從 VolumetricSky.ts 機械式取出）vs UE 版（ue/Shaders/AzrCloud.ush）逐點比對雲密度
//   由 tools/ue/cloud_parity.py 產生標頭檔並編譯（-I <暫存資料夾>）；直接執行：cloudparity <暫存資料夾>
//   比的項目：各層粗密度（天氣）、這朵雲的高度比例、消光係數；UE 的「保守密度＋讀回」路徑與「整個重算」路徑；
//   每種天氣的垂直剖面、雲底／雲頂高度分布；並寫出剖面資料（slice_*.f32）給 cloud_parity.py 畫圖。
#include "cloud_vec.gen.h"
#include <algorithm>
#include <cstdio>
#include <cstring>
#include <cstdint>
#include <string>
#include <vector>

namespace sl { struct mat4 { float m[16]; }; struct mat3 { float m[9]; }; }
namespace web {
using namespace sl;
#include "web_density.gen.h"
}
namespace ue {
using namespace sl;
#include "ue_density.gen.h"
}
namespace webtone {
using namespace sl;
#include "web_tone.gen.h"
}
namespace uepost {
using namespace sl;
#include "ue_post.gen.h"
}
namespace webhaze {
using namespace sl;
#include "web_haze.gen.h"
}
namespace uehaze {
using namespace sl;
#include "ue_haze.gen.h"
}
// 第七輪：網頁夜空（NightSky.ts）vs AzrNight.ush；網頁月光照雲（VolumetricSky.ts＋takram）vs AzrCloud.ush
//   銀河照片：兩邊都用同一個比對用函式（照片的取樣在 GPU 上，這裡比的是 uv 的算法與合成）
static sl::vec3 testGalaxy(sl::vec2 uv) { return sl::vec3(sl::fract(uv.x * 7.31f), sl::fract(uv.y * 5.17f), 0.25f + 0.5f * uv.x * uv.y); }
namespace webnight {
using namespace sl;
#include "web_night.gen.h"
vec3 webGalaxy(vec2 uv) { return testGalaxy(uv); }
}
namespace uenight {
using namespace sl;
#include "ue_night.gen.h"
}
namespace webmoon {
using namespace sl;
#include "web_moon.gen.h"
}
using sl::vec2; using sl::vec3; using sl::vec4;

static std::string g_dir;
static bool readTex2D(const std::string& p, sl::Tex2D& t) {
  FILE* f = std::fopen(p.c_str(), "rb"); if (!f) return false;
  int n = 0; if (std::fread(&n, 4, 1, f) != 1) return false;
  for (int i = 0; i < n; ++i) {
    int wh[2]; if (std::fread(wh, 4, 2, f) != 2) return false;
    t.W.push_back(wh[0]); t.H.push_back(wh[1]);
    std::vector<float> d(size_t(wh[0]) * wh[1] * 4);
    if (std::fread(d.data(), 4, d.size(), f) != d.size()) return false;
    t.mips.push_back(std::move(d));
  }
  std::fclose(f); return true;
}
static bool readTex3D(const std::string& p, sl::Tex3D& t) {
  FILE* f = std::fopen(p.c_str(), "rb"); if (!f) return false;
  if (std::fread(&t.N, 4, 1, f) != 1) return false;
  t.d.resize(size_t(t.N) * t.N * t.N);
  bool ok = std::fread(t.d.data(), 4, t.d.size(), f) == t.d.size(); std::fclose(f); return ok;
}

// 一種天氣（VolWeather＋雲型 v2；數值照 src/render/VolumetricSky.ts、skyMood.ts）
struct Preset {
  const char* name;
  float baseFt, topFt, towerFt, lowFt, coverage, density, alto, cirrus, cirrusExp;
  float tf[4]; float mood[3]; float scattering, absorption; float offX, offY;
};
static const float FT = 0.3048f;
static const Preset PRESETS[] = {
  // 晴天（積雲晴天＝預設樣貌）：VOL_WEATHER.clear ＋ VOL_V2.clear
  { "clear_cumulus", 9000, 16000, 42000, 3000, 0.4f, 0.1f, 0.0f, 1.0f, 2.2f, { 0.65f, 0.80f, 0.02f, 0.48f }, { 1, 1, 1 }, 1, 0, 0, 0 },
  // 晴天「午後對流」
  { "clear_towering", 9000, 16000, 42000, 3000, 0.46f, 0.1f, 0.0f, 1.0f, 2.2f, { 0.95f, 0.9f, 0.02f, 0.62f }, { 1.6f, 1, 1 }, 1, 0, 0, 0 },
  // 晴天「淡積雲」
  { "clear_fair", 9000, 11500, 42000, 3000, 0.32f, 0.1f, 0.0f, 1.0f, 2.2f, { 0.4f, 0.75f, 0.0f, 0.35f }, { 0, 0.6f, 1 }, 1, 0, 0, 0 },
  // 晴天「孤立雲塔」
  { "clear_isolated", 9000, 16000, 42000, 3000, 0.14f, 0.1f, 0.0f, 1.0f, 2.2f, { 1.0f, 0.95f, 0.02f, 0.6f }, { 0.55f, 1, 1 }, 1, 0, 0, 0 },
  // 多雲：VOL_WEATHER.cloudy ＋ VOL_V2.cloudy（alto 0.7）
  { "cloudy", 5000, 13000, 32000, 2500, 0.52f, 0.2f, 0.7f, 1.0f, 2.2f, { 0.94f, 1.02f, 0.16f, 0.76f }, { 1, 1, 1 }, 1, 0, 0, 0 },
  // 雨天：VOL_WEATHER.storm ＋ VOL_V2.storm（沒有 lowFt＝baseFt）
  { "storm", 2700, 25000, 45000, 2700, 0.78f, 0.43f, 0.0f, 0.5f, 2.2f, { 1.22f, 1.16f, 1.0f, 1.0f }, { 1, 1, 1 }, 0.2f, 0, 0, 0 },
  // 晴天＋風（天氣圖位移不為 0：演變、亂流、所有位移項都走到）
  { "clear_wind", 9000, 16000, 42000, 3000, 0.4f, 0.1f, 0.0f, 1.0f, 2.2f, { 0.65f, 0.80f, 0.02f, 0.48f }, { 1, 1, 1 }, 1, 0, 0.0137f, -0.0071f },
};

// 天氣圖 uv（網頁版 setFlatUv，經緯度 0°N 25°E，見 VolumetricSky.ts toECEF；由 cloud_parity.py 算好）
static float UV0[2], UVE[2], UVN[2];      // UVE/UVN：每 km
static sl::Tex2D gWeatherW, gTurbW, gWeatherU, gTurbU;
static sl::Tex3D gShapeW, gDetailW, gShapeU, gDetailU;

static void setWeb(const Preset& P) {
  using namespace web;
  float lowest = std::min(P.baseFt, P.lowFt) * FT;
  float lowerEdge = std::max(150.0f, lowest - 1500.0f);
  float cloudHeight = P.towerFt * FT - lowerEdge;
  float altoMin = P.topFt * FT + 1500.0f, cirMin = std::max(10500.0f, P.towerFt * FT + 2500.0f);
  minLayerHeights = vec4(lowerEdge, altoMin, cirMin, 0.0f);
  maxLayerHeights = vec4(lowerEdge + cloudHeight, altoMin + 1000.0f, cirMin + 700.0f, 0.0f);
  densityScales = vec4(P.density, P.density * 0.55f * 0.5f * P.alto, 0.004f * 1.0f * P.cirrus, 0.2f);
  shapeAmounts = vec4(1, 1, 0.4f, 1); shapeDetailAmounts = vec4(0.5f, 1, 0, 1);
  weatherExponents = vec4(1, 2.4f, P.cirrusExp, 1); shapeAlteringBiases = vec4(0.55f, 0.35f, 0.5f, 0.35f);
  coverageFilterWidths = vec4(0.6f, 0.5f, 0.5f, 0.6f);
  densityProfile.expTerms = vec4(0.0f); densityProfile.exponents = vec4(0.0f);
  densityProfile.linearTerms = vec4(0.75f); densityProfile.constantTerms = vec4(0.25f);
  coverage = P.coverage;
  localWeatherRepeat = vec2(70, 70); localWeatherOffset = vec2(P.offX, P.offY);
  shapeRepeat = vec3(2e-4f); shapeOffset = vec3(0.0f); shapeDetailRepeat = vec3(0.006f); shapeDetailOffset = vec3(0.0f);
  turbulenceRepeat = vec2(20, 20); turbulenceDisplacement = 600.0f;
  scatteringCoefficient = P.scattering; absorptionCoefficient = P.absorption;
  uTopFrac = (P.topFt * FT - lowerEdge) / cloudHeight;
  uCloudBasePad = (lowest - lowerEdge) / cloudHeight;
  uBaseFrac = (P.baseFt * FT - lowerEdge) / cloudHeight;
  uCloudTowerForm = vec4(P.tf[0], P.tf[1], P.tf[2], P.tf[3]);
  uTowerTh = 0.47f; uCloudV2 = 1.0f; uDbg = 0.0f;
  uCloudMood = vec4(P.mood[0], P.mood[1], P.mood[2], 0.0f);
  localWeatherTexture = &gWeatherW; turbulenceTexture = &gTurbW; shapeTexture = &gShapeW; shapeDetailTexture = &gDetailW;
}
// UE 版參數：和材質的 Custom 節點一樣，先 AzrCloud_DefaultParams() 再填 MPC 的值（高積雲／卷雲高度照網頁的算法換成 ft）
static ue::AzrCloudParams ueParams(const Preset& P) {
  ue::AzrCloudParams U = ue::AzrCloud_DefaultParams();
  U.BaseFt = P.baseFt; U.TopFt = P.topFt; U.TowerFt = P.towerFt; U.LowFt = P.lowFt;
  U.Coverage = P.coverage; U.Density = P.density;
  U.AltoAmount = P.alto; U.AltoBaseFt = (P.topFt * FT + 1500.0f) / FT; U.AltoThickFt = 1000.0f / FT;
  U.CirrusAmount = P.cirrus; U.CirrusBaseFt = std::max(10500.0f, P.towerFt * FT + 2500.0f) / FT; U.CirrusThickFt = 700.0f / FT; U.CirrusExp = P.cirrusExp;
  U.TowerForm = vec4(P.tf[0], P.tf[1], P.tf[2], P.tf[3]);
  U.TowerAmount = P.mood[0]; U.BaseRelief = P.mood[1]; U.AltShift = P.mood[2];
  U.Scattering = P.scattering; U.Absorption = P.absorption;
  U.UvOrigin = vec2(UV0[0], UV0[1]); U.UvEast = vec2(UVE[0], UVE[1]); U.UvNorth = vec2(UVN[0], UVN[1]);
  U.WeatherOffset = vec2(P.offX, P.offY);
  U.EvolutionM = sl::length(vec2(P.offX, P.offY)) * 2e4f;      // 網頁的演變位移
  return U;
}
static vec2 uvAt(float e, float n) { return vec2(UV0[0] + UVE[0] * e * 0.001f + UVN[0] * n * 0.001f, UV0[1] + UVE[1] * e * 0.001f + UVN[1] * n * 0.001f); }
static bool webInside(float h) {
  using namespace web;
  for (int i = 0; i < 3; ++i) if (h >= minLayerHeights[i] && h <= maxLayerHeights[i]) return true;
  return false;
}
// 網頁版的一個取樣點（＝takram 主光線步進裡的一步：沒雲就跳過、否則 sampleMedia；jitter 固定 0.5）
struct WebOut { vec4 dens; float hf; float ext; bool any; float scat; vec4 weight; vec4 layerHF; };
static WebOut webPoint(float e, float n, float h, float mip) {
  WebOut o{};
  vec2 uv = uvAt(e, n);
  web::WeatherSample w = web::sampleWeather(uv, h, mip);
  o.dens = w.density; o.hf = web::gCloudHF;
  o.any = w.density.x > 1e-5f || w.density.y > 1e-5f || w.density.z > 1e-5f || w.density.w > 1e-5f;
  o.layerHF = w.heightFraction;
  if (o.any) { web::MediaSample m = web::sampleMedia(w, vec3(e, n, h), uv, mip, 0.5f); o.ext = m.extinction; o.scat = m.scattering; o.weight = m.weight; }
  return o;
}
static ue::Texture2D UW() { ue::Texture2D t; t.t = &gWeatherU; return t; }
static ue::Texture2D UT() { ue::Texture2D t; t.t = &gTurbU; return t; }
static ue::Texture3D US() { ue::Texture3D t; t.t = &gShapeU; return t; }
static ue::Texture3D UD() { ue::Texture3D t; t.t = &gDetailU; return t; }
// UE 版：材質實際的兩個 Custom 節點（保守密度 float3 → 讀回 → 介質）。世界座標 cm：X 北、Y 東、Z 上；鏡頭放在同一點正上方 mipDistM 處。
//   材質圖傳的是「世界 − 鏡頭」（RelCm）與鏡頭（CamCm）；這裡的數字都是整數公分、小於 2²⁴，cam + rel 在 float 裡剛好等於原本的世界座標
static ue::AzrCloudUEOut ueMedia(const ue::AzrCloudParams& P, float e, float n, float h, float mipDistM, float useCD, vec3* cdOut) {
  vec3 wp(n * 100.0f, e * 100.0f, h * 100.0f), cam(n * 100.0f, e * 100.0f, h * 100.0f + mipDistM * 100.0f);
  vec3 rel(wp.x - cam.x, wp.y - cam.y, wp.z - cam.z);
  sl::SamplerState s;
  vec3 cd = ue::AzrCloud_UE_ConservativeDensity(P, rel, cam, UW(), s);
  if (cdOut) *cdOut = cd;
  if (useCD > 0.5f && !(cd.x > 0.0f)) { ue::AzrCloudUEOut z{}; return z; }      // UE：保守密度 x ≤ 0 → 不算主材質
  return ue::AzrCloud_UE_Media(P, rel, cam, cd, useCD, UW(), s, US(), s, UD(), s, UT(), s);
}
static float uePoint(const ue::AzrCloudParams& P, float e, float n, float h, float mipDistM, float useCD, vec3* cdOut) {
  return ueMedia(P, e, n, h, mipDistM, useCD, cdOut).Extinction;
}

struct Stat { double maxAbs = 0, maxRel = 0, sumAbs = 0; long n = 0, mism = 0; void add(double a, double b) {
  double d = std::fabs(a - b), m = std::max(std::fabs(a), std::fabs(b)); n++; sumAbs += d;
  if (d > maxAbs) maxAbs = d;
  if (m > 1e-12 && d / m > maxRel) maxRel = d / m;
  if (d > 1e-5) mism++; } };      // 1e-5：密度（0～1）與消光（最大約 0.1／m）的絕對誤差；高積雲／卷雲高度經過 ft 換算會有最後一位的差

static int g_fail = 0;
static void writeSlice(const std::string& name, int W, int H, const std::vector<float>& a, const std::vector<float>& b) {
  std::string p = g_dir + "/slice_" + name + ".f32";
  FILE* f = std::fopen(p.c_str(), "wb"); int wh[2] = { W, H }; std::fwrite(wh, 4, 2, f);
  std::fwrite(a.data(), 4, a.size(), f); std::fwrite(b.data(), 4, b.size(), f); std::fclose(f);
}

int main(int argc, char** argv) {
  if (argc < 2) { std::printf("用法：cloudparity <暫存資料夾>\n"); return 2; }
  g_dir = argv[1];
  {
    FILE* f = std::fopen((g_dir + "/uvmap.txt").c_str(), "r");
    if (!f || std::fscanf(f, "%f %f %f %f %f %f", &UV0[0], &UV0[1], &UVE[0], &UVE[1], &UVN[0], &UVN[1]) != 6) { std::printf("讀不到 uvmap.txt\n"); return 1; }
    std::fclose(f);
  }
  if (!readTex2D(g_dir + "/tex_web/weather.f32", gWeatherW) || !readTex2D(g_dir + "/tex_web/turb.f32", gTurbW) ||
      !readTex3D(g_dir + "/tex_web/shape.f32", gShapeW) || !readTex3D(g_dir + "/tex_web/detail.f32", gDetailW) ||
      !readTex2D(g_dir + "/tex_ue/weather.f32", gWeatherU) || !readTex2D(g_dir + "/tex_ue/turb.f32", gTurbU) ||
      !readTex3D(g_dir + "/tex_ue/shape.f32", gShapeU) || !readTex3D(g_dir + "/tex_ue/detail.f32", gDetailU)) { std::printf("讀不到貼圖\n"); return 1; }
  // 轉檔工具：UE 版貼圖（切片圖拼回、TGA 讀回）必須和原始資料完全相同
  {
    bool same = gShapeW.d == gShapeU.d && gDetailW.d == gDetailU.d && gWeatherW.mips == gWeatherU.mips && gTurbW.mips == gTurbU.mips;
    std::printf("貼圖轉檔（形狀 128³、細節 32³、天氣圖 512²、亂流 128²）：%s\n", same ? "與原始資料逐位元相同" : "不同！");
    if (!same) g_fail++;
  }
  std::printf("天氣圖 uv：原點 (%.9f, %.9f)、每 km 往東 (%.9g, %.9g)、往北 (%.9g, %.9g)\n", UV0[0], UV0[1], UVE[0], UVE[1], UVN[0], UVN[1]);
  {
    ue::AzrCloudParams D = ue::AzrCloud_DefaultParams();
    float d = std::max({ std::fabs(D.UvOrigin.x - UV0[0]), std::fabs(D.UvOrigin.y - UV0[1]), std::fabs(D.UvEast.x - UVE[0]) / UVE[0],
      std::fabs(D.UvEast.y - UVE[1]), std::fabs(D.UvNorth.x - UVN[0]) / 1e-4f, std::fabs(D.UvNorth.y - UVN[1]) / UVN[1] });
    std::printf("AzrCloud.ush 寫死的天氣圖 uv 常數 vs 網頁 setFlatUv：最大（相對）差 %.3g %s\n", d, d < 1e-6 ? "通過" : "不通過");
    if (!(d < 1e-6)) g_fail++;
  }
  const float MIPS[] = { 0.0f, 0.0f, 0.0f, 0.585f, 1.2f };      // 鏡頭距離 0、0、0、150 km、230 km 對應的 mip（MipStart 1）
  const float MIPD[] = { 0.0f, 0.0f, 0.0f, 0.5e5f, 1.3e5f };
  for (const Preset& P : PRESETS) {
    setWeb(P);
    ue::AzrCloudParams UP = ueParams(P);
    ue::AzrCloudLayers UL = ue::AzrCloud_Layers(UP);
    Stat sD[4], sHF, sExt, sCD, sExtRe, sPowder, sAO, sEmi;
    long aoNonZero = 0;
    // 網頁的天光＋地面反光（Emissive）比對用的入射光（相對單位；任意非 0、有顏色的值，雨天的去飽和也走到）
    const vec3 kSkyUp(0.3f, 0.5f, 0.9f), kSunGround(3.0f, 2.7f, 2.6f);
    const float kSkyGrey = 0.3f, kGroundBounce = 0.45f;
    UP.SkyUp = kSkyUp; UP.SunGround = kSunGround; UP.SkyGrey = kSkyGrey; UP.GroundBounce = kGroundBounce;
    ue::AzrCloudParams UPold = UP; UPold.WebAmbient = 0.0f;      // 舊做法（UE 內建天光 × AO）
    // 網頁天光表模式（SkyIrrMode 1：依每一步的高度內插；2：雲層底頂兩點內插）。表格給「隨高度線性變」的值：E(h)＝π·SkyUp·(1＋0.1·h/4 km)，
    //   模式 1 要等於網頁算式用 E(h)、地面用 E(0)；線性的表在雲層範圍內模式 2 也剛好相同
    ue::AzrCloudParams UP1 = UP, UP2 = UP;
    UP1.SkyIrrMode = 1.0f; UP2.SkyIrrMode = 2.0f;
    for (int k = 0; k < 7; ++k) {
      vec3 v(3.14159265f * kSkyUp.x * (1.0f + 0.1f * k), 3.14159265f * kSkyUp.y * (1.0f + 0.1f * k), 3.14159265f * kSkyUp.z * (1.0f + 0.1f * k));
      UP1.SkyE[k] = v; UP2.SkyE[k] = v;
    }
    Stat sEmi1, sEmi12;
    long cdNonZeroGate = 0;
    long nIn = 0, nCloud = 0, gateMis = 0, outsideNonZero = 0, webW = 0;
    double sumW = 0, sumU = 0;
    // 格點：東西、南北 −60～+60 km（每 1.5 km），高度 0～16 km（每 150 m）
    int col = 0;
    std::vector<float> baseFt, topFt, baseFtU, topFtU;
    for (int j = 0; j <= 80; ++j) for (int i = 0; i <= 80; ++i, ++col) {
      float e = -60000.0f + 1500.0f * i, n = -60000.0f + 1500.0f * j;
      int mi = col % 5; float mip = std::log2(std::max(1.0f, 1.0f + MIPD[mi] * 1e-5f)); (void)MIPS;
      float lo = -1, hi = -1, loU = -1, hiU = -1;
      for (int k = 0; k <= 106; ++k) {
        float h = 150.0f * k + 37.0f;
        bool in = webInside(h);
        vec3 cdv;
        float eU = uePoint(UP, e, n, h, MIPD[mi], 1.0f, &cdv);
        if (!(cdv.x > 0.0f) && (cdv.y != 0.0f || cdv.z != 0.0f)) cdNonZeroGate++;
        if (!in) { if (eU != 0.0f) outsideNonZero++; continue; }
        nIn++;
        WebOut w = webPoint(e, n, h, mip);
        ue::AzrCloudWeather uw = ue::AzrCloud_SampleWeather(UP, UL, UW(), sl::SamplerState(), ue::AzrCloud_Uv(UP, e, n), h, mip);
        for (int c = 0; c < 3; ++c) sD[c].add(w.dens[c], uw.Density[c]);
        if (w.dens.w != 0.0f) webW++;
        if (w.dens.x > 1e-5f) sHF.add(w.hf, uw.CloudHF);
        bool ueAny = std::max(uw.Density.x, std::max(uw.Density.y, uw.Density.z)) > 1e-5f;
        if (ueAny != w.any) gateMis++;
        float eRe = uePoint(UP, e, n, h, MIPD[mi], 0.0f, nullptr);
        if (w.ext > 0) {
          // 光照的兩項（網頁 clouds.frag）：powder＝radiance *= 1 − powderScale·exp(−extinction·powderExponent)（乘在 scattering 之後）；
          //   天光＝skyGradient＝dot(weather.heightFraction×0.5＋0.5, media.weight) × skyLightScale（VolumetricSky.ts：skyLight × 1.36）。UE：Albedo×Extinction、AO
          ue::AzrCloudUEOut uo = ueMedia(UP, e, n, h, MIPD[mi], 1.0f, nullptr);
          ue::AzrCloudUEOut uoOld = ueMedia(UPold, e, n, h, MIPD[mi], 1.0f, nullptr);
          float webPowder = w.scat * (1.0f - 0.8f * std::exp(-w.ext * 150.0f));
          sPowder.add(webPowder, uo.Albedo * uo.Extinction);
          float g = 0; for (int c = 0; c < 4; ++c) g += (w.layerHF[c] * 0.5f + 0.5f) * w.weight[c];
          sAO.add(std::min(1.0f, std::max(0.0f, g * 0.46f * 1.36f)), uoOld.AO);
          if (uo.AO != 0.0f) aoNonZero++;
          // 網頁 clouds.frag：radiance += skyIrradiance/(4π) × skyGradient × skyLightScale；skyIrradiance＝2π × 水平照度 E（E＝π × SkyUp），
          //   skyGrey 補丁 mix(sky, 亮度, skyGrey)；地面反光（height < shadowTopHeight && mip < 0.5）＝(E＋(1−coverage)·日光) × 0.3/π × exp(−消光×100 m)
          //   × 1/(4π) × groundBounceScale；最後 × scattering × powder。地面天光照度用同一個 E（UE 的近似，見 AzrCloud.ush）
          const double PI_ = 3.14159265358979;
          double lum = 0.2126 * kSkyUp.x + 0.7152 * kSkyUp.y + 0.0722 * kSkyUp.z, emiMax = 0;
          for (int c = 0; c < 3; ++c) {
            double up = kSkyUp[c], E = PI_ * up, skyScalar = 2.0 * PI_ * (up + (lum - up) * kSkyGrey) * PI_;
            double rad = skyScalar / (4.0 * PI_) * g * (0.46 * 1.36);
            if (h < web::maxLayerHeights[0] && mip < 0.5f)
              rad += (E + (1.0 - P.coverage) * kSunGround[c]) * 0.3 / PI_ * std::exp(-w.ext * 100.0) / (4.0 * PI_) * kGroundBounce;
            double webE = rad * webPowder;
            sEmi.add(webE, uo.Emissive[c]);
            emiMax = std::max(emiMax, webE);
          }
          (void)emiMax;
          ue::AzrCloudUEOut uo1 = ueMedia(UP1, e, n, h, MIPD[mi], 1.0f, nullptr);
          ue::AzrCloudUEOut uo2 = ueMedia(UP2, e, n, h, MIPD[mi], 1.0f, nullptr);
          for (int c = 0; c < 3; ++c) {
            double s = 1.0 + 0.1 * std::min(6.0, std::max(0.0, double(h) / 4000.0));
            double up = kSkyUp[c], lumS = lum * s, E = PI_ * up * s, skyScalar = 2.0 * PI_ * (up * s + (lumS - up * s) * kSkyGrey) * PI_;
            double rad = skyScalar / (4.0 * PI_) * g * (0.46 * 1.36);
            if (h < web::maxLayerHeights[0] && mip < 0.5f)
              rad += (PI_ * up + (1.0 - P.coverage) * kSunGround[c]) * 0.3 / PI_ * std::exp(-w.ext * 100.0) / (4.0 * PI_) * kGroundBounce;
            (void)E;
            sEmi1.add(rad * webPowder, uo1.Emissive[c]);
            sEmi12.add(uo1.Emissive[c], uo2.Emissive[c]);
          }
        }
        sExt.add(w.ext, eU); sExtRe.add(eU, eRe);
        sumW += w.ext; sumU += eU;
        if (w.ext > 0) nCloud++;
        float th = 0.02f * P.density;      // 「有雲」門檻（消光 1/m）
        if (h < UL.MaxH.x) {
          if (w.ext > th) { if (lo < 0) lo = h; hi = h; }
          if (eU > th) { if (loU < 0) loU = h; hiU = h; }
        }
      }
      if (lo >= 0) { baseFt.push_back(lo / FT); topFt.push_back(hi / FT); }
      if (loU >= 0) { baseFtU.push_back(loU / FT); topFtU.push_back(hiU / FT); }
    }
    std::printf("\n== %s（雲層 %.0f～%.0f m；高積雲 %.0f～%.0f；卷雲 %.0f～%.0f）\n", P.name, UL.MinH.x, UL.MaxH.x, UL.MinH.y, UL.MaxH.y, UL.MinH.z, UL.MaxH.z);
    std::printf("  比對點 %ld（雲層內），其中有雲 %ld（%.1f%%）\n", nIn, nCloud, 100.0 * nCloud / std::max(1L, nIn));
    const char* LN[3] = { "主雲層", "高積雲", "卷雲" };
    for (int c = 0; c < 3; ++c) std::printf("  粗密度 %-6s 最大差 %.3g（相對 %.3g），不符 %ld 點\n", LN[c], sD[c].maxAbs, sD[c].maxRel, sD[c].mism);
    std::printf("  這朵雲的高度比例 最大差 %.3g，不符 %ld 點；網頁第四層密度不為 0：%ld 點\n", sHF.maxAbs, sHF.mism, webW);
    std::printf("  消光（網頁 vs UE 材質路徑）最大差 %.3g（相對 %.3g），不符 %ld 點；總和 網頁 %.6g、UE %.6g\n", sExt.maxAbs, sExt.maxRel, sExt.mism, sumW, sumU);
    std::printf("  powder（散射×powder：網頁 vs UE 反照率×消光）最大差 %.3g，不符 %ld 點；天光 skyGradient（網頁 vs UE AO）最大差 %.3g，不符 %ld 點\n",
      sPowder.maxAbs, sPowder.mism, sAO.maxAbs, sAO.mism);
    std::printf("  天光＋地面反光（網頁 clouds.frag 算式 vs UE Emissive）最大差 %.3g（相對 %.3g），不符 %ld 點；網頁算式模式下 AO 不為 0：%ld 點\n",
      sEmi.maxAbs, sEmi.maxRel, sEmi.mism, aoNonZero);
    std::printf("  UE 保守密度讀回 vs 整個重算：最大差 %.3g，不符 %ld 點；跳過判斷不一致 %ld 點；雲層外 UE 不為 0：%ld 點；沒雲但保守密度 y、z 不為 0：%ld 點\n", sExtRe.maxAbs, sExtRe.mism, gateMis, outsideNonZero, cdNonZeroGate);
    std::printf("  網頁天光表模式（依高度內插）vs 網頁算式：最大差 %.3g（相對 %.3g），不符 %ld 點；底頂兩點內插 vs 依高度（線性表應相同）：最大差 %.3g，不符 %ld 點\n",
      sEmi1.maxAbs, sEmi1.maxRel, sEmi1.mism, sEmi12.maxAbs, sEmi12.mism);
    auto pct = [](std::vector<float> v, double q) { if (v.empty()) return 0.0f; std::sort(v.begin(), v.end()); return v[std::min(v.size() - 1, size_t(q * (v.size() - 1)))]; };
    std::printf("  有雲的柱子 網頁 %zu／UE %zu；雲底 10/50/90%% 網頁 %.0f/%.0f/%.0f ft、UE %.0f/%.0f/%.0f ft；雲頂 10/50/90/最高 網頁 %.0f/%.0f/%.0f/%.0f ft、UE %.0f/%.0f/%.0f/%.0f ft\n",
      baseFt.size(), baseFtU.size(), pct(baseFt, .1), pct(baseFt, .5), pct(baseFt, .9), pct(baseFtU, .1), pct(baseFtU, .5), pct(baseFtU, .9),
      pct(topFt, .1), pct(topFt, .5), pct(topFt, .9), pct(topFt, 1), pct(topFtU, .1), pct(topFtU, .5), pct(topFtU, .9), pct(topFtU, 1));
    bool ok = sExt.mism == 0 && sExtRe.mism == 0 && sPowder.mism == 0 && sAO.mism == 0 && sEmi.mism == 0 && aoNonZero == 0 && gateMis == 0 && outsideNonZero == 0 && webW == 0 && sHF.mism == 0 &&
      sEmi1.mism == 0 && sEmi12.mism == 0 && cdNonZeroGate == 0;
    for (int c = 0; c < 3; ++c) ok = ok && sD[c].mism == 0;
    std::printf("  結果：%s\n", ok ? "通過" : "不通過");
    if (!ok) g_fail++;

    // 垂直剖面：消光總和最大的 4 根柱子＋3 根固定柱子，每 600 m 一格
    if (!std::strcmp(P.name, "clear_cumulus") || !std::strcmp(P.name, "clear_towering") || !std::strcmp(P.name, "storm")) {
      struct C { float e, n; double s; };
      std::vector<C> cs;
      for (int j = 0; j <= 40; ++j) for (int i = 0; i <= 40; ++i) {
        float e = -60000.0f + 3000.0f * i, n = -60000.0f + 3000.0f * j; double s = 0;
        for (int k = 0; k < 54; ++k) { float h = 300.0f * k + 37.0f; if (webInside(h)) s += webPoint(e, n, h, 0).ext; }
        cs.push_back({ e, n, s });
      }
      std::sort(cs.begin(), cs.end(), [](const C& a, const C& b) { return a.s > b.s; });
      std::vector<C> pick(cs.begin(), cs.begin() + 4);
      pick.push_back({ 0, 0, 0 }); pick.push_back({ 13500, -27000, 0 }); pick.push_back({ -40500, 33000, 0 });
      std::printf("  垂直剖面（消光 ×1000，1/km；網頁|UE），欄＝柱子（東, 北 km）：\n  高度ft ");
      for (auto& c : pick) std::printf("  (%5.1f,%5.1f)  ", c.e / 1000, c.n / 1000);
      std::printf("\n");
      for (int k = 26; k >= 0; --k) {
        float h = 600.0f * k + 37.0f;
        std::printf("  %6.0f ", h / FT);
        for (auto& c : pick) {
          float a = webInside(h) ? webPoint(c.e, c.n, h, 0).ext : 0.0f, b = uePoint(UP, c.e, c.n, h, 0, 1, nullptr);
          std::printf("  %6.2f|%-6.2f ", a * 1000, b * 1000);
        }
        std::printf("\n");
      }
      // 剖面圖資料：①沿東西向的切面（北 = 最高那根柱子），80 km × 16 km；②側看光學厚度（往北 ±3 km 積分）
      float n0 = pick[0].n, e0 = pick[0].e;
      { const int W = 1600, H = 400; std::vector<float> a(W * H), b(W * H);
        for (int y = 0; y < H; ++y) for (int x = 0; x < W; ++x) {
          float e = e0 - 40000.0f + 50.0f * x + 25.0f, h = 40.0f * y + 20.0f;
          a[y * W + x] = webInside(h) ? webPoint(e, n0, h, 0).ext : 0.0f; b[y * W + x] = uePoint(UP, e, n0, h, 0, 1, nullptr);
        }
        writeSlice(std::string(P.name) + "_ext_EW", W, H, a, b); }
      { const int W = 800, H = 200, S = 60; std::vector<float> a(W * H), b(W * H);
        for (int y = 0; y < H; ++y) for (int x = 0; x < W; ++x) {
          float e = e0 - 40000.0f + 100.0f * x + 50.0f, h = 80.0f * y + 40.0f; double ta = 0, tb = 0;
          for (int s = 0; s < S; ++s) {
            float n = n0 - 3000.0f + 100.0f * s + 50.0f;
            if (webInside(h)) ta += webPoint(e, n, h, 0).ext * 100.0;
            tb += uePoint(UP, e, n, h, 0, 1, nullptr) * 100.0;
          }
          a[y * W + x] = float(ta); b[y * W + x] = float(tb);
        }
        writeSlice(std::string(P.name) + "_od_EW", W, H, a, b); }
    }
  }
  // 【提案】的部分：AzrCloud_ApplyWind（風、種子、雜訊跟著風移動）。①風 0、種子 0 時和網頁版逐點相同；②有風時數值正常（沒有 NaN、雲量相近）
  {
    const Preset& P = PRESETS[0];
    setWeb(P);
    ue::AzrCloudParams A = ue::AzrCloud_ApplyWind(ueParams(P), 0, 0, 0, 0, 0, 0, 1);
    ue::AzrCloudParams B = ue::AzrCloud_ApplyWind(ueParams(P), 25000.0f, -8000.0f, 25000.0f - 5 * 5000.0f, -8000.0f + 2 * 5000.0f, 3600.0f, 0, 1);
    ue::AzrCloudParams C = ue::AzrCloud_ApplyWind(ueParams(P), 0, 0, 0, 0, 0, 17, 1);
    Stat s0; long nan = 0; double sumW = 0, sumB = 0, sumC = 0;
    for (int j = 0; j <= 40; ++j) for (int i = 0; i <= 40; ++i) for (int k = 0; k <= 53; ++k) {
      float e = -60000.0f + 3000.0f * i, n = -60000.0f + 3000.0f * j, h = 300.0f * k + 37.0f;
      if (!webInside(h)) continue;
      float w = webPoint(e, n, h, 0).ext, a = uePoint(A, e, n, h, 0, 1, nullptr), b = uePoint(B, e, n, h, 0, 1, nullptr), c = uePoint(C, e, n, h, 0, 1, nullptr);
      s0.add(w, a); if (!(b == b) || !(c == c) || !(a == a)) nan++;
      sumW += w; sumB += b; sumC += c;
    }
    std::printf("\n== AzrCloud_ApplyWind：風 0／種子 0 vs 網頁 最大差 %.3g（不符 %ld 點）；NaN %ld 點；消光總和 網頁 %.4g、有風 1 小時 %.4g、種子 17 %.4g\n",
      s0.maxAbs, s0.mism, nan, sumW, sumB, sumC);
    if (s0.mism || nan) g_fail++;
  }
  // 雜訊位移的折回（導演程式每 5,000 m 折回 CloudNoiseShiftXM／YM）：折回前後畫面必須完全一樣（5,000 m 是 3D 雜訊的真週期）。
  //   同時測時間：演變位移 0.4 m/s × 12,500 s ＝ 5,000 m（導演程式把 CloudTimeSec 以 12,500 s 折回）
  {
    const Preset& P = PRESETS[0];
    setWeb(P);
    const float We = 1234.0f, Wn = -777.0f;
    ue::AzrCloudParams A = ue::AzrCloud_ApplyWind(ueParams(P), We, Wn, We, Wn, 100.0f, 0, 1);
    ue::AzrCloudParams B = ue::AzrCloud_ApplyWind(ueParams(P), We, Wn, We + 5000.0f, Wn - 10000.0f, 100.0f + 12500.0f, 0, 1);
    Stat sw; long n = 0;
    for (int j = 0; j <= 30; ++j) for (int i = 0; i <= 30; ++i) for (int k = 0; k <= 53; ++k) {
      float e = -45000.0f + 3000.0f * i, nn = -45000.0f + 3000.0f * j, h = 300.0f * k + 37.0f;
      if (!webInside(h)) continue;
      float a = uePoint(A, e, nn, h, 0, 1, nullptr), b = uePoint(B, e, nn, h, 0, 1, nullptr);
      sw.add(a, b); if (a > 0) n++;
    }
    std::printf("\n== 雜訊位移折回 5,000 m／演變時鐘折回 12,500 s：最大差 %.3g（相對 %.3g），不符 %ld 點（有雲 %ld 點）\n", sw.maxAbs, sw.maxRel, sw.mism, n);
    if (sw.mism || n == 0) g_fail++;
  }
  // O1（2026-12-22 第四輪）：濃度倍率 0 的層（高積雲量／卷雲量 0）不取樣。和「每層都取樣」（SkipEmptyLayers 0）逐點比：
  //   消光、反照率×消光、Emissive 必須逐位元相同（==），兩條路徑（保守密度讀回、整個重算）都比；另外數一下省了幾點
  {
    struct Var { const char* tag; float alto; float cirrus; float density; };
    const Var VARS[] = { { "原樣", -1, -1, -1 }, { "卷雲 0", -1, 0, -1 }, { "高積雲 0、卷雲 0", 0, 0, -1 }, { "高積雲 0.7、卷雲 0", 0.7f, 0, -1 },
                         { "高積雲 1.4、卷雲 0、主雲層 0", 1.4f, 0, 0 } };
    long tot = 0, bad = 0, evalOld = 0, evalNew = 0, upperTop = 0, cdBad = 0;
    for (const Preset& P0 : PRESETS) for (const Var& V : VARS) {
      Preset P = P0;
      if (V.alto >= 0) P.alto = V.alto;
      if (V.cirrus >= 0) P.cirrus = V.cirrus;
      if (V.density >= 0) P.density = V.density;
      setWeb(P);
      ue::AzrCloudParams A = ueParams(P);
      A.SkyUp = vec3(0.3f, 0.5f, 0.9f); A.SunGround = vec3(3.0f, 2.7f, 2.6f); A.SkyIrrMode = 1.0f;
      for (int k = 0; k < 7; ++k) A.SkyE[k] = vec3(1.0f + 0.1f * k, 1.5f, 2.8f);
      A.StepM = 24.4f; A.LayerBottomKm = 0.15f; A.LayerHeightKm = 18.0f;
      ue::AzrCloudParams B = A; B.SkipEmptyLayers = 0.0f;
      ue::AzrCloudLayers L = ue::AzrCloud_Layers(A);
      for (int j = 0; j <= 20; ++j) for (int i = 0; i <= 20; ++i) for (int k = 0; k <= 180; ++k) {
        float e = -60000.0f + 6000.0f * i + 371.0f, n = -60000.0f + 6000.0f * j - 233.0f, h = 100.0f * k + 13.0f;
        int mi = (i + j + k) % 5;
        for (int path = 0; path < 2; ++path) {
          vec3 cdA, cdB;
          ue::AzrCloudUEOut a = ueMedia(A, e, n, h, MIPD[mi], path ? 0.0f : 1.0f, &cdA), b = ueMedia(B, e, n, h, MIPD[mi], path ? 0.0f : 1.0f, &cdB);
          tot++;
          bool same = a.Extinction == b.Extinction && a.Albedo * a.Extinction == b.Albedo * b.Extinction &&
                      a.Emissive.x == b.Emissive.x && a.Emissive.y == b.Emissive.y && a.Emissive.z == b.Emissive.z;
          if (!same) { if (bad < 5) std::printf("  O1 不同：%s／%s 東 %.0f 北 %.0f 高 %.0f 路徑 %d：消光 %.9g vs %.9g\n", P.name, V.tag, e, n, h, path, a.Extinction, b.Extinction); bad++; }
          if (path == 0) {
            if (cdB.x > 0.0f) evalOld++;
            if (cdA.x > 0.0f) evalNew++;
            if (cdA.x > 0.0f && !(cdB.x > 0.0f)) cdBad++;      // 新的不能比舊的多算
            if (h > L.MaxH.x && b.Extinction > 0.0f && L.DensityScale.x > 0.0f && std::max(L.DensityScale.y, L.DensityScale.z) == 0.0f) upperTop++;
          }
        }
      }
    }
    std::printf("\n== O1 空層不取樣（%d 種天氣 × %zu 種高積雲／卷雲量，%ld 點×2 條路徑）：和每層都取樣不同 %ld 點；主材質要算的點 %ld → %ld（少 %.1f%%）；"
                "新的反而多算 %ld 點；主雲層頂以上仍有主雲層密度（雲塔泡泡）的點 %ld %s\n",
      int(sizeof(PRESETS) / sizeof(PRESETS[0])), sizeof(VARS) / sizeof(VARS[0]), tot / 2, bad, evalOld, evalNew,
      evalOld ? 100.0 * (evalOld - evalNew) / evalOld : 0.0, cdBad, upperTop, bad == 0 && cdBad == 0 ? "通過" : "不通過");
    if (bad || cdBad) g_fail++;
  }
  // Emissive 校正的光線長度：用 UE 雲層元件實際的範圍（MPC CloudLayerBottomKm／CloudLayerHeightKm）與星球半徑（SkyPlanetRadiusKm）
  {
    ue::AzrCloudParams A = ue::AzrCloud_DefaultParams();
    A.TraceMaxKm = 1000.0f;
    // 鏡頭在海平面正上方 1 km、往正上方看：光線長度＝雲層頂 − 1 km（與半徑無關）
    float up = ue::AzrCloud_UE_RayLenKm(A, 0.5f, 20.0f, 1.0f, 1.0f);
    // 水平看、鏡頭在雲層裡：出上界的距離＝sqrt((R+hi)² − (R+cam)²)，半徑不同結果要跟著變
    float r1 = ue::AzrCloud_UE_RayLenKm(A, 0.5f, 20.0f, 5.0f, 0.0f);
    ue::AzrCloudParams B = A; B.PlanetRadiusKm = 3000.0f;
    float r2 = ue::AzrCloud_UE_RayLenKm(B, 0.5f, 20.0f, 5.0f, 0.0f);
    double w1 = std::sqrt(std::pow(6360.0 + 20.0, 2) - std::pow(6365.0, 2)), w2 = std::sqrt(std::pow(3020.0, 2) - std::pow(3005.0, 2));
    // 雲層範圍：有傳 LayerHeightKm 時用它（材質三層範圍是 0.15～15.5 km，元件含餘裕約 0.15～17.6 km）
    ue::AzrCloudParams C = ue::AzrCloud_DefaultParams(); C.StepM = 24.4f;
    ue::AzrCloudLayers L = ue::AzrCloud_Layers(C);
    ue::AzrCloudParams D = C; D.LayerBottomKm = L.MinH.x * 0.001f; D.LayerHeightKm = std::max(L.MaxH.x, std::max(L.MaxH.y, L.MaxH.z)) * 0.001f - D.LayerBottomKm;
    ue::AzrCloudParams E = C; E.LayerBottomKm = 0.15f; E.LayerHeightKm = 30.0f;
    vec3 rel(0.0f, 1.0e7f, 1.0e6f);      // 往東 100 km、往上 10 km（仰角約 5.7°：材質範圍約 125 km、元件範圍到追蹤上限 150 km）
    float fC = ue::AzrCloud_UE_EmissiveFix(C, L, rel, 3000.0f, 0.02f), fD = ue::AzrCloud_UE_EmissiveFix(D, L, rel, 3000.0f, 0.02f), fE = ue::AzrCloud_UE_EmissiveFix(E, L, rel, 3000.0f, 0.02f);
    bool ok = std::fabs(up - 19.0f) < 1e-3f && std::fabs(r1 - w1) < 0.05 && std::fabs(r2 - w2) < 0.05 && std::fabs(fC - fD) < 1e-6f && fE != fC;
    std::printf("\n== Emissive 校正的光線長度：往上 %.4f km（應 19）、水平 R＝6360 %.3f（應 %.3f）、R＝3000 %.3f（應 %.3f）；元件範圍＝材質範圍時校正相同 %.6g／%.6g、元件較厚時 %.6g %s\n",
      up, r1, w1, r2, w2, fC, fD, fE, ok ? "通過" : "不通過");
    if (!ok) g_fail++;
  }
  // 大氣透視補足（模式 B）：UE 先在材質裡乘 T段、加 S段，之後再套 AP(s·d)，合起來要等於 AP(d)（同一條視線上大氣透視可以連乘）
  {
    Stat st; long n = 0;
    for (int c = 0; c < 3; ++c) for (int i = 1; i <= 60; ++i) for (int si = 0; si < 4; ++si) {
      const double beta[3] = { 0.012, 0.025, 0.06 }, Sinf[3] = { 0.8, 1.1, 1.9 }, sc[4] = { 0.238, 0.357, 0.51, 1.0 };
      double d = 2.5 * i, s = sc[si];
      auto AP = [&](double x) { double T = std::exp(-beta[c] * x); return vec4(float(Sinf[c] * (1 - T)), float(Sinf[c] * (1 - T) * 0.9), float(Sinf[c] * (1 - T) * 1.1), float(T)); };
      vec4 nearA = AP(s * d), farA = AP(d);
      vec4 seg = ue::AzrCloud_UE_AerialSeg(nearA, farA);
      const double L0 = 3.7;
      for (int k = 0; k < 3; ++k) {
        double Lp = L0 * seg.w + seg[k];
        double ueFinal = Lp * nearA.w + nearA[k], webFinal = L0 * farA.w + farA[k];
        st.add(webFinal, ueFinal);
      }
      n++;
    }
    std::printf("\n== 大氣透視補足（材質補 s·d→d 那一段 ＋ UE 套 AP(s·d)＝AP(d)）：最大差 %.3g（相對 %.3g），不符 %ld（%ld 組）%s\n",
      st.maxAbs, st.maxRel, st.mism, n, st.mism ? "不通過" : "通過");
    if (st.mism) g_fail++;
  }
  // ================= 第五輪（2026-12-22）=================
  // 1. 天氣圖邊長：材質的 WeatherTexN 要等於天氣圖實際的大小（正方形、2 的次方）。build_weather_content.py 讀匯入後的實際大小寫成材質常數；
  //    這裡確認轉檔工具產生的圖就是 AzrCloud_DefaultParams 的預設值（雲端用的是同一張 takram local_weather.png）
  {
    const int W0 = gWeatherU.W[0], H0 = gWeatherU.H[0];
    const bool pow2 = W0 > 0 && (W0 & (W0 - 1)) == 0;
    const float N = ue::AzrCloud_DefaultParams().WeatherTexN;
    bool mipOk = true;
    for (size_t k = 0; k < gWeatherU.W.size(); ++k) mipOk = mipOk && gWeatherU.W[k] == std::max(1, W0 >> k) && gWeatherU.H[k] == std::max(1, H0 >> k);
    const bool ok = W0 == H0 && pow2 && float(W0) == N && mipOk;
    std::printf("\n== 天氣圖邊長：轉檔後 %d×%d（%s、mip 每層減半 %s）；AzrCloud.ush 預設 WeatherTexN %.0f %s\n", W0, H0, pow2 ? "2 的次方" : "不是 2 的次方",
                mipOk ? "是" : "否", N, ok ? "通過" : "不通過");
    if (!ok) g_fail++;
  }

  struct Rng { uint64_t s; explicit Rng(uint64_t v) : s(v * 2654435761ull + 12345) {} uint32_t u() { s ^= s << 13; s ^= s >> 7; s ^= s << 17; return uint32_t(s >> 11); }
               float f(float a, float b) { return a + (b - a) * float(u() % 16777216u) / 16777216.0f; } };
  auto weatherAt = [&](const ue::AzrCloudParams& P, float e, float n, float h, float mip) {
    ue::AzrCloudLayers L = ue::AzrCloud_Layers(P);
    return ue::AzrCloud_SampleWeather(P, L, UW(), sl::SamplerState(), ue::AzrCloud_Uv(P, e, n), h, mip);
  };
  // 隨機天氣參數（E1、E4 用；範圍涵蓋總表的範圍與所有預設天氣）
  auto randomParams = [&](Rng& r, int k) {
    Preset P = PRESETS[k % (sizeof(PRESETS) / sizeof(PRESETS[0]))];
    P.baseFt = r.f(1500, 15000); P.topFt = P.baseFt + r.f(500, 20000); P.towerFt = std::max(P.topFt + 100.0f, r.f(P.topFt, 50000));
    P.lowFt = r.f(500, P.baseFt); P.coverage = r.f(0.05f, 1.0f); P.density = r.f(0.02f, 0.6f);
    P.alto = (r.u() & 1) ? 0.0f : r.f(0, 2); P.cirrus = (r.u() & 3) == 0 ? 0.0f : r.f(0, 3);
    P.tf[0] = r.f(0, 1.5f); P.tf[1] = r.f(0.4f, 1.3f); P.tf[2] = r.f(0, 1.2f); P.tf[3] = r.f(0, 1.2f);
    P.mood[0] = r.f(0, 2); P.mood[1] = r.f(0, 2); P.mood[2] = r.f(0, 2);
    P.offX = r.f(-60, 60); P.offY = r.f(-60, 60);
    ue::AzrCloudParams U = ueParams(P);
    U.LowCumulus = r.f(0, 1); U.WeatherRepeat = 70.0f / r.f(0.5f, 2.0f);
    return U;
  };

  // 2. E1：沒有雲塔時，高度比例 ≥ 雲頂上界 → 主雲層一定是 0（保守密度不算完整天氣）。
  //    ① 上界 ≥ 實際的 capHeight（所有 towerSel ≤ 0 的點，不管高度）；② 跳過的點：完整計算的主雲層 == 0、高積雲／卷雲逐位元相同；
  //    ③ 沒跳過的點：和關掉時逐位元相同；④ 材質兩個節點的輸出（消光、反照率×消光、Emissive、要不要算主材質）逐位元相同
  {
    long tot = 0, noTower = 0, boundBad = 0, skipped = 0, zeroBad = 0, upperBad = 0, diffBad = 0, mediaTot = 0, mediaBad = 0;
    double minMargin = 1e9;
    auto checkPoint = [&](const ue::AzrCloudParams& Pon, float e, float n, float h, float mip, bool media, float mipDist) {
      ue::AzrCloudParams Poff = Pon; Poff.TopEarlyOut = 0.0f;
      ue::AzrCloudWeather a = weatherAt(Pon, e, n, h, mip), b = weatherAt(Poff, e, n, h, mip);
      tot++;
      if (b.TowerSel <= 0.0f) {
        noTower++;
        double m = double(b.TopBound) - 0.002 - double(b.CapH);
        minMargin = std::min(minMargin, m);
        // 推導出來的上界（不含 0.002 餘裕）在很多點剛好等於 capHeight（雲頂沒被夾、上界很緊），float 進位會差 1e-7 左右：
        // 容許 1e-5（是 0.002 餘裕的 1/200），超過才算推導錯
        if (m < -1e-5) { if (boundBad < 5) std::printf("  E1 上界比 capHeight 低：東 %.0f 北 %.0f 高 %.0f 上界 %.6f cap %.6f\n", e, n, h, b.TopBound, b.CapH); boundBad++; }
      }
      if (a.EarlyOut > 0.5f) {
        skipped++;
        if (b.Density.x != 0.0f) { if (zeroBad < 5) std::printf("  E1 跳過但主雲層不是 0：東 %.0f 北 %.0f 高 %.0f 主雲層 %.9g\n", e, n, h, b.Density.x); zeroBad++; }
        if (a.Density.y != b.Density.y || a.Density.z != b.Density.z) upperBad++;
      } else if (a.Density.x != b.Density.x || a.Density.y != b.Density.y || a.Density.z != b.Density.z || a.CloudHF != b.CloudHF) diffBad++;
      if (media) {
        ue::AzrCloudParams Mon = Pon, Moff = Poff;
        Mon.SkyUp = Moff.SkyUp = vec3(0.3f, 0.5f, 0.9f); Mon.SunGround = Moff.SunGround = vec3(3.0f, 2.7f, 2.6f);
        for (int path = 0; path < 2; ++path) {
          vec3 ca, cb;
          ue::AzrCloudUEOut x = ueMedia(Mon, e, n, h, mipDist, path ? 0.0f : 1.0f, &ca), y = ueMedia(Moff, e, n, h, mipDist, path ? 0.0f : 1.0f, &cb);
          mediaTot++;
          if (x.Extinction != y.Extinction || x.Albedo * x.Extinction != y.Albedo * y.Extinction || x.Emissive.x != y.Emissive.x || x.Emissive.y != y.Emissive.y ||
              x.Emissive.z != y.Emissive.z || (ca.x > 0.0f) != (cb.x > 0.0f)) mediaBad++;
        }
      }
    };
    // 格點：7 種預設天氣，東西南北 ±60 km（每 4 km）、高度 0～18 km（每 150 m）、mip 0／150 km／230 km 輪流；近處的點也走全精度
    for (const Preset& P : PRESETS) {
      ue::AzrCloudParams U = ueParams(P);
      int col = 0;
      for (int j = 0; j <= 30; ++j) for (int i = 0; i <= 30; ++i, ++col) {
        float e = -60000.0f + 4000.0f * i + 137.0f, n = -60000.0f + 4000.0f * j - 71.0f;
        int mi = col % 5; float mip = std::log2(std::max(1.0f, 1.0f + MIPD[mi] * 1e-5f));
        ue::AzrCloudParams Uc = U; Uc.PreciseW = (col % 3 == 0) ? 1.0f : 0.0f;
        for (int k = 0; k <= 120; ++k) checkPoint(Uc, e, n, 150.0f * k + 23.0f, mip, (k + col) % 9 == 0, MIPD[mi]);
      }
    }
    long gridTot = tot;
    // 隨機：120 組隨機天氣參數 × 2 萬個隨機點（±300 km、0～20 km、隨機 mip、隨機全精度）
    Rng r(20261222);
    for (int v = 0; v < 120; ++v) {
      ue::AzrCloudParams U = randomParams(r, v);
      for (int q = 0; q < 20000; ++q) {
        ue::AzrCloudParams Uc = U; Uc.PreciseW = (r.u() & 1) ? 1.0f : 0.0f;
        float e = r.f(-300000, 300000), n = r.f(-300000, 300000), h = r.f(0, 20000), md = r.f(0, 2.3e5f);
        checkPoint(Uc, e, n, h, std::log2(std::max(1.0f, 1.0f + md * 1e-5f)), q % 13 == 0, md);
      }
    }
    std::printf("\n== E1 雲頂提早結束（格點 %ld 點＋隨機 %ld 點，120 組隨機天氣）：沒有雲塔的點 %ld，上界（不含 0.002 餘裕）比實際 capHeight 低超過 1e-5 的 %ld 點（最小餘裕 %.4g，高度比例；負的是 float 進位）；"
                "跳過 %ld 點（%.1f%%），其中完整計算主雲層不是 0：%ld、高積雲／卷雲不同：%ld；沒跳過的點和關掉時不同：%ld；材質輸出比對 %ld 次不同 %ld %s\n",
      gridTot, tot - gridTot, noTower, boundBad, minMargin, skipped, 100.0 * skipped / std::max(1L, tot), zeroBad, upperBad, diffBad, mediaTot, mediaBad,
      boundBad || zeroBad || upperBad || diffBad || mediaBad ? "不通過" : "通過");
    if (boundBad || zeroBad || upperBad || diffBad || mediaBad || skipped == 0) g_fail++;

    // 跳過比例（保守密度在雲層範圍內要算的點裡，有幾成走了提早結束）：視線（10,000／30,000 ft 平視）、往太陽 65° 的光線、垂直光線
    std::printf("  跳過比例（保守密度要算的點裡提早結束的比例）：\n");
    for (const Preset& P : PRESETS) {
      ue::AzrCloudParams U = ueParams(P);
      ue::AzrCloudLayers L = ue::AzrCloud_Layers(U);
      float top = std::max(L.MaxH.x, std::max(L.MaxH.y, L.MaxH.z));
      auto count = [&](float e, float n, float h, float mip, long& ev, long& sk) {
        if (!ue::AzrCloud_InsideActiveLayer(U, L, h)) return;
        ev++; if (weatherAt(U, e, n, h, mip).EarlyOut > 0.5f) sk++;
      };
      long ev[4] = { 0, 0, 0, 0 }, sk[4] = { 0, 0, 0, 0 };
      Rng rr(7);
      for (int ray = 0; ray < 60; ++ray) {
        float e0 = rr.f(-80000, 80000), n0 = rr.f(-80000, 80000), az = rr.f(0, 6.2831853f);
        for (int c = 0; c < 2; ++c) {
          float camH = c ? 9144.0f : 3048.0f;
          for (float d = 0; d <= 150000.0f; d += 250.0f) count(e0 + std::cos(az) * d, n0 + std::sin(az) * d, camH, ue::AzrCloud_MipLevel(U, d), ev[c], sk[c]);
        }
      }
      for (int ray = 0; ray < 300; ++ray) {
        float e0 = rr.f(-80000, 80000), n0 = rr.f(-80000, 80000), az = rr.f(0, 6.2831853f), h0 = rr.f(L.MinH.x, L.MaxH.x);
        const float ce = std::cos(65.0f * 3.14159265f / 180.0f), se = std::sin(65.0f * 3.14159265f / 180.0f);
        for (float d = 0; h0 + d * se <= top; d += 100.0f) count(e0 + std::cos(az) * ce * d, n0 + std::sin(az) * ce * d, h0 + d * se, 0.0f, ev[2], sk[2]);
        for (float h = 0; h <= top; h += 100.0f) count(e0, n0, h, 0.0f, ev[3], sk[3]);
      }
      auto pc = [](long s1, long e1) { return 100.0 * s1 / std::max(1L, e1); };
      std::printf("    %-15s 視線 10,000 ft %5.1f%%（%ld 點）、30,000 ft %5.1f%%（%ld）；往太陽 65° %5.1f%%（%ld）；垂直 %5.1f%%（%ld）\n", P.name,
                  pc(sk[0], ev[0]), ev[0], pc(sk[1], ev[1]), ev[1], pc(sk[2], ev[2]), ev[2], pc(sk[3], ev[3]), ev[3]);
    }
  }

  // 3. E4：全精度內插的格子中心改用 Load（自己做重複）。和 SampleLevel 在格子中心逐位元相同；另外看全精度 vs 硬體過濾、全精度 vs 網頁差多少（參考）
  {
    long tot = 0, bad = 0;
    Rng r(4242);
    for (int v = 0; v < 160; ++v) {
      ue::AzrCloudParams U = v < 7 ? ueParams(PRESETS[v]) : randomParams(r, v);
      U.PreciseW = 1.0f;
      ue::AzrCloudParams S = U; S.WeatherLoad = 0.0f;
      for (int q = 0; q < 6000; ++q) {
        float e = r.f(-400000, 400000), n = r.f(-400000, 400000), h = r.f(0, 16000), mip = (q % 4) == 0 ? 0.0f : r.f(0, 1.5f);
        ue::AzrCloudWeather a = weatherAt(U, e, n, h, mip), b = weatherAt(S, e, n, h, mip);
        tot++;
        if (a.Density.x != b.Density.x || a.Density.y != b.Density.y || a.Density.z != b.Density.z || a.CloudHF != b.CloudHF) {
          if (bad < 5) std::printf("  E4 不同：東 %.0f 北 %.0f 高 %.0f：%.9g vs %.9g\n", e, n, h, a.Density.x, b.Density.x);
          bad++;
        }
      }
    }
    // 參考：全精度 vs 網頁（CPU 上兩者都是精確的雙線性；差別只在 mip 小數 ≤ 0.001 時不內插）、全精度 vs 硬體過濾（CPU 上相同）
    Stat sw, sh;
    for (const Preset& P : PRESETS) {
      setWeb(P);
      ue::AzrCloudParams A = ueParams(P); A.PreciseNearKm = 1000.0f;
      ue::AzrCloudParams B = ueParams(P); B.PreciseNearKm = 0.0f;
      for (int j = 0; j <= 20; ++j) for (int i = 0; i <= 20; ++i) for (int k = 0; k <= 60; ++k) {
        float e = -60000.0f + 6000.0f * i + 11.0f, n = -60000.0f + 6000.0f * j + 7.0f, h = 250.0f * k + 37.0f;
        if (!webInside(h)) continue;
        float a = uePoint(A, e, n, h, 0, 1, nullptr), b = uePoint(B, e, n, h, 0, 1, nullptr), w = webPoint(e, n, h, 0).ext;
        sw.add(w, a); sh.add(b, a);
      }
    }
    std::printf("\n== E4 全精度內插改用 Load：%ld 點（160 組天氣、±400 km）和 SampleLevel 不同 %ld 點 %s；參考：全精度 vs 網頁 消光最大差 %.3g（不符 %ld 點）、全精度 vs 硬體過濾 最大差 %.3g\n",
      tot, bad, bad ? "不通過" : "通過", sw.maxAbs, sw.mism, sh.maxAbs);
    if (bad) g_fail++;
  }

  // 4. takram 薄霧（SkyHazeMode 1）：網頁 clouds.frag approximateHaze＋getHazeRayNearFar（flatWorld 平面版，機械式取出）vs AzrHaze_UE_TakramPost
  {
    Stat st; long n = 0, nHaze = 0; double maxA = 0;
    Rng r(99);
    for (int q = 0; q < 400000; ++q) {
      float camH = (q % 7 == 0) ? r.f(-50, 0) : r.f(0, 22000);
      float du = (q % 11 == 0) ? r.f(-2e-5f, 2e-5f) : r.f(-1, 1);
      float hz = std::sqrt(std::max(0.0f, 1.0f - du * du));
      vec3 dir(hz * 0.6f, hz * 0.8f, du);
      vec3 sun = sl::normalize(vec3(r.f(-1, 1), r.f(-1, 1), r.f(-0.2f, 1)));
      float scene = (q % 3 == 0) ? -1.0f : r.f(1, 400000);
      float cover = r.f(0, 1), haze = r.f(0, 1.5f), skl = r.f(0.2f, 2.0f), maxH = r.f(8000, 18000), nearM = r.f(0, 2);
      vec3 sunI(r.f(1e3f, 1.3e5f), r.f(1e3f, 1.2e5f), r.f(1e3f, 1.1e5f)), skyI(r.f(1e3f, 9e4f), r.f(1e3f, 9e4f), r.f(1e3f, 1.2e5f));
      vec3 col(r.f(0, 5e4f), r.f(0, 5e4f), r.f(0, 5e4f));
      // 網頁
      webhaze::gCamH = camH; webhaze::coverage = cover; webhaze::hazeDensityScale = 3e-5f * haze; webhaze::hazeExponent = 1e-3f;
      webhaze::hazeScatteringCoefficient = 0.9f; webhaze::hazeAbsorptionCoefficient = 0.5f; webhaze::skyLightScale = skl;
      webhaze::minHeight = 150.0f; webhaze::maxHeight = maxH; webhaze::shadowTopHeight = maxH; webhaze::cameraNear = nearM;
      webhaze::scatterAnisotropy = vec2(0.84f, -0.25f); webhaze::scatterAnisotropyMix = 0.58f;
      webhaze::vGroundIrradiance.sun = sunI; webhaze::vGroundIrradiance.sky = skyI;
      vec3 cam(0.0f, 0.0f, camH);
      webhaze::IntersectionResult ir = webhaze::getIntersections(cam, dir);
      vec2 nf = webhaze::getHazeRayNearFar(ir);
      if (scene > 0.0f) nf.y = std::min(nf.y, scene);
      vec4 hw = webhaze::approximateHaze(cam + dir * nearM, dir, nf.y - nf.x, sl::dot(sun, dir), 0.0f);
      vec3 web = sl::mix(col, vec3(hw.x, hw.y, hw.z), hw.w);
      // UE
      vec3 uo = uehaze::AzrHaze_UE_TakramPost(col, dir, scene, camH, sun, vec4(3e-5f * haze, 1e-3f, cover, skl), vec4(sunI.x, sunI.y, sunI.z, maxH),
                                              vec4(skyI.x, skyI.y, skyI.z, nearM));
      for (int c = 0; c < 3; ++c) st.add(web[c] / 1e4, uo[c] / 1e4);      // 1e4：亮度量級 → 相對差
      n++; if (hw.w > 0.0f) nHaze++; maxA = std::max(maxA, double(hw.w));
    }
    // a² 的說明數字：同一條視線，網頁加上去的光是 inscatter·a（inscatter 本身已乘 a），UE 高度霧的形狀是 ·a
    float aMid; {
      webhaze::gCamH = 300.0f; webhaze::coverage = 0.4f; webhaze::hazeDensityScale = 3e-5f * 0.4f;
      vec3 cam(0, 0, 300.0f), dir(1, 0, 0);
      vec4 hw = webhaze::approximateHaze(cam, dir, 50000.0f, 0.0f, 0.0f); aMid = hw.w;
    }
    std::printf("\n== takram 薄霧後製（SkyHazeMode 1）：網頁 approximateHaze 平面版 vs UE AzrHaze_UE_TakramPost %ld 組（有霧 %ld、最濃 a %.3f）：最大差 %.3g（×1e4 亮度），不符 %ld %s；"
                "晴天鏡頭 300 m、水平 50 km：a＝%.4f → 網頁合成加上 a²＝%.4f 倍的單位亮度（高度霧的形狀是 a）\n",
      n, nHaze, maxA, st.maxAbs, st.mism, st.mism ? "不通過" : "通過", aMid, aMid * aMid);
    if (st.mism || nHaze == 0) g_fail++;
  }

  // 色調映射：網頁 neutralTone（PBR Neutral，startCompression 0.76）vs UE AzrPost_PbrNeutral，0～64 的亮度、各種顏色
  {
    Stat st; long n = 0;
    for (int i = 0; i <= 400; ++i) for (int c = 0; c < 7; ++c) {
      float v = 64.0f * std::pow(float(i) / 400.0f, 3.0f);
      const float tint[7][3] = { {1, 1, 1}, {1, 0.5f, 0.2f}, {0.2f, 0.5f, 1}, {0.05f, 1, 0.3f}, {1, 0.9f, 0.88f}, {0.3f, 0.3f, 0.31f}, {0, 0.02f, 0.9f} };
      vec3 x(v * tint[c][0], v * tint[c][1], v * tint[c][2]);
      vec3 a = webtone::neutralTone(x), b = uepost::AzrPost_PbrNeutral(x);
      for (int k = 0; k < 3; ++k) st.add(a[k], b[k]);
      n++;
    }
    vec3 s = uepost::AzrPost_SrgbOetf(vec3(0.0f, 0.0031308f, 0.5f));
    bool srgbOk = std::fabs(s[0]) < 1e-7f && std::fabs(s[1] - 0.0404499f) < 1e-5f && std::fabs(s[2] - 0.735357f) < 1e-5f;
    std::printf("\n== 色調映射 PBR Neutral：網頁 vs UE 最大差 %.3g，不符 %ld（%ld 組顏色）；sRGB 編碼 0／0.0031308／0.5 → %.6g／%.6g／%.6g %s\n",
      st.maxAbs, st.mism, n, s[0], s[1], s[2], srgbOk ? "通過" : "不通過");
    if (st.mism || !srgbOk) g_fail++;
  }
  {
    // 細節侵蝕的每像素抖動（AzrCloud_PixelJitter，interleaved gradient noise）：值在 0～1、平均約 0.5、每格換花樣
    double sum = 0, mn = 1, mx = 0; long n = 0, same = 0;
    for (int f = 0; f < 64; ++f) for (int y = 0; y < 64; ++y) for (int x = 0; x < 64; ++x) {
      float j = ue::AzrCloud_PixelJitter(vec2(x + 0.5f, y + 0.5f), float(f));
      float j1 = ue::AzrCloud_PixelJitter(vec2(x + 0.5f, y + 0.5f), float((f + 1) % 64));
      if (j == j1) same++;
      sum += j; mn = std::min(mn, double(j)); mx = std::max(mx, double(j)); n++;
    }
    bool ok = mn >= 0.0 && mx < 1.0 && std::fabs(sum / n - 0.5) < 0.01 && same < n / 100;
    std::printf("\n== 細節侵蝕每像素抖動：範圍 %.4f～%.4f、平均 %.4f、和下一格相同 %ld／%ld %s\n", mn, mx, sum / n, same, n, ok ? "通過" : "不通過");
    if (!ok) g_fail++;
  }
  // 5. 第七輪：網頁夜空 renderNightSky（NightSky.ts，機械式取出）vs AzrNight_Sky（AzrNight.ush）
  {
    Stat st; long n = 0, nStar = 0, nMoon = 0, nGal = 0;
    Rng r(7);
    for (int q = 0; q < 400000; ++q) {
      vec3 moon = sl::normalize(vec3(r.f(-1, 1), r.f(-0.1f, 1), r.f(-1, 1)));
      vec3 d;
      if (q % 4 == 0) d = sl::normalize(moon + vec3(r.f(-0.02f, 0.02f), r.f(-0.02f, 0.02f), r.f(-0.02f, 0.02f)));      // 月盤附近
      else d = sl::normalize(vec3(r.f(-1, 1), (q % 9 == 0) ? r.f(-0.1f, 0.15f) : r.f(-1, 1), r.f(-1, 1)));
      vec2 cl((q % 5 == 0) ? 0.0f : r.f(0, 1), (q % 3 == 0) ? 0.0f : r.f(0, 1));
      float spin = r.f(0, 6.2831853f), ang = r.f(1e-4f, 3e-3f);
      webnight::uNightClarity = cl; webnight::uNightSpin = spin; webnight::uNightMoon = moon;
      vec3 w = webnight::renderNightSky(d, ang);
      vec3 g = testGalaxy(uenight::AzrNight_GalaxyUv(d, spin));
      vec3 u = uenight::AzrNight_Sky(d, ang, cl, spin, moon, g);
      for (int c = 0; c < 3; ++c) st.add(w[c], u[c]);
      n++;
      if (webnight::nightStars(vec2(0.5f), 164.0f, 0.99f, ang) > 0.0f) nStar++;
      if (sl::dot(d, moon) > 0.9999f && moon.y > 0.0f) nMoon++;
      if (cl.y > 0.001f && d.y > -0.055f) nGal++;
    }
    // 座標換算：UE（X 北、Y 東、Z 上）→ 網頁（x 東、y 上、z 南）；北天極（網頁 (0, 0.407, −0.914)）＝UE 北方仰角 24°
    vec3 pole = uenight::AzrNight_ToWeb(vec3(std::cos(0.41917f), 0.0f, std::sin(0.41917f)));
    bool axisOk = std::fabs(pole.x) < 1e-6f && std::fabs(pole.y - 0.407f) < 2e-3f && std::fabs(pole.z + 0.914f) < 2e-3f;
    vec3 mix = uenight::AzrNight_Compose(vec3(10, 20, 30), vec3(0.1f, 0.2f, 0.3f), 1000.0f, 0.25f);
    bool mixOk = std::fabs(mix.x - (10 * 0.75f + 100 * 0.25f)) < 1e-3f && std::fabs(mix.z - (30 * 0.75f + 300 * 0.25f)) < 1e-3f;
    std::printf("\n== 網頁夜空 renderNightSky vs UE AzrNight_Sky：%ld 方向（月盤附近 %ld、有銀河 %ld）：最大差 %.3g，不符 %ld %s；"
                "北天極換軸 (%.4f, %.4f, %.4f) %s；mix(物理天空, 夜空×換算, n) %s\n",
      n, nMoon, nGal, st.maxAbs, st.mism, st.mism ? "不通過" : "通過", pole.x, pole.y, pole.z, axisOk ? "通過" : "不通過", mixOk ? "通過" : "不通過");
    (void)nStar;
    if (st.mism || nMoon == 0 || nGal == 0 || !axisOk || !mixOk) g_fail++;
  }
  // 6. 第七輪：網頁月光照雲（VolumetricSky.ts 的兩行＋takram 8 階多重散射、雙瓣 HG）vs AzrCloud_WebMoonRadiance
  {
    Stat st; long n = 0; double maxV = 0;
    Rng r(11);
    webmoon::scatterAnisotropy = vec2(0.84f, -0.25f); webmoon::scatterAnisotropyMix = 0.58f;
    for (int q = 0; q < 200000; ++q) {
      vec3 col(r.f(0, 8000), r.f(0, 9000), r.f(0, 12000));
      float depth = (q % 7 == 0) ? 0.5f : r.f(0, 40), c = r.f(-1, 1), dist = r.f(0, 300000);
      webmoon::uMoonCol = col;
      vec3 w = webmoon::webMoon(depth, c, vec2(dist * 0.3f, 0.0f), dist * 0.7f);
      vec3 u = ue::AzrCloud_WebMoonRadiance(col, depth, c, dist);
      for (int k = 0; k < 3; ++k) { st.add(w[k] / 1e4, u[k] / 1e4); maxV = std::max(maxV, double(w[k])); }
      n++;
    }
    std::printf("\n== 網頁月光照雲（每一步的入射亮度）vs UE AzrCloud_WebMoonRadiance：%ld 組（最亮 %.0f）：最大差 %.3g（×1e4），不符 %ld %s\n",
      n, maxV, st.maxAbs, st.mism, st.mism ? "不通過" : "通過");
    if (st.mism) g_fail++;
  }
  // 7. 第八輪：月光的雲影（AzrCloud_UE_MoonShadow，Light Function）：
  //    K 0／月亮低／點在雲頂以上 → 1；值在 [1 − K, 1]；每步 ≤ 200 m、最多 64 步 vs 同一個粗密度 512 步細算（光學深度的離散誤差）；多雲時地面真的有影子
  {
    Stat st; long n = 0, shaded = 0; bool okTriv = true, okRange = true;
    double worst = 0, worstEl = 0; std::vector<double> diffs;
    Rng r(23);
    for (const Preset& P : PRESETS) {
      ue::AzrCloudParams UP = ueParams(P);
      ue::AzrCloudLayers UL = ue::AzrCloud_Layers(UP);
      for (int q = 0; q < 400; ++q) {
        const float e = r.f(-40000, 40000), nn = r.f(-40000, 40000), hM = r.f(0, 600);
        const float el = r.f(8, 80) * 3.14159265f / 180.f, az = r.f(0, 6.2831853f);
        const vec3 moonUE(std::cos(el) * std::cos(az), std::cos(el) * std::sin(az), std::sin(el));      // MPC MoonDirection：X 北、Y 東、Z 上
        const vec3 cam(nn * 100.f, e * 100.f, hM * 100.f + 30000.f), rel(0.f, 0.f, -30000.f);
        const float K = r.f(0.1f, 1.0f);
        sl::SamplerState s;
        const float v = ue::AzrCloud_UE_MoonShadow(UP, rel, cam, moonUE, K, UW(), s);
        if (!(v >= 1.f - K - 1e-5f && v <= 1.f + 1e-6f)) okRange = false;
        if (ue::AzrCloud_UE_MoonShadow(UP, rel, cam, moonUE, 0.f, UW(), s) != 1.f) okTriv = false;
        const vec3 lowMoon(std::cos(0.05f), 0.f, std::sin(0.05f));      // sin 仰角 0.05 < 0.07
        if (ue::AzrCloud_UE_MoonShadow(UP, rel, cam, lowMoon, K, UW(), s) != 1.f) okTriv = false;
        const vec3 above(cam.x, cam.y, (std::max({UL.MaxH.x, UL.MaxH.y, UL.MaxH.z}) + 10.f) * 100.f);
        if (ue::AzrCloud_UE_MoonShadow(UP, vec3(0.f, 0.f, 0.f), above, moonUE, K, UW(), s) != 1.f) okTriv = false;
        // 細算：同一個粗密度、512 步
        const vec3 d(moonUE.y, moonUE.x, moonUE.z);
        float zLo = UL.MinH.x, zHi = UL.MaxH.x;
        const vec3 on = ue::AzrCloud_LayerOn(UP, UL);
        if (on.y > 0.5f) { zLo = std::min(zLo, UL.MinH.y); zHi = std::max(zHi, UL.MaxH.y); }
        if (on.z > 0.5f) { zLo = std::min(zLo, UL.MinH.z); zHi = std::max(zHi, UL.MaxH.z); }
        const float t0 = std::max(0.f, (zLo - hM) / d.z), t1 = (zHi - hM) / d.z;
        ue::AzrCloudParams Pc = UP; Pc.PreciseW = 0.f;
        const float mip = ue::AzrCloud_MipLevel(Pc, 300.f);
        double od = 0; const int N = 512; const double dt = (t1 - t0) / N;
        for (int i = 0; i < N; ++i) {
          const float t = float(t0 + (i + 0.5) * dt);
          const float qe = e + d.x * t, qn = nn + d.y * t, qz = hM + d.z * t;
          ue::AzrCloudWeather W = ue::AzrCloud_SampleWeather(Pc, UL, UW(), s, ue::AzrCloud_Uv(Pc, qe, qn), qz, mip);
          for (int k = 0; k < 3; ++k) od += std::min(1.f, std::max(0.f, W.Density[k] * UL.DensityScale[k] * (0.75f * W.HF[k] + 0.25f))) * (Pc.Scattering + Pc.Absorption) * dt;
        }
        const float lowK = sl::smoothstep(0.07f, 0.3f, d.z);
        const double ref = 1.0 - K * lowK * (1.0 - std::exp(-od));
        st.add(ref, v); diffs.push_back(std::fabs(ref - v)); n++;
        if (std::fabs(ref - v) > worst) { worst = std::fabs(ref - v); worstEl = el * 180.0 / 3.14159265; }
        if (v < 0.9f) shaded++;
      }
    }
    std::sort(diffs.begin(), diffs.end());
    const double p99 = diffs.empty() ? 0 : diffs[size_t(0.99 * (diffs.size() - 1))];
    std::printf("\n== 月光雲影（AzrCloud_UE_MoonShadow，每步 ≤ 200 m、最多 64 步）vs 同一粗密度 512 步細算：%ld 點，平均差 %.4f、99%% 的點差 ≤ %.3f、最大差 %.3f（月亮仰角 %.0f°）；"
                "亮度 < 0.9 的點 %ld；K 0／月亮低／雲頂以上＝1 %s；範圍 [1 − K, 1] %s\n",
                n, st.sumAbs / std::max(1L, st.n), p99, worst, worstEl, shaded, okTriv ? "通過" : "不通過", okRange ? "通過" : "不通過");
    // 【提案】門檻：平均差 0.01、99% 的點 0.2（影子濃淡；位置由同一個天氣圖決定。最大差只列出，不當門檻：雲邊上擦過的光線少數點差很多）
    if (!okTriv || !okRange || p99 > 0.2 || st.sumAbs / std::max(1L, st.n) > 0.01 || shaded == 0) g_fail++;
  }
  std::printf("\n%s\n", g_fail ? "== 有項目不通過" : "== 全部通過");
  return g_fail ? 1 : 0;
}
