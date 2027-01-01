// 不開 Unreal，用遊戲自己的 Sim 和 CombatHud 打到第四階段，把震盪束充能時雷達上的東西一格格寫出來；radar_sweep.py 畫成圖
//   用法：radar_sweep <repo 根目錄> <islands_soft_d02.bin> <雷達 0|1|2> <亂數> > frames.txt
//   編譯：Sim/*.cpp、Flight/AzrFlightCore.cpp、Hud/Azr*Hud*.cpp（不含 SAzr*）一起，g++ -std=c++20
#include <deque>
#include <fstream>
#include <functional>
#include <iostream>
#include <map>
#include <memory>
#include <set>
#include <sstream>
#include <unordered_map>
#define private public
#include "../../../ue/Source/AzureRequiem/Hud/AzrCombatHudCore.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrAIController.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrSim.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrTerrain.h"
#undef private
#include <cmath>
#include <cstdio>
using namespace azr; using namespace azr::sim;

int main(int argc, char** argv) {
  if (argc < 5) return 2;
  const std::string root = argv[1]; InitSimData(); MissionStore::load(root + "/data/mission-script.json", root + "/data/radio-lines.json");
  if (!TerrainLoadBinFile("D02", argv[2])) { std::fprintf(stderr, "讀不到島\n"); return 2; }
  MissionRoster r = defaultRoster(); r.settings.mission = "D02"; r.settings.difficulty = "normal"; r.settings.altitude = 4572; r.waves = mission2Waves(); r.allies[0].aircraft = "F-14";
  azr3::Random::seed(uint32_t(std::atoi(argv[4]))); Sim sim(r); sim.godMode = true; sim.player->ai = std::make_unique<AIController>(sim.player, &sim, 0, true);
  StingrayDirector& s2 = *sim.s2; for (int i = 0; i < 120; i++) sim.step(1. / 60);
  s2.debugStage("4"); CombatHud hud; hud.radar = std::atoi(argv[3]); hud.BuildMap(); HudView v; HudList out; bool seen = false; double next = 99;
  for (int i = 0; i < 60 * 180; i++) {
    sim.step(1. / 60); sim.events.clear(); s2.warnGot = true;
    const auto& st = sim.player->state; v.pos = V3(st.pos.x, st.pos.y, st.pos.z); v.quat = Q4{st.quat.x, st.quat.y, st.quat.z, st.quat.w}; AircraftState now; now.pos = v.pos; now.quat = v.quat; now.fwd = V3(st.fwd.x, st.fwd.y, st.fwd.z); now.up = V3(0, 1, 0); now.vel = V3(st.vel.x, st.vel.y, st.vel.z); now.speed = st.speed; out.Clear(); hud.Build(out, sim, nullptr, now, v, 1. / 60);
    const auto& b = s2.beam; const double left = b.firing ? -b.t : b.dur - b.t; if (!b.firing && b.charge <= 0) { if (seen) break; continue; }
    if (!seen) { seen = true; next = 9.9; } if (left > next || out.layers.size() < 2) continue; next = left - .1 + 1e-9;
    const double h = std::atan2(b.dir.z, b.dir.x) * 57.29578; const auto& L = out.layers[0];
    std::printf("F %.3f %d %d %.2f %.1f %.1f %.1f %.1f\n", left, s2.beamLocked(), b.firing, h, L.x0, L.y0, L.x1, L.y1);
    for (const HudLayer& y : out.layers) {
      for (const auto& q : y.list.quads) { std::printf("Q %d", int(q.col)); for (double p : q.p) std::printf(" %.2f", p); std::printf(" %.3f %.3f %.3f %.3f\n", q.a[0], q.a[1], q.b[0], q.b[1]); }
      for (const auto& l : y.list.lines) { std::printf("L %d %.2f %d %.3f %d %.1f %.1f", int(l.col), l.width, l.close, l.alpha, l.plain, l.dashOn, l.dashOff); for (auto& p : l.pts) std::printf(" %.2f %.2f", p.first, p.second); std::printf("\n"); }
    }
  }
  return seen ? 0 : 1;
}
