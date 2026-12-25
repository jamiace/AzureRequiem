// 印出某個天氣、某個時刻的 P0～P11（預覽用，和手機程式同一份 C++）：mobile_sky_tool <天氣 key> <時> <鏡頭高 公尺> [風吹走的北、東公尺] [步數] [岸邊距離場 X0 Y0 邊長]
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include "Mobile/AzrMobileCore.h"
int main(int n, char** a) {
  const azrm::Weather* w = nullptr;
  for (const azrm::Weather& x : azrm::kWeathers) if (n > 2 && !std::strcmp(x.key, a[1])) w = &x;
  if (!w) return 1;
  azrm::SkyInput s; azrm::SunMoonAt(std::atof(a[2]), s.sun, s.moon);
  if (n > 3) s.camZ = std::atof(a[3]);
  if (n > 5) { s.windNorthM = std::atof(a[4]); s.windEastM = std::atof(a[5]); }
  if (n > 6) s.steps = std::atof(a[6]);
  if (n > 9) { s.shoreX = std::atof(a[7]); s.shoreY = std::atof(a[8]); s.shoreSize = std::atof(a[9]); s.shoreOn = true; }
  const azrm::SkyFrame f = azrm::BuildSky(*w, s);
  for (const auto& r : f.p) for (float v : r) std::printf("%.9g ", static_cast<double>(v));
}
