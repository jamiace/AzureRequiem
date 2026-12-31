#include "Core/AzrTrueSun.h"

#include <algorithm>
#include <cmath>

namespace azrw {
namespace {
#include "AzrTrueSunTable.inc"
#include "AzrSunVolTable.inc"

constexpr double kDeg = 3.14159265358979323846 / 180.0;
constexpr double kHoldEl = -5.0;      // 引擎的天空從這裡往下掉得比真的快
constexpr double kUAxisAz = 294.9;

// 查表（亮度跨好幾個數量級，取對數內插）
template <int N>
void Row(const double (&Tab)[kTrueSunRows][N], double el, double* out) {
  el = std::clamp(el, Tab[0][0], Tab[kTrueSunRows - 1][0]);
  int i = 0;
  while (i < kTrueSunRows - 2 && Tab[i + 1][0] < el) i++;
  const double t = (el - Tab[i][0]) / (Tab[i + 1][0] - Tab[i][0]);
  for (int c = 0; c < N - 1; c++) out[c] = std::exp(std::log(Tab[i][c + 1]) * (1 - t) + std::log(Tab[i + 1][c + 1]) * t);
}

// 離光源方位 0／45／90／135／180 度的五個值（隔 3 個放一個）→ 餘弦級數 → 固定的四個水平方向（＋U、−U、−V、＋V）。左右對稱，光源在任何方位都查得到
void Spread(const double* q, double az, double out[4]) {
  double h[5];
  for (int n = 0; n < 5; n++) {
    h[n] = q[0] + (n & 1 ? -q[12] : q[12]);
    for (int i = 1; i < 4; i++) h[n] += 2 * q[3 * i] * std::cos(45 * i * n * kDeg);
    h[n] /= n == 0 || n == 4 ? 8 : 4;
  }
  const double axis[4] = {kUAxisAz, kUAxisAz + 180, kUAxisAz - 90, kUAxisAz + 90};
  for (int i = 0; i < 4; i++) {
    double v = 0;
    for (int n = 0; n < 5; n++) v += h[n] * std::cos(n * (axis[i] - az) * kDeg);
    out[i] = std::max(v, 0.0);
  }
}

// 低雲頭上那幾層雲（中層雲、卷雲）被太陽照亮後灑到低雲的光：照遊戲自己的上層雲量的，做法見 light.py 的 LID。
// 每列：朝上；離太陽方位 0／45／90／135／180 度，RGB，每 1 lux 太陽多幾微 cd/m²。太陽 6～12 度漸漸加進來（更低時天空表裡已經有朝上那份）
constexpr double kLidEl[9] = {6, 8, 12, 18, 24, 30, 40, 52, 65};
constexpr double kLid[9][18] = {
    {6170, 5340, 4780, 14710, 11650, 8630, 8400, 6330, 4190, 2690, 1890, 750, 2400, 1530, 170, 2530, 1530, 20},
    {7740, 7090, 6480, 15320, 12820, 9880, 8730, 7060, 4900, 3360, 2570, 1270, 3280, 2340, 770, 3500, 2430, 670},
    {9780, 9770, 9520, 19520, 17830, 14960, 10830, 9680, 7550, 3960, 3410, 2150, 3910, 3210, 1660, 4200, 3380, 1630},
    {14330, 14620, 14660, 25450, 24180, 21440, 14310, 13340, 11200, 5440, 4960, 3660, 5270, 4660, 3130, 5570, 4860, 3160},
    {19290, 19580, 19710, 28520, 27220, 24520, 16420, 15440, 13300, 6850, 6320, 4960, 6590, 5960, 4420, 6880, 6180, 4510},
    {23720, 23800, 23700, 27960, 26740, 24190, 16530, 15540, 13460, 7710, 7070, 5630, 7480, 6760, 5170, 7780, 7010, 5340},
    {30600, 30700, 30670, 25940, 24820, 22520, 15860, 14970, 13080, 8620, 8010, 6590, 8260, 7610, 6160, 8530, 7870, 6410},
    {36160, 36240, 36180, 18780, 17920, 16090, 12610, 11880, 10270, 8850, 8270, 6930, 8570, 8000, 6690, 8810, 8280, 7020},
    {40830, 40870, 40720, 11990, 11420, 10150, 9950, 9380, 8100, 8880, 8320, 7040, 8930, 8400, 7160, 9200, 8730, 7590}
};
void AddLid(double az, double el, double lux, TrueSunLight& o) {
  int i = 0;
  while (i < 7 && el > kLidEl[i + 1]) i++;
  const double t = std::clamp((el - kLidEl[i]) / (kLidEl[i + 1] - kLidEl[i]), 0.0, 1.0), f = std::clamp((el - 6.0) / 6.0, 0.0, 1.0), k = 1e-6 * lux * f * f * (3 - 2 * f);
  const auto V = [&](int c) { return k * (kLid[i][c] + (kLid[i + 1][c] - kLid[i][c]) * t); };
  const double axis[4] = {kUAxisAz, kUAxisAz + 180, kUAxisAz - 90, kUAxisAz + 90};
  for (int c = 0; c < 3; c++) {
    o.lid[0][c] = V(c);
    for (int j = 0; j < 4; j++) {
      const double a = std::fabs(std::remainder(axis[j] - az, 360.0)) / 45.0;
      const int q = std::min(int(a), 3);
      o.lid[2 + j][c] = V(3 + 3 * q + c) + (V(6 + 3 * q + c) - V(3 + 3 * q + c)) * (a - q);
    }
  }
}

double gVivid = 0;      // 超級好天氣開幾成（SetTrueSunVivid）
int gSky = 0;           // 第幾份天空（SetTrueSunSky）
struct DuskSky { int set; TrueSunDuskAir air; const double (*sky)[kTrueSunRows][25]; const double (*band)[kTrueSunRows][34]; };
const DuskSky kDuskSky[] = {{4, {{.0030, .0040, .00040}, {.0028, .0056, .00040}, {.0043, .0118, .0350}, .030, .66, -.30, .42}, &kTrueDuskGold, &kTrueDuskGoldBand},
	{5, {{.0050, .0033, .00100}, {.0050, .0033, .00100}, {.0052, .0143, .0310}, .032, .74, .60, .42}, &kTrueDuskClear, &kTrueDuskClearBand}};      // 4＝滿天橘紫雲（基準_日落09）、5＝乾淨日落（基準_日落08）
const DuskSky* FindDusk(int set) { for (const DuskSky& d : kDuskSky) if (d.set == set) return &d; return nullptr; }

// 一盞光（太陽或月亮）照亮的天空，轉到固定的四個水平方向
void AddSky(double az, double el, double lux, const double col[3], TrueSunLight& o, double& meter, bool moon = false) {
  if (lux <= 0) return;
  double r[24], b[33], v[4];
  Row(kTrueSun, el, r);
  Row(kTrueSunBand, el, b);
  if (gVivid > 0 && !moon) {      // 超級好天氣；月亮照的天空不用
    double r1[24], b1[33];
    Row(kTrueVivid, el, r1);
    Row(kTrueVividBand, el, b1);
    for (int i = 0; i < 24; i++) r[i] += (r1[i] - r[i]) * gVivid;
    for (int i = 0; i < 33; i++) b[i] += (b1[i] - b[i]) * gVivid;
  }
  if (const DuskSky* d = moon ? nullptr : FindDusk(gSky)) { Row(*d->sky, el, r); Row(*d->band, el, b); }
  static const double lum[3] = {.2126, .7152, .0722};
  for (int c = 0; c < 3; c++) {
    const double k = lux * col[c];
    o.sky[0][c] += k * r[c];
    o.sky[1][c] += k * r[3 + c];
    Spread(r + 6 + c, az, v);
    for (int i = 0; i < 4; i++) o.sky[2 + i][c] += k * v[i];
    o.band[0][c] += k * b[c];
    for (int j = 0; j < 2; j++) {
      Spread(b + 3 + 15 * j + c, az, v);
      for (int i = 0; i < 4; i++) o.band[1 + 4 * j + i][c] += k * v[i];
    }
    meter += k * r[21 + c] * lum[c];
    constexpr double isle[3] = {.12, .12, .07};      // 島的反照率（草、樹、岩石各半）【提案】；海 .06。同 light.py 的 ISLE
    o.lid[1][c] += k * r[21 + c] * (1 - .7 * .35) * (isle[c] - .06) * .9 / 3.14159265358979;
  }
}
}  // namespace

namespace {
constexpr double kCloudEl[6] = {3, 7, 13, 22, 40, 65}, kCloudScale[6] = {2.9, 3.4, 2.6, 2.75, 2.85, 2.5}, kCloudMs[6] = {.11, .13, .14, .22, .25, .28};      // light.py 的 SUNK、SUNC：對光子追蹤配的（33 個畫面）【提案】
double CloudLerp(double el, const double* y) {
  int i = 0;
  while (i < 4 && el > kCloudEl[i + 1]) i++;
  return y[i] + (y[i + 1] - y[i]) * std::clamp((el - kCloudEl[i]) / (kCloudEl[i + 1] - kCloudEl[i]), 0.0, 1.0);
}
}  // namespace

double TrueSunCloudScale(double el) { return 2.487 * CloudLerp(el, kCloudScale); }

// 多重散射那一階多強。太陽低時光要橫穿很長的雲，走到一半就從上下兩面漏掉，所以比高太陽少
double TrueSunMsContribution(double el) { return CloudLerp(el, kCloudMs); }

void SetTrueSunVivid(double amount) { gVivid = std::clamp(amount, 0.0, 1.0); }
double TrueSunVivid() { return gVivid; }
double TrueSunDayRamp(double el) { const double x = std::clamp((el - 11.0) / 9.0, 0.0, 1.0); return x * x * (3 - 2 * x); }

// 超級好天氣的天空（照 基準_平常白天05 配的，導演 12-28 02:28：「左邊也行，但那是在超級好天氣」）用幾成：空氣、調色、曝光、雲的陽光一起換。平常 0；太陽 11 度以下 0（日落、夜裡不變）。和 light.py 的 clear 同步【提案】
double TrueSunClear(double el) { return gVivid * TrueSunDayRamp(el); }

// 陽光乘幾成：1＝和光子追蹤一樣亮。白天收到 .62（超級好天氣 .75），雲才不會全擠在底片曲線的白端。同 light.py 的 sungain【提案】
double TrueSunVolGain(double el) { const double x = std::clamp((el - 5.0) / 10.0, 0.0, 1.0); return 1.0 - .38 * x * x * (3 - 2 * x) + (kTrueSunClearSun - .62) * TrueSunClear(el); }

// 預先算好的陽光（VolSun）讀哪兩份、各混多少：看太陽方位，前後兩份之間慢慢混。太陽 −4 度以下換成月亮，不用這一份。同 light.py 的 sunvol
TrueSunVolSlot TrueSunVol(double az, double el) {
  if (el <= -4.0) return {0, 0, 0};
  int i = 0;
  while (i < 30 && az > kSunVolAz[i + 1]) i++;
  return {double(i), std::clamp((az - kSunVolAz[i]) / (kSunVolAz[i + 1] - kSunVolAz[i]), 0.0, 1.0), TrueSunVolGain(el)};
}

// 傍晚的薄霧氣幾成：太陽 6 度開始有、1 度最濃，入夜散掉。和 light.py 的 haze 同步【提案】
double TrueSunHaze(double el) {
  const double x = std::clamp((6.0 - el) / 5.0, 0.0, 1.0), y = std::clamp((el + 12.0) / 6.0, 0.0, 1.0);
  return x * x * (3 - 2 * x) * y * y * (3 - 2 * y);
}

// 白天的白霧幾成：太陽 4～12 度漸漸變成 5 km 厚的一層，遠處的雲和天才接得起來。和 light.py 的 dayhaze 同步【提案】
//   太陽低時（22 度起）收到三成：朝太陽看，這層霧會把半個天空照成白的（12-26 16:18 實拍；導演照片 95 只有太陽旁一小圈白）。29 度以上（15:52 以前）不變【提案】
double TrueSunDayHaze(double el) {
  const double x = std::clamp((el - 4.0) / 8.0, 0.0, 1.0);
  return x * x * (3 - 2 * x) * (1.0 - .7 * TrueSunLowDay(el));
}

// 太陽在 6～29 度之間幾成。和 light.py 的 low 同步
double TrueSunLowDay(double el) {
  const double x = std::clamp((29.0 - el) / 7.0, 0.0, 1.0), y = std::clamp((el - 6.0) / 6.0, 0.0, 1.0);
  return x * x * (3 - 2 * x) * y * y * (3 - 2 * y);
}

// 太陽盤留幾成：傍晚 2～29 度之間多留一點，不然像一顆小月亮，光散不出來（12-26 實拍）。和 light.py 的 sundisc 同步【提案】
double TrueSunDisc(double el) {
  const double x = std::clamp((el - 2.0) / 4.0, 0.0, 1.0), y = std::clamp((29.0 - el) / 7.0, 0.0, 1.0);
  return kTrueSunDisc + (.25 - kTrueSunDisc) * x * x * (3 - 2 * x) * y * y * (3 - 2 * y);
}

// 傍晚的相機：對導演影片「雲形成波浪」逐格配的，22 度以上不動。和 light.py 的 CAM 同步
TrueSunCam TrueSunCamera(double el) {
  constexpr double X[10] = {-18., -8., -5., -3., -1., 1.5, 4., 8., 14., 22.};
  constexpr double V[5][10] = {{1., .8, .5, .45, .45, .5, .6, .65, .7, 1.}, {1., .8, .7, .7, .78, .85, 1., 1., 1., 1.}, {1., 1.6, 2., 2., 2., 1.8, 1.4, 1.4, 1.4, 1.}, {0., 0., 500., 1000., 1100., 1100., 1500., 1600., 1200., 0.}, {0., .1, .45, .45, .7, .7, .2, 0., 0., 0.}};      // 高光反差剩幾成、暗部反差剩幾成、小地方的明暗放大幾倍、白平衡往暖加幾度、多開幾級
  int k = 0;
  while (k < 8 && el > X[k + 1]) k++;
  const double t = std::clamp((el - X[k]) / (X[k + 1] - X[k]), 0.0, 1.0);
  const auto At = [&](int i) { return V[i][k] + (V[i][k + 1] - V[i][k]) * t; };
  return {At(0), At(1), At(2), At(3), At(4)};
}

// 日落後曝光少開幾級：照度換算的那條補過頭，天空先變亮、再突然變暗；扣掉這些就一路平順變暗。和 light.py 的 DUSKEV 同步【提案】
double TrueSunDuskEv(double el) {
  constexpr double X[13] = {-17, -15, -13.8, -12.8, -11.5, -10.5, -9, -7.3, -5.1, -3.9, -2.6, -.3, 1}, V[13] = {0, .01, .13, .35, .92, 1.65, 1.52, 1.43, .95, .65, .45, .30, 0};
  if (el <= X[0] || el >= X[12]) return 0.0;
  int k = 0;
  while (el > X[k + 1]) k++;
  return V[k] + (V[k + 1] - V[k]) * (el - X[k]) / (X[k + 1] - X[k]);
}

// 日落後到入夜幾成：臭氧換成 kTrueSunTwilightOzone，天空、雲、海是藍的，不是藍紫（導演照片 74）。太陽 0.5 度以上不變。和 light.py 的 twi 同步【提案】
double TrueSunTwilight(double el) {
  const double x = std::clamp((.5 - el) / 3.5, 0.0, 1.0), y = std::clamp((el + 24.0) / 7.0, 0.0, 1.0);
  return x * x * (3 - 2 * x) * y * y * (3 - 2 * y);
}

// 傍晚的臭氧換幾成引擎預設：原本那組紅吸得比綠多，太陽 4 度時半個天空偏橄欖綠（12-27 ROG 實拍）。照影片「雲形成波浪」2、22、26、29、32、35 秒的天空紅綠差逐格配的。和 light.py 的 oz 同步
double TrueSunOzoneMix(double el) {
  constexpr double X[7] = {-3., -1., 1.5, 4., 6., 8., 14.}, V[7] = {0., .3, .5, .7, .7, .5, 0.};
  if (el <= X[0] || el >= X[6]) return 0.0;
  int k = 0;
  while (el > X[k + 1]) k++;
  return V[k] + (V[k + 1] - V[k]) * (el - X[k]) / (X[k + 1] - X[k]);
}

// 日落的天空（照導演認可的 基準_日落08、09）：薄霧、臭氧、白平衡、飽和度、曝光一起換幾成。太陽 9 度開始、4～1 度全部、落下 4 度退完。和 light.py 的 setw、setx、SETEV 同步【提案】
double TrueSunSet(double el) { return el <= -4.0 || el >= 9.0 ? 0.0 : el < -1.0 ? (el + 4.0) / 6.0 : el < 1.0 ? .5 + (el + 1.0) / 4.0 : el <= 4.0 ? 1.0 : (9.0 - el) / 5.0; }
double TrueSunSetViolet(double el) { return std::clamp((el - 1.2) / 1.5, 0.0, 1.0); }      // 0＝17:58 的藍綠，1＝17:50 的藍紫
static double TrueSunSetEv(double el) { const DuskSky* d = FindDusk(gSky); return TrueSunSet(el) * (d ? d->air.ev : .32 - .17 * TrueSunSetViolet(el)); }
void SetTrueSunSky(int skySet) { gSky = skySet; }
const TrueSunDuskAir* TrueSunDuskSky(int skySet) { const DuskSky* d = FindDusk(skySet); return d ? &d->air : nullptr; }
double TrueSunSeaDim(double el) { const DuskSky* d = FindDusk(gSky); return d ? d->air.seaDim * TrueSunSet(el) : 0.0; }
double TrueSunBelly(double el) {
  if (!FindDusk(gSky)) return 0.0;
  const auto SS = [](double v) { v = std::clamp(v, 0.0, 1.0); return v * v * (3 - 2 * v); };
  const double s = std::sin(el * kDeg);
  return (1.0 - SS((s - .065) / .07)) * SS((s + .07) / .055);
}

// 太陽 25 度以下固定 6500；到 50 度慢慢換成 5700。正午厚雲的暗面有四成以上是在雲裡轉過幾圈的陽光（偏黃），用同一個白平衡會變成灰裡帶紫，
//   海平線也偏灰綠。照片（17、18）的亮面、暗面和離線算的剛好差同一個比例（藍多一成多），差的是相機白平衡，不是少了哪一份光【提案】
//   日落前後也往冷收 600 度：照片 24、64 的相機留得住上方的藍，用 6500 時橘上面是灰褐【提案】
//   傍晚（太陽 24 度往下到 14 度）往暖加 400 度，霧氣上來時收掉：照陽光的顏色算，紅是藍的 1.6 倍，但白雲曝光到 220，底片曲線把它沖到只剩 1.15 倍，看起來像中午。金光（13 度以下）再加 600 度【提案】
//   傍晚再加 TrueSunCamera 的 warm
double TrueSunWhiteTemp(double el) {
  const double x = std::clamp((el - 16.0) / 17.0, 0.0, 1.0), y = std::clamp((24.0 - el) / 10.0, 0.0, 1.0), z = std::clamp((el - 1.0) / 5.0, 0.0, 1.0), g = std::clamp((13.0 - el) / 6.0, 0.0, 1.0);
  const double k = 6500.0 - 800.0 * x * x * (3 - 2 * x) + (400.0 + 600.0 * g * g * (3 - 2 * g)) * y * y * (3 - 2 * y) * z * z * (3 - 2 * z) - 600.0 * TrueSunHaze(el) + TrueSunCamera(el).warm;
  return k + (6300.0 - k) * TrueSunSet(el);
}

// 日落前後放鬆暗部：引擎的底片曲線把曝光後 .045 的雲再壓暗三倍，雲明明收到天光（和光子追蹤一致）也變成黑紙。只動 .18 以下，天空幾乎不變；和 light.py 的 grade 同步【提案】
TrueSunShadowGrade TrueSunShadowSoft(double el) {
  const auto SS = [](double v) { v = std::clamp(v, 0.0, 1.0); return v * v * (3 - 2 * v); };
  // 日落前後暗部改用增亮（gain）1.9、反差 .90：先前只降反差（.58），雲腹是亮了，起伏卻也被抹平【提案】
  // 白天（8～14 度起）照兩支客機影片的顏色配：肩部 .26 → .35，受光的雲才留得住鼓凹、不會一整片白；趾部、暗部反差放鬆，上方的天空不會壓成墨藍【提案】
  const double w = TrueSunHaze(el), day = SS((el - 8.0) / 6.0), mid = kTrueSunContrast + (1.23 - kTrueSunContrast) * SS((el - 2.0) / 7.0), t = 1 - (1 - w) * (1 - SS((el - 1.0) / 5.0));      // t＝入夜 0，太陽 −6 度以上 1
  TrueSunShadowGrade g;
  g.contrast = (kTrueSunShadowContrast + (.90 - kTrueSunShadowContrast) * w) * kTrueSunContrast / mid * (1 - day) + 1.10 * day;
  g.shadowsMax = .09 + (.14 - .09) * w + .13 * day;
  g.filmToe = .55 - .22 * t - .08 * day;
  g.filmShoulder = .26 + .10 * t;
  g.mid = mid;
  g.saturation = kTrueSunSaturation + (1.10 - kTrueSunSaturation) * day;
  g.saturation += (1.28 - .08 * TrueSunSetViolet(el) - g.saturation) * TrueSunSet(el);
  const double tint[3] = {.50, .32, .24};      // 白天最暗的部分少一點青和藍，偏灰紫
  for (int c = 0; c < 3; c++) g.gain[c] = 1.0 + .9 * w + tint[c] * day;
  // 超級好天氣的調色：同 light.py 的 CLEARPOST
  const double k = TrueSunClear(el), to[3] = {.94, 1.06, 1.06};
  const auto Go = [k](double& v, double x) { v += (x - v) * k; };
  Go(g.contrast, 1.16); Go(g.shadowsMax, .236); Go(g.filmToe, .30); Go(g.filmShoulder, .15); Go(g.mid, 1.33); Go(g.saturation, 1.63);
  for (int c = 0; c < 3; c++) Go(g.gain[c], to[c]);
  return g;
}

double TrueSunShadowKm(double el) { return std::min(1.05 * kVolTopKm / std::max(std::sin(el * kDeg), .02), 47.0); }      // 最長 47 km（太陽 3.5 度以下固定）：這個值每 0.5 km 才更新一次，日落時一直變長的話，每跳一階近雲的亮度就閃一下。改這裡，AzrVol_Toward 也要改。2.75 km＝固定立體雲的雲頂

TrueSunLight ComputeTrueSun(double sunAz, double sunEl, double moonAz, double moonEl) {
  TrueSunLight o;
  o.sunElevationDeg = std::max(sunEl, kHoldEl);
  o.sunLux = 120000.0 * std::pow(10.0, .4 * 1.057 * std::min(std::max(sunEl, -18.0) - kHoldEl, 0.0));      // 每低一度暗 1.057 星等：實測天頂亮度 hnsky.org/sqm_twilight.htm
  const double rise = std::clamp((moonEl - 6.0) / 12.0, 0.0, 1.0);      // 月亮 6～18 度漸亮（原本 3～10 度，夜裡海平線和雲發灰綠）：貼地平線的月光是橘褐色，照在暮色的藍灰雲上會髒【提案】
  o.moonLux = sunEl < 3.0 ? .20 * rise * rise * (3 - 2 * rise) : 0.0;      // 月光照度，不分月相；真的滿月約 .3，壓低才不會比日落後的暮色亮【提案】
  const auto Disc = [](double El) { const double d = std::clamp(El / .54 + .5, 0.0, 1.0); return d * d * (3 - 2 * d); };
  o.sunOnSea = Disc(sunEl);
  o.moonOnSea = Disc(moonEl);
  double meter = 0;
  const double white[3] = {1, 1, 1}, night[3] = {.0170, .0212, .0293};      // 夜空底光（星光、氣輝），cd/m²。同 AzrNight.ush 的 AzrNight_Floor、light.py 的 night：照網頁版 20:12 的天空顏色配的
  AddSky(sunAz, o.sunElevationDeg, o.sunLux, white, o, meter);
  AddLid(sunAz, o.sunElevationDeg, o.sunLux, o);
  AddSky(moonAz, moonEl, o.moonLux, kTrueSunMoonColor, o, meter, true);
  for (int i = 0; i < 6; i++) if (i != 1) for (int c = 0; c < 3; c++) o.sky[i][c] += night[c] * (i < 1 ? 1.0 : 0.5);
  for (auto& b : o.band) for (int c = 0; c < 3; c++) b[c] += night[c];
  const double bk = std::clamp((10.0 - sunEl) / 7.0, 0.0, 1.0);      // 同 light.py 的 bandk
  o.bandK = bk * bk * (3 - 2 * bk);
  meter += 3.14159265 * (night[0] * .2126 + night[1] * .7152 + night[2] * .0722);
  // 網頁版的夜裡：月光正照的白色面是夜空亮度的 8.4 倍（WorldView MOON_GROUND .24 × 1.2 × 月光色 ÷ skyLight NIGHT_TINT.horizon 0x192a46），月亮高度 sin .01～.21 漸亮，太陽 -6～-12 度換手。
  // 只用月光實際照度的話只有 2 倍、6 度以下全黑：島看不出月亮在哪一邊
  {
    const double tN = std::clamp((-6.0 - sunEl) / 6.0, 0.0, 1.0), up = std::clamp((std::sin(moonEl * kDeg) - .01) / .2, 0.0, 1.0);
    o.moonGroundK = tN * tN * (3 - 2 * tN);
    o.moonGroundLux = o.moonGroundK * up * up * (3 - 2 * up) * 8.4 * 3.14159265 * (night[0] * .2126 + night[1] * .7152 + night[2] * .0722) / .796;
  }
  const bool sun = sunEl > -1.0;      // 太陽下山後看月亮
  const double el = (sun ? sunEl : moonEl) * kDeg, az = (sun ? sunAz : moonAz) * kDeg, v = -std::sin(el), h[4] = {kUAxisAz, kUAxisAz + 180, kUAxisAz - 90, kUAxisAz + 90};
  for (int i = 0; i < 6; i++) o.away[i] = std::pow(std::max(i == 0 ? v : i == 1 ? -v : -std::cos(el) * std::cos(h[i - 2] * kDeg - az), 0.0), 2.0);
  const double x = std::log2(meter / 60000.0) + 4.8;
  // light.py 的 EVX：照度 → EV，折線、連續；引擎的 EV100 0 是 1 ÷ 1.2
  constexpr double X[12] = {-30, -18.5, -15, -13.4, -10, -4.2, -1.2, 0, 1.2, 2.7, 4.4, 10}, V[12] = {-2.2, -1.7, -1.5, -1.2, 3.2, 9.5, 12.4, 13.75, 13.9, 13.95, 14.4, 18.1};
  int k = 0;
  while (k < 10 && x > X[k + 1]) k++;
  o.ev100 = V[k] + (V[k + 1] - V[k]) * std::clamp((x - X[k]) / (X[k + 1] - X[k]), 0.0, 1.0) - std::log2(1.2) + kTrueSunBloomEv;
  const double dy = std::clamp((sunEl - 8.0) / 6.0, 0.0, 1.0);
  o.ev100 -= .42 * dy * dy * (3 - 2 * dy) - .25 * TrueSunLowDay(sunEl) + .192 * TrueSunClear(sunEl);
  o.ev100 += TrueSunDuskEv(sunEl) - TrueSunCamera(sunEl).ev - TrueSunSetEv(sunEl);      // 白天多開 .42 級：反差放鬆後補回來，背光面才到影片的灰藍【提案】
  return o;
}

}  // namespace azrw
