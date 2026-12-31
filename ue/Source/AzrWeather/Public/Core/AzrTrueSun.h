// 真的太陽光（純 C++，不依賴 UE；azr.CloudVol 1 時用）：燈的角度與亮度、六個方向的天空亮度、曝光。全部只由太陽、月亮在哪決定，沒有哪個時刻另外調色。
//   和離線工具 tools/ue/sunlight/light.py 同一套算式；改了要兩邊一起改（tools/ue/sunlight/true_sun_test.cpp 對得起來才算）。數值全部【提案】。
#pragma once

namespace azrw {

struct TrueSunLight {
  double sunElevationDeg = 0;      // 太陽燈要擺的仰角（低於 −5 度時停在 −5，改用亮度往下降）
  double sunLux = 0;
  double moonLux = 0;
  double moonGroundLux = 0, moonGroundK = 0;      // 夜裡只照地面的月光（照網頁版的比例），和它取代引擎月光漫射幾成
  double sunOnSea = 1, moonOnSea = 1;      // 太陽、月亮盤在海平面露出幾成（0～1）：只乘在海、島、飛機的直射
  double sky[6][3] = {};           // 天空亮度（cd/m²）：上、下、＋U、−U、−V、＋V（U、V＝固定立體雲貼圖的兩軸，世界方位 294.9、24.9 度）
  double band[9][3] = {}, bandK = 0;      // 低太陽、日落後的天空亮度：高（35 度以上）；中（10～35）、低（0～10）各四個方位（＋U、−U、−V、＋V）；換過去幾成（AzrVolSun_Band）
  double lid[6][3] = {};           // 只給低雲：頭上那幾層雲被照亮後灑下來的光，順序同 sky；[1]＝島上比海上多反射上來的光（cd/m²）
  double away[6] = {};             // 光往哪邊穿過去：同樣六個方向各佔幾成（加起來 1），雲材質用來算光從雲的另一面漏掉多少
  double ev100 = 0;                // 固定曝光
};

inline constexpr double kTrueSunDisc = .05;      // 太陽盤壓低後剩幾成：原色會泛白，壓太低又像貼上去的白圓點；光暈由引擎的泛光長出來【提案】
inline constexpr double kTrueSunBloom = .10;      // 泛光強度
inline constexpr double kTrueSunBloomTint[6] = {.30, .12, .10, .10, .25, .10};      // 泛光由小到大六層各佔多少：加重 30% 那層，光暈才會柔和散開
inline constexpr double kTrueSunBloomEv = -.17;      // 泛光從 .3 收到 .1，大片雲和天空少掉的亮度由曝光補回，其他時刻看起來一樣亮
inline constexpr double kTrueSunMoonColor[3] = {.64, .81, 1.12};      // 月光顏色（和雲、天空同一個），只比白光冷一點：空氣散射本來就會把天空變藍，月光先染藍（原本 .5／.8／1.6）等於藍兩次，整張夜景會像套藍濾鏡【提案】
inline constexpr double kVolTopKm = 5.35;      // 固定立體雲的頂（km），同 AzrCloudVol.ush 的 AZRV_Z0＋AZRV_H（check_vol_const.py 會比）
inline constexpr double kTrueSunShadowSamples = 4.8;      // 往太陽取 48 點（引擎的底是 10 點 × 倍率）
// 大氣（每公里）：接近螢幕三原色的波長；引擎預設 680／550／440 nm 日落後會發桃紅
inline constexpr double kTrueSunRayleigh[3] = {.0068, .0135, .0300}, kTrueSunMie[3] = {.80, 1.0, 1.30}, kTrueSunOzone[3] = {.0024, .0020, .0002};
inline constexpr double kTrueSunMieScatter = .003, kTrueSunMieAbsorb = .0003;
/** 傍晚薄霧氣最濃時的米氏散射（同 light.py 的 HAZE）；幾成由 TrueSunHaze 決定 */
inline constexpr double kTrueSunHazeMie[3] = {.80, 1.0, 1.25}, kTrueSunHazeOzone[3] = {.0024, .0019, .0002}, kTrueSunHazeRayleigh[3] = {.0068, .0165, .0340}, kTrueSunHazeScatter = .0066, kTrueSunHazeAbsorb = .00066;
double TrueSunHaze(double sunElDeg);
/** 白天的白霧最濃時：散射、吸收、顏色、厚度（km）（同 light.py 的 DAYHAZE）；幾成由 TrueSunDayHaze 決定 */
inline constexpr double kTrueSunDayMie[3] = {1.0, 1.0, 1.02}, kTrueSunDayMieScatter = .010, kTrueSunDayMieAbsorb = .0010, kTrueSunDayMieKm = 5.0;
double TrueSunDayHaze(double sunElDeg);
double TrueSunLowDay(double sunElDeg);
/** 超級好天氣的天空（同 light.py 的 CLEAR；對導演認可的 基準_平常白天05 配的）：散射、吸收、顏色、厚度 km、臭氧；幾成由 TrueSunClear 決定 */
inline constexpr double kTrueSunClearMie[3] = {1.0, 1.0, .60}, kTrueSunClearScatter = .0105, kTrueSunClearAbsorb = .00105, kTrueSunClearKm = 2.98, kTrueSunClearRayleigh[3] = {.0074, .0144, .0332}, kTrueSunClearOzone[3] = {.00043, .0021, .00004};
inline constexpr double kTrueSunClearSun = .75, kTrueSunClearVol = 1.8, kTrueSunClearLid = .25;      // 陽光乘幾成：雲海、晴天那份雲；晴天頭上的雲灑下來的光剩幾成
/** 超級好天氣開幾成（0～1），預設 0＝平常的白天（導演 12-28 02:28 選的那張，ROG a86cfc50）。只在遊戲執行緒用 */
void SetTrueSunVivid(double amount);
double TrueSunVivid();
/** 太陽 11 度以下 0、20 度以上 1：只動白天、不動日落和夜裡的東西都乘這個 */
double TrueSunDayRamp(double sunElDeg);
double TrueSunClear(double sunElDeg);
/** 日落後的臭氧（同 light.py 的 TWIOZONE）；幾成由 TrueSunTwilight 決定 */
inline constexpr double kTrueSunTwilightOzone[3] = {.0030, .00175, .0002};
double TrueSunTwilight(double sunElDeg);
/** 傍晚的臭氧換成引擎預設（同 light.py 的 OZONE）；幾成由 TrueSunOzoneMix 決定 */
inline constexpr double kTrueSunDuskOzone[3] = {.00065, .001881, .000085};
double TrueSunOzoneMix(double sunElDeg);
/** 日落的天空（同 light.py 的 SETOZ、SETAIR）：17:58 藍綠、17:50 藍紫的臭氧，兩張共用的薄霧（散射、吸收、顏色、往前散的程度、厚度 km）；幾成由 TrueSunSet 決定，偏哪一張由 TrueSunSetViolet 決定 */
inline constexpr double kTrueSunSetTeal[3] = {.0055, .0034, .00096}, kTrueSunSetPurple[3] = {.0050, .0052, .00096}, kTrueSunSetMie[3] = {.98, 1.0, .50}, kTrueSunSetRayleigh[3] = {.0055, .0160, .0313}, kTrueSunSetScatter = .0264, kTrueSunSetAbsorb = .0035, kTrueSunSetG = .86, kTrueSunSetKm = 1.2;
double TrueSunSet(double sunElDeg);
double TrueSunSetViolet(double sunElDeg);
double TrueSunDisc(double sunElDeg);
/** 傍晚的相機：局部曝光（高光、暗部反差剩幾成，小地方的明暗放大幾倍）、白平衡往暖加幾度、多開幾級 */
struct TrueSunCam { double highlight = 1, shadow = 1, detail = 1, warm = 0, ev = 0; };
TrueSunCam TrueSunCamera(double sunElDeg);
double TrueSunDuskEv(double sunElDeg);
inline constexpr double kTrueSunStarLum = .2;      // 最亮的星星、月面多亮（cd/m²）：固定值，天黑到壓不過它時自己浮出來
inline constexpr double kTrueSunContrast = 1.35, kTrueSunShadowContrast = .76 /* 只乘在最暗的部分，夜晚才不會壓成全黑 */, kTrueSunSaturation = 1.12;

/** Cloud Scattered Luminance Scale（太陽、月亮都是）：引擎只算兩階多重散射，光源越高漏掉的光越多；倍率由光子追蹤量出來，只看光源仰角、灰階，雲擋住時照樣是 0 */
double TrueSunCloudScale(double elDeg);
double TrueSunMsContribution(double elDeg);
/** 預先算好的陽光（tools/ue/sunlight/bake_sun.py，32 個太陽位置）：第幾份、往下一份混多少、陽光乘幾成（0＝不用，夜裡） */
struct TrueSunVolSlot { double slot, mix, gain; };
double TrueSunVolGain(double sunElDeg);
TrueSunVolSlot TrueSunVol(double sunAzDeg, double sunElDeg);
/** 相機白平衡（K，Unreal 的 White Temp，數字小＝畫面偏冷）：只看太陽仰角 */
double TrueSunWhiteTemp(double sunElDeg);
/** 明暗曲線：暗部反差、多暗以下算暗部、底片曲線的趾部和肩部（Unreal 的 Film Toe、Film Shoulder）；日落前後放鬆，白天和入夜是原值 */
struct TrueSunShadowGrade { double contrast, shadowsMax, filmToe, filmShoulder, mid, saturation, gain[3]; };      // contrast＝最暗部分另外乘；mid、saturation＝整張的反差、飽和；gain＝最暗部分增亮幾倍
TrueSunShadowGrade TrueSunShadowSoft(double sunElDeg);
/** 兩套調色混 k 成（0＝a、1＝b）。核爆時用：從現在的時刻直接混到日落，不經過中間的太陽高度 */
inline TrueSunShadowGrade MixGrade(const TrueSunShadowGrade& a, const TrueSunShadowGrade& b, double k)
{
	const auto M = [k](double x, double y) { return x + (y - x) * k; };
	return {M(a.contrast, b.contrast), M(a.shadowsMax, b.shadowsMax), M(a.filmToe, b.filmToe), M(a.filmShoulder, b.filmShoulder), M(a.mid, b.mid), M(a.saturation, b.saturation), {M(a.gain[0], b.gain[0]), M(a.gain[1], b.gain[1]), M(a.gain[2], b.gain[2])}};
}
inline TrueSunCam MixCam(const TrueSunCam& a, const TrueSunCam& b, double k)
{
	const auto M = [k](double x, double y) { return x + (y - x) * k; }; return {M(a.highlight, b.highlight), M(a.shadow, b.shadow), M(a.detail, b.detail), M(a.warm, b.warm), M(a.ev, b.ev)};
}
/** 往光源追多遠（km）：剛好走出雲層頂；光源低時要穿過一長串雲 */
double TrueSunShadowKm(double elDeg);
/** 角度全部是度，方位從正北順時針 */
TrueSunLight ComputeTrueSun(double sunAzDeg, double sunElDeg, double moonAzDeg, double moonElDeg);

}  // namespace azrw
