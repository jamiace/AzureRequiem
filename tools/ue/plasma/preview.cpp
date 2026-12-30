// 不開 Unreal，直接用 ue/Shaders/AzrPlasma.ush 在處理器上畫暴君的電漿匿蹤，看形狀和三段時間。顏色沒有經過 Unreal 的調色，只看形狀
//   g++ -O2 -fopenmp -I<repo>/ue/Shaders preview.cpp -o preview；./preview <tri.bin（浮點 3×3 個一片，機體座標）> <圖.rg8> <雜訊.rg8> <輸出.ppm> 寬 高 視角 距離 方位 仰角 On Front Burn Gone T 背景(0 藍天 1 白雲 2 黃昏) 光暈
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>
struct float2 { float x, y; float2(float a = 0, float b = 0) : x(a), y(b) {} };
struct float3 { float x, y, z; float3(float a = 0, float b = 0, float c = 0) : x(a), y(b), z(c) {} };
struct float4 { float x, y, z, w; float4(float3 a, float b) : x(a.x), y(a.y), z(a.z), w(b) {} float4(float a, float b, float c, float d) : x(a), y(b), z(c), w(d) {} };
static float3 operator+(float3 a, float3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static float3 operator-(float3 a, float3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static float3 operator*(float3 a, float b) { return {a.x * b, a.y * b, a.z * b}; }
static float3& operator+=(float3& a, float3 b) { a = a + b; return a; }
static float dot(float3 a, float3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static float3 cross(float3 a, float3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static float3 norm(float3 a) { return a * (1 / std::sqrt(dot(a, a))); }
static float min(float a, float b) { return a < b ? a : b; }
static float max(float a, float b) { return a > b ? a : b; }
static float clamp(float a, float b, float c) { return min(max(a, b), c); }
static float saturate(float a) { return clamp(a, 0, 1); }
static float smoothstep(float a, float b, float x) { x = saturate((x - a) / (b - a)); return x * x * (3 - 2 * x); }
static float lerp(float a, float b, float t) { return a + (b - a) * t; }
static float3 lerp(float3 a, float3 b, float t) { return a + (b - a) * t; }
static float step(float a, float x) { return x >= a ? 1.f : 0.f; }
static float4 operator*(float4 a, float b) { return {a.x * b, a.y * b, a.z * b, a.w * b}; }
static float4 operator+(float4 a, float4 b) { return {a.x + b.x, a.y + b.y, a.z + b.z, a.w + b.w}; }
static float fmod(float a, float b) { return std::fmod(a, b); }
static float atan2(float a, float b) { return std::atan2(a, b); }
static float frac(float a) { return a - std::floor(a); }
static float abs(float a) { return std::fabs(a); }
static float abs(double a) { return float(std::fabs(a)); }
using std::sin; using std::cos; using std::sqrt; using std::exp; using std::floor; using std::pow;
static std::vector<unsigned char> Map, Noi; static long Reads = 0;
#pragma omp threadprivate(Reads)
static float2 Tri(const std::vector<unsigned char>& V, int X, int Y, int Z, float3 u, bool wrap)
{
	Reads++; const float p[3] = {u.x * X - .5f, u.y * Y - .5f, u.z * Z - .5f}; const int N[3] = {X, Y, Z}; int a[3], b[3]; float f[3];
	for (int k = 0; k < 3; k++) { const float q = std::floor(p[k]); f[k] = p[k] - q; a[k] = int(q); b[k] = a[k] + 1; if (wrap) { a[k] = ((a[k] % N[k]) + N[k]) % N[k]; b[k] = ((b[k] % N[k]) + N[k]) % N[k]; } else { a[k] = std::clamp(a[k], 0, N[k] - 1); b[k] = std::clamp(b[k], 0, N[k] - 1); } }
	float o[2]; for (int c = 0; c < 2; c++) { auto at = [&](int x, int y, int z) { return V[(size_t(z) * Y + y) * X * 2 + x * 2 + c] / 255.f; }; auto l = [&](int y, int z) { return lerp(at(a[0], y, z), at(b[0], y, z), f[0]); }; o[c] = lerp(lerp(l(a[1], a[2]), l(b[1], a[2]), f[1]), lerp(l(a[1], b[2]), l(b[1], b[2]), f[1]), f[2]); } return {o[0], o[1]};
}
#define AZRPL_ARGS
#define AZRPL_PASS
#define AZRPL_MAP(U) Tri(Map, 160, 64, 48, U, false)
#define AZRPL_NOI(U) Tri(Noi, 32, 32, 32, U, true)
#define AZRPL_FOOT(P, Px) Px
#include "AzrPlasma.ush"
static std::vector<unsigned char> Load(const char* p) { FILE* f = fopen(p, "rb"); if (!f) { perror(p); exit(1); } fseek(f, 0, 2); std::vector<unsigned char> v(ftell(f)); rewind(f); if (fread(v.data(), 1, v.size(), f) != v.size()) exit(1); fclose(f); return v; }
int main(int n, char** v)
{
	const auto raw = Load(v[1]); const float* tri = reinterpret_cast<const float*>(raw.data()); const size_t NT = raw.size() / 36; Map = Load(v[2]); Noi = Load(v[3]);
	const int W = atoi(v[5]), H = atoi(v[6]); const float Fov = atof(v[7]) * M_PI / 180, D = atof(v[8]), Az = atof(v[9]) * M_PI / 180, El = atof(v[10]) * M_PI / 180; const AzrPlasma S0{float(atof(v[11])), float(atof(v[12])), float(atof(v[13])), float(atof(v[14])), float(atof(v[15])), 0}; const int Bg = atoi(v[16]); const float Halo = n > 17 ? atof(v[17]) : 0;
	const float3 At(-1.5, 0, 0), Dir(-cosf(Az) * cosf(El), sinf(Az) * cosf(El), sinf(El)), Eye = At + Dir * D, F = norm(At - Eye), R = norm(cross(float3(0, 0, 1), F)), U = cross(F, R); const float K = H / 2.f / tanf(Fov / 2), Px = D / K;
	AzrPlasma S = S0; S.Wide = max(Px * .7f - .1f, 0); S.Gain = 10; S.Cover = .9f; S.Mode = n > 18 ? atof(v[18]) : 1; S.BendY = n > 19 ? atof(v[19]) : 0; S.BendZ = 0; const bool Off = S.Mode < .5f;
	std::vector<float> Z(W * H, 1e9f); std::vector<float3> Nr(W * H);
	for (size_t i = 0; i < NT; i++)
	{
		float3 p[3]; float sx[3], sy[3], sz[3]; bool ok = true; for (int k = 0; k < 3; k++) { p[k] = {tri[i * 9 + k * 3], tri[i * 9 + k * 3 + 1], tri[i * 9 + k * 3 + 2]}; const float3 q = p[k] - Eye; sz[k] = dot(q, F); ok &= sz[k] > .2f; sx[k] = W / 2.f + K * dot(q, R) / sz[k]; sy[k] = H / 2.f - K * dot(q, U) / sz[k]; } if (!ok) continue;
		const float ar = (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0]); if (fabsf(ar) < 1e-9) continue; const float3 nn = norm(cross(p[1] - p[0], p[2] - p[0]) + float3(1e-9, 0, 0));
		for (int y = std::max(0, int(std::min({sy[0], sy[1], sy[2]}))); y <= std::min(H - 1, int(std::max({sy[0], sy[1], sy[2]}))); y++) for (int x = std::max(0, int(std::min({sx[0], sx[1], sx[2]}))); x <= std::min(W - 1, int(std::max({sx[0], sx[1], sx[2]}))); x++)
		{ const float a = ((sx[1] - x - .5f) * (sy[2] - y - .5f) - (sx[2] - x - .5f) * (sy[1] - y - .5f)) / ar, b = ((sx[2] - x - .5f) * (sy[0] - y - .5f) - (sx[0] - x - .5f) * (sy[2] - y - .5f)) / ar, c = 1 - a - b; if (a < 0 || b < 0 || c < 0) continue; const float z = 1 / (a / sz[0] + b / sz[1] + c / sz[2]); if (z < Z[y * W + x]) { Z[y * W + x] = z; Nr[y * W + x] = nn; } }
	}
	std::vector<unsigned char> O(W * H * 3); long All = 0, Hit = 0; const float3 Sun = norm(float3(.4f, .6f, .7f));
#pragma omp parallel for reduction(+ : All, Hit) schedule(dynamic, 8)
	for (int y = 0; y < H; y++) for (int x = 0; x < W; x++)
	{
		const float3 rd = norm(F * K + R * (x + .5f - W / 2.f) + U * (H / 2.f - y - .5f)); const float h = y / float(H); float3 b = Bg == 0 ? lerp(float3(.09, .22, .50), float3(.30, .48, .72), h) : Bg == 1 ? lerp(float3(.75, .80, .88), float3(.92, .93, .95), h) : lerp(float3(.05, .06, .14), float3(.55, .25, .10), h);
		float zz = Z[y * W + x], tm = 1e9; if (zz < 1e8) { float3 nn = Nr[y * W + x]; if (dot(nn, rd) > 0) nn = nn * -1; const float l = .12f + .5f * max(dot(nn, Sun), 0) + .12f * nn.z; b = float3(.20, .22, .25) * (l * 1.6f); tm = zz / dot(rd, F); }
		Reads = 0; const float4 g = Off ? float4(0, 0, 0, 0) : AzrPl_Box(Eye, rd, tm, Px, 1, 9 + Px * 5, Halo, frac(52.9829189f * frac(.06711056f * x + .00583715f * y)), S); if (Reads) { All += Reads; Hit++; } const float3 c = b * (1 - g.w) + float3(g.x, g.y, g.z) * .32f;      // .32：對過遊戲裡的亮度
		const float q[3] = {c.x, c.y, c.z}; for (int k = 0; k < 3; k++) { float e = q[k] < .8f ? q[k] : .8f + .2f * (1 - expf(-(q[k] - .8f) / .5f)); e = e <= .0031308f ? e * 12.92f : 1.055f * powf(e, 1 / 2.4f) - .055f; O[(y * W + x) * 3 + k] = (unsigned char)(saturate(e) * 255 + .5f); }
	}
	FILE* f = fopen(v[4], "wb"); fprintf(f, "P6\n%d %d\n255\n", W, H); fwrite(O.data(), 1, O.size(), f); fclose(f); printf("方塊裡 %ld 點，平均每點讀圖 %.1f 次\n", Hit, Hit ? double(All) / Hit : 0);
}
