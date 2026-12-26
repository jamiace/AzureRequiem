// azrw 日月位置（純 C++，不依賴 UE；雲端用 g++ 測過，見 tools/ue/weather_sunmoon_test.cpp）
//   太陽：NOAA Solar Calculator 的公式（與 Meeus《Astronomical Algorithms》第 25 章低精度法相同）＋NOAA 的大氣折射修正。
//   月亮：Meeus 第 47 章（ELP-2000/82 主要項：經度、距離各 60 項，緯度 60 項）＋第 22 章低精度章動＋第 40 章地心→站心視差；
//         月相（受光比例）：Meeus 第 48 章。
// 座標約定（和 UE 場景一致，見 AzrWeatherDirector）：方位角從正北順時針量（0＝北、90＝東），仰角往上為正，單位度。
#pragma once

namespace azrw {

/** 當地日期時間：年月日、當地時刻（小時，可帶小數）、時區（UTC+幾小時，台灣 8） */
struct SkyTime {
  int year = 2026, month = 3, day = 20;
  double hourLocal = 13.0;
  double utcOffset = 8.0;
};

/** 觀測地點：緯度（北正）、經度（東正），度 */
struct GeoPos {
  double latDeg = 25.03, lonDeg = 121.56;
};

/** 公曆日期＋UT 小時 → 儒略日（Meeus 第 7 章；1582-10-15 以後） */
double JulianDay(int year, int month, int day, double hourUT);
/** 當地時間 → 儒略日（UT） */
double JulianDayUT(const SkyTime& t);
/** 地球自轉時差 ΔT（秒）：Espenak & Meeus 2006 多項式（1986～2150 段）；月亮位置用力學時 TD＝UT＋ΔT */
double DeltaTSeconds(double year);
/** 格林威治平恆星時（度，0～360），Meeus 式 12.4 */
double GreenwichMeanSiderealDeg(double jdUT);

struct SunState {
  double azimuthDeg = 0;        // 從北順時針
  double elevationDeg = 0;      // 含大氣折射（看到的仰角）
  double elevationGeomDeg = 0;  // 不含折射（幾何仰角）
  double raDeg = 0, decDeg = 0; // 視赤經、視赤緯
  double appLonDeg = 0;         // 視黃經
  double distanceAU = 1;
  double eqTimeMin = 0;         // 均時差（分鐘）
};
/** NOAA：給儒略日（UT）與地點 */
SunState SunPosition(double jdUT, const GeoPos& g);
/** 太陽在海平線下時，照到高空雲的光的仰角（度）；geom＝幾何仰角、app＝SunPosition 的視仰角。
 *  NOAA 的折射只給地面看：太陽一過海平線，−0.6 到 −1.3 度之間就從 .57 掉到 .25 度，等於太陽突然加速下沉。
 *  照到雲塔的光是貼著海面穿過整層空氣來的，折射一直有 .57 度以上（高空更多）。這裡在 −1.7 度以前維持 .575 度，到 −5 度慢慢接回原值；海平線以上不變【提案】 */
double SunElevationForClouds(double geomDeg, double appDeg);

/** 這一天太陽最高到幾度（視仰角；當地正午前後取最大）。月亮照網頁的排程時，走的是同一條線 */
double SunMaxElevation(double jdUT, const GeoPos& g);
/** 影子裡的天空光補幾成（0～1）。導演 12-27：「太陽越平、越直，影子越黑」「其他時間因為都受到斜斜的光照…就是現在30%的亮度」「夜晚也是一樣，看月亮的高度」。
 *  el＝太陽或月亮的仰角、elMax＝它當天最高到幾度。5 度以下＝low（最黑）、19 度起＝1、過了當天最高的七成開始變黑、到最高＝high【5、19、七成是提案；低太陽時天空光佔的比例本來就大，補滿會超過三成，所以慢一點補滿：07:00 量到 .35 → 約 .29】 */
double ShadowFill(double el, double elMax, double low, double high);

struct MoonState {
  double azimuthDeg = 0;          // 站心、從北順時針
  double elevationDeg = 0;        // 站心、含折射
  double elevationGeomDeg = 0;    // 站心、不含折射
  double raDeg = 0, decDeg = 0;   // 地心視赤經、視赤緯
  double eclLonDeg = 0;           // 地心視黃經（含章動）
  double eclLatDeg = 0;           // 地心黃緯
  double distanceKm = 384400;     // 地心距離
  double illumination = 0;        // 受光比例 0（新月）～1（滿月）
  double phaseAngleDeg = 180;     // 相位角 i（0＝滿月、180＝新月）
  double elongationDeg = 0;       // 月亮減太陽的視黃經（0～360；0＝朔、180＝望）
  bool waxing = true;             // 漸盈（朔→望）
  double ageDays = 0;             // 月齡近似（elongation／360 × 29.530589 日）
};
/** 月亮（儒略日用 UT；內部自己加 ΔT 換成 TD） */
MoonState MoonPosition(double jdUT, const GeoPos& g);

/** 月亮的地心黃道座標（Meeus 47，不含章動；給測試對照書上例題 47.a） */
struct MoonEcliptic { double lonDeg, latDeg, distanceKm; };
MoonEcliptic MoonEclipticTD(double jde);
/** 低精度章動（度）與真黃赤交角（度），Meeus 第 22 章 */
void Nutation(double jde, double& dPsiDeg, double& dEpsDeg, double& epsTrueDeg);
/** 赤道座標＋時角 → 地平座標（從北順時針的方位角、仰角，度） */
void EquatorialToHorizontal(double hourAngleDeg, double decDeg, double latDeg, double& azDeg, double& elDeg);

/** 方位角／仰角 → 指向該天體的單位向量（UE 座標：X＝北、Y＝東、Z＝上） */
void DirectionFromAzEl(double azDeg, double elDeg, double& x, double& y, double& z);
/**
 * 方位角／仰角 → UE 平行光的旋轉（光往天體反方向照）：Pitch＝−仰角、Yaw＝方位角＋180（UE 的 Yaw 0＝+X＝北、90＝+Y＝東）。
 * 回傳度；yaw 正規化到 [0,360)。
 */
void LightRotationFromAzEl(double azDeg, double elDeg, double& pitchDeg, double& yawDeg);

}  // namespace azrw
