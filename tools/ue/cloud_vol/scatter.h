// 散開的積雲（疏雲）：和雲海同格式的另一份固定立體雲。bake_towers.cpp 用 scat 1 時走這裡，雲海那條一格都不動。
//   哪裡有雲、多大塊、隔多遠：不是自己排的，用導演認可的「平常白天05」（r18，65caf44）那張分布圖 R，同一個大小（87.1 km）、方向（294.9 度）、起點、雲量（.84）、雲底（1,300 m）、厚度（720 m），
//     算式照 AzrSkyKit.ush 的 AzrKit_Mass、AzrKit_Cover、AzrKit_Slab，拿掉所有看鏡頭的部分。r18 還會從每片雲挖掉平均約三百公尺，挖完從正上方看只遮住 22%；這裡直接把挖掉的量算在厚度裡（SCUT）。
//   高度隨「離雲邊多遠」慢慢長（薄板的坡度上限 .9），不可以一格一格由雜訊決定，不然會出現直立的尖條（第一次試做）。
//   大團 → 中團 → 少數小團，照導演綠圈三處；圓鼓大小差很多、深度小於自己的半徑，才不會變針刺或一樣大的棉球。
//   全部在一圈 87.1 km 內頭尾相接。照 r18 的以外都是【提案】
#pragma once
static float SCAT = 0, SCOV = .84f, STHK = 720, SBASE = 1300, SHEAP = 620, SMANY = 1, SWARP = .45f, SWARP2 = 60, SKEEP = 4, SCRUMB = 60, SCUT = 255, SLONE = 1, SGAP = 1, SROUGH = 1, SB1 = 160, SB2 = 120, SB3 = 60, SRIM = 110;
// 一格一顆立體圓鼓，大小差很多：1＝鼓頂、0＝兩顆之間。fx＝水平一圈幾格；垂直和水平一樣大
static float bulge(float3 q, int f, int seed)
{
	const float C = L / f; float X = q.x / C, Y = q.y / C, Z = q.z / C, o = 0; int xi = (int)floorf(X), yi = (int)floorf(Y), zi = (int)floorf(Z);
	for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++)
	{
		int cx = ((xi + i) % f + f) % f, cy = ((yi + j) % f + f) % f; auto r = [&](int n) { return (hsh(cx, cy, (zi + k) * 64 + seed * 8 + n) >> 8) / 16777216.f; };
		float R = lerp(.42f, .92f, r(3)), dx = X - xi - i - r(0), dy = Y - yi - j - r(1), dz = Z - zi - k - r(2), d = (dx * dx + dy * dy + dz * dz) / (R * R); if (d < 1) o = max(o, sqrtf(1 - d) * lerp(.6f, 1.f, r(4)));
	}
	return o;
}
// 轉過角度的平滑雜訊，照樣一圈相接（a、b 是整數，方向 atan(b/a)，一圈約 f×√(a²＋b²) 格）：不轉的話雲邊會沿著東西南北切成方塊
static float rn(float2 u, int a, int b, int f, int seed) { return pn(F2(a * u.x + b * u.y, a * u.y - b * u.x), f, f, seed); }
static std::vector<float> SZb, SHp;      // 雲底高度、薄板多厚
// 離雲邊多遠（m，雲裡為正）
static void edgeDist(const std::vector<float> &T, std::vector<float> &E)
{
	const int WX = 48; std::vector<float> F(N), G(N); for (size_t i = 0; i < N; i++) F[i] = T[i] > 0 ? 1e12f : 0;
	for (int ax = 0; ax < 2; ax++) { par(NX, [&](int y) { for (int x = 0; x < NX; x++) { float m = 1e12f; for (int k = -WX; k <= WX; k++) { float e = F[ax ? (size_t)((y + k) & (NX - 1)) * NX + x : (size_t)y * NX + ((x + k) & (NX - 1))] + k * k * DX * DX; if (e < m) m = e; } G[(size_t)y * NX + x] = m; } }); F.swap(G); }
	for (size_t i = 0; i < N; i++) E[i] = min(sqrtf(F[i]), WX * DX);
}
static void heaps(const std::vector<float> &T, const std::vector<float> &E)
{
	// 薄板上面的積雲：用雲海積雲區同一套 tower、grow（導演綠圈三處就是它長出來的），只換位置和大小。大團少、小團多，越靠近雲邊越小；同一片裡有的正在長高、有的已經塌平（life）
	int n = 0; for (int it = 0; it < (int)(SMANY * 60000); it++)
	{
		Rng g{(uint32_t)it * 2654435761u + 31}; float x = g.u() * NX, y = g.u() * NX; size_t i = (size_t)((int)y & (NX - 1)) * NX + ((int)x & (NX - 1)); if (T[i] < 40) continue; float2 uv = F2(x / NX, y / NX);
		float life = smoothstep(.36f, .64f, .55f * rn(uv, 1, 2, 7, 124) + .45f * rn(uv, 3, -1, 11, 125)), rad = min(130 * powf(max(g.u(), 1e-4f), -1 / 1.7f), 950); if (g.u() > lerp(.10f, 1.f, life) * smoothstep(20, 240, T[i]) * lerp(1.f, .35f, smoothstep(300, 130, rad)) || rad > .8f * E[i] + SRIM) continue;
		float H = SHEAP * lerp(.55f, 1.3f, life) * powf(rad / 420, .8f) * g.r(.55f, 1.25f) + 120; H = min(H, lerp(.8f, 1.5f, smoothstep(150, 420, rad)) * rad + 120);      // 小朵的不可以比寬還高，不然是一顆顆直立的蛋
		 tower(g, x * DX, y * DX, min(rad, 620), H, 1); if (rad > 420) for (int k = 0, m = 3 + (int)(g.u() * 4); k < m; k++) { float a = g.r(0, 6.2832f), r = rad * g.r(.35f, .7f), o = rad * g.r(.7f, 1.3f); tower(g, x * DX + cosf(a) * o, y * DX + sinf(a) * o, r, min(H * g.r(.35f, .95f), 1.5f * r + 100), 1); }
		n++;
	}
	fprintf(stderr, "疏雲：積雲 %d 泡 %zu\n", n, B.size());
}
static void scatterPlan(const std::string &in)
{
	Map2D R; R.load(in + "/R.f32", 4096); std::vector<float> T(N), &Zb = SZb, &Hp = SHp, E(N), W(N); Zb.assign(N, 0); Hp.assign(N, 0);
	auto smooth = [&](std::vector<float> &m, int r) { for (int ax = 0; ax < 2; ax++) { par(NX, [&](int y) { for (int x = 0; x < NX; x++) { float s = 0, n = 0; for (int k = -2 * r; k <= 2 * r; k++) { float g = expf(-k * k / (2.f * r * r)); s += g * m[ax ? (size_t)((y + k) & (NX - 1)) * NX + x : (size_t)y * NX + ((x + k) & (NX - 1))]; n += g; } W[(size_t)y * NX + x] = s / n; } }); m.swap(W); } };
	// T＝挖完還剩多厚（m，負＝沒有雲）。挖的疏密照 r18 的三種大小（3,600、1,150、560 m），改用一圈內不重複的雜訊：原本每 3.6 km 重複一次，從高空看是一格一格
	par(NX, [&](int y) { for (int x = 0; x < NX; x++) {
		float2 uv = F2((x + .5f) / NX, (y + .5f) / NX), u = uv - F2(0, .30f), w = uv + F2(pn(uv, 83, 83, 126) - .5f, pn(uv, 83, 83, 127) - .5f) * .006f; size_t i = (size_t)y * NX + x;
		float fine = R.at(u, 0), a = R.at(u, 8.3f), b = R.at(u, 6.6f), r = lerp(fine, saturate(.5f + (a - .5f) * 1.7f + (b - .5f) * .9f), .62f), k = saturate((r - 1 + SCOV) / max(.75f, .25f + SCOV)), rl = pn(uv, 9, 9, 120) * .6f + pn(uv, 21, 21, 121) * .4f;
		float t = STHK * (k > 0 ? powf(k, lerp(.45f, 1.10f, smoothstep(.25f, .75f, rl))) : -.2f), dig = 430 * (rn(w, 3, 2, 7, 128) - .5f) + 520 * (rn(w, 5, 3, 10, 129) - .5f) + 280 * (rn(w, 4, 7, 18, 130) - .5f);
		// 大片空的地方也有零星的單朵和小群（認可圖左半邊、照片 15），不會幾十公里一片空海
		float lone = SLONE * (760 * smoothstep(.40f, .75f, rn(w, 2, 3, 4, 133)) * (.35f * rn(w, 3, -2, 9, 131) + .65f * rn(w, 2, -5, 13, 132)) - 350);
		// 雲群和雲群之間的長縫（一群約 3～6 km 寬、縫約 .5～1 km）：r18 的大片雲也是裂開的，不切的話站在底下抬頭是十幾公里一整塊平的灰底
		float g1 = fabsf(rn(w, 1, 3, 5, 140) + .35f * (rn(w, 5, 2, 9, 142) - .5f) - .5f), g2 = fabsf(rn(w, 4, -1, 6, 141) + .35f * (rn(w, 3, 7, 7, 143) - .5f) - .5f); dig -= SGAP * (620 * (1 - smoothstep(.02f, .11f, g1)) + 460 * (1 - smoothstep(.01f, .09f, g2)));
		T[i] = max(.8f * t - SCUT + dig, SLONE > 0 ? lone : -300); Zb[i] = SBASE + (rl - .5f) * .55f * STHK - .38f * max(t, 0) + 120;
	} });
	smooth(T, 1); smooth(Zb, 6);
	// 太小、太薄的一片不要：遠看是碎屑（導演紅圈左上那處）。連在一起的雲面積至少約 .35 平方公里、最厚處至少 90 m
	{
		std::vector<uint8_t> seen(N); std::vector<uint32_t> q; for (size_t i = 0; i < N; i++) { if (seen[i] || T[i] <= 0) continue; q.assign(1, (uint32_t)i); seen[i] = 1; float m = 0;
			for (size_t k = 0; k < q.size(); k++) { int x = q[k] & (NX - 1), y = q[k] / NX; m = max(m, T[q[k]]); for (int d = 0; d < 4; d++) { size_t j = (size_t)((y + (d == 0) - (d == 1)) & (NX - 1)) * NX + ((x + (d == 2) - (d == 3)) & (NX - 1)); if (!seen[j] && T[j] > 0) { seen[j] = 1; q.push_back((uint32_t)j); } } }
			if (q.size() < 190 || m < 90) for (uint32_t j : q) T[j] = -120; }
	}
	edgeDist(T, E);
	for (size_t i = 0; i < N; i++) Hp[i] = T[i] > 0 ? min(1.1f * T[i], .9f * E[i] + 40) : max(T[i], -300); smooth(Hp, 1);
	ZBASE = &SZb; heaps(T, E);
}
// 收尾：太細的尖刺、破洞、碎塊拿掉（疏雲、認可三張的雲共用）
static void tidy(std::vector<float> &Q)
{
	// 比兩格（85 m）還窄的尖刺、勾、破洞拿掉：立體圖的格子存不下，遠看只會是針和碎屑。做法是不准離「糊過一次的雲形」超過 SKEEP 公尺，一般的小鼓包留著
	std::vector<float> P(Q.size()), O(Q.size()); const size_t rows = Q.size() / NX; auto g3 = [](float a, float b, float c) { return .5f * b + .25f * (a + c); };
	par((int)rows, [&](int r) { float *o = &P[(size_t)r * NX]; const float *q = &Q[(size_t)r * NX]; for (int x = 0; x < NX; x++) o[x] = g3(q[(x - 1) & (NX - 1)], q[x], q[(x + 1) & (NX - 1)]); });
	par((int)rows, [&](int r) { int z = r / NX, y = r % NX; const float *a = &P[(size_t)r * NX], *b = &P[(size_t)z * N + (size_t)((y + 1) & (NX - 1)) * NX], *c = &P[(size_t)z * N + (size_t)((y - 1) & (NX - 1)) * NX]; float *o = &O[(size_t)r * NX]; for (int x = 0; x < NX; x++) o[x] = g3(b[x], a[x], c[x]); });
	par((int)rows, [&](int r) { float *q = &Q[(size_t)r * NX]; const float *o = &O[(size_t)r * NX]; for (int x = 0; x < NX; x++) q[x] = clamp(q[x], o[x] - SKEEP, o[x] + SKEEP); });
	// 拱門下的破洞補起來：上下都有雲、左右（或前後）也都有雲的小空隙（水平三格、上下兩格內）
	P = Q; auto id = [&](int x, int y, int z) { return (size_t)std::clamp(z, 0, NZ - 1) * N + (size_t)(y & (NX - 1)) * NX + (x & (NX - 1)); };
	par((int)rows, [&](int r) { int z = r / NX, y = r % NX; for (int x = 0; x < NX; x++) { float &q = Q[(size_t)r * NX + x]; if (q > 0 || q < -120) continue; auto in = [&](int ax, int s) { for (int k = 1; k <= (ax == 2 ? 2 : 4); k++) if (P[id(x + (ax == 0) * s * k, y + (ax == 1) * s * k, z + (ax == 2) * s * k)] > 0) return true; return false; };
		if (in(2, 1) && in(2, -1) && ((in(0, 1) && in(0, -1)) || (in(1, 1) && in(1, -1)))) q = 25; } });
	// 飄在大雲旁邊、不相連的小碎塊拿掉（少於 SCRUMB 格；60 格約是 250 m 見方）
	std::vector<uint8_t> seen(Q.size()); std::vector<size_t> q; int gone = 0; for (size_t i = 0; i < Q.size(); i++)
	{
		if (seen[i] || Q[i] <= 0) continue; q.assign(1, i); seen[i] = 1;
		for (size_t k = 0; k < q.size(); k++) { size_t o = q[k]; int z = (int)(o / N), y = (int)(o % N / NX), x = (int)(o % NX); for (int d = 0; d < 6; d++) { int c = z + (d == 4) - (d == 5); if (c < 0 || c >= NZ) continue; size_t j = (size_t)c * N + (size_t)((y + (d == 2) - (d == 3)) & (NX - 1)) * NX + ((x + (d == 0) - (d == 1)) & (NX - 1)); if (!seen[j] && Q[j] > 0) { seen[j] = 1; q.push_back(j); } } }
		if (q.size() < (size_t)SCRUMB) { gone++; for (size_t o : q) Q[o] = -60; }
	}
	fprintf(stderr, "疏雲：拿掉碎塊 %d\n", gone);
}
// 薄板：低空抬頭看到的寬扁雲底、散開的雲邊。Q 進來時已經是刻好的積雲，兩者取外緣、接縫揉圓
static void scatter(std::vector<float> &Q, std::vector<float> &Dn)
{
	const size_t A = (size_t)AX * AX; const std::vector<float> &Zb = SZb, &Hp = SHp;
	auto at = [&](const std::vector<float> &m, float x, float y) { x -= .5f; y -= .5f; int X = (int)floorf(x), Y = (int)floorf(y); float u = x - X, v = y - Y; auto g = [&](int i, int j) { return m[(size_t)(j & (NX - 1)) * NX + (i & (NX - 1))]; }; return lerp(lerp(g(X, Y), g(X + 1, Y), u), lerp(g(X, Y + 1), g(X + 1, Y + 1), u), v); };
	par(NX, [&](int y) { for (int x = 0; x < NX; x++) {
		float2 uv = F2((x + .5f) / NX, (y + .5f) / NX);
		for (int z = 0; z < NZ; z++)
		{
			float h = Z0 + (z + .5f) * DZ, s = -FAR_S; size_t o = (size_t)z * N + (size_t)y * NX + x; if (h < SBASE + 3.f * STHK + 2 * SHEAP)
			{
				float hz = h / L; float4 n = Sh.at(F3(uv.x * 29 + uv.y * 11, uv.y * 29 - uv.x * 11, hz * 34)), g = Sh.at(F3(uv.x * 67 - uv.y * 53, uv.y * 67 + uv.x * 53, hz * 95));
				float3 w = F3(n.y - .52f, n.z - .52f, n.w - .52f) * 260.f + F3(g.y - .5f, g.z - .5f, g.w - .5f) * 110.f; float X = x + .5f + w.x / DX, Y = y + .5f + w.y / DX, H = at(Hp, X, Y);
				if (H > -40)
				{
					// 雲底：大致在凝結高度，有緩緩的高低和一團團垂下的雲腹；越靠雲邊越往上收，不是一刀切平
					float big = min(1, max(H, 0) / 420), zb = at(Zb, X, Y) + 110 * exp(-max(H, 0) / 90) - SROUGH * (170 * (n.x - .5f) + 150 * (g.y - .5f) + 60 * (g.z - .5f)) * lerp(.4f, 1.f, big), top = zb + H + .5f * w.z * big, a = (top - h) * .8f, b = (h - zb) * .9f, up = saturate((h - zb - 60) / 200) * big;
					s = min(a, b); if (s > -420)
					{
						if (up > 0 && SB1 > 0) { float3 q = F3(uv.x * L, uv.y * L, h) + w * .7f; float c1 = bulge(q, 87, 41), c2 = bulge(q, 193, 42), few = smoothstep(.46f, .60f, n.w); s += up * (SB1 * (c1 - .50f) + SB2 * (c2 - .48f) * lerp(.25f, 1.f, c1) * lerp(.35f, 1.f, smoothstep(.40f, .60f, g.w)) + SB3 * few * (bulge(q, 419, 43) - .45f)); }
						if (s > -80 && s < 160) { float4 d = De.at(F3(uv.x * 141 + uv.y * 73 + .18f * g.x, uv.y * 141 - uv.x * 73 + .18f * g.y, hz * 190 + .18f * g.z), .7f); s -= SROUGH * (1 - saturate(s / 160)) * (lerp(150.f, 55.f, up) * max(d.w - .45f, H < 60 ? 0.f : -1.f) + 40 * max(g.w - .5f, H < 60 ? 0.f : -1.f)); }      // 薄的雲邊扯碎，長高的地方少刻
						if (s > -45 && z % 2 == 0 && x % 2 == 0 && y % 2 == 0) { float &q = Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2]; q = max(q, saturate((s + 45) / 55) * lerp(.04f, 1.f, smoothstep(40, 260, H + 60 * (n.x - .5f)))); }
					}
				}
			}
			float q = Q[o], hh = max(45 - fabsf(s - q), 0); Q[o] = clamp(max(s, q) + hh * hh / 180, -FAR_S, 256);
		}
	} });
	tidy(Q);
}
