// 預覽用：把貼圖換成緩衝區，在 CPU 上直接跑 ue/Shaders/AzrMobile.ush（見 preview.py）
StructuredBuffer<uint> TexMap, TexNoise;
StructuredBuffer<float> E, Isl, ShoreTx;      // Isl：每格 7 個（高度、法線、顏色）；最後兩個數＝格距、格數放在 E[64..]
StructuredBuffer<float2> Px;
RWStructuredBuffer<float4> Out;
float4 U8(uint v) { return float4(v & 255, (v >> 8) & 255, (v >> 16) & 255, v >> 24) / 255.0; }
struct FT2
{
	int id;
	float4 L(int l, float2 u)
	{
		int n = 2048, o = 0; for (int i = 0; i < l; i++) { o += n * n; n >>= 1; }
		float2 p = u * n - 0.5, f = frac(p); int2 a = int2(floor(p)), b = (a + 1) & (n - 1); a &= n - 1;
		return lerp(lerp(U8(TexMap[o + a.y * n + a.x]), U8(TexMap[o + a.y * n + b.x]), f.x), lerp(U8(TexMap[o + b.y * n + a.x]), U8(TexMap[o + b.y * n + b.x]), f.x), f.y);
	}
	float4 SampleLevel(int S, float2 u, float lod)
	{
		if (id == 1)      // 岸邊距離場
		{
			int m = int(E[68]); float2 q = clamp(u * m - 0.5, 0.0, m - 1.001), g = frac(q); int2 c = int2(q); float4 r = 0;
			for (int k = 0; k < 4; k++) { int o = ((c.y + k / 2) * m + c.x + k % 2) * 4; r += float4(ShoreTx[o], ShoreTx[o + 1], ShoreTx[o + 2], ShoreTx[o + 3]) * (k % 2 ? g.x : 1 - g.x) * (k / 2 ? g.y : 1 - g.y); } return r;
		}
		lod = clamp(lod, 0.0, 11.0); int l = int(lod); float4 a = L(l, u); return lod > l ? lerp(a, L(min(l + 1, 11), u), lod - l) : a;
	}
};
struct FT3
{
	int id;
	float4 L(int l, float3 u)
	{
		int n = 64, o = 0; for (int i = 0; i < l; i++) { o += n * n * n; n >>= 1; }
		float3 p = u * n - 0.5, f = frac(p); int3 a = int3(floor(p)), b = (a + 1) & (n - 1); a &= n - 1; float4 r = 0;
		for (int k = 0; k < 8; k++) { bool3 c = bool3((k & 1) != 0, (k & 2) != 0, (k & 4) != 0); int3 i = int3(c.x ? b.x : a.x, c.y ? b.y : a.y, c.z ? b.z : a.z); r += U8(TexNoise[o + (i.z * n + i.y) * n + i.x]) * (c.x ? f.x : 1 - f.x) * (c.y ? f.y : 1 - f.y) * (c.z ? f.z : 1 - f.z); }
		return r;
	}
	float4 SampleLevel(int S, float3 u, float lod) { lod = clamp(lod, 0.0, 6.0); int l = int(lod); float4 a = L(l, u); return lod > l ? lerp(a, L(min(l + 1, 6), u), lod - l) : a; }
};
#include "AzrMobile.ush"
// 島：E[64]、E[65]＝左下角（北、東，公尺），E[66]＝格距，E[67]＝每邊幾點
float IslAt(float2 p, int k)
{
	int n = int(E[67]); float2 q = (p - float2(E[64], E[65])) / E[66]; if (min(q.x, q.y) < 0 || max(q.x, q.y) >= n - 1.001) return k == 0 ? -300.0 : 0.0;
	int2 c = int2(q); float2 g = q - c; int o = (c.y * n + c.x) * 7 + k; return lerp(lerp(Isl[o], Isl[o + 7], g.x), lerp(Isl[o + n * 7], Isl[o + n * 7 + 7], g.x), g.y);
}
float IslHit(float3 cam, float3 d)
{
	float2 a = (float2(E[64], E[65]) - cam.xy) / d.xy, b = a + E[66] * (E[67] - 1) / d.xy; float t0 = max(max(min(a.x, b.x), min(a.y, b.y)), 1.0), t1 = min(max(a.x, b.x), max(a.y, b.y)); if (t1 <= t0) return -1;
	float t = t0, p = t0;
	for (int i = 0; i < 900 && t < t1; i++)
	{
		float3 q = cam + d * t; q.z += t * t / 12720000.0; float h = q.z - IslAt(q.xy, 0); if (q.z < 0) return -1;
		if (h < 0) { for (int j = 0; j < 12; j++) { float m = 0.5 * (p + t); float3 r = cam + d * m; r.z += m * m / 12720000.0; if (r.z < IslAt(r.xy, 0)) t = m; else p = m; } return t; }
		p = t; t += max(h * 0.35, 6.0 + t * 0.0006);
	}
	return -1;
}
float4 V(int i) { return float4(E[i * 4], E[i * 4 + 1], E[i * 4 + 2], E[i * 4 + 3]); }
[shader("compute")][numthreads(1, 1, 1)] void render(uint3 id : SV_DispatchThreadID)
{
	AzrM K = AzrM_Unpack(V(0), V(1), V(2), V(3), V(4), V(5), V(6), V(7), V(8), V(9), V(10), V(11));
	FT2 Map, Sh; Map.id = 0; Sh.id = 1; FT3 N; N.id = 0; float2 q = Px[id.x];
	float4 c = V(12), f = V(13), r = V(14), u = V(15);
	float3 d = normalize(f.xyz + r.xyz * (q.x - r.w) * c.w + u.xyz * (u.w - q.y) * c.w);
	float t = E[67] > 1 ? IslHit(c.xyz, d) : -1.0;
	if (t > 0) { float3 w = c.xyz + d * t; w.z += t * t / 12720000.0; Out[id.x] = float4(AzrM_IslandPixel(K, Map, N, Sh, 0, c.xyz, d, w, normalize(float3(IslAt(w.xy, 1), IslAt(w.xy, 2), IslAt(w.xy, 3))), float3(IslAt(w.xy, 4), IslAt(w.xy, 5), IslAt(w.xy, 6)), floor(q)), 1.0); return; }
	Out[id.x] = float4(AzrM_SkyPixel(K, Map, N, Sh, 0, c.xyz, d, floor(q), c.w), 1.0);
}
