// 演出的鏡頭（開場的 Lumen 編隊、地獄犬登場）：移植自 src/main.ts 的 cineCamera、frameSubject。純 C++，不依賴 UE
//   演出開始那一刻記下方向、編隊的中心和大小，之後鏡頭只看過了幾秒，跟著帶頭那架平移
//   第二關的 anzu（登場）、repair（奈米修復）繞著 ANZU 轉；墜機那一段在 AzrCrashCam.h
#pragma once
#include "../Flight/AzrCameraCore.h"
#include "../Sim/AzrSim.h"
#include "../Sim/AzrStingray.h"
#include "../Sim/AzrTerrain.h"

namespace azrcine
{
using azr::sim::Vector3;
inline double Smooth(double x, double a, double b) { x = std::min(1., std::max(0., (x - a) / (b - a))); return x * x * (3 - 2 * x); }
inline double L(double a, double b, double u) { return a + (b - a) * u; }

/** 看著 target，再把鏡頭轉開，讓它落在畫面的 (sx, sy)（−1～1，右和上是正） */
inline void Look(azr::CameraOut& o, const Vector3& at, const Vector3& target, double aspect, double sx, double sy)
{
	const double vt = std::tan(o.fovDeg * 3.14159265358979323846 / 360), yaw = std::atan(sx * vt * aspect), pitch = -std::atan(sy * vt);
	Vector3 b(at.x - target.x, at.y - target.y, at.z - target.z); b.normalize(); Vector3 r(b.z, 0, -b.x); r.normalize(); Vector3 u(b.y * r.z - b.z * r.y, b.z * r.x - b.x * r.z, b.x * r.y - b.y * r.x);      // r＝上 × b，u＝b × r
	const auto turn = [](Vector3& p, Vector3& q, double a) { const double c = std::cos(a), s = std::sin(a); const Vector3 P(p.x * c + q.x * s, p.y * c + q.y * s, p.z * c + q.z * s), Q(q.x * c - p.x * s, q.y * c - p.y * s, q.z * c - p.z * s); p = P; q = Q; };
	turn(b, r, yaw); turn(u, b, pitch);      // 繞自己的 y 軸，再繞自己的 x 軸
	const double t = r.x + u.y + b.z; azr::Q4& q = o.quat; o.pos = azr::V3(at.x, at.y, at.z);
	if (t > 0) { const double s = .5 / std::sqrt(t + 1); q.w = .25 / s; q.x = (u.z - b.y) * s; q.y = (b.x - r.z) * s; q.z = (r.y - u.x) * s; }
	else if (r.x > u.y && r.x > b.z) { const double s = 2 * std::sqrt(1 + r.x - u.y - b.z); q.w = (u.z - b.y) / s; q.x = .25 * s; q.y = (u.x + r.y) / s; q.z = (b.x + r.z) / s; }
	else if (u.y > b.z) { const double s = 2 * std::sqrt(1 + u.y - r.x - b.z); q.w = (b.x - r.z) / s; q.x = (u.x + r.y) / s; q.y = .25 * s; q.z = (b.y + u.z) / s; }
	else { const double s = 2 * std::sqrt(1 + b.z - r.x - u.y); q.w = (r.y - u.x) / s; q.x = (b.x + r.z) / s; q.y = (b.y + u.z) / s; q.z = .25 * s; }
}

class Camera
{
public:
	void Reset() { bOn = false; }
	/** back：畫的這一格比模擬慢幾秒（負的）。沒有演出、或對象都不在了回傳 false，用原本的鏡頭 */
	bool Frame(const azr::sim::Sim& sim, double back, double aspect, azr::CameraOut& out)
	{
		if (!sim.cine()) { bOn = false; return false; } const auto& c = *sim.cine(); if (sim.s2 && (c.name == "anzu" || c.name == "repair")) { Boss(*sim.s2, c.name, c.t0, sim.time + back, back, aspect, out); return true; }
		std::vector<const azr::sim::Aircraft*> units; for (const auto* a : c.target) if (a->active()) units.push_back(a); if (units.empty()) return false;
		const azr::sim::Aircraft* lead = units[0]; for (const auto* a : units) if (a->isPlayer || a->pilot == "TYRANT") { lead = a; break; }
		if (!bOn || Name != c.name || T0 != c.t0)
		{
			bOn = true; Name = c.name; T0 = c.t0; Vector3 m(0, 0, 0); for (const auto* a : units) m.add(a->pos()); m.multiplyScalar(1. / double(units.size())); R = 0; for (const auto* a : units) R = std::max(R, a->pos().distanceTo(m)); if (R > 400) { m.copy(lead->pos()); R = 40; }
			Fw = Vector3(lead->state.fwd.x, 0, lead->state.fwd.z); if (Fw.lengthSq() < 1e-6) Fw.set(1, 0, 0); Fw.normalize(); Rt = Vector3(-Fw.z, 0, Fw.x); Off = Vector3(m.x - lead->pos().x, m.y - lead->pos().y, m.z - lead->pos().z); R = std::max(25., R);
		}
		const Vector3 p = lead->pos(), v = lead->vel(), ctr(p.x + v.x * back + Off.x, p.y + v.y * back + Off.y, p.z + v.z * back + Off.z); const bool intro = c.name == "intro";
		const double u = Smooth(sim.time + back - c.t0, 0, intro ? 10 : 17), ang = intro ? L(2.5, 1.45, u) : L(.75, .3, u), side = intro ? -1 : 1, D = intro ? R * 2.4 + 70 : R * 2.9 + 90, el = (intro ? L(20, 11, u) : L(14, 8, u)) * 3.14159265358979323846 / 180;
		const double f = std::cos(ang) * D * std::cos(el), s = std::sin(ang) * D * std::cos(el) * side; Vector3 at(ctr.x + Fw.x * f + Rt.x * s, ctr.y + D * std::sin(el), ctr.z + Fw.z * f + Rt.z * s); at.y = std::max(at.y, azr::sim::terrainHeight(at.x, at.z) + 30);
		out.fovDeg = 45; const Vector3 to(ctr.x + Fw.x * R * .3, ctr.y, ctr.z + Fw.z * R * .3); if (intro) Look(out, at, to, aspect, L(.3, .16, u), L(.2, .12, u)); else Look(out, at, to, aspect, L(-.26, -.08, u), L(.18, .12, u)); return true;
	}

private:
	/** 鏡頭只看過了幾秒，方向在開始那一刻記下，不跟著 ANZU 的航向晃 */
	void Boss(const azr::sim::StingrayDirector& b, const std::string& name, double t0, double now, double back, double aspect, azr::CameraOut& out)
	{
		if (!bOn || Name != name || T0 != t0) { bOn = true; Name = name; T0 = t0; Fw = Vector3(b.fwd.x, 0, b.fwd.z); if (Fw.lengthSq() < 1e-6) Fw.set(1, 0, 0); Fw.normalize(); Rt = Vector3(-Fw.z, 0, Fw.x); }
		const bool anzu = name == "anzu"; const double e = now - t0, u = Smooth(e, 0, anzu ? azr::sim::ANZU_CINE_SEC : 30), ang = anzu ? L(.55, 2.35, u) : .7 + .12 * std::max(0., e - 1.5 * (1 - std::exp(-e / 1.5))), D = anzu ? L(1125, 940, u) : L(850, 650, u);
		const double el = (anzu ? L(14, 22, u) : L(24, 16, Smooth(e, 0, 60))) * 3.14159265358979323846 / 180, f = std::cos(ang) * D * std::cos(el), s = std::sin(ang) * D * std::cos(el); const Vector3 c(b.pos.x + b.vel.x * back, b.pos.y + b.vel.y * back, b.pos.z + b.vel.z * back);
		out.fovDeg = 50; const Vector3 at(c.x + Fw.x * f + Rt.x * s, c.y + D * std::sin(el), c.z + Fw.z * f + Rt.z * s);
		if (anzu) Look(out, at, Vector3(c.x + Fw.x * 120, c.y + 20, c.z + Fw.z * 120), aspect, L(.3, .22, u), L(.24, .3, u)); else Look(out, at, Vector3(c.x, c.y + 30, c.z), aspect, 0, .04);
	}
	bool bOn = false; std::string Name; double T0 = 0, R = 0; Vector3 Fw, Rt, Off;
};
}  // namespace azrcine
