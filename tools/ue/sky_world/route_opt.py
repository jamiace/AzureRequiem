# -*- coding: utf-8 -*-
"""重排飛行路線的一段，讓鏡頭不貼著雲：量視野內 400 m 被雲佔多少，隨機改俯仰與轉向，留最好的。結果印成 legs，貼回 flight_path.py。
用法：route_opt.py <S.u8> <路線> <起秒> <迄秒> <接回原路的秒數，-1＝不接> <跑幾秒> [種子]。路線的每段要是 5 秒的倍數，不能有 look 段。需要 numpy
雲被風往東吹 7.2 m/s，從起飛那一刻算起"""
import os, random, re, sys, time, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import flight_path as f
H, WIND, STEP, NEAR = f.HZ, 7.2, 12, (90, 180, 280, 400)


_c = lambda k: float(re.search(r"AZRV_%s = ([\d.]+)" % k, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../ue/Shaders/AzrCloudVol.ush"), encoding="utf-8").read()).group(1))
Z0, ZH = _c("Z0"), _c("H")      # 雲層的底和高（m），直接讀遊戲那一份


def edge(e, n):
    """雲區西緣，同 AzrCloudVol.ush 的 AzrVol_Edge"""
    c = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
    w = -16000 + 9000 * np.sin(n / 23000 + .9) + 5000 * np.sin(n / 8300 + e / 19000 + 2.1) + 2500 * np.sin(n / 3700 - e / 5200); return c(0, 35000, w - e) * c(-290000, -250000, e)


RANK = {}


def cut(S, e, n, u, v, z, s):
    """靠近雲區的邊，單薄的雲整朵拿掉；同 AzrCloudVol.ush 的 AzrVol_Dist。u、v＝貼圖座標（0～1）。要讀 S.u8 旁邊的 K.u8"""
    if id(S) not in RANK: RANK[id(S)] = np.fromfile(os.path.join(os.path.dirname(S.filename), "K.u8"), "u1").reshape(3, 512, 2, 512, 2).mean((2, 4)) / 255.
    u, v = u + 60 * (np.sin(z / 61 + n / 97) + .7 * np.sin(z / 137 - e / 83 + 1.3)) / 87100, v + 60 * (np.sin(z / 71 + e / 89 + 2.1) + .7 * np.sin(z / 149 + n / 79)) / 87100
    x, y = u % 1 * 512 - .5, v % 1 * 512 - .5; i, j = np.floor(x).astype(int), np.floor(y).astype(int); a, c = x - i, y - j; i0, i1, j0, j1 = i % 512, (i + 1) % 512, j % 512, (j + 1) % 512
    k, de, dn = [(b[j0, i0] * (1 - a) + b[j0, i1] * a) * (1 - c) + (b[j1, i0] * (1 - a) + b[j1, i1] * a) * c for b in RANK[id(S)]]
    need = 1.02 * (1 - (1 - edge(e + 16000 * de - 8031, n + 16000 * dn - 8031)) ** 1.9); return np.where((edge(e, n) > 0) & (s >= -60), np.maximum(s - 12000 * np.maximum(need - k, 0), -60), s)


def dist(S, q):
    """離雲面多遠（m，正＝裡面）；座標同 AzrCloudVol.ush 的 AzrVol_Uvw"""
    e, n, z = q[:, 2] - WIND * q[:, 0] - 30000, q[:, 1] - 14000, q[:, 3]
    p = np.stack([np.clip((z - Z0) / (ZH / 64) - .5, 0, 63), ((e * .421036 + n * .907044) / 87100 + .8) % 1 * 2048 - .5, ((e * -.907044 + n * .421036) / 87100 + .5) % 1 * 2048 - .5]); i = np.floor(p).astype(int); r = 0
    for k in range(8):
        a = [k >> b & 1 for b in range(3)]; w = np.prod([(p - i)[b] if a[b] else 1 - (p - i)[b] for b in range(3)], 0); r = r + w * S[np.clip(i[0] + a[0], 0, 63), (i[1] + a[1]) % 2048, (i[2] + a[2]) % 2048]
    over = np.maximum(np.maximum(Z0 - z, z - Z0 - ZH), 0); return np.where(over > 0, -192 - over, cut(S, q[:, 2] - WIND * q[:, 0], q[:, 1], (e * -.907044 + n * .421036) / 87100 + .5, (e * .421036 + n * .907044) / 87100 + .8, z, r * 640 / 255 - 384))


def view(S, q):
    """每 0.2 秒：時刻、鏡頭離雲面、視野被近雲佔多少（0～1）"""
    q = q[::STEP]; Y, P = np.radians(q[:, 4]), np.radians(q[:, 5]); F = np.stack([np.cos(P) * np.cos(Y), np.cos(P) * np.sin(Y), np.sin(P)], 1); R = np.stack([-np.sin(Y), np.cos(Y), 0 * Y], 1); U = np.cross(R, F); U = np.where(U[:, 2:] < 0, -U, U); hit = np.zeros(len(q))
    for x in np.tan(np.radians([-27, -14, 0, 14, 27])):
        for y in np.tan(np.radians([-15, -5, 5])):
            d = F + R * x + U * y; d /= np.linalg.norm(d, axis=1)[:, None]; h = np.zeros(len(q))
            for r in NEAR: g = q.copy(); g[:, 1:4] += d * r; h = np.maximum(h, np.clip((dist(S, g) + 40) / 60, 0, 1) * (1.3 - r / 500))
            hit += h / 15
    return q[:, 0], dist(S, q), hit


def main(vol, name, a0, a1, fix, secs, seed=1):
    S = np.memmap(vol, np.uint8, "r").reshape(64, 2048, 2048); a0, a1, fix, secs = float(a0), float(a1), float(fix), float(secs); random.seed(int(seed)); R = f.ROUTES[name]
    if any(l[0] % 5 or len(l) > 3 for l in R["legs"]): raise SystemExit("這條路線有 look 段或不是 5 秒的倍數")
    L = [(5,) + tuple(l[1:]) for l in R["legs"] for _ in range(int(l[0] // 5))]; b = f.build(R)

    def cost(L):
        q = f.build(dict(R, legs=L)); t, s, h = view(S, q); w = t >= a0 - 3; c = (h[w] ** 1.5).sum() * 4 + np.clip((s[w] + 140) / 80, 0, 1).sum() * .5 + max(abs(q[:, 6]).max() - 21, 0) * 3
        if fix > 0: i = int(fix * H); c += np.linalg.norm(q[i, 1:4] - b[i, 1:4]) / 25 + abs(q[i, 4] - b[i, 4]) * 3 + abs(q[i, 5] - b[i, 5])
        else: c += abs(q[-1, 3] - b[-1, 3]) / 40
        far = q[::STEP * 3].copy(); Y = np.radians(far[:, 4]); far[:, 1] += 1500 * np.cos(Y); far[:, 2] += 1500 * np.sin(Y); far[:, 3] = np.minimum(far[:, 3], 1700)      # 不能躲到沒有雲的地方
        return c + (dist(S, far) < -250).sum() * .3, sorted({int(x) for x in t[h > .45]})
    first = cost(L); cur = best = (first[0], L); t0 = time.time()
    while time.time() - t0 < secs:
        n = list(cur[1])
        for _ in range(random.choice([1, 2, 2, 3])): k = random.randrange(int(a0 // 5), int(a1 // 5)); p = n[k]; n[k] = (5, float(np.clip(p[1] + random.gauss(0, 3), -13, 13)), float(np.clip(p[2] + random.gauss(0, .9), -2.8, 2.8)))
        try: c = cost(n)[0]
        except SystemExit: continue      # 撞海
        T = max(4 * (1 - (time.time() - t0) / secs), .1)
        if c < cur[0] or random.random() < np.exp((cur[0] - c) / T): cur = (c, n)
        if c < best[0]: best = (c, n)
    n = [(5, round(x[1], 1), round(x[2], 2)) for x in best[1]]; c = cost(n); print("原本 %.0f，貼雲的秒數 %s\n新的 %.0f，貼雲的秒數 %s\nlegs=%s" % (*first, *c, n))


if __name__ == "__main__":
    if len(sys.argv) < 7: raise SystemExit(__doc__)
    main(*sys.argv[1:])
