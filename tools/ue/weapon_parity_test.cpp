// UE5 移植：機砲、飛彈、鎖定、熱焰彈、打靶場的逐格比對（網頁版 weapons_golden.jsonl vs C++ 的 Sim／WeaponSystem／RangeMode）
//   場景與操作腳本見 tools/ue/export-weapons.ts。事件次序、鎖定、彈藥、命中次數要完全相同；位置容許 1 公分（V8 和 C++ 的 sin／exp 最後一位不同）
// 用法：weapon_parity_test <參考值資料夾>
#include "../../ue/Source/AzureRequiem/Sim/AzrRange.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrTerrain.h"
#include <cmath>
#include <cstdio>
#include <fstream>

using namespace azr;
using namespace azr::sim;
using json::Value;

static int g_fail = 0, g_checked = 0; static double g_worst = 0;
static void chk(bool ok, const std::string& what) { g_checked++; if (!ok) { if (g_fail < 25) std::printf("  不符 %s\n", what.c_str()); g_fail++; } }
static void near(const Value& g, double c, double tol, const std::string& what) {
  const double d = std::fabs(g.asNumber() - c); if (tol >= 0.01) g_worst = std::max(g_worst, d);
  chk(d <= tol, what + "：網頁版 " + std::to_string(g.asNumber()) + "，C++ " + std::to_string(c));
}
static void vec(const Value& g, const Vector3& v, double tol, const std::string& w) { near(g[0], v.x, tol, w + ".x"); near(g[1], v.y, tol, w + ".y"); near(g[2], v.z, tol, w + ".z"); }
static void str(const Value& g, const std::string& c, const std::string& w) { chk(g.asString() == c, w + "：網頁版「" + g.asString() + "」，C++「" + c + "」"); }
static void put(Aircraft& a, const Value& v) {
  a.state.pos.set(v[0].asNumber(), v[1].asNumber(), v[2].asNumber()); a.state.setHeading(v[3].asNumber(), v[4].asNumber());
  a.state.speed = v[5].asNumber(); a.state.vel.copy(a.state.fwd).multiplyScalar(a.state.speed); a.prevVel.copy(a.state.vel); a.state.throttle = 0.6;
}

int main(int argc, char** argv) {
  if (argc < 2) { std::printf("用法：weapon_parity_test <參考值資料夾>\n"); return 2; }
  const std::string dir = argv[1];
  InitSimData();
  if (!TerrainLoadBinFile("D01", dir + "/islands.bin")) { std::printf("讀不到 islands.bin\n"); return 2; }
  std::ifstream f(dir + "/weapons_golden.jsonl"); std::string line;
  if (!std::getline(f, line)) { std::printf("讀不到 weapons_golden.jsonl\n"); return 2; }
  const Value head = json::parse(line);

  MissionRoster r = defaultRoster(); r.allies.resize(1); r.allies[0].aircraft = "F-14"; r.waves.clear();
  r.settings.story = false; r.settings.freeFlight = true; r.settings.mission = "D01";
  Sim sim(r); RangeMode range(sim);
  std::vector<std::pair<Vector3, double>> smokes, booms;
  range.onExplosion = [&](const Vector3& p, double s) { booms.push_back({ p, s }); };
  range.onSmoke = [&](const Vector3& p, double s, double, double) { smokes.push_back({ p, s }); };
  for (auto* t : range.targets) sim.ground.push_back(t);
  vec(head["origin"], rangeOrigin(), 1e-6, "靶場原點");
  Aircraft& pl = *sim.player; put(pl, head["player"]);
  std::vector<Aircraft*> foes;
  for (size_t i = 0; i < head["foes"].size(); i++) {
    UnitLoadout lo; lo.slot = "e" + std::to_string(i); lo.callsign = "FOE" + std::to_string(i); lo.aircraft = head["foes"][i]["id"].asString(); lo.std = "MSL"; lo.aiStyle = "balanced"; lo.pilot = "";
    Aircraft* a = sim.make<Aircraft>(&AircraftRegistry::get(lo.aircraft), "enemy", lo);
    put(*a, head["foes"][i]["at"]); a->spawned = true; a->flares = 20; sim.aircraft.push_back(a); foes.push_back(a);
  }
  auto name = [](const Aircraft* a) { return a ? a->callsign : std::string(); };
  azr3::Random::seed(7);
  int n = 0, bad = 0;
  for (; std::getline(f, line); n++) {
    const Value g = json::parse(line); const Value& k = g["k"]; const std::string P = "第 " + std::to_string(n) + " 步 ";
    pl.input.pitch = k["p"].asNumber(); pl.input.roll = k["r"].asNumber(); pl.input.throttle = k["th"].asNumber();
    for (size_t j = 0; j < foes.size(); j++) { foes[j]->input.pitch = 0.25; foes[j]->input.roll = n < 50 ? (j ? -0.6 : 0.6) : 0; foes[j]->input.throttle = 0.6; foes[j]->cmdFlare = k["ef"].asBool(); }
    pl.cmdGun = k["gun"].asBool(); pl.cmdFire = k["fire"].asBool(); pl.cmdFlare = k["flare"].asBool();
    if (k["wpn"].asBool()) { pl.weapons->cycle(); sim.retargetForWeapon(pl); }
    if (k["tgt"].asBool()) sim.cycleTarget(pl);
    chk((pl.target != nullptr) == (g["gs"].size() > 0), P + "有沒有目標");
    if (pl.target && g["gs"].size()) {
      Vector3 lead, pip, lp; const Value& s = g["gs"];
      near(s[0], gunSolution(pl, *pl.target, lead, &pip), 1e-5, P + "砲彈飛行時間");
      near(s[1], lead.x, 0.01, P + "前置點"); near(s[2], lead.y, 0.01, P + "前置點"); near(s[3], lead.z, 0.01, P + "前置點");
      near(s[4], pip.x, 0.01, P + "準星"); near(s[5], pip.y, 0.01, P + "準星"); near(s[6], pip.z, 0.01, P + "準星");
      near(s[7], gunLeadPoint(pl, *pl.target, lp), 1e-5, P + "gunLeadPoint");
      if (k["hd"].size()) pl.state.setHeading(k["hd"][0].asNumber(), k["hd"][1].asNumber());
      if (const double aim = k["aim"].asNumber()) { pl.gunAim.target = pl.target; pl.gunAim.t = sim.time; pl.gunAim.on = aim == 1; pl.gunAim.local.set(0.02, 0.01, -1).normalize(); }
    }
    smokes.clear(); booms.clear();
    sim.step(1.0 / 60); range.update(1.0 / 60);

    str(g["next"], name(sim.peekNextTarget(pl)), P + "NEXT"); str(g["tg"], name(pl.target), P + "目標");
    near(g["sel"], pl.weapons->selected, 0, P + "選的兵裝"); near(g["fl"], pl.flares, 0, P + "熱焰彈");
    for (size_t i = 0; i < pl.weapons->slots.size(); i++) {
      const auto& s = pl.weapons->slots[i]; near(g["ammo"][i], s.ammo, 0, P + "彈藥");
      for (size_t j = 0; j < s.rails.size(); j++) near(g["rails"][i][j], s.rails[j], 1e-9, P + "裝填");
    }
    chk(g["lk"].size() == pl.weapons->locks.size(), P + "鎖定數");
    for (size_t i = 0; i < std::min(g["lk"].size(), pl.weapons->locks.size()); i++) {
      const auto& l = pl.weapons->locks[i]; str(g["lk"][i][0], name(l.target), P + "鎖定"); near(g["lk"][i][1], l.progress, 1e-9, P + "鎖定進度"); chk(g["lk"][i][2].asBool() == l.locked, P + "鎖定完成");
    }
    vec(g["p"], pl.pos(), 0.01, P + "玩家");
    for (size_t i = 0; i < foes.size(); i++) { vec(g["foe"][i], foes[i]->pos(), 0.01, P + "敵機"); near(g["foe"][i][3], foes[i]->hp, 1e-6, P + "敵機耐久"); chk((g["foe"][i][4].asNumber() != 0) == foes[i]->alive, P + "敵機存活"); }
    chk(g["ms"].size() == sim.missiles.size(), P + "飛彈數");
    for (size_t i = 0; i < std::min(g["ms"].size(), sim.missiles.size()); i++) { const Missile& m = *sim.missiles[i]; const Value& q = g["ms"][i]; vec(q, m.pos, 0.01, P + "飛彈"); near(q[3], m.speed, 0.01, P + "飛彈速度"); str(q[4], name(m.target), P + "飛彈目標"); str(q[5], m.outcome, P + "飛彈狀態"); }
    near(g["nb"], double(sim.bullets.size()), 0, P + "砲彈數"); if (g["b"].size() && !sim.bullets.empty()) vec(g["b"], sim.bullets.back().pos, 0.01, P + "砲彈");
    near(g["nf"], double(sim.flares.size()), 0, P + "熱焰彈數");
    std::string a, b; for (size_t i = 0; i < g["ev"].size(); i++) { const Value& e = g["ev"][i]; a += e[0].asString() + "/" + json::numberToString(e[1].asNumber()) + "/" + e[2].asString() + "/" + e[3].asString() + " "; }
    for (const auto& e : sim.events) if (e.type != "music") b += e.type + "/" + json::numberToString(e.size.value_or(0)) + "/" + e.part + "/" + e.reason + " ";
    // 網頁版這一場把 story.update 換成空的（見 export-weapons.ts），C++ 的導演照常跑，開場會多一筆 music
    chk(a == b, P + "事件：網頁版 " + a + "｜C++ " + b);
    sim.events.clear();
    for (size_t i = 0; i < 5; i++) { const auto& t = *range.targets[i]; near(g["hits"][i], t.hits, 0, P + "標靶命中"); near(g["down"][i], t.downT, 1e-9, P + "倒下秒數"); near(g["ang"][i], t.angle, 1e-9, P + "倒下角度"); }
    chk(g["smokes"].size() == smokes.size(), P + "煙"); for (size_t i = 0; i < std::min(g["smokes"].size(), smokes.size()); i++) { vec(g["smokes"][i], smokes[i].first, 1e-6, P + "煙"); near(g["smokes"][i][3], smokes[i].second, 1e-9, P + "煙大小"); }
    chk(g["booms"].size() == booms.size(), P + "標靶爆炸"); for (size_t i = 0; i < std::min(g["booms"].size(), booms.size()); i++) { vec(g["booms"][i], booms[i].first, 1e-6, P + "標靶爆炸"); near(g["booms"][i][3], booms[i].second, 1e-9, P + "標靶爆炸大小"); }
    if (g_fail && ++bad > 3) { std::printf("  （後面不再比）\n"); n++; break; }
  }
  std::printf("武器與打靶場：%d 步，比對 %d 個值，不符 %d；位置最大差 %.2e m\n標靶命中 %d；機砲 %g 發中 %g；飛彈 %g 枚中 %g\n結果：%s\n", n, g_checked, g_fail, g_worst, range.totalHits, pl.stats.gunFired, pl.stats.gunHits, pl.stats.mslFired, pl.stats.mslHits, g_fail || !n ? "失敗" : "全部通過");
  return g_fail || !n ? 1 : 0;
}
