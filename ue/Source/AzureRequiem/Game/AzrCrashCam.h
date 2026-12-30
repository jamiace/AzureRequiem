// ANZU 墜機鏡頭：移植自 src/main.ts 的 crashCamera、src/ui/CamDirector.ts 的 keyStates／buildSmooth、src/data/crashCameraKeys.ts。純 C++，不依賴 UE
//   1. 在 ANZU 右前方（前方 4 km、右方 5,000 ft）海面上 200 ft 等，只轉頭；ANZU 超過鏡頭之後以 400 km/h 追
//   2. 離海面 600 ft 起追到右方 2,000 ft，盯機身中心    3. 大爆炸前 2 秒起往外、往上退，繞 180 度
//   到了第一個關鍵點的時間，改照導演在網頁版用鏡頭導演存的 6 個關鍵點，接手時沿用當下的移動和轉頭速度
#pragma once
#include "Game/AzrCineCore.h"
#include "../Sim/AzrStingray.h"
#include <map>
#include <functional>

namespace azrcine
{
struct Key { double t, f, r, u, yaw, pitch, fov; };      // 相對落海點：f 沿航向、r 右、u 高度（m）；yaw、pitch 相對航向
/** 三次雲形曲線：起點給斜率或自然端點，終點一律自然端點（關鍵點沒有「停」的） */
class Spline
{
public:
	Spline(const std::vector<double>& X, const std::vector<double>& Y, const double* d0) : x(X), y(Y)
	{
		const size_t n = x.size() - 1; h.resize(n); for (size_t i = 0; i < n; i++) h[i] = std::max(1e-4, x[i + 1] - x[i]);
		std::vector<double> a(n + 1), b(n + 1), c(n + 1), d(n + 1); if (!d0) b[0] = 1; else { b[0] = 2 * h[0]; c[0] = h[0]; d[0] = 6 * ((y[1] - y[0]) / h[0] - *d0); }
		for (size_t i = 1; i < n; i++) { a[i] = h[i - 1]; b[i] = 2 * (h[i - 1] + h[i]); c[i] = h[i]; d[i] = 6 * ((y[i + 1] - y[i]) / h[i] - (y[i] - y[i - 1]) / h[i - 1]); }
		b[n] = 1; for (size_t i = 1; i <= n; i++) { const double m = a[i] / b[i - 1]; b[i] -= m * c[i - 1]; d[i] -= m * d[i - 1]; }
		m2.assign(n + 1, 0); m2[n] = d[n] / b[n]; for (size_t i = n; i-- > 0;) m2[i] = (d[i] - c[i] * m2[i + 1]) / b[i];
	}
	double at(double t) const
	{
		const size_t n = x.size() - 1; if (t <= x[0]) return y[0]; if (t >= x[n]) return y[n]; size_t i = 0; while (i < n - 1 && t > x[i + 1]) i++;
		const double hi = h[i], A = x[i + 1] - t, B = t - x[i]; return m2[i] * A * A * A / (6 * hi) + m2[i + 1] * B * B * B / (6 * hi) + (y[i] / hi - m2[i] * hi / 6) * A + (y[i + 1] / hi - m2[i + 1] * hi / 6) * B;
	}

private:
	std::vector<double> x, y, h, m2;
};

class CrashCamera
{
public:
	void Reset() { bOn = false; }
	void Frame(const azr::sim::StingrayDirector& boss, double time, double aspect, azr::CameraOut& out)
	{
		constexpr double FT = .3048, PAN = 400 / 3.6, Half = 3.14159265358979323846; const Vector3 A = boss.pos, hd = boss.crashFlightHeading(), v = boss.vel; const double rx = -hd.z, rz = hd.x;
		const auto floorY = [](double x, double z) { return std::max(200 * FT, azr::sim::terrainHeight(x, z) + 35); };
		if (!bOn || time < lastT - .5) { bOn = true; phase = 1; vel.set(0, 0, 0); lastT = time; tEnd = -1; curve.clear(); bPrev = false; p.set(A.x + hd.x * 4000 + rx * 5000 * FT, 0, A.z + hd.z * 4000 + rz * 5000 * FT); p.y = floorY(p.x, p.z); }
		const double step = std::max(0., std::min(.1, time - lastT)); lastT = time; const double boomAt = boss.crashT >= 0 ? boss.crashT : boss.seaT >= 0 ? boss.seaT + 8 : -1;
		if (phase == 1)
		{
			const double sp = (A.x - p.x) * hd.x + (A.z - p.z) * hd.z >= 0 ? PAN : 0; p.x += hd.x * sp * step; p.z += hd.z * sp * step; p.y = floorY(p.x, p.z); vel.set(hd.x * sp, 0, hd.z * sp);
			const double vl = std::max(1e-9, std::sqrt(v.x * v.x + v.y * v.y + v.z * v.z)), k = 100 * FT / vl; look.set(A.x + v.x * k, A.y + v.y * k, A.z + v.z * k); if (boss.crashAltitude() <= 600 * FT) { phase = 2; t0 = time; from = look; }
		}
		if (phase == 2)
		{
			const double est = boomAt >= 0 ? boomAt - 2 : t0 + 600 * FT / std::max(1., -v.y) + 6, along = (200 - 400 * Smooth(time, t0, std::max(t0 + .1, est))) * FT, dx = A.x + hd.x * along + rx * 2000 * FT - p.x, dz = A.z + hd.z * along + rz * 2000 * FT - p.z, dd = std::hypot(dx, dz);
			const double want = dd > .5 ? std::min(PAN, PAN * dd / 250) : 0, wx = dd > .5 ? dx / dd * want : 0, wz = dd > .5 ? dz / dd * want : 0, kv = 1 - std::exp(-step / .6);
			vel.x += (wx - vel.x) * kv; vel.z += (wz - vel.z) * kv; p.x += vel.x * step; p.z += vel.z * step; p.y = floorY(p.x, p.z); const double q = Smooth(time - t0, 0, 2); look.set(L(from.x, A.x, q), L(from.y, A.y, q), L(from.z, A.z, q));
			if (boomAt >= 0 && time >= boomAt - 2) { phase = 3; t0 = time; mid.set(A.x, 0, A.z); y0 = p.y; ang0 = std::atan2(p.z - mid.z, p.x - mid.x); R0 = std::hypot(p.x - mid.x, p.z - mid.z); tEnd = boomAt + azr::sim::BURN_SEC; }
		}
		if (phase == 3)
		{
			const double e = time - t0, R1 = R0 + 250 * FT * std::min(5., e), ang = ang0 + Half * Smooth(time, t0, std::max(t0 + 1, tEnd));
			p.set(mid.x + std::cos(ang) * R1, 0, mid.z + std::sin(ang) * R1); p.y = std::max(floorY(p.x, p.z), y0 + 200 * FT * std::min(10., e)); look.set(A.x, std::max(A.y, 0.), A.z);
		}
		out.fovDeg = 42; Look(out, p, look, aspect, 0, 0);
		// ---- 接上關鍵點。朝向只有水平角、俯仰角（不傾斜），所以不用四元數
		const auto fr = boss.crashFrame(); const double et = boss.crashElapsed(), hl = std::max(1e-9, std::hypot(fr.h.x, fr.h.z)), hx = fr.h.x / hl, hz = fr.h.z / hl, base = std::atan2(-hx, -hz), start = KEYS()[0].t + shift();
		if (et < start || curve.empty())
		{
			Vector3 d(look.x - p.x, look.y - p.y, look.z - p.z); d.normalize(); Key now{et, (p.x - fr.o.x) * hx + (p.z - fr.o.z) * hz, (p.x - fr.o.x) * -hz + (p.z - fr.o.z) * hx, p.y, wrap(std::atan2(-d.x, -d.z) - base, 0), std::asin(std::max(-1., std::min(1., d.y))), 42};
			if (et >= start)
			{
				std::vector<Key> k{now}; for (size_t i = 1; i < KEYS().size(); i++) { Key q = KEYS()[i]; q.t += shift(); if (q.t <= now.t + .05) { if (i + 1 < KEYS().size()) continue; q.t = now.t + .1; } /* 從中途才開始看（測試跳段、卡很久）：過了的關鍵點不要，不然曲線的時間倒退，鏡頭飛到幾千公里外 */ q.yaw = wrap(q.yaw, k.back().yaw); k.push_back(q); }
				const double dt = now.t - prev.t; const bool bV = bPrev && dt > 1e-3; std::vector<double> xs; for (const Key& q : k) xs.push_back(q.t);
				for (double Key::*c : {&Key::f, &Key::r, &Key::u, &Key::yaw, &Key::pitch, &Key::fov}) { std::vector<double> ys; for (const Key& q : k) ys.push_back(q.*c); const double was = c == &Key::yaw ? wrap(prev.yaw, now.yaw) : prev.*c, d0 = c == &Key::fov ? 0 : (now.*c - was) / (bV ? dt : 1); curve.emplace_back(xs, ys, bV ? &d0 : nullptr); }
			}
			else { prev = now; bPrev = true; }
		}
		if (!curve.empty() && et >= start)
		{
			const double f = curve[0].at(et), r = curve[1].at(et), u = std::max(3., curve[2].at(et)), yaw = base + curve[3].at(et), pt = std::max(-1.55, std::min(1.55, curve[4].at(et))), cy = std::cos(yaw / 2), sy = std::sin(yaw / 2), cp = std::cos(pt / 2), sp = std::sin(pt / 2);
			out.pos = azr::V3(fr.o.x + hx * f - hz * r, u, fr.o.z + hz * f + hx * r); out.quat.x = cy * sp; out.quat.y = sy * cp; out.quat.z = -sy * sp; out.quat.w = cy * cp; out.fovDeg = curve[5].at(et);
		}
	}

private:
	static double wrap(double a, double near) { constexpr double PI2 = 6.28318530717958647692; while (a - near > PI2 / 2) a -= PI2; while (a - near < -PI2 / 2) a += PI2; return a; }
	/** 關鍵點是 ANZU 從 3,200 ft 開始墜時做的；現在 2,700 ft，跟著落海、爆炸一起提早 */
	static double shift() { return -((3200 - azr::sim::CRASH_START_FT) * .3048) / (500 / 3.6 * std::sin(azr::sim::CRASH_DIVE)); }
	static const std::vector<Key>& KEYS()
	{
		static const std::vector<Key> K = [] {
			const double D[6][8] = {{33.218, -1246.27, 1524, 60.96, -.03897, -.62733, .03146, -.77714}, {38.168, 503.79, 276.85, 59.81, .00397, -.98, -.01965, -.19801}, {43.835, 1439.66, 384.06, 65.07, .00047, -.98586, -.00276, -.16752}, {46.535, 1819.66, 616.72, 94.33, -.01328, -.9686, .05304, -.24255}, {56.902, -339.3, 939.91, 193.02, .05026, -.33614, -.01797, -.9403}, {61.335, -649.38, -310.04, 267.67, .12841, .15833, .02077, -.97878}};
			std::vector<Key> o; for (const auto& d : D) { const double n = std::sqrt(d[4] * d[4] + d[5] * d[5] + d[6] * d[6] + d[7] * d[7]), x = d[4] / n, y = d[5] / n, z = d[6] / n, w = d[7] / n, fx = -2 * (x * z + w * y), fy = -2 * (y * z - w * x), fz = -(1 - 2 * (x * x + y * y)); o.push_back({d[0], d[1], d[2], d[3], std::atan2(-fx, -fz), std::asin(std::max(-1., std::min(1., fy))), 42}); }
			return o; }();
		return K;
	}
	bool bOn = false, bPrev = false; int phase = 1; Vector3 p, look, vel, from, mid; double t0 = 0, ang0 = 0, R0 = 0, y0 = 0, lastT = 0, tEnd = -1; Key prev{}; std::vector<Spline> curve;
};
}  // namespace azrcine
