// UE5 移植：比對整場空戰用。超越函式的結果收到單精度（網頁版那邊見 run-ts.mjs 的 AZR_ROUND_MATH）
//   編譯加 -fno-builtin，連結加 -Wl,--wrap=sin,--wrap=cos,…（見 run-sim-parity.sh）。只有比對程式用，遊戲不連結這個檔
#include <cmath>
extern "C" {
#define AZR_W1(F) double __real_##F(double); double __wrap_##F(double x) { return double(float(__real_##F(x))); }
AZR_W1(sin) AZR_W1(cos) AZR_W1(tan) AZR_W1(asin) AZR_W1(acos) AZR_W1(atan) AZR_W1(exp) AZR_W1(log)
double __real_atan2(double, double); double __wrap_atan2(double y, double x) { return double(float(__real_atan2(y, x))); }
double __real_pow(double, double); double __wrap_pow(double a, double b) { return b == 2 ? a * a : b == 0.5 ? std::sqrt(a) : double(float(__real_pow(a, b))); }
}
