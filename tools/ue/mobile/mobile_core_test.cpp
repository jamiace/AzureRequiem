// 手機版純 C++ 部分的測試（sh tools/ue/run-weather-tests.sh 會一起跑）
#include <cmath>
#include <cstdio>
#include <string>
#include "Mobile/AzrMobileCore.h"
using namespace azrm;
static int fails = 0, checks = 0;
static void Ok(bool c, const char* m) { checks++; if (!c) { fails++; std::printf("FAIL %s\n", m); } }
static bool Near(double a, double b, double e = 1e-6) { return std::fabs(a - b) <= e; }

int main() {
  // SHA-256：FIPS 180-4 的例子，分段餵進去結果要一樣
  Ok(Sha256Hex("abc", 3) == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "sha abc");
  Ok(Sha256Hex("", 0) == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "sha 空");
  { const std::string a(1000000, 'a'); Sha256 s; std::size_t i = 0, k = 1; while (i < a.size()) { const std::size_t n = std::min(k, a.size() - i); s.Add(a.data() + i, n); i += n; k = k * 3 % 997 + 1; }
    Ok(s.Hex() == "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0", "sha 一百萬個 a"); }

  // 清單
  const std::string h(64, 'a'); auto J = [&](const std::string& n, const std::string& u, const std::string& s, const std::string& b) { return "{\"format\":\"AzrMobileAssets\",\"version\":\"1\",\"files\":[{\"name\":\"" + n + "\",\"url\":\"" + u + "\",\"bytes\":" + b + ",\"sha256\":\"" + s + "\"}]}"; };
  Manifest m; std::string e;
  Ok(ParseManifest(J("a.raw", "a-12.raw", h, "10"), m, e) && m.TotalBytes() == 10 && m.Find("a.raw") && !m.Find("b"), "清單正常");
  { auto P = [&](const std::string& parts) { return "{\"format\":\"AzrMobileAssets\",\"version\":\"1\",\"files\":[{\"name\":\"a.pak\",\"url\":\"a-1.pak\",\"bytes\":10,\"sha256\":\"" + h + "\",\"parts\":[" + parts + "]}]}"; };
    const std::string p6 = "{\"url\":\"a-1.pak.000\",\"bytes\":6,\"sha256\":\"" + h + "\"}", p4 = "{\"url\":\"a-1.pak.001\",\"bytes\":4,\"sha256\":\"" + h + "\"}", bad = "{\"url\":\"../x\",\"bytes\":4,\"sha256\":\"" + h + "\"}";
    Ok(ParseManifest(P(p6 + "," + p4), m, e) && m.files[0].parts.size() == 2 && m.files[0].parts[1].url == "a-1.pak.001", "切片正常");
    Ok(!ParseManifest(P(p6), m, e) && !ParseManifest(P(p6 + "," + bad), m, e) && !ParseManifest(P(""), m, e), "切片加起來不對、路徑不對、空的都要擋");
    Ok(!ParseManifest(J("a.raw", "a.raw", h, "99999999"), m, e), "太大又沒切片要擋"); Ok(ParseManifest(J("a.raw", "a.raw", h, "10"), m, e) && m.files[0].parts.size() == 1, "沒切片＝一片"); }
  Ok(!ParseManifest(J("a.raw", "../a.raw", h, "10"), m, e) && m.files.empty(), "清單：路徑跳出去要擋");
  Ok(!ParseManifest(J("a.raw", "https://x/a", h, "10"), m, e), "清單：別的網址要擋");
  Ok(!ParseManifest(J("a.raw", "a.raw", "zz", "10"), m, e), "清單：雜湊不對要擋");
  Ok(!ParseManifest(J("a.raw", "a.raw", h, "0"), m, e), "清單：大小 0 要擋");
  Ok(!ParseManifest("<html>404</html>", m, e), "清單：不是 JSON");
  Ok(!ParseManifest("{\"format\":\"別的\"}", m, e), "清單：格式不對");

  // 搖桿：推滿不超過 1、往上推為正、放開歸零
  Stick s; s.Down(100, 100); s.Move(100, 0, 50); Ok(Near(s.x, 0) && Near(s.y, 1), "搖桿往上"); s.Move(1000, 1000, 50); Ok(Near(std::hypot(s.x, s.y), 1, 1e-5) && s.y < 0, "搖桿夾住"); s.Up(); Ok(s.x == 0 && s.y == 0 && !s.on, "搖桿放開"); s.Move(0, 0, 50); Ok(s.x == 0, "沒按不動");

  // 螢幕：Galaxy Z Fold7 外螢幕 2520×1080、內螢幕 2184×1968，橫直都算；一般 16:9 也算
  Ok(UiShortUnits(2520, 1080) == 672 && UiShortUnits(1080, 2520) == 672 && UiShortUnits(2184, 1968) == 1330, "介面大小");
  Ok(!UiNarrow(2520, 1080) && !UiNarrow(2184, 1968) && !UiNarrow(1920, 1080), "橫的放一排"); Ok(UiNarrow(1080, 2520) && !UiNarrow(1968, 2184), "細長直拿才分兩排");
  { const double mm[][3] = {{2520, 1080, 422}, {2184, 1968, 368}}; for (const auto& m2 : mm) { const double b = 84 * m2[1] / UiShortUnits(m2[0], m2[1]) / m2[2] * 25.4; Ok(b > 7.5 && b < 10, "按鈕 7.5～10 公釐"); } }
  { double last = 0; for (double a = 0.4; a < 2.6; a += 0.01) { const double f = CameraHFovDeg(a), v = 2 * std::atan(std::tan(f * 3.14159265358979 / 360) / a) * 180 / 3.14159265358979; Ok(f >= last - 1e-9 && (last == 0 || f - last < 1.5) && v < 95.01 && v > 59.9, "視角連續"); last = f; } }

  // 時間：滑桿 5 分鐘一格、拖到底不會跳回 0 點
  Ok(Near(SliderToHour(0.5), 12) && Near(SliderToHour(0), 0) && SliderToHour(1) < 24, "滑桿"); Ok(HourText(17.75) == "17:45" && HourText(24) == "00:00" && HourText(SliderToHour(1)) == "23:55", "時刻文字");
  for (int i = 0; i < 288; i++) Ok(Near(SliderToHour(HourToSlider(i / 12.0)), i / 12.0, 1e-9), "滑桿來回");

  // 太陽：中午高、18:09 前後落下、半夜在下面；日落在西邊
  double sun[3], moon[3]; SunMoonAt(12, sun, moon); Ok(sun[2] > 0.85 && moon[2] < 0, "中午"); SunMoonAt(17.75, sun, moon); Ok(sun[2] > 0 && sun[2] < 0.12 && sun[1] < -0.9, "日落在西邊"); SunMoonAt(23, sun, moon); Ok(sun[2] < -0.5 && moon[2] > 0.5, "半夜有月亮");

  // 天氣轉換：兩端等於原本的；中間每一步都不跳；沒有的雲層不會從別的高度滑過去
  for (const Weather& a : kWeathers) for (const Weather& b : kWeathers) {
    const Weather p = BlendWeather(a, b, 0), q = BlendWeather(a, b, 1);
    Ok(Near(p.aCov, a.aCov) && Near(q.aCov, b.aCov) && Near(p.uCov, a.uCov) && Near(q.uCov, b.uCov) && Near(q.gray, b.gray), "轉換兩端");
    Weather l = p; for (int i = 1; i <= 200; i++) { const Weather w = BlendWeather(a, b, static_cast<float>(i) / 200.f); Ok(std::fabs(w.aCov - l.aCov) < 0.03 && std::fabs(w.uCov - l.uCov) < 0.03 && std::fabs(w.gray - l.gray) < 0.02, "轉換不跳"); Ok(w.uSea == l.uSea || (w.uCov < 0.02 && l.uCov < 0.02) || a.uCov <= 0 || b.uCov <= 0, "換分布圖時沒有雲"); l = w; }
    if (a.aCov <= 0 && b.aCov > 0) Ok(BlendWeather(a, b, 0.3f).aBase == b.aBase, "新的雲在自己的高度長出來");
  }
  // 天空參數：全天每 5 分鐘、每種天氣、三個高度都是有限數；相鄰時刻曝光不跳
  for (const Weather& w : kWeathers) for (double z : {100.0, 3048.0, 9144.0}) { double last = -1; for (int i = 0; i <= 1440; i++) { SkyInput in; SunMoonAt(i / 60.0, in.sun, in.moon); in.camZ = z; const SkyFrame f = BuildSky(w, in);
    bool fin = true; for (const auto& r : f.p) for (float v : r) fin = fin && std::isfinite(v); Ok(fin, "有限數"); const double x = f.p[9][0]; Ok(x > 0.05 && x < 20, "曝光範圍"); if (last > 0) Ok(std::fabs(std::log(x / last)) < 0.06, "曝光不跳"); last = x; } }
  std::printf("手機版核心：%d 項檢查，%d 項失敗\n", checks, fails); return fails ? 1 : 0;
}
