// 手把／鍵盤原始值 → 輸入處理 → 飛行 → 鏡頭，C++ 版與網頁版逐格比對（參考檔由 run-export-controls.mjs 產生，跑的是網頁版原本的程式）。
// 編譯：g++ -std=c++20 -O2 -DAZR_WEB_TURN -I ue/Source/AzureRequiem tools/ue/controls_parity_test.cpp ue/Source/AzureRequiem/Flight/*.cpp ue/Source/AzureRequiem/Input/AzrInputCore.cpp -o <暫存>/ctl && <暫存>/ctl <資料夾>/controls_golden.csv
// 只比計算核心。按鍵接到哪個功能、讀不讀得到真手把，不在這個測試裡。
#include "Flight/AzrCameraCore.h"
#include "Flight/AzrFlightData.generated.h"
#include "Input/AzrInputCore.h"
#include <cstdio>
#include <cstdlib>
#include <cmath>
#include <fstream>
#include <string>
#include <vector>
using namespace azr;
int main(int argc, char** argv)
{
	std::ifstream f(argc > 1 ? argv[1] : ""); std::string line; if (!std::getline(f, line)) { std::puts("讀不到參考檔"); return 2; }
	const char* Names[6] = {"手把 1", "手把 2", "手把＋右搖桿看四周", "手把＋鍵盤混用", "只用鍵盤", "機鼻視角"}; const FlightCommon C = MakeFlightCommon(); AircraftDef D; for (int i = 0; i < AircraftCount(); i++) if (MakeAircraft(i).id == "F-14") D = MakeAircraft(i);
	CameraDef cd; cd.chase = V3(0, 5.6, 33); cd.nose = V3(0, 1.6, -6.8); FlightInputProcessor in; ChaseCamera cam; AircraftState s; int cur = -1, bad = 0, rows = 0; double e[6] = {}, camMaxAt = 0;
	auto Report = [&] { if (cur < 0) return; const bool ok = e[0] < 1e-6 && e[1] < .01 && e[2] < 1e-6 && e[3] < .01 && e[4] < 1e-5 && e[5] < 1e-3; bad += !ok; printf("%s%s：%d 格，最大差：桿與扳機 %.2g、位置 %.2g m、姿態 %.2g、鏡頭位置 %.2g m（第 %.0f 格起）、鏡頭方向 %.2g、視角 %.2g 度\n", ok ? "  一致：" : "  不同：", Names[cur], rows, e[0], e[1], e[2], e[3], camMaxAt, e[4], e[5]); };
	auto Up = [](double& m, double v) { if (!(v <= m)) m = v; };
	while (std::getline(f, line))
	{
		std::vector<double> v; const char* p = line.c_str(); for (char* q; *p; p = *q ? q + 1 : q) v.push_back(std::strtod(p, &q));
		if (v.size() < 49) { printf("欄數不對 %zu\n", v.size()); return 2; }
		if (int(v[0]) != cur) { Report(); cur = int(v[0]); rows = 0; camMaxAt = -1; for (double& x : e) x = 0; in = {}; cam = {}; cam.shakeEnabled = false; cam.noseView = cur == 5; s = {}; s.pos = V3(0, 3000, 0); s.SetHeading(90); s.UpdateAxes(); s.speed = D.cruiseSpeed; s.vel = V3(s.fwd.x * s.speed, s.fwd.y * s.speed, s.fwd.z * s.speed); }
		RawFlightInput r; r.hasPad = true; r.padRoll = v[2]; r.padPitch = v[3]; r.padThrottle = v[6]; r.padBrake = v[7]; r.padL1 = v[8] > 0; r.padR1 = v[9] > 0;
		r.kPitchUp = v[10] > 0; r.kPitchDown = v[11] > 0; r.kRollL = v[12] > 0; r.kRollR = v[13] > 0; r.kThrottle = v[14] > 0; r.kBrake = v[15] > 0; r.kYawL = v[16] > 0; r.kYawR = v[17] > 0; r.kHighG = v[18] > 0; r.kAutoLevel = v[19] > 0;
		const double H = 1 / 60.; const ControlInput c = in.Poll(r, H); const double got[7] = {c.pitch, c.roll, c.yaw, c.throttle, c.brake, double(c.highG), double(c.autoLevel)}; for (int i = 0; i < 7; i++) Up(e[0], std::fabs(got[i] - v[20 + i]));
		StepFlight(s, D, C, kHardCeilingFt, c, H); const CameraOut o = cam.Update(H, s, D, C, cd, v[47], v[48], [](double, double) { return -1e9; });
		Up(e[1], std::hypot(s.pos.x - v[27], s.pos.y - v[28], s.pos.z - v[29])); Up(e[2], 1 - std::fabs(s.quat.x * v[30] + s.quat.y * v[31] + s.quat.z * v[32] + s.quat.w * v[33]));
		const double ce = std::hypot(o.pos.x - v[39], o.pos.y - v[40], o.pos.z - v[41]); if (ce > .01 && camMaxAt < 0) camMaxAt = v[1]; Up(e[3], ce); Up(e[4], 1 - std::fabs(o.quat.x * v[42] + o.quat.y * v[43] + o.quat.z * v[44] + o.quat.w * v[45])); Up(e[5], std::fabs(o.fovDeg - v[46]));
		if (s.pos.y < 300) s.pos.y = 3000; rows++;
	}
	Report(); printf(bad ? "%d 串不同\n" : "全部一致\n", bad); return bad;
}
