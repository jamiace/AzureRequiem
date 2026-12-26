// 離線模擬 AzrCloudPass.usf 的低雲（Fast 2），數「顯示卡實際要付的讀圖次數」。用法：waves <有 S、V、D、K、shape .u8 的資料夾> [批數 甲Thin 甲StepK 乙Thin 乙StepK]；不給後四個就比「原本」和下面的 hz
//   顯示卡 32 個像素一組一起走：同一圈裡只要一個像素要打光，整組都等它打完。所以要一組一組算，不能只看每個像素的平均。
//   lock＝現在的寫法（走一步、可能打光，全在同一圈）；wait＝先各自走到該打光的地方，再整組一起打光（取樣點和現在一字不差，只換執行的順序）
//   hz＝多一張「每一格最低雲底、最高雲頂」的平面圖，視線在雲底下或雲頂上時整格跳過（空處的步子變少，雲面的取樣不變）
// 只數讀圖，沒算運算和快取：是比例的估計，不是毫秒
#include "../cloud_vol/tex.h"
#include <random>
#include <mutex>
#include <atomic>
static thread_local long NF = 0;      // 讀圖次數
#define AZR_CPP
static Vol VS, VV; static Noise SH;
#define AZRV_S(u, l) (NF++, VS.at(u, l, 0))
#define AZRV_V(u, l) (NF++, F2(VV.at(u, l, 0), VV.at(u, l, 1)))
#define AZRV_D(u, l) VV.at(u, l, 2)
#define AZRV_K(u, l) VV.at(u, l, 3)
#define AZRV_N(u, l) (NF++, SH.at(u, l))
#define AZRV_ARGS int _
#define AZRV_PASS 0
static float Den1(float3 m, float pix); static float Up1(float3 m, float pix);
// 遊戲裡這三樣讀 Aux（一次）
#define AZRV_DEN(m, pix) Den1(m, pix)
#define AZRV_UP(m, pix) Up1(m, pix)
float AzrVol_Soft(float pix);
#define AZRV_SEE(pix) (0.1f * AzrVol_Soft(pix))
#define AZRV_BODY(m) smoothstep(-70.0, 20.0, AZRV_S(AzrVol_Uvw(m), 2.0) * 640.0 - AZRV_OUT)
#include "../../../ue/Shaders/AzrCloudVol.ush"
static float Den1(float3 m, float pix) { return AzrVol_Den(m, pix, 0); }      // 同一點的濃度編譯器只讀一次，記在 DenN
static float Up1(float3 m, float pix) { return smoothstep(.35f, .85f, (AzrVol_Dist(m + F3(0, 0, 30), pix, 0) - AzrVol_Dist(m - F3(0, 0, 30), pix, 0)) / 60.f); }
static float FineExt(float3 q, float s, float pq, float soft, float2 *fo = 0) { float2 f = AzrVol_FineP(q, s, pq, 0); NF++; if (fo) *fo = f; return AzrVol_Ext(f.x, soft, q.z, Den1(q, pq), f.y); }

static float3 Cam, Sun; static float K0;
static float2 Below(float3 d, float h) { float a = Cam.z - h, b = d.z; double c = std::max((d.x * d.x + d.y * d.y) / 12720000.0, 1e-13), q = (double)b * b - 4 * c * a; if (q <= 0) return F2(1e9, -1e9); double s = -.5 * (b + (b >= 0 ? 1. : -1.) * sqrt(q)), r0 = s / c, r1 = fabs(s) > 1e-12 ? a / s : 0; return F2(std::min(r0, r1), std::max(r0, r1)); }
static float3 At(float3 d, float t) { return F3(Cam.x + d.x * t, Cam.y + d.y * t, Cam.z + d.z * t + (d.x * d.x + d.y * d.y) * t * t / 12720000.f); }

// ---- 每一格最低雲底、最高雲頂
static std::vector<std::vector<float2>> HZ; static const int HN = 1024;      // 一格 85 m
static void buildHz(float th)
{
	std::vector<float2> a((size_t)HN * HN, F2(1e9, -1e9)); const uint8_t lim = (uint8_t)std::max(0.f, floorf((th + 384) / 640 * 255)); const int R = 2;
	std::vector<float2> b = a; par(HN, [&](int y) { for (int x = 0; x < HN; x++) { float lo = 1e9, hi = -1e9; for (int z = 0; z < 64; z++) { bool o = false; for (int j = 0; j < 2 && !o; j++) for (int i = 0; i < 2 && !o; i++) o = VS.m[0][((size_t)z * 2048 + y * 2 + j) * 2048 + x * 2 + i] > lim; if (o) { lo = std::min(lo, 700.f + (z - .5f) * 72); hi = std::max(hi, 700.f + (z + 1.5f) * 72); } } b[(size_t)y * HN + x] = F2(lo, hi); } });
	par(HN, [&](int y) { for (int x = 0; x < HN; x++) { float2 v = F2(1e9, -1e9); for (int j = -R; j <= R; j++) for (int i = -R; i <= R; i++) { float2 w = b[(size_t)((y + j) & (HN - 1)) * HN + ((x + i) & (HN - 1))]; v.x = std::min(v.x, w.x); v.y = std::max(v.y, w.y); } a[(size_t)y * HN + x] = v; } });
	HZ.clear(); HZ.push_back(a); for (int s = HN / 2; s >= 8; s /= 2) { auto &p = HZ.back(); std::vector<float2> c((size_t)s * s); for (int y = 0; y < s; y++) for (int x = 0; x < s; x++) { float2 v = F2(1e9, -1e9); for (int k = 0; k < 4; k++) { float2 w = p[(size_t)(y * 2 + (k >> 1)) * s * 2 + x * 2 + (k & 1)]; v.x = std::min(v.x, w.x); v.y = std::max(v.y, w.y); } c[(size_t)y * s + x] = v; } HZ.push_back(c); }
}
// 從 t 起，這一格（第 l 級）能不能整格跳過；能就傳回出格的距離
static float hzSkip(float3 d, float t, int &l)
{
	float3 m = At(d, t); float2 u = F2((m.x - 30000) * -0.907044f + (m.y - 14000) * 0.421036f, (m.x - 30000) * 0.421036f + (m.y - 14000) * 0.907044f) / AZRV_L + F2(.5f, .8f), du = F2(d.x * -0.907044f + d.y * 0.421036f, d.x * 0.421036f + d.y * 0.907044f) / AZRV_L;
	for (int tries = 0; tries < 2; tries++)
	{
		int s = HN >> l; float2 p = u * (float)s; float cx = floorf(p.x), cy = floorf(p.y); float ex = ((du.x > 0 ? cx + 1 : cx) - p.x) / (du.x * s + (du.x == 0) * 1e-12f), ey = ((du.y > 0 ? cy + 1 : cy) - p.y) / (du.y * s + (du.y == 0) * 1e-12f), h = std::min(ex, ey) + .5f;
		float2 v = HZ[l][(size_t)((int)cy & (s - 1)) * s + ((int)cx & (s - 1))]; NF++; float c = (d.x * d.x + d.y * d.y) / 12720000.f, sl = d.z + 2 * c * t, za = m.z, zb = At(d, t + h).z, lo = min(za, zb), hi = max(za, zb); if (sl < 0 && d.z + 2 * c * (t + h) > 0) lo = min(lo, At(d, -d.z / (2 * c)).z);
		if (hi < v.x || lo > v.y) { if (l < (int)HZ.size() - 1) l++; return h; }
		if (l == 0) return 0; l--;
	}
	return 0;
}

struct Ev { short a, l; };      // 一圈：走路讀圖幾次、打光讀圖幾次（0＝這圈不打光）
struct Ray { std::vector<Ev> e; float T = 1, dep = 0; int skips = 0, surf = 0; };
static float SunTau(float3 m, float3 L, bool co)
{
	float D = std::min(AZRV_LIGHT / std::max(L.z, .02f), 47000.f), e = 0, N = 48, R = D; int n = (int)clamp(ceilf(48 * sqrtf(300 / D)), 3, 48); if (n > 8) { n = 8; N = 8; R = 300; } if (co && n > 5) { n = 5; N = 5; R = 300; }
	for (int i = 0; i < n; i++) { float a = i / N, b = (i + 1) / N, h = R * .5f * (a * a + b * b), run = R * (b * b - a * a); float3 q = m + L * h + AzrVol_Cone(L, h, D); if (q.z > AZRV_Z0 + AZRV_H) break; float pix = max(length(q - Cam) * K0, min(h * .03f, AZRV_VOX)); int k = run > 150 ? 4 : 1; float x = 0; for (int j = 0; j < k; j++) { float3 r = q + L * (run * ((j + .5f) / k - .5f)); float s = AzrVol_Dist(r, pix, 0); if (s < -60) continue; x += FineExt(r, s, pix, pix); } e += x / k * run; if (e > 6) break; }
	NF++; return e;
}
// TH＝azr.CloudPass.Thin、SK＝StepK（兩個都照著色器的寫法；不含 ThinMean、看向太陽的 6 層）
static thread_local float TH = 0, SK = 1, X2 = .5f, X3 = .5f;
static Ray march(float3 d, float xi, bool bHz)
{
	Ray r; float2 top = Below(d, AZRV_Z0 + AZRV_H), bot = Below(d, AZRV_Z0); float t = 0, gTau = 0, gT = 0, gLen = 0, gk = 1, wt = 0, ws = 0; const float Stop = .02f, tMax = 120000, sel = fabsf(Sun.z); int lv = 3; bool open = false; const bool bThin = TH > .5f; const float ls = 1 / max(TH, 1.f); float nx = ls * X2, lW = 0, lT = 0, lR = X3;
	for (int it = 0; it < 6000; it++)
	{
		const bool bStop = t >= tMax || r.T < Stop; if (bStop && (!bThin || gTau <= 1e-6)) break;
		long n0 = NF; float p = t + .01f + t * 1e-6f, te = 1e9; if (top.x <= top.y) for (float e : {top.x, top.y}) if (e > p) te = min(te, e); if (bot.x <= bot.y) for (float e : {bot.x, bot.y}) if (e > p) te = min(te, e);
		bool in = p > top.x && p < top.y && !(p > bot.x && p < bot.y); const bool due = bThin && gTau > 1e-6 && (bStop || !in); if (!due && !in) { if (te >= 1e9) break; t = max(te, p) + .02f; r.e.push_back({0, 0}); continue; } te = min(te, tMax);
		if (bHz && open) { float h = hzSkip(d, t, lv); if (h > 0) { t = min(t + h, te + .02f); r.skips++; r.e.push_back({(short)(NF - n0), 0}); continue; } }
		float3 m = At(d, t); float pix = t * K0, s = AzrVol_Dist(m, pix, 0), soft = AzrVol_Soft(pix), lim = 36 + 12 * (1 - smoothstep(.8f, 1.6f, pix)) + .7f * max(pix - 8, 0), skip, ds = max(3.f, .22f * (5 + soft)) * SK * gk * (SK > 1 ? clamp(.4f / max(r.T * (float)exp(-gTau), .001f), 1.f, 4.f) : 1); const bool bT = bThin && t > 150; if (bT) lim -= 20; skip = -s - lim; bool fl = due;
		if (due) {}
		else if (skip > 0) { t += max(skip * .92f, bT ? max(ds, 25 * smoothstep(150.f, 600.f, t)) : ds); gk = 1; fl = gTau > 0 && !bT; r.skips++; open = true; }
		else
		{
			open = false; float len = min(ds, te - t), tq = t + (.5f + ((bT ? fmodf(xi + .618034f * it, 1.f) : xi) - .5f) * .98f) * len, pq = tq * K0; float3 q = At(d, tq); float sq = AzrVol_Dist(q, pq, 0); float2 f; float x = FineExt(q, sq, pq, AzrVol_Soft(pq), &f) * len; r.surf++;
			if (gk > 1.01f && x > .05f) { gk = 1; r.e.push_back({(short)(NF - n0), 0}); continue; }
			if (bThin) { float dy = exp(-gTau) * (1 - exp(-x)); lW += dy; float pr = dy / max(lW, 1e-9f); if (lR < pr) { lT = tq; lR /= max(pr, 1e-6f); } else lR = (lR - pr) / max(1 - pr, 1e-6f); }
			gTau += x; gT += x * tq; if (x > 1e-6) gLen += len; t += len;
			gk = t > 150 ? clamp(gk * min(.06f / max(x, 1e-5f), 1.6f), 1, 2) : 1; if (t > 300 && f.x < -20 && sq < 0) t += max(min(.5f * (-f.x - 10), 40.f) - len, 0.f);
			float fr = smoothstep(100, 600, t); fl = gTau >= .4f / max(r.T, .05f) || (gLen >= max(12.f, 2 * ds) && gTau >= lerp(.04f, .08f, fr) * 2) || gLen >= max(max(12.f, lerp(24.f, 60.f, fr) * 2), 2 * ds) || t >= te - .01f; if (bT) fl = 1 - r.T * exp(-gTau) >= nx;
		}
		short a = NF - n0, l = 0;
		if ((fl || r.T * exp(-gTau) < Stop) && gTau > 1e-6)
		{
			n0 = NF; float tl = gT / gTau; const bool bl = bThin && tl > 150; if (bl) tl = lT; float3 q = At(d, tl); SunTau(q, Sun, tl * K0 > 3 || r.T < .4f || (bl && r.T * (1 - exp(-gTau)) < .25f)); l = NF - n0 + 17;      // 17＝朝向 6、六向遮蔽 2、預先算好的陽光 2、大氣 3、上層雲擋光 4（讀程式數的）
			float o = r.T; r.T *= exp(-gTau); wt += (o - r.T) * tl; ws += o - r.T; gTau = gT = gLen = 0; lW = 0; if (bThin) nx += ls * max(ceilf((1 - r.T - nx) / ls + 1e-4f), 0.f);
		}
		r.e.push_back({a, l});
	}
	r.dep = ws > 0 ? wt / ws : 0; return r;
}
int main(int c, char **a)
{
	std::string d = a[1]; VS.load(d + "/S.u8", 2048, 64, 1); SH.load(d + "/shape.u8", 128); VV.loadV(d); buildHz(-110);
	struct V { const char *n; float x, y, z, yaw, pit, sun; } vs[] = {{"低空911m", -359, 1593, 911, 315, -3, 40}, {"低空911m平看", -359, 1593, 911, 315, 5, 40}, {"日落400ft", 10000, -30000, 122, 270, 2, 4}, {"中空1505m", 10000, -30000, 1505, 335, 0, 40}, {"雲海上2300m", 10000, -30000, 2300, 335, -5, 40}, {"高空3737m", 10000, -30000, 3737, 335, -12, 40}};
	const int NT = c > 2 ? atoi(a[2]) : 300;
	for (auto &w : vs)
	{
		Cam = F3(w.x, w.y, w.z); float se = w.sun * M_PI / 180, sa = 250 * M_PI / 180; Sun = F3(sinf(sa) * cosf(se), cosf(sa) * cosf(se), sinf(se)); float y = w.yaw * M_PI / 180, p = w.pit * M_PI / 180; float3 F = F3(sinf(y) * cosf(p), cosf(y) * cosf(p), sinf(p)), Rt = F3(cosf(y), -sinf(y), 0), U = F3(-sinf(y) * sinf(p), -cosf(y) * sinf(p), cosf(p)); float tn = tanf(22.5f * M_PI / 180); K0 = 2 * tn / 1080;
		std::mt19937 g(3); std::vector<int> tx(NT), ty(NT); for (int i = 0; i < NT; i++) tx[i] = g() % (1920 / 16) * 16, ty[i] = g() % (1080 / 16) * 16;      // 一組＝8×4 個算的像素＝畫面 16×8
		double S[2][8] = {}; double dT = 0, dD = 0, big = 0; int nd = 0; std::mutex mu; std::atomic<long> S2[2] = {};
		par(NT, [&](int i) { std::mt19937 h(i); Ray r[2][32]; const float cf[2][2] = {{c > 3 ? (float)atof(a[3]) : 0, c > 4 ? (float)atof(a[4]) : 1}, {c > 5 ? (float)atof(a[5]) : 0, c > 6 ? (float)atof(a[6]) : 1}}; for (int k = 0; k < 32; k++) { float X = ((tx[i] + 2 * (k % 8) + .5f) / 960 - 1) * tn * 16 / 9, Y = (1 - (ty[i] + 2 * (k / 8) + .5f) / 540) * tn, xi = (h() % 1024) / 1024.f; float3 q = normalize(F + Rt * X + U * Y); X2 = (h() % 1024) / 1024.f; X3 = (h() % 1024) / 1024.f; for (int v = 0; v < 2; v++) { TH = cf[v][0]; SK = cf[v][1]; r[v][k] = march(q, xi, v && c <= 5); } }
			double L[2][8] = {}; for (int v = 0; v < 2; v++)
			{
				double each = 0, lock = 0, walk = 0, light = 0, wait = 0; size_t M = 0; int nl = 0, nj = 0, nw = 0; for (auto &q : r[v]) { std::max(M, q.e.size()); }
				for (auto &q : r[v]) { for (auto &e : q.e) each += e.a + e.l, nl += e.l > 0; M = std::max(M, q.e.size()); L[v][5] += q.skips; L[v][6] += q.surf; }
				for (size_t j = 0; j < M; j++) { int ma = 0, ml = 0; for (auto &q : r[v]) if (j < q.e.size()) ma = std::max<int>(ma, q.e[j].a), ml = std::max<int>(ml, q.e[j].l); walk += ma; light += ml; nj += ml > 0; }
				lock = walk + light;
				size_t at[32] = {}; for (;;) { bool any = false; int lit = 0; bool stop[32] = {}; for (;;) { int ma = -1; for (int k = 0; k < 32; k++) { auto &q = r[v][k].e; if (stop[k] || at[k] >= q.size()) continue; ma = std::max<int>(ma, q[at[k]].a); any = true; if (q[at[k]].l) { stop[k] = true; lit = std::max<int>(lit, q[at[k]].l); } at[k]++; } if (ma < 0) break; wait += ma; } wait += lit; nw += lit > 0; if (!any) break; }
				L[v][0] = each / 32; L[v][1] = lock; L[v][2] = wait; L[v][3] = light; L[v][4] = nl / 32.; L[v][7] = nj; S2[v] += nw;
			}
			std::lock_guard<std::mutex> lk(mu); for (int v = 0; v < 2; v++) for (int k = 0; k < 8; k++) S[v][k] += L[v][k]; for (int k = 0; k < 32; k++) { double e = fabs(r[0][k].T - r[1][k].T); dT += e; big += e > .03; if (r[0][k].T < .5) dD += fabs(r[0][k].dep - r[1][k].dep) / max(r[0][k].dep, 1), nd++; } });
		for (int v = 0; v < 2; v++) printf("%-16s %-3s 每像素自己需要 %.0f｜現在的寫法 %.0f（其中打光 %.0f）｜先走再一起打光 %.0f（%.0f%%）｜每點打光 %.1f 次、整批打光 %.1f 圈（先走再打光 %.1f）、空步 %.1f、雲面 %.1f\n", w.n, v ? "乙" : "甲", S[v][0] / NT, S[v][1] / NT, S[v][3] / NT, S[v][2] / NT, 100 * S[v][2] / S[0][1], S[v][4] / NT, S[v][7] / NT, (double)S2[v] / NT, S[v][5] / NT / 32, S[v][6] / NT / 32);
		printf("   乙與甲：透光平均差 %.5f、差>.03 %.4f、深度差 %.5f\n", dT / NT / 32, big / NT / 32, dD / std::max(nd, 1)); fflush(stdout);
	}
}
