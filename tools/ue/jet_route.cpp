// 試飛航點：用遊戲的飛行模型離線飛一遍，印出位置、速度、傾斜、在雲裡幾成；檢查有沒有撞海、翻過頭。
//   clang++ -std=c++20 -O2 -w -I ue/Shaders -I ue/Source/AzureRequiem -I ue/Source/AzrWeather/Public tools/ue/jet_route.cpp ue/Source/AzureRequiem/Flight/*.cpp ue/Source/AzureRequiem/Input/AzrInputCore.cpp -o <暫存>/route
//   只比自動推桿順不順（不需要雲形）用 autostick_compare.cpp
//   <暫存>/route <雲形資料夾> <航點檔> <起點 北,東,高,方位> [秒數]
#include "cloud_vol/tex.h"
#define AZR_CPP
static Vol VS, VV; static Noise SH;
#define AZRV_S(u, l) VS.at(u, l, 0)
#define AZRV_V(u, l) F2(VV.at(u, l, 0), VV.at(u, l, 1))
#define AZRV_D(u, l) VV.at(u, l, 2)
#define AZRV_K(u, l) VV.at(u, l, 3)
#define AZRV_N(u, l) SH.at(u, l)
#define AZRV_ARGS int _
#define AZRV_PASS 0
#include "AzrCloudVol.ush"
#include "Game/AzrAutoStick.h"
#include "Flight/AzrFlightData.generated.h"
#include "Input/AzrInputCore.h"
#include <cstdio>
#include <fstream>
#include <sstream>
int main(int c, char** v)
{
	using namespace azr; const std::string d = v[1]; VS.load(d + "/S.u8", 2048, 64, 1); SH.load(d + "/shape.u8", 128); VV.loadV(d);
	azrjet::AutoStick A; std::ifstream F(v[2]); std::string L;
	while (std::getline(F, L)) { if (L.empty() || L[0] == '#') continue; std::replace(L.begin(), L.end(), ',', ' '); std::istringstream S(L); azrjet::WayPoint w; if (S >> w.n >> w.e >> w.h) { S >> w.throttle; A.way.push_back(w); } }
	double n, e, h, az; sscanf(v[3], "%lf,%lf,%lf,%lf", &n, &e, &h, &az); const double END = c > 4 ? atof(v[4]) : 120, H = 1 / 60.;
	AircraftDef D; for (int i = 0; i < AircraftCount(); i++) if (MakeAircraft(i).id == "F-14") D = MakeAircraft(i); const FlightCommon C = MakeFlightCommon();
	AircraftState s; s.pos = V3(e, h, -n); s.SetHeading(az); s.UpdateAxes(); s.speed = D.cruiseSpeed; s.vel = V3(s.fwd.x * s.speed, s.fwd.y * s.speed, s.fwd.z * s.speed); FlightInputProcessor in; RawFlightInput r; r.hasPad = true;
	auto Dist = [&](azrw::plane::V3 p, double t) { return AzrVol_Dist(F3(p.y - 7.2 * t, p.x, p.z), 40.f, 0); };
	double low = 1e9, bank = 0; int cloud = 0, island = 0, sec = 0;
	printf("秒  航點  北      東      高ft  節   方位  右傾 俯仰 G   離雲面m(正＝雲裡)  島在前方幾度(看得到才印)\n");
	for (int i = 0; i <= END * 60; i++)
	{
		const double t = i * H; const auto p = azrjet::N(s.pos), f = azrjet::N(s.fwd); low = std::min(low, p.z); bank = std::max(bank, std::fabs(s.Bank()) * 57.3);
		if (i % 60 == 0)
		{
			const double q = Dist(p, t); sec++; cloud += q > 0; const azrw::plane::V3 I{3750, -7500, 250}; const auto g = I - p; const double rng = azrw::plane::Len(g); bool see = true; for (double k = 100; k < rng && see; k += 60) see = Dist(p + g * (k / rng), t) < 0;
			const double off = std::remainder(std::atan2(g.y, g.x) - std::atan2(f.y, f.x), 6.283185307) * 57.3; const bool on = see && std::fabs(off) < 38; island += on;
			if (i % 180 == 0) printf("%3.0f  %zu  %7.0f %7.0f %6.0f %4.0f %5.0f %5.0f %5.0f %4.1f  %6.0f   %s\n", t, A.next, p.x, p.y, p.z / .3048, s.speed * 1.944, std::fmod(std::atan2(f.y, f.x) * 57.3 + 360, 360), s.Bank() * 57.3, s.PitchAngle() * 57.3, s.g, q, on ? (std::to_string(int(off)) + " 度，" + std::to_string(int(rng / 1000)) + " km").c_str() : "");
		}
		A.Step(s, H); r.padRoll = A.roll; r.padPitch = A.pitch; r.padYaw = A.yaw; r.padThrottle = A.throttle; StepFlight(s, D, C, kHardCeilingFt, in.Poll(r, H), H);
	}
	printf("最低 %.0f m、最大傾斜 %.0f 度、雲裡 %d 秒、看得到島 %d 秒（共 %d 秒）\n", low, bank, cloud, island, sec); return low < 100;
}
