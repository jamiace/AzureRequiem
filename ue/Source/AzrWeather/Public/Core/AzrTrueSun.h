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

inline constexpr double kTrueSunDisc = .10;      // 太陽盤壓低後剩幾成：原色會泛白，壓太低又像貼上去的白圓點；光暈由引擎的泛光長出來【提案】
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
/** 日落後的臭氧（同 light.py 的 TWIOZONE）；幾成由 TrueSunTwilight 決定 */
inline constexpr double kTrueSunTwilightOzone[3] = {.0030, .00175, .0002};
double TrueSunTwilight(double sunElDeg);
/** 傍晚的臭氧換成引擎預設（同 light.py 的 OZONE）；幾成由 TrueSunOzoneMix 決定 */
inline constexpr double kTrueSunDuskOzone[3] = {.00065, .001881, .000085};
double TrueSunOzoneMix(double sunElDeg);
/** 日落的天空（同 light.py 的 SETAIR、SETOZ、SETFAC）：[0]＝17:58、[1]＝17:50，偏哪一張由 TrueSunSetViolet 決定、用幾成由 TrueSunSet 決定。霧（散射、吸收、顏色、往前散的程度、厚度 km）、空氣分子、臭氧、天空散射光倍率（只換天空，太陽直射不變） */
struct TrueSunSetAir { double scatter, absorb, mie[3], g, km, rayleigh[3], ozone[3], sky[3]; };
inline constexpr TrueSunSetAir kTrueSunSetAir[2] = {
	{.142, .0002, {.98, 1.027, .598}, .712, .845, {.0051, .0149, .0291}, {.0031, .0021, .0023}, {.80, 1.13, 2.05}},
	{.0264, .0035, {.98, 1.0, .50}, .72, 1.2, {.0055, .0160, .0313}, {.0018, .0006, .0002}, {.80, .60, 1.19}}};
double TrueSunSet(double sunElDeg);
double TrueSunSetViolet(double sunElDeg);
/** 雲海厚的時候天空散射光的倍率，[0]＝17:58、[1]＝17:50（疏雲用 kTrueSunSetAir 的 sky）。17:58：認可的 08 是疏雲，藍綠的天配金紫的雲；厚雲把金光擋掉，雲只照得到藍綠的天，整片發青。17:50：雲洞裡照到太陽的雲會曝成白的，天空多亮 1.8 倍、曝光收 kTrueSunSetThickEv 級，天空一樣亮、受光的雲暗下來變橘金（同 light.py 的 SETFACTHICK、SETTHICK）【提案】 */
inline constexpr double kTrueSunSetSkyThick[2][3] = {{.95, .98, 2.12}, {1.58, 1.08, 1.97}}, kTrueSunSetThickEv = -.85, kTrueSunSetThickSat = .25;      // 後兩個只用在 17:50 那組：曝光多開幾級、飽和度加多少
/** 雲海厚幾成：1＝厚（天光穿得過 .6 以下）、0＝疏（.9 以上） */
double TrueSunThick(double open);
/** 天空散射光乘幾倍。open＝這片雲多疏（AzrCloudOpen） */
double TrueSunSetSky(double sunElDeg, double open, int channel);
double TrueSunDisc(double sunElDeg);
/** 傍晚的相機：局部曝光（高光、暗部反差剩幾成，小地方的明暗放大幾倍）、白平衡往暖加幾度、多開幾級 */
struct TrueSunCam { double highlight = 1, shadow = 1, detail = 1, warm = 0, ev = 0; };
TrueSunCam TrueSunCamera(double sunElDeg);
double TrueSunDuskEv(double sunElDeg);
double TrueSunThickEv(double sunElDeg, double open);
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
double TrueSunWhiteTemp(double sunElDeg, double even = 0.0);      // even：太陽 5～24 度改用 6500 K 幾成（azr.WhiteEven）
/** 明暗曲線：暗部反差、多暗以下算暗部、底片曲線的趾部和肩部（Unreal 的 Film Toe、Film Shoulder）；日落前後放鬆，白天和入夜是原值 */
struct TrueSunShadowGrade { double contrast, shadowsMax, filmToe, filmShoulder, mid, saturation, gain[3]; };      // contrast＝最暗部分另外乘；mid、saturation＝整張的反差、飽和；gain＝最暗部分增亮幾倍
TrueSunShadowGrade TrueSunShadowSoft(double sunElDeg, double open = 1.0);
/** 往光源追多遠（km）：剛好走出雲層頂；光源低時要穿過一長串雲 */
double TrueSunShadowKm(double elDeg);
/** 角度全部是度，方位從正北順時針 */
TrueSunLight ComputeTrueSun(double sunAzDeg, double sunElDeg, double moonAzDeg, double moonElDeg, double open = 1.0);      // open＝這片雲多疏（AzrCloudOpen）

}  // namespace azrw
