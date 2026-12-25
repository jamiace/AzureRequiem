// 雲塔群：統計擺放的雲塔＋塔間薄層，烤成固定立體雲共用的三個檔（格式見 tools/ue/cloud_vol/bake.cpp、評審規格第二輪）。
//   擺放：疏密圖（順風拉長）→ 群（大小照冪次分布，小的多、大的少）→ 塔（同樣小的多、大的少，群中央高）→ 每座塔由往上長的熱氣泡疊成，
//         泡上再長泡（兩代）。雲底切平、變淡所以軟，最下面的泡直直延伸到底，沒有球形下緣。碎雲是一撮順風的絮。之後整體扭一點、由外往內刻，再換成真的距離。
//   塔之間：很薄的一層，D 低所以透得到海。全部在一圈 87.1 km 內頭尾相接，沒有接縫，也不讀鏡頭。
//   rx、ry 把整片平移，只決定世界起點落在哪一塊，雲形不變。
// 輸出 S.u8、V.u8、D.u8。用法：bake_towers <雜訊資料夾> <輸出資料夾> [名稱 值 …]，要用 cloud_vol 的 tex.h（-I）
#include "tex.h"
#include <cstring>
static const int NX = 2048, NZ = 64, AX = 1024, AZ = 32;
static const float L = 87100.f, Z0 = 700.f, DZ = 32.f, DX = L / NX;
static const size_t N = (size_t)NX * NX;
static Noise Sh, De;
static float COV = 0.24f, SHEET = 1.f, CARVE = 1.4f, WARP = 1.f, HMUL = 1.6f, DEN = 1.1f, KEEP = .04f, SD = .4f, SEED = 1, BSOFT = .25f, RX = 252, RY = 958;

static uint32_t hsh(int x, int y, int z) { uint32_t h = x * 374761393u + y * 668265263u + z * 2147483647u + 0x9e3779b9u; h = (h ^ (h >> 13)) * 1274126177u; h = (h ^ (h >> 15)) * 2246822519u; return h ^ (h >> 16); }
struct Rng { uint32_t h; float u() { h = h * 1664525u + 1013904223u; uint32_t x = h ^ (h >> 15); x *= 2246822519u; x ^= x >> 13; return (x >> 8) / 16777216.f; } float r(float a, float b) { return a + (b - a) * u(); } };
// 會重複的平滑雜訊：fx、fy＝一圈幾格
static float pn(float2 uv, int fx, int fy, int seed)
{
	float x = uv.x * fx, y = uv.y * fy; int X = (int)floorf(x), Y = (int)floorf(y); float a = x - X, b = y - Y; a = a * a * a * (a * (a * 6 - 15) + 10); b = b * b * b * (b * (b * 6 - 15) + 10);
	auto g = [&](int i, int j) { return (hsh(((X + i) % fx + fx) % fx, ((Y + j) % fy + fy) % fy, seed) >> 8) / 16777216.f; }; return lerp(lerp(g(0, 0), g(1, 0), a), lerp(g(0, 1), g(1, 1), a), b);
}
static float field(float2 uv) { uv += F2(pn(uv, 11, 11, 90) - .5f, pn(uv, 11, 11, 91) - .5f) * .05f; return .20f * pn(uv, 5, 8, 1) + .36f * pn(uv, 11, 19, 2) + .28f * pn(uv, 24, 41, 3) + .16f * pn(uv, 55, 85, 4); }
static float baseZ(float2 uv) { return 1130 + 170 * (pn(uv, 6, 6, 20) - .5f) + 90 * (pn(uv, 31, 31, 21) - .5f) + 26 * (pn(uv, 90, 90, 22) - .5f); }

// kb：中心以下的垂直壓縮（小＝直直往下延伸到雲底，沒有球形下緣）
struct Ball { float x, y, z, r, d, kb; };
static std::vector<Ball> B;
static void grow(Rng &g, float x, float y, float z, float r, float d, int gen, float kb = 1)
{
	B.push_back({x, y, z, r, d, kb}); if (gen == 0 || r < 85) return; int n = 6 + (int)(g.u() * 6);
	for (int i = 0; i < n; i++) { float a = g.r(0, 6.2832f), e = g.r(-.25f, 1.f), c = sqrtf(max(0, 1 - e * e)), k = g.u(), q = r * lerp(.26f, .62f, k * k), o = r * g.r(.72f, 1.02f) - .15f * q; grow(g, x + o * c * cosf(a), y + o * c * sinf(a), z + o * e, q, d, gen - 1); }
}
// 一座塔：由下往上一顆顆熱氣泡，底寬、側面陡，越高越往下風（+x）偏
static void tower(Rng &g, float x, float y, float R, float H, float d)
{
	float zb = baseZ(F2(x / L, y / L)), z = zb + .25f * R, dx = 0, dy = 0; float top = zb + H - .6f * R; int k = 0;
	for (;; k++) { float t = H > 1 ? clamp((z - zb) / H, 0, 1) : 0, r = R * lerp(1.12f, .72f, t) * g.r(.82f, 1.15f); if (z >= top) z = top; grow(g, x + dx, y + dy, z, r, d, 2, k ? 1.f : .3f); if (z >= top || k > 12) break; z += r * g.r(.55f, .8f); dx += R * g.r(-.18f, .34f); dy += R * g.r(-.24f, .24f); }
	int skirt = 2 + (int)(g.u() * 4); for (int i = 0; i < skirt; i++) { float a = g.r(0, 6.2832f), r = R * g.r(.35f, .75f); grow(g, x + cosf(a) * R * 1.1f, y + sinf(a) * R * 1.1f, zb + r * g.r(.1f, .5f), r, d, 1, .3f); }
}
// 碎雲：一小撮順風拉開的碎絮，不是一顆蛋。用自己的亂數，才不會動到塔的排列
static void wisp(float x, float y, float z, float r, float d)
{
	Rng g{hsh((int)(x * 4), (int)(y * 4), (int)(r * 16))}; int n = 5 + (int)(r / 14); float an = g.r(-.5f, .5f), ca = cosf(an), sa = sinf(an);
	for (int i = 0; i < n; i++) { float t = g.r(-1, 1), k = g.u(), px = t * r * 2.4f, py = g.r(-1, 1) * r * .8f * (1 - .6f * t * t); B.push_back({x + px * ca - py * sa, y + px * sa + py * ca, z + g.r(-.2f, .6f) * r * (1 - t * t), min(r, 85) * lerp(.3f, .72f, k * k) * (1 - .35f * t * t), d * g.r(.5f, 1.1f), .5f}); }
}
static void place()
{
	const int M = 1024; std::vector<uint8_t> cov(M * M); size_t full = 0, want = (size_t)(COV * M * M); Rng g{(uint32_t)SEED * 7919u + 17}; int groups = 0, towers = 0;
	for (int it = 0; it < 400000 && full < want; it++)
	{
		float2 c = F2(g.u(), g.u()); float f = field(c), Rg = min(260 * powf(max(g.u(), 1e-5f), -1 / 1.35f), 2700), need = lerp(.44f, .54f, saturate(Rg / 1800)); float life = g.u(); if (g.u() > smoothstep(need - .08f, need + .12f, f) * (cov[(size_t)(c.y * M) * M + (size_t)(c.x * M)] ? KEEP : 1.f)) continue; groups++;
		float el = g.r(1.f, 1.9f), an = g.r(-.5f, .5f), ca = cosf(an), sa = sinf(an), Hg = HMUL * lerp(230, 1250, powf(saturate(Rg / 2200), .75f)) * lerp(.45f, 1.15f, life), dn = life < .22f ? .45f : 1.f; int sd = (int)(g.u() * 1e6f);
		// 群裡再分幾堆：堆和堆之間留溝，每堆自己的大小、高矮差很多
		int ns = (int)(1 + Rg * Rg * el * 3.1416f / (DEN * 1e6f));
		for (int k = 0; k < ns; k++)
		{
			float a = g.r(0, 6.2832f), q = ns == 1 ? 0 : powf(g.u(), .55f), lim = .72f + .56f * pn(F2(a / 6.2832f, .5f), 7, 1, sd), sx = cosf(a) * q * lim * Rg * el, sy = sinf(a) * q * lim * Rg, Rs = ns == 1 ? Rg : min(210 * powf(max(g.u(), 1e-4f), -1 / 1.9f), min(1100, .7f * Rg));
			float hill = .3f + .7f * powf(max(0, 1 - q * q), .8f), Hs = Hg * hill * g.r(.3f, 1.25f) * powf(Rs / 420, .35f); Hs = min(Hs, 1.55f * Rs + 90); int n = 1 + (int)(Rs * Rs / (165 * 165) * g.r(.5f, 1.1f));
			for (int i = 0; i < n; i++)
			{
			float t = g.r(0, 6.2832f), e = i ? sqrtf(g.u()) * .95f : 0, px = sx + cosf(t) * e * Rs * 1.15f, py = sy + sinf(t) * e * Rs * .9f, x = c.x * L + px * ca - py * sa, y = c.y * L + px * sa + py * ca;
			float R = i ? min(75 * powf(max(g.u(), 1e-4f), -1 / 2.1f), max(110, .42f * Rs)) : clamp(.5f * Rs, 80, 480), H = clamp(Hs * (1 - .7f * e * e) * g.r(.55f, 1.05f) * (i ? powf(min(R / 200, 1.3f), .4f) : 1), R * .8f, 1500); H = H / powf(1 + powf(H / 1250, 4), .25f); R = min(R, 90 + .75f * H); tower(g, x, y, R, H, dn * (q > .85f ? g.r(.4f, 1) : 1)); towers++;
			int X = (int)floorf(x / L * M), Y = (int)floorf(y / L * M), w = (int)(R * 1.35f / (L / M)) + 0; for (int j = -w; j <= w; j++) for (int k = -w; k <= w; k++) if (j * j + k * k <= w * w) { uint8_t &o = cov[(size_t)((Y + j) & (M - 1)) * M + ((X + k) & (M - 1))]; if (!o) o = 1, full++; }
			}
		}
		// 群邊緣剝落的碎雲：小、淡、大小差很多
		int m = (int)(3 + Rg / 130); for (int i = 0; i < m; i++) { float a = g.r(0, 6.2832f), q = 1 + .75f * g.u() * g.u() + .05f; float x = c.x * L + cosf(a) * q * Rg * el, y = c.y * L + sinf(a) * q * Rg, r = g.r(38, 60) * powf(max(g.u(), .02f), -.35f); float zb = baseZ(F2(x / L, y / L)); int k = 1 + (int)(g.u() * 4); for (int j = 0; j < k; j++) wisp(x + g.r(-1.6f, 1.6f) * r, y + g.r(-1, 1) * r, zb + g.r(.2f, 1.3f) * r, r * g.r(.6f, 1), g.r(.15f, .5f)); }
	}
	fprintf(stderr, "群 %d 塔 %d 泡 %zu\n", groups, towers, B.size());
}
int main(int c, char **v)
{
	std::string in = v[1], out = v[2]; struct { const char *n; float *p; } O[] = {{"cov", &COV}, {"sheet", &SHEET}, {"carve", &CARVE}, {"warp", &WARP}, {"h", &HMUL}, {"den", &DEN}, {"keep", &KEEP}, {"sd", &SD}, {"seed", &SEED}, {"bsoft", &BSOFT}, {"rx", &RX}, {"ry", &RY}}; for (int i = 3; i + 1 < c; i += 2) for (auto &o : O) if (!strcmp(o.n, v[i])) *o.p = atof(v[i + 1]);
	Sh.load(in + "/shape.u8", 128); De.load(in + "/detail.u8", 64); place();
	auto id = [&](int x, int y, int z) { return (size_t)z * N + (size_t)(y & (NX - 1)) * NX + (x & (NX - 1)); };
	const float FAR = 384; std::vector<float> S(N * NZ, -FAR), D; const size_t A = (size_t)AX * AX; std::vector<float> Dn(A * AZ, 0.f);
	// 蓋泡泡：依 y 分帶，每條帶一個執行緒，順序固定
	const int BW = 32, NB = NX / BW; std::vector<std::vector<uint32_t>> bin(NB); for (uint32_t i = 0; i < B.size(); i++) { float w = B[i].r + 90; int a = (int)floorf((B[i].y - w) / DX), b = (int)floorf((B[i].y + w) / DX) + 1; for (int k = a >> 5; k <= b >> 5; k++) bin[k & (NB - 1)].push_back(i); }
	par(NB, [&](int bi) { for (uint32_t i : bin[bi]) {
		const Ball &b = B[i]; float w = b.r + 70; int x0 = (int)floorf((b.x - w) / DX), x1 = (int)floorf((b.x + w) / DX), z0 = std::max(0, (int)floorf((b.z - w / b.kb - Z0) / DZ)), z1 = std::min(NZ - 1, (int)floorf((b.z + w - Z0) / DZ));
		for (int yy = 0; yy < BW; yy++) { int y = bi * BW + yy; float dy = (y + .5f) * DX - b.y; dy -= L * roundf(dy / L); if (fabsf(dy) > w) continue; for (int z = z0; z <= z1; z++) { float dz = (Z0 + (z + .5f) * DZ - b.z) * (Z0 + (z + .5f) * DZ < b.z ? b.kb : 1.05f), k2 = dy * dy + dz * dz; if (k2 > w * w) continue; for (int x = x0; x <= x1; x++) {
			float dx = (x + .5f) * DX - b.x, s = b.r - sqrtf(dx * dx + k2); if (s < -70) continue; float &o = S[id(x, y, z)], h = max(18 - fabsf(o - s), 0); o = max(o, s) + h * h / 72; if (s > -45) { float &e = Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + ((x & (NX - 1)) / 2)]; if (yy % 2 == 0 && x % 2 == 0) e = max(e, b.d * saturate((s + 45) / 55)); } } } } } });
	B.clear(); B.shrink_to_fit(); fprintf(stderr, "蓋好\n");
	// 扭一點（圓球感不見）、切平雲底、由外往內刻三級、加上塔間薄層
	std::vector<float> Q(S.size()); const float2 dum = F2(0, 0); (void)dum;
	par(NX, [&](int y) { for (int x = 0; x < NX; x++) {
		float2 uv = F2((x + .5f) / NX, (y + .5f) / NX); float f = field(uv), zb = baseZ(uv); float2 wuv = uv + F2(pn(uv, 40, 40, 60) - .5f, pn(uv, 40, 40, 61) - .5f) * .012f;
		// 薄層：疏密圖中等以上的地方才有，自己有破洞和順風紋
		float th = SHEET * (300 * (f - .475f) / .1f * .5f + 230 * (pn(wuv, 48, 100, 40) - .5f) + 150 * (pn(wuv, 190, 420, 41) - .5f) + 60 * (pn(uv, 520, 900, 42) - .5f)); th = 240 * (1 - expf(-max(th, 0) / 200)) - (th < 0 ? -th : 0); float zs = zb + 70 + 80 * (pn(uv, 25, 25, 43) - .5f), vk = saturate((.42f * pn(wuv, 45, 90, 44) + .33f * pn(wuv, 130, 330, 45) + .25f * pn(wuv, 300, 640, 46) - .33f) / .38f), dsh = SD * lerp(.0f, .2f, vk * vk);      // 薄層疏密差很多：有的地方像紗、有的幾乎沒有
		for (int z = 0; z < NZ; z++)
		{
			float h = Z0 + (z + .5f) * DZ; float3 q = F3(uv.x * L, uv.y * L, h); float s; const int P1 = 34, P2 = 104, P3 = 236;
			float4 a = Sh.at(F3(uv.x * P1, uv.y * P1, h * P1 / L)); float3 w = (F3(a.y, a.z, a.w) - .52f) * (WARP * 230.f * lerp(.4f, 1.f, smoothstep(zb, zb + 200, h)));
			{ float X = (q.x + w.x) / DX - .5f, Y = (q.y + w.y) / DX - .5f, Z = clamp((h + w.z * .6f - Z0) / DZ - .5f, 0, NZ - 1.001f); int xi = (int)floorf(X), yi = (int)floorf(Y), zi = (int)Z; float u = X - xi, vv = Y - yi, t = Z - zi; auto pl = [&](int k) { return lerp(lerp(S[id(xi, yi, k)], S[id(xi + 1, yi, k)], u), lerp(S[id(xi, yi + 1, k)], S[id(xi + 1, yi + 1, k)], u), vv); }; s = lerp(pl(zi), pl(std::min(zi + 1, NZ - 1)), t); }
			if (s > -60 && s < 200)
			{
				float4 b = Sh.at(F3(uv.x * P2 + .13f * a.y, uv.y * P2 + .13f * a.z, h * P2 / L)), e = Sh.at(F3(uv.y * P3 + .1f * b.y, uv.x * P3 + .1f * b.z, h * P3 / L)); float up = smoothstep(zb, zb + 350, h), ed = (1 - smoothstep(40, 200, s)) * lerp(.12f, 1.f, smoothstep(zb + 10, zb + 230, h));      // 雲底不刻
				
				s -= CARVE * ed * (150 * (b.y - .47f) + 90 * (b.z - .49f) + lerp(35.f, 70.f, up) * (e.y - .50f) + 45 * (e.z - .5f));
			}
			float bot = (h - zb) * .8f; s = min(s, bot);
			float sh = th * .5f - fabsf(h - zs) * 1.0f; if (sh > s) { s = sh; }
			if (z % 2 == 0 && x % 2 == 0 && y % 2 == 0) { float &e = Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2]; e = max(e * lerp(BSOFT, 1.f, smoothstep(zb - 30, zb + 170, h)), dsh * saturate((sh + 30) / 40)); }      // 雲底淡，所以軟
			Q[id(x, y, z)] = clamp(s, -FAR, 256);
		}
	} });
	S.swap(Q); Q.clear(); Q.shrink_to_fit(); size_t n1 = 0; for (float s : S) n1 += s > 0; fprintf(stderr, "刻好 雲佔 %.3f\n", n1 / double(S.size())); D.resize(S.size());
	// 換成真的離雲面多遠（同 cloud_vol/bake.cpp 的 redist）
	{
		std::vector<float> G(S.size()), E(S.size()); par(NZ, [&](int z) { for (int y = 0; y < NX; y++) for (int x = 0; x < NX; x++) {
			size_t o = id(x, y, z); float s0 = S[o]; bool nb = false; for (int k = 0; k < 6 && !nb; k++) nb = (S[id(x + (k == 0) - (k == 1), y + (k == 2) - (k == 3), std::clamp(z + (k == 4) - (k == 5), 0, NZ - 1))] > 0) != (s0 > 0); if (!nb) { G[o] = 1e9f; continue; }
			float gx = (S[id(x + 1, y, z)] - S[id(x - 1, y, z)]) / (2 * DX), gy = (S[id(x, y + 1, z)] - S[id(x, y - 1, z)]) / (2 * DX), gz = (S[id(x, y, std::min(z + 1, NZ - 1))] - S[id(x, y, std::max(z - 1, 0))]) / (2 * DZ); G[o] = min(fabsf(s0) / max(sqrtf(gx * gx + gy * gy + gz * gz), 0.3f), 40.f); } });
		par((int)(S.size() / NX), [&](int i) { size_t o = (size_t)i * NX; for (int x = 0; x < NX; x++) E[o + x] = G[o + x] < 1e8f ? G[o + x] * G[o + x] : 1e12f; });
		const int WX = (int)ceilf(FAR / DX), WZ = (int)ceilf(FAR / DZ); std::vector<float> T(E.size());
		for (int ax = 0; ax < 3; ax++) { int W = ax == 2 ? WZ : WX; float h = ax == 2 ? DZ : DX; par(NZ, [&](int z) { std::vector<float> r(NX), t(NX + 2 * W); for (int y = 0; y < NX; y++) { size_t o = id(0, y, z); std::fill(r.begin(), r.end(), 1e12f); if (!ax) for (int x = 0; x < NX + 2 * W; x++) t[x] = E[o + ((x - W) & (NX - 1))]; for (int k = -W; k <= W; k++) { float a = k * h * k * h; if (ax == 2 && (z + k < 0 || z + k >= NZ)) continue; const float *e = ax == 2 ? &E[id(0, y, z + k)] : ax == 1 ? &E[id(0, y + k, z)] : &t[W + k]; float *R = r.data(); for (int x = 0; x < NX; x++) R[x] = R[x] < e[x] + a ? R[x] : e[x] + a; } std::copy(r.begin(), r.end(), &T[o]); } }); E.swap(T); }
		par((int)(S.size() / NX), [&](int i) { size_t o = (size_t)i * NX; for (int x = 0; x < NX; x++) { float d = min(sqrtf(E[o + x]), FAR); if (G[o + x] < 1e8f) d = G[o + x]; D[o + x] = S[o + x] > 0 ? d : -d; } });
	}
	// 整片平移（格，偶數）：只挑世界起點落在哪一塊，雲形不變
	if (int rx = (int)RX & ~1 & (NX - 1), ry = (int)RY & ~1 & (NX - 1); rx | ry) { S.swap(D); par(NZ, [&](int z) { for (int y = 0; y < NX; y++) for (int x = 0; x < NX; x++) D[id(x, y, z)] = S[id(x + rx, y + ry, z)]; }); const std::vector<float> E = Dn; for (int z = 0; z < AZ; z++) for (int y = 0; y < AX; y++) for (int x = 0; x < AX; x++) Dn[(size_t)z * A + (size_t)y * AX + x] = E[(size_t)z * A + (size_t)((y + ry / 2) & (AX - 1)) * AX + ((x + rx / 2) & (AX - 1))]; }
	std::vector<uint8_t> o8(D.size()); par((int)(D.size() / NX), [&](int i) { size_t o = (size_t)i * NX; for (int x = 0; x < NX; x++) o8[o + x] = (uint8_t)lrintf(clamp((D[o + x] + 384) / 640, 0, 1) * 255); }); wr(out + "/S.u8", o8);
	std::vector<uint8_t> d8(A * AZ); for (size_t i = 0; i < d8.size(); i++) d8[i] = (uint8_t)lrintf(saturate(Dn[i]) * 255); wr(out + "/D.u8", d8); fprintf(stderr, "距離完成\n");
	// 看得到多少天、多少海（同 cloud_vol/bake.cpp），薄層照它的淡濃少擋一點
	std::vector<uint8_t> C(A * AZ); par(AZ, [&](int z) { for (int y = 0; y < AX; y++) for (int x = 0; x < AX; x++) { float s = 0; for (int k = 0; k < 8; k++) s += saturate((D[id(x * 2 + (k & 1), y * 2 + ((k >> 1) & 1), z * 2 + (k >> 2))]) / 60.f); size_t i = (size_t)z * A + (size_t)y * AX + x; C[i] = (uint8_t)(s / 8 * 255 * lerp(.05f, 1.f, saturate(Dn[i]))); } });
	float3 dir[9]; for (int i = 0; i < 9; i++) { float el = i == 0 ? 90 : i < 5 ? 52 : 22, az = i == 0 ? 0 : i < 5 ? 90 * i + 20 : 90 * (i - 5) + 65; el *= M_PI / 180; az *= M_PI / 180; dir[i] = F3(cosf(el) * cosf(az), cosf(el) * sinf(az), sinf(el)); }
	const float wd[9] = {0.24f, 0.13f, 0.13f, 0.13f, 0.13f, 0.06f, 0.06f, 0.06f, 0.06f}; std::vector<uint8_t> V(A * AZ * 2);
	par(AX, [&](int y) { for (int z = 0; z < AZ; z++) for (int x = 0; x < AX; x++) for (int up = 0; up < 2; up++) { float vis = 0; for (int i = 0; i < 9; i++) { float od = 0, t = 0; for (int k = 0; k < 9; k++) { float dt = 40 * powf(1.32f, k), h = t + dt * 0.5f; t += dt; float zz = z + (up ? 1 : -1) * dir[i].z * h / (2 * DZ); int zi = (int)lrintf(zz); if (zi < 0 || zi >= AZ) break; int xi = (int)lrintf(x + dir[i].x * h / (2 * DX)) & (AX - 1), yi = (int)lrintf(y + dir[i].y * h / (2 * DX)) & (AX - 1); od += C[(size_t)zi * A + (size_t)yi * AX + xi] / 255.f * dt; } vis += wd[i] * expf(-od * 0.0040f); } V[((size_t)z * A + (size_t)y * AX + x) * 2 + 1 - up] = (uint8_t)lrintf(saturate(vis) * 255); } });
	wr(out + "/V.u8", V); return 0;
}
