// 三段登場演出（開場 Lumen、地獄犬、ANZU）不開 Unreal 先走一遍：用遊戲自己的 Sim、Radio、azrcine::Camera。
//   用法：cine_track <islands 資料夾> <repo 根目錄> <voice.bin> <intro|cerbCut|anzu> [每秒幾格＝30]
//   一行一格的 JSON：t（演出第幾秒）、cam（位置、四元數、直向視角）、units（機種、位置、速度、機頭、機背）、sub（正在說誰）、clear（離最近飛機、離地）
#include <cstdlib>
#include "../../../ue/Source/AzureRequiem/Game/AzrCineCore.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrAIController.h"
#include "../../../ue/Source/AzureRequiem/Sim/AzrRadio.h"
#include "../../../ue/Source/AzureRequiem/Flight/AzrCameraCore.h"
#include "../../../ue/Source/AzureRequiem/Flight/AzrFlightCore.h"
#include "../../../ue/Source/AzureRequiem/Flight/AzrFlightData.generated.h"
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
using namespace azr; using namespace azr::sim; using json::Value;
static std::map<std::string, double> Clips;
struct Voice : RadioVoiceHost {
  Sim* sim = nullptr; struct P { double at; std::string file; std::function<void()> f; }; std::optional<P> now;
  static std::string key(std::string f) { if (f.size() > 4 && f.substr(f.size() - 4) == ".mp3") f.resize(f.size() - 4); return f; }
  bool hasRecording(const std::string& f) const override { return Clips.count(key(f)); }
  double duration(const std::string& f) const override { const auto i = Clips.find(key(f)); return i == Clips.end() ? 0 : i->second; }
  bool play(const std::string& f, double, double, std::function<void()> end) override { if (!Clips.count(key(f))) return false; now = P{sim->time + duration(f), f, std::move(end)}; return true; }
  void radioStatic(double, double) override { now.reset(); }
  void stop() override { now.reset(); }
  void setPaused(bool) override {}
};
int main(int n, char** v) {
  if (n < 5) { std::printf("用法見檔頭\n"); return 2; }
  const std::string isl = v[1], root = v[2], what = v[4]; const int fps = n > 5 ? std::atoi(v[5]) : 30; const bool two = what == "anzu"; const double Aspect = 16 / 9.;
  { std::ifstream f(v[3], std::ios::binary); char h[12]; f.read(h, 12); uint32_t len; std::memcpy(&len, h + 8, 4); std::string d(len, 0); f.read(d.data(), len); const Value j = json::parse(d); const Value& a = j["files"]; for (size_t i = 0; i < a.size(); i++) Clips[a[i][0].asString()] = a[i][3].asNumber(); }
  InitSimData(); MissionStore::load(root + "/data/mission-script.json", root + "/data/radio-lines.json");
  if (!TerrainLoadBinFile("D01", isl + "/islands.bin") || !TerrainLoadBinFile("D02", isl + "/islands_d02.bin")) { std::printf("讀不到島\n"); return 2; }
  MissionRoster r = defaultRoster(); r.settings.story = true; r.settings.mission = two ? "D02" : "D01"; r.allies[0].aircraft = "F-14"; if (two) { r.settings.altitude = jsRound(20000 * .3048); r.waves = mission2Waves(); } else if (std::getenv("CINE_ALT")) r.settings.altitude = std::atof(std::getenv("CINE_ALT"));
  azr3::Random::seed(std::getenv("CINE_SEED") ? std::atoi(std::getenv("CINE_SEED")) : 1); Voice voice; Sim sim(r); voice.sim = &sim; azr3::Random::seed(std::getenv("CINE_SEED") ? 1000 + std::atoi(std::getenv("CINE_SEED")) : 1001); Radio radio{RadioSettings()}; radio.audio = &voice; sim.formUpWingmen(); sim.player->ai = std::make_unique<AIController>(sim.player, &sim, 0, true); sim.cheats.noDamage = true;
  ChaseCamera chase; chase.viewFov = 62; CameraDef cd; cd.chase = V3(0, 5.6, 33); cd.nose = V3(0, 1.6, -6.8); const FlightCommon common = MakeFlightCommon(); AircraftDef f14; for (int i = 0; i < AircraftCount(); i++) if (MakeAircraft(i).id == "F-14") f14 = MakeAircraft(i);      // 遊戲的追尾視角：開場最後要滑回它
  azrcine::Camera cam; bool jumped = false; double nearest = 1e9, lowest = 1e9; int row = 0; bool was = false;
  for (int step = 0; sim.time < 200; step++) {
    if (!jumped && sim.time > 11) { if (what == "cerbCut") { sim.story.d1->debugCerbCut(); jumped = true; } else if (two && sim.time > 12) { sim.s2->debugAnzuCut(); jumped = true; } }
    radio.update(1. / 60, sim); sim.step(1. / 60); if (voice.now && sim.time >= voice.now->at) { const auto fn = std::move(voice.now->f); voice.now.reset(); if (fn) fn(); }
    for (size_t i = 0; i < sim.events.size(); i++) { const SimEvent e = sim.events[i]; radio.onEvent(e, sim); } sim.events.clear();
    AircraftState me; const auto& fs = sim.player->state; const auto v3 = [](const Vector3& a) { return V3(a.x, a.y, a.z); }; me.pos = v3(sim.player->pos()); me.vel = v3(sim.player->vel()); me.fwd = v3(fs.fwd); me.up = v3(fs.up); me.right = V3(fs.fwd.y * fs.up.z - fs.fwd.z * fs.up.y, fs.fwd.z * fs.up.x - fs.fwd.x * fs.up.z, fs.fwd.x * fs.up.y - fs.fwd.y * fs.up.x); me.speed = std::sqrt(me.vel.x * me.vel.x + me.vel.y * me.vel.y + me.vel.z * me.vel.z);
    const CameraOut home = chase.Update(1. / 60, me, f14, common, cd, 0, 0, [](double x, double z) { return terrainHeight(x, z); });
    const bool on = sim.cine() && sim.cine()->name == what; if (!on) { if (was) break; continue; } was = true; if (step % (60 / fps)) continue;
    CameraOut c = home; if (!cam.Frame(sim, 0, Aspect, c)) continue; const double T = sim.time - sim.cine()->t0; std::string s;
    char b[400]; std::snprintf(b, sizeof b, "{\"t\":%.4f,\"cam\":[%.3f,%.3f,%.3f,%.7f,%.7f,%.7f,%.7f,%.3f],\"units\":[", T, c.pos.x, c.pos.y, c.pos.z, c.quat.x, c.quat.y, c.quat.z, c.quat.w, c.fovDeg); s = b; double near = 1e9;
    auto unit = [&](const std::string& id, const Vector3& p, const Vector3& ve, const Vector3& f, const Vector3& u) { std::snprintf(b, sizeof b, "%s[\"%s\",%.3f,%.3f,%.3f,%.3f,%.3f,%.3f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f]", s.back() == '[' ? "" : ",", id.c_str(), p.x, p.y, p.z, ve.x, ve.y, ve.z, f.x, f.y, f.z, u.x, u.y, u.z); s += b; near = std::min(near, std::sqrt((p.x - c.pos.x) * (p.x - c.pos.x) + (p.y - c.pos.y) * (p.y - c.pos.y) + (p.z - c.pos.z) * (p.z - c.pos.z))); };
    if (two) unit("ANZU", sim.s2->pos, sim.s2->vel, sim.s2->fwd, Vector3(0, 1, 0)); else for (const Aircraft* a : sim.cine()->target) unit(a->def->id, a->pos(), a->vel(), a->state.fwd, a->state.up);
    const double land = c.pos.y - terrainHeight(c.pos.x, c.pos.z); nearest = std::min(nearest, near); lowest = std::min(lowest, land); const auto& say = radio.current;
    std::snprintf(b, sizeof b, "],\"near\":%.1f,\"land\":%.1f,\"sub\":\"%s\"}", near, land, say ? say->who.c_str() : ""); s += b; std::puts(s.c_str()); row++;
  }
  std::fprintf(stderr, "%s：%d 格，鏡頭離飛機中心最近 %.1f m、離地最低 %.1f m\n", what.c_str(), row, nearest, lowest); return row ? 0 : 1;
}
