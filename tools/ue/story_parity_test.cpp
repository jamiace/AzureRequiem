// UE5 移植：第一關劇情的逐步比對（網頁版 story_golden.jsonl vs C++ 的 Director、Ground、Sim）。場景見 tools/ue/export-story.ts
// 用法：story_parity_test <參考值資料夾> <repo 根目錄>
#include "../../ue/Source/AzureRequiem/Sim/AzrAIController.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrRadio.h"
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
static std::string fix(double v, int n) { char q[64]; std::snprintf(q, sizeof q, "%.*f", n, v); return q; }
static const char* yes(bool b) { return b ? "true" : "false"; }

/** 假錄音：和 export-story.ts 的 fakeLen 同一個算法 */
static double fakeLen(const std::string& f) { long h = 7; for (const char ch : f) h = (h * 31 + ch) % 1000003; return h % 6 == 0 ? 0 : 0.8 + double(h % 37) * 0.1; }
struct Voice : RadioVoiceHost {
  struct Play { double at; std::function<void()> f; }; std::optional<Play> now; int noise = 0; const Sim* sim = nullptr;
  bool hasRecording(const std::string& f) const override { return fakeLen(f) != 0; }
  double duration(const std::string& f) const override { return fakeLen(f); }
  bool play(const std::string& f, double, double, std::function<void()> end) override { now = Play{ sim->time + fakeLen(f), end }; return true; }
  void radioStatic(double, double) override { noise++; }
  void stop() override { now.reset(); }
  void setPaused(bool) override {}
};
#include "rec_digest.h"

int main(int argc, char** argv) {
  if (argc < 3) { std::printf("用法：story_parity_test <參考值資料夾> <repo 根目錄>\n"); return 2; }
  const std::string dir = argv[1], root = argv[2];
  InitSimData();
  MissionStore::load(root + "/data/mission-script.json", root + "/data/radio-lines.json");
  if (!TerrainLoadBinFile("D01", dir + "/islands.bin")) { std::printf("讀不到 islands.bin\n"); return 2; }
  std::ifstream f(dir + "/story_golden.jsonl"); std::string line;
  std::unique_ptr<Sim> sim; Value c; int i = 0, total = 0, cases = 0, scenes = 0; bool skip = false;
  Voice voice; std::unique_ptr<Radio> radio; std::string cur; int spoke = 0;
  while (std::getline(f, line)) {
    const Value g = json::parse(line);
    if (g["split"].size()) {
      const Value& l = g["split"]; auto join = [](const std::vector<TextPiece>& v) { std::string o; for (auto& p : v) o += (o.empty() ? "" : "/") + p.en + "|" + p.zh; return o; };
      for (size_t k = 0; k < l.size(); k++) { const Value& t = LINES()[l[k][0].asString()]; str(l[k][1], join(splitLine(t["en"].asString(), t["zh"].asString())), "錄音分段"); str(l[k][2], join(splitSpeech(t["en"].asString(), t["zh"].asString())), "字幕分段"); }
      continue;
    }
    if (g["case"].size()) {
      c = g["case"]; i = 0; cases++; skip = false;
      const uint32_t seed = uint32_t(c["seed"].asNumber());
      MissionRoster r = defaultRoster(); r.settings.story = c["story"].isNull(); r.settings.mission = "D01"; r.settings.difficulty = c["difficulty"].asString(); r.allies[0].aircraft = "F-14";
      azr3::Random::seed(seed); sim = std::make_unique<Sim>(r); sim->godMode = c["god"].asBool(); if (c["late"].truthy()) sim->firstWaveDelay = c["late"].asNumber(); azr3::Random::seed(seed + 1000);
      voice = Voice(); voice.sim = sim.get(); radio = std::make_unique<Radio>(RadioSettings()); radio->audio = c["text"].asBool() ? nullptr : &voice; cur.clear();
      if (c["at"].size()) { sim->player->state.pos.set(c["at"][0].asNumber(), c["at"][1].asNumber(), c["at"][2].asNumber()); sim->player->state.setHeading(270); }
      if (c["auto"].asBool()) sim->player->ai = std::make_unique<AIController>(sim->player, sim.get(), 0, true);
      chk(g["ids"].size() == sim->ground.size(), "地面單位數");
      for (size_t k = 0; k < std::min(g["ids"].size(), sim->ground.size()); k++) {
        const Aircraft& x = *sim->ground[k]; const Value& q = g["ids"][k]; const std::string W = c["name"].asString() + " 地面單位 " + std::to_string(k) + " ";
        near(q[0], x.id, 0, W + "編號"); str(q[1], x.callsign, W + "名稱"); near(q[2], x.pos().x, 1e-6, W + "東"); near(q[3], x.pos().y, 1e-6, W + "高"); near(q[4], x.pos().z, 1e-6, W + "南"); near(q[5], sim->ground[k]->asGround()->yaw, 1e-9, W + "朝向");
      }
      continue;
    }
    if (skip) continue;
    if (!g["rec"].isNull()) { recDigest(g["rec"], sim->rec, c["name"].asString() + " 重播 "); continue; }
    Aircraft& pl = *sim->player; const std::string P = c["name"].asString() + " 第 " + std::to_string(i) + " 步 "; const double s = i / 60.0; const bool autoFly = c["auto"].asBool();
    if (!autoFly) { pl.input.pitch = 0; pl.input.roll = 0; pl.input.throttle = 0.7; pl.cmdFire = pl.weapons->hasLock() && i % 90 == 0; pl.cmdGun = std::fmod(s, 6) > 3; pl.cmdFlare = !pl.incoming.empty() && i % 45 == 0; }
    const Value& act = g["act"];
    if (!act["cut"].isNull()) chk(sim->story.d1->debugCerbCut() == act["cut"].asBool(), P + "直接看登場演出");
    if (act["hit"].size()) {
      const Value& h = act["hit"]; Aircraft& v = *sim->aircraft[size_t(h[0].asNumber())]; Aircraft* k = sim->aircraft[size_t(h[2].asNumber())];
      sim->damage(v, h[1].asNumber(), k, "MSL"); if (h[3].truthy()) sim->damage(v, h[3].asNumber(), k, "MSL");
    }
    if (!act["gnd"].isNull()) sim->damage(*sim->ground[size_t(act["gnd"].asNumber())], 1e6, &pl, "MSL");
    bool ty = false; for (auto* e : sim->enemies()) if (e->active() && e->pilot == "TYRANT") ty = true;
    if (act["put"].size()) { const Value& p = act["put"]; pl.state.pos.set(p[0].asNumber(), p[1].asNumber(), p[2].asNumber()); pl.state.setHeading(p[3].asNumber()); pl.state.vel.copy(pl.state.fwd).multiplyScalar(pl.state.speed); }
    if (c["dog"].asBool() && ty && i % 720 > 360) { pl.input.pitch = 1; pl.input.highG = true; } else if (!autoFly) pl.input.highG = false;
    sim->step(1.0 / 60);
    if (voice.now && sim->time >= voice.now->at) { const auto fn = voice.now->f; voice.now.reset(); fn(); }
    std::vector<std::string> b;
    for (size_t k = 0; k < sim->events.size(); k++) {
      const SimEvent e = sim->events[k]; std::string x;
      if (e.type == "scene") {
        scenes++;
        for (size_t q = 0; q < e.ids.size(); q++) x += (q ? "+" : "") + e.ids[q];
        x += "," + (e.pr ? json::numberToString(*e.pr) : std::string()) + ","; bool first = true; for (auto& n : e.names) { x += (first ? "" : "+") + n.first + "=" + n.second; first = false; }
        x += "," + fix(e.delay.value_or(0), 3) + "," + yes(e.force) + "," + yes(e.clear) + "," + yes(e.cut) + "," + e.mute + "," + yes(e.glitch) + "," + (e.okFn ? yes(e.okFn()) : "-") + "," + yes(bool(e.done));
      } else if (e.type == "music") x = std::to_string(e.cue);
      else if (e.type == "objective") x = e.en + "|" + e.zh;
      else if (e.type == "wave") x = std::to_string(e.wave) + "," + std::to_string(e.count) + "," + e.dirName + "," + name(e.lead) + "," + yes(e.first) + "," + yes(e.last);
      const Aircraft* w = e.target ? e.target : e.victim ? e.victim : e.ac ? e.ac : e.aircraft ? e.aircraft : e.owner;
      b.push_back(e.type + "/" + name(w) + "/" + (e.type == "result" ? e.name : !e.reason.empty() ? e.reason : e.cause) + "/" + fix(e.amount ? *e.amount : e.size.value_or(0), 6) + "/" + x);
      radio->onEvent(e, *sim);
    }
    sim->events.clear(); radio->update(1.0 / 60, *sim);
    std::string now = "-"; if (const auto& q = radio->current) now = q->who + "/" + q->name + "/" + q->en + "/" + q->zh + "/" + fix(q->until, 6) + "/" + yes(q->glitch) + "/" + json::numberToString(q->glitchLv) + "/" + yes(radio->storySpeaking()) + "/" + std::to_string(voice.noise);
    if (now != cur || !g["say"].isNull()) { str(g["say"], now, P + "無線電"); if (radio->current) spoke++; } cur = now;
    if (i % 6 == 0) { const auto q = radio->portraitCue(); str(g["cue"], (q ? q->who : "") + std::string(radio->idle() ? "閒" : ""), P + "頭像"); }
    const Value& ev = g["ev"]; chk(ev.size() == b.size(), P + "事件數：網頁版 " + std::to_string(ev.size()) + "，C++ " + std::to_string(b.size()));
    for (size_t k = 0; k < std::max(ev.size(), b.size()); k++) chk(k < ev.size() && k < b.size() && ev[k].asString() == b[k], P + "事件：網頁版 " + (k < ev.size() ? ev[k].asString() : "（沒有）") + "｜C++ " + (k < b.size() ? b[k] : "（沒有）"));
    if (g["n"].size()) {
      double sum = 0; for (auto* m : sim->missiles) sum += m->pos.x + m->pos.y + m->pos.z;
      const double v[] = { double(sim->wave), sim->score, double(sim->missiles.size()), double(sim->bullets.size()), double(sim->flares.size()), double(sim->story.music()) };
      const char* t[] = { "波次", "分數", "飛彈數", "砲彈數", "熱焰彈數", "配樂" }; for (size_t k = 0; k < 6; k++) near(g["n"][k], v[k], 0, P + t[k]);
      near(g["n"][6], sum, 1e-6, P + "飛彈位置");
      const auto& cn = sim->cine(); chk(bool(cn) == (g["cine"].size() > 0), P + "演出中");
      if (cn && g["cine"].size()) { std::string u, sb; for (auto* a : cn->target) u += (u.empty() ? "" : "+") + name(a); for (auto& q : cn->sub) sb += (sb.empty() ? "" : "|") + q; str(g["cine"][0], cn->name, P + "演出"); str(g["cine"][1], cn->title, P + "標題"); str(g["cine"][2], cn->logo, P + "徽章"); str(g["cine"][3], u, P + "拍誰"); str(g["cine"][4], sb, P + "副標"); }
      chk(g["a"].size() == sim->aircraft.size(), P + "飛機數");
      for (size_t j = 0; j < std::min(g["a"].size(), sim->aircraft.size()); j++) {
        const Aircraft& x = *sim->aircraft[j]; const Value& q = g["a"][j]; const std::string W = P + x.callsign + " ";
        const double u[] = { x.pos().x, x.pos().y, x.pos().z, x.state.speed, x.hp, x.maxHp, x.cloakT, x.cineFx, x.input.pitch, x.input.roll, x.input.throttle };
        const char* y[] = { "東", "高", "南", "速度", "耐久", "耐久上限", "匿蹤", "演出尾跡", "俯仰", "滾轉", "油門" }; for (size_t k = 0; k < 11; k++) near(q[k], u[k], 1e-6, W + y[k]);
        str(q[11], name(x.target), W + "目標"); str(q[12], x.ai ? x.ai->state : "", W + "狀態"); str(q[13], x.ai ? x.ai->note : "", W + "動作");
      }
    }
    for (size_t j = 0; j < std::min(g["g"].size(), sim->ground.size()); j++) {
      const GroundUnit& x = *sim->ground[j]->asGround(); const Value& q = g["g"][j]; const std::string W = P + x.callsign + std::to_string(j) + " ";
      const double u[] = { x.pos().x, x.pos().z, x.hp, x.yaw, x.pitch, x.gunCd, x.samCd, x.burst }; const char* y[] = { "東", "南", "耐久", "朝向", "仰角", "砲冷卻", "飛彈冷卻", "點放" };
      for (size_t k = 0; k < 8; k++) near(q[k], u[k], 1e-6, W + y[k]);
      str(q[8], name(x.target), W + "目標");
    }
    i++; total++;
    if (g_fail) { std::printf("  （這一場後面不再比）\n"); skip = true; }
  }
  std::printf("第一關劇情：%d 場、%d 步、%d 組台詞、無線電講 %d 段，比對 %d 個值，不符 %d；數值最大差 %.2e\n結果：%s\n", cases, total, scenes, spoke, g_checked, g_fail, g_worst, g_fail || !total ? "失敗" : "全部通過");
  return g_fail || !total ? 1 : 0;
}
