// 自己操控的 F-14：輸入 → 飛行模型 → 舵面狀態、鏡頭，方向有沒有接反。
// 編譯：g++ -std=c++20 -O2 -I ue/Source/AzureRequiem -I ue/Source/AzrWeather/Public tools/ue/jet_test.cpp ue/Source/AzureRequiem/Flight/*.cpp ue/Source/AzureRequiem/Input/AzrInputCore.cpp -o <暫存>/jet && <暫存>/jet
#include "Game/AzrJetBridge.h"
#include "Flight/AzrCameraCore.h"
#include "Flight/AzrFlightData.generated.h"
#include "Input/AzrInputCore.h"
#include <cstdio>
using namespace azr; namespace pl = azrw::plane; static int Bad = 0;
static void Ck(bool ok, const char* s, double a = 0, double b = 0) { printf("%s%s（%.2f %.2f）\n", ok ? "  通過：" : "  錯：", s, a, b); Bad += !ok; }
int main()
{
	AircraftDef D; for (int i = 0; i < AircraftCount(); i++) if (MakeAircraft(i).id == "F-14") D = MakeAircraft(i); const FlightCommon C = MakeFlightCommon(); const double H = 1 / 60.;
	auto Run = [&](RawFlightInput r, double sec, pl::PlanePath& path) { AircraftState s; s.pos = V3(5298, 1500, 4064); s.SetHeading(90); s.UpdateAxes(); s.speed = D.cruiseSpeed; s.vel = V3(s.fwd.x * s.speed, s.fwd.y * s.speed, s.fwd.z * s.speed); FlightInputProcessor in; path.Clear(); path.Push(azrjet::ToPlane(s)); for (int i = 0; i < sec * 60; i++) { StepFlight(s, D, C, kHardCeilingFt, in.Poll(r, H), H); path.Push(azrjet::ToPlane(s)); } return s; };
	pl::PlanePath P; RawFlightInput r; r.hasPad = true;
	Run(r, 5, P); pl::PlaneState a = P.At(0), b = P.At(P.End()); Ck(std::fabs(a.pos.x + 4064) < 1 && std::fabs(a.pos.y - 5298) < 1 && std::fabs(a.pos.z - 1500) < 1, "起點的北、東、高對得上", a.pos.x, a.pos.y); Ck(b.pos.y - a.pos.y > 800 && std::fabs(b.pos.x - a.pos.x) < 20, "方位 90 往東飛", b.pos.x - a.pos.x, b.pos.y - a.pos.y); Ck(std::fabs(b.pos.z - 1500) < 60, "不碰桿會平飛", b.pos.z, b.speed);
	r.padRoll = 1; Run(r, .5, P); b = P.At(P.End()); const pl::V3 right = pl::Cross(b.up, b.fwd); Ck(right.z < -.2 && b.roll > .5, "往右壓桿：右翼往下", right.z, b.roll);
	r = {}; r.hasPad = true; r.padPitch = 1; Run(r, 2, P); b = P.At(P.End()); Ck(b.fwd.z > .3 && b.pitch > .5 && b.nG > 2, "拉桿：機頭往上、G 變大", b.fwd.z, b.nG);
	r = {}; r.kPitchUp = true; Run(r, 2, P); Ck(P.At(P.End()).fwd.z > .3, "鍵盤 S 也是拉機頭", P.At(P.End()).fwd.z);
	r = {}; r.hasPad = true; r.padL1 = false; r.padR1 = true; Run(r, 3, P); b = P.At(P.End()); Ck(b.fwd.x < -.02 && b.yaw > .3, "R1：機頭往右（朝東時往南）", b.fwd.x, b.yaw);
	r = {}; r.hasPad = true; r.padThrottle = 1; Run(r, 20, P); b = P.At(P.End()); Ck(b.ab > .9 && b.speed > 300 && b.sweep > .5, "R2 到底：後燃器、機翼後掠", b.speed, b.sweep);
	r = {}; r.hasPad = true; r.padBrake = 1; Run(r, 6, P); b = P.At(P.End()); Ck(b.brake > .5 && b.speed < D.cruiseSpeed - 20, "L2：減速板", b.speed, b.brake);
	r = {}; r.hasPad = true; r.padPitch = .4; r.padRoll = .3; const AircraftState s = Run(r, 8, P); ChaseCamera cam; CameraDef cd; cd.chase = V3(0, 5.6, 33); cd.nose = V3(0, 1.6, -6.8); CameraOut o; for (int i = 0; i < 120; i++) o = cam.Update(H, s, D, C, cd, 0, 0, [](double, double) { return 0.; });
	const pl::V3 d = azrjet::N(o.pos) - azrjet::N(s.pos), f = azrjet::N(s.fwd); Ck(pl::Dot(d, f) < -8 && pl::Len(d) < 40, "鏡頭在飛機後面", pl::Dot(d, f), pl::Len(d));
	double mx = 0; for (int i = 0; i < 480; i++) { const auto A = P.At(i * H), B = P.At((i + .5) * H), E = P.At((i + 1) * H); mx = std::max(mx, pl::Len(B.pos - (A.pos + E.pos) * .5)); } Ck(mx < .05, "兩步之間平滑", mx);
	printf(Bad ? "有 %d 項錯\n" : "全部通過\n", Bad); return Bad;
}
