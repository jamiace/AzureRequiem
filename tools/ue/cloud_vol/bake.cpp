// 把 AzrSkyKit 的 16:12 連片雲（認可的 05）算成一塊固定在世界座標的立體資料。
// 形狀算式照 AzrSkyKit.ush 的 AzrKit_AT、AzrKit_Slab、AzrKit_MediaIn，只留和鏡頭無關的部分；鏡頭距離、高度一律不進算式。
// 分兩層：薄薄的底層（05 的外形，淡）＋從底層冒出來的成群雲塔（濃，一級一級的泡泡長成）。
// 輸出 S.u8（離雲面的距離 m，正＝裡面：(v / 255) * 640 - 384）、V.u8（兩通道：往上看得到多少天、往下看得到多少海，0～255）、D.u8（多濃，0～255）。
// 用法：bake <雜訊資料夾> <輸出資料夾>
#include "tex.h"
static const int NX = 2048, NZ = 64, AX = 1024, AZ = 32;
static const float L = 87100.f, Z0 = 700.f, DZ = 32.f, DX = L / NX, U0 = 0.f, V0 = -0.30f;      // 從分布圖的哪裡切開（接縫離起點遠一點）
static const float COV = 0.84f, BASE = 1300.f, THICK = 720.f, DIR = 294.9f, OFFE = 30000.f, OFFN = 14000.f, RAG = 1.4f, CARVE = 1.2f;
static Map2D R; static Noise Sh, De; 
static float3 rot(float a, float b, float c, float d, float3 q) { return F3(a * q.x + b * q.y, c * q.x + d * q.y, q.z); }
struct Col { float t, rl, zb, T, soft, cap; float2 p; };

static uint32_t hsh(int x, int y, int z) { uint32_t h = x * 374761393u + y * 668265263u + z * 2147483647u + 0x9e3779b9u; h = (h ^ (h >> 13)) * 1274126177u; h = (h ^ (h >> 15)) * 2246822519u; return h ^ (h >> 16); }
static float h01(uint32_t &h) { h = h * 1664525u + 1013904223u; return (h >> 8) / 16777216.f; }
// 離最近的泡泡中心多遠（0～約 1）：減掉它，表面就一顆顆往外鼓、縫往裡凹
static float cellD(float3 q, int seed)
{
	int X = (int)floorf(q.x), Y = (int)floorf(q.y), Z = (int)floorf(q.z); float o = 9; for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { uint32_t h = hsh(X + i, Y + j, (Z + k) * 7919 + seed); float a = h01(h), b = h01(h), c = h01(h), r = h01(h); float3 d = q - F3(X + i + a, Y + j + b, Z + k + c); o = min(o, dot(d, d) * lerp(0.75f, 1.9f, r)); } return min(sqrtf(o), 1.1f);
}
static Col column(float2 uv)
{
	Col c; float s = sinf(DIR * M_PI / 180), k = cosf(DIR * M_PI / 180); float2 d = (uv - 0.5f) * L; c.p = F2(d.x * s + d.y * k + OFFE, d.x * k - d.y * s + OFFN);
	c.rl = R.at(F2(uv.y * 1.7f + 0.31f, uv.x * 1.7f + 0.31f), 5); float fine = R.at(uv, 0), a = R.at(uv, 8.3f), b = R.at(uv, 6.6f);
	float r = lerp(fine, saturate(0.5f + (a - 0.5f) * 1.7f + (b - 0.5f) * 0.9f), 0.62f), x = saturate((r - 1 + COV) / max(0.75f, 0.25f + COV)); c.t = x > 0 ? powf(x, lerp(0.45f, 1.10f, smoothstep(0.25f, 0.75f, c.rl))) : 0; 
	float dz = 0; c.soft = 1; if (c.t > 0)
	{
		// 約 2 公里寬的厚薄差：大塊雲不會整片一樣厚；雲底跟著有高有低
		float4 m = Sh.at(F3(c.p.x / 6400, c.p.y / 6400, 0.45f)), m2 = Sh.at(F3(c.p.y / 2600, c.p.x / 2600, 0.27f)); c.t *= lerp(0.62f, 1.12f, smoothstep(0.38f, 0.60f, m.x)); dz = 150 * (m2.x - 0.5f) + 110 * (0.5f - m2.y) + 60 * (0.5f - m2.z);
		// 有些區域的薄雲邊緣是散的：把距離壓緩，邊就寬、近處細節就會把它撕成絮
		c.soft = lerp(1.f, 0.30f, smoothstep(0.46f, 0.58f, Sh.at(F3(c.p.x / 17000, c.p.y / 17000, 0.77f)).x) * (1 - smoothstep(0.30f, 0.62f, c.t)));
	}
	c.T = THICK * c.t; c.zb = BASE + (c.rl - 0.5f) * 0.55f * THICK - 0.38f * THICK * c.t + dz * min(1, c.T / 300);
	if (c.t > 0) { float4 k = Sh.at(F3(c.p.x / 1900, c.p.y / 1900, 0.62f)), k2 = Sh.at(F3(c.p.y / 5300, c.p.x / 5300, 0.19f)); c.cap = c.zb + 60 + 130 * c.t + 520 * (k2.x - 0.5f) * c.t + 150 * (0.55f - k.y) + 70 * (0.55f - k.z); }      // 底層頂部：切薄，高低跟著幾公里和幾百公尺的起伏走
	return c;
}
// 這一點在雲裡多深（m，負＝外面）
static float shape(const Col &c, float z)
{
	if (c.t <= 0) return -384; float a = c.zb + c.T - z, b = z - c.zb, e = min(a, b * 1.3f); if (e <= -60) return max(e, -384);
	float3 q = F3(c.p.x, c.p.y, z * 1.5f); float4 n = Sh.at(q / 3600.f); float amp = min(1, c.T / 420), dig = 190 * n.y * (0.5f + n.x) + 70 * n.z, s = max(e - amp * dig, 0.35f * (e - 60));
	if (s > -40 && s < 260)
	{
		float3 q2 = rot(0.8f, 0.6f, -0.6f, 0.8f, q); float4 g = Sh.at(q2 / 1150.f); float ed = 1 - max(s, 0) / 260; s -= ed * amp * RAG * (75 * g.y + 45 * g.z + 22 * g.w);
		float2 al = F2(sinf(DIR * M_PI / 180), cosf(DIR * M_PI / 180)); float3 qs = q; float k = (q.x * al.x + q.y * al.y) * 0.40f; qs.x -= al.x * k; qs.y -= al.y * k; float4 d = De.at((qs + (g.xyz - 0.5f) * 100.f) / 560.f, 0.7f);
		s -= ed * lerp(0.25f, 1.f, amp) * RAG * (95 * d.w + 26 * d.x + 14 * d.y);
	}
	return min(s, c.cap - z);
}
// ---- 雲塔。先決定哪裡成群（幾公里），每群放大小差很多的塔，塔由幾顆大泡泡疊上去；大泡泡表面長中泡泡、中泡泡表面再長小泡泡，都偏向上和向外。
//      位置都在一圈 87.1 km 裡面繞回來，沒有接縫
struct Ball { float x, y, z, r, den; };      // den＝多濃
static std::vector<Ball> towers(const std::vector<float> &TT, const std::vector<float> &ZB, std::vector<float> &VE)
{
	std::vector<Ball> B, Veil; auto at = [&](const std::vector<float> &m, float x, float y) { int X = (int)floorf(x / L * NX) & (NX - 1), Y = (int)floorf(y / L * NX) & (NX - 1); return m[(size_t)Y * NX + X]; };
	auto dirUp = [&](uint32_t &h, float lo) { float z = lerp(lo, 1.f, h01(h)), a = h01(h) * 6.2832f, k = sqrtf(max(1 - z * z, 0)); return F3(k * cosf(a), k * sinf(a), z); };
	auto tower = [&](uint32_t h, float x, float y, float R0, float H, float den)      // R0＝塔身半徑、H＝高出底層多少
	{
		float z = at(ZB, x, y) + R0 * 0.25f, top = z + min(H, (Z0 + NZ * DZ - 130 - z) * lerp(0.68f, 1.f, h01(h))); float ax = (h01(h) - 0.5f) * 0.5f, ay = (h01(h) - 0.5f) * 0.5f, x0 = x, y0 = y, zs = z;
		for (int n = 0; n < 14; n++)
		{
			float k = saturate((z - zs) / max(H, 1)), rr = R0 * lerp(1.0f, 0.62f, k * k) * lerp(0.78f, 1.12f, h01(h)); if (z + rr > top) z = max(top - rr, zs);
			float3 c = F3(x0 + ax * (z - zs) + (h01(h) - 0.5f) * 0.7f * R0, y0 + ay * (z - zs) + (h01(h) - 0.5f) * 0.7f * R0, z); B.push_back({c.x, c.y, c.z, rr, den});
			int m = 9 + (int)(h01(h) * 7); for (int i = 0; i < m; i++) { float3 d = dirUp(h, -0.25f); float u = h01(h), r1 = rr * lerp(0.28f, 0.72f, u * u); float3 c1 = c + d * (rr * lerp(0.80f, 1.0f, h01(h))); r1 = min(r1, Z0 + NZ * DZ - 45 - c1.z); if (r1 < 30) continue; B.push_back({c1.x, c1.y, c1.z, r1, den}); if (r1 < 125) continue;
				int g = 4 + (int)(h01(h) * 5); for (int j = 0; j < g; j++) { float3 e = normalize(dirUp(h, -0.4f) + d * 0.9f); float w = h01(h), r2 = r1 * lerp(0.30f, 0.70f, w * w); float3 c2 = c1 + e * (r1 * 0.92f); if (r2 > 38 && c2.z + r2 < Z0 + NZ * DZ - 50) B.push_back({c2.x, c2.y, c2.z, r2, den}); } }
			if (n == 0) for (int i = 2 + (int)(h01(h) * 4); i > 0; i--) { float a = h01(h) * 6.2832f, d = R0 * lerp(0.6f, 1.5f, h01(h)), r1 = R0 * lerp(0.35f, 0.8f, h01(h)); float3 c1 = F3(x0 + d * cosf(a), y0 + d * sinf(a), zs - R0 * 0.1f); B.push_back({c1.x, c1.y, c1.z, r1, den}); for (int j = 0; j < 9; j++) { float3 e = dirUp(h, -0.1f); float w = h01(h), r2 = r1 * lerp(0.25f, 0.6f, w * w); if (r2 > 30) B.push_back({c1.x + e.x * r1 * 0.9f, c1.y + e.y * r1 * 0.9f, c1.z + e.z * r1 * 0.9f, r2, den}); } }      // 塔腳攤開，底才寬，不會像一顆球
			if (z + rr >= top - 5) break; z += rr * lerp(0.55f, 0.95f, h01(h));
		}
	};
	const int G = 36; for (int j = 0; j < G; j++) for (int i = 0; i < G; i++)      // 每格約 2.4 km，最多一群
	{
		uint32_t h = hsh(i, j, 71); float x = (i + h01(h)) * L / G, y = (j + h01(h)) * L / G; float3 f = F3(x / L, y / L, 0.37f); float act = smoothstep(0.42f, 0.60f, 0.6f * Sh.at(F3(f.x * 3, f.y * 3, f.z)).x + 0.4f * Sh.at(F3(f.y * 7, f.x * 7, 0.71f)).x), big = h01(h); if (h01(h) > lerp(0.25f, 1.0f, act) || at(TT, x, y) < 0.10f) continue;
		float spread = lerp(500, 1700, h01(h)); int n = 4 + (int)(lerp(5, 22, act) * h01(h)); big = lerp(0.35f, 1.f, big * big * 0.6f + act * 0.4f);
		// 塔排在同一條稜線上（大致順著雲的走向），彼此相連、中間高兩頭低，不是一顆顆等距的球
		float th = (h01(h) - 0.5f) * 1.8f, cx = cosf(th), sx = sinf(th), len = spread * lerp(1.1f, 2.0f, h01(h)), bend = (h01(h) - 0.5f) * 0.8f;
		for (int k = 0; k < n; k++) { float a = 2 * h01(h) - 1, d = a * len, side = (h01(h) - 0.5f) * 0.55f * spread + bend * d * a, fall = 1 - 0.5f * fabsf(a), u = h01(h), R0 = (k == 0 ? 1.f : lerp(0.28f, 0.85f, u * u)) * 520 * big * fall, X = x + d * cx - side * sx, Y = y + d * sx + side * cx; if (k == 0) X = x, Y = y; if (R0 < 60 || at(TT, X, Y) < 0.06f) continue; tower(hsh(i * 64 + k, j, 5), X, Y, R0, R0 * lerp(0.9f, lerp(1.2f, 3.2f, smoothstep(120, 380, R0)), h01(h)), lerp(0.55f, 1.f, smoothstep(90, 220, R0))); }
		for (int k = -1; k <= 1; k++) Veil.push_back({x + k * 0.7f * len * cx, y + k * 0.7f * len * sx, 0, spread * lerp(1.0f, 1.6f, h01(h)), 1});
	}
	// 離雲塔群中心多近（1＝正中、0＝外面）
	for (const Ball &b : Veil) for (int y = (int)((b.y - b.r) / DX); y <= (int)((b.y + b.r) / DX); y++) for (int x = (int)((b.x - b.r) / DX); x <= (int)((b.x + b.r) / DX); x++) { float ex = ((x + 0.5f) * DX - b.x) / b.r, ey = ((y + 0.5f) * DX - b.y) / b.r, k = 1 - ex * ex - ey * ey; float &q = VE[(size_t)(y & (NX - 1)) * NX + (x & (NX - 1))]; if (k > q) q = k; }
	// 底層的小雲頂：到處都有，大小差很多，而且成簇，簇和簇之間露出薄薄的底層當谷；越靠近雲塔越大越高，一路堆上去，塔才不會像插在平地上
	const int M = 200; for (int j = 0; j < M; j++) for (int i = 0; i < M; i++)
	{
		uint32_t h = hsh(i, j, 913); float x = (i + h01(h)) * L / M, y = (j + h01(h)) * L / M, tt = at(TT, x, y), e = max(at(VE, x, y), 0), lo = 0.55f * Sh.at(F3(x / L * 17, y / L * 17, 0.53f)).x + 0.45f * Sh.at(F3(y / L * 41, x / L * 41, 0.31f)).x, u = h01(h);
		float g = smoothstep(0.45f, 0.57f, lo), base = max(smoothstep(0.08f, 0.45f, tt), 0.8f * smoothstep(0.3f, 0.85f, e)); if (h01(h) > lerp(0.06f, 0.92f, base) * lerp(0.05f, 1.f, g)) continue;
		float r0 = lerp(38, lerp(150, 400, e * g), u * u * u) * lerp(0.8f, 1.25f, g); tower(hsh(i, j, 77), x, y, r0, r0 * lerp(0.2f, 0.7f + 0.9f * e, h01(h)), lerp(0.10f, 0.9f, smoothstep(60, 170, r0)));
	}
	return B;
}
int main(int c, char **v)
{
	std::string in = v[1], out = v[2]; R.load(in + "/R.f32", 4096); Sh.load(in + "/shape.u8", 128); De.load(in + "/detail.u8", 64); size_t N = (size_t)NX * NX; std::vector<float> S(N * NZ), SO(N), TT(N), ZB(N);
	par(NX, [&](int y) { for (int x = 0; x < NX; x++) {
		float2 f = F2((x + 0.5f) / NX, (y + 0.5f) / NX); const float M = 0.05f; float wx = smoothstep(0, M, f.x), wy = smoothstep(0, M, f.y);      // 前 5% 和對面那一邊漸變，重複鋪時沒有接縫
		for (int i = 0; i < 4; i++) { float w = (i & 1 ? 1 - wx : wx) * (i & 2 ? 1 - wy : wy); if (w <= 0) continue; Col k = column(F2(U0 + f.x + (i & 1), V0 + f.y + (i >> 1))); SO[(size_t)y * NX + x] += w * k.soft; TT[(size_t)y * NX + x] += w * k.t; ZB[(size_t)y * NX + x] += w * k.zb; for (int z = 0; z < NZ; z++) S[(z * N) + (size_t)y * NX + x] += w * shape(k, Z0 + (z + 0.5f) * DZ); } } });
	const float FAR = 384; auto id = [&](int x, int y, int z) { return (size_t)z * N + (size_t)(y & (NX - 1)) * NX + (x & (NX - 1)); }; std::vector<float> D(S.size());
	// 把任意的「裡正外負」換成真的離雲面多遠（m，±FAR 以內）；雲面旁邊那一格用原值除以坡度，位置準到一格以下
	auto redist = [&](bool inside)
	{
		std::vector<float> G(S.size()), E(S.size()); par(NZ, [&](int z) { for (int y = 0; y < NX; y++) for (int x = 0; x < NX; x++) {
			size_t o = id(x, y, z); float s0 = S[o]; bool nb = false; for (int k = 0; k < 6 && !nb; k++) nb = (S[id(x + (k == 0) - (k == 1), y + (k == 2) - (k == 3), std::clamp(z + (k == 4) - (k == 5), 0, NZ - 1))] > 0) != (s0 > 0); if (!nb) { G[o] = 1e9f; continue; }
			float gx = (S[id(x + 1, y, z)] - S[id(x - 1, y, z)]) / (2 * DX), gy = (S[id(x, y + 1, z)] - S[id(x, y - 1, z)]) / (2 * DX), gz = (S[id(x, y, std::min(z + 1, NZ - 1))] - S[id(x, y, std::max(z - 1, 0))]) / (2 * DZ); G[o] = min(fabsf(s0) / max(sqrtf(gx * gx + gy * gy + gz * gz), 0.3f), 40.f); } });
		par((int)S.size() / NX, [&](int i) { size_t o = (size_t)i * NX; for (int x = 0; x < NX; x++) E[o + x] = G[o + x] < 1e8f ? G[o + x] * G[o + x] : 1e12f; });
		const int WX = (int)ceilf(FAR / DX), WZ = (int)ceilf(FAR / DZ); std::vector<float> T(E.size());
		for (int ax = 0; ax < 3; ax++) { int W = ax == 2 ? WZ : WX; float h = ax == 2 ? DZ : DX; par(NZ, [&](int z) { for (int y = 0; y < NX; y++) { size_t o = id(0, y, z); std::vector<float> r(NX, 1e12f); for (int k = -W; k <= W; k++) { float a = k * h * k * h; if (ax == 2 && (z + k < 0 || z + k >= NZ)) continue; const float *e = &E[ax == 2 ? id(0, y, z + k) : ax == 1 ? id(0, y + k, z) : o]; if (ax) for (int x = 0; x < NX; x++) r[x] = min(r[x], e[x] + a); else for (int x = 0; x < NX; x++) r[x] = min(r[x], e[(x + k) & (NX - 1)] + a); } std::copy(r.begin(), r.end(), &T[o]); } }); E.swap(T); }
		par((int)S.size() / NX, [&](int i) { size_t o = (size_t)i * NX; for (int x = 0; x < NX; x++) { float d = min(sqrtf(E[o + x]), FAR); if (G[o + x] < 1e8f) d = G[o + x]; D[o + x] = S[o + x] > 0 ? d : -d; } });
	};
	// 沿雲面一級一級往外鼓（約 800、360 m，只有底層），每級重算距離。只長在上半部和朝上的面，雲底維持原樣
	for (int lv = 0; lv < 2; lv++)
	{
		redist(true); const float cell[2] = {820, 360}, amp[2] = {120, 60}; float C = cell[lv], A = amp[lv], P = L;
		par(NX, [&](int y) { std::vector<float> zb(NX); for (int z = 0; z < NZ; z++) for (int x = 0; x < NX; x++) { size_t o = id(x, y, z); float d = D[o]; S[o] = d; if (fabsf(d) > A + 60) continue; float h = Z0 + (z + 0.5f) * DZ; float nz = (D[id(x, y, std::min(z + 1, NZ - 1))] - D[id(x, y, std::max(z - 1, 0))]) / (2 * DZ), k = smoothstep(1250, 1650, h) * smoothstep(0.35f, -0.45f, nz); if (k <= 0) continue;
			float2 f = F2((x + 0.5f) / NX, (y + 0.5f) / NX); float wx = smoothstep(0, 0.05f, f.x), wy = smoothstep(0, 0.05f, f.y), n = 0, act = 0; for (int i = 0; i < 4; i++) { float w = (i & 1 ? 1 - wx : wx) * (i & 2 ? 1 - wy : wy); if (w <= 0) continue; float3 q = F3((f.x + (i & 1)) * P, (f.y + (i >> 1)) * P, h); float4 b = Sh.at(q / 2900.f); q += (F3(b.x, b.y, b.z) - 0.5f) * (0.5f * C); n += w * cellD(q / C, lv * 101 + 7); act += w * Sh.at(q / F3(9000, 9000, 9000) + 0.2f).x; }
			S[o] = d + k * A * lerp(0.35f, 1.25f, smoothstep(0.38f, 0.62f, act)) * (0.52f - n); } });
	}
	// 雲塔疊上去：雲面取兩者的外緣，泡泡之間留下銳利的凹縫；底部切平在雲底。同時記下多濃：塔 1，底層依厚薄 0～.13
	std::vector<uint8_t> DE(D.size());
	{
		redist(true); std::vector<float> VE(N); std::vector<Ball> B = towers(TT, ZB, VE);
		par(NX, [&](int y) { for (int x = 0; x < NX; x++) { float u = (x + 0.5f) / NX, w = (y + 0.5f) / NX; float4 a = Sh.at(F3(u * 14, w * 14, 0.4f)), b = Sh.at(F3(w * 47, u * 47, 0.2f)); float &q = VE[(size_t)y * NX + x]; q = 260 * (min(q, 0.6f) + 2.6f * (a.x - 0.5f) + 0.9f * (b.x - 0.5f) + 0.35f * (0.5f - b.y) - 0.45f); } });      // 雲塔之間鋪的灰薄雲，有破洞 fprintf(stderr, "泡泡 %zu 顆\n", B.size());
		par(NZ, [&](int z) { float h = Z0 + (z + 0.5f) * DZ; std::vector<float> Q(N, -200.f), W(N, 1.f); for (const Ball &b : B) { float R = b.r + 80, dz = h - b.z, k = R * R - dz * dz; if (k <= 0) continue; k = sqrtf(k); for (int y = (int)ceilf((b.y - k) / DX - 0.5f); y <= (int)floorf((b.y + k) / DX - 0.5f); y++) for (int x = (int)ceilf((b.x - k) / DX - 0.5f); x <= (int)floorf((b.x + k) / DX - 0.5f); x++) { float ex = (x + 0.5f) * DX - b.x, ey = (y + 0.5f) * DX - b.y, d = b.r - sqrtf(ex * ex + ey * ey + dz * dz); size_t i = (size_t)(y & (NX - 1)) * NX + (x & (NX - 1)); float &q = Q[i], g = max(24 - fabsf(d - q), 0) / 24; if (d > q) { W[i] = b.den; q = d; } q += g * g * 6; } }
			for (size_t i = 0; i < N; i++) { size_t o = (size_t)z * N + i; float q = min(Q[i], (h - ZB[i] + 60) * 1.2f), thin = lerp(0.0f, 0.13f, smoothstep(0.25f, 0.95f, TT[i])); float v = min(VE[i], 85) - fabsf(h - ZB[i] - 110) * 1.1f; if (v > D[o]) thin = 0.03f; S[o] = max(max(D[o], v), q); DE[o] = (uint8_t)lrintf(255 * lerp(thin, max(W[i], thin), smoothstep(-70, 45, q))); } });
	}
	// 扭一點（圓球感不見），再由外往內刻三級（約 840、370 m 和更細），花椰菜的瓣和凹溝就出來了；雲底和薄層刻淺。做法取自 bake_towers.cpp
	{
		std::vector<float> Q(S.size()); std::vector<uint8_t> DQ(S.size());
		par(NX, [&](int y) { for (int x = 0; x < NX; x++) for (int z = 0; z < NZ; z++)
		{
			float2 uv = F2((x + .5f) / NX, (y + .5f) / NX); float h = Z0 + (z + .5f) * DZ, zb = ZB[(size_t)y * NX + x]; size_t o = id(x, y, z); const int P1 = 34, P2 = 104, P3 = 236; if (D[o] <= -380 && S[o] <= -190) { Q[o] = S[o]; DQ[o] = DE[o]; continue; }
			float4 a = Sh.at(F3(uv.x * P1, uv.y * P1, h * P1 / L)); float3 w = (F3(a.y, a.z, a.w) - .52f) * 230.f; float X = x + w.x / DX, Y = y + w.y / DX, Z = clamp(z + w.z * .6f / DZ, 0, NZ - 1.001f); int xi = (int)floorf(X), yi = (int)floorf(Y), zi = (int)Z; float u = X - xi, v = Y - yi, t = Z - zi;
			auto pl = [&](int k) { return lerp(lerp(S[id(xi, yi, k)], S[id(xi + 1, yi, k)], u), lerp(S[id(xi, yi + 1, k)], S[id(xi + 1, yi + 1, k)], u), v); }; float s = lerp(pl(zi), pl(std::min(zi + 1, NZ - 1)), t); DQ[o] = DE[id((int)roundf(X), (int)roundf(Y), (int)roundf(Z))];
			if (s > -60 && s < 200)
			{
				float4 b = Sh.at(F3(uv.x * P2 + .13f * a.y, uv.y * P2 + .13f * a.z, h * P2 / L)), e = Sh.at(F3(uv.y * P3 + .1f * b.y, uv.x * P3 + .1f * b.z, h * P3 / L)); float up = smoothstep(zb + 20, zb + 420, h), ed = (1 - smoothstep(40, 200, s)) * lerp(.30f, 1.f, up) * lerp(.35f, 1.f, DQ[o] / 255.f);
				s -= CARVE * ed * (150 * (b.y - .49f) + 90 * (b.z - .50f) + lerp(35.f, 70.f, up) * (e.y - .50f) + 45 * (e.z - .5f));
			}
			Q[o] = min(s, (h - zb + 90) * 1.1f);
		} });
		S.swap(Q); DE.swap(DQ);
	}
	redist(true); size_t in1 = 0; for (float s : D) in1 += s > 0; fprintf(stderr, "雲佔 %.3f\n", in1 / double(D.size()));
	std::vector<uint8_t> O(D.size()); par((int)D.size() / NX, [&](int i) { size_t o = (size_t)i * NX; for (int x = 0; x < NX; x++) { float s = D[o + x] * lerp(min(SO[o % N + x], 0.55f), 1.f, sqrtf(DE[o + x] / 255.f)); O[o + x] = (uint8_t)lrintf(clamp((s + 384) / 640, 0, 1) * 255); } });
	wr(out + "/S.u8", O); fprintf(stderr, "距離完成\n");
	// 看得到多少天、多少海：半解析度，上下各 9 個方向各走 9 步。只有雲擋光，和太陽、鏡頭無關
	size_t A = (size_t)AX * AX; std::vector<uint8_t> C(A * AZ), DO(A * AZ); par(AZ, [&](int z) { for (int y = 0; y < AX; y++) for (int x = 0; x < AX; x++) { float s = 0, e = 0; for (int k = 0; k < 8; k++) { size_t o = id(x * 2 + (k & 1), y * 2 + ((k >> 1) & 1), z * 2 + (k >> 2)); s += saturate(D[o] / 60.f) * lerp(0.05f, 1.f, DE[o] / 255.f); e += DE[o]; } DO[(size_t)z * A + (size_t)y * AX + x] = (uint8_t)(e / 8); C[(size_t)z * A + (size_t)y * AX + x] = (uint8_t)(s / 8 * 255); } });
	float3 dir[9]; for (int i = 0; i < 9; i++) { float el = i == 0 ? 90 : i < 5 ? 52 : 22, az = i == 0 ? 0 : i < 5 ? 90 * i + 20 : 90 * (i - 5) + 65; el *= M_PI / 180; az *= M_PI / 180; dir[i] = F3(cosf(el) * cosf(az), cosf(el) * sinf(az), sinf(el)); }
	const float wd[9] = {0.24f, 0.13f, 0.13f, 0.13f, 0.13f, 0.06f, 0.06f, 0.06f, 0.06f}; std::vector<uint8_t> V(A * AZ * 2);
	par(AX, [&](int y) { for (int z = 0; z < AZ; z++) for (int x = 0; x < AX; x++) for (int up = 0; up < 2; up++) { float vis = 0; for (int i = 0; i < 9; i++) { float od = 0, t = 0; for (int k = 0; k < 9; k++) { float dt = 40 * powf(1.32f, k), h = t + dt * 0.5f; t += dt; float zz = z + (up ? 1 : -1) * dir[i].z * h / (2 * DZ); int zi = (int)lrintf(zz); if (zi < 0 || zi >= AZ) break; int xi = (int)lrintf(x + dir[i].x * h / (2 * DX)) & (AX - 1), yi = (int)lrintf(y + dir[i].y * h / (2 * DX)) & (AX - 1); od += C[(size_t)zi * A + (size_t)yi * AX + xi] / 255.f * dt; } vis += wd[i] * expf(-od * 0.0034f); } V[((size_t)z * A + (size_t)y * AX + x) * 2 + 1 - up] = (uint8_t)lrintf(saturate(vis) * 255); } });
	wr(out + "/V.u8", V); wr(out + "/D.u8", DO); return 0;
}
