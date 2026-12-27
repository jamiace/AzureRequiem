// 導演程式的算式（AzrTrueSun.cpp）和離線工具（light.py）是不是同一套：印出來給 true_sun_test.py 比。參數 1＝超級好天氣
#include "Core/AzrTrueSun.h"
#include <cstdio>
#include <cstdlib>
int main(int n, char** v) { if (n > 1) azrw::SetTrueSunVivid(atof(v[1])); double a[4]; while (scanf("%lf %lf %lf %lf", a, a + 1, a + 2, a + 3) == 4) { auto o = azrw::ComputeTrueSun(a[0], a[1], a[2], a[3]); printf("%.6g %.6g %.6g", o.sunLux, o.moonLux, o.ev100); for (auto& k : o.sky) for (double v : k) printf(" %.6g", v); for (auto& k : o.band) for (double v : k) printf(" %.6g", v); puts(""); } }
