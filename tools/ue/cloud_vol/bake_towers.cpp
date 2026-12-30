// 雲塔群：統計擺放的雲塔＋塔間薄層，烤成固定立體雲共用的三個檔（格式見 tools/ue/cloud_vol/bake.cpp、評審規格第二輪）。
//   2026-12-26 導演：雲底像刀切。雲底不再用同一個高度切平，和凝結高度圓順接起來（round，m），那個高度有公里級的緩起伏（wave，m）。
//     雲塔位置、高矮不變。單獨盲評贏原版 9 勝 1 敗 2 平
//   碎雲：塔和塔之間的薄片，薄到只剩一片的地方不要，留下來的邊緣陡、頂上鼓，成一朵朵小積雲（lump）。盲評贏只改雲底那版 9 勝 2 敗 1 平；海平線疊成橫線沒有解決
//   小球感：最小一代泡不畫（leaf）、泡和泡融成一體（blend、fill），一級級小鼓包改由雜訊從大團表面長出來（nub、carve）。rag 是雲底自己的碎高低，不加的話雲底太光滑，會出現一排排波紋。
//     盲評贏沒有這件的那版 8 勝 3 敗 1 平；金光那座大雲塔的頂變平、右緣變直，由 dome 補
//   dome：只改世界裡一處（金光航線左前方那一群），盲評贏沒改的那版 7 勝 1 敗。同一套收圓用在全部的塔兩次都沒贏（5 勝 7 敗、4 勝 5 敗），別處變尖頭、直牆
//     要還原舊版：dome 0 round 0 lump 0 leaf 0 blend 0 nub 0 rag 0 carve .7 fill .3。數值都是【提案】
//     試過會輸的：減碎雲（frag .3，完整的雲也被打薄）、雲群壓低（low、tall）、雲量降到 23%（3 勝 9 敗，雲海變稀）、雲聚成十幾公里大群（5 勝 7 敗，30,000 ft 看太空）
//   擺放：疏密圖（順風拉長）→ 群（大小照冪次分布，小的多、大的少）→ 塔（同樣小的多、大的少，群中央高）→ 每座塔由往上長的熱氣泡疊成，
//         泡上再長泡（兩代），底部切平。之後整體扭一點、由外往內刻，再換成真的距離。
//   塔之間：很薄的一層，D 低所以透得到海。全部在一圈 87.1 km 內頭尾相接，沒有接縫，也不讀鏡頭。
// 輸出 S.u8、V.u8、D.u8、K.u8（這一格屬於哪朵雲：厚實排名、離中心多遠，1024×1024×3）。用法：bake_towers <雜訊資料夾> <輸出資料夾> [名稱 值 …]，要用 cloud_vol 的 tex.h（-I）
#include <algorithm>
#include "tex.h"
#include <cstring>
static const int NX = 2048, NZ = 64, AX = 1024, AZ = 32;
static const float L = 87100.f, Z0 = VOL_Z0, DZ = VOL_H / NZ, DX = L / NX;
static const size_t N = (size_t)NX * NX;
static Noise Sh, De;
static float COV = 0.24f, SHEET = 1.f, CARVE = .55f, WARP = .8f, HMUL = 1.6f, DEN = 2.6f, KEEP = .04f, SD = .4f, SEED = 1, LEAF = 1, BLEND = 28, FRAG = 1, ROUND = 90, THIN = .475f, LOW = 1, TALL = 1, FILL = .5f, WAVE = 220, NUB = 1, RAG = .55f, LUMP = 2, DOME = 1, SEA = 1, BASE = 1, THK = 420, HILL = 1, PUFF = 0, RIDGE = 0, VEIL = .15f;
// 第二關的陰雨：storm 1。雲海區擴大到整圈、不留洞，中間填實。雲底、雲頂照網頁版陰雨看得到的高度（VolumetricSky.ts：visibleBaseFt 約 4,700 ft；主雲海雲頂 11,000 ft＝導演 12-18 把薄雲搬到 25,000 ft 以前就在那裡的那片），
//   底和頂的起伏、雲堆收矮多少是【提案】。25,000 ft 那層薄雲在上層雲（make_storm_high.py）
static float STORM = 0; static const float STORM_BASE = 1433.f, STORM_TOP = 3000.f;

static uint32_t hsh(int x, int y, int z) { uint32_t h = x * 374761393u + y * 668265263u + z * 2147483647u + 0x9e3779b9u; h = (h ^ (h >> 13)) * 1274126177u; h = (h ^ (h >> 15)) * 2246822519u; return h ^ (h >> 16); }
struct Rng { uint32_t h; float u() { h = h * 1664525u + 1013904223u; uint32_t x = h ^ (h >> 15); x *= 2246822519u; x ^= x >> 13; return (x >> 8) / 16777216.f; } float r(float a, float b) { return a + (b - a) * u(); } };
// 會重複的平滑雜訊：fx、fy＝一圈幾格
static float pn(float2 uv, int fx, int fy, int seed)
{
	float x = uv.x * fx, y = uv.y * fy; int X = (int)floorf(x), Y = (int)floorf(y); float a = x - X, b = y - Y; a = a * a * a * (a * (a * 6 - 15) + 10); b = b * b * b * (b * (b * 6 - 15) + 10);
	auto g = [&](int i, int j) { return (hsh(((X + i) % fx + fx) % fx, ((Y + j) % fy + fy) % fy, seed) >> 8) / 16777216.f; }; return lerp(lerp(g(0, 0), g(1, 0), a), lerp(g(0, 1), g(1, 1), a), b);
}
static float field(float2 uv) { uv += F2(pn(uv, 11, 11, 90) - .5f, pn(uv, 11, 11, 91) - .5f) * .05f; return .20f * pn(uv, 5, 8, 1) + .36f * pn(uv, 11, 19, 2) + .28f * pn(uv, 24, 41, 3) + .16f * pn(uv, 55, 85, 4); }
// 雲底：不是同一個面。十幾公里、三公里、一公里三種起伏，一群和一群的底看得出高低（以前 90% 的雲底擠在 ±90 m 裡，遠看就是一條平線）
static std::vector<float> *ZBASE = nullptr;      // 疏雲自己的雲底高度圖
static float baseZ(float2 uv) { if (ZBASE) return (*ZBASE)[(size_t)((int)floorf(uv.y * NX) & (NX - 1)) * NX + ((int)floorf(uv.x * NX) & (NX - 1))]; return 1130 + lerp(170, 330, BASE) * (pn(uv, 6, 6, 20) - .5f) + lerp(90, 330, BASE) * (pn(uv, 31, 31, 21) - .5f) + lerp(60, 150, BASE) * (pn(uv, 90, 90, 22) - .5f); }
// 雲海區（1）和散開的積雲區（0）。沿 v 一條寬約 50 km 的帶，邊緣彎曲，中間約 8 km 慢慢過渡；島、日落、金光都在積雲區
static float seaM(float2 uv) { if (STORM > 0) return 1; if (SEA <= 0) return 0; float d = uv.y - 1.02f; d = fabsf(d - roundf(d)) + .07f * (pn(uv, 5, 5, 70) - .5f) + .05f * (pn(uv, 17, 17, 71) - .5f); return 1 - smoothstep(.31f, .40f, d); }
// 雲海底層的頂面高度（不含小鼓包）
static float seaTop(float2 uv) { return (STORM > 0 ? STORM_TOP : 1330) + 160 * (pn(uv, 9, 9, 72) - .5f) + 90 * (pn(uv, 26, 26, 73) - .5f); }

static const float FAR_S = 384;
static float SLIM = 2.1f;      // 高度超過半徑幾倍就補肩膀，0＝關
struct Ball { float x, y, z, r, d; };
static std::vector<Ball> B; static bool Skip = false;
static void grow(Rng &g, float x, float y, float z, float r, float d, int gen, int leaf)
{
	if (gen >= leaf && !Skip) B.push_back({x, y, z, r, d}); if (gen == 0 || r < 85) return; int n = 6 + (int)(g.u() * 6);
	for (int i = 0; i < n; i++) { float a = g.r(0, 6.2832f), e = g.r(-.25f, 1.f), c = sqrtf(max(0, 1 - e * e)), k = g.u(), q = r * lerp(.26f, .62f, k * k), o = r * g.r(.72f, 1.02f) - .15f * q; grow(g, x + o * c * cosf(a), y + o * c * sinf(a), z + o * e, q, d, gen - 1, leaf); }
}
// 一座塔：由下往上一顆顆熱氣泡，底寬、側面陡，越高越往下風（+x）偏
static void tower(Rng &g, float x, float y, float R, float H, float d, int gen = 2)
{
	float zb = baseZ(F2(x / L, y / L)), z = zb + .25f * R, dx = 0, dy = 0; float top = zb + H - .6f * R; int k = 0;
	for (;; k++) { float t = H > 1 ? clamp((z - zb) / H, 0, 1) : 0, r = R * lerp(1.12f, .72f, t) * g.r(.82f, 1.15f); if (z >= top) z = top; grow(g, x + dx, y + dy, z, r, d, gen, (int)LEAF); if (z >= top || k > 12) break; z += r * g.r(.55f, .8f); dx += R * g.r(-.18f, .34f); dy += R * g.r(-.24f, .24f); }
	int skirt = 2 + (int)(g.u() * 4); for (int i = 0; i < skirt; i++) { float a = g.r(0, 6.2832f), r = R * g.r(.35f, .75f); grow(g, x + cosf(a) * R * 1.1f, y + sinf(a) * R * 1.1f, zb + r * g.r(.1f, .5f), r, d, 1, std::min((int)LEAF, 1)); }
}
// 一小片碎雲：順風拉長的淡絮，由兩三條接在一起的小泡串成，中間厚兩端細，不會是一顆光滑的球
static void shred(Rng g, float x, float y, float zb, float r)
{
	float an = g.r(-.6f, .6f), d = g.r(.03f, .15f); int m = 2 + (int)(g.u() * 3);
	for (int k = 0; k < m; k++)
	{
		int n = 7 + (int)(g.u() * 9); float px = x + g.r(-.7f, .7f) * r, py = y + g.r(-.7f, .7f) * r, pz = zb + r * .45f * g.u(), a = an + g.r(-.5f, .5f);
		for (int i = 0; i < n; i++) { float t = (i + .5f) / n, q = max(r * lerp(.16f, .42f, 4 * t * (1 - t)) * g.r(.6f, 1.25f), 26); B.push_back({px, py, pz + q * .3f, q, d}); a += g.r(-.7f, .7f); px += cosf(a) * q * .95f; py += sinf(a) * q * .95f; pz += g.r(-.2f, .25f) * q; }
	}
}
// 雲海：少數連成山脊的大雲堆，加上一群一群長在底層上的小雲頂。群和群之間留平
// 雲海的雲頂高度圖：底層的大起伏＋成片成條的雲群＋長條大雲堆，全部連成同一片（不是一顆顆球疊起來）。Top＝雲頂高度，Hp＝比底層高出多少
static float SWELL = 1.6f, HEAP = 1.15f, WALL = 9, FLANK = 1, THINV = 1, BITS = .07f, TUFT = 1, BULGE = 0, SPIKE = 100, HB = 0, LOWR = 0, OPEN = 64, TIPV = 3, BODY = 190, REL = 1, BIG = 1.2f, SMALL = 1, BAND = 0, BEND = 0; static std::vector<float> Top, Hp, Tf, Wl; 
// 一格一朵圓頂，大小和高矮差很多，鄰居互相接起來
static float dome(float2 uv, int f, int seed)
{
	float X = uv.x * f, Y = uv.y * f, o = 0; int xi = (int)floorf(X), yi = (int)floorf(Y);
	for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { int cx = ((xi + i) % f + f) % f, cy = ((yi + j) % f + f) % f; auto q = [&](int k) { return (hsh(cx, cy, seed * 8 + k) >> 8) / 16777216.f; }; float k = q(2), R = lerp(.45f, 1.f, k), dx = X - xi - i - q(0), dy = Y - yi - j - q(1), d = (dx * dx + dy * dy) / (R * R); if (d < 1) o = max(o, lerp(.35f, 1.f, k * q(3)) * sqrtf(1 - d * d)); }
	return o;
}
// 立體的圓鼓包（一格一顆，大小差很多），每 L 重複；給大雲堆的側面用。只有高度圖的話，側面是一片光滑的布
static float dome3(float3 q, int f, int seed)
{
	float X = q.x / L * f, Y = q.y / L * f, Z = q.z / L * f + 100, o = 0; int xi = (int)floorf(X), yi = (int)floorf(Y), zi = (int)floorf(Z);
	for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { int cx = ((xi + i) % f + f) % f, cy = ((yi + j) % f + f) % f, cs = (seed * 64 + (zi + k) % 1024) * 8; auto h = [&](int n) { return (hsh(cx, cy, cs + n) >> 8) / 16777216.f; }; float g = h(3), R = lerp(.55f, 1.f, g), dx = X - xi - i - h(0), dy = Y - yi - j - h(1), dz = Z - zi - k - h(2), d = (dx * dx + dy * dy + dz * dz) / (R * R); if (d < 1) o = max(o, R * sqrtf(1 - d)); }
	return o;
}
// 哪裡重做大形（1）：下方大雲；成群小雲（近處 2～5 公里那片）要 small 1 才做，查圖和專家過了才預設打開（中心、半寬，單位是整份雲形的幾分之幾），邊緣慢慢接回原樣。導演圈好的雲、穿雲那格都在外面；成群小雲打開時，朝西那格遠處會變
static float bodyM(float2 uv)
{
	const float at[][4] = {{.9680f, .4975f, .0155f, .0145f}, {.7836f, .4785f, .030f, .030f}}; float m = 0;
	for (auto &k : at) { if (&k != at && SMALL <= 0) break; float dx = uv.x - k[0], dy = uv.y - k[1]; dx -= roundf(dx); dy -= roundf(dy); m = max(m, 1 - smoothstep(.86f, 1.f, hypotf(dx / k[2], dy / k[3]))); }
	return m * (1 - smoothstep(0, .02f, seaM(uv)));
}
static void seaTops()
{
	Top.assign((size_t)NX * NX, 0); Hp.assign((size_t)NX * NX, 0); Tf.assign((size_t)NX * NX, 0); Wl.assign((size_t)NX * NX, 0); struct Ln { float x, y, an, len, wd, h, bend, ph; }; std::vector<Ln> P; Rng g{(uint32_t)SEED * 104729u + 5}; const float dir = .55f; auto wrap = [](float a) { return a - L * roundf(a / L); };
	for (int it = 0; it < 20000 && (int)P.size() < (int)WALL; it++) { Ln q{g.u() * L, g.u() * L, .26f + g.r(-.35f, .35f), g.r(12000, 22000), g.r(3000, 5000), g.r(2300, 3400), g.r(-.35f, .35f), g.r(0, 6.28f)}; if (seaM(F2(q.x / L, q.y / L)) < .97f) continue; bool ok = true; for (auto &p : P) ok &= hypotf(wrap(p.x - q.x), wrap(p.y - q.y)) > 13500; if (ok) { P.push_back(q); if (getenv("AZR_TOP")) { float X = (q.x / L - .5f) , Y = (q.y / L - .8f); fprintf(stdout, "牆 東 %.0f 北 %.0f 長 %.0f 高 %.0f\n", 30000 + L * (-.907044f * X + .421036f * Y), 14000 + L * (.421036f * X + .907044f * Y), q.len, q.h); } } }
	par(NX, [&](int y) { for (int x = 0; x < NX; x++) {
		float2 uv = F2((x + .5f) / NX, (y + .5f) / NX), w = uv + F2(pn(uv, 60, 60, 60) - .5f, pn(uv, 60, 60, 61) - .5f) * .005f + F2(pn(uv, 190, 190, 62) - .5f, pn(uv, 190, 190, 63) - .5f) * .0012f;
		float base = seaTop(uv) + SWELL * (420 * (pn(w, 10, 10, 72) - .5f) + 260 * (pn(w, 24, 24, 73) - .5f) + 45 * (pn(w, 70, 70, 74) - .5f));
		if (STORM <= 0) base = base < 1300 ? 1300 - 150 * tanhf((1300 - base) / 300) : base;      // 最低的谷也要留得下一層薄紗，不然整塊破洞露出海
		// 長條大雲堆：頂高低差很多，一側陡一側緩，腳慢慢化進底層
		float wall = 0; for (auto &q : P) { float dx = wrap(w.x * L - q.x), dy = wrap(w.y * L - q.y), a = dx * cosf(q.an) + dy * sinf(q.an), b = -dx * sinf(q.an) + dy * cosf(q.an), t = a / (q.len * .5f); if (fabsf(t) > 1.1f) continue; b += q.bend * q.len * .35f * (t * t - .4f) + 900 * sinf(q.ph + t * 5); float e = max(1 - t * t, 0), W = q.wd * (.35f + .65f * sqrtf(e)), v = b / W * (b > 0 ? 2.1f : .8f), c = max(1 - v * v, 0); wall = max(wall, q.h * powf(e, .35f) * powf(c, .5f) * (.84f + .16f * sinf(q.ph * 2 + t * 9))); }
		wall *= 1 + HB * .75f * (pn(w, 44, 44, 93) - .5f) + HB * .35f * (pn(w, 96, 96, 94) - .5f);      // 頂邊高低有變化，不然從側面看是一座平頂的梯形
		if (STORM > 0) wall *= .5f;      // 雲層上限 5,308 m：照原本的高度會被切平
		// 雲群：沿風向拉長的帶，帶和帶之間是平的薄紗
		float band = .26f * pn(w, 9, 14, 75) + .56f * pn(w, 26, 44, 76) + .18f * pn(w, 60, 96, 77), A = lerp(smoothstep(.42f, .55f, band), smoothstep(.37f, .50f, .48f * pn(w, 9, 14, 75) + .42f * pn(w, 21, 34, 76) + .10f * pn(w, 52, 80, 77)), smoothstep(60, 500, wall)), heap = HEAP * 800 * A * (.2f + 1.6f * pn(w, 16, 16, 79));
		float r1 = dome(w, 34, 1), r2 = dome(w, 97, 2), r3 = dome(w, 211, 3), r4 = dome(w, 431, 4), h1 = dome(w, 176, 5);
		float tf = TUFT * smoothstep(.45f, .53f, .6f * pn(w, 24, 40, 88) + .4f * pn(w, 60, 96, 89)) * smoothstep(.15f, .7f, A) * (1 - smoothstep(150, 700, wall)), cl = heap * (.62f * r1 * r1 + (.16f + .62f * pn(w, 19, 19, 87) * r1) * r2 + BITS * (.36f * h1 + .26f * r3 + .13f * r4)) + tf * (60 + 380 * h1 * lerp(.4f, 1.f, r2) + 260 * r3 * lerp(.4f, 1.f, h1) + 130 * r4) + wall * (.22f + .58f * r1 + .36f * r2 + BITS * (.08f * r3 + .03f * r4));
		// 雲群之間的平緩底層：一片片低矮的小雲群（影片右下那片細密明亮的低雲），片和片之間照舊平緩
		cl += LOWR * smoothstep(.53f, .64f, .65f * pn(w, 17, 40, 95) + .35f * pn(w, 40, 84, 96)) * (1 - smoothstep(40, 300, cl)) * (40 + 150 * dome(w, 233, 6) * lerp(.5f, 1.f, pn(w, 60, 60, 97)) + 60 * r4);
		size_t i = (size_t)y * NX + x; Hp[i] = cl; Tf[i] = tf; Wl[i] = smoothstep(150, 900, wall); Top[i] = min(base + cl + 18 * (pn(w, 150, 150, 80) - .5f) * (1 - A), 4850.f); } });
	// 大雲堆頂先抹掉一兩格寬的尖脊（扭過以後會變成破洞、尖勾），細節改由側面的立體鼓包長出來。別處一格都不動
	std::vector<float> T = Top; par(NX, [&](int y) { for (int x = 0; x < NX; x++) { size_t i = (size_t)y * NX + x; if (Wl[i] <= 0) continue; float t = 0, n = 0; for (int b = -4; b <= 4; b++) for (int a = -4; a <= 4; a++) { float g = expf(-(a * a + b * b) / 8.f); t += g * T[(size_t)((y + b) & (NX - 1)) * NX + ((x + a) & (NX - 1))]; n += g; } Top[i] = lerp(T[i], t / n, Wl[i] * min(BULGE, 1.f)); } });
}
#include "scatter.h"
#include "kit.h"
static void seaPlace()
{
	Rng g{(uint32_t)SEED * 104729u + 5}; std::vector<float3> P; const float dir = .55f;      // 山脊、雲帶大致同一個走向
	auto wrap = [](float a) { return a - L * roundf(a / L); };
	for (int it = 0; it < 20000 && (int)P.size() < (int)RIDGE; it++)
	{
		float x = g.u() * L, y = g.u() * L, len = g.r(9000, 18000), an = dir + g.r(-.5f, .5f), big = powf(g.u(), .7f); if (seaM(F2(x / L, y / L)) < .97f) continue; bool ok = true; for (auto &p : P) ok &= hypotf(wrap(p.x - x), wrap(p.y - y)) > 17000; if (!ok) continue; P.push_back(F3(x, y, len));
		Rng h{(uint32_t)it * 2654435761u + 77}; int n = (int)(len / 700); float bend = h.r(-.5f, .5f), hm = HILL * lerp(1700, 3300, big), ph = h.r(0, 6.28f);
		for (int i = 0; i < n; i++)
		{
			float t = (i + .5f) / n * 2 - 1, a = an + bend * t, prof = powf(max(1 - t * t, 0), .55f) * (.78f + .22f * sinf(ph + t * 7)), px = x + cosf(a) * t * len * .5f, py = y + sinf(a) * t * len * .5f, wd = lerp(800, 2600, prof) * h.r(.8f, 1.2f);
			int m = 3 + (int)(wd / 420); for (int k = 0; k < m; k++) { float q = h.r(-1, 1), sx = -sinf(a) * q * wd, sy = cosf(a) * q * wd, H = (hm * prof * (1 - .75f * q * q) + 180) * h.r(.72f, 1.08f), R = clamp(H * h.r(.28f, .45f), 220, 1050); tower(h, px + sx + h.r(-350, 350), py + sy + h.r(-350, 350), R, min(H + 200, 3900), 1, 3); }
		}
	}
	int groups = 0, dots = 0; const int want = (int)(PUFF * 420);
	for (int it = 0; it < want * 3; it++)
	{
		float x = g.u() * L, y = g.u() * L; float2 uv = F2(x / L, y / L); float m = seaM(uv), f = .6f * pn(uv, 13, 13, 75) + .4f * pn(uv, 30, 30, 76); float lk = g.u(); if (m < .35f || lk > smoothstep(.40f, .62f, f)) continue; groups++;
		Rng h{(uint32_t)it * 2246822519u + 9}; float an = dir + h.r(-.45f, .45f), la = h.r(1200, 4500), lb = la * h.r(.22f, .5f), lift = h.r(.5f, 1.25f); int n = (int)(la * lb / 90000 * h.r(.7f, 1.3f)) + 3;
		for (int i = 0; i < n; i++)
		{
			float a = h.r(0, 6.2832f), q = powf(h.u(), .6f), ex = cosf(a) * q * la, ey = sinf(a) * q * lb, px = x + ex * cosf(an) - ey * sinf(an), py = y + ex * sinf(an) + ey * cosf(an), r = min(95 * powf(max(h.u(), 1e-3f), -1 / 2.1f), 480) * (1.15f - .4f * q), z = seaTop(F2(px / L, py / L)) + r * h.r(-.3f, .5f) * lift;
			grow(h, px, py, z, r, 1, 2, 1); if (r > 120 && h.u() < .6f) grow(h, px + h.r(-.3f, .4f) * r, py + h.r(-.3f, .3f) * r, z + r * h.r(.5f, 1.1f) * lift, r * h.r(.55f, .8f), 1, 1, 1); dots++;
		}
	}
	fprintf(stderr, "雲海 山脊 %zu 雲群 %d 小雲頂 %d\n", P.size(), groups, dots);
}
static void place()
{
	const int M = 1024; std::vector<uint8_t> cov(M * M); size_t full = 0, want = (size_t)(COV * M * M); Rng g{(uint32_t)SEED * 7919u + 17}; int groups = 0, towers = 0;
	// 雲海區不放一般的積雲群：照原來的順序全部擺完，再把中心落在雲海區的整群拿掉，積雲區一朵都不會動
	size_t from = 0; bool drop = false; auto cut0 = [&](float2 c) { if (drop) B.resize(from); from = B.size(); drop = seaM(c) > .15f + .7f * (hsh((int)(c.x * 1e6f), (int)(c.y * 1e6f), 13) / 4294967296.f); };
	for (int it = 0; it < 400000 && full < want; it++)
	{
		float2 c = F2(g.u(), g.u()); float f = field(c), Rg = min(260 * powf(max(g.u(), 1e-5f), -1 / 1.35f), 2700), need = lerp(.44f, .54f, saturate(Rg / 1800)); float life = g.u(); if (g.u() > smoothstep(need - .08f, need + .12f, f) * (cov[(size_t)(c.y * M) * M + (size_t)(c.x * M)] ? KEEP : 1.f)) continue; groups++; cut0(c); Skip = Rg < 420 && hsh(it, 7, 3) / 4294967296.f > FRAG; const bool off = Skip; const float gh = hsh(it, 11, 9) / 4294967296.f < .8f ? LOW : TALL;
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
			float R = i ? min(75 * powf(max(g.u(), 1e-4f), -1 / 2.1f), max(110, .42f * Rs)) : clamp(.5f * Rs, 80, 480), H = clamp(Hs * (1 - .7f * e * e) * g.r(.55f, 1.05f) * (i ? powf(min(R / 200, 1.3f), .4f) : 1), R * .8f, 1500); H = H / powf(1 + powf(H / 1250, 4), .25f); R = min(R, 90 + .75f * H); float td = dn * (q > .85f ? g.r(.4f, 1) : 1); if (LOW == 1 && TALL == 1) tower(g, x, y, R, H, td); else { Skip = true; tower(g, x, y, R, H, td); Skip = off; Rng h{(uint32_t)it * 2246822519u + (uint32_t)(k * 131 + i) * 104729u}; H = min(max(H * gh, .6f * R), min(1500, 2.6f * R + 60)); tower(h, x, y, R, H, td); } towers++;
			// 又高又細的塔旁邊補高矮不同的肩膀，不然遠看是插在雲上的柱子。用自己的亂數，別的雲不會動
			if (SLIM > 0 && H > SLIM * R && H > 350) { Rng h{(uint32_t)it * 2654435761u + (uint32_t)(k * 97 + i) * 7919u}; int m = 3 + (int)(h.u() * 3); float a0 = h.r(0, 6.2832f); for (int j = 0; j < m; j++) { float w = a0 + 6.2832f * (j + h.r(-.3f, .3f)) / m, o = R * h.r(.75f, 1.45f), e = H * h.r(.3f, .78f) * (o > 1.1f * R ? .75f : 1.f); tower(h, x + cosf(w) * o, y + sinf(w) * o, max(R * h.r(.5f, .95f), .36f * e), e, td); } }
			int X = (int)floorf(x / L * M), Y = (int)floorf(y / L * M), w = (int)(R * 1.35f / (L / M)) + 0; for (int j = -w; j <= w; j++) for (int k = -w; k <= w; k++) if (j * j + k * k <= w * w) { uint8_t &o = cov[(size_t)((Y + j) & (M - 1)) * M + ((X + k) & (M - 1))]; if (!o) o = 1, full++; }
			}
		}
		// 群邊緣剝落的碎雲：小、淡、大小差很多
		Skip = false; int m = (int)(3 + Rg / 130); for (int i = 0; i < m; i++) { float a = g.r(0, 6.2832f), q = 1 + .75f * g.u() * g.u() + .05f; float x = c.x * L + cosf(a) * q * Rg * el, y = c.y * L + sinf(a) * q * Rg, r = g.r(38, 60) * powf(max(g.u(), .02f), -.35f); float zb = baseZ(F2(x / L, y / L)); int k = 1 + (int)(g.u() * 4); bool alone = field(F2(x / L, y / L)) < .48f, few = hsh(it, i, 5) / 4294967296.f < FRAG;      // 底下沒有薄層托著＝孤零零的
			for (int j = 0; j < k; j++) { Ball b = {x + g.r(-1.6f, 1.6f) * r, y + g.r(-1, 1) * r, zb + g.r(.2f, 1.3f) * r, r * g.r(.6f, 1), g.r(.15f, .5f)}; if (!alone && few) B.push_back(b); } if (alone && few) shred(Rng{(uint32_t)it * 2654435761u + (uint32_t)i}, x, y, zb, r); }
	}
	cut0(F2(0, 0)); if (SEA > 0) { seaPlace(); seaTops(); if (getenv("AZR_TOP")) { wr(getenv("AZR_TOP"), Top); exit(0); } }
	// 金光航線左前方那一群：幾座塔都頂到同一個高度，擠成一個平頂直邊的方塊。只在這一群把超過 450 m 的部分由中心往外遞減，中間最高、肩膀往下斜；別處一格都不動
	if (DOME > 0) for (Ball &b : B) { float dx = b.x - .9653f * L, dy = b.y - .5424f * L, q = hypotf(dx, dy); if (q > 1500) continue; float z0 = baseZ(F2(b.x / L, b.y / L)) + 450; if (b.z > z0) { float k = 1 - DOME * .66f * smoothstep(80, 600, q); b.z = z0 + (b.z - z0) * k; b.r *= lerp(1.f, k, .35f); } }
	fprintf(stderr, "群 %d 塔 %d 泡 %zu\n", groups, towers, B.size());
}
// 哪幾格算同一朵雲：從最厚的地方往下淹，兩朵之間的窄處夠厚（超過矮的那朵 55%）或其中一朵太小就算同一朵【提案】
// 存三張 1024×1024 的圖：比這朵單薄的雲佔全部的幾成（同一朵同一個值）、這一格離這朵的中心往東、往北多遠（±8 km）。雲區的邊靠它整朵留、整朵拿掉
static void clouds(const std::vector<uint8_t> &S, const std::string &out)
{
	const int M = NX / 2, SMALL = 45; const size_t C = (size_t)M * M; std::vector<float> h(C), t(C), body(C); std::vector<int> up(C, -1), area(C), who(C, -1); std::vector<float> peak(C);
	auto at = [&](int x, int y) { return (size_t)(y & (M - 1)) * M + (x & (M - 1)); };
	auto blur = [&](std::vector<float> &a, float sd) { int W = (int)ceilf(2.5f * sd); for (int ax = 0; ax < 2; ax++) { par(M, [&](int y) { for (int x = 0; x < M; x++) { float v = 0, n = 0; for (int k = -W; k <= W; k++) { float g = expf(-k * k / (2 * sd * sd)); v += g * a[ax ? at(x, y + k) : at(x + k, y)]; n += g; } t[at(x, y)] = v / n; } }); a.swap(t); } };
	par(M, [&](int y) { for (int x = 0; x < M; x++) { float n = 0, b = 0; for (int z = 0; z < NZ; z++) for (int k = 0; k < 4; k++) { float d = S[(size_t)z * N + (size_t)(y * 2 + (k >> 1)) * NX + x * 2 + (k & 1)] * (640 / 255.f) - 384; n += d > 0; if (z >= 7 && z < 14) b += d; } h[at(x, y)] = n * DZ / 4; body[at(x, y)] = b / 28; } });
	std::vector<float> raw(h); blur(h, 1.6f); blur(body, 3.5f);
	std::vector<int> o; for (size_t i = 0; i < C; i++) if (h[i] > 12) o.push_back((int)i); std::stable_sort(o.begin(), o.end(), [&](int a, int b) { return h[a] > h[b]; });
	auto root = [&](int i) { while (up[i] != i) i = up[i] = up[up[i]]; return i; };
	for (int i : o)
	{
		int x = i % M, y = i / M, nb[8], n = 0; for (int k = 0; k < 9; k++) { if (k == 4) continue; int j = (int)at(x + k % 3 - 1, y + k / 3 - 1); if (up[j] < 0) continue; j = root(j); bool in = false; for (int q = 0; q < n; q++) in |= nb[q] == j; if (!in) nb[n++] = j; }
		up[i] = i; area[i] = 1; peak[i] = h[i]; if (!n) continue;
		int b = nb[0]; for (int q = 1; q < n; q++) if (peak[nb[q]] > peak[b]) b = nb[q];
		up[i] = b; area[b]++; area[i] = 0; for (int q = 0; q < n; q++) { int a = nb[q]; if (a != b && (h[i] > .55f * peak[a] || area[a] < SMALL)) { up[a] = b; area[b] += area[a]; } }
	}
	std::vector<double> w(C), v(C); for (int i : o) { int k = root(i); who[i] = k; w[k] += raw[i] + 1; v[k] += (raw[i] + 1) * body[i]; }
	std::vector<int> q(o), q2; for (size_t a = 0; a < q.size(); a++) { int x = q[a] % M, y = q[a] / M; for (int k = 0; k < 4; k++) { size_t j = at(x + (k == 0) - (k == 1), y + (k == 2) - (k == 3)); if (who[j] < 0) { who[j] = who[q[a]]; q.push_back((int)j); } } }      // 沒有雲的地方跟最近的一朵
	std::vector<int> r; double sum = 0, run = 0; std::vector<float> f(C); for (size_t i = 0; i < C; i++) if (who[i] == (int)i) { r.push_back((int)i); sum += w[i]; t[i] = (float)(v[i] / w[i]) - 110 * (1 - smoothstep(20, 140, area[i])); }      // 小朵的先拿
	std::sort(r.begin(), r.end(), [&](int a, int b) { return t[a] < t[b]; }); for (int k : r) { f[k] = (float)((run + .5 * w[k]) / sum); run += w[k]; }
	std::vector<double> gx(C), gy(C); auto off = [&](int a, int b) { int d = (a - b) & (M - 1); return d >= M / 2 ? d - M : d; }; for (int q : o) { int k = who[q]; gx[k] += (raw[q] + 1) * off(q % M, k % M); gy[k] += (raw[q] + 1) * off(q / M, k / M); }
	std::vector<uint8_t> K(C * 3); size_t n = r.size(); auto e8 = [](float m) { return (uint8_t)lrintf(clamp(m / 16000 + .5f, 0, 1) * 255); };
	for (size_t i = 0; i < C; i++)
	{
		int k = who[i]; if (k < 0) { K[i] = 0; K[i + C] = K[i + 2 * C] = 128; continue; }
		float a = (float)(gx[k] / w[k] - off((int)i % M, k % M)) * L / M, b = (float)(gy[k] / w[k] - off((int)i / M, k / M)) * L / M; K[i] = (uint8_t)lrintf(f[k] * 255); K[i + C] = e8(-.907044f * a + .421036f * b); K[i + 2 * C] = e8(.421036f * a + .907044f * b);      // 轉回世界的東、北（AzrVol_Uvw 的反過來）
	}
	wr(out + "/K.u8", K); fprintf(stderr, "分成 %zu 朵\n", n);
}
int main(int c, char **v)
{
	if (c == 3 && std::string(v[1]) == "clouds") { clouds(rd<uint8_t>(std::string(v[2]) + "/S.u8"), v[2]); return 0; }      // 只重算 K.u8
	std::string in = v[1], out = v[2]; struct { const char *n; float *p; } O[] = {{"storm", &STORM}, {"scat", &SCAT}, {"bulge", &BULGE}, {"open", &OPEN}, {"tipv", &TIPV}, {"body", &BODY}, {"rel", &REL}, {"big", &BIG}, {"small", &SMALL}, {"bend", &BEND}, {"band", &BAND}, {"hb", &HB}, {"lowr", &LOWR}, {"spike", &SPIKE}, {"kit", &KIT}, {"kero", &KERO}, {"kden", &KDEN}, {"kheap", &KHEAP}, {"kthk", &KTHK}, {"kgrow", &KGROW}, {"srim", &SRIM}, {"kvar", &KVAR}, {"kbd", &KBD}, {"scov", &SCOV}, {"sthk", &STHK}, {"sbase", &SBASE}, {"sheap", &SHEAP}, {"smany", &SMANY}, {"swarp", &SWARP}, {"swarp2", &SWARP2}, {"skeep", &SKEEP}, {"scrumb", &SCRUMB}, {"slone", &SLONE}, {"sgap", &SGAP}, {"scut", &SCUT}, {"srough", &SROUGH}, {"sb1", &SB1}, {"sb2", &SB2}, {"sb3", &SB3}, {"cov", &COV}, {"sheet", &SHEET}, {"carve", &CARVE}, {"warp", &WARP}, {"h", &HMUL}, {"den", &DEN}, {"keep", &KEEP}, {"sd", &SD}, {"seed", &SEED}, {"slim", &SLIM}, {"leaf", &LEAF}, {"blend", &BLEND}, {"frag", &FRAG}, {"round", &ROUND}, {"thin", &THIN}, {"low", &LOW}, {"tall", &TALL}, {"fill", &FILL}, {"wave", &WAVE}, {"nub", &NUB}, {"rag", &RAG}, {"lump", &LUMP}, {"dome", &DOME}, {"sea", &SEA}, {"base", &BASE}, {"thk", &THK}, {"hill", &HILL}, {"puff", &PUFF}, {"ridge", &RIDGE}, {"veil", &VEIL}, {"swell", &SWELL}, {"heap", &HEAP}, {"wall", &WALL}, {"flank", &FLANK}, {"bits", &BITS}, {"tuft", &TUFT}, {"thinv", &THINV}}; for (int i = 3; i + 1 < c; i += 2) if (!strcmp(v[i], "kit") && atof(v[i + 1]) == 1) KDEN = 4, KHEAP = 1, SHEAP = 300, SRIM = 0, SMANY = 1;      // 白天05：照 r18 的濃度會灰、從上面看是薄片，所以濃四倍、夠深的地方長雲團【提案】
	for (int i = 3; i + 1 < c; i += 2) for (auto &o : O) if (!strcmp(o.n, v[i])) *o.p = atof(v[i + 1]);
	Sh.load(in + "/shape.u8", 128); De.load(in + "/detail.u8", 64); if (STORM > 0) BODY = 0, VEIL = 1.f; if (KIT > 0) SCAT = 1; if (SCAT > 0) SEA = 0, SHEET = 0, WARP *= SWARP, NUB *= 1.2f, BLEND = 40, FILL = .6f; if (KIT > 0) kitPlan(in); else if (SCAT > 0) scatterPlan(in); else place();
	auto id = [&](int x, int y, int z) { return (size_t)z * N + (size_t)(y & (NX - 1)) * NX + (x & (NX - 1)); };
	const float FAR = 384; std::vector<float> S(N * NZ, BLEND > 0 ? 0.f : -FAR), D; const size_t A = (size_t)AX * AX; std::vector<float> Dn(A * AZ, 0.f);
	// 蓋泡泡：依 y 分帶，每條帶一個執行緒，順序固定
	const int BW = 32, NB = NX / BW; std::vector<std::vector<uint32_t>> bin(NB); for (uint32_t i = 0; i < B.size(); i++) { float w = B[i].r + max(5 * BLEND + 20, 90); int a = (int)floorf((B[i].y - w) / DX), b = (int)floorf((B[i].y + w) / DX) + 1; for (int k = a >> 5; k <= b >> 5; k++) bin[k & (NB - 1)].push_back(i); }
	par(NB, [&](int bi) { for (uint32_t i : bin[bi]) {
		const Ball &b = B[i]; float w = b.r + max(5 * BLEND, 70); int x0 = (int)floorf((b.x - w) / DX), x1 = (int)floorf((b.x + w) / DX), z0 = std::max(0, (int)floorf((b.z - w - Z0) / DZ)), z1 = std::min(NZ - 1, (int)floorf((b.z + w - Z0) / DZ));
		for (int yy = 0; yy < BW; yy++) { int y = bi * BW + yy; float dy = (y + .5f) * DX - b.y; dy -= L * roundf(dy / L); if (fabsf(dy) > w) continue; for (int z = z0; z <= z1; z++) { float dz = (Z0 + (z + .5f) * DZ - b.z) * (Z0 + (z + .5f) * DZ < b.z ? 1.f : 1.05f), k2 = dy * dy + dz * dz; if (k2 > w * w) continue; for (int x = x0; x <= x1; x++) {
			float dx = (x + .5f) * DX - b.x, s = b.r - sqrtf(dx * dx + k2); if (s < -max(5 * BLEND, 70)) continue; float &o = S[id(x, y, z)]; if (BLEND > 0) o += expf(s / BLEND); else { float h = max(18 - fabsf(o - s), 0); o = max(o, s) + h * h / 72; } if (s > -45) { float &e = Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + ((x & (NX - 1)) / 2)]; if (yy % 2 == 0 && x % 2 == 0) e = max(e, b.d * saturate((s + 45) / 55)); } } } } } });
	if (BLEND > 0) par((int)(S.size() / NX), [&](int i) { float *o = &S[(size_t)i * NX]; for (int x = 0; x < NX; x++) o[x] = o[x] > 0 ? max(BLEND * (logf(o[x]) - FILL), -FAR) : -FAR; });
	B.clear(); B.shrink_to_fit(); fprintf(stderr, "蓋好\n");
	// 扭一點（圓球感不見）、切平雲底、由外往內刻三級、加上塔間薄層
	std::vector<float> Q(S.size()); const float2 dum = F2(0, 0); (void)dum;
	par(NX, [&](int y) { for (int x = 0; x < NX; x++) {
		float2 uv = F2((x + .5f) / NX, (y + .5f) / NX); float f = field(uv), zb = baseZ(uv); float2 wuv = uv + F2(pn(uv, 40, 40, 60) - .5f, pn(uv, 40, 40, 61) - .5f) * .012f;
		// 薄層：疏密圖中等以上的地方才有。底平、頂上一團團鼓起；離中心越遠越薄，先裂成一朵朵再散掉，邊緣不會是一刀切
		float4 c1 = Sh.at(F3(wuv.x * 26, wuv.y * 34, .37f)), c2 = Sh.at(F3(uv.x * 90 + .1f * c1.y, uv.y * 110 + .1f * c1.z, .71f)); float core = 1000 * (f - THIN);
		const float sm = seaM(uv); core -= 1200 * sm;
		float th = SHEET * (core + 200 * (pn(wuv, 48, 100, 40) - .5f) + 420 * (c1.y - .54f) + 260 * (c2.y - .53f) + 110 * (c2.z - .53f));
		if (LUMP > 0) { th = LUMP * (th - 110); th = 420 * (1 - expf(-max(th, 0) / 380)) - (th < 0 ? -th : 0); }      // 薄到只剩一片的地方不要，留下來的邊緣陡、頂上鼓：遠看是一朵朵小積雲，不是一條條橫線
		else th = 300 * (1 - expf(-max(th, 0) / 260)) - (th < 0 ? -th : 0);
		float zs = zb + 20 + 80 * (pn(uv, 25, 25, 43) - .5f), dsh = SD * lerp(.02f, .16f, saturate(pn(wuv, 45, 90, 44) * 1.2f - .4f + th / 400));
		// 雲海的底層：連續、柔軟，頂面只有淺淺的鼓包，厚薄慢慢變；洞少而大。底面有垂下的大塊
		float st = 0, sb = 0; if (sm > 0) { float4 c3 = Sh.at(F3(uv.x * 60 + .1f * c1.y, uv.y * 60 + .1f * c1.z, .23f)); st = Top[(size_t)y * NX + x] - Hp[(size_t)y * NX + x] + 22 * (c2.x - .52f) + 16 * (c3.y - .52f); st += LOWR * (95 * (pn(wuv, 64, 170, 91) - .5f) + 60 * (pn(wuv, 140, 390, 92) - .5f)); float hole = smoothstep(.10f, .20f, .7f * pn(wuv, 14, 14, 77) + .3f * pn(wuv, 37, 37, 78)); sb = 1040 + 260 * (pn(wuv, 12, 12, 81) - .5f) + 330 * (pn(wuv, 29, 29, 82) - .5f) + 150 * (c1.w - .5f) + 110 * (c3.z - .5f) - .06f * min(Hp[(size_t)y * NX + x], 1500.f); { float gap = THINV * (1 - smoothstep(20, 260, Hp[(size_t)y * NX + x])), tv = 190 + 330 * smoothstep(.38f, .70f, .75f * pn(wuv, 12, 30, 83) + .25f * pn(wuv, 30, 70, 84)); sb = lerp(sb, st - tv, gap * .95f); } sb = min(sb, st - 60); { float k = 120, u0 = max(k - fabsf(sb - 830), 0); sb = max(sb, 830) + u0 * u0 / (4 * k); } sb += 0 * hole + 1100 * (1 - sm); if (STORM > 0) sb = STORM_BASE + 220 * (pn(wuv, 12, 12, 81) - .5f) + 260 * (pn(wuv, 29, 29, 82) - .5f) + 130 * (c1.w - .5f) + 90 * (c3.z - .5f); }
		for (int z = 0; z < NZ; z++)
		{
			float h = Z0 + (z + .5f) * DZ; float3 q = F3(uv.x * L, uv.y * L, h); float s, crisp = 1, fm = 1, wl = 0; const int P1 = 34, P2 = 104, P3 = 236;
			float4 a = Sh.at(F3(uv.x * P1, uv.y * P1, h * P1 / L)); float3 w = (F3(a.y, a.z, a.w) - .52f) * (WARP * 230.f), w0 = w; if (sm > 0) w = w * (1 - .7f * Wl[(size_t)y * NX + x] * BULGE);      // 大雲堆頂扭太多會折成拱門，中間露出破洞；側面的凹凸由立體鼓包給
			if (SCAT > 0) { float4 b = Sh.at(F3((uv.x * 97 + uv.y * 41), (uv.y * 97 - uv.x * 41), h * 105 / L)); w += (F3(b.y, b.z, b.w) - .52f) * SWARP2; }      // 疏雲：兩三百公尺大的扭動，把一顆顆泡的圓輪廓打散
			{ float X = (q.x + w.x) / DX - .5f, Y = (q.y + w.y) / DX - .5f, Z = clamp((h + w.z * .6f - Z0) / DZ - .5f, 0, NZ - 1.001f); int xi = (int)floorf(X), yi = (int)floorf(Y), zi = (int)Z; float u = X - xi, vv = Y - yi, t = Z - zi; auto pl = [&](int k) { return lerp(lerp(S[id(xi, yi, k)], S[id(xi + 1, yi, k)], u), lerp(S[id(xi, yi + 1, k)], S[id(xi + 1, yi + 1, k)], u), vv); }; s = lerp(pl(zi), pl(std::min(zi + 1, NZ - 1)), t);
				if (sm > .02f) { auto tp = [&](const std::vector<float> &T) { auto g = [&](int i, int j) { return T[(size_t)(j & (NX - 1)) * NX + (i & (NX - 1))]; }; return lerp(lerp(g(xi, yi), g(xi + 1, yi), u), lerp(g(xi, yi + 1), g(xi + 1, yi + 1), u), vv); };
					float hp = tp(Hp) - 1400 * (1 - sm), tz = tp(Top); wl = max(Wl[(size_t)y * NX + x], HB * smoothstep(450, 1000, hp)) * BULGE;  /* 中型雲堆也要有鼓包，不然側面是一道直斜坡 */ crisp = smoothstep(.48f, .84f, 1 - (tz - h) / max(hp + 60, 220) + .9f * (a.x - .5f)); fm = lerp(1.f, max(lerp(.05f, .7f, crisp * smoothstep(.54f, .64f, c2.y)), 1.5f * tp(Tf)), saturate(sm * 2)); crisp = max(crisp, saturate(1.5f * tp(Tf))); float p = min(tz - 1400 * (1 - sm) + w.z * .5f - h, h - sb) * .62f - 90 * (1 - smoothstep(30, 200, hp)); if (p > s) s = p;
					if (p > -45 && z % 2 == 0 && x % 2 == 0 && y % 2 == 0) { float &e = Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2]; e = max(e, saturate((p + 45) / 55) * lerp(VEIL * lerp(.25f, 1.2f, smoothstep(.32f, .68f, .7f * pn(wuv, 12, 34, 85) + .3f * pn(wuv, 30, 84, 86))), 1.f, smoothstep(60, 300, hp) * lerp(1.f, crisp, FLANK))); } } }
			// 大雲堆的側面和頂：公里級的大鼓包上疊四百公尺的中鼓包，高處鼓、低處平；鼓得夠深才是真的凸出來，淺了只會像貼上去的圓片。往內最多凹約 110 m，薄的牆頂才不會挖穿
			if (wl > 0 && s > -420 && s < 420) { float3 v = q + w0 * 1.1f; float hi = smoothstep(1500, 3000, h), g = lerp(.55f, 1.f, hi) * smoothstep(420, 200, fabsf(s)); float cr = lerp(.55f, .86f, smoothstep(500, 0, Top[(size_t)y * NX + x] - h)), dd = (430 * (dome3(v, 79, 11) - cr) + lerp(.45f, 1.f, smoothstep(.40f, .58f, c1.y)) * (270 * (dome3(v, 191, 12) - .50f) + 110 * (dome3(q + w0 * .5f, 419, 13) - .50f))); s += wl * g * (dd < 0 ? -110 * tanhf(-dd / 110) : dd); }
			if (s > -60 && s < 200)
			{
				float4 b = Sh.at(F3(uv.x * P2 + .13f * a.y, uv.y * P2 + .13f * a.z, h * P2 / L)), e = Sh.at(F3(uv.y * P3 + .1f * b.y, uv.x * P3 + .1f * b.z, h * P3 / L)); float up = smoothstep(zb, zb + 350, h), ed = 1 - smoothstep(40, 200, s);
				if (NUB > 0) { float4 n = Sh.at(F3(uv.x * 58 + .22f * a.y, uv.y * 58 + .22f * a.z, h * 58 / L + .1f * a.w)); auto bil = [](float v) { v = 1 - fabsf(v - .52f) * 3.2f; return 1 - max(v, 0) * max(v, 0); }; float top = smoothstep(zb + 500, zb + 1500, h); s += NUB * fm * up * (110 * lerp(1.f, 1.35f, top) * (bil(n.x) - .55f) + 60 * fm * lerp(1.f, 1.7f, top) * (bil(b.x) - .55f) + 34 * fm * lerp(1.f, 1.7f, top) * (bil(e.x) - .55f)); }      // 高處對流強，鼓包大一點，塔頂才不會平、側邊才不會直
				s -= CARVE * ed * (150 * lerp(.15f, 1.f, fm) * (b.y - .47f) + 90 * fm * (b.z - .49f) + fm * (lerp(35.f, 70.f, up) * (e.y - .50f) + 45 * (e.z - .5f)));
			}
			if (ROUND > 0)
			{
				// 小球感那套會讓雲底變太光滑，緩起伏的弧線整條露出來變成波紋；rag 讓雲底自己有大小不一的碎高低，弧線就看不成排
				float bot = h - zb - lerp(1.f, 1.5f, BASE) * WAVE * (c1.z - .52f) - (RAG > 0 ? .2f : .5f) * WAVE * (a.y - .52f), R = ROUND;
				if (RAG > 0 && fabsf(h - zb) < 400) { float4 g = Sh.at(F3(uv.x * 71 + .3f * a.y, uv.y * 71 + .3f * a.w, h * 71 / L)), k = Sh.at(F3(uv.y * 190 + .15f * g.y, uv.x * 190 + .15f * g.z, h * 190 / L)); bot -= RAG * (130 * (g.y - .5f) + 90 * (g.z - .5f) + 70 * (k.y - .5f) + 40 * (k.z - .5f)); R = lerp(.4f, 1.f, saturate(s / 200)) * ROUND; }
				float hb = max(R - fabsf(s - bot), 0); s = min(s, bot) - hb * hb / (4 * R);
			} else s = min(s, (h - zb) * .8f + 22 * (a.x - .5f));
			float sh = th < 0 ? th * .5f - fabsf(h - zs) : min((h - zs) * .8f, (zs + th - h) * .8f); if (sh > s) { s = sh; }
			if (sm > 0) { float n = a.y - .5f, p = min(st + 24 * n - h, h - sb - 90 * n) * .85f; if (p > s) s = p; if (p > -30 && z % 2 == 0 && x % 2 == 0 && y % 2 == 0) { float &e = Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2]; e = max(e, VEIL * lerp(.25f, 1.2f, smoothstep(.32f, .68f, .7f * pn(wuv, 12, 34, 85) + .3f * pn(wuv, 30, 84, 86))) * saturate((p + 30) / 40)); } }
			if (sh > -30 && z % 2 == 0 && x % 2 == 0 && y % 2 == 0) { float &e = Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2]; e = max(e, dsh * saturate((sh + 30) / 40)); }
			Q[id(x, y, z)] = clamp(s, -FAR, 256);
		}
	} });
	if (KIT > 0) kit(Q, Dn); else if (SCAT > 0) scatter(Q, Dn);
	// 起飛點左上方那座雲塔的側面有一塊凹角，濃、邊利，從旁邊的薄層後面露出來像貼上去的。只在這一小塊把形狀揉圓、濃度漸漸降到接得上薄層，別處一格都不動
	if (SCAT <= 0)
	{
		const float cu = .5217f * NX, cv = .2500f * NX, cz = 1740; const int W = 18; std::vector<float> P((2 * W + 1) * (2 * W + 1) * NZ, 0.f);
		auto wt = [&](int x, int y, int z) { float dx = (x + .5f - cu) * DX, dy = (y + .5f - cv) * DX, dz = (Z0 + (z + .5f) * DZ - cz) * 1.4f; float4 n = Sh.at(F3((x + .5f) / NX * 90, (y + .5f) / NX * 90, (z + .5f) * DZ * 90 / L));
			return 1 - smoothstep(380, 740, sqrtf(dx * dx + dy * dy + dz * dz) + 420 * (n.y - .5f) + 260 * (n.z - .5f)); };
		int X0 = (int)cu - W, Y0 = (int)cv - W;
		for (int z = 0; z < NZ; z++) for (int j = 0; j <= 2 * W; j++) for (int i = 0; i <= 2 * W; i++) { int x = X0 + i, y = Y0 + j; float w = wt(x, y, z), q = Q[id(x, y, z)]; if (w > 0) { float t = 0, n = 0; for (int c = -2; c <= 2; c++) for (int b = -3; b <= 3; b++) for (int a = -3; a <= 3; a++) { float g = expf(-(a * a + b * b + c * c) / 6.f); t += g * Q[id(x + a, y + b, std::clamp(z + c, 0, NZ - 1))]; n += g; } float4 m = Sh.at(F3((x + .5f) / NX * 170, (y + .5f) / NX * 170, (z + .5f) * DZ * 170 / L)); q = lerp(q, t / n - 25 - 150 * (m.y - .5f) - 90 * (m.z - .5f), w * .85f); } P[((size_t)z * (2 * W + 1) + j) * (2 * W + 1) + i] = q; }
		for (int z = 0; z < NZ; z++) for (int j = 0; j <= 2 * W; j++) for (int i = 0; i <= 2 * W; i++) { int x = X0 + i, y = Y0 + j; Q[id(x, y, z)] = P[((size_t)z * (2 * W + 1) + j) * (2 * W + 1) + i]; if (z % 2 == 0 && x % 2 == 0 && y % 2 == 0) { float &e = Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2]; e = lerp(e, min(e, .2f), wt(x, y, z)); } }
	}
	// 尖勾、尖角、穿洞：跟附近抹勻的形狀比，凸出或凹進太多的才修（大雲堆兩種都修；別處只修尖角，圓的雲一格都不動）
	if (SEA > 0 && BULGE > 0)
	{
		S = Q; std::vector<float> R(S.size()); const float gk[5] = {.17f, .155f, .115f, .07f, .035f};
		for (int ax = 0; ax < 3; ax++) { par(NZ, [&](int z) { for (int y = 0; y < NX; y++) for (int x = 0; x < NX; x++) { float t = 0, n = 0; const int K = ax < 2 ? 4 : 2; for (int k = -K; k <= K; k++) { float g = gk[ax < 2 ? abs(k) : abs(k) * 2]; t += g * (ax == 0 ? S[id(x + k, y, z)] : ax == 1 ? S[id(x, y + k, z)] : S[id(x, y, std::clamp(z + k, 0, NZ - 1))]); n += g; } R[id(x, y, z)] = t / n; } }); S.swap(R); }
		R.clear(); R.shrink_to_fit(); par(NZ, [&](int z) { for (int y = 0; y < NX; y++) for (int x = 0; x < NX; x++) { float w = min(Wl[(size_t)y * NX + x], 1.f), &q = Q[id(x, y, z)], b = S[id(x, y, z)]; if (q <= -FAR + 1) continue; float hi = b + lerp(SPIKE, 62.f, w); if (q > hi) q = hi + (q - hi) * .15f; if (w > 0) { float lo = b - lerp(55.f, 0.f, smoothstep(-60, 0, b)); if (q < lo) q = lerp(q, lo, w); } } });
	}
	S.swap(Q); size_t n1 = 0; for (float s : S) n1 += s > 0; fprintf(stderr, "刻好 雲佔 %.3f\n", n1 / double(S.size())); D.resize(S.size());
	// 換成真的離雲面多遠（同 cloud_vol/bake.cpp 的 redist）
	auto redist = [&]()
	{
		std::vector<float> G(S.size()), E(S.size()); par(NZ, [&](int z) { for (int y = 0; y < NX; y++) for (int x = 0; x < NX; x++) {
			size_t o = id(x, y, z); float s0 = S[o]; bool nb = false; for (int k = 0; k < 6 && !nb; k++) nb = (S[id(x + (k == 0) - (k == 1), y + (k == 2) - (k == 3), std::clamp(z + (k == 4) - (k == 5), 0, NZ - 1))] > 0) != (s0 > 0); if (!nb) { G[o] = 1e9f; continue; }
			float gx = (S[id(x + 1, y, z)] - S[id(x - 1, y, z)]) / (2 * DX), gy = (S[id(x, y + 1, z)] - S[id(x, y - 1, z)]) / (2 * DX), gz = (S[id(x, y, std::min(z + 1, NZ - 1))] - S[id(x, y, std::max(z - 1, 0))]) / (2 * DZ); G[o] = min(fabsf(s0) / max(sqrtf(gx * gx + gy * gy + gz * gz), 0.3f), 40.f); } });
		par((int)(S.size() / NX), [&](int i) { size_t o = (size_t)i * NX; for (int x = 0; x < NX; x++) E[o + x] = G[o + x] < 1e8f ? G[o + x] * G[o + x] : 1e12f; });
		const int WX = (int)ceilf(FAR / DX), WZ = (int)ceilf(FAR / DZ); std::vector<float> T(E.size());
		for (int ax = 0; ax < 3; ax++) { int W = ax == 2 ? WZ : WX; float h = ax == 2 ? DZ : DX; par(NZ, [&](int z) { std::vector<float> r(NX), t(NX + 2 * W); for (int y = 0; y < NX; y++) { size_t o = id(0, y, z); std::fill(r.begin(), r.end(), 1e12f); if (!ax) for (int x = 0; x < NX + 2 * W; x++) t[x] = E[o + ((x - W) & (NX - 1))]; for (int k = -W; k <= W; k++) { float a = k * h * k * h; if (ax == 2 && (z + k < 0 || z + k >= NZ)) continue; const float *e = ax == 2 ? &E[id(0, y, z + k)] : ax == 1 ? &E[id(0, y + k, z)] : &t[W + k]; float *R = r.data(); for (int x = 0; x < NX; x++) R[x] = R[x] < e[x] + a ? R[x] : e[x] + a; } std::copy(r.begin(), r.end(), &T[o]); } }); E.swap(T); }
		par((int)(S.size() / NX), [&](int i) { size_t o = (size_t)i * NX; for (int x = 0; x < NX; x++) { float d = min(sqrtf(E[o + x]), FAR); if (G[o + x] < 1e8f) d = G[o + x]; D[o + x] = S[o + x] > 0 ? d : -d; } });
	};
	// 散開的積雲：不再由一顆顆泡湊成。只留每群的位置和佔地，整群改成一個連貫的雲身（一個主峰、幾個矮的肩膀、共用一個雲底），起伏只長在雲身表面，大的上面才長小的【提案】
	if (BODY > 0 && SCAT <= 0)
	{
		std::vector<float> oc((size_t)NX * NX), ht(oc.size()), t(oc.size()); auto at = [&](int x, int y) { return (size_t)(y & (NX - 1)) * NX + (x & (NX - 1)); };
		par(NX, [&](int y) { for (int x = 0; x < NX; x++) { float n = 0; for (int z = 0; z < NZ; z++) n += S[id(x, y, z)] > 0 && Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2] > .3f; ht[at(x, y)] = n * DZ; oc[at(x, y)] = n > 2; } });      // 淡的薄層不算
		auto blur = [&](std::vector<float> a, float sd) { int W = (int)ceilf(2.5f * sd); std::vector<float> g(2 * W + 1); float n = 0; for (int k = -W; k <= W; k++) n += g[k + W] = expf(-k * k / (2 * sd * sd)); for (int ax = 0; ax < 2; ax++) { par(NX, [&](int y) { for (int x = 0; x < NX; x++) { float v = 0; for (int k = -W; k <= W; k++) v += g[k + W] * a[ax ? at(x, y + k) : at(x + k, y)]; t[at(x, y)] = v / n; } }); a.swap(t); } return a; };
		std::vector<float> O = blur(oc, BODY / DX), Ow = blur(oc, 900 / DX), Hw = blur(ht, 900 / DX), Hn = blur(ht, 260 / DX);
		par(NX, [&](int y) { for (int x = 0; x < NX; x++)
		{
			float2 uv = F2((x + .5f) / NX, (y + .5f) / NX); float m = bodyM(uv); if (m <= 0) continue; float zb = baseZ(uv); size_t i2 = at(x, y);
			auto patch = [&](float cx, float cy, float rx, float ry) { return 1 - smoothstep(.45f, 1.f, hypotf((uv.x - cx) / rx, (uv.y - cy) / ry)); }; const float calm = max(patch(.8035f, .480f, .0105f, .017f), patch(.772f, .5015f, .008f, .007f));      // 專家和查圖 12-27 都點名太平均的兩片：小疙瘩減三成多、大塊高低和凹處加深，外緣照舊【提案】
			float2 w = uv + F2(pn(uv, 60, 60, 60) - .5f, pn(uv, 60, 60, 61) - .5f) * .006f + F2(pn(uv, 190, 190, 62) - .5f, pn(uv, 190, 190, 63) - .5f) * .0016f;
			const bool sm = fabsf(uv.x - .964f) >= .03f; float pr, top, edge;
			// 下方大雲（專家和查圖 12-27 看 Unreal 後點名）：背光那面平平的一大片加大凹凸；主峰右邊的長肩膀放低，主峰才立得出來；左上靠舊雲的那一側，細紋慢慢變少【提案】
			const float wall = sm ? 0 : patch(.9615f, .5032f, .0085f, .0055f), peak = sm ? 0 : patch(.9645f, .4962f, .0046f, .0056f), calmB = sm ? 1 : lerp(.12f, 1.f, smoothstep(-.95f, -.40f, (uv.x - .968f) / .0155f)) * (1 - .65f * peak), row = sm ? patch(.7950f, .4825f, .0100f, .0065f) : 0, cove = sm ? max(patch(.8020f, .4862f, .0030f, .0085f), max(.8f * patch(.7985f, .4800f, .0050f, .0030f), .5f * patch(.8046f, .4826f, .0028f, .0034f))) : max(patch(.9612f, .5012f, .0026f, .0050f), patch(.9655f, .5032f, .0030f, .0046f));      // row＝成群小雲裡一排一樣大的圓頭：小鼓包放平，換成一高一低兩大塊；cove＝大塊之間挖進去的凹處，手擺在看起來最平的地方
			// sm＝成群小雲：主峰小一點（約 1.6 km 一個）、雲蓋住的面積跟原來一樣【提案】
			{
				float big = sm ? dome(w, 54, 31) : dome(w, 38, 31), sh = dome(w, 90, 32), lo = dome(w, 150, 33), mid = dome(w, 215, 34);      // 主峰約 2.3 km 一個、肩膀約 1 km、外緣的瓣約 600 m 和 400 m
				float foot = O[i2] - .44f + .22f * (pn(w, 70, 70, 101) - .5f) + .42f * (lo - .45f) + 1.0f * (mid - .45f) * lerp(.6f, 1.2f, pn(w, 80, 80, 103)), mean = Hw[i2] / max(Ow[i2], .05f); foot = max(foot, 1.25f * (O[i2] - (sm ? .27f : .37f))); pr = saturate(foot / .55f);      // 邊緣一瓣一瓣，不是一條順的弧
				float Hm = (sm ? 1.05f : BIG) * (.5f * mean + .5f * Hn[i2]) * (.36f + 1.15f * big * big + .42f * sh * (.35f + .65f * big) + .16f * lo + .14f * mid) * lerp(1.f, .62f + .75f * smoothstep(.15f, .75f, sh), sm ? max(calm, .6f) : 0) * (1 - .17f * patch(.7965f, .4895f, .0055f, .0055f)) * (sm ? (1 + .35f * patch(.7940f, .4870f, .0055f, .0050f)) : (1 - .52f * patch(.9750f, .5015f, .0125f, .0085f)) * (1 + .38f * peak)) * (1 - .62f * cove) + 40, prof = foot > 0 ? lerp(pr, sqrtf(1 - (1 - pr) * (1 - pr)), .55f) : 0;
				top = zb + 60 + Hm * prof; if (!sm) top = max(top, zb + 400 * smoothstep(.15f, .55f, pr));      // 凹處至少留四百公尺厚，才不會挖穿看到海
				edge = foot * 3.0f * BODY;
			}
			for (int z = 0; z < NZ; z++)
			{
				size_t i = id(x, y, z); float h = Z0 + (z + .5f) * DZ, bd = min(min((top - h) * .8f, edge), (h - zb) * .8f), q = S[i]; { float k = q - (sm ? 100.f : lerp(100.f, 15.f, smoothstep(.55f, .95f, (h - zb) / max(Hw[i2] / max(Ow[i2], .05f) * 1.35f, 300.f)))) - 260 * cove, d = max(90 - fabsf(bd - k), 0.f) / 90; bd = max(bd, k) + d * d * 22; }      // 原來那朵的主峰和厚的地方縮進去當骨架，雲身才有高有低、薄處不破洞；表面的起伏一樣重做
				float4 c = Sh.at(F3(uv.x * 11, uv.y * 11, h * 11 / L)), a = Sh.at(F3(uv.x * 34, uv.y * 34, h * 34 / L)), b = Sh.at(F3(uv.x * 104, uv.y * 104, h * 104 / L)); float3 v = F3(uv.x * L, uv.y * L, h) + (F3(a.y, a.z, a.w) - .52f) * 460.f + (F3(b.y, b.z, b.w) - .52f) * 170.f;
				float up = smoothstep(zb + 20, zb + 380, h), d2 = dome3(v, 131, 22), d3 = dome3(v + (F3(b.w, b.y, b.z) - .52f) * 120.f, 293, 23), d4 = dome3(v, 640, 24), k2 = smoothstep(.35f, .85f, d2);
				float4 e3 = Sh.at(F3(uv.y * 236, uv.x * 236, h * 236 / L)), n = Sh.at(F3(uv.x * 58 + .22f * a.y, uv.y * 58 + .22f * a.z, h * 58 / L + .1f * a.w)); auto bil = [](float v) { v = 1 - fabsf(v - .52f) * 3.2f; return 1 - max(v, 0) * max(v, 0); };
				float d1 = dome3(v, 72, 21), k1 = smoothstep(.40f, .85f, d1), rich = smoothstep(.40f, .62f, .6f * c.w + .4f * a.x);      // 一公里、六百、三百、一百多公尺四層；小的只長在大的凸面上，而且分區：有的地方平靜、有的地方豐富
				float crown = lerp(.65f, 1.f, smoothstep(.25f, .70f, (h - zb) / max(top - zb, 1) + .35f * (c.y - .5f)));      // 小鼓包留在頂上，側面和肚子大片平順（導演照片 16 的暗面幾乎沒有小鼓包）
				const float fine = (1 - .4f * calm * smoothstep(.25f, .6f, pr)) * (1 - .6f * row) * calmB, deep = max(wall, sm ? .45f : 0.f); float r = REL * ((460 + 160 * calm + 520 * deep) * (d1 - .60f) + crown * (430 * (d2 - .58f) * lerp(.7f, 1.05f, k1) + fine * 460 * (d3 - .50f) * lerp(.65f, 1.15f, k2 * rich) + fine * 230 * (d4 - .48f) * lerp(.45f, 1.15f, rich) + 70 * lerp(.35f, 1.f, smoothstep(.1f, .5f, pr)) * calmB * (bil(n.x) - .80f) + 55 * lerp(.4f, 1.f, rich) * calmB * (bil(b.x) - .75f)) - 60 * (b.z - .5f) - 48 * (Sh.at(F3(uv.y * 236, uv.x * 236, h * 236 / L)).y - .5f)); { float in = lerp(70, 140, smoothstep(.1f, .5f, pr)) + (170 + 110 * deep) * smoothstep(.35f, .8f, pr); if (r < 0) r = -in * tanhf(-r / in); }      // 往裡最多凹 130 m、薄的邊上 45 m，不會挖穿
				r = min(r, 215.f + 70 * wall);      // 最多往外鼓 215 m，外面才不會冒出脫離的碎塊
				{ float nw = bd + r * lerp(.15f, 1.f, up); S[i] = lerp(q, nw, m); }
				if (!sm) S[i] -= 65 * smoothstep(0, .6f, max(patch(.9659f, .4957f, .0034f, .0028f), patch(.9690f, .4955f, .0026f, .0022f)));      // 主峰右上兩小段像小刺的薄毛邊：往裡收 65 m
				if (!sm) { float hook = patch(.9614f, .4931f, .0040f, .0030f) * smoothstep(1490, 1540, h), fill = patch(.9612f, .4930f, .0056f, .0046f); fill = max(fill, max(patch(.9580f, .4985f, .0028f, .0022f), patch(.9530f, .4988f, .0024f, .0022f))); S[i] = lerp(S[i], min(S[i], -120.f), smoothstep(0, .5f, hook)); S[i] = max(S[i], lerp(-200.f, min((1510 - h) * .8f, (h - zb) * .8f), smoothstep(0, .5f, fill))); }      // 藍洞補成低雲、旁邊撕紙一樣的白邊剪掉、細暗縫補起來
				if (z % 2 == 0 && x % 2 == 0 && y % 2 == 0) { float &e = Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2]; e = lerp(e, saturate((S[i] + 45) / 55), m); }
			}
		} });
	}
	// 下方大雲右後方那根兩側筆直的灰碎雲：以前被大雲擋住，現在露出來像竹筍，拿掉【提案】
	if (BODY > 0 && SCAT <= 0) par(NX, [&](int y) { for (int x = 0; x < NX; x++)
	{
		float2 uv = F2((x + .5f) / NX, (y + .5f) / NX); float c = smoothstep(0, .4f, 1 - smoothstep(.55f, 1.f, hypotf((uv.x - .9550f) / .0046f, (uv.y - .4866f) / .0032f))); if (c <= 0) continue;
		for (int z = 0; z < NZ; z++) { float &v = S[id(x, y, z)]; v = lerp(v, min(v, -200.f), c); if (((x | y | z) & 1) == 0) { float &e = Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2]; e *= 1 - c; } }
	} });
	// 重做過的雲：雲頂跟四周（約 130 m）的平均差太多的地方收回來。小尖耳朵、碎尖往下壓，被挖出來的小暗洞往上補；直邊和大鼓包不受影響【提案】
	if (BODY > 0 && SCAT <= 0)
	{
		const int W = 8; std::vector<float> T((size_t)NX * NX, -1); auto at = [&](int x, int y) { return (size_t)(y & (NX - 1)) * NX + (x & (NX - 1)); };
		par(NX, [&](int y) { for (int x = 0; x < NX; x++) { if (bodyM(F2((x + .5f) / NX, (y + .5f) / NX)) <= 0) { for (int z = NZ - 1; z >= 0; z--) if (S[id(x, y, z)] > 0) { T[at(x, y)] = z * DZ; break; } continue; }
			for (int z = NZ - 2; z >= 0; z--) { float a = S[id(x, y, z)], b = S[id(x, y, z + 1)]; if (a > 0) { T[at(x, y)] = (z + a / max(a - min(b, 0.f), 1.f)) * DZ; break; } } } });
		par(NX, [&](int y) { for (int x = 0; x < NX; x++)
		{
			float2 uv = F2((x + .5f) / NX, (y + .5f) / NX); float m = bodyM(uv); if (m <= 0) continue; float t = 0, n = 0, c = 0; for (int b = -W; b <= W; b++) for (int a = -W; a <= W; a++) { float g = expf(-(a * a + b * b) / 18.f), q = T[at(x + a, y + b)]; n += g; if (q >= 0) c += g, t += g * q; }
			if (c <= 0) continue; t /= c; c /= n; const float zb = baseZ(uv) - Z0, hi = zb + (t - zb) * (fabsf(uv.x - .964f) >= .03f ? smoothstep(.10f, .42f, c) : smoothstep(.16f, .55f, c)) + (fabsf(uv.x - .964f) >= .03f ? 100 : 80 + 120 * (1 - smoothstep(.45f, 1.f, hypotf((uv.x - .9645f) / .0046f, (uv.y - .4962f) / .0056f)))), lo = c > .60f ? t - lerp(130, 230, smoothstep(.80f, .97f, c)) : -1e6f;      // 雲身中間的深凹留著，只補邊上的小洞
			for (int z = 0; z < NZ; z++) { float h = (z + .5f) * DZ, &v = S[id(x, y, z)], k = v; if (h > hi - 200) k = min(k, (hi - h) * .8f); if (h > zb + 60 && h < lo) k = max(k, min((lo - h) * .8f, (h - zb - 60) * .8f)); v = lerp(v, k, m); }
		} });
	}
	// 3,000 ft 朝 335 度的海平線：5～14 公里外那片只有一兩百公尺厚、底又一樣高，擠成一條亮白帶。只在這一片把雲直的拉厚或留薄、雲底抬高或放低，一段一段交錯；雲在哪裡、海從哪裡露出來都不變【提案】
	if (BAND > 0 && SCAT <= 0)
	{
		std::vector<float> Dc = Dn, Tk((size_t)NX * NX), t(Tk.size()); par(NX, [&](int y) { for (int x = 0; x < NX; x++) { float n = 0; for (int z = 0; z < NZ; z++) n += S[id(x, y, z)] > 0; Tk[(size_t)y * NX + x] = n * DZ; } });
		for (int ax = 0; ax < 2; ax++) { par(NX, [&](int y) { for (int x = 0; x < NX; x++) { float v = 0; for (int k = -7; k <= 7; k++) v += Tk[(size_t)((ax ? y + k : y) & (NX - 1)) * NX + ((ax ? x : x + k) & (NX - 1))]; t[(size_t)y * NX + x] = v / 15; } }); Tk.swap(t); }      // 附近六百公尺的平均厚度：本來就厚的不動，薄的才加，雲不會被拉成柱子
		par(NX, [&](int y) { std::vector<float> c(NZ), e(NZ / 2); for (int x = 0; x < NX; x++)
		{
			float2 uv = F2((x + .5f) / NX, (y + .5f) / NX); float m = 1 - smoothstep(.68f, 1.f, hypotf((uv.x - .577f) / .066f, (uv.y - .307f) / .066f)); if (m <= 0) continue; m *= BAND;
			float2 w = uv + F2(pn(uv, 60, 60, 110) - .5f, pn(uv, 60, 60, 111) - .5f) * .006f; const float zb = baseZ(uv), n1 = .65f * pn(w, 46, 46, 112) + .35f * pn(w, 110, 110, 113), n2 = .7f * pn(w, 38, 38, 114) + .3f * pn(w, 90, 90, 115), T = Tk[(size_t)y * NX + x], k = lerp(1.f, clamp(lerp(620.f, 1500.f, smoothstep(.30f, .62f, n1)) / max(T, 120.f), 1.f, 5.f), m), up = m * max(520 * (n2 - .42f), -70.f);
			for (int z = 0; z < NZ; z++) { float h = Z0 + (z + .5f) * DZ - up, g = h > zb ? zb + (h - zb) / k : h, t = clamp((g - Z0) / DZ - .5f, 0, NZ - 1.001f); int i = (int)t; c[z] = lerp(S[id(x, y, i)], S[id(x, y, i + 1)], t - i); }
			for (int z = 0; z < NZ; z++) S[id(x, y, z)] = c[z]; if ((x | y) & 1) continue;
			for (int z = 0; z < NZ / 2; z++) { float h = Z0 + (2 * z + 1) * DZ - up, g = h > zb ? zb + (h - zb) / k : h, t = clamp((g - Z0) / (2 * DZ) - .5f, 0, NZ / 2 - 1.001f); int i = (int)t; auto q = [&](int j) { return Dc[(size_t)j * A + (size_t)(y / 2) * AX + x / 2]; }; Dn[(size_t)z * A + (size_t)(y / 2) * AX + x / 2] = lerp(q(i), q(i + 1), t - i); }
		} });
	}
	// 雲頂的針刺、浮在空中的碎屑拿掉，別的起伏一格都不動【提案】
	//   針刺：這一層水平切開，四個方向量都不到 TIPV 格寬（一格 42 m）、往上只會更細的那一段。橫著伸出去一長條的是雲塔的肩膀，不剪（導演 12-27 01:28 說形狀好的那一格就有）
	//   碎屑：整塊都細（寬度不到 2×OPEN 公尺）、不靠著雲身、又很小的。雲和雲之間的細橋、垂下的裙邊、淡的薄雲都留著：全剪的話小雲會變成一顆顆圓棉球（試過）
	if (OPEN > 0 && SCAT <= 0)      // 疏雲有自己的剪法，不動它
	{
		std::vector<uint8_t> can((size_t)NX * NX, 1); if (BODY > 0) par(NX, [&](int y) { for (int x = 0; x < NX; x++) can[(size_t)y * NX + x] = bodyM(F2((x + .5f) / NX, (y + .5f) / NX)) > .5f; });      // 有重做大形的時候，只剪重做的地方，別處一格都不動
		size_t tip = 0, bit = 0, all = 0; const int R = (int)TIPV; std::vector<uint8_t> pole((size_t)NX * NX), above((size_t)NX * NX, 1);
		// 由上往下一層一層看：上面沒有雲（或上面那段也是針）、這一層又細，就是針
		for (int z = NZ - 2; z >= 0; z--)
		{
			par(NX, [&](int y) { for (int x = 0; x < NX; x++) { size_t p = (size_t)y * NX + x; pole[p] = 0; if (S[id(x, y, z)] <= 0 || !above[p] || !can[p]) continue; int m = 0; const int dx[4] = {1, 0, 1, 1}, dy[4] = {0, 1, 1, -1}; for (int k = 0; k < 4 && m <= R; k++) { int n = 1; for (int d = 1; d <= R && S[id(x + d * dx[k], y + d * dy[k], z)] > 0; d++) n++; for (int d = 1; d <= R && S[id(x - d * dx[k], y - d * dy[k], z)] > 0; d++) n++; m = std::max(m, k < 2 ? n : (int)(n * 1.42f)); } pole[p] = m <= R; } });
			for (int y = 0; y < NX; y++) for (int x = 0; x < NX; x++) { size_t p = (size_t)y * NX + x, i = id(x, y, z); if (S[i] > 0) { all++; if (!pole[p]) above[p] = 0; else tip++; } }
			for (int y = 0; y < NX; y++) for (int x = 0; x < NX; x++) if (pole[(size_t)y * NX + x]) for (int b = -1; b <= 1; b++) for (int d = -1; d <= 1; d++) { float &q = S[id(x + d, y + b, z)]; if (!(b | d) || q <= 0) q = min(q, -40.f); }
		}
		Q = S; redist(); par((int)(S.size() / NX), [&](int i) { size_t o = (size_t)i * NX; for (int x = 0; x < NX; x++) S[o + x] = D[o + x] - OPEN; }); redist(); S = Q;
		auto body = [&](size_t i) { return D[i] + OPEN > 0; }; auto thin = [&](size_t i) { return S[i] > -12 && !body(i); }; std::vector<uint8_t> seen(S.size(), 0); std::vector<size_t> c;
		for (size_t i0 = 0; i0 < S.size(); i0++) if (!seen[i0] && thin(i0))
		{
			bool touch = false; c.assign(1, i0); seen[i0] = 1; for (size_t a = 0; a < c.size(); a++) { int x = (int)(c[a] % NX), y = (int)(c[a] / NX % NX), z = (int)(c[a] / N); for (int k = 0; k < 6; k++) { int zz = z + (k == 4) - (k == 5); if (zz < 0 || zz >= NZ) continue; size_t j = id(x + (k == 0) - (k == 1), y + (k == 2) - (k == 3), zz); if (body(j)) touch = true; else if (!seen[j] && thin(j)) { seen[j] = 1; c.push_back(j); } } }
			if (!touch && c.size() < 150 && can[c[0] % N]) { bit += c.size(); for (size_t a : c) { int x = (int)(a % NX), y = (int)(a / NX % NX), z = (int)(a / N); for (int k = -1; k <= 1; k++) for (int b = -1; b <= 1; b++) for (int d = -1; d <= 1; d++) if (z + k >= 0 && z + k < NZ) { size_t j = id(x + d, y + b, z + k); if (!body(j)) S[j] = min(S[j], -60.f); } } }
		}
		fprintf(stderr, "剪掉雲頂針刺 %.4f、碎屑 %.4f\n", tip / double(all), bit / double(all));
	}
	// 直牆推彎：有的雲側面剛好沿著格子的方向（雜訊的格線方向）長成筆直的牆，順著牆看就是一條直線（12-27 白天 911 m 雲洞的藍縫、繞島山頂的直邊，鏡頭方位和格子方向只差 2～7 度）。
	// 只找出長約 510 m、高約 220 m 以上、左右不超過一格的平面，把它附近的雲水平推一點，推多少慢慢變；別處一格都不動，重做過大形的地方也不動【提案】
	if (BEND > 0 && SCAT <= 0)
	{
		const int LH = 12, LZ = 3; std::vector<float> m((size_t)NX * NX, 0.f), t(m.size()); auto at = [&](int a, int b) { return (size_t)(b & (NX - 1)) * NX + (a & (NX - 1)); };
		for (int ax = 0; ax < 2; ax++)
		{
			auto cell = [&](int a, int b, int z) { return ax ? id(a, b, z) : id(b, a, z); };      // a＝沿牆、b＝垂直牆
			auto face = [&](int a, int b, int z) { return (S[cell(a, b, z)] > 0) != (S[cell(a, b - 1, z)] > 0); };
			for (int z = 0; z + LZ <= NZ; z++)
			{
				std::vector<uint8_t> hit((size_t)NX * NX, 0);
				par(NX, [&](int b) { int run = 0; for (int a = 0; a < NX + LH; a++) { bool ok = true; for (int k = 0; k < LZ && ok; k++) ok = face(a, b, z + k) || face(a, b - 1, z + k) || face(a, b + 1, z + k); run = ok ? run + 1 : 0; if (run >= LH) for (int k = 0; k < LH; k++) hit[(size_t)b * NX + ((a - k) & (NX - 1))] = 1; } });
				for (int b = 0; b < NX; b++) for (int a = 0; a < NX; a++) if (hit[(size_t)b * NX + a]) m[ax ? at(a, b) : at(b, a)] = 1;
			}
		}
		size_t n = 0; for (float a : m) n += a > 0;
		// 往外約 300 m 慢慢淡掉
		for (int ax = 0; ax < 2; ax++) { par(NX, [&](int y) { for (int x = 0; x < NX; x++) { float v = 0; for (int k = -7; k <= 7; k++) v = max(v, m[ax ? at(x, y + k) : at(x + k, y)] * (1 - smoothstep(1.f, 7.f, (float)abs(k)))); t[at(x, y)] = v; } }); m.swap(t); }
		Q = S; std::vector<float> Dc = Dn;
		auto tri = [&](const std::vector<float> &v, float x, float y, int z, int M) { int xi = (int)floorf(x), yi = (int)floorf(y); float u = x - xi, w = y - yi; auto g = [&](int a, int b) { return v[(size_t)z * M * M + (size_t)(b & (M - 1)) * M + (a & (M - 1))]; }; return lerp(lerp(g(xi, yi), g(xi + 1, yi), u), lerp(g(xi, yi + 1), g(xi + 1, yi + 1), u), w); };
		par(NX, [&](int y) { for (int x = 0; x < NX; x++)
		{
			float2 uv = F2((x + .5f) / NX, (y + .5f) / NX); float w = m[at(x, y)] * (1 - bodyM(uv)); if (w <= 0) continue;
			for (int z = 0; z < NZ; z++)
			{
				float h = Z0 + (z + .5f) * DZ; float4 a = Sh.at(F3(uv.x * 34 + .43f, uv.y * 34 + .17f, h * 34 / L)), b = Sh.at(F3(uv.x * 83 + .29f, uv.y * 83 + .61f, h * 83 / L));      // 約 640、260 m 一個彎（貼圖一圈四塊），上下也跟著彎，垂直的邊才會斷
				float dx = w * BEND * ((a.y - .514f) * 700 + (b.y - .514f) * 260), dy = w * BEND * ((a.z - .523f) * 700 + (b.z - .523f) * 260); dx = clamp(dx, -220, 220); dy = clamp(dy, -220, 220);
				S[id(x, y, z)] = tri(Q, x + dx / DX, y + dy / DX, z, NX); if (((x | y | z) & 1) == 0) Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2] = tri(Dc, x / 2 + dx / (2 * DX), y / 2 + dy / (2 * DX), z / 2, AX);
			}
		} });
		fprintf(stderr, "直牆佔地 %.4f\n", n / double(m.size()));
	}
	redist(); Q.clear(); Q.shrink_to_fit();
	std::vector<uint8_t> o8(D.size()); par((int)(D.size() / NX), [&](int i) { size_t o = (size_t)i * NX; for (int x = 0; x < NX; x++) o8[o + x] = (uint8_t)lrintf(clamp((D[o + x] + 384) / 640, 0, 1) * 255); }); wr(out + "/S.u8", o8); clouds(o8, out);
	std::vector<uint8_t> d8(A * AZ); for (size_t i = 0; i < d8.size(); i++) d8[i] = (uint8_t)lrintf(saturate(Dn[i]) * 255); wr(out + "/D.u8", d8); fprintf(stderr, "距離完成\n");
	// 看得到多少天、多少海（同 cloud_vol/bake.cpp），薄層照它的淡濃少擋一點
	std::vector<uint8_t> C(A * AZ); par(AZ, [&](int z) { for (int y = 0; y < AX; y++) for (int x = 0; x < AX; x++) { float s = 0; for (int k = 0; k < 8; k++) s += saturate((D[id(x * 2 + (k & 1), y * 2 + ((k >> 1) & 1), z * 2 + (k >> 2))]) / 60.f); size_t i = (size_t)z * A + (size_t)y * AX + x; C[i] = (uint8_t)(s / 8 * 255 * lerp(.05f, 1.f, saturate(Dn[i]))); } });
	float3 dir[9]; for (int i = 0; i < 9; i++) { float el = i == 0 ? 90 : i < 5 ? 52 : 22, az = i == 0 ? 0 : i < 5 ? 90 * i + 20 : 90 * (i - 5) + 65; el *= M_PI / 180; az *= M_PI / 180; dir[i] = F3(cosf(el) * cosf(az), cosf(el) * sinf(az), sinf(el)); }
	const float wd[9] = {0.24f, 0.13f, 0.13f, 0.13f, 0.13f, 0.06f, 0.06f, 0.06f, 0.06f}; std::vector<uint8_t> V(A * AZ * 2);
	par(AX, [&](int y) { for (int z = 0; z < AZ; z++) for (int x = 0; x < AX; x++) for (int up = 0; up < 2; up++) { float vis = 0; for (int i = 0; i < 9; i++) { float od = 0, t = 0; for (int k = 0; k < 9; k++) { float dt = 40 * powf(1.32f, k), h = t + dt * 0.5f; t += dt; float zz = z + (up ? 1 : -1) * dir[i].z * h / (2 * DZ); int zi = (int)lrintf(zz); if (zi < 0 || zi >= AZ) break; int xi = (int)lrintf(x + dir[i].x * h / (2 * DX)) & (AX - 1), yi = (int)lrintf(y + dir[i].y * h / (2 * DX)) & (AX - 1); od += C[(size_t)zi * A + (size_t)yi * AX + xi] / 255.f * dt; } vis += wd[i] * expf(-od * 0.0040f); } V[((size_t)z * A + (size_t)y * AX + x) * 2 + 1 - up] = (uint8_t)lrintf(saturate(vis) * 255); } });
	wr(out + "/V.u8", V); return 0;
}
