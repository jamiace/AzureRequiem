// 離線連續飛行：直接編譯 ue/Shaders/AzrCloudVol.ush，沿視線積分，把每一格存成原始 RGB 給 ffmpeg。
// 打光照 Unreal 體積雲的算法（往太陽取樣＋三階多重散射，每階 MsContribution .6、MsOcclusion .65【提案】、偏心 .5），天光只乘算好的遮蔽。
// 天空、海、空氣是簡單近似，只用來看雲，不能當成 Unreal 的顏色。
// 用法：fly <資料夾> <路徑檔> <輸出.rgb> <寬> <高> [alpha 輸出.f32]。路徑檔每行：東 北 高（m） 方位 俯仰 視角 太陽方位 太陽仰角
#include "tex.h"
#define AZR_CPP
static Vol VS, VV; static Noise SH;
#define AZRV_S(u, l) VS.at(u, l, 0)
#define AZRV_V(u, l) F2(VV.at(u, l, 0), VV.at(u, l, 1))
#define AZRV_D(u, l) VV.at(u, l, 2)
#define AZRV_K(u, l) VV.at(u, l, 3)
#define AZRV_N(u, l) SH.at(u, l)
#define AZRV_ARGS int _
#define AZRV_PASS 0
#include "../../../ue/Shaders/AzrCloudVol.ush"
static const float R2 = 12720000.f;
static float HG(float g, float c) { return (1 - g * g) / (12.566f * powf(max(1 + g * g - 2 * g * c, 1e-4f), 1.5f)); }
static float3 exp3(float3 a) { return F3(expf(a.x), expf(a.y), expf(a.z)); }
struct Sky { float3 sun, sunC, up, sea; float3 at(float3 d) const { float h = max(d.z, 0), c = max(dot(d, sun), 0); float3 z = F3(.060f, .165f, .46f), o = F3(.50f, .68f, .90f); float3 s = lerp(z, o, expf(-h * 5.5f)); return s + sunC * (0.010f * powf(c, 12) + 0.03f * powf(c, 120)); } };
int main(int c, char **v)
{
	std::string in = v[1]; VS.load(in + "/S.u8", 2048, 64, 1); VV.loadV(in); SH.load(in + "/shape.u8", 128); int W = atoi(v[4]), H = atoi(v[5]); FILE *pf = fopen(v[2], "r"), *of = fopen(v[3], "wb"), *af = c > 6 ? fopen(v[6], "wb") : nullptr; if (!pf || !of) return 1;
	float a[8]; std::vector<uint8_t> px(W * H * 3); std::vector<float> al(W * H);
	while (fscanf(pf, "%f %f %f %f %f %f %f %f", a, a + 1, a + 2, a + 3, a + 4, a + 5, a + 6, a + 7) == 8)
	{
		const float rad = M_PI / 180, f = H / 2.f / tanf(a[5] * rad / 2), pw = 1 / f; float3 cam = F3(a[0], a[1], a[2]); Sky K; K.sun = F3(cosf(a[7] * rad) * sinf(a[6] * rad), cosf(a[7] * rad) * cosf(a[6] * rad), sinf(a[7] * rad)); float am = 1 / max(K.sun.z + .02f, .03f);
		K.sunC = F3(2.55f, 2.44f, 2.3f) * exp3(-F3(.035f, .085f, .19f) * min(am, 25)); K.up = F3(.20f, .29f, .46f); K.sea = F3(.075f, .115f, .17f) + K.sunC * 0.010f;
		par(H, [&](int y) { for (int x = 0; x < W; x++) {
			float cx = (x + .5f - W / 2.f) / f, cy = (H / 2.f - y - .5f) / f, P = a[4] * rad, A = a[3] * rad, fw = cosf(P) - cy * sinf(P), up = sinf(P) + cy * cosf(P); float3 d = normalize(F3(fw * sinf(A) + cx * cosf(A), fw * cosf(A) - cx * sinf(A), up));
			// 地球彎：z ＋ 距離²／2R；碰到海或離開雲層就停
			float disc = d.z * d.z - 4 / R2 * cam.z, tsea = d.z < 0 && disc > 0 ? (-d.z - sqrtf(disc)) * R2 / 2 : 1e9f, tmax = min(tsea, 200000.f), t = 0, T = 1, wd = 0, wm = 0; float3 L = F3(0, 0, 0); float cs = dot(d, K.sun), litT = -1e9f; float3 S = F3(0, 0, 0);
			const float zt = AZRV_Z0 + AZRV_H; float jit = frac(52.9829189f * frac(x * 0.06711056f + y * 0.00583715f));
			for (int it = 0; it < 3000 && t < tmax && T > .012f; it++)
			{
				float3 m = cam + d * t; m.z += t * t / R2; if (m.z > zt && d.z >= 0) break; if (m.z < AZRV_Z0 && d.z + 2 * t / R2 <= 0 && t > 1) { break; }
				AzrVolK = pw; float pix = t * pw, s = AzrVol_Dist(m, pix, AZRV_PASS); float fine = max(clamp(t * .05f, 3.f, 14.f), t * .0011f); if (it == 0) { t += jit * fine; continue; }
				if (s < -55 - pix) { t += max((-s - 48) * .9f, fine); t = (floorf(t / fine) + jit) * fine; continue; }      // 取樣點固定在每條視線自己的格子上，不跟著雲面走，才不會有等高線般的細紋
				
				float2 fp = AzrVol_FineP(m, s, pix, AZRV_PASS); s = fp.x; float ex = AzrVol_Ext(s, AzrVol_Soft(pix), m.z, AzrVol_Den(m, pix, AZRV_PASS), fp.y); float dt = s > -40 ? max(T > .5f ? 3.f : 6.f, t * .0009f) : fine; if (ex <= 1e-6f) { t += dt; continue; }
				if (t - litT > max(T > .3f ? 1.f : 8.f, t * .0012f))      // 光每隔十幾公尺才重算，變化很慢
				{
					litT = t;
					float od = 0; const float len = min(AZRV_LIGHT / max(K.sun.z, .02f), 47000.f); for (int j = 0; j < 48 && od < 30; j++) { float a = j / 48.f, b = (j + 1) / 48.f, st = len * (b * b - a * a), h = len * a * a + st * .5f; float3 q = m + K.sun * h; q.z += h * h / R2; if (q.z > zt) break; od += AzrVol_LightExt(q, K.sun, st, max(pix, min(h * .03f, AZRV_VOX)), AZRV_PASS) * st; }      // 和引擎一樣：48 點、間距照平方
					float2 vis = AzrVol_Vis(m, fp.y, AZRV_PASS); S = K.up * (vis.x * .95f) + K.sea * vis.y; const float sg[3] = {1, .65f, .35f}, sc[3] = {1, .6f, .216f}, se[3] = {1, .5f, .125f}; for (int k = 0; k < 3; k++) S += K.sunC * AzrVol_Crease(fp.y) * (sc[k] * expf(-od * sg[k]) * lerp(HG(.8f * se[k], cs), HG(-.2f * se[k], cs), .4f) * 3.1416f);
				}
				float tr = expf(-ex * dt); L += S * (T * (1 - tr)); wd += T * (1 - tr) * t; wm += T * (1 - tr); T *= tr; t += dt;
			}
			float3 bg; if (tsea < 1e8f) { float3 r = F3(d.x, d.y, fabsf(d.z)); float fr = .02f + .98f * powf(1 - min(fabsf(d.z), 1), 5); bg = lerp(F3(.012f, .075f, .17f), K.at(r), fr * .55f); float3 hz = K.at(F3(d.x, d.y, 0.02f)); bg = lerp(hz * .8f, bg, expf(-tsea / 60000)); } else bg = K.at(d);
			float D = wm > 0 ? wd / wm : 0; float zc = max(cam.z, 1500), od = D * expf(-zc / 7000) / 95000; float3 hz = K.at(F3(d.x, d.y, max(d.z, 0) * .5f + .03f)); L = L * expf(-od) + hz * ((1 - expf(-od)) * (1 - T)); float3 o = (L + bg * T) * .95f;
			auto tm = [](float x) { x *= .92f; x = x * (2.51f * x + .03f) / (x * (2.43f * x + .59f) + .14f); return (uint8_t)lrintf(powf(saturate(x), 1 / 2.2f) * 255); };
			uint8_t *p = &px[(y * W + x) * 3]; p[0] = tm(o.x); p[1] = tm(o.y); p[2] = tm(o.z); al[y * W + x] = 1 - T; } });
		fwrite(px.data(), 1, px.size(), of); if (af) fwrite(al.data(), 4, al.size(), af); fprintf(stderr, ".");
	}
	fclose(of); if (af) fclose(af); return 0;
}
