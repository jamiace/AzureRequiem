// 手機版的純 C++ 部分（不依賴 UE；雲端用 g++ 測，見 tools/ue/mobile/mobile_core_test.cpp）：
//   天氣表、天空每一格的參數、觸控搖桿、時間拖拉、下載清單、SHA-256。
#pragma once
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace azrm {

// ---- 天氣（畫面下方點選的那一排；順序＝顯示順序）
struct Weather {
  const char* key;
  const char* label;
  float aCov, aBase, aThick, aRag;      // 連片的層積雲：雲量、雲底（公尺）、厚度、邊緣多碎
  float uCov, uBase, uThick, uSea;      // 積雲：雲量、雲底、厚度、0＝一朵朵 1＝雲海
  float cirrus, gray, haze, rain, fog;      // gray＝在雲底下時的陰天程度（直射光被擋掉多少）
};
constexpr int kWeatherCount = 7;
extern const Weather kWeathers[kWeatherCount];
constexpr int kDefaultWeather = 1;
/** 兩種天氣之間（k 0～1）。原本沒有的那層雲先擺到新的高度再長出來，不會從別的高度滑過去 */
Weather BlendWeather(const Weather& a, const Weather& b, float k);

// ---- 天空每一格的參數（P0～P11；排法和 ue/Shaders/AzrMobile.ush 的 AzrM_Unpack 相同，要一起改）
constexpr int kSkyVecs = 12;
struct SkyFrame { float p[kSkyVecs][4]; };
struct SkyInput {
  double sun[3] = {0, 0, 1}, moon[3] = {0, 0, -1};      // 指向日、月的單位向量（X 北、Y 東、Z 上）
  double windNorthM = 0, windEastM = 0, timeSec = 0;
  double camZ = 0;                                       // 鏡頭高度（公尺）：飛到雲層上面就不再是陰天
  int frame = 0;                                         // 第幾格（抖動用，0～7 輪流）
  double pixRad = 0.001;                                 // 一個像素多寬（弧度，雨絲用）
  double steps = 22;                                     // 雲的步數（畫質）
  double shoreX = 0, shoreY = 0, shoreSize = 0; bool shoreOn = false;
};
/** 台北 3 月 20 日某個時刻的太陽、月亮方向（X 北、Y 東、Z 上）。月亮用「太陽 11.1 小時後的位置」，和電腦版同一個做法 */
void SunMoonAt(double hour, double sun[3], double moon[3]);
SkyFrame BuildSky(const Weather& w, const SkyInput& in);

// ---- 觸控
/** 左手搖桿：按下的地方就是中心，推滿＝1。出來的值直接當手把左搖桿用（DroneStep 自己有 0.15 死區） */
struct Stick {
  bool on = false; float cx = 0, cy = 0, x = 0, y = 0;
  void Down(float px, float py) { on = true; cx = px; cy = py; x = y = 0; }
  void Move(float px, float py, float radius);
  void Up() { on = false; x = y = 0; }
};
/** 拖拉時間條：0～1 → 時刻（分鐘取整到 5 分）；反過來給滑桿位置用 */
double SliderToHour(double k);
double HourToSlider(double hour);
/** 「17:45」 */
std::string HourText(double hour);

// ---- 各種螢幕（細長的外螢幕、接近正方形的內螢幕、直拿橫拿）
/** 畫面短邊當成幾個介面單位。細長的手機螢幕小、接近正方形的（摺疊機展開、平板）大：讓按鈕在兩種螢幕上實際大小差不多【提案】 */
double UiShortUnits(double w, double h);
/** 太窄，時間和快捷要分兩排放（w、h＝像素，比例對就好） */
bool UiNarrow(double w, double h);
/** 水平視角（度）：橫的照垂直 60°；螢幕越窄越放寬，直拿也不會像用望遠鏡看【提案】 */
double CameraHFovDeg(double aspect);

// ---- 下載清單（R2 上的 mobile/manifest.json）
/** 一片最大：整片先放記憶體驗過才寫進手機 */
constexpr int64_t kMaxPartBytes = int64_t(64) << 20;
struct AssetPart { std::string url, sha256; int64_t bytes = 0; };
/** 大檔（打包的內容）切成很多片放在 R2：parts 依序接起來＝整個檔；沒有切片時 parts 只有一片＝檔案本身。url＝存在手機裡的檔名（帶雜湊） */
struct AssetFile { std::string name, url, sha256; int64_t bytes = 0; std::vector<AssetPart> parts; };
struct Manifest { std::string version; std::vector<AssetFile> files; int64_t TotalBytes() const; const AssetFile* Find(const std::string& name) const; };
/** 檔名只准英數、點、底線、減號；url 只准同一層的相對檔名；缺欄位、重複、大小不對都算失敗 */
bool ParseManifest(const std::string& json, Manifest& out, std::string& err);

class Sha256 {
public:
  Sha256() { Reset(); }
  void Reset();
  void Add(const void* data, std::size_t n);
  std::string Hex();      // 算完就不能再 Add
private:
  void Block(const unsigned char* b);
  uint32_t h_[8]; unsigned char buf_[64]; std::size_t len_ = 0; uint64_t total_ = 0;
};
std::string Sha256Hex(const void* data, std::size_t n);

}  // namespace azrm
