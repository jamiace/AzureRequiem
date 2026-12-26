// 認可三張的雲（r18，65caf44）照原來的式子刻成固定立體雲：kit 1＝平常白天05、2＝日落08、3＝日落09。
//   每一張有自己的分布圖位置、大小、走向，和兩層雲各自的高度、厚度、雲量，全部抄自 基準參數_r18.json；以前三張都用白天那片雲，所以日落怎麼調都不像。
//   式子照 AzrSkyKit.ush 的 AzrKit_Uv、AzrKit_Mass、AzrKit_Cover、AzrKit_Slab、AzrKit_Media（挖掉、扯碎），拿掉所有看鏡頭的部分。
//   和 r18 不同的只有：那兩張的圖不是 87.1 km 一圈，這裡在離機位約 40 km 的地方慢慢接起來；14 km 外的雜訊慢慢扭開。kero（挖多深，1＝照 r18）、kden（多濃，1＝照 r18）
#pragma once
static float KIT = 0, KERO = 1, KDEN = 1, KHEAP = 0, KTHK = 1, KGROW = 3, KVAR = 0, KBD = 1;
struct KitL { float cov, base, thk, km, dir, oe, on; bool mid; };
struct KitS { float ce, cn, rag, lo; KitL l[2]; };      // ce、cn＝這片雲以哪裡為中心（km，東、北），接縫在 43 km 外
static const KitS KITS[3] = {
	{0, -7, 1.4f, 170, {{.84f, 1300, 720, 87.1f, 294.9f, 30, 14, false}, {.20f, 3900, 220, 60, 50, 0, 0, true}}},
	{-21, -7.5f, .7f, 330, {{.66f, 2300, 650, 54.2f, 295.4f, 29.69f, 10.86f, false}, {.44f, 4200, 450, 69.9f, 143, -4.87f, 27.39f, true}}},
	{-21, -7.5f, 1.4f, 330, {{.62f, 2400, 950, 66.8f, 327.7f, 27, 13, false}, {.55f, 1300, 520, 62, 250, 0, 0, true}}}};
static std::vector<float> KT[2], KB[2];      // 每層：多厚（m）、雲底高度（m）
static float kitCol(int x, int y, float *col, float *cd);
static void kitPlan(const std::string &in)
{
	Map2D R; R.load(in + "/R.f32", 4096); const KitS &K = KITS[(int)KIT - 1];
	for (int j = 0; j < 2; j++)
	{
		const KitL &l = K.l[j]; KT[j].assign(N, 0); KB[j].assign(N, 0); const float sn = sinf(l.dir * M_PI / 180), cs = cosf(l.dir * M_PI / 180), up = log2f(64 / l.km), Lk = L * .001f;
		auto uvAt = [&](float e, float n) { e -= l.oe; n -= l.on; return F2((e * sn + n * cs) / l.km + .5f, (e * cs - n * sn) / l.km + .5f); };
		auto raw = [&](float e, float n) { float2 u = uvAt(e, n); float b = R.at(u, max(8.3f, up)), c = R.at(u, max(6.6f, up)), f = R.at(u, max(up, 0)), rl = R.at(F2(u.y * 1.7f + .31f, u.x * 1.7f + .31f), 5); return F2(lerp(f, saturate(.5f + (b - .5f) * 1.7f + (c - .5f) * .9f), .62f), rl); };
		par(NX, [&](int y) { for (int x = 0; x < NX; x++) {
			// 貼圖座標轉成以中心為準的一圈（±.5），邊上 9% 和對面那一份混起來，頭尾才接得上。混的時候保持原來的起伏大小，不會變淡
			float ue = K.ce - 30, un = K.cn - 14, cu = (-.907044f * ue + .421036f * un) / Lk, cv = (.421036f * ue + .907044f * un) / Lk + .3f, a = (x + .5f) / NX - .5f - cu, b = (y + .5f) / NX - .5f - cv; a -= roundf(a); b -= roundf(b);
			float2 s = F2(0, 0); float ww = 0; const float M = .09f; for (int i = 0; i < 2; i++) for (int k = 0; k < 2; k++)
			{
				float wa = .5f * smoothstep(.5f - M, .5f, fabsf(a)), wb = .5f * smoothstep(.5f - M, .5f, fabsf(b)), w = (i ? wa : 1 - wa) * (k ? wb : 1 - wb); if (w <= 0) continue;
				float A = a - (i ? copysignf(1, a) : 0) + cu, B = b - (k ? copysignf(1, b) : 0) + cv - .3f; s += w * (raw(30 + Lk * (-.907044f * A + .421036f * B), 14 + Lk * (.421036f * A + .907044f * B)) - .5f); ww += w * w;
			}
			s = s / sqrtf(ww) + .5f; float q = saturate((s.x - 1 + l.cov) / max(.75f, .25f + l.cov)), t = q > 0 ? powf(q, lerp(.45f, 1.10f, smoothstep(.25f, .75f, s.y))) : 0; size_t o = (size_t)y * NX + x; KT[j][o] = KTHK * l.thk * t; KB[j][o] = l.base + (s.y - .5f) * .55f * l.thk - .38f * l.thk * t;
		} });
	}
	static std::vector<float> Z; Z.assign(N, 1000); ZBASE = &Z; if (KHEAP <= 0) return;
	// 積雲團只長在挖完洞以後還夠深的地方，整顆都落在雲裡：從底下看，雲和洞的位置跟認可圖一樣，只有頂變高（做法同疏雲第一份的 heaps）
	std::vector<float> E(N), T(N), U(N);
	par(NX, [&](int y) { float col[NZ], cd[NZ]; for (int x = 0; x < NX; x++) { float k = kitCol(x, y, col, cd); size_t o = (size_t)y * NX + x; T[o] = k * KGROW - 10; Z[o] = KB[0][o] + .30f * KT[0][o] + 60; } });
	for (int it = 0; it < 2; it++) { par(NX, [&](int y) { for (int x = 0; x < NX; x++) { float a = 0; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) a += T[(size_t)((y + j) & (NX - 1)) * NX + ((x + i) & (NX - 1))]; U[(size_t)y * NX + x] = a / 9; } }); T.swap(U); }
	edgeDist(T, E); heaps(T, E);
}
// 挖洞、扯碎邊的雜訊照 r18 的世界座標和大小取，洞才會在認可圖的同一個位置（以前轉過、扭過，洞的位置全錯，白天和認可圖幾乎對不起來）
//   離機位 14 km 以內完全照抄；更遠慢慢加上扭動，高空看遠處才不會每 3.6 km 重複一次。KVAR：讓鼓包有大有小
// 一柱雲：col＝每個高度離雲邊多遠（m）、cd＝多濃；傳回這一柱最深的地方
static float kitCol(int x, int y, float *col, float *cd)
{
	const KitS &K = KITS[(int)KIT - 1]; const float Lk = L * .001f, ue = K.ce - 30, un = K.cn - 14, cu = (-.907044f * ue + .421036f * un) / Lk, cv = (.421036f * ue + .907044f * un) / Lk + .3f, ce = KIT == 1 ? 10 : 3.3f, cn = KIT == 1 ? -30 : -12.3f;
	float2 uv = F2((x + .5f) / NX, (y + .5f) / NX); size_t c = (size_t)y * NX + x; float a = uv.x - .5f - cu, b = uv.y - .5f - cv; a -= roundf(a); b -= roundf(b);
	float3 P[4]; float W[4], ww = 0; int np = 0; const float M = .09f; for (int i = 0; i < 2; i++) for (int k = 0; k < 2; k++)
	{
		float wa = .5f * smoothstep(.5f - M, .5f, fabsf(a)), wb = .5f * smoothstep(.5f - M, .5f, fabsf(b)), w = (i ? wa : 1 - wa) * (k ? wb : 1 - wb); if (w <= 0) continue;
		float p = a - (i ? copysignf(1, a) : 0) + cu, q = b - (k ? copysignf(1, b) : 0) + cv - .3f, e = 30 + Lk * (-.907044f * p + .421036f * q), n = 14 + Lk * (.421036f * p + .907044f * q), far = smoothstep(14, 34, hypotf(e - ce, n - cn));
		P[np] = F3(1000 * e + far * (2600 * (pn(uv, 11, 11, 150) - .5f) + 900 * (pn(uv, 37, 37, 152) - .5f)), 1000 * n + far * (2600 * (pn(uv, 11, 11, 151) - .5f) + 900 * (pn(uv, 37, 37, 153) - .5f)), 0); W[np++] = w; ww += w * w;
	}
	ww = 1 / sqrtf(ww); for (int i = 0; i < np; i++) W[i] *= ww; auto mix = [&](const Noise &T, auto f, float l) { if (np == 1) return T.at(f(P[0]), l); float4 s = F4(0, 0, 0, 0); for (int i = 0; i < np; i++) s += W[i] * (T.at(f(P[i]), l) - .5f); return s + .5f; };
	const float var = lerp(1.f, .55f + .9f * smoothstep(.3f, .7f, .5f * pn(uv, 29, 29, 154) + .5f * pn(uv, 67, 67, 155)), KVAR);
	float core = 0; for (int z = 0; z < NZ; z++) col[z] = -FAR_S, cd[z] = 0;
	for (int z = 0; z < NZ; z++)
	{
		float h = Z0 + (z + .5f) * DZ, best = -FAR_S, bd = 0;
		for (int j = 0; j < 2; j++)
		{
			const KitL &l = K.l[j]; float T = KT[j][c], zb = KB[j][c]; if (T <= 0) continue; float up = zb + T - h, dn = h - zb, e = min(up, 1.3f * dn), s = e; if (e < -300) continue;
			const float sc = l.mid ? .6f : 1, amp = min(1, T / (l.mid ? 200 : 420)), qz = 1.5f * h, sn = sinf(l.dir * M_PI / 180), cs = cosf(l.dir * M_PI / 180);
			float4 n = mix(Sh, [&](float3 p) { return F3(p.x, p.y, qz) / (3600 * sc); }, 0);
			s -= KERO * var * amp * sc * (190 * n.y * (.5f + n.x) + 70 * n.z); s = max(s, .35f * (e - 60));
			if (s > -60 && s < 260)
			{
				float4 k = mix(Sh, [&](float3 p) { return F3(.8f * p.x - .6f * p.y, .6f * p.x + .8f * p.y, qz) / (1150 * sc); }, 0); float edge = 1 - saturate(s / 260); s -= KERO * edge * amp * K.rag * sc * (75 * k.y + 45 * k.z + 22 * k.w);
				float4 d = mix(De, [&](float3 p) { float t = .4f * (p.x * sn + p.y * cs); return F3(p.x - sn * t + (k.x - .5f) * 100, p.y - cs * t + (k.y - .5f) * 100, qz + (k.z - .5f) * 100) / (560 * sc); }, .4f);
				s -= KERO * edge * lerp(.25f, 1.f, amp) * K.rag * sc * (95 * d.w + 26 * d.x + 14 * d.y);
			}
			if (s > best) best = s, bd = KDEN * .275f * (l.mid ? .8f : 1) * lerp(.10f, 1.f, smoothstep(30, K.lo, T + 90 * (n.x - .5f)));
		}
		col[z] = best; cd[z] = bd; core = max(core, best);
	}
	return core;
}
static void kit(std::vector<float> &Q, std::vector<float> &Dn)
{
	const size_t A = (size_t)AX * AX;
	// 遊戲把濃度 D 換成 lerp(.05, 1, max(D, .95·smoothstep(.18, .42, D)))，再拉高一次（AzrVol_Den）。這裡反過來查：要多濃，該存多少
	auto den = [](float want) { float lo = 0, hi = 1; for (int i = 0; i < 18; i++) { float m = .5f * (lo + hi), n = lerp(.05f, 1.f, max(m, .95f * smoothstep(.18f, .42f, m))); n = max(n, .95f * smoothstep(.14f, .34f, n)); (n < want ? lo : hi) = m; } return .5f * (lo + hi); };
	std::vector<float> dt(256); for (int i = 0; i < 256; i++) dt[i] = den(i / 255.f);
	par(NX, [&](int y) { for (int x = 0; x < NX; x++) {
		float col[NZ], cd[NZ]; kitCol(x, y, col, cd); const size_t c = (size_t)y * NX + x;
		for (int z = 0; z < NZ; z++)
		{
			float &q = Q[(size_t)z * N + c], best = col[z], b2 = q, hh = KHEAP > 0 ? max(45 - fabsf(best - b2), 0) : 0; q = clamp(max(best, KHEAP > 0 ? b2 : -FAR_S) + hh * hh / 180, -FAR_S, 256);
			if (z % 2 == 0 && x % 2 == 0 && y % 2 == 0) { float &d = Dn[(size_t)(z / 2) * A + (size_t)(y / 2) * AX + x / 2]; d = max(KHEAP > 0 ? d * KBD : 0, best > -45 ? saturate((best + 45) / 55) * dt[(int)(saturate(cd[z]) * 255)] : 0); }
		}
	} });
	tidy(Q);
}
