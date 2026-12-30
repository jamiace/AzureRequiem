// 俯仰整條路：Unreal 的走法（DualSense 報告 → StickMapper → 固定 1/60 秒 → 前後步補間 → 鏡頭 → 機身姿態），跑 export-pitch.ts 同一串。輸出 pitch_ue.csv（直向視角 30 度）、pitch_ue62.csv
//   用法見 tools/ue/pitch_compare.sh
#include "../../ue/Source/AzureRequiem/Flight/AzrCameraCore.h"
#include "../../ue/Source/AzureRequiem/Flight/AzrFlightData.generated.h"
#include "../../ue/Source/AzureRequiem/Game/AzrJetBridge.h"
#include "../../ue/Source/AzureRequiem/Input/AzrDualSense.h"
#include "../../ue/Source/AzureRequiem/Input/AzrInputCore.h"
#include "../../ue/Source/AzureRequiem/Input/AzrSticks.h"
#include <cstdio>
#include <fstream>
#include <sstream>
using namespace azr; namespace pl = azrw::plane;
static V3 Un(const Q4& q, const V3& v) { const V3 u(-q.x, -q.y, -q.z); const V3 t(2 * (u.y * v.z - u.z * v.y), 2 * (u.z * v.x - u.x * v.z), 2 * (u.x * v.y - u.y * v.x)); return V3(v.x + q.w * t.x + u.y * t.z - u.z * t.y, v.y + q.w * t.y + u.z * t.x - u.x * t.z, v.z + q.w * t.z + u.x * t.y - u.y * t.x); }
int main(int argc, char** argv)
{
	if (argc < 2) return 2; const double Cap = argc > 2 ? atof(argv[2]) : .05; /* 一格最多走幾秒（遊戲和網頁版都是 .05） */ const std::string Dir = argv[1]; std::vector<std::vector<double>> Fr; { std::ifstream In(Dir + "/pitch_frames.txt"); std::string L; while (std::getline(In, L)) { std::istringstream S(L); std::vector<double> V; double X; while (S >> X) V.push_back(X); if (!V.empty()) Fr.push_back(V); } } if (Fr.size() != 3) { puts("沒有 pitch_frames.txt"); return 2; }
	azr::AircraftDef Def; for (int i = 0; i < AircraftCount(); i++) if (MakeAircraft(i).id == "F-14") Def = MakeAircraft(i);
	const FlightCommon C = MakeFlightCommon(); constexpr double Step = 1 / 60., Deg = 57.29577951308232; azr::CameraDef Cd; Cd.chase = V3(0, 5.6, 33); Cd.nose = V3(0, 1.6, -6.8);
	struct Case { const char* n; int ly, r2, l2; }; const Case Cs[] = {{"pull", 255, 128, 0}, {"pullAB", 255, 255, 0}, {"highG", 255, 255, 255}, {"push", 0, 128, 0}, {"half", 192, 128, 0}};
	for (const double View : {30., 62.})
	{
		FILE* F = fopen((Dir + (View < 40 ? "/pitch_ue.csv" : "/pitch_ue62.csv")).c_str(), "w"); fputs("case,kt,mode,t,simt,raw,stick,rate,nose,g,speed,shown,camPitch,fov,scr\n", F);
		for (const Case& K : Cs) for (const int Kt : {300, 420, 600}) for (int M = 0; M < 3; M++)
		{
			AircraftState Air; const double V = Kt / 1.94384; Air.pos = V3(30000, 3000, 30000); Air.SetHeading(0); Air.UpdateAxes(); Air.speed = V; Air.vel = V3(Air.fwd.x * V, Air.fwd.y * V, Air.fwd.z * V); Air.throttle = .5;
			FlightInputProcessor In; StickMapper Map; ChaseCamera Cam; Cam.shakeEnabled = false; Cam.viewFov = View; pl::PlanePath Path; Path.Push(azrjet::ToPlane(Air)); double Acc = Step, t = 0, Turned = 0, Time = 0; V3 Was = Air.fwd; ControlInput I;
			for (const double T : Fr[M])
			{
				const bool On = t >= 1 && t < 4; uint8_t B[64] = {0x01, 128, uint8_t(On ? K.ly : 128), 128, 128, uint8_t(On ? K.l2 : 0), uint8_t(K.r2), 0, 8}; StickState S; bool Simple = false; S.id = "T"; ParseDualSense(B, 64, false, S, Simple);
				const StickOut O = Map.Map({S}); RawFlightInput R; R.hasPad = true; R.padPitch = O.pitch; R.padRoll = O.roll; R.padYaw = O.yaw; R.padThrottle = O.throttle; R.padBrake = O.brake; R.padL1 = O.l1; R.padR1 = O.r1;
				const double Dt = std::min(T, Cap); for (Acc += Dt; Acc > Step + 1e-9; Acc -= Step) { I = In.Poll(R, Step); StepFlight(Air, Def, C, kHardCeilingFt, I, Step); Path.Push(azrjet::ToPlane(Air)); Time += Step; }
				const pl::PlaneState P = Path.At(Path.End() - Step + Acc); AircraftState Now = Air; Now.pos = azrjet::W(P.pos); Now.fwd = azrjet::W(P.camFwd); Now.up = azrjet::W(P.camUp);
				const CameraOut Co = Cam.Update(Dt, Now, Def, C, Cd, 0, 0, [](double, double) { return -1e9; });
				{ const V3 Rt(Now.fwd.y * Now.up.z - Now.fwd.z * Now.up.y, Now.fwd.z * Now.up.x - Now.fwd.x * Now.up.z, Now.fwd.x * Now.up.y - Now.fwd.y * Now.up.x), X(Was.y * Now.fwd.z - Was.z * Now.fwd.y, Was.z * Now.fwd.x - Was.x * Now.fwd.z, Was.x * Now.fwd.y - Was.y * Now.fwd.x); Turned += std::atan2(X.x * Rt.x + X.y * Rt.y + X.z * Rt.z, Was.x * Now.fwd.x + Was.y * Now.fwd.y + Was.z * Now.fwd.z); Was = Now.fwd; }
				const V3 Nose = azrjet::W(P.fwd), L = Un(Co.quat, Nose); const auto Y = [&](double D) { const V3 Q = Un(Co.quat, V3(Now.pos.x + Nose.x * D - Co.pos.x, Now.pos.y + Nose.y * D - Co.pos.y, Now.pos.z + Nose.z * D - Co.pos.z)); return Q.y / -Q.z / std::tan(Co.fovDeg / 2 / Deg) * 50; };
				t += T; fprintf(F, "%s,%d,%d,%.9f,%.9f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,0,%.6f,%.6f\n", K.n, Kt, M, t, Time - Step + Acc, O.pitch, I.pitch, Air.pitchRate * Deg, Turned * Deg, Air.g, Air.speed * 1.94384, std::atan2(L.y, -L.z) * Deg, Co.fovDeg, Y(9) - Y(-9));
			}
		}
		fclose(F);
	}
	return 0;
}
