// 手把、飛行搖桿的對應和設定精靈。編譯：g++ -std=c++20 -O2 -I ue/Source/AzureRequiem tools/ue/stick_test.cpp ue/Source/AzureRequiem/Input/Azr{InputCore,Sticks,DualSense}.cpp -o <暫存>/st && <暫存>/st
#include "Input/AzrDualSense.h"
#include <cmath>
#include <cstdio>
#include <tuple>
using namespace azr; static int Bad = 0;
static void Ck(bool ok, const char* s) { printf("%s%s\n", ok ? "  通過：" : "  錯：", s); Bad += !ok; }
static bool Eq(double a, double b) { return std::fabs(a - b) < 1e-6; }
int main()
{
	{	// DualSense：三種報告都要讀得對（位元組位置同網頁版 Haptics.ts）
		uint8_t u[64] = {0x01, 0, 255, 128, 127, 0, 255, 9, 0x28, 0x02, 0}; StickState d; bool simple; StickMapper m;
		Ck(ParseDualSense(u, 64, false, d, simple) && !simple, "DualSense USB 報告認得出來"); StickOut o = m.Map({d}); Ck(Eq(o.roll, -1) && Eq(o.pitch, 1) && Eq(o.throttle, 1) && Eq(o.brake, 0) && o.r1 && !o.l1 && d.btn[0] && !d.btn[12], "USB：左搖桿左下、R2 到底、R1、×");
		uint8_t f[78] = {0x31, 0x70, 128, 127, 128, 127, 255, 0, 9, 0x02, 0xA0, 0}; Ck(ParseDualSense(f, 78, true, d, simple) && !simple, "DualSense 藍牙完整模式"); o = m.Map({d}); Ck(Eq(o.brake, 1) && o.throttle == 0 && o.pause && o.view && o.povX == 1 && std::fabs(o.roll) < .01, "藍牙：L2 到底、Options 暫停、R3 換視角、方向鍵右");
		uint8_t q[78] = {0x01, 128, 128, 128, 128, 0x08, 0x01, 0, 0, 255}; Ck(ParseDualSense(q, 78, true, d, simple) && simple && Eq(d.r2, 1) && d.l2 == 0 && d.btn[4], "DualSense 藍牙精簡模式（Windows 補滿成 78 位元組也不會誤認成 USB）");
		const TriggerFx w = TrigWall(.7, 6); Ck(w[0] == 0x21 && w[1] == 0x80 && w[2] == 0x03 && w[3] == 0 && w[4] == 0 && w[5] == 0xA0 && w[6] == 0x2D, "扳機 70% 的阻力牆");
		const auto v = DualSenseOut(true, 3, 25, 51, w, w); printf("  藍牙輸出："); for (uint8_t x : v) printf("%02x", x); printf("\n"); Ck(DualSenseOut(false, 0, 1, 2, w, TrigOff()).size() == 48 && v.size() == 78 && v[1] == 0x30, "輸出長度");
		RumbleMix r; double a, b; r.Pulse(.5, .35, .1, false, 0); r.Mix(1, a, b); Ck(Eq(a, .5), "一秒只有一張時短震動也會送一次"); r.Mix(1.1, a, b); Ck(a == 0, "送完就停");
	}
	StickState ds; ds.id = "054C:09CC#0"; ds.vid = 0x054C; ds.pid = 0x09CC; ds.kind = StickKind::Pad; ds.buttons = 14; ds.has = {1, 1, 1, 1, 1, 1, 0, 0};
	{ StickMapper m; Ck(m.Map({ToStandard(ds, false)}).throttle == 0, "PS4 手把還沒動過，扳機讀到 0 不能當半油門"); ds.ax[3] = -1; ds.ax[4] = 1; ds.ax[0] = .8; ds.ax[1] = 1; ds.btn[5] = ds.btn[1] = true; const StickState q = ToStandard(ds, true); const StickOut o = m.Map({q}); Ck(Eq(o.throttle, 1) && Eq(o.brake, 0) && Eq(o.roll, .8) && Eq(o.pitch, 1) && o.r1 && q.btn[0], "PS4 手把：R2、左搖桿、R1、×"); printf("  %s\n", Describe(q).c_str()); }
	StickState js; js.id = "044F:B10A#0"; js.kind = StickKind::Joystick; js.buttons = 16; js.has = {1, 1, 0, 0, 0, 1, 1, 0}; js.ax[6] = 1;
	{ StickMapper m; StickOut o = m.Map({js}); Ck(o.brake == 0 && o.throttle == 0, "飛行搖桿油門停在最後面，沒動過就不減速"); js.ax[6] = -1; js.ax[5] = -.5; o = m.Map({js}); Ck(Eq(o.throttle, 1) && Eq(o.yaw, -.5), "油門推到最前面＝全油門，扭轉＝方向舵"); js.ax[6] = 0; o = m.Map({js}); Ck(o.throttle == 0 && o.brake == 0, "油門在中間＝維持速度"); js.pov = 90; Ck(Eq(m.Map({js}).lookX, 1), "苦力帽往右看"); js.pov = -1; }
	StickState th; th.id = "044F:0404#0"; th.kind = StickKind::Other; th.buttons = 32; th.has = {1, 1, 1, 0, 0, 0, 0, 0}; th.ax[2] = 1; js.ax = {}; js.ax[6] = 1;
	{ StickMapper m; th.ax[0] = .9; Ck(m.Map({js, th}).roll == 0, "分離式油門座不會被當成滾轉"); th.ax[0] = 0; }
	{
		StickWizard w; w.Begin({js, th}, StickBinds()); auto Run = [&](double s) { bool d = false; for (double t = 0; t < s; t += .1) d |= w.Update({js, th}, .1); return d; };
		js.ax[0] = 1; Run(.4); js.ax[0] = 0; Run(1); js.ax[1] = 1; Run(.4); js.ax[1] = 0; Run(1); w.Skip({js, th}); Run(1); th.ax[2] = -1; Run(1.2); js.btn[3] = true; Run(.3); js.btn[3] = false; Run(1); js.btn[4] = true; Run(.3); js.btn[4] = false; Run(1); js.btn[0] = true; Run(.3); js.btn[0] = false; Run(1); bool done = false; for (int i = SA_Fire; i < SA_Count; i++) { done = w.Skip({js, th}); Run(1); }
		const StickBinds& b = w.result; Ck(done && !w.Active() && b[SA_Roll].axis == 0 && b[SA_Pitch].axis == 1 && b[SA_Pitch].sign == 1 && !b[SA_Yaw].Set() && b[SA_Throttle].dev == th.id && b[SA_Throttle].axis == 2 && b[SA_Throttle].sign == -1 && b[SA_View].button == 3 && b[SA_Respawn].button == 4, "設定精靈：兩支裝置分開設、可跳過");
		StickMapper m; for (int i = 0; i < SA_Count; i++) m.binds[i] = BindFromText(BindToText(b[i])); m.Map({js, th}); th.ax[2] = .9; js.ax[0] = -.7; m.Map({js, th}); th.ax[2] = -1; const StickOut o = m.Map({js, th}); Ck(Eq(o.throttle, 1) && Eq(o.roll, -.7), "設定存檔、讀回來照樣能用");
	}
	{	// 武器的按鍵：組合鍵和長按照網頁版 Input.ts
		CombatKeys k; StickOut n, p; auto Run = [&](const StickOut& a, double s, bool live = true) { CombatPress o; for (double t = 0; t < s; t += 1 / 60.) { const CombatPress q = k.Step(a, n, 1 / 60., live); o.gun |= q.gun; o.fire |= q.fire; o.flare |= q.flare; o.target |= q.target; o.track |= q.track; o.view |= q.view; o.weapon |= q.weapon; if (q.order) o.order = q.order; } return o; };
		p.gun = true; Ck(!Run(p, 1).gun, "選單按著的 × 沒放開前不會開砲"); Run(n, .5); Ck(Run(p, .1).gun, "放開後就能開砲"); Run(n, .1);
		p = {}; p.view = true; CombatPress o = Run(p, .1); Ck(!o.view && !o.flare, "R3 剛按下先等一下"); p.l3 = true; o = Run(p, .3); const CombatPress o2 = Run(p, 1); Ck(o.flare && !o.view && !o2.flare, "L3＋R3 放一次熱焰彈，不換視角"); Run(n, .1);
		p = {}; p.view = true; Ck(Run(p, .3).view, "單獨 R3 換視角"); Run(n, .1);
		for (const auto& [x, y, c] : {std::tuple{0, 1, 'U'}, {0, -1, 'D'}, {-1, 0, 'L'}, {1, 0, 'R'}}) { p = {}; p.povX = x; p.povY = y; const char First = Run(p, .1).order, Held = Run(p, .5).order; Ck(First == c && !Held, "方向鍵是僚機命令，按住只算一次"); Run(n, .1); }
		p = {}; p.target = true; o = Run(p, .2); Ck(!o.target && !o.track && Run(n, .1).target, "△ 短按放開才換目標"); Ck(Run(p, .5).track && !Run(n, .1).target, "△ 長按看著目標，放開不換"); Ck(!Run(p, 1, false).track, "暫停時不作用");
	}
	{ StickWizard w; StickBinds one; w.Begin({js}, one); js.ax[0] = 1; for (int i = 0; i < 2; i++) w.Update({js}, 1.0); js.ax[0] = 0; for (int i = 0; i < 3; i++) w.Update({js}, 1.0); Ck(w.Step() == SA_Pitch, "畫面每秒只有 1 張時，精靈也走得下去"); }
	Ck(!BindFromText("壞掉的字").Set() && !BindFromText("").Set() && !BindFromText("x|a|9|1").Set() && !BindFromText("|||").Set(), "壞掉的設定檔不會當掉");
	printf(Bad ? "有 %d 項錯\n" : "全部通過\n", Bad); return Bad;
}
