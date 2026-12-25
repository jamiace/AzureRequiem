// 遊戲預設和拍照單比對：拍給導演的每一張，和玩家在同一時刻、同一天氣看到的設定逐項比（純 C++，不用開 Unreal）。
//   cl /std:c++20 /utf-8 /EHsc /I ue/Source/AzrWeather/Public tools/ue/game_vs_shots.cpp ue/Source/AzrWeather/Private/Core/{AzrWeatherParams,AzrJsonLite,AzrSunMoon,AzrDuskKeys}.cpp
//   game_vs_shots <r44_shots.json> <AzrDuskKeys.json>      # 只有構圖（雲的位置、方向）不同的不算；第三個參數 -v 列出每一項
#include <cmath>
#include <cstdio>
#include <fstream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include "Core/AzrDuskKeys.h"
#include "Core/AzrJsonLite.h"
#include "Core/AzrSkyVariation.h"
using namespace azrw;
static std::string Read(const char* f) { std::ifstream i(f, std::ios::binary); std::stringstream s; s << i.rdbuf(); return s.str(); }
static bool Layout(const std::string& k) {      // 只跟構圖有關
  static const std::set<std::string> f = {"AOffE", "AOffN", "ADir", "AKm", "BOffE", "BOffN", "BDir", "BKm", "COffE", "COffN", "CDir", "UOffE", "UOffN", "UDir", "SplitKm", "BeamOff"};
  return k.rfind("Weather", 0) == 0 || k.rfind("Time", 0) == 0 || (k.rfind("CloudRealKit", 0) == 0 && f.count(k.substr(12)));
}
int main(int c, char** v) {
  if (c < 3) return 2;
  json::Value root; std::string err; DuskKeys keys; keys.enabled = true;
  if (!json::Parse(Read(v[1]), root, err) || !keys.Load(Read(v[2]), err)) { std::printf("讀檔失敗：%s\n", err.c_str()); return 2; }
  std::map<std::string, int> all; int bad = 0, n = 0, menu = 0;
  for (const json::Value& s : root.Find("shots")->arr) {
    Params base = GameDefaults(); const json::Value* w = s.Find("preset"); int type = 0;
    for (int t = 0; t < static_cast<int>(EWeather::Count); t++) if (w && w->str == WeatherKey(t)) type = t;
    ApplyWeatherType(base, type); base[P::TimeHour] = s.Find("time")->num; base[P::TimeRate] = 0;
    if (const json::Value* d = s.Find("date")) { base[P::TimeYear] = d->arr[0].num; base[P::TimeMonth] = d->arr[1].num; base[P::TimeDay] = d->arr[2].num; }
    Params a = base, g = base; SkyVariation sa, sg; bool up = false;
    static const json::Value none; const json::Value* ps = s.Find("params"); for (const auto& kv : (ps ? ps : &none)->obj) { const int i = FindParam(kv.first); if (i < 0) { std::printf("不認得 %s\n", kv.first.c_str()); continue; } a.Set(static_cast<P>(i), kv.second.num); if (sa.Controls(static_cast<P>(i))) sa.Pin(static_cast<P>(i)); up = up || kv.first == "CloudRealKitUpDet"; }
    // 照遊戲預設拍的：和遊戲走同一條路
    const bool auto1 = a.B(P::WeatherSkyAuto); if (auto1) up = true;
    if (!up) { a.Set(P::CloudRealKitUpDet, 1); sa.Pin(P::CloudRealKitUpDet); }
    sa.Tick(a, 0.0, true);
    if ((auto1 || s.Find("cvars")) && sa.DuskKeyWeight() > 0) keys.Apply(a, DuskSunElevation(a), s.Find("pos_ft")->arr[2].num);
    g[P::WeatherSkyAuto] = kSkyAutoInGame ? 1 : 0; g[P::WeatherSkySeed] = 1; sg.Tick(g, 0.0, true); if (sg.DuskKeyWeight() > 0) keys.Apply(g, DuskSunElevation(g), s.Find("pos_ft")->arr[2].num);
    const bool noU = !(a[P::CloudRealKitUCov] > 0) && !(g[P::CloudRealKitUCov] > 0);
    if (a[P::SunDiskBrightness] != g[P::SunDiskBrightness] && s.Find("name")->str.find("1612") != std::string::npos) a[P::SunDiskBrightness] = g[P::SunDiskBrightness];      // 太陽不在這張照片裡
    std::string line; int k = 0; const double ft = s.Find("pos_ft")->arr[2].num;
    for (int i = 0; i < kParamCount; i++) {
      const P p = static_cast<P>(i); const std::string key = DescAt(i).key;
      if (Layout(key) || (noU && p == P::CloudRealKitUThickM) || (ft < 4500 && p == P::CloudTracingHighKm) || std::fabs(a[p] - g[p]) <= 1e-3 * std::max(1e-3, std::fabs(a[p]) + std::fabs(g[p]))) continue;
      char b[160]; std::snprintf(b, sizeof b, "%s %.4g→%.4g  ", key.c_str(), a[p], g[p]); line += b; k++; all[key]++;
    }
    std::string pick;
    if (k && type == 0) {      // 預設不是它：看選單指定哪一套能得到同樣的畫面
      int best = 999, id = 0;
      for (const SkyEntry& e : SkyTable()) {
        Params q = base; SkyVariation sq; q[P::WeatherSkyPick] = e.id; sq.Tick(q, 0.0, true); if (sq.DuskKeyWeight() > 0) keys.Apply(q, DuskSunElevation(q), ft);
        int d = 0; for (int i = 0; i < kParamCount; i++) { const P p = static_cast<P>(i); if (!Layout(DescAt(i).key) && !(noU && p == P::CloudRealKitUThickM) && !(ft < 4500 && p == P::CloudTracingHighKm) && std::fabs(a[p] - q[p]) > 1e-3 * std::max(1e-3, std::fabs(a[p]) + std::fabs(q[p]))) d++; }
        if (d < best) best = d, id = e.id;
      }
      pick = "；選單指定 " + std::to_string(id) + (best ? " 還差 " + std::to_string(best) + " 項" : " 就完全相同"); menu += best == 0;
    }
    n++; bad += k > 0;
    std::printf("%s｜%s｜%d 項不同%s%s\n", s.Find("name")->str.c_str(), sg.Current() ? sg.Current()->label : "原本的天空", k, pick.c_str(), c > 3 && k ? ("：照片→遊戲 " + line).c_str() : "");
  }
  std::printf("== %d 張，%d 張有不同（其中 %d 張選單可以指定出來）\n", n, bad, menu); for (const auto& e : all) std::printf("%s×%d ", e.first.c_str(), e.second); std::printf("\n");
  return bad > 0;
}
