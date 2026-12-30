// 雲形 S.u8 改過之後，重算看得到多少天、多少海（V.u8）；濃度 D.u8 不動。式子照抄 bake_towers.cpp 最後一段，兩邊要一起改。
// 編譯：clang++ -O3 -march=native -ffast-math -std=c++17 -pthread relight_v.cpp -o relight_v。用法：relight_v <有 S.u8、D.u8 的資料夾>
#include "tex.h"
int main(int, char **v)
{
	const int NX = 2048, AX = 1024, AZ = 32; const size_t A = (size_t)AX * AX, W = (size_t)NX * NX; const float DX = 87100.f / NX, DZ = VOL_H / 64; std::string out = v[1]; auto S = rd<uint8_t>(out + "/S.u8"), Dn = rd<uint8_t>(out + "/D.u8");
	auto at = [&](int x, int y, int z) { return S[z * W + (size_t)y * NX + x] / 255.f * 640 - 384; };
	std::vector<uint8_t> C(A * AZ); par(AZ, [&](int z) { for (int y = 0; y < AX; y++) for (int x = 0; x < AX; x++) { float s = 0; for (int k = 0; k < 8; k++) s += saturate(at(x * 2 + (k & 1), y * 2 + ((k >> 1) & 1), z * 2 + (k >> 2)) / 60.f); size_t i = (size_t)z * A + (size_t)y * AX + x; C[i] = (uint8_t)(s / 8 * 255 * lerp(.05f, 1.f, Dn[i] / 255.f)); } });
	float3 dir[9]; for (int i = 0; i < 9; i++) { float el = i == 0 ? 90 : i < 5 ? 52 : 22, az = i == 0 ? 0 : i < 5 ? 90 * i + 20 : 90 * (i - 5) + 65; el *= M_PI / 180; az *= M_PI / 180; dir[i] = F3(cosf(el) * cosf(az), cosf(el) * sinf(az), sinf(el)); }
	const float wd[9] = {0.24f, 0.13f, 0.13f, 0.13f, 0.13f, 0.06f, 0.06f, 0.06f, 0.06f}; std::vector<uint8_t> V(A * AZ * 2);
	par(AX, [&](int y) { for (int z = 0; z < AZ; z++) for (int x = 0; x < AX; x++) for (int up = 0; up < 2; up++) { float vis = 0; for (int i = 0; i < 9; i++) { float od = 0, t = 0; for (int k = 0; k < 9; k++) { float dt = 40 * powf(1.32f, k), h = t + dt * 0.5f; t += dt; float zz = z + (up ? 1 : -1) * dir[i].z * h / (2 * DZ); int zi = (int)lrintf(zz); if (zi < 0 || zi >= AZ) break; int xi = (int)lrintf(x + dir[i].x * h / (2 * DX)) & (AX - 1), yi = (int)lrintf(y + dir[i].y * h / (2 * DX)) & (AX - 1); od += C[(size_t)zi * A + (size_t)yi * AX + xi] / 255.f * dt; } vis += wd[i] * expf(-od * 0.0040f); } V[((size_t)z * A + (size_t)y * AX + x) * 2 + 1 - up] = (uint8_t)lrintf(saturate(vis) * 255); } });
	wr(out + "/V.u8", V); return 0;
}
