// 抬頭顯示：C++ 版和網頁版畫的每一條線、每一個字逐一比對（參考檔：node tools/ue/run-export-controls.mjs <資料夾> export-hud）
// 編譯：g++ -std=c++20 -O2 -I ue/Source/AzureRequiem tools/ue/hud_parity_test.cpp ue/Source/AzureRequiem/Hud/AzrHudCore.cpp ue/Source/AzureRequiem/Flight/*.cpp -o <暫存>/hud && <暫存>/hud <資料夾>/hud_golden.txt
#include "Hud/AzrHudCore.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <sstream>
struct Item { std::string kind; int col = 0; std::vector<double> v; };
static bool Before(const Item& a, const Item& b) { return a.kind != b.kind ? a.kind < b.kind : a.v.size() != b.v.size() ? a.v.size() < b.v.size() : a.v < b.v; }
int main(int argc, char** argv) {
  std::ifstream f(argc > 1 ? argv[1] : ""); std::string line; int cases = 0, bad = 0; long items = 0; double worst = 0;
  while (std::getline(f, line)) {
    std::istringstream in(line); char tag; int nose, ab, stall, hg, count; azr::AircraftState s; azr::HudView v; azr::HudPlane pl; in >> tag >> nose >> v.look >> v.fovDeg >> s.pos.x >> s.pos.y >> s.pos.z >> s.quat.x >> s.quat.y >> s.quat.z >> s.quat.w >> s.vel.x >> s.vel.y >> s.vel.z >> s.speed >> ab >> stall >> v.pos.x >> v.pos.y >> v.pos.z >> v.quat.x >> v.quat.y >> v.quat.z >> v.quat.w >> pl.throttle >> pl.brake >> hg >> count;
    if (!in || tag != 'S') { std::printf("參考檔讀不懂\n"); return 1; }
    v.nose = nose; s.afterburner = ab; s.stallWarn = stall; pl.highG = hg; s.UpdateAxes(); std::vector<Item> web, ours;
    for (int i = 0; i < count; i++) { std::getline(f, line); std::istringstream l(line); Item it; l >> it.kind >> it.col; if (it.kind == "T") { std::string t; l >> t; it.kind += t; } double d; while (l >> d) it.v.push_back(d); web.push_back(it); }
    azr::FlightHud hud; azr::HudList o; hud.Build(o, s, v, pl, false, 1.0 / 60, 0.3);      // .3 秒＝警告字剛好熄掉，網頁版那邊沒有畫警告
    for (const auto& l : o.lines) { Item it; it.col = int(l.col); if (l.pts.size() == 32) { it.kind = "C"; it.v = {(l.pts[0].first + l.pts[16].first) / 2, (l.pts[8].second + l.pts[24].second) / 2}; } else { it.kind = "L"; for (auto& p : l.pts) { it.v.push_back(p.first); it.v.push_back(p.second); } } ours.push_back(it); }
    for (const auto& t : o.texts) ours.push_back({"T" + t.s, int(t.col), {t.x, t.y}});
    for (const auto& r : o.fills) ours.push_back({"F", int(r.col), {r.x, r.y, r.w, r.h}});
    std::sort(web.begin(), web.end(), Before); std::sort(ours.begin(), ours.end(), Before); bool ok = web.size() == ours.size();
    std::vector<char> used(ours.size(), 0); for (const Item& w : web) { double best = 1e9; size_t at = 0; for (size_t j = 0; j < ours.size(); j++) if (!used[j] && ours[j].kind == w.kind && ours[j].col == w.col && ours[j].v.size() == w.v.size()) { double e = 0; for (size_t q = 0; q < w.v.size(); q++) e = std::max(e, std::abs(w.v[q] - ours[j].v[q])); if (e < best) { best = e; at = j; } } if (best > .01) ok = false; else { used[at] = 1; worst = std::max(worst, best); } items++; }
    if (!ok && bad++ < 3) { std::printf("第 %d 組不同：網頁 %zu 項、這邊 %zu 項，%s，轉開 %.3f\n", cases, web.size(), ours.size(), nose ? "機鼻" : "機後", v.look); for (size_t j = 0; j < ours.size(); j++) if (!used[j]) { std::printf("  多出 %s %d", ours[j].kind.c_str(), ours[j].col); for (double d : ours[j].v) std::printf(" %.2f", d); std::printf("\n"); } }
    cases++;
  }
  auto flat = [](double, double) { return 0.0; }; using azr::V3; const double A = 30.48;
  const bool g = azr::GroundDanger(V3(0, 30, 0), V3(0, 0, -200), A, flat) && !azr::GroundDanger(V3(0, 40, 0), V3(0, 0, -200), A, flat) && azr::GroundDanger(V3(0, 300, 0), V3(0, -160, -100), A, flat) && !azr::GroundDanger(V3(0, 400, 0), V3(0, -160, -100), A, flat);
  std::printf("%d 組、%ld 項，不同 %d 組，最大差 %.5f 像素；PULL UP 判斷 %s\n", cases, items, bad, worst, g ? "通過" : "失敗"); return bad || !g || !cases;
}
