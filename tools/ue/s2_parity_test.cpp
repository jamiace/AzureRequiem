// UE5 移植：第二關 ANZU 的逐步比對（網頁版 s2_golden.jsonl vs C++ 的 StingrayDirector、AzrSimS2、AzrAIStage2）。場景見 tools/ue/export-s2.ts
// 用法：s2_parity_test <參考值資料夾> <repo 根目錄>
#include "../../ue/Source/AzureRequiem/Sim/AzrAIController.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrSim.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrTerrain.h"
#include <cmath>
#include <cstdio>
#include <fstream>

using namespace azr;
using namespace azr::sim;
using json::Value;

static int g_bad = 0, g_fail = 0, g_checked = 0; static double g_worst = 0;
static void chk(bool ok, const std::string& what) { g_checked++; if (!ok) { if (g_fail < 25) std::printf("  不符 %s\n", what.c_str()); g_fail++; } }
static void near(const Value& g, double c, double tol, const std::string& what) { const double d = std::fabs(g.asNumber() - c); g_worst = std::max(g_worst, d); chk(d <= tol, what + "：網頁版 " + std::to_string(g.asNumber()) + "，C++ " + std::to_string(c)); }
static void str(const Value& g, const std::string& c, const std::string& w) { chk(g.asString() == c, w + "：網頁版「" + g.asString() + "」，C++「" + c + "」"); }
static std::string name(const Aircraft* a) { return a ? a->callsign : std::string(); }
static std::string fix(double v, int n) { char q[64]; std::snprintf(q, sizeof q, "%.*f", n, v); return q; }
static const char* yes(bool b) { return b ? "true" : "false"; }

static std::string v3(const std::optional<Vector3>& v) { return v ? fix(v->x, 4) + " " + fix(v->y, 4) + " " + fix(v->z, 4) : std::string(); }
static std::string n6(const std::optional<double>& v) { return fix(v.value_or(0), 6); }
static std::string base(const std::string& id) { return id.substr(0, id.find('#')); }
static std::optional<std::string> opt(const Value& v) { return v.isNull() ? std::nullopt : std::optional<std::string>(v.asString()); }

#include "rec_digest.h"

int main(int argc, char** argv) {
  if (argc < 3) { std::printf("用法：s2_parity_test <參考值資料夾> <repo 根目錄>\n"); return 2; }
  const std::string dir = argv[1], root = argv[2];
  InitSimData();
  MissionStore::load(root + "/data/mission-script.json", root + "/data/radio-lines.json");
  if (!TerrainLoadBinFile("D02", dir + "/islands_d02.bin")) { std::printf("讀不到 islands_d02.bin\n"); return 2; }
  std::ifstream f(dir + "/s2_golden.jsonl"); std::string line;
  std::unique_ptr<Sim> sim; Value c; int i = 0, total = 0, cases = 0, scenes = 0; bool skip = false; double out = -1;
  struct Pend { double at; std::function<void()> f; }; std::vector<Pend> pend;
  while (std::getline(f, line)) {
    const Value g = json::parse(line);
    if (g["case"].size()) {
      c = g["case"]; i = 0; cases++; skip = false; pend.clear(); out = -1;
      const uint32_t seed = uint32_t(c["seed"].asNumber());
      MissionRoster r = defaultRoster(); r.settings.mission = "D02"; r.settings.difficulty = c["difficulty"].asString(); r.settings.altitude = jsRound(15000 * 0.3048); r.waves = mission2Waves(); r.allies[0].aircraft = "F-14";
      if (c["sp"].size()) { r.allies[0].sp1 = c["sp"][0].asString(); r.allies[0].sp2 = c["sp"][1].asString(); }
      azr3::Random::seed(seed); sim = std::make_unique<Sim>(r); sim->godMode = c["god"].asBool(); azr3::Random::seed(seed + 1000);
      if (c["auto"].asBool()) sim->player->ai = std::make_unique<AIController>(sim->player, sim.get(), 0, true);
      const auto& ps = sim->s2->parts; chk(g["ids"].size() == ps.size(), "部件數");
      for (size_t k = 0; k < std::min(g["ids"].size(), ps.size()); k++) {
        const BossPart& x = *ps[k]; const Value& q = g["ids"][k]; const std::string W = c["name"].asString() + " 部件 " + std::to_string(k) + " ";
        near(q[0], x.id, 0, W + "編號"); str(q[1], x.part, W + "種類"); str(q[2], x.node, W + "節點"); near(q[3], x.pos().x, 1e-6, W + "東"); near(q[4], x.pos().y, 1e-6, W + "高"); near(q[5], x.pos().z, 1e-6, W + "南"); near(q[6], x.radius(), 1e-9, W + "半徑"); near(q[7], x.maxHp, 1e-9, W + "耐久");
      }
      continue;
    }
    if (skip) continue;
    if (!g["rec"].isNull()) { recDigest(g["rec"], sim->rec, c["name"].asString() + " 重播 "); continue; }
    Aircraft& pl = *sim->player; StingrayDirector& s2 = *sim->s2; const std::string P = c["name"].asString() + " 第 " + std::to_string(i) + " 步 ";
    if (!c["auto"].asBool()) { pl.input.pitch = 0; pl.input.roll = 0; pl.input.throttle = 0.7; pl.input.highG = false; pl.cmdFire = i % 90 == 0; pl.cmdGun = i % 360 > 180; pl.cmdFlare = !pl.incoming.empty() && i % 45 == 0; }
    const Value& act = g["act"];
    if (!act["stage"].isNull()) s2.debugStage(act["stage"].isString() ? act["stage"].asString() : json::numberToString(act["stage"].asNumber()));
    if (act["dry"].truthy()) for (auto& sl : pl.weapons->slots) sl.ammo = 0;
    if (act["hit"].size()) { const Value& h = act["hit"]; sim->damage(*s2.parts[size_t(h[0].asNumber())], h[1].asNumber(), sim->aircraft[size_t(h[2].asNumber())], "MSL"); }
    if (act["nuke"].size()) { const Value& p = act["nuke"]; sim->nukeStrike(Vector3(p[0].asNumber(), p[1].asNumber(), p[2].asNumber()), pl, *WEAPONS("NUKE")); }
    if (act["put"].size()) { const Value& p = act["put"]; pl.state.pos.set(p[0].asNumber(), p[1].asNumber(), p[2].asNumber()); pl.state.setHeading(p[3].asNumber()); pl.state.speed = p[4].asNumber(); pl.state.vel.copy(pl.state.fwd).multiplyScalar(p[4].asNumber()); }
    sim->step(1.0 / 60);
    if (sim->resupply && out < 0) out = sim->time + 3;
    if (out >= 0 && sim->time >= out) { out = -1; chk(act["supply"].size() == 2, P + "補給的時間"); s2.resupplyDone(opt(act["supply"][0]), opt(act["supply"][1])); }
    for (size_t k = 0; k < pend.size(); k++) if (sim->time >= pend[k].at) { const auto fn = pend[k].f; pend.erase(pend.begin() + long(k--)); fn(); }
    std::vector<std::string> b;
    for (size_t k = 0; k < sim->events.size(); k++) {
      const SimEvent e = sim->events[k]; std::string x;
      if (e.type == "scene") {
        scenes++; const double at = sim->time + e.delay.value_or(0);
        if (!e.ids.empty() && e.start) pend.push_back({ at, e.start });
        if (e.lineDone) for (size_t q = 0; q < e.ids.size(); q++) if (e.lineDone->count(base(e.ids[q]))) { const auto* m = e.lineDone; const std::string id = base(e.ids[q]); pend.push_back({ at + double(q + 1) * 1.5, [m, id] { const auto it = m->find(id); if (it != m->end()) { const auto fn = it->second; fn(); } } }); }
        if (e.done) pend.push_back({ at + double(e.ids.size()) * 1.5, e.done });
        for (size_t q = 0; q < e.ids.size(); q++) x += (q ? "+" : "") + e.ids[q];
        x += "," + (e.pr ? json::numberToString(*e.pr) : std::string()) + ","; bool first = true; for (auto& n : e.names) { x += (first ? "" : "+") + n.first + "=" + n.second; first = false; }
        x += "," + fix(e.delay.value_or(0), 3) + "," + yes(e.force) + "," + yes(e.clear) + "," + yes(e.cut) + "," + yes(e.keep) + "," + yes(e.purge) + "," + yes(e.jump) + "," + (e.okFn ? yes(e.okFn()) : "-") + "," + yes(bool(e.done));
      } else x = std::to_string(e.cue) + "," + e.en + "," + e.zh + "," + std::to_string(e.wave) + "," + std::to_string(e.count) + "," + yes(e.last) + "," + e.phase + "," + yes(e.on) + "," + yes(e.sea) + "," + yes(e.hold) + "," + yes(e.anzu) + "," + yes(e.blue) + ","
        + n6(e.r) + " " + n6(e.sec) + " " + n6(e.dur) + " " + n6(e.amt) + " " + n6(e.side) + " " + n6(e.mpbm) + " " + n6(e.fade) + "," + v3(e.pos) + "," + (e.dirName.empty() ? v3(e.dir) : e.dirName) + "," + v3(e.origin) + "," + (e.partUnit ? e.partUnit->node : std::string());
      const Aircraft* w = e.target ? e.target : e.victim ? e.victim : e.ac ? e.ac : e.aircraft ? e.aircraft : e.owner;
      b.push_back(e.type + "/" + name(w) + "/" + (e.type == "result" ? e.name : !e.reason.empty() ? e.reason : e.cause) + "/" + fix(e.amount ? *e.amount : e.size.value_or(0), 6) + "/" + x);
    }
    sim->events.clear();
    const Value& ev = g["ev"]; chk(ev.size() == b.size(), P + "事件數：網頁版 " + std::to_string(ev.size()) + "，C++ " + std::to_string(b.size()));
    for (size_t k = 0; k < std::max(ev.size(), b.size()); k++) chk(k < ev.size() && k < b.size() && ev[k].asString() == b[k], P + "事件：網頁版 " + (k < ev.size() ? ev[k].asString() : "（沒有）") + "｜C++ " + (k < b.size() ? b[k] : "（沒有）"));
    if (g["n"].size()) {
      double ms = 0, bs = 0; for (auto* m : sim->missiles) ms += m->pos.x + m->pos.y + m->pos.z; for (auto& m : sim->bullets) bs += m.pos.x + m.pos.y + m.pos.z;
      const double v[] = { double(sim->wave), sim->score, double(sim->missiles.size()), double(sim->bullets.size()), double(sim->flares.size()), double(s2.music), double(s2.phase), double(s2.intercepts), double(s2.coolingCount()), double(s2.uavsAlive()), double(s2.ripples.size()), double(s2.shadows.size()), double(s2.lasers.size()), double(s2.ghosts.size()), double(s2.jam.count), double(s2.beam.shots), double(s2.probeShots), ms, bs };
      const char* t[] = { "波次", "分數", "飛彈數", "砲彈數", "熱焰彈數", "配樂", "階段", "攔截數", "冷卻數", "無人機數", "波紋", "影子", "雷射", "假目標", "干擾次數", "光束次數", "試射數", "飛彈位置", "砲彈位置" };
      for (size_t k = 0; k < 19; k++) near(g["n"][k], v[k], k < 17 ? 0 : 1e-5, P + t[k]);
      const auto& cn = sim->cine(); const Value& s = g["s"]; const auto& B = s2.beam;
      str(s[0], s2.stage, P + "段落"); str(s[1], s2.sub, P + "小段"); str(s[2], s2.seq, P + "匿蹤次序"); str(s[3], cn ? cn->name + "|" + cn->title : std::string(), P + "演出");
      std::string fl; for (bool q : { s2.cloaked, s2.revealed, s2.sinking, s2.hpZero, s2.partsLive, s2.jam.on, B.firing, B.dirLocked, s2.partsLocked(), s2.attackable(), s2.repairing(), s2.crashCameraActive(), s2.p3NoBox, sim->resupply }) fl += q ? '1' : '0';
      str(s[4], fl, P + "旗標（匿蹤、現形、下沉、歸零、部件、干擾、發射、定向、鎖部件、可打、修復、墜機鏡頭、無框、補給）");
      const double u[] = { s2.pos.x, s2.pos.y, s2.pos.z, s2.quat.x, s2.quat.y, s2.quat.z, s2.quat.w, s2.vel.x, s2.vel.y, s2.vel.z, s2.cloakK, s2.distKm, s2.countdown.value_or(-1), B.charge, B.t, B.origin.x, B.origin.y, B.origin.z, B.dir.x, B.dir.y, B.dir.z, s2.barK(), s2.confirmK(), s2.endT, s2.crashT };
      const char* y[] = { "東", "高", "南", "姿態x", "姿態y", "姿態z", "姿態w", "速度x", "速度y", "速度z", "迷彩", "距離", "倒數", "充能", "光束時間", "光束起點x", "光束起點y", "光束起點z", "光束方向x", "光束方向y", "光束方向z", "血條", "分析", "結束時刻", "墜毀時刻" };
      for (size_t k = 0; k < 25; k++) near(g["q"][k], u[k], 1e-6, P + "ANZU " + y[k]);
      chk(g["a"].size() == sim->aircraft.size(), P + "飛機數");
      for (size_t j = 0; j < std::min(g["a"].size(), sim->aircraft.size()); j++) {
        const Aircraft& x = *sim->aircraft[j]; const Value& q = g["a"][j]; const std::string W = P + x.callsign + " ";
        const double z[] = { x.pos().x, x.pos().y, x.pos().z, x.state.speed, x.hp, x.cloakT, x.input.pitch, x.input.roll, x.input.throttle };
        const char* zy[] = { "東", "高", "南", "速度", "耐久", "匿蹤", "俯仰", "滾轉", "油門" }; for (size_t k = 0; k < 9; k++) near(q[k], z[k], 1e-6, W + zy[k]);
        str(q[9], name(x.target), W + "目標"); str(q[10], x.ai ? x.ai->state : "", W + "狀態"); str(q[11], x.ai ? x.ai->note : "", W + "動作"); near(q[12], x.alive ? 1 : 0, 0, W + "活著");
      }
    }
    for (size_t j = 0; j < std::min(g["g"].size(), s2.parts.size()); j++) {
      const BossPart& x = *s2.parts[j]; const Value& q = g["g"][j]; const std::string W = P + x.callsign + " " + x.node + " ";
      const double u[] = { x.pos().x, x.pos().y, x.pos().z, x.hp, x.icd, x.yaw, x.pitch, x.laserT, double((x.alive ? 1 : 0) + (x.spawned ? 2 : 0) + (x.hidden ? 4 : 0) + (x.laserOn ? 8 : 0)) };
      const char* y[] = { "東", "高", "南", "耐久", "冷卻", "朝向", "仰角", "雷射", "狀態（1 活、2 出現、4 藏、8 雷射）" };
      for (size_t k = 0; k < 9; k++) near(q[k], u[k], 1e-6, W + y[k]);
    }
    i++; total++;
    if (g_fail) { std::printf("  （%s：第 %d 步起不符，這一場後面不再比）\n", c["name"].asString().c_str(), i); skip = true; g_bad += g_fail; g_fail = 0; }
  }
  std::printf("第二關 ANZU：%d 場、%d 步、%d 組台詞，比對 %d 個值，不符 %d；數值最大差 %.2e\n結果：%s\n", cases, total, scenes, g_checked, g_bad, g_worst, g_bad || !total ? "失敗" : "全部通過");
  return g_bad || !total ? 1 : 0;
}
