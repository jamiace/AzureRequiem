// kit_render.py 用：印出太陽、月亮位置，或網頁天光表（和導演程式同一份 C++）
#include "Core/AzrSunMoon.h"
#include "Core/AzrWebSky.h"
#include <cstdio>
#include <cstdlib>
#include <string>
int main(int, char** v) {
  if (std::string(v[1]) == "irr") {
    const double I = std::atof(v[2]), el = std::atof(v[3]);
    for (int k = 0; k < 7; k++) { const auto r = azrw::WebSkyIrradianceLux(I, k * azrw::kWebSkyIrrRowKm, el); std::printf("%g %g %g\n", r.r, r.g, r.b); }
    const auto g = azrw::SunGroundIlluminance(I, el); std::printf("%g %g %g\n", g.r, g.g, g.b); return 0;
  }
  const azrw::GeoPos G; const double jd = azrw::JulianDay(std::atoi(v[3]), std::atoi(v[4]), std::atoi(v[5]), std::atof(v[2]) - 8.0);
  const auto s = azrw::SunPosition(jd, G), m = azrw::SunPosition(jd + 11.1 / 24.0, G);
  const double el = std::string(v[1]) == "tsun" ? azrw::SunElevationForClouds(s.elevationGeomDeg, s.elevationDeg) : s.elevationDeg;      // tsun＝真的太陽光（tools/ue/sunlight）用的
  std::printf("%g %g %g %g\n", s.azimuthDeg, el, m.azimuthDeg, m.elevationDeg);
}
