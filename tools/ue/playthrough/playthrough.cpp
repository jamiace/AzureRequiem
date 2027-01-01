// 不開 Unreal，用遊戲自己的 Sim、Director、Radio 把整關從起飛打到結尾（電腦代飛），抓毛病。順序照 Game/AzrCombat.cpp 的 Step／Events／StepEnd。
//   用法：playthrough <islands 資料夾> <repo 根目錄> <voice.bin> <D01|D02> <win|die|away|restart> <難度> <第一個亂數> <幾場> [最多幾分鐘]
//   第三關的 121 句網頁版也沒有錄音（只有字幕），不算毛病；城市和地形是合成的。city：第三關 150 秒時跳到城市段（代飛鑽不過隧道），打不死；final：跳到 Hastur 剩 15%，加彈藥無限
//   win：代飛到底；god：再加打不死；strong：再加彈藥無限、鎖定快（第二關代飛打不贏時看贏的結尾用）；die：沒有人操縱、直飛不還手（會被擊落才對）；away：直飛離開戰場；restart：先打 90 秒丟掉再重打，結果要和從頭打一樣
//   每場印一段 JSON（一行）。只驗規則和台詞，畫面、撞地（Unreal 那邊判）不在這裡
#include "../../../ue/Source/AzureRequiem/Sim/AzrAIController.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrDestruct.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrPortals.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrRadio.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrSim.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrTerrain.h"
#include "../../../ue/Source/AzureRequiem/Game/AzrTestPilot.h"
#include <deque>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
using namespace azr; using namespace azr::sim; using json::Value;

static std::map<std::string, double> Clips;
static std::string esc(const std::string& s) { std::string o; for (char c : s) { if (c == '"' || c == '\\') o += '\\'; if (c == '\n') { o += "\\n"; continue; } o += c; } return o; }
static std::string q(const std::string& s) { return "\"" + esc(s) + "\""; }
static std::string f1(double v) { char b[48]; std::snprintf(b, sizeof b, "%.1f", v); return b; }

/** 第三關：和 s3_parity_test 同一塊合成的地（觀音山、海岸、一座小山）和 export-s3.ts 造的城。真的地圖要在 Unreal 裡驗 */
static double hill(double x, double z, double cx, double cz, double R, double H) { const double u = 1 - ((x - cx) * (x - cx) + (z - cz) * (z - cz)) / (R * R); return u > 0 ? H * u * u : 0; }
static double s3Height(double x, double z) { return std::max({ std::min(37.0, std::max(-60.0, (0.6 * x + 0.8 * z - 9000) / 60)), hill(x, z, 400, 13000, 3500, 1100), hill(x, z, 23000, 21000, 3000, 520) }); }
/** 合成的山在觀音山隧道兩頭把洞口埋住；真的地圖有挖開，這裡也挖一條 240 m 寬的槽 */
static double s3Cut(double x, double z) {
  const double h = s3Height(x, z); if (h < 200) return h; const auto& T = M3_TUNNEL(); const size_t n = T.size();
  for (int e = 0; e < 2; e++) { const Vector3 &a = e ? T[n - 1] : T[0], &b = e ? T[n - 2] : T[1]; const double dx = a.x - b.x, dz = a.z - b.z, L = std::hypot(dx, dz), rx = x - a.x, rz = z - a.z, u = (rx * dx + rz * dz) / L, w = std::fabs(rx * dz - rz * dx) / L; if (u > 0 && u < 2500 && w < 120) return 200; }
  return h;
}
/** 遊戲裡第三關真的山形（Stage3Data/stage3_height.bin、stage3_height_far.bin，格式見 AzrStage3Actor 的 FGrid）。環境變數 AZR_S3DATA 指到那個資料夾；沒給才用上面合成的假山 */
struct S3Grid {
  int nn = 0, ne = 0; double n0 = 0, e0 = 0, step = 1; std::vector<int16_t> h;
  void load(const std::string& f) {
    std::ifstream i(f, std::ios::binary); char id[4] = {}; i.read(id, 4); i.read((char*)&nn, 4); i.read((char*)&ne, 4); i.read((char*)&n0, 8); i.read((char*)&e0, 8); i.read((char*)&step, 8);
    if (!i || std::string(id, 4) != "S3H1" || nn < 2 || ne < 2) { std::fprintf(stderr, "讀不到第三關高度格：%s\n", f.c_str()); std::exit(1); }
    h.resize(size_t(nn) * ne); i.read((char*)h.data(), std::streamsize(h.size() * 2));
  }
  bool at(double n, double e, double& o) const {
    const double x = (n - n0) / step, y = (e - e0) / step; if (!(x >= 0 && y >= 0 && x < nn - 1 && y < ne - 1)) return false;
    const int i = int(x), j = int(y); const double a = x - i, b = y - j; const auto H = [&](int p, int q) { return double(h[size_t(q) * nn + p]); };
    o = (H(i, j) * (1 - a) + H(i + 1, j) * a) * (1 - b) + (H(i, j + 1) * (1 - a) + H(i + 1, j + 1) * a) * b; return true;
  }
};
static double s3Land(double x, double z) {
  static const std::vector<S3Grid> G = [] { std::vector<S3Grid> g; if (const char* d = std::getenv("AZR_S3DATA")) { g.resize(2); g[0].load(std::string(d) + "/stage3_height.bin"); g[1].load(std::string(d) + "/stage3_height_far.bin"); } return g; }();
  if (G.empty()) return s3Cut(x, z);
  double o = 0; if (!G[0].at(-z, x, o)) G[1].at(-z, x, o); return std::max(0.0, .1 * o);
}
static std::string CityFile;
static void ResetCity() {
  std::ifstream cf(CityFile); std::string t((std::istreambuf_iterator<char>(cf)), {}); const Value v = json::parse(t); std::vector<CityBuilding> list;
  for (size_t k = 0; k < v.size(); k++) { CityBuilding b; for (size_t i = 0; i < v[k]["p"].size(); i++) b.pts.push_back(float(v[k]["p"][i].asNumber())); b.base = float(v[k]["b"].asNumber()); b.h = float(v[k]["h"].asNumber()); b.id = int(k); b.fixed = v[k]["f"].asBool(); list.push_back(std::move(b)); }
  DESTRUCT().setCity(std::move(list));
  TERRAIN().height = [](double x, double z) { return portalGrade(x, z, s3Land(x, z)); }; TERRAIN_EXTRA().fn = [](double x, double z) { return DESTRUCT().cityTop(x, z); }; TERRAIN_EXTRA().fn3 = [](double x, double, double z) { return DESTRUCT().cityTop(x, z); }; TERRAIN_EXTRA().fnStatic = [](double x, double z) { return DESTRUCT().cityTop(x, z, true); };
}

struct Play {
  std::unique_ptr<Sim> sim; std::unique_ptr<Radio> radio;
  std::vector<std::string> bad, log; std::map<std::string, int> seen; double last = 0;      // last：上一次有進展
  void Bad(const std::string& kind, const std::string& what) { if (seen[kind + what]++ == 0 && bad.size() < 60) bad.push_back("{\"t\":" + f1(sim ? sim->time : 0) + ",\"kind\":" + q(kind) + ",\"what\":" + q(what) + "}"); }
  void Log(const std::string& kind, const std::string& what) { log.push_back("[" + f1(sim->time) + "," + q(kind) + "," + q(what) + "]"); }
  struct Voice : RadioVoiceHost {
    Play* R = nullptr; struct P { double at; std::string file; std::function<void()> f; }; std::optional<P> now; std::string file; int played = 0, missing = 0;
    static std::string key(std::string f) { if (f.size() > 4 && f.substr(f.size() - 4) == ".mp3") f.resize(f.size() - 4); return f; }
    bool hasRecording(const std::string& f) const override { const bool b = Clips.count(key(f)); if (!b && f.find("_M3-") == std::string::npos) R->Bad("沒有語音檔", f); return b; }
    double duration(const std::string& f) const override { const auto i = Clips.find(key(f)); return i == Clips.end() ? 0 : i->second; }
    bool play(const std::string& f, double, double, std::function<void()> end) override { if (now) R->Bad("兩段語音疊在一起", now->file + " → " + f); if (!Clips.count(key(f))) return false; now = P{ R->sim->time + duration(f), f, std::move(end) }; file = f; played++; return true; }
    void radioStatic(double, double) override { now.reset(); }
    void stop() override { now.reset(); }
    void setPaused(bool) override {}
  } voice;

  uint64_t digest = 1469598103934665603ull;
  void Mix(double v) { uint64_t u; std::memcpy(&u, &v, 8); digest = (digest ^ u) * 1099511628211ull; }

  void Start(const std::string& map, const std::string& diff, uint32_t seed) {
    MissionRoster r = defaultRoster(); if (const char* L = std::getenv("AZR_LOAD")) { const std::string l = L; const size_t c = l.find(','); r.allies[0].sp1 = l.substr(0, c); r.allies[0].sp2 = l.substr(c + 1); } r.settings.story = true; r.settings.mission = map; r.settings.difficulty = diff; r.allies[0].aircraft = "F-14";
    if (map == "D02") { r.settings.altitude = jsRound(20000 * 0.3048); r.waves = mission2Waves(); }
    if (map == "D03") { r.settings.d03Mission = true; r.settings.groundDefenses = true; }
    if (radio) radio->reset(); radio.reset(); voice.now.reset();      // 照遊戲的順序：先清無線電，再換 Sim
    if (map == "D03") { sim.reset(); setTerrainMap("D03"); ResetCity(); }
    azr3::Random::seed(seed); sim = std::make_unique<Sim>(r); sim->empLate = true; if (sim->m3) { sim->m3->keepAbove = !std::getenv("AZR_WEB"); sim->m3->stepOnce = !std::getenv("AZR_WEB"); }      /* 遊戲裡 Hastur 不鑽地、每步只移動一次；AZR_WEB=1＝照網頁版 */ azr3::Random::seed(seed + 1000);
    radio = std::make_unique<Radio>(RadioSettings()); voice.R = this; radio->audio = &voice; last = 0; digest = 1469598103934665603ull;
  }
  std::string subtitle; double subAt = 0; int subs = 0; std::string fileWas; std::string cineWas; double cineAt = 0; int wrongFrames = 0;
  struct Deep { int n = 0; double m = 0, t = 0, x = 0, z = 0; }; std::map<std::string, std::pair<Deep, Deep>> deep;      // 在地面下、在建築裡：幾步、最深幾公尺、什麼時候、哪裡
  double endIdle = -1, banner = -1; std::string phase;

  void Check() {
    const double T = sim->time;
    for (Aircraft* a : sim->aircraft) {
      if (!a->active()) continue; const Vector3& p = a->pos();
      if (!(std::isfinite(p.x) && std::isfinite(p.y) && std::isfinite(p.z) && std::isfinite(a->hp))) { Bad("座標壞掉", a->label()); continue; }
      const double h = terrainHeight(p.x, p.z); if (p.y < h - 3) { auto& w = deep[a->label()]; const bool inB = p.y >= groundHeight(p.x, p.z) - 3; auto& d = inB ? w.second : w.first; d.n++; if (h - p.y > d.m) { d.m = h - p.y; d.t = T; d.x = p.x; d.z = p.z; } }
      if (a->faction == "enemy" && std::hypot(p.x, p.z) > 90000) Bad("敵機跑出戰場很遠", a->label());
      if (p.y > 25000) Bad("飛機高得離譜", a->label());
    }
    for (Missile* m : sim->missiles) { const Vector3& p = m->pos; if (!std::isfinite(p.x + p.y + p.z)) Bad("座標壞掉", "飛彈"); else if (p.y < terrainHeight(p.x, p.z) - 40) Bad("飛彈在山裡面", m->def->id); }
    // 字幕和語音
    const auto& c = radio->current; const std::string s = c ? c->who + "|" + c->en + "|" + c->zh : "";
    if (s != subtitle || voice.file != fileWas) {
      if (!s.empty() && s != subtitle) {
        subs++; Log("字幕", c->who + "（" + c->name + "）" + c->zh + "〔" + (voice.now ? Voice::key(voice.now->file) : "無語音") + "〕");
        if (c->zh.empty() || c->en.empty()) Bad("字幕缺中文或英文", s);
        for (const std::string* z : { &c->zh, &c->en, &c->name }) if (z->find('{') != std::string::npos || z->find("undefined") != std::string::npos) Bad("字幕裡有沒換掉的記號", *z);
        if (voice.now) { const double sec = voice.duration(voice.now->file), n = double(radio_detail::jsLength(c->zh)); if (n / sec > 14 || sec > 3 + n) Bad("字幕長度和語音長度差太多", Voice::key(voice.now->file) + " 語音 " + f1(sec) + " 秒，字幕 " + c->zh); }
      }
      subtitle = s; subAt = T; fileWas = voice.file;
    }
    if (voice.now && !c) { if (++wrongFrames > 30) Bad("有語音沒字幕", voice.now->file); } else wrongFrames = 0;
    if (c && T - subAt > 20) Bad("同一段字幕掛超過 20 秒", s);
    const auto& cn = sim->cine(); const std::string nm = cn ? cn->name : "";
    if (nm != cineWas) { if (!cineWas.empty()) Log("演出結束", cineWas + " 共 " + f1(T - cineAt) + " 秒"); if (!nm.empty()) { Log("演出開始", nm); cineAt = T; bool any = false; for (auto* a : cn->target) any |= a->active(); if (!any && !sim->s2) Bad("演出沒有對象", nm); } cineWas = nm; last = T; }
    if (!nm.empty() && T - cineAt > 60) Bad("演出超過 60 秒還沒結束", nm);
  }
  /** AZR_EXT=1：照 Unreal 的做法，玩家先在外面飛一步再走 Sim（AAzrJetPawn::SimOnce），看順序不同會不會改變勝負 */
  azr::AircraftState ext;
  void Outside(double dt) {
    static const bool on = std::getenv("AZR_EXT") != nullptr; if (!on) return; Aircraft& p = *sim->player; if (!p.active()) { sim->flyPlayer = nullptr; return; }
    p.state.toCore(ext); azr::StepFlight(ext, toFlightDef(*p.def), flightCommon(), HARD_CEILING_FT, p.input, dt); sim->flyPlayer = [this](Aircraft& a, double) { a.state.fromCore(ext); };
  }
  /** 匿蹤機的框什麼時候消失：網頁版寫在抬頭顯示裡（CombatHUD.ts:918，Unreal 在 AzrCombatHudCore.cpp Targets），代飛看不見就會換目標。這裡沒有鏡頭，用機頭方向當畫面中央、視角 60 度估 */
  void HudHides() {
    const Aircraft& pl = *sim->player; const Vector3 &f = pl.state.fwd, &u = pl.state.up; Vector3 r; r.crossVectors(f, u); const double K = std::tan(3.141592653589793 / 6) / 540;
    for (Aircraft* a : sim->aircraft) {
      if (!a->active() || !sim->isStealth(*a)) { a->hidden = false; continue; }
      Vector3 d; d.copy(a->pos()).sub(pl.pos()); const double z = d.dot(f), x = d.dot(r), y = d.dot(u); const bool in = z > 0 && std::fabs(x) < 226 * K * z && y < 196 * K * z && y > -186 * K * z;
      a->hidden = a->cloakT > 0 && (!in || a->plasma);
    }
  }
  /** follow：第三關追擊到出隧道，把玩家放在 Hastur 2 秒前的位置和方向（代飛鑽不過隧道），出來後交還代飛 */
  /** human：Game/AzrTestPilot.h 的打法，不開不死、不加彈藥。AZR_LOAD=QAAM,TLS 換兩格特殊兵裝；AZR_TRACE=1 每幾秒記一行 */
  /** 第三關各段：玩家離 Hastur 6,000 ft 以內的秒數、總秒數、最長連續在外 */
  struct Near { double in = 0, all = 0, out = 0, worst = 0; }; std::map<std::string, Near> nearBy;
  void Close(double dt) {
    if (!sim->m3 || !sim->m3->hastur || !sim->m3->hastur->active() || !sim->result.empty() || !sim->player->active()) return; Near& n = nearBy[sim->m3->phase]; n.all += dt;
    if (sim->m3->hastur->pos().distanceTo(sim->player->pos()) <= 6000 * .3048) { n.in += dt; n.out = 0; } else { n.out += dt; n.worst = std::max(n.worst, n.out); }
  }
  std::unique_ptr<TestPilot> human; double traced = -9; Vector3 hWas;
  void Trace() {
    static const double Every = std::getenv("AZR_TRACE") ? std::atof(std::getenv("AZR_TRACE")) : 5; if (!human || !std::getenv("AZR_TRACE") || sim->time - traced < Every) return; traced = sim->time; const Aircraft& p = *sim->player; std::string s = human->note + "｜" + p.ai->note + " 血" + f1(p.hp) + " 速" + f1(p.state.speed) + " 高" + f1(p.pos().y) + " 砲" + f1(p.weapons->gunAmmo);
    for (const auto& w : p.weapons->slots) s += " " + w.def->id + f1(w.ammo);
    if (sim->m3 && sim->m3->hastur) { const auto& h = *sim->m3->hastur; s += " H" + f1(100 * sim->m3->hasturFrac()) + "% C" + f1(100 * sim->m3->centerFrac()) + "% " + sim->m3->flyMode() + f1(sim->m3->pathIndex()) + "速" + f1(h.state.speed) + "實" + f1(h.pos().distanceTo(hWas) * 60) + (h.plasmaOn() ? "漿" : "") + " 距" + f1(h.pos().distanceTo(p.pos())) + " 誤擊" + f1(sim->m3->ffCount) + " 丟" + f1(sim->m3->lostT); }
    if (sim->s2) { const auto& b = *sim->s2; s += " " + b.stage + " 第" + f1(b.phase) + "段"; if (b.hull) s += " 本體" + f1(100 * b.hull->hp / b.hull->maxHp) + "% 距" + f1(b.hull->pos().distanceTo(p.pos())); int n = 0; for (const auto* q : b.parts) if (!q->isHull() && q->active() && b.partAllowed(*q)) n++; s += " 可打" + f1(n) + " 架" + f1(sim->enemiesOnField()); if (p.target) s += " 打" + p.target->label(); }
    Log("代飛", s);
  }
  bool follow = false; std::deque<FlightState> trail;
  void Follow() {
    auto* m = follow ? sim->m3.get() : nullptr; if (!m || !m->hastur || (m->phase != "chase" && m->phase != "tunnel")) return;
    trail.push_back(m->hastur->state); if (trail.size() < 120) return; FlightState& p = sim->player->state; p.pos.copy(trail.front().pos); p.quat = trail.front().quat; p.fwd = trail.front().fwd; p.up = trail.front().up; p.right = trail.front().right; p.vel = trail.front().vel; p.speed = trail.front().speed; trail.pop_front();
  }
  bool Step(double dt) {      // false＝這場結束
    radio->emp = sim->nukeInterference(*sim->player); radio->update(dt, *sim); Follow(); Outside(dt); HudHides(); if (sim->m3 && sim->m3->hastur) hWas = sim->m3->hastur->pos(); sim->step(dt);
    Trace(); Close(dt);
    if (voice.now && sim->time >= voice.now->at) { const auto fn = std::move(voice.now->f); voice.now.reset(); if (fn) fn(); }
    for (size_t i = 0; i < sim->events.size(); i++) {
      const SimEvent e = sim->events[i]; radio->onEvent(e, *sim); const std::string& t = e.type;
      if (t == "music") Log("配樂", std::to_string(e.cue) + (e.hold ? "（先不換）" : "")); else if (t == "objective") { Log("任務目標", e.zh); if (e.zh.empty() || e.en.empty()) Bad("任務目標缺中文或英文", e.en + e.zh); }
      else if (t == "wave") { Log("波次", std::to_string(e.wave) + "，" + std::to_string(e.count) + " 架，從 " + e.dirName); last = sim->time; }
      else if (t == "destroyed" && e.victim) { Log("擊墜", (e.killer ? e.killer->label() : std::string("（沒有人）")) + " → " + e.victim->label() + "（" + e.cause + "）"); last = sim->time; }
      else if (t == "damage") last = sim->time; else if (t == "resupply") { Log("補給", "飛出戰場"); if (sim->s2) { if (human) { const auto L = sim->player->loadout; const char* B = std::getenv("AZR_LOAD2"); const std::string l = B ? B : ""; const size_t c = l.find(','); if (B) sim->s2->resupplyDone(l.substr(0, c), l.substr(c + 1)); else sim->s2->resupplyDone(L.sp1, L.sp2); } else sim->s2->resupplyDone(std::nullopt, std::nullopt); Log("補給", "回來"); } } else if (t == "result") Log("結果", sim->result + " " + sim->resultReason);
      else if (t == "scene") { std::string s; for (auto& x : e.ids) { s += x + " "; std::string id = x.substr(0, x.find('#')); if (LINES()[id].isNull() && id.find('{') == std::string::npos) Bad("腳本指到不存在的台詞", x); } Log("台詞組", s); last = sim->time; }
      else if (t.rfind("m3", 0) == 0 && t != "m3Laser") Log("HASTUR", t + (e.on ? " 開" : ""));
      else if (t.rfind("s2", 0) == 0 && t != "s2lockTone" && t != "s2jam" && t != "s2splash" && t != "s2ripple" && t != "s2beamHit") Log("ANZU", t + " " + e.phase + (e.partUnit ? " " + e.partUnit->label() : ""));
    }
    sim->events.clear(); Check();
    if (sim->m3 && sim->m3->phase != phase) { phase = sim->m3->phase; last = sim->time; Log("段落", phase + "，Hastur " + f1(100 * sim->m3->hasturFrac()) + "%，會議中心 " + f1(100 * sim->m3->centerFrac()) + "%"); }
    if (int(sim->time * 60) % 6 == 0) { for (Aircraft* a : sim->aircraft) { Mix(a->pos().x); Mix(a->pos().y); Mix(a->hp); } Mix(double(sim->missiles.size())); }
    if (sim->result.empty()) { if (sim->time - last > 240) { Bad("240 秒沒有任何進展", "第 " + std::to_string(sim->wave) + " 波，剩 " + std::to_string(sim->enemiesOnField()) + " 架，演出「" + cineWas + "」"); last = sim->time; } return true; }
    const double T = sim->time - sim->resultTime; if (T >= 5.6 && radio->idle()) { if (endIdle < 0) endIdle = T; } else endIdle = -1;
    if (banner < 0 && ((endIdle >= 0 && T - endIdle >= 5) || T >= 60)) { banner = T; Log("結尾大字", sim->result); if (T >= 60) Bad("結尾等滿 60 秒才出大字", "無線電一直沒講完：" + subtitle); }
    if (sim->result.empty()) return true;
    return !(banner >= 0 && T >= banner + 8.1);
  }
};

int main(int n, char** v) { if (std::getenv("AZR_WEB_TURN")) azr::RealTurn() = false;      // 改轉彎之前的樣子，拿來比勝率
 
  if (n < 9) { std::printf("用法見檔頭\n"); return 2; }
  const std::string isl = v[1], root = v[2], map = v[4], mode = v[5], diff = v[6]; const uint32_t s0 = uint32_t(std::atoi(v[7])); const int cnt = std::atoi(v[8]); const double maxMin = n > 9 ? std::atof(v[9]) : 30;
  { std::ifstream f(v[3], std::ios::binary); std::string d((std::istreambuf_iterator<char>(f)), {}); if (d.size() < 12 || d.compare(0, 8, "ARVOGG01")) { std::printf("語音包不對\n"); return 2; } uint32_t len; std::memcpy(&len, d.data() + 8, 4); const Value j = json::parse(d.substr(12, len)); const Value& a = j["files"]; for (size_t i = 0; i < a.size(); i++) Clips[a[i][0].asString()] = a[i][3].asNumber(); }
  InitSimData(); MissionStore::load(root + "/data/mission-script.json", root + "/data/radio-lines.json");
  if (!TerrainLoadBinFile("D01", isl + "/islands.bin") || !TerrainLoadBinFile("D02", isl + "/islands_d02.bin")) { std::printf("讀不到島\n"); return 2; }
  CityFile = isl + "/s3_city.json";
  for (int k = 0; k < cnt; k++) {
    Play R; const uint32_t seed = s0 + uint32_t(k);
    try {
      if (mode == "restart") { R.Start(map, diff, seed + 5000); R.sim->player->ai = std::make_unique<AIController>(R.sim->player, R.sim.get(), 0, true); while (R.sim->time < 90) R.Step(1. / 60); R.bad.clear(); R.log.clear(); R.seen.clear(); R.subtitle.clear(); R.cineWas.clear(); R.endIdle = R.banner = -1; }
      R.Start(map, diff, seed); R.follow = mode == "follow"; R.trail.clear(); if (mode == "god" || mode == "city" || mode == "final" || mode == "strong" || mode == "follow") R.sim->cheats.noDamage = true; if (mode == "strong" || mode == "final") { auto& C = R.sim->cheats; C.infMissiles = C.noMslCooldown = true; C.lockMul = 3; } if (mode == "win" || mode == "restart" || mode == "god" || mode == "city" || mode == "final" || mode == "strong" || mode == "follow" || mode == "human") { R.sim->player->ai = std::make_unique<AIController>(R.sim->player, R.sim.get(), 0, true); }
      if (mode == "human") { R.human = std::make_unique<TestPilot>(); R.sim->playerManual = [&R](Aircraft& a) { R.human->Step(*R.sim, a); }; }
      bool jumped = false;
      while (R.sim->time < maxMin * 60) {
        if ((mode == "city" || mode == "final") && R.sim->m3 && R.sim->time > (std::getenv("AZR_JUMP") ? std::atof(std::getenv("AZR_JUMP")) : 150) && !jumped) { jumped = true; R.sim->m3->debugPhase(mode); }      // 代飛鑽不過隧道，跳到城市段看後面
        if (mode == "die") { auto& p = *R.sim->player; p.input.pitch = 0; p.input.roll = 0; p.input.throttle = .3; } if (mode == "away") { auto& p = *R.sim->player; p.input.throttle = 1; p.input.pitch = 0; p.input.roll = 0; }
        if (!R.Step(1. / 60)) break;
      }
      if (R.sim->result.empty()) R.Bad("時間到還沒打完", "第 " + std::to_string(R.sim->wave) + " 波，剩 " + std::to_string(R.sim->enemiesOnField()) + " 架");
      for (auto& w : R.deep) for (int b = 0; b < 2; b++) { const auto& d = b ? w.second.second : w.second.first; if (d.n) R.Bad(b ? "飛機在建築裡面" : "飛機在山或海裡面", w.first + " 共 " + f1(d.n / 60.) + " 秒，最深 " + f1(d.m) + " m（" + f1(d.t) + " 秒，東 " + f1(d.x) + " 南 " + f1(d.z) + "）"); }
    } catch (const std::exception& e) { R.Bad("程式丟出錯誤", e.what()); }
    const Sim& S = *R.sim; std::string o = "{\"map\":" + q(map) + ",\"mode\":" + q(mode) + ",\"diff\":" + q(diff) + ",\"seed\":" + std::to_string(seed) + ",\"result\":" + q(S.result) + ",\"reason\":" + q(S.resultReason) + ",\"sec\":" + f1(S.result.empty() ? S.time : S.resultTime) + ",\"wave\":" + std::to_string(S.wave) + ",\"score\":" + f1(S.score) + ",\"subs\":" + std::to_string(R.subs) + ",\"voices\":" + std::to_string(R.voice.played) + ",\"digest\":\"" + std::to_string(R.digest) + "\",\"near\":{"; { bool first = true; for (auto& [k2, v2] : R.nearBy) { o += (first ? "" : ",") + q(k2) + ":[" + f1(v2.in) + "," + f1(v2.all) + "," + f1(v2.worst) + "]"; first = false; } } o += "},\"bad\":[";
    for (size_t i = 0; i < R.bad.size(); i++) o += (i ? "," : "") + R.bad[i]; o += "],\"log\":["; for (size_t i = 0; i < R.log.size(); i++) o += (i ? "," : "") + R.log[i]; std::printf("%s]}\n", o.c_str()); std::fflush(stdout);
  }
}
