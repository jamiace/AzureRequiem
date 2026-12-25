// kit_render.py 用：直接 include ue/Shaders/AzrSkyKit.ush，在 CPU 上沿視線積分。形狀、Emissive、AlbedoRGB 都是著色器原文；日光遮蔽、多重散射、相位照 UE VolumetricCloud 的寫法重做。
StructuredBuffer<uint> TexM; StructuredBuffer<uint> TexB; StructuredBuffer<uint> TexH; StructuredBuffer<uint> TexS; StructuredBuffer<uint> TexD; StructuredBuffer<float> E; StructuredBuffer<float> Sun; StructuredBuffer<float2> Px; StructuredBuffer<float> Far; StructuredBuffer<uint> TexG; StructuredBuffer<uint> TexT; RWStructuredBuffer<float4> Out;
int wrapi(int a, int n) { int r = a % n; return r < 0 ? r + n : r; }
float4 un8(uint a) { return float4(a & 255, (a >> 8) & 255, (a >> 16) & 255, a >> 24) / 255.0; }
struct FT2
{
	int d;      // 0＝AzrKitMap、1＝第二張（R 連片雲、G 雲海雲堆、B 小積雲）、2＝T_AzrKitHigh、3＝T_AzrFogGround（1024、沒有縮小層）
	float4 at(int o, int n, int x, int y) { int j = o + wrapi(y, n) * n + wrapi(x, n), i = 2 * j; uint a = d == 1 ? TexB[i] : d == 2 ? TexH[i] : TexM[i], b = d == 1 ? TexB[i + 1] : d == 2 ? TexH[i + 1] : TexM[i + 1]; return float4(a & 65535, a >> 16, b & 65535, b >> 16) / 65535.0; }
	float4 bil(int l, float2 u) { int n = 4096 >> l, o = 0; for (int k = 0; k < l; k++) { int m = 4096 >> k; o += m * m; } float2 p = u * n - 0.5, f = floor(p); int2 i = int2(f); f = p - f;
		return lerp(lerp(at(o, n, i.x, i.y), at(o, n, i.x + 1, i.y), f.x), lerp(at(o, n, i.x, i.y + 1), at(o, n, i.x + 1, i.y + 1), f.x), f.y); }
	float4 gnd(float2 u) { float2 p = u * 1024.0 - 0.5, f = floor(p); int2 i = int2(f); f = p - f; uint a[4]; for (int k = 0; k < 4; k++) a[k] = TexG[wrapi(i.y + (k >> 1), 1024) * 1024 + wrapi(i.x + (k & 1), 1024)]; return lerp(lerp(un8(a[0]), un8(a[1]), f.x), lerp(un8(a[2]), un8(a[3]), f.x), f.y); }
	float4 th1(int l, float2 u) { int n = 2048 >> l, o = 0; for (int k = 0; k < l; k++) { int m = 2048 >> k; o += m * m; } float2 p = u * n - 0.5, f = floor(p); int2 i = int2(f); f = p - f; float2 a[4]; for (int c = 0; c < 4; c++) { uint v = TexT[o + wrapi(i.y + (c >> 1), n) * n + wrapi(i.x + (c & 1), n)]; a[c] = float2(v & 65535, v >> 16) / 65535.0; } return float4(lerp(lerp(a[0], a[1], f.x), lerp(a[2], a[3], f.x), f.y), 1.0, 1.0); }
	float4 SampleLevel(SamplerState s, float2 u, float l) { if (d == 3) return gnd(u); if (d == 4) { l = clamp(l, 0.0, 11.0); u -= floor(u); int b = int(l); return lerp(th1(b, u), th1(min(b + 1, 11), u), l - b); } l = clamp(l, 0.0, 12.0); u -= floor(u); int a = int(l); float t = l - a; float4 r = bil(a, u); if (t > 0.01) r = lerp(r, bil(min(a + 1, 12), u), t); return r; }
};
struct FT3
{
	int d;      // 0＝形狀 128³、1＝細節 64³
	float4 at(int o, int n, int3 p) { int i = o + (wrapi(p.z, n) * n + wrapi(p.y, n)) * n + wrapi(p.x, n); return un8(d == 0 ? TexS[i] : TexD[i]); }
	float4 tri(int l, float3 u) { int N = d == 0 ? 128 : 64, n = N >> l, o = 0; for (int k = 0; k < l; k++) { int m = N >> k; o += m * m * m; } float3 p = u * n - 0.5, f = floor(p); int3 i = int3(f); f = p - f; float4 r = 0;
		for (int c = 0; c < 8; c++) { int3 q = int3(c & 1, (c >> 1) & 1, c >> 2); r += at(o, n, i + q) * ((q.x == 1 ? f.x : 1 - f.x) * (q.y == 1 ? f.y : 1 - f.y) * (q.z == 1 ? f.z : 1 - f.z)); } return r; }
	float4 SampleLevel(SamplerState s, float3 u, float l) { l = clamp(l, 0.0, d == 0 ? 7.0 : 6.0); u -= floor(u); int a = int(l); float t = l - a; float4 r = tri(a, u); if (t > 0.05) r = lerp(r, tri(min(a + 1, d == 0 ? 7 : 6), u), t); return r; }
};
#include "AzrFarPano.ush"
SamplerState S;
float HG(float g, float c) { return (1.0 - g * g) / (4.0 * AZR_PI * pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5)); }
float3 SunAt(float zM) { float f = clamp(zM / 1000.0, 0.0, 15.0); int i = min(int(f), 14); f -= i; return lerp(float3(Sun[i*3], Sun[i*3+1], Sun[i*3+2]), float3(Sun[i*3+3], Sun[i*3+4], Sun[i*3+5]), f); }

[shader("compute")][numthreads(1,1,1)]
void render(uint3 id : SV_DispatchThreadID)
{
	AzrKit K; K = (AzrKit)0; int o = 32;
	//KITSET
	K.HiTex.d = 2; K.GndTex.d = 3; K.ThTex.d = 4;
	AzrCloudParams P = (AzrCloudParams)0; for (int i = 0; i < 7; i++) P.SkyE[i] = float3(E[8+i*3], E[9+i*3], E[10+i*3]);
	P.TraceMaxKm = E[6]; P.EvolutionM = E[119]; P.MsOcclusion = 0.3; P.ApNear = float4(0, 0, 0, 1); P.SunGround = float3(E[29], E[30], E[31]);
	P.NightAmb = float3(E[100], E[101], E[102]); P.MoonCol = float3(E[103], E[104], E[105]); P.MoonDir = float3(E[106], E[107], E[108]);
	float3 cam = float3(E[1], E[0], E[2]) * 100.0, sunW = float3(E[3], E[4], E[5]);      // cam：X＝北、Y＝東；sunW 同
	float2 px = Px[id.x]; float ce = cos(px.y); float3 d = float3(ce * cos(px.x), ce * sin(px.x), sin(px.y));      // px＝方位（自北順時針）、仰角
	FT2 Map = {}, Map2 = {}; Map2.d = 1; FT3 Shape = {}, Detail = {}; Detail.d = 1; float2 w = float2(E[117], E[118]);
	float lo[3] = {K.ABaseM - 0.85 * K.AThickM - 120.0, K.BBaseM - 0.85 * K.BThickM - 120.0, 7300.0}, hi[3] = {K.ABaseM + 1.3 * K.AThickM + 2100.0, K.BBaseM + 1.3 * K.BThickM + 120.0, 13600.0}; bool on[3] = {K.ACov > 0.0, K.BCov > 0.0, K.CAmt > 0.0};
	if (K.Under > 0.0 || K.Haze > 0.0 || K.City > 0.0) { lo[0] = min(lo[0], K.Round > 0.0 ? 15.0 : AzrKit_UnderLo(E[2]) - 10.0); on[0] = true; }
	if (E[2] < K.ABaseM) hi[0] -= AzrKit_LiftK(K) > 0.0 ? 280.0 : 1980.0; if (K.UCov > 0.0) { if (!on[0]) { lo[0] = 1e9; hi[0] = -1e9; } on[0] = true; lo[0] = min(lo[0], K.UBaseM - 200.0); hi[0] = max(hi[0], K.UBaseM + 1.1 * K.UThickM + 120.0); }
	if (K.Fog > 0.0) { if (!on[0]) { lo[0] = 1e9; hi[0] = -1e9; } on[0] = true; lo[0] = min(lo[0], K.FogTopM - 570.0); hi[0] = max(hi[0], K.FogTopM + 410.0); }
	if (K.Front > 0.0) { if (!on[0]) { lo[0] = 1e9; hi[0] = -1e9; } on[0] = true; lo[0] = min(lo[0], AZR_FRONT_LO); hi[0] = max(hi[0], AZR_FRONT_HI + 750.0); }
	if (K.Rain > 0.0) { if (!on[0]) { lo[0] = 1e9; hi[0] = K.ABaseM; } on[0] = true; lo[0] = min(lo[0], 1.0); }
	bool hf = K.Far > 0.0 && K.Round > 0.0 && K.CAmt > 0.0; if (hf) lo[2] = 15.0;      // 高空雲壓到海平線：90 km 外任何高度都可能有
	float maxM = min(E[6] * 1000.0, Far[id.x]), t = 20.0 + 60.0 * frac(sin(id.x * 12.9898) * 43758.5453), TT[1] = {1.0}, dm = 0.0, dw = 0.0, q = E[7]; float3 L = 0.0, Ls = 0.0; const float mo = E[120] > 0.0 ? E[120] : 0.3; const float sg[3] = {1.0, mo, mo * mo * mo}, sc[3] = {1.0, 0.6, 0.216}, se[3] = {1.0, 0.5, 0.125};      // 遮蔽＝CloudRealMsOcclusion（晴天預設 0.85，不是總表的 0.3）
	float cs = dot(d, sunW), jit = frac(sin(id.x * 78.233) * 9631.77);
	AzrKit_FarReset(E[121] > 0.0); float ueDt = 0.0;      // 有給 shot["ue_march"] 就照 Unreal 的走法：整條視線平分、空白處一次跳幾步、每像素每格起點不同（motion_check.py 用）
	if (E[121] > 0.0)
	{
		float R2 = 12720000.0, h = cam.z * 0.01, a0 = 0.0, a1 = maxM, disc = d.z * d.z - 4.0 / R2 * (h - E[125]);
		if (h > E[125]) { if (d.z >= 0.0 || disc < 0.0) a1 = 0.0; else { a0 = (-d.z - sqrt(disc)) * R2 * 0.5; } }
		else a1 = min(a1, (-d.z + sqrt(max(disc, 0.0))) * R2 * 0.5);
		float db = d.z * d.z - 4.0 / R2 * (h - E[124]); if (d.z < 0.0 && db > 0.0) a1 = min(a1, (-d.z - sqrt(db)) * R2 * 0.5);
		float ln = max(a1 - a0, 1.0), n = max(16.0, floor(E[121] * saturate(ln / (E[122] * 1000.0)))); ueDt = ln / n; maxM = a1;
		uint pi = id.x * 4 + uint(E[128]); float2 pq = float2(pi % uint(E[127]), pi / uint(E[127])) + 5.588238 * E[126]; float jn = frac(52.9829189 * frac(dot(pq, float2(0.06711056, 0.00583715))));
		t = a0 + jn * ueDt;
	}
	const float2 fr = float2(E[130], E[131]) * 1000.0; const float side = E[132];      // 遠景圖小樣：side 1＝只算近處（追到 fr.x，淡出照 AzrFar_W）、2＝只算遠處（從 fr.x 淡入）
	if (side == 1.0) maxM = min(maxM, fr.x); if (side == 2.0) t = max(t, fr.x + (ueDt > 0.0 ? frac(t / ueDt) * ueDt : t));
	if (side == 3.0)      // 遠景圖：跑 ue/Shaders/AzrFarPano.ush 原文；日光照度用平均高度那一點的（引擎由天空球材質查）
	{
		AzrFarOut fo = AzrFar_March(P, K, cam, d, w, Map, Map2, S, Shape, S, Detail, S, sunW, E[109], maxM, float4(0.6, mo, 0.5, 0.4), float2(0.8, -0.2), E[110] > 0.0 ? float2(E[110] * 1000.0, E[111]) : float2(20000.0, 7.0), frac(sin(id.x * 12.9898 + E[133]) * 43758.5453), E[134] > 0.0 ? E[134] : 1.0, 1.0);
		float fd = fo.D / max(1.0 - fo.T, 1e-5), fz = cam.z * 0.01 + d.z * fd + fd * fd / 12720000.0;
		Out[id.x * 2] = float4(fo.Le * EXTK, fo.T); Out[id.x * 2 + 1] = float4(fo.Ls * SunAt(fz), fo.T < 0.9999 ? fd : 0.0); return;
	}
	for (int it = 0; it < (E[121] > 0.0 ? 60000 : 1600) && t < maxM && TT[0] >= E[129]; it++)
	{
		float z = cam.z * 0.01 + d.z * t, sea = z + t * t / 12720000.0; if (K.Round > 0.0) z = sea; bool in0 = false, hiL = false; float nx = 1e9;
		for (int k = 0; k < 3; k++) if (on[k]) { if (z >= lo[k] && z <= hi[k] && !(k == 2 && hf && z < 7300.0 && t < 88000.0)) { in0 = true; hiL = k == 2; } else if (d.z != 0.0) { float a = ((d.z > 0.0 ? lo[k] : hi[k]) - z) / d.z; if (a > 0.0) nx = min(nx, a); } }
		if (sea < 0.0) break;
		if (!in0 && ueDt > 0.0) { t += ueDt * E[123]; continue; }
		if (!in0 && K.Round > 0.0) { if (d.z >= 0.0 && z > max(hi[0], max(hi[1], hi[2]))) break; t += 150.0 + 0.01 * t; continue; }
		if (!in0) { if (nx > 1e8) break; t += nx + 1.0; continue; }
		float dt = hiL ? clamp(8.0 / max(abs(d.z), 0.02), 40.0, 400.0) : clamp(70.0 * q * (1.0 + t / 14000.0), 40.0 * q, 700.0 * q);
		if (ueDt > 0.0) dt = ueDt; float3 rel = d * ((t + (ueDt > 0.0 ? 0.0 : jit * dt)) * 100.0), cd = AzrKit_CD(K, rel, cam, w, Map, Map2, S);
		if (cd.x <= 0.0) { t += dt * (ueDt > 0.0 ? E[123] : hiL ? 1.0 : 1.7); continue; }
		AzrCloudUEOut O = AzrKit_Media(P, K, rel, cam, w, cd, Map, Map2, S, Shape, S, Detail, S, 0.0, sunW, E[109]);
		if (side > 0.0) { float fw = AzrFar_W(t, d.z); if (side == 1.0) fw = 1.0 - fw; O.Extinction *= fw; O.Emissive *= fw; }
		float ex = O.Extinction * EXTK;
		if (ex > 1e-8)
		{
			float od = 0.0; bool lit = dot(O.AlbedoRGB, float3(1, 1, 1)) > 0.0 && sunW.z > -0.06;      // 太陽剛下山時高空還照得到，低處有沒有光看 SunAt（已算地球擋住）
			if (lit)
			{
				float len = min(20000.0, sunW.z > 0.0 ? max(hi[0] > z && on[0] ? hi[0] - z : 0.0, on[1] ? hi[1] - z : 0.0) / max(sunW.z, 0.02) + 300.0 : 20000.0); int n = 7; if (E[110] > 0.0) { len = E[110] * 1000.0; n = int(E[111] + 0.5); }      // 有給就照 Unreal 的日光遮蔽取樣：距離、取樣數
				
				for (int j = 0; j < n; j++) { float a = float(j) / n, b = float(j + 1) / n, s0 = len * a * a, s1 = len * b * b; float3 r2 = rel + sunW * ((s0 + s1) * 50.0); float3 c2 = AzrKit_CD(K, r2, cam, w, Map, Map2, S, 1.0); if (c2.x > 1.5e-5) od += AzrKit_Media(P, K, r2, cam, w, c2, Map, Map2, S, Shape, S, Detail, S, max((s0 + s1) * 0.5, 1.0), sunW, 0.0).Extinction * EXTK * (s1 - s0); }
			}
			float3 sl = lit ? SunAt(z) : float3(0, 0, 0); float tr0 = 1.0;
			for (int m = 0; m < 3; m++)
			{
				float x = ex * sg[m], tr = exp(-x * dt), I = (1.0 - tr) / x * TT[0], ph = lerp(HG(0.8 * se[m], cs), HG(-0.2 * se[m], cs), 0.4);
				Ls += sl * O.AlbedoRGB * (ex * sc[m] * ph * exp(-od * sg[m]) * I); if (m == 0) { L += O.Emissive * EXTK * I; dm += t * (1.0 - tr) * TT[0]; dw += (1.0 - tr) * TT[0]; tr0 = tr; } 
			}
			TT[0] *= tr0;      // 往鏡頭的透射三階共用一條（VolumetricCloud.usf），用真的消光
		}
		t += dt;
	}
	Out[id.x * 2] = float4(L, TT[0]); Out[id.x * 2 + 1] = float4(Ls, dw > 0.0 ? dm / dw : 0.0);
}
