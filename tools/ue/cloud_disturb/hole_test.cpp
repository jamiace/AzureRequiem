// 雲洞的大小、恢復、加濃：AzrCloudDisturb.h 和網頁版 NukeFX.ts 的 hole() 原碼（hole_ref.mjs 印出來的）逐筆比。用法見 hole_test.sh
#include "Core/AzrCloudDisturb.h"
#include <cstdio>
int main(int c, char** v)
{
	FILE* f = c > 1 ? std::fopen(v[1], "r") : nullptr; if (!f) return 2;
	double alt, base, t, w[4], worst = 0.0; int n = 0, bad = 0;
	while (std::fscanf(f, "%lf %lf %lf %lf %lf %lf %lf", &alt, &base, &t, w, w + 1, w + 2, w + 3) == 7)
	{
		azrw::CloudDisturb o{}; const bool on = azrw::NukeDisturb(0, 0, alt, base, t, o); const double g[4] = {o.a[2], o.a[3], o.b[0], o.b[1]};
		bool ok = on == (w[0] > 0.0); if (on) for (int i = 0; i < 4; i++) { const double e = std::abs(g[i] - w[i]) / std::max(std::abs(w[i]), 1e-3); worst = std::max(worst, e); ok &= e < 1e-6; }
		n++; bad += !ok;
		if (alt == 500 && base == 1100 && (t == 1 || t == 3 || t == 5 || t == 10 || t == 15 || t == 20 || t == 30 || t == 36 || t == 45 || t == 55 || t == 60 || t == 63.75)) std::printf("| %g | %.2f | %.2f | %.0f%% | %.0f%% |\n", t, w[0] / 1000, on ? g[0] / 1000 : 0.0, w[2] * 100, on ? g[2] * 100 : 0.0);
	}
	std::printf("%d 筆，不符 %d，最大相對差 %.1e\n", n, bad, worst); return bad || n < 3000;
}
