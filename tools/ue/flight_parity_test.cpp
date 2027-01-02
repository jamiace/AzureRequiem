// UE5 驗證：C++ 飛控（ue/Source/AzureRequiem/Flight/AzrFlightCore.cpp）與網頁版 stepFlight 逐格比對
// 編譯：g++ -std=c++17 -O2 -DAZR_WEB_TURN -I ue/Source/AzureRequiem/Flight tools/ue/flight_parity_test.cpp ue/Source/AzureRequiem/Flight/AzrFlightCore.cpp -o <暫存>/parity
// 執行：<暫存>/parity <export-flight 的輸出資料夾>
// 判定：每個機種×情境，位置差 < 1 cm、速度差 < 0.001 m/s、姿態（四元數）差 < 1e-6、狀態旗標（失速、PSM、High-G 階段）每格相同
#include "AzrFlightCore.h"
#include "AzrFlightData.generated.h"
#include <cmath>
#include <cstdio>
#include <fstream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

using namespace azr;
static std::vector<std::string> split(const std::string& s) { std::vector<std::string> o; std::stringstream ss(s); std::string t; while (std::getline(ss, t, ',')) o.push_back(t); return o; }

int main(int argc, char** argv) {
  if (argc < 2) { std::fprintf(stderr, "用法：parity <資料夾>\n"); return 2; }
  const std::string dir = argv[1];
  struct Scn { double alt, speed, pitch, heading; std::string name; };
  std::map<int, Scn> scn;
  { std::ifstream f(dir + "/flight_scenarios.csv"); std::string line; std::getline(f, line);
    while (std::getline(f, line)) { auto c = split(line); if (c.size() < 6) continue; scn[std::stoi(c[0])] = {std::stod(c[2]), std::stod(c[3]), std::stod(c[4]), std::stod(c[5]), c[1]}; } }
  std::ifstream f(dir + "/flight_golden.csv");
  std::string line; std::getline(f, line);
  const FlightCommon C = MakeFlightCommon();
  const double DT = 1.0 / 60;
  int curAc = -1, curScn = -1, fails = 0, groups = 0;
  AircraftDef def; AircraftState s;
  double ePos = 0, eVel = 0, eQ = 0; int flagMis = -1; long rows = 0;
  auto finish = [&]() {
    if (curAc < 0) return;
    groups++;
    const bool ok = ePos < 0.01 && eVel < 1e-3 && eQ < 1e-6 && flagMis < 0;
    if (!ok) fails++;
    std::printf("%-8s %-14s 位置差 %.3g m  速度差 %.3g m/s  姿態差 %.3g  %s%s\n", def.id.c_str(), scn[curScn].name.c_str(), ePos, eVel, eQ,
                ok ? "通過" : "不通過", flagMis >= 0 ? ("（旗標第 " + std::to_string(flagMis) + " 格不同）").c_str() : "");
  };
  while (std::getline(f, line)) {
    auto c = split(line);
    if (c.size() < 34) continue;
    const int ac = std::stoi(c[0]), sc = std::stoi(c[1]), step = std::stoi(c[2]);
    if (ac != curAc || sc != curScn) {
      finish();
      curAc = ac; curScn = sc; ePos = eVel = eQ = 0; flagMis = -1;
      def = MakeAircraft(ac); s = AircraftState();
      const Scn& z = scn[sc];
      s.pos = V3(0, z.alt, 0); s.SetHeading(z.heading, z.pitch);
      s.vel = V3(s.fwd.x * z.speed, s.fwd.y * z.speed, s.fwd.z * z.speed); s.speed = z.speed;
    }
    ControlInput in;
    in.pitch = std::stod(c[3]); in.roll = std::stod(c[4]); in.yaw = std::stod(c[5]); in.throttle = std::stod(c[6]); in.brake = std::stod(c[7]);
    in.highG = std::stod(c[8]) != 0; in.autoLevel = std::stod(c[9]) != 0; in.psm = std::stod(c[10]) != 0;
    StepFlight(s, def, C, kHardCeilingFt, in, DT);
    rows++;
    auto d = [&](int i) { return std::stod(c[i]); };
    ePos = std::max(ePos, std::sqrt(std::pow(s.pos.x - d(11), 2) + std::pow(s.pos.y - d(12), 2) + std::pow(s.pos.z - d(13), 2)));
    // 四元數 q 與 -q 是同一個姿態
    const double dq1 = std::fabs(s.quat.x - d(14)) + std::fabs(s.quat.y - d(15)) + std::fabs(s.quat.z - d(16)) + std::fabs(s.quat.w - d(17));
    const double dq2 = std::fabs(s.quat.x + d(14)) + std::fabs(s.quat.y + d(15)) + std::fabs(s.quat.z + d(16)) + std::fabs(s.quat.w + d(17));
    eQ = std::max(eQ, std::min(dq1, dq2));
    eVel = std::max(eVel, std::sqrt(std::pow(s.vel.x - d(18), 2) + std::pow(s.vel.y - d(19), 2) + std::pow(s.vel.z - d(20), 2)));
    const bool flagOk = (s.stalled ? 1 : 0) == int(std::stod(c[25])) && int(s.psm) == int(std::stod(c[26])) && int(s.hgPhase) == int(std::stod(c[27]));
    if (!flagOk && flagMis < 0) flagMis = step;
  }
  finish();
  std::printf("共 %d 組、%ld 格：%d 組不通過\n", groups, rows, fails);
  return fails == 0 ? 0 : 1;
}
