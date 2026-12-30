// 驗「只換別人讀到的速度」（HasturDirector::realVel）有沒有動到 Hastur 的飛行：關、開各跑一次，逐步比位置、機頭、速度，要 0 不符。
//   場上不准有任何會射他的東西（飛彈靠近他會閃，那是真的反應，不是這個開關動了軌跡），僚機拿掉（他們照他的速度去追，會改變亂數的順序），玩家直飛、打不死。各段用 debugPhase 跳
//   用法：hastur_realvel_test <repo 根目錄>
#include "../../../ue/Source/AzureRequiem/Sim/AzrAIController.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrHastur.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrSim.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrTerrain.h"
#include <cstdio>
#include <cstring>
using namespace azr; using namespace azr::sim;
struct Row { Vector3 p, f, v; double s; std::string ph; };
static std::vector<Row> run(bool real, const char* jump, uint32_t seed) {
  MissionRoster r = defaultRoster(); r.settings.mission = "D03"; r.settings.d03Mission = true; r.settings.freeFlight = false; r.settings.difficulty = "normal";
  azr3::Random::seed(seed); auto sim = std::make_unique<Sim>(r); sim->godMode = true; azr3::Random::seed(seed + 1000); HasturDirector& m = *sim->m3; m.keepAbove = true; m.realVel = real; std::vector<Row> out;
  for (int i = 0; i < 60 * 150; i++) {
    for (Aircraft* a : sim->aircraft) if (a != m.hastur) { a->weapons->gunAmmo = 0; for (auto& s : a->weapons->slots) s.ammo = 0; if (!a->isPlayer) a->alive = false; }
    for (Aircraft* g : sim->ground) if (g != m.center) g->alive = false;
    if (i == 600 && *jump) m.debugPhase(jump);
    sim->player->input.throttle = .5; sim->step(1. / 60); sim->events.clear(); if (!m.hastur) continue; const auto& s = m.hastur->state; out.push_back({ s.pos, s.fwd, s.vel, s.speed, m.phase });
  }
  return out;
}
int main(int, char** v) {
  InitSimData(); MissionStore::load(std::string(v[1]) + "/data/mission-script.json", std::string(v[1]) + "/data/radio-lines.json"); setTerrainMap("D03"); TERRAIN().height = [](double, double) { return 20.; };
  int bad = 0;
  for (const char* j : { "", "ys1", "tunnel", "city", "final" }) for (uint32_t seed = 1; seed <= 4; seed++) {
    const auto a = run(false, j, seed), b = run(true, j, seed); int diff = a.size() != b.size(), n = 0; double k = 0; std::string ph;
    for (size_t i = 0; i < std::min(a.size(), b.size()); i++) {
      const Row &x = a[i], &y = b[i]; if (std::memcmp(&x.p, &y.p, sizeof x.p) || std::memcmp(&x.f, &y.f, sizeof x.f) || x.s != y.s || x.ph != y.ph) diff++;
      if (y.s > 100) { n++; k += y.v.length() / y.s; } if (ph.find(y.ph) == std::string::npos) ph += y.ph + " ";
    }
    std::printf("%-7s 亂數 %u：%zu 步，不符 %d；對外速度／設定速度平均 %.3f；經過 %s\n", *j ? j : "從頭", seed, a.size(), diff, k / std::max(1, n), ph.c_str()); bad += diff;
  }
  std::printf("共 %d 不符\n", bad); return bad != 0;
}
