// 自動截圖清單（命令列 -AzrShots=<清單檔路徑或 JSON>；純 C++ 解析，雲端 g++ 測過）
//
// 格式（物件或直接是陣列都可以）：
// {
//   "out_dir": "D:/Azure_Unreal/ue_shots/auto",      // 選填；命令列 -AzrShotDir= 優先；都沒有用預設 D:/Azure_Unreal/ue_shots/
//   "settle_frames": 120, "settle_seconds": 4,     // 選填：每張至少等幾格、幾秒讓雲與光線穩定【提案】預設 120 格且 4 秒
//   "res": [1920, 1080],                           // 選填：算圖與截圖的解析度（視窗大小不變，用 -WinX／-WinY／-ResX／-ResY 放位置）
//   "exposure": "fixed",                           // 選填：fixed＝固定 EV100（PostManualEV，預設；並排比較用）、auto＝面板的曝光設定
//   "max_wait_seconds": 600,                       // 選填：每張等著色器編譯／PSO／貼圖串流最多幾秒【提案】預設 600
//   "shots": [
//     { "name": "mid_down",                        // 檔名（只留英數、-、_；其他換成 _）
//       "pos_ft": [0, 0, 10000],                   // [X 北, Y 東, 高度]，ft；也可以用 "pos_m"
//       "yaw": 0, "pitch": -35,                    // 度；yaw＝羅盤方位（0 北、90 東），pitch 往下為負
//       "time": 13.0,                              // 選填：當地時刻（小時）；沒寫就不改
//       "date": [2026, 3, 20],                     // 選填
//       "preset": "clear",                         // 選填：內建鍵（clear、cloudy、rain、mood_towering…）或 Saved/AzrWeatherPresets/<名>.json
//       "cloud_time": 0,                           // 選填：雲的演變時鐘（秒），預設 0（每次拍的雲一樣）
//       "ocean_time": 0,                           // 選填：海面時間（秒），預設 0（每次拍的浪一樣）
//       "exposure": "auto",                        // 選填：這張自己的曝光模式
//       "settle_frames": 200,                     // 選填：這張自己的等待格數
//       "params": { "CloudMsContribution": 0.5 },  // 選填：這張另外改的天氣參數（識別名；下一張自動還原）—— 對照實驗用
//       "cvars": { "r.VolumetricRenderTarget.Mode": 3 }, // 選填：這張另外改的主控台變數（下一張自動還原）
//       "exec": ["profilegpu"],                    // 選填：穩定之後、拍之前執行一次的主控台指令（顯示卡分項時間：profilegpu 寫進記錄檔；stat gpu 會畫在畫面上，拍 A/B 時不要用）
//       "per_sample_transmittance": 0,            // 選填：雲逐點大氣透射開／關（預設開）
//       "change_weather": 0, "change_hour": 6.25, "change_after": 8,  // 選填：原本的樣子穩定之後，照遊戲選單的作法換天氣（EWeather 編號）、一秒後換時刻，再過這麼多秒才拍（驗換天氣的過程用）
//       "seq_frames": 180,                        // 選填：靜態圖之後連續存幾格 JPG（<名>_seq/；搭配 -UseFixedTimeStep -FPS=60）
//       "seq_speed": 200 }                        // 選填：連續存圖時往視線方向前進的速度（m/s，預設 0＝不動）
//   ]
// }
// 特例："-AzrShots=bookmarks" ＝ 六個固定機位書籤各拍一張（晴、13:00）。
#pragma once
#include <string>
#include <utility>
#include <vector>

namespace azrw {

struct ShotSpec {
  std::string name;
  double posM[3] = {0, 0, 3048};
  double yawDeg = 0, pitchDeg = 0;
  bool hasPlane = false;             // 放一架飛機看比例（模型只在本機；沒有模型就略過）
  double plane[6] = {0, 0, 0, 0, 0, 0};  // 相對鏡頭：往前、往右、往上（m），航向、俯仰、滾轉（度，世界）
  double vfovDeg = 60;               // 垂直視野（度）；和參考圖比對時調成一樣
  double hour = -1;                  // < 0：不改
  int date[3] = {0, 0, 0};           // 0：不改
  std::string preset;                // 空：不改
  double cloudTimeSec = 0;
  int changeWeather = -1;            // < 0：不換；照遊戲選單的過渡換天氣
  double changeHour = -1;            // < 0：不換
  double changeAfterSec = -1;        // < 0：不做；換完之後幾秒拍
  double oceanTimeSec = 0;
  int settleFrames = -1;             // < 0：用清單的
  int fixedExposure = -1;            // < 0：用清單的；1 固定 EV100、0 面板設定
  std::vector<std::pair<std::string, double>> params;   // 這張另外改的天氣參數（下一張還原）
  std::vector<std::pair<std::string, double>> cvars;    // 這張另外改的主控台變數（下一張還原）
  // 寫實雲小樣（2026-12-23）：雲材質路徑、MPC_AzrCloudArt 的純量、元件屬性（"Sun.x"、"Cloud.x"、"Fog.x"、"Sky.x"）；下一張自動還原
  std::string cloudMaterial;
  std::string hvMaterial;                 // 小樣 B：放一朵 SVT 雲（Heterogeneous Volume）的材質；拍完移除
  std::vector<std::pair<std::string, double>> hv;   // x、y、z（m）、yaw（度）、scale（1＝每格 1 cm）、step、shadow_step
  std::vector<std::pair<std::string, double>> art, props;
  std::vector<std::string> exec;                       // 穩定之後、拍之前執行一次的主控台指令
  int perSampleTransmittance = -1;   // < 0：預設（開）
  int seqFrames = 0;                 // 靜態圖之後連續存幾格
  double seqSpeed = 0;               // 連續存圖時前進的速度（m/s）
};

struct ShotList {
  std::string outDir;                // 空：用預設
  int settleFrames = 120;            // 【提案】
  double settleSeconds = 4.0;        // 【提案】
  int resX = 0, resY = 0;            // 0：不改（算圖解析度，視窗不變）
  bool fixedExposure = true;         // 預設固定 EV100（自動截圖、並排比較）
  double maxWaitSeconds = 600.0;     // 【提案】著色器編譯等的等待上限（逾時照拍並記在 shots_result.json）
  std::vector<ShotSpec> shots;
  std::vector<std::string> warnings;
};

/** 解析；失敗回傳 false 與原因 */
bool ParseShotList(const std::string& text, ShotList& out, std::string& err);
/** 六個書籤各一張 */
ShotList BookmarkShotList();
/** 檔名安全化：英數、-、_ 以外換成 _；空字串變成 "shot" */
std::string SafeShotName(const std::string& s);

}  // namespace azrw
