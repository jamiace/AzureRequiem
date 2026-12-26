// 從固定立體雲的 S.u8、D.u8（多濃）算六個方向「走得出去的容易度」G（AzrCloudVolSun.ush 讀的 VolG0、VolG1）。只看雲形，和太陽、鏡頭無關。
// 編譯：clang++ -O3 -march=native -ffast-math -std=c++17 -pthread bake_g.cpp -o bake_g。用法：bake_g <有 S.u8、V.u8、D.u8 的資料夾>；輸出 G0.u8、G1.u8（512×512×32×4）
#include "../cloud_vol/tex.h"
int main(int, char **v)
{
	const int NX = 2048, NZ = 64, A = 512, Z = 32; const float DX = 87100.f / A, DZ = 2048.f / Z, EXT = .080f, K = .1125f; std::string d = v[1]; auto S = rd<uint8_t>(d + "/S.u8"); Vol V; V.loadV(d); size_t N = (size_t)A * A; std::vector<float> E(N * Z), T[6]; for (auto &t : T) t.resize(N * Z);
	par(Z, [&](int z) { for (int y = 0; y < A; y++) for (int x = 0; x < A; x++) { float s = 0, den = 0; for (int k = 0; k < 4; k++) den += V.m[0][(((size_t)z * 1024 + y * 2 + (k >> 1)) * 1024 + x * 2 + (k & 1)) * V.ch + 2] / 1020.f; den = lerp(.05f, 1.f, den) * lerp(.45f, 1.f, smoothstep(900, 1700, 700 + (z + .5f) * DZ)); for (int k = 0; k < 32; k++) { float m = S[((size_t)(z * 2 + (k >> 4)) * NX + y * 4 + (k >> 2 & 3)) * NX + x * 4 + (k & 3)] / 255.f * 640 - 384; s += smoothstep(-24.f, 24.f, m) * lerp(.35f, .985f, smoothstep(0.f, 50.f, m)) + .015f * smoothstep(-40.f, 0.f, m); } E[z * N + (size_t)y * A + x] = EXT * den * s / 32; } });      // 一格寬 43 m 時的消光，同 AzrVol_Ext
	auto at = [&](int x, int y, int z) { return E[z * N + (size_t)(y & (A - 1)) * A + (x & (A - 1))]; };
	par(A, [&](int y) { for (int x = 0; x < A; x++) for (int z = 0; z < Z; z++) { size_t o = z * N + (size_t)y * A + x; float h = at(x, y, z) * .5f, t; t = h * DZ; for (int k = z + 1; k < Z; k++) t += at(x, y, k) * DZ; T[0][o] = t; t = h * DZ; for (int k = 0; k < z; k++) t += at(x, y, k) * DZ; T[1][o] = t; const int dx[4] = {1, -1, 0, 0}, dy[4] = {0, 0, -1, 1}; for (int i = 0; i < 4; i++) { t = h * DX; for (int k = 1; k < 24; k++) t += at(x + dx[i] * k, y + dy[i] * k, z) * DX; T[2 + i][o] = t; } } });      // 水平看 4 km
	std::vector<uint8_t> G0(N * Z * 4), G1(N * Z * 4, 255); par(Z, [&](int z) { for (size_t o = z * N; o < (z + 1) * N; o++) for (int i = 0; i < 6; i++) (i < 4 ? G0[o * 4 + i] : G1[o * 4 + i - 4]) = (uint8_t)lrintf(255 / (1 + K * T[i][o])); });
	wr(d + "/G0.u8", G0); wr(d + "/G1.u8", G1); return 0;
}
