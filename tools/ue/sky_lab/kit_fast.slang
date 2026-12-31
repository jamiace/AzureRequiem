
StructuredBuffer<uint> TexM; StructuredBuffer<uint> TexS; StructuredBuffer<uint> TexD; StructuredBuffer<float> E; StructuredBuffer<float2> Px; RWStructuredBuffer<float4> Out;
static int cM = 0, cV = 0;
int wrapi(int a, int n) { int r = a % n; return r < 0 ? r + n : r; }
float4 un8(uint a) { return float4(a & 255, (a >> 8) & 255, (a >> 16) & 255, a >> 24) / 255.0; }
struct FT2
{
	int d;      // 0＝AzrKitMap、1＝第二張（R 連片雲、G 雲海雲堆、B 小積雲）、2＝T_AzrKitHigh、3＝T_AzrFogGround（1024、沒有縮小層）
	float4 at(int o, int n, int x, int y) { int j = o + wrapi(y, n) * n + wrapi(x, n), i = 2 * j; uint a = TexM[i], b = TexM[i + 1]; return float4(a & 65535, a >> 16, b & 65535, b >> 16) / 65535.0; }
	float4 bil(int l, float2 u) { int n = 4096 >> l, o = 0; for (int k = 0; k < l; k++) { int m = 4096 >> k; o += m * m; } float2 p = u * n - 0.5, f = floor(p); int2 i = int2(f); f = p - f;
		return lerp(lerp(at(o, n, i.x, i.y), at(o, n, i.x + 1, i.y), f.x), lerp(at(o, n, i.x, i.y + 1), at(o, n, i.x + 1, i.y + 1), f.x), f.y); }
	
	float4 Load(int3 p) { return 0; }
	float4 SampleLevel(SamplerState s, float2 u, float l) { cM++; l = clamp(l, 0.0, 12.0); u -= floor(u); int a = int(l); float t = l - a; float4 r = bil(a, u); if (t > 0.01) r = lerp(r, bil(min(a + 1, 12), u), t); return r; }
};
struct FT3
{
	int d;      // 0＝形狀 128³、1＝細節 64³
	float4 at(int o, int n, int3 p) { int i = o + (wrapi(p.z, n) * n + wrapi(p.y, n)) * n + wrapi(p.x, n); return un8(d == 0 ? TexS[i] : TexD[i]); }
	float4 tri(int l, float3 u) { int N = d == 0 ? 128 : 64, n = N >> l, o = 0; for (int k = 0; k < l; k++) { int m = N >> k; o += m * m * m; } float3 p = u * n - 0.5, f = floor(p); int3 i = int3(f); f = p - f; float4 r = 0;
		for (int c = 0; c < 8; c++) { int3 q = int3(c & 1, (c >> 1) & 1, c >> 2); r += at(o, n, i + q) * ((q.x == 1 ? f.x : 1 - f.x) * (q.y == 1 ? f.y : 1 - f.y) * (q.z == 1 ? f.z : 1 - f.z)); } return r; }
	float4 SampleLevel(SamplerState s, float3 u, float l) { cV++; l = clamp(l, 0.0, d == 0 ? 7.0 : 6.0); u -= floor(u); int a = int(l); float t = l - a; float4 r = tri(a, u); if (t > 0.05) r = lerp(r, tri(min(a + 1, d == 0 ? 7 : 6), u), t); return r; }
};

#include "K.ush"
SamplerState S;
float HG(float g, float c) { return (1.0 - g * g) / (4.0 * AZR_PI * pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5)); }
static AzrKit K; static AzrCloudParams P; static FT2 Map; static FT3 Shape, Detail; static float3 cam, sunW;
AzrCloudUEOut Med(float3 rel, float sh) { float3 cd = AzrKit_CD(K, rel, cam, float2(0, 0), Map, S); return AzrKit_Media(P, K, rel, cam, float2(0, 0), cd, Map, S, Shape, S, Detail, S, sh, sunW, 0.0); }
float TauRef(float3 rel) { float e = 0.0, D = 50000.0, p = 0.0; for (int i = 1; i <= 10; i++) { float n = i / 10.0; n *= n; float h = D * (p + (n - p) * 0.5); e += Med(rel + sunW * (h * 100.0), h * 100.0).Extinction * D * (n - p); p = n; } return e; }
static float3 sAlb = 0.0, sEm = 0.0;
#include "F.ush"
[shader("compute")][numthreads(1,1,1)]
void go(uint3 id : SV_DispatchThreadID)
{
	K = (AzrKit)0; //KITSET
	P = (AzrCloudParams)0; for (int i = 0; i < 7; i++) P.SkyE[i] = float3(E[8+i*3], E[9+i*3], E[10+i*3]);
	P.TraceMaxKm = 150.0; P.MsOcclusion = 0.3; P.ApNear = float4(0, 0, 0, 1); P.SunGround = float3(E[29], E[30], E[31]);
	Map = {}; Shape = {}; Detail = {}; Detail.d = 1; cam = float3(E[1], E[0], E[2]) * 100.0; sunW = float3(E[3], E[4], E[5]);
	float2 px = Px[id.x]; float ce = cos(px.y); float3 d = float3(ce * cos(px.x), ce * sin(px.x), sin(px.y));
	float cs = dot(d, sunW), z0 = cam.z * 0.01, B0 = 738.0, T0 = 3755.0, ta = 0.0, tb = 150000.0; if (d.z != 0.0) { float a = (B0 - z0) / d.z, b = (T0 - z0) / d.z; ta = max(min(a, b), 0.0); tb = min(max(a, b), tb); } if (d.z < 0.0) tb = min(tb, -z0 / d.z);
	float ph[3]; float3 Ls = 0.0; float TT = 1.0; int n0 = 0, n1 = 0, n2 = 0, mL = 0, vL = 0; float jit = frac(52.9829189 * frac(dot(float2(id.x % 4096, id.x / 4096) + E[40], float2(0.06711056, 0.00583715)))); 
	const float ph0 = lerp(HG(0.8, cs), HG(-0.2, cs), 0.4), ph1 = lerp(1.0 / (4.0 * AZR_PI), ph0, 0.5);
	if (tb > ta) {
	if (E[41] < 0.5)
	{
		float L = tb - ta; int N = max(int(1007 * saturate(L / 4000.0)), 1); float dt = L / N;
		for (int i = 0; i < N && TT > 0.005; i++) { float t = ta + (i + jit) * dt; float3 rel = d * (t * 100.0), cd = AzrKit_CD(K, rel, cam, float2(0, 0), Map, S); n0++;
			if (cd.x <= 0.0) { i += 1; continue; } if (cd.x <= 1.5e-5) continue; n1++;
			AzrCloudUEOut O = AzrKit_Media(P, K, rel, cam, float2(0, 0), cd, Map, S, Shape, S, Detail, S, 0.0, sunW, 0.0); if (O.Extinction <= 0.0) continue; n2++;
			int m0 = cM, v0 = cV; float tau = TauRef(rel); mL += cM - m0; vL += cV - v0; float3 sun = AzrKit_SunAt(P, K, sunW, z0 + d.z * t) * E[42]; float x = O.Extinction * dt, a = 1.0 - exp(-x), k2 = 0.6 * (1.0 - exp(-x * 0.3)) / (0.3 * max(a, 1e-6));
			float3 J = sun * O.AlbedoRGB * (ph0 * exp(-tau) + k2 * ph1 * exp(-0.3 * tau)); Ls += TT * a * (J + O.Emissive / O.Extinction); TT *= 1.0 - a; }
	}
	else Fast(d, ta, tb, jit, ph0, ph1, Ls, TT, n0, n1, n2, mL, vL);
	}
	Out[id.x * 3] = float4(Ls, TT); Out[id.x * 3 + 1] = float4(n0, n1, n2, 0); Out[id.x * 3 + 2] = float4(cM - mL, cV - vL, mL, vL);
}
