// 雲隨風飄散變形：從任何一份烤好的固定立體雲（S.u8、D.u8）算出時刻 t 的同一種檔。雲形組換了雲形，重跑一次就好，沒有綁死哪一份。
//   1. 分朵：從上往下看雲有多厚，厚的地方各自成一朵（分水嶺，兩朵之間的鞍部不夠低就併成一朵）；矮而淡的薄層另外算一層底。
//   2. 每朵有自己的風速（小的快、大的慢）和自己的一生：成熟 → 邊緣先被撕散 → 中間變薄變淡 → 不見 → 在別處從雲底往上長回來。
//   3. 時刻 t 的雲＝每朵從原稿平移過來、削掉該削的，再取最外面的那一層。碰在一起就合成一朵，不會互相穿過；
//      連在一起的兩朵各多留一段重疊，慢慢拉開時先變細再斷，不會露出一刀切的面。
//   每次都直接從原稿算，不是拿上一刻接著改，所以飄再久也不會越來越糊；同一個 t 一定得到同一片雲，和鏡頭無關。整圈 87.1 km 頭尾相接。
// 用法：evo <雲形資料夾> <輸出資料夾> <t 秒>…  輸出 <輸出資料夾>/<t>/S.u8、D.u8；選用環境變數 EVO_ONLY=move（只飄不消長）。數值全部【提案】
#include "../cloud_vol/tex.h"
#include <cstring>
#include <sys/stat.h>
static const int NX = 2048, NZ = 64, AX = 1024, AZ = 32; static const float L = 87100.f, Z0 = 700.f, DZ = 32.f, DX = L / NX, SHEET = 1250.f, FREE = 80.f; static const size_t N = (size_t)NX * NX;
static std::vector<uint8_t> S0, S1, D0;      // S1：糊過的 S0（約 200 m），削得深的時候改讀它。直接削很細的形狀，最後會剩一根根骨架和碎點
 static Noise Sh;
static uint32_t hsh(uint32_t x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; return x ^ (x >> 16); }
static float rnd(int i, int k) { return (hsh(i * 7919u + k * 104729u + 17u) >> 8) / 16777216.f; }
static float m2(uint8_t v) { return v * (640.f / 255) - 384; }

struct Obj { int x0, y0, w, h; float r, R, top, v[2], life; std::vector<uint8_t> away; };      // 範圍（格）、等效半徑、最深多厚、最高、相對平均風的速度（貼圖軸，m/s）、一生多長（s）；away＝離自己那塊地多遠（10 m 一單位）
static std::vector<Obj> O;

static void blur()
{
	std::vector<uint16_t> a(N * NZ), b(N * NZ); par(NZ, [&](int z) { for (int y = 0; y < NX; y++) { const uint8_t *q = &S0[z * N + (size_t)y * NX]; uint16_t *o = &a[z * N + (size_t)y * NX]; for (int x = 0; x < NX; x++) { int v = 0; for (int k = -2; k <= 2; k++) v += q[(x + k) & (NX - 1)] * (3 - std::abs(k)); o[x] = v * 28; } } });      // 1 2 3 2 1，×28 約等於 ÷9×252
	par(NZ, [&](int z) { for (int y = 0; y < NX; y++) { uint16_t *o = &b[z * N + (size_t)y * NX]; const uint16_t *q[5]; for (int k = 0; k < 5; k++) q[k] = &a[z * N + (size_t)((y + k - 2) & (NX - 1)) * NX]; for (int x = 0; x < NX; x++) o[x] = (q[0][x] + 2 * q[1][x] + 3 * q[2][x] + 2 * q[3][x] + (uint32_t)q[4][x]) / 9; } });
	S1.resize(N * NZ); par(NZ, [&](int z) { int u = std::min(z + 1, NZ - 1), d = std::max(z - 1, 0); for (size_t i = 0; i < N; i++) S1[z * N + i] = (b[z * N + i] * 2u + b[u * N + i] + b[d * N + i] + 504) / 1008; });
}
static void split()
{
	std::vector<float> h(N), t(N); par(NX, [&](int y) { for (int x = 0; x < NX; x++) { float a = 0; for (int z = 0; z < NZ; z++) { float s = m2(S0[z * N + (size_t)y * NX + x]); if (s > 0 && (Z0 + (z + .5f) * DZ > SHEET || D0[(size_t)(z / 2) * AX * AX + (size_t)(y / 2) * AX + x / 2] > 50)) a += min(s, 150); } h[(size_t)y * NX + x] = a; } });
	for (int k = 0; k < 6; k++) { par(NX, [&](int y) { const float *a = &h[(size_t)y * NX], *b = &h[(size_t)((y + 1) & (NX - 1)) * NX], *c = &h[(size_t)((y - 1) & (NX - 1)) * NX]; for (int x = 0; x < NX; x++) { int l = (x - 1) & (NX - 1), r = (x + 1) & (NX - 1); t[(size_t)y * NX + x] = (4 * a[x] + 2 * (a[l] + a[r] + b[x] + c[x]) + b[l] + b[r] + c[l] + c[r]) / 16; } }); h.swap(t); }
	std::vector<uint32_t> o; for (size_t i = 0; i < N; i++) if (h[i] > 8) o.push_back(i); std::sort(o.begin(), o.end(), [&](uint32_t a, uint32_t b) { return h[a] > h[b]; });
	std::vector<int> lab(N, -1); std::vector<int> par_, area; std::vector<float> peak; auto root = [&](int a) { while (par_[a] != a) a = par_[a] = par_[par_[a]]; return a; };
	for (uint32_t i : o)
	{
		int x = i % NX, y = i / NX, best = -1; int nb[8], n = 0; for (int k = 0; k < 9; k++) if (k != 4) { size_t j = (size_t)((y + k / 3 - 1) & (NX - 1)) * NX + ((x + k % 3 - 1) & (NX - 1)); if (lab[j] >= 0) nb[n++] = root(lab[j]); }
		for (int k = 0; k < n; k++) if (best < 0 || peak[nb[k]] > peak[best]) best = nb[k];
		if (best < 0) { best = par_.size(); par_.push_back(best); area.push_back(0); peak.push_back(h[i]); }
		for (int k = 0; k < n; k++) { int a = root(nb[k]); best = root(best); if (a != best) { int s = peak[a] < peak[best] ? a : best, b = s == a ? best : a; if (peak[s] - h[i] < .45f * peak[s] || area[s] < 14) { par_[s] = b; area[b] += area[s]; best = b; } } }
		lab[i] = best; area[root(best)]++;
	}
	std::vector<int> id(par_.size(), -1); struct B { double sx = 0, sy = 0; int n = 0, ox = 0, oy = 0, x0 = 0, x1 = 0, y0 = 0, y1 = 0; float R = 0, top = 0; }; std::vector<B> b;
	for (uint32_t i : o) { int r = root(lab[i]); int x = i % NX, y = i / NX; if (id[r] < 0) { id[r] = b.size(); B q; q.ox = x; q.oy = y; b.push_back(q); } int k = lab[i] = id[r]; B &q = b[k]; auto wrap = [](int d) { return ((d + NX / 2) & (NX - 1)) - NX / 2; }; int dx = wrap(x - q.ox), dy = wrap(y - q.oy); q.n++; q.x0 = std::min(q.x0, dx); q.x1 = std::max(q.x1, dx); q.y0 = std::min(q.y0, dy); q.y1 = std::max(q.y1, dy); for (int z = 0; z < NZ; z++) { float s = m2(S0[z * N + i]); q.R = max(q.R, s); if (s > 0) q.top = max(q.top, Z0 + z * DZ); } }
	// 旁邊碰得到的朵平均多大：連在一起的走得差不多快，差太多會一下子撕開
	std::vector<double> nr(b.size()), nw(b.size()); auto rad = [&](int k) { return sqrtf(b[k].n / 3.14159f) * DX; };
	for (uint32_t i : o) { int x = i % NX, y = i / NX, a = lab[i]; for (int k = 0; k < 2; k++) { size_t j = (size_t)((y + k * 3) & (NX - 1)) * NX + ((x + (1 - k) * 3) & (NX - 1)); int c = lab[j]; if (c >= 0 && c != a) { nr[a] += rad(c); nw[a]++; nr[c] += rad(a); nw[c]++; } } }
	const int M = (int)(700 / DX); O.resize(b.size()); auto fv = [](float r) { return lerp(2.8f, -1.8f, saturate(powf(max(r - 120, 0) / 800, .7f))); };
	par(b.size(), [&](int k) { B &q = b[k]; Obj &e = O[k]; e.x0 = q.ox + q.x0 - M; e.y0 = q.oy + q.y0 - M; e.w = q.x1 - q.x0 + 1 + 2 * M; e.h = q.y1 - q.y0 + 1 + 2 * M; e.r = rad(k); e.R = q.R; e.top = q.top; float a = nw[k] > 0 ? nr[k] / nw[k] : e.r, v = nw[k] > 0 ? .4f * fv(e.r) + .6f * fv(a) : fv(e.r), c = (rnd(k, 1) - .5f) * 1.2f; float E = v, Nn = c;      // 東、北
		e.v[0] = E * -.907044f + Nn * .421036f; e.v[1] = E * .421036f + Nn * .907044f; e.life = 60 * lerp(16, 65, saturate((e.r - 120) / 700)) * lerp(.8f, 1.25f, rnd(k, 2));
		std::vector<float> d((size_t)e.w * e.h, 1e9f), g; for (int y = 0; y < e.h; y++) for (int x = 0; x < e.w; x++) if (lab[(size_t)((e.y0 + y) & (NX - 1)) * NX + ((e.x0 + x) & (NX - 1))] == k) d[(size_t)y * e.w + x] = 0;
		g = d; for (int y = 0; y < e.h; y++) for (int x = 0; x < e.w; x++) { float m = 1e9f; for (int j = std::max(-M, -x); j <= std::min(M, e.w - 1 - x); j++) m = min(m, d[(size_t)y * e.w + x + j] + j * j); g[(size_t)y * e.w + x] = m; }
		e.away.resize(d.size()); for (int y = 0; y < e.h; y++) for (int x = 0; x < e.w; x++) { float m = 1e9f; for (int j = std::max(-M, -y); j <= std::min(M, e.h - 1 - y); j++) m = min(m, g[(size_t)(y + j) * e.w + x] + j * j); e.away[(size_t)y * e.w + x] = (uint8_t)min(sqrtf(m) * DX / 10, 255); } });
	std::vector<float> r; for (auto &e : O) r.push_back(e.r); std::sort(r.begin(), r.end()); fprintf(stderr, "分成 %zu 朵，半徑 中位 %.0f m、九成 %.0f m、最大 %.0f m\n", O.size(), r[r.size() / 2], r[r.size() * 9 / 10], r.back());
}

struct St { float dx, dy, E, A, den, top, lean; int gen; };      // 這一刻：飄了多遠（m）、削掉多少（m）、撕散的幅度（m）、濃度、長到多高、往下風斜多少
static St state(const Obj &e, int i, float t)
{
	static const bool only = getenv("EVO_ONLY") && !strcmp(getenv("EVO_ONLY"), "move"); St s{}; const float MA = .58f, DE = .24f, GO = .03f, GR = 1 - MA - DE - GO; float p = rnd(i, 3) * MA + t / e.life; if (only) p = 0; s.gen = (int)floorf(p + GR);      // 一代從「開始長」算起；t＝0 時每朵都在成熟期，和原稿一模一樣
	float q = p + GR - s.gen, born = s.gen == 0 ? 0 : (s.gen - GR - rnd(i, 3) * MA) * e.life, age = t - born; s.dx = e.v[0] * age; s.dy = e.v[1] * age; if (s.gen) { s.dx += (rnd(i, 10 + s.gen) - .5f) * 1600; s.dy += (rnd(i, 60 + s.gen) - .5f) * 1600; }
	s.den = 1; s.top = 1e9f; s.lean = .25f * (1 - expf(-age / 900)); float full = e.R + 130; const float zb = 1000;
	if (s.gen && q < GR) { float g = q / GR; s.E = full * (1 - smoothstep(0, .75f, g)); s.A = 70 * (1 - g); s.top = lerp(zb + 60, e.top + 150, smoothstep(.05f, 1, g)); s.den = lerp(.35f, 1.f, smoothstep(0, .6f, g)); }      // 從雲底往上長
	else if (q >= GR + MA) { float g = min((q - GR - MA) / DE, 1); s.A = 150 * smoothstep(0, .55f, g); s.E = full * powf(g, 1.6f); s.den = 1 - .75f * smoothstep(.15f, 1, g); s.top = lerp(e.top + 250, zb + 150, smoothstep(.05f, .85f, g)); }      // 先撕邊，再變薄變淡
	return s;
}
static void compose(float t, std::vector<uint8_t> &S, std::vector<uint8_t> &D)
{
	const size_t A = (size_t)AX * AX; std::vector<int16_t> Q(N * NZ); std::vector<uint8_t> Dn(A * AZ, 0);      // Q：雲面距離 ×32 m 分之一
	std::vector<St> st(O.size()); for (size_t i = 0; i < O.size(); i++) st[i] = state(O[i], i, t); static const bool only = getenv("EVO_ONLY") != nullptr;
	auto tear = [&](float3 q, float lift) { float4 a = Sh.tri(0, F3(q.x / 2600, q.y / 2600, (q.z - .8f * lift) / 2600)), b = Sh.tri(0, F3(q.y / 1300 + .3f, q.x / 1300, (q.z - 1.1f * lift) / 1300)); return 2.2f * (a.y - .514f) + 1.3f * (a.z - .523f) + .9f * (b.y - .514f); };      // 撕散的花樣：貼在雲上、慢慢往上翻
	auto fray = [&](float3 q, float lift) { float4 a = Sh.tri(0, F3(q.y / 520, (q.z - 1.3f * lift) / 520, q.x / 520)); return .9f * (a.y - .514f) + .6f * (a.z - .523f); };      // 撕散時再加約 100 m 的碎邊，不然削過的雲會光滑得像棋子
	// 底：薄層。跟著平均風走，邊緣慢慢蝕進蝕出
	par(NZ, [&](int z) { float hh = Z0 + (z + .5f) * DZ, cap = (SHEET - hh) * .8f; for (int y = 0; y < NX; y++) for (int x = 0; x < NX; x++) { size_t o = z * N + (size_t)y * NX + x; float s = m2(S0[o]); if (cap < s) s = cap; if (t > 0 && !only && s > -110 && s < 200) { float3 q = F3(x * DX, y * DX, hh); const float per = roundf(L / 2600) * 2600 / L; float3 a = F3(q.x * per, q.y * per, hh);      /* 一圈剛好整數個花樣，接得起來 */ s -= 55 * (tear(a, t) - tear(a, 0)); } Q[o] = (int16_t)lrintf(max(s, -384) * 32); if (z % 2 == 0 && x % 2 == 0 && y % 2 == 0) { size_t d = (size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2; Dn[d] = std::min<int>(D0[d], 41); } } });
	// 每朵：依 y 分帶，每條帶一個執行緒
	const int BW = 32, NB = NX / BW; std::vector<std::vector<uint32_t>> bin(NB); for (uint32_t i = 0; i < O.size(); i++) { if (st[i].E >= O[i].R + 125) continue; int a = O[i].y0 + (int)floorf((st[i].dy - 400) / DX) - 2, b = O[i].y0 + O[i].h + (int)ceilf((st[i].dy + 400) / DX) + 2; int ka = a >> 5, kb = std::min(b >> 5, ka + NB - 1); for (int k = ka; k <= kb; k++) bin[k & (NB - 1)].push_back(i); }
	par(NB, [&](int bi) { std::vector<float> r0, r1; for (uint32_t i : bin[bi]) { const Obj &e = O[i]; const St &s = st[i]; const float axE[2] = {-.907044f, .421036f}, sm = smoothstep(15, 130, s.E);
		for (int z = 0; z < NZ; z++)
		{
			float hh = Z0 + (z + .5f) * DZ, cap = (s.top - hh) * .8f; if (cap < -200 || hh > e.top + 420) continue; float ln = s.lean * clamp(hh - 1300, -300, 1400), ox = (s.dx + ln * axE[0]) / DX, oy = (s.dy + ln * axE[1]) / DX; int ix = (int)floorf(ox), iy = (int)floorf(oy); float fx = ox - ix, fy = oy - iy;      // 目的格 x ← 原稿 x − ox
			for (int yy = 0; yy < BW; yy++)
			{
				int y = bi * BW + yy, sy = ((y - iy - e.y0) & (NX - 1)); if (sy >= e.h || sy < 1) continue; int Y1 = (e.y0 + sy) & (NX - 1), Y0 = (Y1 - 1) & (NX - 1); const uint8_t *a1 = &S0[z * N + (size_t)Y1 * NX], *a0 = &S0[z * N + (size_t)Y0 * NX], *c1 = &S1[z * N + (size_t)Y1 * NX], *c0 = &S1[z * N + (size_t)Y0 * NX], *w1 = &e.away[(size_t)sy * e.w], *w0 = w1 - e.w;
				for (int sx = 1; sx < e.w; sx++)
				{
					float aw = 10 * lerp(lerp((float)w1[sx], (float)w1[sx - 1], fx), lerp((float)w0[sx], (float)w0[sx - 1], fx), fy); if (aw > 690) continue; int X1 = (e.x0 + sx) & (NX - 1), X0 = (X1 - 1) & (NX - 1); float v = m2(0) + (640.f / 255) * lerp(lerp((float)a1[X1], (float)a1[X0], fx), lerp((float)a0[X1], (float)a0[X0], fx), fy); if (sm > 0) v = lerp(v, m2(0) + (640.f / 255) * lerp(lerp((float)c1[X1], (float)c1[X0], fx), lerp((float)c0[X1], (float)c0[X0], fx), fy), sm);
					float q = min(v, cap) - 1.2f * max(aw - FREE, 0) - s.E; if (q < -230) { continue; }
					float3 p = F3((e.x0 + sx) * DX, (e.y0 + sy) * DX, hh) + F3(rnd(i, 5) * 2600, rnd(i, 6) * 2600, 0); float n = 0; if (!only && t > 0) { const float am = 32; n = tear(p, t); q -= s.A * (n + (s.A > 1 ? fray(p, t) : 0)) + (s.gen ? am * n : am * (n - tear(p, 0))); }
					int x = (X1 + ix) & (NX - 1); size_t o = z * N + (size_t)y * NX + x; int16_t c = (int16_t)lrintf(max(q, -400) * 32); if (c > Q[o]) Q[o] = c;
					if (z % 2 == 0 && y % 2 == 0 && x % 2 == 0 && q > -100) { size_t d = (size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2; float dv = D0[(size_t)(z / 2) * A + (size_t)(Y1 / 2) * AX + X1 / 2] * s.den * saturate((q + 100) / 70); Dn[d] = std::max<int>(Dn[d], (int)dv); }
				}
			}
		} } });
	S.resize(N * NZ); par(NZ, [&](int z) { for (size_t o = z * N; o < (z + 1) * N; o++) S[o] = (uint8_t)clamp(lrintf((Q[o] / 32.f + 384) * (255 / 640.f)), 0, 255); }); D.swap(Dn);
}
int main(int c, char **v)
{
	std::string in = v[1], out = v[2]; S0 = rd<uint8_t>(in + "/S.u8"); D0 = rd<uint8_t>(in + "/D.u8"); Sh.load(in + "/shape.u8", 128); blur(); split(); mkdir(out.c_str(), 0755);
	for (int k = 3; k < c; k++) { float t = atof(v[k]); std::vector<uint8_t> S, D; compose(t, S, D); size_t n = 0, dif = 0; double den = 0; for (size_t i = 0; i < S.size(); i++) { n += S[i] > 153; dif += std::abs((int)S[i] - S0[i]) > 1 && std::max(S[i], S0[i]) > 100; } for (uint8_t d : D) den += d; std::string o = out + "/" + v[k]; mkdir(o.c_str(), 0755); wr(o + "/S.u8", S); wr(o + "/D.u8", D); int alive = 0; for (size_t i = 0; i < O.size(); i++) alive += state(O[i], i, t).E < 1; printf("t %6.0f  雲佔 %.4f  濃度和 %.3f  和原稿不同（雲面附近）%.4f  完整的朵 %.2f\n", t, n / double(S.size()), den / D.size() / 255, dif / double(S.size()), alive / (double)O.size()); fflush(stdout); }
}
