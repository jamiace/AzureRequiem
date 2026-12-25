// AzrWeather 參數組（純 C++，不依賴 UE；雲端 g++ 測過，見 tools/ue/weather_params_test.cpp）
//   - Params：全部參數（AzrWeatherParamTable.h 的總表），預設值、夾範圍、兩組之間的內插（換天氣、A/B）
//   - JSON 存讀（Saved/AzrWeatherPresets/*.json；格式見 ToJson 的註解）
//   - 內建天氣預設（晴／多雲／陰／雨／雷雨／霧）與網頁版的 11 種晴天樣貌
//   - 時間流動（含跨日、跨月、閏年）、天氣平滑轉換（WeatherBlender）、UE 雲層上下界的計算
#pragma once
#include <string>
#include <vector>

#include "Core/AzrSunMoon.h"
#include "Core/AzrWeatherParamTable.h"

namespace azrw {

enum class ECat : unsigned char { Time, Light, ColorTemp, Fill, Atmos, Fog, Cloud, CloudHigh, CloudReal, CloudWind, CloudQuality, Weather, Ocean, Post, Count };
enum class EKind : unsigned char { Float, Int, Bool, Enum, Angle };
/** 旗標（見 AzrWeatherParamTable.h） */
enum : unsigned { FW = 1u, FM = 2u, FP = 4u };

enum class P : int {
#define AZRW_X_ENUM(Id, Cat, Kind, Flags, Min, Max, Def, Step, Label, Unit, Web) Id,
  AZR_WEATHER_PARAMS(AZRW_X_ENUM)
#undef AZRW_X_ENUM
  Count
};
constexpr int kParamCount = static_cast<int>(P::Count);

struct ParamDesc {
  const char* key;      // 識別名（JSON 鍵、MPC 名稱）
  ECat cat;
  EKind kind;
  unsigned flags;
  double minV, maxV, def, step;
  const char* label;    // 中文標籤（UTF-8）
  const char* unit;
  const char* web;      // 網頁版對應
};

const ParamDesc& Desc(P p);
const ParamDesc& DescAt(int i);
/** 用識別名找；找不到回傳 -1 */
int FindParam(const std::string& key);
const char* CategoryLabel(ECat c);
/** Enum 參數的選項名稱（UTF-8）；不是 Enum 的回傳空 */
std::vector<const char*> EnumLabels(P p);

/** 天氣種類（WeatherType 的值） */
enum class EWeather : int { Clear = 0, Cloudy, Overcast, Rain, Thunderstorm, Fog, Count };
const char* WeatherKey(int type);      // "clear"、"cloudy"、"overcast"、"rain"、"thunderstorm"、"fog"
const char* WeatherLabel(int type);    // 晴、多雲、陰、雨、雷雨、霧

/** 單一參數夾到合法範圍（整數類四捨五入、角度循環到 [0,360)） */
double ClampParam(P p, double v);

struct Params {
  double v[kParamCount];
  Params();      // 全部預設值
  double& operator[](P p) { return v[static_cast<int>(p)]; }
  double operator[](P p) const { return v[static_cast<int>(p)]; }
  int I(P p) const { return static_cast<int>(v[static_cast<int>(p)] + (v[static_cast<int>(p)] >= 0 ? 0.5 : -0.5)); }
  bool B(P p) const { return v[static_cast<int>(p)] >= 0.5; }
  void Set(P p, double x) { v[static_cast<int>(p)] = ClampParam(p, x); }
  void ClampAll();
  bool operator==(const Params& o) const;
  bool operator!=(const Params& o) const { return !(*this == o); }
};

/**
 * 兩組之間內插（t 0～1，不在這裡做緩動）。onlyFlags≠0 時只內插有這些旗標的參數，其餘取 b。
 *   連續值線性；角度走最短弧；整數、開關、選項在 t ≥ 0.5 時換成 b。
 */
Params Lerp(const Params& a, const Params& b, double t, unsigned onlyFlags = 0);
/** 把 src 裡帶有 flags 旗標的參數抄到 dst */
void CopyFlagged(Params& dst, const Params& src, unsigned flags);
/** 把 src 某一分類抄到 dst */
void CopyCategory(Params& dst, const Params& src, ECat c);
/** 平滑緩動 3t²−2t³（和網頁 AtmosphereCycle.ease 相同） */
double Ease(double t);

/**
 * 存成 JSON：
 *   { "format": "AzrWeatherPreset", "version": 1, "name": "<名稱>", "params": { "<識別名>": 數值, ... } }
 *   params 照總表順序、全部寫出；開關寫 0／1、整數寫整數。
 */
std::string ToJson(const Params& p, const std::string& name);
struct JsonLoadResult {
  bool ok = false;
  std::string error;                  // ok=false 時的原因
  std::vector<std::string> warnings;  // 不認得的鍵、不是數字、超出範圍被夾
  std::string name;
  int applied = 0;                    // 實際套用的參數數
};
/** 讀 JSON 套到 inout：檔案沒寫到的參數保留 inout 原值；也接受直接是 { "<識別名>": 數值 } 的物件 */
JsonLoadResult FromJson(const std::string& text, Params& inout);

/** 內建預設的鍵：6 種天氣（WeatherKey）＋網頁的 11 種晴天樣貌（"mood_<key>"，例如 mood_towering） */
std::vector<std::string> BuiltinPresetKeys();
/** 內建預設：從預設值開始、改天氣相關欄位；找不到回傳 false */
bool BuiltinPreset(const std::string& key, Params& out, int look = 0);
/** 內建預設的中文名稱 */
std::string BuiltinPresetLabel(const std::string& key);
/** 把某種天氣的天氣欄位（FW）套到 p，並設 WeatherType；時間、地點、品質、調色不動 */
void ApplyWeatherType(Params& p, int type);

/** 換外觀（CloudLook）：0＝網頁雲、1＝寫實雲與光柱。改色調、取樣品質等整組欄位，再重套目前天氣。Params() 本身是網頁值；遊戲開場用 GameDefaults */
void ApplyLook(Params& p, int look);
Params GameDefaults();
/** 寫實外觀的補曝光（EV）：太陽 6° 以下開始加，−4° 左右最多（暮光），月亮照亮後收回一部分 */
double RealDuskEV(double sunElevationDeg);
/** 陰雨天傍晚補曝光的曲線（乘 PostRainDuskEV）：太陽 18 度開始、7 度補滿，-2 度以下慢慢收、-10 度收完（夜晚不變）【提案】 */
double RainDuskEV(double sunElevationDeg);

/** 時間流動：依 TimeRate（遊戲秒／現實秒）前進 realSeconds，跨午夜會換日、換月、換年（含閏年） */
void AdvanceClock(Params& p, double realSeconds);
int DaysInMonth(int year, int month);
SkyTime ToSkyTime(const Params& p);
GeoPos ToGeo(const Params& p);

/**
 * 天氣平滑轉換：Begin(目前畫面上的參數, 秒數) 之後，Applied(目標) 回傳「天氣欄位從起點緩動到目標、其他欄位直接用目標」。
 *   轉換中目標還可以繼續改（面板拖滑桿），畫面會平順地追上去。秒數 ≤ 0 直接跳到目標。
 */
class WeatherBlender {
public:
  void Begin(const Params& fromApplied, double durationSec);
  void Tick(double dt);
  bool Active() const { return active_; }
  double Progress() const;      // 0～1（已緩動前）
  Params Applied(const Params& target) const;
  void Cancel() { active_ = false; }

private:
  Params from_;
  double t_ = 0, dur_ = 0;
  bool active_ = false;
};

/**
 * UE Volumetric Cloud 只有一層：下界＝最低雲底（雲最低、一般雲底取低者）再往下 1,500 m（至少 150 m）——網頁 cloudLowerEdge 的做法，
 *   雲底漸變整段都在層內、不會被切平；上界＝雲塔、高積雲頂、卷雲頂（量 > 0 才算）取最高，再加 300 m 餘裕【提案】，
 *   再加平面世界放進 UE 球殼的餘裕 d²／2R（d＝CloudTracingMaxKm、R＝SkyAtmosphere 的星球半徑 bottomRadiusKm）：
 *   水平距離 d、平面高度 h 的點在球殼裡的高度是 h＋d²／2R，不加的話遠處的卷雲、塔頂會被切平。單位 km。
 */
struct CloudLayerKm { double bottomKm = 0, heightKm = 0, flatMarginKm = 0; };
constexpr double kDefaultPlanetRadiusKm = 6360.0;      // UE SkyAtmosphere 預設 BottomRadius
/** traceKm ＜ 0＝用總表的 CloudTracingMaxKm；導演程式在高空時傳 CloudTraceKm(p, true)（第六輪，球殼餘裕要跟著實際追蹤距離） */
/** 元件天空有貼海的空氣層（薄霧、雲下光帶、城市光害）而且跟著地球彎（CloudRealKitRound）：雲層下界要放低到 20 m，平視的視線才碰得到 */
bool KitRoundAir(const Params& p);
/** 海平線遠方積雲（畫在天空球上的長條圖）實際開多少：元件天空已經用 CloudRealKitFar 把真的雲鋪到海平線時一律 0，兩套不會疊成兩條帶子【提案】 */
double HorizonCumulusAmount(const Params& p);
/** 元件天空開著遠雲、又沒有高空雲（KitCAmt 0）時，雲真正的最高點（m）；其他情況回傳 0＝不收 */
double KitFarTopM(const Params& p);
/** 元件天空的精簡版材質能不能用：1＝層雲版、2＝雲海版、0＝要用完整版。精簡版把用不到的參數寫死成 0（build_sky_kit.py 的 LITE），這裡確認那些參數真的全是 0【提案】 */
int KitLite(const Params& p);
/** 高空薄雲（CloudRealKitCSheet）：鏡頭低於這個高度（m）時，兩層都整份畫在天空球上，體積雲不用再算薄雲。0＝這套天空沒有薄雲、或開關沒開。兩層的高度抄自 AzrSkyKit.ush AZR_KIT_HI（tools/ue/cirrus/check_highs.py 會比對） */
double KitSheetTopM(const Params& p);
CloudLayerKm CloudLayerExtent(const Params& p, double planetRadiusKm = kDefaultPlanetRadiusKm, double traceKm = -1.0);

/**
 * 第六輪（2026-12-23）：高空時加長雲的追蹤距離（CloudTracingHighKm）。
 *   平面世界的雲頂在距離 D 以外畫不到：鏡頭高出雲頂 Δ 時，俯角小於 asin(Δ/D) 的視線看不到雲海（陰 30,000 ft、D 150 km：水平線下 2.1°）。
 *   鏡頭在一般雲頂（CloudTopFt）以上 300 m 才換成高空距離，降回雲頂以上 100 m 以下才換回（遲滯【提案】，避免在邊界每格來回切）。
 *   雲頂以下一律 CloudTracingMaxKm → 低空、中空的畫面和第五輪逐位元相同。
 *   步長不變粗：UE 的步數＝min(96 × ViewSampleCountScale, ViewRaySampleMaxCount) × saturate(光線長 ÷ DistanceToSampleMaxCount)（ROG 讀 5.9 原始碼），
 *   三者一起乘 k＝高空距離 ÷ CloudTracingMaxKm：50 km 以內的光線步長和原本一樣，比較長的光線更細，300 km 的光線＝原本 150 km 的步長。代價：長光線的步數 × k。
 *   球殼（CloudLayerExtent 傳高空距離）只在雲海頂放不下時加厚：雲影圖與雲自身陰影是固定步數攤在球殼上，加厚會讓它們的步長變粗。
 *   天光擷取（反射）的雲步數也一起乘 k（和主畫面共用 DistanceToSampleMaxCount；第六輪 ROG 實拍：不乘的話換模式時海面倒影會跳一下）。
 */
bool CloudTraceHigh(const Params& p, double camZM, bool wasHigh);
double CloudTraceKm(const Params& p, bool high);
/** 高空時步數要乘的倍率 k（≥ 1；低空 1） */
double CloudTraceSampleK(const Params& p, bool high);

/** 3D 雲雜訊的共同週期（m）：形狀 1/2e-4＝5,000 m、細節 1/0.006＝166.7 m（×30＝5,000 m）。和 AzrCloud.ush 的 AZR_NOISE_PERIOD_M 相同 */
constexpr double kCloudNoisePeriodM = 5000.0;
/** 雲的演變時鐘週期（秒）：演變位移 0.4 m/s（AzrCloud_ApplyWind）× 12,500 s ＝ 5,000 m＝雜訊週期 */
constexpr double kCloudEvolutionPeriodSec = 12500.0;
/** 折回到 [0, period)（period > 0）。折回前後雲的樣子完全相同（tools/ue/cloud_parity_test 驗證） */
double WrapPeriod(double v, double period);

/**
 * 雲的 GPU 成本估計（相對於預設值＝1）【提案：粗略模型，未在 ROG 量過】：
 *   畫面取樣倍率 ×（0.5＋0.5×陰影取樣倍率×陰影追蹤距離／50 km）× 追蹤距離／300 km 的 0.5 次方。
 *   只拿來在面板上提醒（不會自動降任何設定）。
 */
double CloudCostEstimate(const Params& p);
/** 成本估計超過這個倍數就在面板與左上顯示警告【提案】 */
constexpr double kCloudCostWarn = 3.0;
/** GPU 一格超過這個毫秒數就顯示「接近顯示卡逾時」警告【提案】（Windows TDR 預設 2 秒） */
constexpr double kGpuFrameWarnMs = 250.0;

constexpr double kFt = 0.3048;      // 1 ft＝0.3048 m

}  // namespace azrw
