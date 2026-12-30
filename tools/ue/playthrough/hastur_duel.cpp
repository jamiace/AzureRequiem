// hastur_duel.ts 的 Unreal 這一邊：同一個代飛、同一個亂數，用 ue/Source/AzureRequiem/Sim 打，印同一種一行。說明見 .ts
//   用法：hastur_duel <有 s3_city.json 的資料夾> <repo 根目錄> <第一個亂數> <幾場> [最多幾分鐘] [難度] [above]。above＝打開「Hastur 不鑽地」（遊戲裡的設定；網頁版沒有）
#include "../../../ue/Source/AzureRequiem/Sim/AzrAIController.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrDestruct.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrHastur.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrSim.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrTerrain.h"
#include <cmath>
#include <cstdio>
#include <deque>
#include <fstream>
#include <iterator>
using namespace azr; using namespace azr::sim; using json::Value;

static double hill(double x, double z, double cx, double cz, double R, double H) { const double u = 1 - ((x - cx) * (x - cx) + (z - cz) * (z - cz)) / (R * R); return u > 0 ? H * u * u : 0; }
static double s3Height(double x, double z) { return std::max({ std::min(37.0, std::max(-60.0, (0.6 * x + 0.8 * z - 9000) / 60)), hill(x, z, 400, 13000, 3500, 1100), hill(x, z, 23000, 21000, 3000, 520) }); }

int main(int argc, char** argv) {
  if (argc < 5) { std::printf("用法見檔頭\n"); return 2; }
  const std::string dir = argv[1], root = argv[2], diff = argc > 6 ? argv[6] : "normal"; const uint32_t s0 = uint32_t(std::atoi(argv[3])); const int cnt = std::atoi(argv[4]); const double maxSec = (argc > 5 ? std::atof(argv[5]) : 25) * 60; const bool above = argc > 7;
  InitSimData(); MissionStore::load(root + "/data/mission-script.json", root + "/data/radio-lines.json"); setTerrainMap("D03"); TERRAIN().height = s3Height;
  std::ifstream cf(dir + "/s3_city.json"); std::string t((std::istreambuf_iterator<char>(cf)), {}); const Value v = json::parse(t); std::vector<CityBuilding> list;
  for (size_t k = 0; k < v.size(); k++) { CityBuilding b; for (size_t q = 0; q < v[k]["p"].size(); q++) b.pts.push_back(float(v[k]["p"][q].asNumber())); b.base = float(v[k]["b"].asNumber()); b.h = float(v[k]["h"].asNumber()); b.id = int(k); b.fixed = v[k]["f"].asBool(); list.push_back(std::move(b)); }
  if (list.empty()) { std::printf("讀不到 s3_city.json\n"); return 2; }
  DESTRUCT().setCity(std::move(list));
  TERRAIN_EXTRA().fn = [](double x, double z) { return DESTRUCT().cityTop(x, z); }; TERRAIN_EXTRA().fn3 = [](double x, double, double z) { return DESTRUCT().cityTop(x, z); }; TERRAIN_EXTRA().fnStatic = [](double x, double z) { return DESTRUCT().cityTop(x, z, true); };
  std::unique_ptr<Sim> sim;
  for (int g = 0; g < cnt; g++) {
    const uint32_t seed = s0 + uint32_t(g); MissionRoster r = defaultRoster(); r.settings.mission = "D03"; r.settings.difficulty = diff; r.settings.d03Mission = true; r.settings.freeFlight = false; r.allies[0].aircraft = "F-14";
    azr3::Random::seed(seed); sim = std::make_unique<Sim>(r); sim->godMode = true; azr3::Random::seed(seed + 1000); HasturDirector& m3 = *sim->m3; m3.keepAbove = above; Aircraft& pl = *sim->player;
    pl.ai = std::make_unique<AIController>(sim->player, sim.get(), 0, true);
    struct Pend { double at; std::function<void()> f; }; std::vector<Pend> pend; using St = decltype(pl.state); std::deque<St> trail; int shot = 0, hit = 0, near = 0, n = 0; double dmgM = 0, dmgG = 0;
    while (sim->time < maxSec && sim->result.empty()) {
      if (m3.marker && (m3.phase == "chase" || m3.phase == "tunnel")) {
        trail.push_back(m3.hastur->state);
        if (trail.size() > 120) { const St q = trail.front(); trail.pop_front(); auto& s = pl.state; s.pos.copy(q.pos); s.fwd.copy(q.fwd); s.up.copy(q.up); s.right.copy(q.right); s.vel.copy(q.vel); s.quat.copy(q.quat); s.speed = q.speed; }
      } else trail.clear();
      sim->step(1.0 / 60);
      for (size_t k = 0; k < pend.size(); k++) if (sim->time >= pend[k].at) { const auto fn = pend[k].f; pend.erase(pend.begin() + long(k--)); fn(); }
      for (size_t k = 0; k < sim->events.size(); k++) {
        const SimEvent e = sim->events[k];
        if (e.type == "scene") { const double at = sim->time + e.delay.value_or(0); if (!e.ids.empty() && e.start) pend.push_back({ at, e.start }); if (e.done) pend.push_back({ at + double(e.ids.size()) * 1.5, e.done }); }
        else if (e.type == "launch" && e.owner == sim->player) shot++;
        else if (e.type == "damage" && e.target == m3.hastur && e.source == sim->player) { if (e.cause == "GUN") dmgG += e.amount.value_or(0); else { hit++; dmgM += e.amount.value_or(0); } }
      }
      sim->events.clear();
      if (m3.phase == "city") { n++; if (m3.hastur->pos().distanceTo(pl.pos()) < 3000) near++; }
    }
    std::printf("%u %s %.1f秒 飛彈%d中%d 飛彈傷害%.1f 機砲傷害%.1f Hastur剩%.1f%% 會議中心剩%.1f%% 三公里內%.1f%% %s %s\n", seed, sim->result.empty() ? "時間到" : sim->result.c_str(), sim->time, shot, hit, dmgM, dmgG, m3.hasturFrac() * 100, m3.centerFrac() * 100, double(near) / std::max(1, n) * 100, m3.phase.c_str(), sim->resultReason.c_str()); std::fflush(stdout);
  }
}
