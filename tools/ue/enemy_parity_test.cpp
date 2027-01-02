// UE5 移植：整場空戰的逐步比對（網頁版 enemies_golden.jsonl vs C++ 的 Sim、AIController）
//   場景見 tools/ue/export-enemies.ts。敵機、僚機由兩邊各自算，任何一個判斷或亂數次序不同，後面就會整個不一樣
// 用法：enemy_parity_test <參考值資料夾> [repo 根目錄]
#include "../../ue/Source/AzureRequiem/Sim/AzrAIController.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrSim.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrTerrain.h"
#include <cmath>
#include <cstdio>
#include <fstream>

using namespace azr;
using namespace azr::sim;
using json::Value;

static int g_fail = 0, g_checked = 0; static double g_worst = 0;
static void chk(bool ok, const std::string& what) { g_checked++; if (!ok) { if (g_fail < 25) std::printf("  不符 %s\n", what.c_str()); g_fail++; } }
static void near(const Value& g, double c, double tol, const std::string& what) { const double d = std::fabs(g.asNumber() - c); g_worst = std::max(g_worst, d); chk(d <= tol, what + "：網頁版 " + std::to_string(g.asNumber()) + "，C++ " + std::to_string(c)); }
static void str(const Value& g, const std::string& c, const std::string& w) { chk(g.asString() == c, w + "：網頁版「" + g.asString() + "」，C++「" + c + "」"); }
static std::string name(const Aircraft* a) { return a ? a->callsign : std::string(); }

int main(int argc, char** argv) {
  if (argc < 2) { std::printf("用法：enemy_parity_test <參考值資料夾> [repo 根目錄]\n"); return 2; }
  const std::string dir = argv[1];
  InitSimData();
  if (argc > 2) MissionStore::load(std::string(argv[2]) + "/data/mission-script.json", std::string(argv[2]) + "/data/radio-lines.json");
  if (!TerrainLoadBinFile("D01", dir + "/islands.bin")) { std::printf("讀不到 islands.bin\n"); return 2; }
  std::ifstream f(dir + "/enemies_golden.jsonl"); std::string line;
  std::unique_ptr<Sim> sim; Value c; int i = 0, total = 0, cases = 0; bool skip = false;
  while (std::getline(f, line)) {
    const Value g = json::parse(line);
    if (g["case"].size()) {
      c = g["case"]; i = 0; cases++; skip = false;
      const uint32_t seed = uint32_t(c["seed"].asNumber());
      MissionRoster r = defaultRoster(); r.settings.story = false; r.settings.groundDefenses = false; r.settings.mission = "D01"; r.settings.difficulty = c["difficulty"].asString(); r.settings.waveInterval = c["every"].asNumber();
      r.allies[0].aircraft = "F-14"; if (!c["wings"].asBool()) r.allies.resize(1); const bool sp = c["sp"].size() > 0; if (sp) { r.allies[0].sp1 = c["sp"][0].asString(); r.allies[0].sp2 = c["sp"][1].asString(); }
      azr3::Random::seed(seed); sim = std::make_unique<Sim>(r); sim->ground.clear(); sim->godMode = c["god"].asBool(); azr3::Random::seed(seed + 1000);
      sim->player->state.pos.set(c["at"][0].asNumber(), c["at"][1].asNumber(), c["at"][2].asNumber()); sim->formUpWingmen();
      if (sp) { for (auto& q : sim->player->weapons->slots) q.ammo = q.maxAmmo = c["ammo"].asNumber(); sim->player->weapons->cycle(); sim->retargetForWeapon(*sim->player); }
      if (c["auto"].asBool()) sim->player->ai = std::make_unique<AIController>(sim->player, sim.get(), 0, true);
      continue;
    }
    if (skip) continue;
    Aircraft& pl = *sim->player; const std::string P = c["name"].asString() + " 第 " + std::to_string(i) + " 步 "; const double s = i / 60.0; const bool fight = c["fight"].asBool(), orders = c["orders"].asBool(), autoFly = c["auto"].asBool();
    if (g["hd"].size()) pl.state.setHeading(g["hd"][0].asNumber(), g["hd"][1].asNumber());
    if (!autoFly) {
    pl.input.pitch = 0; pl.input.roll = 0; pl.input.throttle = 0.7;
    pl.cmdFire = fight && (pl.weapons->hasLock() || (c["sp"].size() > 0 && pl.target)) && i % 90 == 0; pl.cmdGun = fight && std::fmod(s, 6) > 3; pl.cmdFlare = !pl.incoming.empty() && i % 45 == 0;
    if (fight && i % 1500 == 1499) { pl.weapons->cycle(); sim->retargetForWeapon(pl); }
    if (i % 700 == 699) sim->cycleTarget(pl);
    }
    if (orders && i % 1200 == 600) sim->commandWingmen(std::vector<std::string>{ "attack", "cover", "formation", "free" }[size_t(i / 1200) % 4]);
    if (orders && i == 3000) sim->toggleWingSpecial();
    sim->step(1.0 / 60);
    std::string a, b; for (size_t k = 0; k < g["ev"].size(); k++) a += g["ev"][k].asString() + " ";
    for (const auto& e : sim->events) if (e.type != "gun" && e.type != "music") {
      const Aircraft* w = e.target ? e.target : e.victim ? e.victim : e.ac ? e.ac : e.aircraft; char q[40]; std::snprintf(q, sizeof q, "%.6f", e.amount ? *e.amount : e.size.value_or(0));
      b += e.type + "/" + name(w) + "/" + (e.type == "result" ? e.name : !e.reason.empty() ? e.reason : e.cause) + "/" + q + " ";
    }
    sim->events.clear();
    chk(a == b, P + "事件：網頁版 " + a + "｜C++ " + b);
    if (g["n"].size()) {
      const Value& n = g["n"]; const double v[] = { double(sim->wave), sim->score, double(sim->missiles.size()), double(sim->bullets.size()), double(sim->flares.size()) };
      const char* t[] = { "波次", "分數", "飛彈數", "砲彈數", "熱焰彈數" }; for (size_t k = 0; k < 5; k++) near(n[k], v[k], 0, P + t[k]);
      chk(g["a"].size() == sim->aircraft.size(), P + "飛機數");
      for (size_t j = 0; j < std::min(g["a"].size(), sim->aircraft.size()); j++) {
        const Aircraft& x = *sim->aircraft[j]; const Value& q = g["a"][j]; const std::string W = P + x.callsign + " ";
        const double u[] = { x.pos().x, x.pos().y, x.pos().z, x.state.speed, x.hp, x.cloakT, x.input.pitch, x.input.roll, x.input.throttle };
        const char* y[] = { "東", "高", "南", "速度", "耐久", "匿蹤", "俯仰", "滾轉", "油門" }; for (size_t k = 0; k < 9; k++) near(q[k], u[k], 1e-6, W + y[k]);
        str(q[9], name(x.target), W + "目標"); str(q[10], x.ai ? x.ai->state : "", W + "狀態"); str(q[11], x.ai ? x.ai->note : "", W + "動作"); near(q[12], x.weapons->selected, 0, W + "兵裝");
      }
    }
    i++; total++;
    if (g_fail) { std::printf("  （這一場後面不再比）\n"); skip = true; }
  }
  std::printf("空戰：%d 場、%d 步，比對 %d 個值，不符 %d；數值最大差 %.2e\n結果：%s\n", cases, total, g_checked, g_fail, g_worst, g_fail || !total ? "失敗" : "全部通過");
  return g_fail || !total ? 1 : 0;
}
