// 艦艇的航跡和浪花：網頁版 src/render/GroundView.ts 照搬（begin 的預鋪、update 的船首船尾水花、buildWake 的三條帶子）。純 C++，網頁座標（x 東、y 上、z 南，公尺）
//   比對：tools/ue/ground_units/run_parity.sh。畫法在 AzrGroundUnits.cpp
#pragma once
#include <algorithm>
#include <cmath>
#include <deque>
#include <cstdint>
#include <vector>

namespace azrwake
{
constexpr double kShipLen = 250, kBow = kShipLen * .475, kStern = kShipLen * .495;      // 船首、船尾離船身中心多遠
constexpr double kWakeLife = 90, kMainLife = kWakeLife * 8, kStep = 1.2;      // 兩側的波、中央的主浪存在幾秒；每隔幾秒記一個點
constexpr double kRebuild = .05;      // 每秒重建 20 次
inline double Kelvin() { return std::tan(19.5 * 3.141592653589793 / 180); }

struct Pt { double x, z, t; };
struct Vert { float x, y, z, a, s; };      // a＝濃度，s＝帶子的哪一邊（−1、1）

/** 船首浪花、船尾的白色水花：一步。Rnd＝0～1 亂數；Emit(x, y, z, vx, vy, vz, 壽命, 起始大小, 結束大小, r, g, b, a, 阻力, 上升) */
template <class R, class E> void Spray(double X, double Z, double Yaw, R&& Rnd, E&& Emit)
{
	const auto Rg = [&](double a, double b) { return a + Rnd() * (b - a); };
	const double fx = std::sin(Yaw), fz = -std::cos(Yaw);
	if (Rnd() < .7) for (const int sd : {-1, 1})
	{
		const double vy = Rg(2, 4), L = Rg(1.2, 2.2); Emit(X + fx * kBow + fz * sd * 2.6, .6, Z + fz * kBow - fx * sd * 2.6, -fz * sd * 6 + fx * 2, vy, fx * sd * 6 + fz * 2, L, 2.5, 9., .95, .97, 1., .5, 2.5, -2.);
	}
	if (Rnd() < .8)
	{
		const double x = X - fx * kStern + Rg(-8, 8), z = Z - fz * kStern + Rg(-8, 8), vy = Rg(1, 3), L = Rg(2.5, 4); Emit(x, .5, z, -fx * 3, vy, -fz * 3, L, 4., 16., .92, .95, .98, .42, 1.5, -1.);
	}
}

class Wake
{
public:
	std::deque<Pt> pts;
	std::vector<Vert> v; std::vector<uint32_t> idx;
	/** 開場時船已經走了一段時間：沿航線往回推，先鋪好一整條主浪 */
	void Start(double cx, double cz, double r, double a, double dir, double Speed, double Time)
	{
		pts.clear(); acc = 0; rb = 0; bBuilt = false;
		for (double Age = kMainLife; Age > 0; Age -= kStep)
		{
			const double A = a - dir * (Speed / r) * Age, x = cx + std::cos(A) * r, z = cz + std::sin(A) * r, tx = -std::sin(A) * dir, tz = std::cos(A) * dir; pts.push_back({x - tx * kStern * .97, z - tz * kStern * .97, Time - Age});
		}
	}
	/** 走一步；真＝v、idx 重建過，要重新送去畫 */
	bool Step(double Time, double Dt, bool bActive, double X, double Z, double Yaw)
	{
		if (Dt > 0 && bActive)
		{
			acc += Dt; if (acc >= kStep || pts.empty()) { acc = 0; pts.push_back({X - std::sin(Yaw) * kStern * .97, Z + std::cos(Yaw) * kStern * .97, Time}); }
			while (!pts.empty() && Time - pts.front().t > kMainLife) pts.pop_front();
		}
		rb -= Dt; if (rb > 0 && bBuilt) return false;
		rb = kRebuild; bBuilt = true; Build(Time, X, Z, Yaw); return true;
	}
	/** 三條帶子：中央的翻騰水流（由船寬漸寬）、左右兩道往外張開的 Kelvin 波 */
	void Build(double Time, double X, double Z, double Yaw)
	{
		v.clear(); idx.clear(); const double fx = std::sin(Yaw), fz = -std::cos(Yaw); const int n = int(pts.size()) + 1; if (n < 2) return;
		path.resize(size_t(n)); path[0] = {X - fx * kStern * .97, Z - fz * kStern * .97, 0}; for (int j = 1; j < n; j++) { const Pt& p = pts[pts.size() - size_t(j)]; path[size_t(j)] = {p.x, p.z, Time - p.t}; }      // 這裡的 t 是年齡
		constexpr double Sp = 14; const double K = Kelvin();
		Strip([](double) { return 0.; }, [](double a) { return 33 + std::min(118., a * Sp * .09); }, [](double a) { return .55 * std::pow(std::max(0., 1 - a / kMainLife), 1.4); }, 1, 1e18);
		for (const int s : {-1, 1}) Strip([K](double a) { return 16 + a * Sp * K; }, [](double a) { return 8 + a * .12; }, [](double a) { return .45 * std::pow(std::max(0., 1 - a / (kWakeLife * .7)), 1.2); }, s, kWakeLife * .7);
	}

private:
	std::vector<Pt> path; double acc = 0, rb = 0; bool bBuilt = false;
	template <class O, class W, class A> void Strip(O&& Off, W&& Width, A&& Alpha, int Sign, double MaxAge)
	{
		const uint32_t Base = uint32_t(v.size()); int m = int(path.size()); while (m > 2 && path[size_t(m - 2)].t > MaxAge) m--;
		for (int i = 0; i < m; i++)
		{
			const Pt &a = path[size_t(i)], &b = path[size_t(std::min(m - 1, i + 1))], &c = path[size_t(std::max(0, i - 1))];
			double dx = c.x - b.x, dz = c.z - b.z, l = std::hypot(dx, dz); if (l == 0) l = 1; dx /= l; dz /= l;      // 往船的方向；左側是 (−dz, dx)
			const double nx = -dz, nz = dx, o = Off(a.t) * Sign, hw = Width(a.t) / 2, cx = a.x + nx * o, cz = a.z + nz * o; const float al = float(Alpha(a.t) * (i == 0 ? 0 : 1));
			v.push_back({float(cx - nx * hw), .35f, float(cz - nz * hw), al, -1}); v.push_back({float(cx + nx * hw), .35f, float(cz + nz * hw), al, 1});
			if (i < m - 1) { const uint32_t k = Base + uint32_t(i) * 2; for (const uint32_t q : {k, k + 1, k + 2, k + 1, k + 3, k + 2}) idx.push_back(q); }
		}
	}
};
}  // namespace azrwake
