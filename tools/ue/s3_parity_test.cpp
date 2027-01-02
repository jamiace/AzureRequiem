// UE5 移植：第三關 Hastur 的逐步比對（網頁版 s3_golden.*.jsonl vs C++ 的 HasturDirector、AzrSimS3、AzrDestruct、AzrM3Geo）。場景見 tools/ue/export-s3.ts
// 用法：s3_parity_test <參考值資料夾> <repo 根目錄> [第幾份]
#include "../../ue/Source/AzureRequiem/Sim/AzrAIController.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrDestruct.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrM3Geo.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrPortals.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrSim.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrTerrain.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>

using namespace azr;
using namespace azr::sim;
using json::Value;

static int g_bad = 0, g_fail = 0, g_checked = 0; static double g_worst = 0;
static void chk(bool ok, const std::string& what) { g_checked++; if (!ok) { if (g_fail < 25) std::printf("  不符 %s\n", what.c_str()); g_fail++; } }
static void near(const Value& g, double c, double tol, const std::string& what) { const double d = std::fabs(g.asNumber() - c); g_worst = std::max(g_worst, d); chk(d <= tol, what + "：網頁版 " + std::to_string(g.asNumber()) + "，C++ " + std::to_string(c)); }
static void str(const Value& g, const std::string& c, const std::string& w) { chk(g.asString() == c, w + "：網頁版「" + g.asString() + "」，C++「" + c + "」"); }
static std::string name(const Aircraft* a) { return a ? a->callsign : std::string(); }
/** JS 的 toFixed：剛好在正中間（例如 .28125 取四位）往絕對值大的進位；printf 是取偶數 */
static std::string fix(double v, int n) {
  char q[400]; std::snprintf(q, sizeof q, "%.60f", v); const char* d = std::strchr(q, '.') + 1 + n;
  if (*d == '5' && std::strspn(d + 1, "0") == std::strlen(d + 1)) v = std::nextafter(v, v < 0 ? -1e300 : 1e300);
  std::snprintf(q, sizeof q, "%.*f", n, v); return q;
}
static const char* yes(bool b) { return b ? "true" : "false"; }

static std::string v3(const std::optional<Vector3>& v) { return v ? fix(v->x, 4) + " " + fix(v->y, 4) + " " + fix(v->z, 4) : std::string(); }
static std::string n6(const std::optional<double>& v) { return fix(v.value_or(0), 6); }

#include "rec_digest.h"


/** export-s3.ts 的 __s3Height：合成的地形 */
static double hill(double x, double z, double cx, double cz, double R, double H) { const double u = 1 - ((x - cx) * (x - cx) + (z - cz) * (z - cz)) / (R * R); return u > 0 ? H * u * u : 0; }
static double s3Height(double x, double z) { return std::max({ std::min(37.0, std::max(-60.0, (0.6 * x + 0.8 * z - 9000) / 60)), hill(x, z, 400, 13000, 3500, 1100), hill(x, z, 23000, 21000, 3000, 520) }); }
/** 槽 → 建築編號；地標 -1 */
static int bld(int s) { if (s < 0) return -9; const DestructState& D = DESTRUCT(); const auto* q = D.slotAt(s); return q && q->b >= 0 ? q->b : -1; }

int main(int argc, char** argv) {
  if (argc < 3) { std::printf("用法：s3_parity_test <參考值資料夾> <repo 根目錄> [第幾份]\n"); return 2; }
  const std::string dir = argv[1], root = argv[2], part = argc > 3 ? argv[3] : "0";
  InitSimData();
  MissionStore::load(root + "/data/mission-script.json", root + "/data/radio-lines.json");
  setTerrainMap("D03"); TERRAIN().height = s3Height;
  {
    std::ifstream cf(dir + "/s3_city.json"); std::string t((std::istreambuf_iterator<char>(cf)), {}); const Value v = json::parse(t); std::vector<CityBuilding> list;
    for (size_t k = 0; k < v.size(); k++) { CityBuilding b; for (size_t q = 0; q < v[k]["p"].size(); q++) b.pts.push_back(float(v[k]["p"][q].asNumber())); b.base = float(v[k]["b"].asNumber()); b.h = float(v[k]["h"].asNumber()); b.id = int(k); b.fixed = v[k]["f"].asBool(); list.push_back(std::move(b)); }
    if (list.empty()) { std::printf("讀不到 s3_city.json\n"); return 2; }
    DESTRUCT().setCity(std::move(list));
  }
  TERRAIN_EXTRA().fn = [](double x, double z) { return DESTRUCT().cityTop(x, z); };
  TERRAIN_EXTRA().fn3 = [](double x, double, double z) { return DESTRUCT().cityTop(x, z); };
  TERRAIN_EXTRA().fnStatic = [](double x, double z) { return DESTRUCT().cityTop(x, z, true); };
  std::ifstream f(dir + "/s3_golden." + part + ".jsonl"); std::string line;
  std::unique_ptr<Sim> sim; Value c; int i = 0, total = 0, cases = 0, scenes = 0; bool skip = false;
  struct Pend { double at; std::function<void()> f; }; std::vector<Pend> pend;
  while (std::getline(f, line)) {
    const Value g = json::parse(line);
    if (g["geo"].size()) {      // 隧道、會議中心、地面警告（沒有時間的部分）
      const Value& L = g["geo"];
      for (size_t k = 0; k < L.size(); k++) {
        const Value& q = L[k]; const double x = q[0].asNumber(), y = q[1].asNumber(), z = q[2].asNumber(); const std::string W = "幾何第 " + std::to_string(k) + " 點 ";
        near(q[6], terrainHeightAt(x, y, z), 1e-6, W + "碰撞高"); near(q[7], terrainHeight(x, z), 1e-6, W + "地表高");
        near(q[8], groundDanger({ x, y, z }, { q[3].asNumber(), q[4].asNumber(), q[5].asNumber() }) ? 1 : 0, 0, W + "拉起警告"); near(q[9], std::max(-1e9, m3CenterTop(x, z, 37)), 1e-6, W + "會議中心高");
      }
      std::printf("隧道、會議中心、地面警告：%zu 點，不符 %d\n", L.size(), g_fail); g_bad += g_fail; g_fail = 0; continue;
    }
    if (g["grade"].size()) {      // 觀音山隧道洞口的山坡
      const Value& L = g["grade"];
      for (size_t k = 0; k < L.size(); k++) {
        const Value& q = L[k]; const std::string W = "洞口第 " + std::to_string(k) + " 點 ";
        near(q[3], portalGrade(q[0].asNumber(), q[1].asNumber(), q[2].asNumber()), 1e-6, W + "山坡高"); near(q[5], portalArch(q[4].asNumber()), 1e-9, W + "拱高"); near(q[9], abovePortal(int(q[6].asNumber()), q[7].asNumber(), 5000, q[8].asNumber()), 1e-6, W + "坡面");
      }
      std::printf("洞口的山坡、圓拱：%zu 點，不符 %d\n", L.size(), g_fail); g_bad += g_fail; g_fail = 0; continue;
    }
    if (g["case"].size()) {
      c = g["case"]; i = 0; cases++; skip = false; pend.clear();
      const uint32_t seed = uint32_t(c["seed"].asNumber());
      MissionRoster r = defaultRoster(); r.settings.mission = "D03"; r.settings.difficulty = c["difficulty"].asString(); r.settings.d03Mission = !c["preview"].asBool(); r.settings.freeFlight = c["free"].asBool(); r.allies[0].aircraft = "F-14";
      if (c["sp"].size()) { r.allies[0].sp1 = c["sp"][0].asString(); r.allies[0].sp2 = c["sp"][1].asString(); }
      azr3::Random::seed(seed); sim = std::make_unique<Sim>(r); sim->godMode = c["god"].asBool(); azr3::Random::seed(seed + 1000);
      if (c["fly"].asString() == "auto") sim->player->ai = std::make_unique<AIController>(sim->player, sim.get(), 0, true);
      const auto& gs = sim->ground; chk(g["ids"].size() == gs.size(), "地面單位數：網頁版 " + std::to_string(g["ids"].size()) + "，C++ " + std::to_string(gs.size()));
      for (size_t k = 0; k < std::min(g["ids"].size(), gs.size()); k++) {
        const Aircraft& x = *gs[k]; const GroundUnit* u = gs[k]->asGround(); const Value& q = g["ids"][k]; const std::string W = c["name"].asString() + " 地面單位 " + std::to_string(k) + " ";
        str(q[0], x.callsign, W + "呼號"); str(q[1], u->kind, W + "種類"); near(q[2], x.pos().x, 1e-6, W + "東"); near(q[3], x.pos().y, 1e-6, W + "高"); near(q[4], x.pos().z, 1e-6, W + "南"); near(q[5], u->yaw, 1e-9, W + "朝向"); near(q[6], x.maxHp, 1e-9, W + "耐久");
      }
      continue;
    }
    if (skip) continue;
    if (!g["rec"].isNull()) { recDigest(g["rec"], sim->rec, c["name"].asString() + " 重播 "); continue; }
    Aircraft& pl = *sim->player; HasturDirector* m3 = sim->m3.get(); const std::string P = c["name"].asString() + " 第 " + std::to_string(i) + " 步 ";
    if (c["fly"].asString() != "auto") { pl.input.pitch = 0; pl.input.roll = 0; pl.input.throttle = 0.7; pl.input.highG = false; pl.cmdFire = i % 90 == 0; pl.cmdGun = i % 360 > 180; pl.cmdFlare = !pl.incoming.empty() && i % 45 == 0; }
    if (c["sp"].size() && i % 240 == 100) pl.weapons->cycle();
    const Value& act = g["act"];
    if (!act["stage"].isNull() && m3) m3->debugPhase(act["stage"].asString());
    if (act["put"].size()) { const Value& p = act["put"]; pl.state.pos.set(p[0].asNumber(), p[1].asNumber(), p[2].asNumber()); pl.state.setHeading(p[3].asNumber(), p[4].asNumber()); pl.state.speed = p[5].asNumber(); pl.state.vel.copy(pl.state.fwd).multiplyScalar(p[5].asNumber()); }
    for (size_t k = 0; k < act["hit"].size(); k++) { const Value& h = act["hit"][k]; const size_t u = size_t(h[1].asNumber()); sim->damage(h[0].asNumber() ? *sim->ground[u] : *sim->aircraft[u], h[2].asNumber(), sim->aircraft[size_t(h[3].asNumber())], h[4].asString()); }
    if (act["boom"].size()) { const Value& p = act["boom"]; SimEvent e = SimEvent::of("explosion"); e.pos = Vector3(p[0].asNumber(), p[1].asNumber(), p[2].asNumber()); e.size = 1 + (i / 60) % 3; sim->emit(std::move(e)); }
    if (act["nuke"].size()) { const Value& p = act["nuke"]; sim->nukeStrike(Vector3(p[0].asNumber(), p[1].asNumber(), p[2].asNumber()), pl, *WEAPONS("NUKE")); }
    sim->step(1.0 / 60);
    for (size_t k = 0; k < pend.size(); k++) if (sim->time >= pend[k].at) { const auto fn = pend[k].f; pend.erase(pend.begin() + long(k--)); fn(); }
    std::vector<std::string> b;
    for (size_t k = 0; k < sim->events.size(); k++) {
      const SimEvent e = sim->events[k]; std::string x;
      if (e.type == "scene") {
        scenes++; const double at = sim->time + e.delay.value_or(0);
        if (!e.ids.empty() && e.start) pend.push_back({ at, e.start });
        if (e.done) pend.push_back({ at + double(e.ids.size()) * 1.5, e.done });
        for (size_t q = 0; q < e.ids.size(); q++) x += (q ? "+" : "") + e.ids[q];
        x += "," + (e.pr ? json::numberToString(*e.pr) : std::string()) + ","; bool first = true; for (auto& n : e.names) { x += (first ? "" : "+") + n.first + "=" + n.second; first = false; }
        x += "," + fix(e.delay.value_or(0), 3) + "," + yes(e.force) + "," + yes(e.clear) + "," + yes(e.cut) + "," + yes(e.keep) + "," + yes(e.purge) + "," + yes(e.jump) + "," + yes(e.glitch) + "," + (e.okFn ? yes(e.okFn()) : "-") + "," + yes(bool(e.done));
      } else x = std::to_string(e.cue) + "," + e.en + "," + e.zh + "," + std::to_string(e.wave) + "," + std::to_string(e.count) + "," + std::to_string(bld(e.slot)) + "," + yes(e.last) + "," + e.phase + "," + yes(e.on) + "," + yes(e.sea) + "," + yes(e.type == "explosion" && e.isMissile) + "," + yes(e.noBlast) + ","
        + n6(e.r) + " " + n6(e.sec) + " " + n6(e.dur) + " " + n6(e.amt) + " " + n6(e.side) + " " + n6(e.mpbm) + " " + n6(e.fade) + "," + v3(e.pos) + "," + (e.dirName.empty() ? v3(e.dir) : e.dirName) + "," + v3(e.origin);
      const Aircraft* w = e.target ? e.target : e.victim ? e.victim : e.ac ? e.ac : e.aircraft ? e.aircraft : e.owner;
      b.push_back(e.type + "/" + name(w) + "/" + (e.type == "result" ? e.name : !e.reason.empty() ? e.reason : e.cause) + "/" + fix(e.amount ? *e.amount : e.size.value_or(0), 6) + "/" + x);
    }
    sim->events.clear();
    const Value& ev = g["ev"]; chk(ev.size() == b.size(), P + "事件數：網頁版 " + std::to_string(ev.size()) + "，C++ " + std::to_string(b.size()));
    for (size_t k = 0; k < std::max(ev.size(), b.size()); k++) chk(k < ev.size() && k < b.size() && ev[k].asString() == b[k], P + "事件：網頁版 " + (k < ev.size() ? ev[k].asString() : "（沒有）") + "｜C++ " + (k < b.size() ? b[k] : "（沒有）"));
    if (g["n"].size()) {
      double ms = 0, bs = 0; for (auto* m : sim->missiles) ms = ms + m->pos.x + m->pos.y + m->pos.z; for (auto& m : sim->bullets) bs = bs + m.pos.x + m.pos.y + m.pos.z;
      const double v[] = { double(sim->wave), sim->score, double(sim->missiles.size()), double(sim->bullets.size()), double(sim->flares.size()), ms, bs };
      const char* t[] = { "波次", "分數", "飛彈數", "砲彈數", "熱焰彈數", "飛彈位置", "砲彈位置" };
      for (size_t k = 0; k < 7; k++) near(g["n"][k], v[k], k < 5 ? 0 : 1e-5, P + t[k]);
      chk((g["s"].size() > 0) == bool(m3), P + "有沒有任務");
      if (m3 && g["s"].size()) {
        const Value& s = g["s"]; const HasturDirector& M = *m3;
        str(s[0], M.phase, P + "段落"); str(s[1], M.flyMode(), P + "Hastur 飛法"); str(s[2], M.ys ? M.ys->target : "", P + "Yellow Sigh 目標"); str(s[3], M.marker ? M.marker->label : "", P + "標記");
        str(s[4], sim->result, P + "結果"); str(s[5], sim->resultReason, P + "結果原因"); str(s[6], M.log.empty() ? "" : M.log.back().id, P + "最後一筆紀錄");
        std::string fl; for (bool q : { M.identified, M.playerInTunnel, M.chaseRule() }) fl += q ? '1' : '0'; str(s[7], fl, P + "旗標（識別、玩家在隧道、追擊規則）");
        double fs = 0; for (auto& p : M.fakes) fs += p.x + p.y + p.z;
        const double u[] = { double(M.music), double(M.abilityStage), M.hasturFrac(), M.centerFrac(), M.ysLeft(), M.ysFlash, double(M.ysCount), M.evac, M.barK, M.fx.hud, M.fx.radar, M.fx.gauge, M.fx.audio, M.fx.visual, M.fx.blind, M.fx.blindWarn, M.fx.sensor, M.gaugeOff.spd, M.gaugeOff.alt, M.pulseUntil, M.radioLoss, M.deaf, M.deafMuffle, double(M.ffCount), M.lostT, double(M.fakes.size()), fs, M.laser ? M.laser->until : -1, M.laser ? M.laser->e.x : 0, double(M.log.size()), pl.weapons->lockMul, double(pl.tunBore), pl.invulUntil };
        const char* y[] = { "配樂", "能力段", "Hastur 耐久", "會議中心耐久", "YS 剩餘", "YS 閃光", "YS 次數", "撤離", "血條", "干擾 HUD", "干擾雷達", "干擾儀表", "干擾聽覺", "干擾視覺", "致盲", "致盲預警", "感測器", "假速度", "假高度", "脈衝", "無線電", "失聰", "悶聲", "誤擊次數", "跟丟秒數", "假目標數", "假目標位置", "雷射到", "雷射終點", "紀錄數", "鎖定倍率", "隧道管號", "無敵到" };
        for (size_t k = 0; k < 33; k++) near(g["q"][k], u[k], 1e-6, P + "任務 " + y[k]);
      }
      chk(g["a"].size() == sim->aircraft.size(), P + "飛機數");
      for (size_t j = 0; j < std::min(g["a"].size(), sim->aircraft.size()); j++) {
        const Aircraft& x = *sim->aircraft[j]; const Value& q = g["a"][j]; const std::string W = P + x.callsign + " ";
        const double z[] = { x.pos().x, x.pos().y, x.pos().z, x.state.speed, x.hp, x.input.pitch, x.input.roll, x.input.throttle };
        const char* zy[] = { "東", "高", "南", "速度", "耐久", "俯仰", "滾轉", "油門" }; for (size_t k = 0; k < 8; k++) near(q[k], z[k], 1e-6, W + zy[k]);
        str(q[8], name(x.target), W + "目標"); str(q[9], x.ai ? x.ai->state : "", W + "狀態"); str(q[10], x.ai ? x.ai->note : "", W + "動作"); near(q[11], x.alive ? 1 : 0, 0, W + "活著");
      }
    }
    if (g["g"].size()) {
      chk(g["g"].size() == sim->ground.size(), P + "地面單位數");
      for (size_t j = 0; j < std::min(g["g"].size(), sim->ground.size()); j++) {
        const Aircraft& x = *sim->ground[j]; const GroundUnit& u = *sim->ground[j]->asGround(); const Value& q = g["g"][j]; const std::string W = P + x.callsign + " #" + std::to_string(j) + " ";
        const double z[] = { x.pos().x + x.pos().y + x.pos().z, x.hp, u.yaw, u.pitch, double((x.alive ? 1 : 0) + (x.spawned ? 2 : 0) + (x.ysTrueAlly ? 4 : 0)) };
        const char* y[] = { "位置", "耐久", "朝向", "仰角", "狀態（1 活、2 出現、4 被控制）" }; for (size_t k = 0; k < 5; k++) near(q[k], z[k], 1e-6, W + y[k]);
        str(q[5], x.faction.substr(0, 1) + name(x.target), W + "陣營與目標");
      }
      const DestructState& D = DESTRUCT(); double k = 0, hp = 0; int down = 0;
      for (size_t j = 0; j < D.city().size(); j++) { const auto* s = D.slotAt(D.citySlot(int(j))); if (!s) continue; k += double(s->k); hp += double(s->hp); if (s->t0 >= 0) down++; }
      const auto* cs = D.slotAt(sim->centerSlot); const double u[] = { cs ? double(cs->k) : -1, cs ? double(cs->hp) : -1, k, hp, double(down) };
      const char* y[] = { "會議中心倒塌", "會議中心建築耐久", "城市倒塌總和", "城市耐久總和", "倒塌棟數" }; for (size_t q = 0; q < 5; q++) near(g["d"][q], u[q], q == 3 ? 1e-3 : 1e-6, P + y[q]);
    }
    i++; total++;
    if (g_fail) { std::printf("  （%s：第 %d 步起不符，這一場後面不再比）\n", c["name"].asString().c_str(), i); skip = true; g_bad += g_fail; g_fail = 0; }
  }
  std::printf("第三關 Hastur（第 %s 份）：%d 場、%d 步、%d 組台詞，比對 %d 個值，不符 %d；數值最大差 %.2e\n結果：%s\n", part.c_str(), cases, total, scenes, g_checked, g_bad, g_worst, g_bad || !total ? "失敗" : "全部通過");
  return g_bad || !total ? 1 : 0;
}
