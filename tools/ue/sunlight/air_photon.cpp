#define main old_main
#include "render.cpp"
#undef main
#include <random>
#include <array>
// 量雲底下的空氣真正收到幾成太陽光：直接照到的、被雲（和海）打散後從四面八方來的，分開記。沒有雲擋、只算直射＝1。light.py 的 litdiff 就是照這個來的。
// 編譯：clang++ -w -DAZR_VOL -pthread -std=c++17 -O3 -march=native -ffast-math -I../../../ue/Shaders -I../../../ue/Source air_photon.cpp -o air_photon
// 用法：air_photon <往太陽的方向 東 北 上> <幾顆光子> <雲的資料夾>
// 方向給 0 0 0＝改量天空：光從整個天空均勻照下來，沒有雲＝1（AzrCloudPass.usf LitCS 的 .12 就是照這個配的）
// 光子從雲頂照太陽方向往下打，雲不吸光、每次散射 85% 往前（同 sea_photon.cpp），海反 6%。經過每個高度時記「幾顆 ÷ 斜率」＝那個高度的空氣四面八方收到的光
int main(int c, char** v)
{
	std::string a = v[5]; VS.load(a + "/S.u8", 2048, 64, 1); VV.loadV(a); SH.load(a + "/shape.u8", 128);
	const float3 L((float)atof(v[1]), (float)atof(v[2]), (float)atof(v[3])); const long M = atol(v[4]);
	const int N = 1024, Z = 64, K = 8; const float D = AZRV_L / N, H = AZRV_H / Z, W = N * D, Z1 = AZRV_Z0 + AZRV_H, g = .85f, LV[K] = {1.f, 350.f, 699.f, 1400.f, 2100.f, 2800.f, 3500.f, 4900.f};
	std::vector<float> E((size_t)N * N * Z);
	tx::par(N, [&](int y) { for (int x = 0; x < N; x++) for (int z = 0; z < Z; z++) { auto m = F3((x + .5f) * D, (y + .5f) * D, AZRV_Z0 + (z + .5f) * H); float d = AzrVol_Dist(m, 85.f, 0), e = 0; if (d > -90) { auto q = AzrVol_FineP(m, d, 85.f, 0); e = AzrVol_Ext(q.x, 85.f, m.z, AzrVol_Den(m, 85.f, 0), q.y); } E[((size_t)y * N + x) * Z + z] = e; } });
	float mx = 0; for (float e : E) mx = std::max(mx, e);
	std::vector<std::array<double, 2 * K>> T(64); tx::par(64, [&](int t) {
		T[t].fill(0); std::mt19937 r(t + 1); std::uniform_real_distribution<float> U(0, 1);
		for (long i = 0; i < M / 64; i++)
		{
			float x = U(r) * W, y = U(r) * W, z = Z1, dx = -L.x, dy = -L.y, dz = -L.z, w = 1; bool sc = false; if (L.z == 0) { const float u = U(r), p = 6.2832f * U(r); dz = -sqrt(1 - u); dx = sqrt(u) * cos(p); dy = sqrt(u) * sin(p); }
			for (int k = 0; k < 400000; k++)
			{
				const bool in = z > AZRV_Z0 || (z == AZRV_Z0 && dz > 0); float s = in ? -log(1 - U(r)) / mx : 1e9f, z0 = z;      // 雲層外直接走到雲底或海面
				float e = z + dz * s; if (in) { if (e < AZRV_Z0) { s = (AZRV_Z0 - z) / dz; e = AZRV_Z0; } } else if (dz < 0) { s = -z / dz; e = 0; } else { s = (AZRV_Z0 - z) / dz; e = AZRV_Z0; }
				for (int j = 0; j < K; j++) if ((z0 - LV[j]) * (e - LV[j]) < 0) T[t][(sc ? K : 0) + j] += w / std::max(std::abs(dz), .01f);
				x += dx * s; y += dy * s; z = e; if (z >= Z1) break;
				if (z <= 0) { w *= .06f; if (U(r) > .2f) break; w *= 5; float u = U(r), p = 6.2832f * U(r); dz = sqrt(1 - u); dx = sqrt(u) * cos(p); dy = sqrt(u) * sin(p); sc = true; z = 0.01f; continue; }
				if (z == AZRV_Z0) { if (dz < 0) z = AZRV_Z0 - .01f; continue; }
				const int ix = int(floor(x / D)) & (N - 1), iy = int(floor(y / D)) & (N - 1), iz = std::min(Z - 1, int((z - AZRV_Z0) / H)); if (U(r) * mx > E[((size_t)iy * N + ix) * Z + iz]) continue;
				sc = true; const float q = (1 - g * g) / (1 - g + 2 * g * U(r)), ct = (1 + g * g - q * q) / (2 * g), st = sqrt(std::max(0.f, 1 - ct * ct)), p = 6.2832f * U(r), a1 = dx, b1 = dy, c1 = dz, w2 = sqrt(std::max(1e-8f, 1 - c1 * c1));
				if (w2 < 1e-3f) { dx = st * cos(p); dy = st * sin(p); dz = ct * (c1 > 0 ? 1 : -1); }
				else { dx = st * (a1 * c1 * cos(p) - b1 * sin(p)) / w2 + a1 * ct; dy = st * (b1 * c1 * cos(p) + a1 * sin(p)) / w2 + b1 * ct; dz = -st * cos(p) * w2 + c1 * ct; }
			}
		} });
	printf("高度  "); for (float l : LV) printf("%6.0f", l); for (int h = 0; h < 2; h++) { printf(h ? "\n散射  " : "\n直接  "); for (int j = 0; j < K; j++) { double s = 0; for (auto& q : T) s += q[h * K + j]; printf("%6.3f", s * (L.z == 0 ? .5f : L.z) / (M / 64 * 64)); } } printf("\n");
}
