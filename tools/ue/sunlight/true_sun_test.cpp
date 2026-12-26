// 導演程式的算式（AzrTrueSun.cpp）和離線工具（light.py）是不是同一套：印出來給 true_sun_test.py 比
#include "Core/AzrTrueSun.h"
#include <cstdio>
int main() { double a[4]; while (scanf("%lf %lf %lf %lf", a, a + 1, a + 2, a + 3) == 4) { auto o = azrw::ComputeTrueSun(a[0], a[1], a[2], a[3]); printf("%.6g %.6g %.6g", o.sunLux, o.moonLux, o.ev100); for (auto& k : o.sky) for (double v : k) printf(" %.6g", v); for (auto& k : o.band) for (double v : k) printf(" %.6g", v); puts(""); } }
