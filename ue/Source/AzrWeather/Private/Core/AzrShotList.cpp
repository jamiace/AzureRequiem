// 自動截圖清單解析（純 C++）
#include "Core/AzrShotList.h"

#include <cmath>

#include "Core/AzrDroneCore.h"
#include "Core/AzrJsonLite.h"

namespace azrw {

std::string SafeShotName(const std::string& s) {
  std::string o;
  for (const char c : s) {
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_';
    o += ok ? c : '_';
  }
  return o.empty() ? std::string("shot") : o;
}

namespace {
/** "fixed"／"auto" → 1／0；其他 → -1 */
int ExposureMode(const json::Value* v) {
  if (!v || !v->IsString()) return -1;
  if (v->str == "fixed") return 1;
  if (v->str == "auto") return 0;
  return -1;
}
bool ReadVec(const json::Value* v, int n, double* out) {
  if (!v || !v->IsArray() || static_cast<int>(v->arr.size()) != n) return false;
  for (int i = 0; i < n; i++) { if (!v->arr[i].IsNumber()) return false; out[i] = v->arr[i].num; }
  return true;
}
/** {名稱: 數字} 物件；沒有這個欄位也算成功 */
bool ReadNumbers(const json::Value* v, std::vector<std::pair<std::string, double>>& out) {
  if (!v) return true;
  if (!v->IsObject()) return false;
  for (const auto& kv : v->obj) { if (!kv.second.IsNumber()) return false; out.emplace_back(kv.first, kv.second.num); }
  return true;
}
}  // namespace

bool ParseShotList(const std::string& text, ShotList& out, std::string& err) {
  out = ShotList();
  json::Value root;
  if (!json::Parse(text, root, err)) return false;
  const json::Value* shots = nullptr;
  if (root.IsArray()) shots = &root;
  else if (root.IsObject()) {
    shots = root.Find("shots");
    if (const json::Value* v = root.Find("out_dir")) { if (v->IsString()) out.outDir = v->str; }
    if (const json::Value* v = root.Find("settle_frames")) { if (v->IsNumber() && v->num >= 0) out.settleFrames = static_cast<int>(v->num); }
    if (const json::Value* v = root.Find("settle_seconds")) { if (v->IsNumber() && v->num >= 0) out.settleSeconds = v->num; }
    double res[2] = {0, 0};
    if (ReadVec(root.Find("res"), 2, res)) { out.resX = static_cast<int>(res[0]); out.resY = static_cast<int>(res[1]); }
    if (const json::Value* v = root.Find("exposure")) {
      const int m = ExposureMode(v);
      if (m < 0) { err = "exposure 要是 \"fixed\" 或 \"auto\""; return false; }
      out.fixedExposure = m == 1;
    }
    if (const json::Value* v = root.Find("max_wait_seconds")) { if (v->IsNumber() && v->num > 0) out.maxWaitSeconds = v->num; }
  }
  if (!shots || !shots->IsArray()) { err = "找不到 shots 陣列"; return false; }
  for (size_t i = 0; i < shots->arr.size(); i++) {
    const json::Value& s = shots->arr[i];
    const std::string where = "第 " + std::to_string(i + 1) + " 張";
    if (!s.IsObject()) { err = where + "不是物件"; return false; }
    ShotSpec sp;
    const json::Value* n = s.Find("name");
    sp.name = SafeShotName(n && n->IsString() ? n->str : "shot" + std::to_string(i + 1));
    if (n && n->IsString() && sp.name != n->str) out.warnings.push_back(where + "名稱有不能當檔名的字元，改成 " + sp.name);
    double p[3] = {0, 0, 0};
    if (ReadVec(s.Find("pos_ft"), 3, p)) { for (int k = 0; k < 3; k++) sp.posM[k] = p[k] * 0.3048; }
    else if (ReadVec(s.Find("pos_m"), 3, p)) { for (int k = 0; k < 3; k++) sp.posM[k] = p[k]; }
    else { err = where + "缺 pos_ft（或 pos_m）三個數字"; return false; }
    if (sp.posM[2] < 0 || sp.posM[2] > kDroneMaxAltM + 1e-6) { err = where + "高度超出 0～50,000 ft"; return false; }
    if (const json::Value* v = s.Find("yaw")) { if (v->IsNumber()) sp.yawDeg = v->num; }
    if (const json::Value* v = s.Find("vfov")) { if (v->IsNumber() && v->num > 5 && v->num < 150) sp.vfovDeg = v->num; }
    if (ReadVec(s.Find("plane"), 6, sp.plane)) sp.hasPlane = true;
    if (const json::Value* v = s.Find("pitch")) { if (v->IsNumber()) sp.pitchDeg = v->num; }
    if (sp.pitchDeg < -89.5 || sp.pitchDeg > 89.5) { err = where + "pitch 要在 −89.5～89.5 度"; return false; }
    if (const json::Value* v = s.Find("time")) {
      if (!v->IsNumber() || v->num < 0 || v->num > 24) { err = where + "time 要是 0～24 的小時"; return false; }
      sp.hour = v->num;
    }
    double d[3] = {0, 0, 0};
    if (ReadVec(s.Find("date"), 3, d)) { for (int k = 0; k < 3; k++) sp.date[k] = static_cast<int>(d[k]); }
    if (const json::Value* v = s.Find("preset")) { if (v->IsString()) sp.preset = v->str; }
    if (const json::Value* v = s.Find("cloud_time")) { if (v->IsNumber()) sp.cloudTimeSec = v->num; }
    if (const json::Value* v = s.Find("change_weather")) { if (v->IsNumber()) sp.changeWeather = static_cast<int>(v->num); }
    if (const json::Value* v = s.Find("change_hour")) { if (v->IsNumber()) sp.changeHour = v->num; }
    if (const json::Value* v = s.Find("change_after")) { if (v->IsNumber() && v->num >= 0) sp.changeAfterSec = v->num; }
    if (const json::Value* v = s.Find("ocean_time")) { if (v->IsNumber()) sp.oceanTimeSec = v->num; }
    if (const json::Value* v = s.Find("exposure")) {
      sp.fixedExposure = ExposureMode(v);
      if (sp.fixedExposure < 0) { err = where + "exposure 要是 \"fixed\" 或 \"auto\""; return false; }
    }
    if (!ReadNumbers(s.Find("params"), sp.params) || !ReadNumbers(s.Find("cvars"), sp.cvars)) { err = where + "params／cvars 要是 {名稱: 數字}"; return false; }
    // 近雲細節：清單沒寫就開，免得漏開拍成糊的。要維持原樣的（r18_shots.json 三張基準）明寫 0【提案】
    //   照遊戲預設拍的（WeatherSkyAuto／WeatherSkyPick）不補：要看到玩家看到的樣子
    bool hasUpDet = false;
    for (const auto& kv : sp.params) hasUpDet = hasUpDet || kv.first == "CloudRealKitUpDet" || ((kv.first == "WeatherSkyAuto" || kv.first == "WeatherSkyPick") && kv.second > 0);
    if (!hasUpDet) sp.params.emplace_back("CloudRealKitUpDet", 1.0);
    if (!ReadNumbers(s.Find("art"), sp.art) || !ReadNumbers(s.Find("props"), sp.props)) { err = where + "art／props 要是 {名稱: 數字}"; return false; }
    if (!ReadNumbers(s.Find("hv"), sp.hv)) { err = where + "hv 要是 {名稱: 數字}"; return false; }
    if (const json::Value* v = s.Find("hv_material")) { if (v->IsString()) sp.hvMaterial = v->str; }
    if (const json::Value* v = s.Find("cloud_material")) { if (v->IsString()) sp.cloudMaterial = v->str; }
    if (const json::Value* v = s.Find("exec")) {
      if (!v->IsArray()) { err = where + "exec 要是字串陣列"; return false; }
      for (const json::Value& c : v->arr) { if (!c.IsString()) { err = where + "exec 要是字串陣列"; return false; } sp.exec.push_back(c.str); }
    }
    if (const json::Value* v = s.Find("per_sample_transmittance")) { if (v->IsNumber()) sp.perSampleTransmittance = v->num != 0 ? 1 : 0; }
    if (const json::Value* v = s.Find("seq_frames")) { if (v->IsNumber() && v->num >= 0) sp.seqFrames = static_cast<int>(v->num); }
    if (const json::Value* v = s.Find("seq_speed")) { if (v->IsNumber()) sp.seqSpeed = v->num; }
    if (const json::Value* v = s.Find("settle_frames")) { if (v->IsNumber() && v->num >= 0) sp.settleFrames = static_cast<int>(v->num); }
    for (const ShotSpec& o : out.shots) {
      if (o.name == sp.name) { err = where + "名稱和前面重複：" + sp.name; return false; }
    }
    out.shots.push_back(sp);
  }
  if (out.shots.empty()) { err = "shots 是空的"; return false; }
  return true;
}

ShotList BookmarkShotList() {
  ShotList l;
  for (int i = 0; i < kBookmarkCount; i++) {
    ShotSpec s;
    s.name = kBookmarks[i].key;
    s.posM[0] = 0; s.posM[1] = 0; s.posM[2] = kBookmarks[i].altFt * 0.3048;
    s.yawDeg = 0;
    s.pitchDeg = kBookmarks[i].pitchDeg;
    s.hour = 13.0;
    s.preset = "clear";
    l.shots.push_back(s);
  }
  return l;
}

}  // namespace azrw
