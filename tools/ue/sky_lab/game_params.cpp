// 照遊戲的流程算出「選單選了某天氣、某時刻」實際用的全部參數（不需要 Unreal）。流程要和 AAzrWeatherDirector::Tick 相同。
//   g++ -std=c++20 -O1 -Iue/Source/AzrWeather/Public tools/ue/sky_lab/game_params.cpp ue/Source/AzrWeather/Private/Core/*.cpp -o /tmp/game_params
//   printf '1 17.5\n' | /tmp/game_params ue/Config/AzrDuskKeys.json <種子> <高度 ft>      標準輸入每行：天氣（0 晴～5 霧） 時刻；輸出 json 陣列
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <sstream>

#include "Core/AzrDuskKeys.h"
#include "Core/AzrSkyVariation.h"
#include "Core/AzrWebSky.h"
using namespace azrw;

int main(int argc, char** argv) {
  if (argc < 4) return 2;
  std::ifstream file(argv[1]);
  std::stringstream text;
  text << file.rdbuf();
  DuskKeys keys;
  std::string err;
  if (!keys.Load(text.str(), err)) { std::fprintf(stderr, "%s\n", err.c_str()); return 1; }
  keys.enabled = true;
  int weather;
  double hour;
  const char* sep = "[";
  while (std::scanf("%d %lf", &weather, &hour) == 2) {
    Params p = GameDefaults();
    ApplyWeatherType(p, weather);
    p[P::TimeHour] = hour;
    p.Set(P::WeatherSkyAuto, kSkyAutoInGame);
    p.Set(P::WeatherSkySeed, std::atoi(argv[2]));
    SkyVariation sky;
    sky.Tick(p, 0, true);
    const double el = DuskSunElevation(p);
    GreyDusk(p, el);
    NightLook(p, el, sky.NightLookWeight());
    if (sky.DuskKeyWeight() > 0) keys.Apply(p, el, std::atof(argv[3]));
    CloudTopLight(p, el, std::atof(argv[3]), sky.NightLookWeight());
    // ev：曝光裡不在參數上的那幾項（kit_render.py 沒算）
    std::printf("%s{\"w\":%d,\"h\":%.4f,\"el\":%.4f,\"sky\":%d,\"ev\":%.4f,\"date\":[%d,%d,%d],\"p\":{", sep, weather, hour, el, sky.Current() ? sky.Current()->id : 0,
                WebExposureBiasEV(p[P::CloudExposure]) + p[P::PostRainDuskEV] * RainDuskEV(el), p.I(P::TimeYear), p.I(P::TimeMonth), p.I(P::TimeDay));
    for (int i = 0; i < kParamCount; i++) std::printf("%s\"%s\":%.9g", i ? "," : "", DescAt(i).key, p.v[i]);
    std::printf("}}");
    sep = ",\n";
  }
  std::printf("]\n");
}
