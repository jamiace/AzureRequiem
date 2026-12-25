// 見 AzrMobileCore.h
#include "AzrMobileCore.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>

#include "Core/AzrJsonLite.h"
#include "Core/AzrSunMoon.h"

namespace azrm {
namespace {
inline double Sat(double x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
inline double Smooth(double a, double b, double x) { const double t = Sat((x - a) / (b - a)); return t * t * (3 - 2 * t); }
constexpr double kPi = 3.14159265358979323846;
}  // namespace

// 05＝導演認可的「平常白天」那張的連片雲（雲量、高度、厚度照 r18 的參數）；其他幾種【提案】
const Weather kWeathers[kWeatherCount] = {
  {"clear", "晴天", 0.0f, 1300, 500, 1.0f, 0.62f, 1100, 1500, 0, 0.55f, 0, 0.10f, 0, 0},
  {"day", "平常", 0.62f, 1300, 720, 1.0f, 0.0f, 1100, 1200, 0, 0.35f, 0, 0.10f, 0, 0},
  {"broken", "多雲", 0.95f, 1700, 900, 1.0f, 0.55f, 900, 1100, 0, 0.60f, 0.10f, 0.25f, 0, 0},
  {"sea", "雲海", 0.0f, 1300, 500, 1.0f, 1.0f, 900, 2600, 1, 0.60f, 0.85f, 0.10f, 0, 0},
  {"overcast", "陰天", 1.35f, 1200, 1000, 0.9f, 0.0f, 900, 1100, 0, 0.0f, 0.85f, 0.60f, 0, 0},
  {"rain", "下雨", 1.55f, 1100, 1400, 1.0f, 0.0f, 700, 1100, 0, 0.0f, 0.97f, 1.20f, 1, 0.35f},
  {"fog", "起霧", 0.55f, 1500, 500, 0.9f, 0.0f, 900, 1100, 0, 0.30f, 0.25f, 0.90f, 0, 1.6f},
};

Weather BlendWeather(const Weather& a, const Weather& b, float k) {
  k = static_cast<float>(Sat(k));
  auto L = [k](float x, float y) { return x + (y - x) * k; };
  Weather r = k < 0.5f ? a : b;
  const float s = static_cast<float>(Smooth(0, 1, k));
  auto Ls = [s](float x, float y) { return x + (y - x) * s; };
  r.aCov = Ls(a.aCov, b.aCov);
  // 沒有雲的那一邊借用另一邊的高度、厚度
  auto Layer = [&](float ca, float cb, float x, float y) { return ca <= 0 ? y : cb <= 0 ? x : Ls(x, y); };
  r.aBase = Layer(a.aCov, b.aCov, a.aBase, b.aBase); r.aThick = Layer(a.aCov, b.aCov, a.aThick, b.aThick); r.aRag = Layer(a.aCov, b.aCov, a.aRag, b.aRag);
  if (a.uCov > 0 && b.uCov > 0 && a.uSea != b.uSea) {      // 一朵朵和雲海用不同的分布圖：先退到沒有，再長新的
    const Weather& w = k < 0.5f ? a : b; const float f = static_cast<float>(k < 0.5f ? 1 - Smooth(0, 0.5, k) : Smooth(0.5, 1, k));
    r.uCov = w.uCov * f; r.uBase = w.uBase; r.uThick = w.uThick; r.uSea = w.uSea;
  } else {
    r.uCov = Ls(a.uCov, b.uCov); r.uBase = Layer(a.uCov, b.uCov, a.uBase, b.uBase); r.uThick = Layer(a.uCov, b.uCov, a.uThick, b.uThick);
    r.uSea = Layer(a.uCov, b.uCov, a.uSea, b.uSea);
  }
  r.cirrus = L(a.cirrus, b.cirrus); r.gray = Ls(a.gray, b.gray); r.haze = L(a.haze, b.haze); r.rain = L(a.rain, b.rain); r.fog = L(a.fog, b.fog);
  return r;
}

void SunMoonAt(double hour, double sun[3], double moon[3]) {
  const azrw::GeoPos g; const double jd = azrw::JulianDay(2026, 3, 20, hour - 8.0);
  for (int i = 0; i < 2; i++) {
    const azrw::SunState s = azrw::SunPosition(jd + (i ? 11.1 / 24.0 : 0.0), g); double* o = i ? moon : sun;
    const double a = s.azimuthDeg * kPi / 180, e = s.elevationDeg * kPi / 180;
    o[0] = std::cos(e) * std::cos(a); o[1] = std::cos(e) * std::sin(a); o[2] = std::sin(e);
  }
}

SkyFrame BuildSky(const Weather& w, const SkyInput& in) {
  SkyFrame f; std::memset(&f, 0, sizeof f);
  const double sz = in.sun[2], mie = 3.6e-6;
  const double night = 1 - Smooth(-0.21, -0.03, sz);
  const double topA = w.aCov > 0 ? w.aBase + 0.5 * w.aThick : 0, topU = w.uCov > 0 && w.uSea > 0.5f ? w.uBase + 0.35 * w.uThick : 0, deck = std::max({topA, topU, 1.0});
  const double gray = w.gray * (1 - Smooth(0.55 * deck, deck, in.camZ));
  // 太陽在大氣頂的亮度＝20（相對值）
  const double sun = 20.0;
  // 天光：頭頂與貼近海面的平均亮度。太陽低的時候頭頂偏藍紫、低處偏橘；入夜慢慢收到剩月光
  double top[3], low[3];
  const double up = Smooth(-0.13, 0.20, sz), day = Smooth(0.0, 0.45, sz), dusk = Smooth(-0.16, -0.01, sz) * (1 - Smooth(0.05, 0.38, sz));
  const double cDay[3] = {0.23, 0.42, 0.80}, cDusk[3] = {0.34, 0.21, 0.47}, cNight[3] = {0.0075, 0.0115, 0.0210};
  const double lDay[3] = {0.20, 0.33, 0.50}, lDusk[3] = {0.36, 0.15, 0.24};
  const double g = 0.10 + 0.90 * Smooth(-0.05, 0.75, sz);
  for (int c = 0; c < 3; c++) {
    const double d = cDay[c] * g * 1.55 * day + cDay[c] * 0.22 * (1 - day) * up + cDusk[c] * 0.42 * dusk;
    const double l = lDay[c] * g * 1.25 * day + lDay[c] * 0.18 * (1 - day) * up + lDusk[c] * 0.34 * dusk;
    const double grayTop[3] = {0.43, 0.47, 0.53}, m = (0.03 + 1.35 * g) * up;
    top[c] = (d + (grayTop[c] * m - d) * gray) + cNight[c] * night;
    low[c] = (l + (grayTop[c] * m * 0.42 - l) * gray) + cNight[c] * 0.7 * night;
  }
  // 曝光：跟著天光走，但不完全補回來（傍晚還是要比中午暗、夜裡看得出是夜裡）
  const double lum = (0.2126 * top[0] + 0.7152 * top[1] + 0.0722 * top[2]) + 0.10 * sun * 0.05 * Smooth(-0.02, 0.4, sz) * (1 - gray);
  const double ex = 0.30 * std::pow(0.62 / std::max(lum, 0.0022), 0.42);
  const double v[kSkyVecs][4] = {
    {in.sun[0], in.sun[1], sz, 1.4 * (1 - 0.82 * gray)},
    {sun, sun * (0.97 - 0.13 * dusk), sun * (0.93 + 0.10 * dusk), w.rain > 0 ? 0.022 + 0.006 * w.rain : 0.022},
    {top[0], top[1], top[2], mie},
    {low[0], low[1], low[2], 0.55 * (1 - Smooth(0.1, 0.5, sz)) + 0.12},
    {in.moon[0], in.moon[1], in.moon[2], 1.24 + 0.10 * dusk - 0.35 * gray},
    {w.aCov, w.aBase, w.aThick, w.aRag},
    {w.uCov, w.uBase, w.uThick, w.uSea},
    {in.windNorthM, in.windEastM, in.timeSec, w.cirrus},
    {gray, w.haze, night, w.rain * (1 - Smooth(deck - 300, deck, in.camZ))},
    {ex, in.steps, w.fog, 0},
    {in.shoreX, in.shoreY, in.shoreSize, in.shoreOn ? 1.0 : 0.0},
    {static_cast<double>(in.frame % 8), 0.30 * Smooth(-0.21, -0.07, sz) * (1 - Smooth(-0.05, 0.05, sz)), in.pixRad, 1},
  };
  for (int i = 0; i < kSkyVecs; i++) for (int j = 0; j < 4; j++) f.p[i][j] = static_cast<float>(v[i][j]);
  return f;
}

void Stick::Move(float px, float py, float radius) {
  if (!on || radius <= 0) return;
  float dx = (px - cx) / radius, dy = (py - cy) / radius;
  const float l = std::sqrt(dx * dx + dy * dy);
  if (l > 1) { dx /= l; dy /= l; }
  x = dx; y = -dy;      // 畫面座標往下為正；搖桿往上推為正
}

double SliderToHour(double k) { const double m = std::round(Sat(k) * 288.0) * 5.0; return std::min(m, 1435.0) / 60.0; }
double HourToSlider(double h) { h = std::fmod(h, 24.0); if (h < 0) h += 24.0; return h / 24.0; }
std::string HourText(double h) {
  int m = static_cast<int>(std::floor(HourToSlider(h) * 1440.0 + 1e-6)) % 1440;
  char b[16]; std::snprintf(b, sizeof b, "%02d:%02d", m / 60, m % 60); return b;
}

double UiShortUnits(double w, double h) {
  const double a = std::max(w, h) / std::max(std::min(w, h), 1.0);
  return 1330 + (672 - 1330) * Smooth(1.25, 1.75, a);      // 正方形約 5.3 吋寬、細長約 2.6 吋寬：84 單位的按鈕都約 8.5 公釐
}
bool UiNarrow(double w, double h) { return UiShortUnits(w, h) * w / std::max(std::min(w, h), 1.0) < 1100; }
double CameraHFovDeg(double aspect) {
  const double r = kPi / 360, a = std::max(aspect, 0.2), wide = 2 * std::atan(std::tan(60 * r) * a) / (2 * r), cap = 2 * std::atan(std::tan(95 * r) * a) / (2 * r);
  return std::max(wide, std::min(66.0, cap));      // 垂直最多 95°
}

int64_t Manifest::TotalBytes() const { int64_t n = 0; for (const AssetFile& f : files) n += f.bytes; return n; }
const AssetFile* Manifest::Find(const std::string& name) const { for (const AssetFile& f : files) if (f.name == name) return &f; return nullptr; }

namespace {
bool SafeName(const std::string& s) {
  if (s.empty() || s.size() > 120 || s[0] == '.') return false;
  for (char c : s) if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-')) return false;
  return true;
}
}  // namespace
bool ParseManifest(const std::string& text, Manifest& out, std::string& err) {
  out = Manifest();
  azrw::json::Value v;
  if (!azrw::json::Parse(text, v, err)) return false;
  auto Str = [](const azrw::json::Value* p) { return p && p->IsString() ? p->str : std::string(); };
  if (!v.IsObject() || Str(v.Find("format")) != "AzrMobileAssets") { err = "不是手機素材清單"; return false; }
  out.version = Str(v.Find("version"));
  const azrw::json::Value* fs = v.Find("files");
  if (!fs || !fs->IsArray() || fs->arr.empty()) { err = "清單裡沒有檔案"; return false; }
  for (const azrw::json::Value& e : fs->arr) {
    AssetFile f; f.name = Str(e.Find("name")); f.url = Str(e.Find("url")); f.sha256 = Str(e.Find("sha256"));
    const azrw::json::Value* b = e.Find("bytes"); f.bytes = b ? static_cast<int64_t>(b->NumberOr(0)) : 0;
    const bool hex = f.sha256.size() == 64 && f.sha256.find_first_not_of("0123456789abcdef") == std::string::npos;
    if (!SafeName(f.name) || !SafeName(f.url) || !hex || f.bytes <= 0 || f.bytes > (int64_t(1) << 33) || out.Find(f.name)) { err = "清單裡這一筆不對：" + f.name; out = Manifest(); return false; }
    auto Bad = [&]() { err = "清單裡這一筆的切片不對：" + f.name; out = Manifest(); return false; };
    if (const azrw::json::Value* ps = e.Find("parts")) {
      int64_t sum = 0;
      for (const auto& q : ps->arr) {
        AssetPart a; a.url = Str(q.Find("url")); a.sha256 = Str(q.Find("sha256")); const azrw::json::Value* n = q.Find("bytes"); a.bytes = n ? static_cast<int64_t>(n->NumberOr(0)) : 0;
        if (!SafeName(a.url) || a.sha256.size() != 64 || a.sha256.find_first_not_of("0123456789abcdef") != std::string::npos || a.bytes <= 0 || a.bytes > kMaxPartBytes) return Bad();
        sum += a.bytes; f.parts.push_back(a);
      }
      if (f.parts.empty() || sum != f.bytes) return Bad();
    } else { if (f.bytes > kMaxPartBytes) return Bad(); f.parts.push_back({f.url, f.sha256, f.bytes}); }
    out.files.push_back(f);
  }
  return true;
}

// ---- SHA-256（FIPS 180-4）
namespace {
const uint32_t K256[64] = {
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
inline uint32_t Rot(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }
}  // namespace
void Sha256::Reset() {
  const uint32_t i[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
  std::memcpy(h_, i, sizeof h_); len_ = 0; total_ = 0;
}
void Sha256::Block(const unsigned char* b) {
  uint32_t w[64];
  for (int i = 0; i < 16; i++) w[i] = uint32_t(b[i * 4]) << 24 | uint32_t(b[i * 4 + 1]) << 16 | uint32_t(b[i * 4 + 2]) << 8 | b[i * 4 + 3];
  for (int i = 16; i < 64; i++) w[i] = w[i - 16] + (Rot(w[i - 15], 7) ^ Rot(w[i - 15], 18) ^ (w[i - 15] >> 3)) + w[i - 7] + (Rot(w[i - 2], 17) ^ Rot(w[i - 2], 19) ^ (w[i - 2] >> 10));
  uint32_t s[8]; std::memcpy(s, h_, sizeof s);
  for (int i = 0; i < 64; i++) {
    const uint32_t t1 = s[7] + (Rot(s[4], 6) ^ Rot(s[4], 11) ^ Rot(s[4], 25)) + ((s[4] & s[5]) ^ (~s[4] & s[6])) + K256[i] + w[i];
    const uint32_t t2 = (Rot(s[0], 2) ^ Rot(s[0], 13) ^ Rot(s[0], 22)) + ((s[0] & s[1]) ^ (s[0] & s[2]) ^ (s[1] & s[2]));
    s[7] = s[6]; s[6] = s[5]; s[5] = s[4]; s[4] = s[3] + t1; s[3] = s[2]; s[2] = s[1]; s[1] = s[0]; s[0] = t1 + t2;
  }
  for (int i = 0; i < 8; i++) h_[i] += s[i];
}
void Sha256::Add(const void* data, std::size_t n) {
  const unsigned char* p = static_cast<const unsigned char*>(data); total_ += n;
  if (len_) { const std::size_t k = std::min(n, 64 - len_); std::memcpy(buf_ + len_, p, k); len_ += k; p += k; n -= k; if (len_ == 64) { Block(buf_); len_ = 0; } }
  while (n >= 64) { Block(p); p += 64; n -= 64; }
  if (n) { std::memcpy(buf_ + len_, p, n); len_ += n; }
}
std::string Sha256::Hex() {
  const uint64_t bits = total_ * 8; unsigned char pad[72] = {0x80}; const std::size_t k = (len_ < 56 ? 56 : 120) - len_;
  Add(pad, k); unsigned char L[8]; for (int i = 0; i < 8; i++) L[i] = static_cast<unsigned char>(bits >> (56 - 8 * i)); Add(L, 8);
  std::string r; char b[9]; for (uint32_t x : h_) { std::snprintf(b, sizeof b, "%08x", x); r += b; } return r;
}
std::string Sha256Hex(const void* d, std::size_t n) { Sha256 s; s.Add(d, n); return s.Hex(); }

}  // namespace azrm
