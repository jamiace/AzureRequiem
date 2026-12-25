// 把 AzrSkyKit 的 16:12 連片雲（認可的 05）算成一塊固定在世界座標的立體資料。
// 形狀算式照 AzrSkyKit.ush 的 AzrKit_AT、AzrKit_Slab、AzrKit_MediaIn，只留和鏡頭無關的部分；鏡頭距離、高度一律不進算式。
// 輸出 S.u8（離雲面的距離 m，正＝裡面：(v / 255) * 640 - 384）、V.u8（兩通道：往上看得到多少天、往下看得到多少海，0～255）。
// 用法：bake_les <雜訊資料夾> <輸出資料夾> [topK | map | 外部雲形.f32 [小翻滾 1]]
#include "../tex.h"
static const int NX = 2048, NZ = 64, AX = 1024, AZ = 32;
static const float L = 87100.f, Z0 = 700.f, DZ = 32.f, U0 = 0.f, V0 = -0.30f;      // 從分布圖的哪裡切開（接縫離起點遠一點）
static const float COV = 0.84f, BASE = 1300.f, THICK = 720.f, DIR = 294.9f, OFFE = 30000.f, OFFN = 14000.f, RAG = 1.4f;
static Map2D R; static Noise Sh, De; static float TOPK = 1.f;
static float3 rot(float a, float b, float c, float d, float3 q) { return F3(a * q.x + b * q.y, c * q.x + d * q.y, q.z); }
struct Col { float t, rl, up, soft, dz; float2 p; };

static uint32_t hsh(int x, int y, int z) { uint32_t h = x * 374761393u + y * 668265263u + z * 2147483647u + 0x9e3779b9u; h = (h ^ (h >> 13)) * 1274126177u; h = (h ^ (h >> 15)) * 2246822519u; return h ^ (h >> 16); }
static float h01(uint32_t &h) { h = h * 1664525u + 1013904223u; return (h >> 8) / 16777216.f; }
// 雲頂往上長的大團：半徑差好幾倍、高低不同、有的地方完全不長。只往上加，雲底和外形不動
static float domes(float2 p, float cell, float r0, float r1, int seed)
{
	float2 g = p / cell; int X = (int)floorf(g.x), Y = (int)floorf(g.y); float o = 0; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { uint32_t h = hsh(X + i, Y + j, seed); float jx = h01(h), jy = h01(h), k = h01(h), a = h01(h), e = h01(h); float r = lerp(r0, r1, k * k * k), A = r * lerp(0.55f, 1.15f, a); float2 d = p - F2((X + i + jx) * cell, (Y + j + jy) * cell); d.x *= lerp(0.8f, 1.25f, e); float q = 1 - dot(d, d) / (r * r); if (q > 0) { float v = A * powf(q, 0.42f); o = o > v ? o + 0.10f * v : v + 0.10f * o; } } return o;
}
// 離最近的泡泡中心多遠（0～約 1）：減掉它，表面就一顆顆往外鼓、縫往裡凹
static float cellD(float3 q, int seed)
{
	int X = (int)floorf(q.x), Y = (int)floorf(q.y), Z = (int)floorf(q.z); float o = 9; for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { uint32_t h = hsh(X + i, Y + j, (Z + k) * 7919 + seed); float a = h01(h), b = h01(h), c = h01(h), r = h01(h); float3 d = q - F3(X + i + a, Y + j + b, Z + k + c); o = min(o, dot(d, d) * lerp(0.75f, 1.9f, r)); } return min(sqrtf(o), 1.1f);
}
static Col column(float2 uv)
{
	Col c; float s = sinf(DIR * M_PI / 180), k = cosf(DIR * M_PI / 180); float2 d = (uv - 0.5f) * L; c.p = F2(d.x * s + d.y * k + OFFE, d.x * k - d.y * s + OFFN);
	c.rl = R.at(F2(uv.y * 1.7f + 0.31f, uv.x * 1.7f + 0.31f), 5); float fine = R.at(uv, 0), a = R.at(uv, 8.3f), b = R.at(uv, 6.6f);
	float r = lerp(fine, saturate(0.5f + (a - 0.5f) * 1.7f + (b - 0.5f) * 0.9f), 0.62f), x = saturate((r - 1 + COV) / max(0.75f, 0.25f + COV)); c.t = x > 0 ? powf(x, lerp(0.45f, 1.10f, smoothstep(0.25f, 0.75f, c.rl))) : 0; c.up = 0;
	c.soft = 1; c.dz = 0; if (c.t > 0)
	{
		// 約 2 公里寬的厚薄差：大塊雲不會整片一樣厚；雲底跟著有高有低
		float4 m = Sh.at(F3(c.p.x / 6400, c.p.y / 6400, 0.45f)), m2 = Sh.at(F3(c.p.y / 2600, c.p.x / 2600, 0.27f)); c.t *= lerp(0.62f, 1.12f, smoothstep(0.38f, 0.60f, m.x)); c.dz = 150 * (m2.x - 0.5f) + 110 * (0.5f - m2.y) + 60 * (0.5f - m2.z);
		// 有些區域的薄雲邊緣是散的：把距離壓緩，邊就寬、近處細節就會把它撕成絮
		c.soft = lerp(1.f, 0.30f, smoothstep(0.46f, 0.58f, Sh.at(F3(c.p.x / 17000, c.p.y / 17000, 0.77f)).x) * (1 - smoothstep(0.30f, 0.62f, c.t)));
	}
	if (c.t > 0.05f)
	{
		// 雲堆：先決定哪幾公里在往上冒（成群），再放三種大小差很多的圓頂。孤零零一座尖塔不會出現，因為大的只長在成群的地方
		float2 w = c.p + F2(Sh.at(F3(c.p.x / 5200, c.p.y / 5200, 0.3f)).x - 0.5f, Sh.at(F3(c.p.y / 5200, c.p.x / 5200, 0.8f)).x - 0.5f) * 900.f; float g = 0.6f * Sh.at(F3(c.p.x / 31000, c.p.y / 31000, 0.13f)).x + 0.4f * Sh.at(F3(c.p.y / 14000, c.p.x / 14000, 0.61f)).x, act = smoothstep(0.43f, 0.60f, g);
		float in = smoothstep(0.16f, 0.60f, c.t), a = act * domes(w, 2300, 420, 980, 1), b2 = lerp(0.30f, 0.95f, act) * domes(w, 1250, 230, 620, 2), d2 = lerp(0.45f, 0.75f, act) * domes(w, 620, 110, 300, 3); c.up = max(a, b2) + 0.45f * min(a, b2) + 0.6f * d2; c.up = in * TOPK * 820 * (1 - expf(-c.up / 820));
	}
	return c;
}
// 這一點在雲裡多深（m，負＝外面）
static float shape(const Col &c, float z)
{
	if (c.t <= 0) return -384; float T = THICK * c.t, zb = BASE + (c.rl - 0.5f) * 0.55f * THICK - 0.38f * T + c.dz * min(1, T / 300), a = zb + T + c.up - z, b = z - zb, e = min(a, b * 1.3f); if (e <= -60) return max(e, -384);
	float3 q = F3(c.p.x, c.p.y, z * 1.5f); float4 n = Sh.at(q / 3600.f); float amp = min(1, T / 420), dig = 190 * n.y * (0.5f + n.x) + 70 * n.z, s = max(e - amp * dig * lerp(1.f, 0.45f, smoothstep(0.35f, 0.8f, b / max(T + c.up, 1)) * saturate(c.up / 300)), 0.35f * (e - 60));
	if (s > -40 && s < 260)
	{
		float3 q2 = rot(0.8f, 0.6f, -0.6f, 0.8f, q); float4 g = Sh.at(q2 / 1150.f); float ed = 1 - max(s, 0) / 260; s -= ed * amp * RAG * (75 * g.y + 45 * g.z + 22 * g.w);
		float2 al = F2(sinf(DIR * M_PI / 180), cosf(DIR * M_PI / 180)); float3 qs = q; float k = (q.x * al.x + q.y * al.y) * 0.40f; qs.x -= al.x * k; qs.y -= al.y * k; float4 d = De.at((qs + (g.xyz - 0.5f) * 100.f) / 560.f, 0.7f);
		s -= ed * lerp(0.25f, 1.f, amp) * RAG * (95 * d.w + 26 * d.x + 14 * d.y);
	}
	return s;
}
int main(int c, char **v)
{
	std::string in = v[1], out = v[2]; if (c > 3) TOPK = atof(v[3]); R.load(in + "/R.f32", 4096); Sh.load(in + "/shape.u8", 128); De.load(in + "/detail.u8", 64); size_t N = (size_t)NX * NX; std::vector<float> S(N * NZ), SO(N);
	if (c > 3 && std::string(v[3]) == "map") { std::vector<float> M(N * 2); par(NX, [&](int y) { for (int x = 0; x < NX; x++) { float2 f = F2((x + 0.5f) / NX, (y + 0.5f) / NX); const float W = 0.05f; float wx = smoothstep(0, W, f.x), wy = smoothstep(0, W, f.y); for (int i = 0; i < 4; i++) { float w = (i & 1 ? 1 - wx : wx) * (i & 2 ? 1 - wy : wy); if (w <= 0) continue; Col k = column(F2(U0 + f.x + (i & 1), V0 + f.y + (i >> 1))); M[((size_t)y * NX + x) * 2] += w * k.t; M[((size_t)y * NX + x) * 2 + 1] += w * k.rl; } } }); wr(out + "/map.f32", M); return 0; }      // 只要疏密（t、大範圍疏密），給 les/assemble.py
	const bool ext = c > 3 && !isdigit(v[3][0]); if (ext) { FILE *f = fopen(v[3], "rb"); if (!f || fread(S.data(), 4, S.size(), f) != S.size()) { fprintf(stderr, "讀不到 %s\n", v[3]); return 1; } fclose(f); std::fill(SO.begin(), SO.end(), 1.f); TOPK = 0; }      // 外面算好的「裡正外負」（例如大氣模擬拼的），只做距離和遮蔽
	else par(NX, [&](int y) { for (int x = 0; x < NX; x++) {
		float2 f = F2((x + 0.5f) / NX, (y + 0.5f) / NX); const float M = 0.05f; float wx = smoothstep(0, M, f.x), wy = smoothstep(0, M, f.y);      // 前 5% 和對面那一邊漸變，重複鋪時沒有接縫
		for (int i = 0; i < 4; i++) { float w = (i & 1 ? 1 - wx : wx) * (i & 2 ? 1 - wy : wy); if (w <= 0) continue; Col k = column(F2(U0 + f.x + (i & 1), V0 + f.y + (i >> 1))); SO[(size_t)y * NX + x] += w * k.soft; for (int z = 0; z < NZ; z++) S[(z * N) + (size_t)y * NX + x] += w * shape(k, Z0 + (z + 0.5f) * DZ); } } });
	size_t in1 = 0; for (float s : S) in1 += s > 0; fprintf(stderr, "雲佔 %.3f\n", in1 / double(S.size()));
	const float DX = L / NX, FAR = 384; auto id = [&](int x, int y, int z) { return (size_t)z * N + (size_t)(y & (NX - 1)) * NX + (x & (NX - 1)); }; std::vector<float> D(S.size());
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
	// 沿雲面一級一級往外鼓（約 900、380、160 m），每級重算距離。只長在上半部和朝上的面，雲底維持原樣
	if (ext) TOPK = c > 4 ? atof(v[4]) : 1;      // 外部雲形：模擬解析不到 250 m 以下的翻滾，只補後兩級、幅度小
	if (TOPK > 0) for (int lv = 0; lv < 3; lv++)
	{
		redist(true); const float cell[3] = {ext ? 620.f : 820.f, ext ? 290.f : 360.f, ext ? 150.f : 165.f}, amp[3] = {ext ? 210.f : 230.f, ext ? 105.f : 120.f, ext ? 34.f : 38.f}; float C = cell[lv], A = amp[lv] * (ext ? TOPK : min(TOPK, 1.f)), P = L;
		par(NX, [&](int y) { std::vector<float> zb(NX); for (int z = 0; z < NZ; z++) for (int x = 0; x < NX; x++) { size_t o = id(x, y, z); float d = D[o]; S[o] = d; if (fabsf(d) > A + 60) continue; float h = Z0 + (z + 0.5f) * DZ; float nz = (D[id(x, y, std::min(z + 1, NZ - 1))] - D[id(x, y, std::max(z - 1, 0))]) / (2 * DZ), k = smoothstep(1250, 1650, h) * smoothstep(0.35f, -0.45f, nz); if (k <= 0) continue;
			float2 f = F2((x + 0.5f) / NX, (y + 0.5f) / NX); float wx = smoothstep(0, 0.05f, f.x), wy = smoothstep(0, 0.05f, f.y), n = 0, act = 0; for (int i = 0; i < 4; i++) { float w = (i & 1 ? 1 - wx : wx) * (i & 2 ? 1 - wy : wy); if (w <= 0) continue; float3 q = F3((f.x + (i & 1)) * P, (f.y + (i >> 1)) * P, h); float4 b = Sh.at(q / 2900.f); q += (F3(b.x, b.y, b.z) - 0.5f) * (0.5f * C); n += w * cellD(q / C, lv * 101 + 7); act += w * Sh.at(q / F3(9000, 9000, 9000) + 0.2f).x; }
			S[o] = d + k * A * lerp(0.35f, 1.25f, smoothstep(0.38f, 0.62f, act)) * (0.52f - n); } });
	}
	redist(true);
	std::vector<uint8_t> O(D.size()); par((int)D.size() / NX, [&](int i) { size_t o = (size_t)i * NX; for (int x = 0; x < NX; x++) { float s = D[o + x] * SO[o % N + x]; O[o + x] = (uint8_t)lrintf(clamp((s + 384) / 640, 0, 1) * 255); } });
	wr(out + "/S.u8", O); fprintf(stderr, "距離完成\n");
	// 看得到多少天、多少海：半解析度，上下各 9 個方向各走 9 步。只有雲擋光，和太陽、鏡頭無關
	size_t A = (size_t)AX * AX; std::vector<uint8_t> C(A * AZ); par(AZ, [&](int z) { for (int y = 0; y < AX; y++) for (int x = 0; x < AX; x++) { float s = 0; for (int k = 0; k < 8; k++) s += saturate((D[id(x * 2 + (k & 1), y * 2 + ((k >> 1) & 1), z * 2 + (k >> 2))]) / 60.f); C[(size_t)z * A + (size_t)y * AX + x] = (uint8_t)(s / 8 * 255); } });
	float3 dir[9]; for (int i = 0; i < 9; i++) { float el = i == 0 ? 90 : i < 5 ? 52 : 22, az = i == 0 ? 0 : i < 5 ? 90 * i + 20 : 90 * (i - 5) + 65; el *= M_PI / 180; az *= M_PI / 180; dir[i] = F3(cosf(el) * cosf(az), cosf(el) * sinf(az), sinf(el)); }
	const float wd[9] = {0.24f, 0.13f, 0.13f, 0.13f, 0.13f, 0.06f, 0.06f, 0.06f, 0.06f}; std::vector<uint8_t> V(A * AZ * 2);
	par(AX, [&](int y) { for (int z = 0; z < AZ; z++) for (int x = 0; x < AX; x++) for (int up = 0; up < 2; up++) { float vis = 0; for (int i = 0; i < 9; i++) { float od = 0, t = 0; for (int k = 0; k < 9; k++) { float dt = 40 * powf(1.32f, k), h = t + dt * 0.5f; t += dt; float zz = z + (up ? 1 : -1) * dir[i].z * h / (2 * DZ); int zi = (int)lrintf(zz); if (zi < 0 || zi >= AZ) break; int xi = (int)lrintf(x + dir[i].x * h / (2 * DX)) & (AX - 1), yi = (int)lrintf(y + dir[i].y * h / (2 * DX)) & (AX - 1); od += C[(size_t)zi * A + (size_t)yi * AX + xi] / 255.f * dt; } vis += wd[i] * expf(-od * 0.0040f); } V[((size_t)z * A + (size_t)y * AX + x) * 2 + 1 - up] = (uint8_t)lrintf(saturate(vis) * 255); } });
	wr(out + "/V.u8", V); return 0;
}
