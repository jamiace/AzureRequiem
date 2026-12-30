// 手感、飛彈整條路：Unreal 的走法（AzrJetPawn::Tick／SimOnce、FAzrCombat::Step）跑 export-feel.ts 同一串操作。固定 1/60 秒、畫面取前後步補間、玩家由外面飛再抄進 Sim（flyPlayer）
//   用法：先跑 run-sim-parity.sh <資料夾>（留下 o/*.o）和 export-feel.ts，再 g++ -std=c++20 -O2 -I ue/Source/AzureRequiem -I ue/Source/AzrWeather/Public 本檔 <資料夾>/o/*.o Flight/AzrCameraCore.cpp Input/AzrInputCore.cpp；輸出 ue30.csv（直向視角 30 度）、ue62.csv
#include "../../ue/Source/AzureRequiem/Sim/AzrAIController.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrRange.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrTerrain.h"
#include "../../ue/Source/AzureRequiem/Flight/AzrCameraCore.h"
#include "../../ue/Source/AzureRequiem/Flight/AzrFlightData.generated.h"
#include "../../ue/Source/AzureRequiem/Input/AzrInputCore.h"
#include "../../ue/Source/AzureRequiem/Game/AzrJetBridge.h"
#include <cmath>
#include <cstdio>
using namespace azr; using namespace azr::sim; namespace pl = azrw::plane;
struct Case { const char* name; const char* sp1; int sel; bool foe; double tg[6]; void (*stick)(double, double*); };
static void S(double* o, double a, double b, double c) { o[0] = a; o[1] = b; o[2] = c; }
static const Case Cases[] = {
	{"roll", "QAAM", 0, false, {}, [](double t, double* o) { S(o, t >= 1 && t < 3 ? 1 : 0, 0, .5); }},
	{"pull", "QAAM", 0, false, {}, [](double t, double* o) { S(o, t >= 1 && t < 1.7 ? 1 : 0, t >= 1.7 ? 1 : 0, 1); }},
	{"msl_tail", "QAAM", 0, true, {1500, 60, 40, 0, 0, 0}, [](double, double* o) { S(o, 0, 0, .5); }},
	{"msl_turn", "QAAM", 0, true, {1600, 100, 0, 40, .6, .5}, [](double t, double* o) { S(o, t > 1 && t < 1.6 ? .7 : 0, t > 1.6 ? .5 : 0, .6); }},
	{"qaam_side", "QAAM", 1, true, {1100, 700, 100, 330, 0, 0}, [](double, double* o) { S(o, 0, 0, .5); }},
	{"aam4", "4AAM", 1, true, {2600, 300, 200, 180, 0, 0}, [](double, double* o) { S(o, 0, 0, .5); }},
};
int main(int argc, char** argv)
{
	if (argc < 2) return 2;
	const std::string Dir = argv[1]; InitSimData(); if (!TerrainLoadBinFile("D01", Dir + "/islands.bin")) { puts("沒有 islands.bin"); return 2; }
	azr::AircraftDef Def; for (int i = 0; i < AircraftCount(); i++) if (MakeAircraft(i).id == "F-14") Def = MakeAircraft(i);
	const FlightCommon C = MakeFlightCommon(); constexpr double Step = 1 / 60.; azr::CameraDef Cd; Cd.chase = V3(0, 5.6, 33); Cd.nose = V3(0, 1.6, -6.8);
	for (const double View : {30., 62.})
	{
		FILE* F = fopen((Dir + (View < 40 ? "/ue30.csv" : "/ue62.csv")).c_str(), "w"); fputs("case,hz,t,simt,px,py,pz,bank,pitchDeg,speed,cx,cy,cz,qx,qy,qz,qw,fov,mx,my,mz,mspd,mage,tx,ty,tz,fired,lock,done\n", F);
		for (const Case& K : Cases) for (const int Hz : {60, 16, 10})
		{
			MissionRoster R = defaultRoster(); R.allies.resize(1); R.allies[0].aircraft = "F-14"; R.allies[0].std = "MSL"; R.allies[0].sp1 = K.sp1; R.allies[0].sp2.reset(); R.waves.clear(); R.settings.story = false; R.settings.freeFlight = true; R.settings.groundDefenses = false; R.settings.mission = "D01";
			Sim Sm(R); Aircraft& Me = *Sm.player; azr::AircraftState Air; Air.pos = V3(30000, 3000, 30000); Air.SetHeading(0); Air.UpdateAxes(); Air.speed = 250; Air.vel = V3(Air.fwd.x * 250, Air.fwd.y * 250, Air.fwd.z * 250); Air.throttle = .5;
			Aircraft* Foe = nullptr;
			if (K.foe)
			{
				UnitLoadout L; L.slot = "e0"; L.callsign = "FOE"; L.aircraft = "Su-35"; L.std = "MSL"; L.aiStyle = "balanced"; L.pilot = ""; Foe = Sm.make<Aircraft>(&AircraftRegistry::get("Su-35"), "enemy", L);
				Foe->state.pos.set(30000 + K.tg[1], 3000 + K.tg[2], 30000 - K.tg[0]); Foe->state.setHeading(K.tg[3], 0); Foe->state.speed = 230; Foe->state.vel.copy(Foe->state.fwd).multiplyScalar(230); Foe->prevVel.copy(Foe->state.vel); Foe->state.throttle = .5; Foe->spawned = true; Foe->flares = 0; Foe->ai.reset(); Sm.aircraft.push_back(Foe);
			}
			Me.weapons->selected = K.sel; Me.target = Foe; Sm.flyPlayer = [&](Aircraft& A, double) { A.state.fromCore(Air); };
			FlightInputProcessor In; ChaseCamera Cam; Cam.shakeEnabled = false; Cam.viewFov = View; pl::PlanePath Path; Path.Push(azrjet::ToPlane(Air)); azr3::Random::seed(7);
			double Acc = Step, Fired = 0; bool Press = false; Missile* M = nullptr; std::string Done; Vector3 MEnd, MPrev, MPos, FPrev, FPos; double MSpd = 0, MAge = -1; const double T = 1. / Hz; if (Foe) FPrev = FPos = Foe->pos();
			for (int k = 0; k * T < 12; k++)
			{
				double St[3]; K.stick(k * T, St); RawFlightInput Raw; Raw.hasPad = true; Raw.padRoll = St[0]; Raw.padPitch = St[1]; Raw.padThrottle = St[2];
				const bool Lock = !Me.weapons->locks.empty() && Me.weapons->locks[0].locked; if (Foe && !Fired && Lock && k * T >= 2) { Press = true; Fired = k * T; }
				const double Dt = std::min(T, .05); Acc += Dt;
				for (; Acc > Step + 5e-4; Acc -= Step)
				{
					const azr::ControlInput I = In.Poll(Raw, Step); azr::StepFlight(Air, Def, C, kHardCeilingFt, I, Step);
					if (Sm.time == 0) { Me.state.fromCore(Air); Me.prevVel.copy(Me.vel()); }
					Me.input = I; Me.cmdFire = Press; Press = false; if (Foe) { Foe->input.roll = Sm.time < 1 ? K.tg[4] : 0; Foe->input.pitch = K.tg[5]; Foe->input.throttle = .6; }
					Sm.step(Step); Path.Push(azrjet::ToPlane(Air));
					for (const SimEvent& E : Sm.events) { if (E.type == "launch" && E.owner == &Me && !M) M = E.missile; if (E.type == "missileEnd" && E.missile == M && M) { Done = M->outcome; MEnd = M->pos; } } Sm.events.clear();
					if (M && Done.empty()) { MPrev = M->prev; MPos = M->pos; MSpd = M->speed; MAge = M->age; } if (Foe) { FPrev = FPos; FPos = Foe->pos(); }
				}
				const double Fr = std::max(0., Acc / Step); const pl::PlaneState P = Path.At(Path.End() - Step + Acc); azr::AircraftState Now = Air; Now.pos = azrjet::W(P.pos); Now.fwd = azrjet::W(P.camFwd); Now.up = azrjet::W(P.camUp);
				const CameraOut O = Cam.Update(Dt, Now, Def, C, Cd, 0, 0, [](double, double) { return -1e9; });
				const V3 Rt(Now.fwd.y * Now.up.z - Now.fwd.z * Now.up.y, Now.fwd.z * Now.up.x - Now.fwd.x * Now.up.z, Now.fwd.x * Now.up.y - Now.fwd.y * Now.up.x); auto Mix = [Fr](double a, double b) { return a + (b - a) * Fr; };
				fprintf(F, "%s,%d,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,%.6f,%.9f,%.9f,%.9f,%.9f,%.6f,", K.name, Hz, (k + 1) * T, Sm.time - Step + Acc, Now.pos.x, Now.pos.y, Now.pos.z, std::atan2(-Rt.y, Now.up.y) * 57.29577951, std::asin(Now.fwd.y) * 57.29577951, Air.speed, O.pos.x, O.pos.y, O.pos.z, O.quat.x, O.quat.y, O.quat.z, O.quat.w, O.fovDeg);
				if (M && Done.empty()) fprintf(F, "%.6f,%.6f,%.6f,%.6f,%.6f,", Mix(MPrev.x, MPos.x), Mix(MPrev.y, MPos.y), Mix(MPrev.z, MPos.z), MSpd, MAge - Step + Acc); else fprintf(F, "%.6f,%.6f,%.6f,0,-1,", MEnd.x, MEnd.y, MEnd.z);
				fprintf(F, "%.6f,%.6f,%.6f,%.4f,%d,%s\n", Mix(FPrev.x, FPos.x), Mix(FPrev.y, FPos.y), Mix(FPrev.z, FPos.z), Fired, int(Lock), Done.empty() ? "-" : Done.c_str());
			}
		}
		fclose(F);
	}
	return 0;
}
