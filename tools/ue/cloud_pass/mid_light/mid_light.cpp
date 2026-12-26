#include "pre.inc"
#include <chrono>
static long EXTN = 0;
static float F_(float v, float a, float b) { // 0..a 升、a..b 平、b..1 降 的積分
	v = min(max(v, 0.f), 1.f); auto S = [](float t) { return t * t * t - .5f * t * t * t * t; };
	float r = a * S(min(v / a, 1.f)); if (v > a) r += min(v, b) - a; if (v > b) { float t = (v - b) / (1 - b); r += (1 - b) * (t - S(t)); } return r; }
// 一段的平均消光：dz＝這一段的高度差
static float MidExtAvg(float3 m, float dz, float pix, float vp, float HiKind) {
	float zz = max(m.z - .5f * fabsf(dz), (float)AZRH_MID0), z2 = min(m.z + .5f * fabsf(dz), (float)AZRH_MID1); if (z2 <= zz && fabsf(dz) > 0) return 0;
	if (m.z < AZRH_MID0 - .5f * fabsf(dz) || m.z > AZRH_MID1 + .5f * fabsf(dz)) return 0; EXTN++;
	float4 a = AzrHi_Mid(m.x, m.y, pix, HiKind); if (a.z <= .004) return 0;
	float w = 1.0 - smoothstep(20.0, 90.0, pix), b = a.z, dip = 0, zb = AZRH_MID0 + 40.0 + 420.0 * saturate((a.w - 0.2) / 0.6);
	if (w > 0) { float4 n = AZRH_N(F3(m.x * 0.80 + m.y * 0.60, m.y * 0.80 - m.x * 0.60, m.z * 1.3) / 970.0, 0.0), k = AZRH_N(F3(m.y * 0.94 - m.x * 0.34, m.z * 1.2, m.x * 0.94 + m.y * 0.34) / 290.0, 0.0);
		float r = 0.26 * (n.y - 0.514) + 0.24 * (n.z - 0.523) + 0.24 * (k.y - 0.514) + 0.16 * (k.z - 0.523); b = max(b + w * smoothstep(0.0, 0.10, b) * (r - 0.05) * (1.0 - 0.45 * smoothstep(0.35, 0.8, b)), 0.0); dip = w * (0.16 * (n.x - 0.5) + 0.14 * (k.x - 0.5)); }
	float top = AzrHi_MidTop(b), wide = top + min(3.0 * vp / AZRH_MID_H, 0.8), o = -0.35 * (1.0 - top) - dip + 0.5 * (wide - top), H = AZRH_MID_H;
	float va = ((m.z - .5f * fabsf(dz) - zb) / H + o) / wide, vb = ((m.z + .5f * fabsf(dz) - zb) / H + o) / wide;
	float p = vb - va < .02f ? smoothstep(0.0, 0.35, .5f * (va + vb)) * (1.0 - smoothstep(0.45, 1.0, .5f * (va + vb))) : (F_(vb, .35f, .45f) - F_(va, .35f, .45f)) / (vb - va);
	return AZRH_MID_EXT * top / wide * smoothstep(0.02, 0.42, b) * p; }
static float R_(float3 m, float3 L) { float D = min(AZRV_LIGHT / max(L.z, 0.02), 47000.0); return min(D, (AZRH_MID1 - m.z) / max(L.z, .005f)); }
static float Tau(float3 m, float3 L, float pix, int n, int mode, float mip) { // mode 0 原本、1 單點、2 解析
	float D = min(AZRV_LIGHT / max(L.z, 0.02), 47000.0), R = R_(m, L), e = 0;
	for (int i = 0; i < n; i++) { float a = (float)i / n, b = (float)(i + 1) / n, h = R * .5f * (a * a + b * b), run = R * (b * b - a * a); float3 q = m + L * h + AzrVol_Cone(L, h, D); q.z += h * h / 12720000.f; float px = max(pix, min(h * .03f, (float)AZRV_VOX));
		if (q.z > AZRH_MID1 || q.z < AZRH_MID0 - 200) { if (mode != 2) break; }
		if (mode == 0) { EXTN += run > 150 ? 4 : 1; e += AzrHi_LightExt(q, L, run, px, 1.f) * run; }
		else if (mode == 1) { EXTN++; e += AzrHi_MidExt(q, 40 + 4 * AzrHi_Vp(px), 2 * AzrHi_Vp(px), 1.f) * run; }
		else e += MidExtAvg(q, L.z * run, max(40 + 4 * AzrHi_Vp(px), mip * run), 2 * AzrHi_Vp(px), 1.f) * run; }
	return e; }
static float Ref(float3 m, float3 L, float pix) { float D = min(AZRV_LIGHT / max(L.z, 0.02), 47000.0), R = R_(m, L), e = 0; const int n = 1200; for (int i = 0; i < n; i++) { float h = R * (i + .5f) / n; float3 q = m + L * h; q.z += h * h / 12720000.f; float px = max(pix, min(h * .03f, (float)AZRV_VOX)); e += AzrHi_MidExt(q, 40 + 4 * AzrHi_Vp(px), 2 * AzrHi_Vp(px), 1.f); } return e * R / n; }
#include <random>
static float Tail(float3 m, float3 L, float near) { if (m.z > AZRH_MID1) return 0; m.z = max(m.z, (float)AZRH_MID0 - 200); float D = min(AZRV_LIGHT / max(L.z, 0.02), 47000.0), R = R_(m, L), e = 0; const int n = 64; for (int i = 0; i < n; i++) { float a = (float)i / n, b = (float)(i + 1) / n, h = R * .5f * (a * a + b * b), run = R * (b * b - a * a); float3 q = m + L * h + AzrVol_Cone(L, h + near, D); q.z += h * h / 12720000.f; if (q.z > AZRH_MID1) break; e += AzrHi_LightExt(q, L, run, min(max((h + near) * .03f, 9.f), (float)AZRV_VOX), 1.f) * run; } return e; }
static float Grid(float3 m, float3 L, float near, float G, float GZ) { float x = m.x / G - .5f, y = m.y / G - .5f, z = (m.z - AZRH_MID0) / GZ - .5f; float X = floorf(x), Y = floorf(y), Z = floorf(z), r = 0; float NZ = 970 / GZ; for (int c = 0; c < 8; c++) { int i = c & 1, j = c >> 1 & 1, k = c >> 2; float w = (i ? x - X : 1 - x + X) * (j ? y - Y : 1 - y + Y) * (k ? z - Z : 1 - z + Z); float zi = min(max(Z + k, 0.f), NZ - 1); r += w * Tail(float3((X + i + .5f) * G, (Y + j + .5f) * G, AZRH_MID0 + (zi + .5f) * GZ), L, near); } return r; }
static float New(float3 m, float3 L, float pix, int n, float near, float G, float GZ) { float e = 0, R = min(near, R_(m, L)), D = min(AZRV_LIGHT / max(L.z, 0.02), 47000.0); for (int i = 0; i < n; i++) { float a = (float)i / n, b = (float)(i + 1) / n, h = R * .5f * (a * a + b * b), run = R * (b * b - a * a); float3 q = m + L * h + AzrVol_Cone(L, h, D); float px = max(pix, min(h * .03f, (float)AZRV_VOX)); e += AzrHi_MidExt(q, 40 + 4 * AzrHi_Vp(px), 2 * AzrHi_Vp(px), 1.f) * run; } if (R >= near) e += Grid(m + L * near, L, near, G, GZ); return e; }
int main(int, char** v) { SH.load(std::string(v[1]) + "/shape.u8", 128); HI.load(std::string(v[1]) + "/Hi.u8"); std::uniform_real_distribution<float> U(0, 1); const float els[] = {60, 45, 20, 10, 5, 2, .5f}; std::string out[7];
	tx::par(7, [&](int q) { std::mt19937 g(5 + q); float el = els[q]; const int N = 1500; char s[300]; std::vector<float3> P; std::vector<float> A, ref; while (P.size() < N) { float3 m(U(g) * 64000, U(g) * 64000, AZRH_MID0 + U(g) * 970); if (AzrHi_MidExt(m, 15, 0, 1.f) > .0015) { P.push_back(m); A.push_back(U(g) * 6.2832f); } }
		auto l = [&](float a) { float e = el * .0174533f; return float3(cosf(e) * cosf(a), cosf(e) * sinf(a), sinf(e)); }; for (int i = 0; i < N; i++) ref.push_back(Ref(P[i], l(A[i]), 15)); snprintf(s, 300, "太陽 %.1f 度\n", el); out[q] = s;
		auto rep = [&](const char* nm, auto f) { double e = 0, b = 0, e2 = 0; for (int i = 0; i < N; i++) { float x = exp(-f(P[i], l(A[i]))) - exp(-ref[i]); e += fabsf(x); b += x; e2 += x * x; } snprintf(s, 300, "  %-26s 平均差 %.4f 均方根 %.4f 偏 %+.4f\n", nm, e / N, sqrt(e2 / N), b / N); out[q] += s; };
		rep("原本16", [&](float3 m, float3 L) { return Tau(m, L, 15, 16, 0, 0); }); rep("單點5", [&](float3 m, float3 L) { return Tau(m, L, 15, 5, 1, 0); });
		rep("近5點300m＋圖230m", [&](float3 m, float3 L) { return New(m, L, 15, 5, 300, 230, 60.6f); }); rep("近6點300m＋圖230m", [&](float3 m, float3 L) { return New(m, L, 15, 6, 300, 230, 60.6f); }); rep("近8點300m＋圖230m", [&](float3 m, float3 L) { return New(m, L, 15, 8, 300, 230, 60.6f); }); rep("近4點300m＋圖680m", [&](float3 m, float3 L) { return New(m, L, 15, 4, 300, 680, 60.6f); }); rep("近6點300m＋圖1360m", [&](float3 m, float3 L) { return New(m, L, 15, 6, 300, 1360, 60.6f); }); rep("近4點300m＋圖170m", [&](float3 m, float3 L) { return New(m, L, 15, 4, 300, 170, 60.6f); }); rep("近4點300m＋圖250m", [&](float3 m, float3 L) { return New(m, L, 15, 4, 300, 250, 60.6f); }); rep("近4點300m＋圖340m", [&](float3 m, float3 L) { return New(m, L, 15, 4, 300, 340, 60.6f); }); rep("只讀圖170m", [&](float3 m, float3 L) { return New(m, L, 15, 0, 0, 170, 60.6f); }); });
	for (auto& o : out) printf("%s", o.c_str()); }
