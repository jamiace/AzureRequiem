# -*- coding: utf-8 -*-
"""找看得到完整日落的位置：朝太陽平飛一段，太陽從高處一路落到海平線，沿路視線有多少被雲擋住；同時看島在不在畫面裡、有沒有擋住太陽。
不改雲，只挑本來就有開口的地方。雲形、風、日期一改就要重跑。
用法：sunset_find.py <S.u8> <T_AzrFogGround.png> [飛幾秒=45] [起飛後第幾秒開始=0] [水平視角=50]
      sunset_find.py plan <S.u8> <T_AzrFogGround.png> [種子=1] [跑幾秒=60]
        一鏡到底的日落路線：雲頂上看太陽變橘，從雲縫下降，到雲底下看太陽碰海平線、沉下去。印出 flight_path.py 用的一條路線
低空時太陽高於約 1 度，視線要在雲層裡走 30 km 以上，雲量四成就幾乎一定被擋（12-26 量過 1,763 個起點，沒有一個例外）；低於約 0.7 度才從雲底下露出來。所以前半在雲上看，後半在雲下看。
印出：起點（北 ft, 東 ft, 高 ft, 方位）、太陽露出的比例（每個時刻）、島在畫面的左右位置與高度（度）。需要 numpy、Pillow"""
import os, sys, numpy as np
from PIL import Image
sys.path[:0] = [os.path.dirname(os.path.abspath(__file__)), os.path.join(os.path.dirname(os.path.abspath(__file__)), "../sunlight")]
import route_opt as R
FT, MS = .3048, 130.
ISL_N, ISL_E, HALF = 4000., -6000., 16625.      # AzrIslandData 第一筆（El Hierro）的中心與半寬，m
HOURS = np.array([17.75, 17.85, 17.95, 18.0, 18.05, 18.1, 18.13, 18.16])      # 平均分在這一段裡


def ground(img, n, e):
    """島的地面高（m），海與範圍外＝0"""
    N = img.shape[0]; r = ((ISL_N + HALF - n) / (2 * HALF) * N).astype(int); c = ((e - ISL_E + HALF) / (2 * HALF) * N).astype(int)
    ok = (r >= 0) & (r < N) & (c >= 0) & (c < N); return np.where(ok, img[np.clip(r, 0, N - 1), np.clip(c, 0, N - 1)], 0)


def sun(h):
    import light; return light.when(h)[:2]


def shown(el, z):
    """太陽畫在平視線上幾度（天空抬過，見 ue/Shaders/AzrFlatSky.ush 的 AzrFlatSky_Shown）"""
    h = z / 1000; k = np.degrees(np.arctan(np.sqrt(h * (12720 + h)) / 6360)) - .05; q = el
    for _ in range(4): q = el + k * np.clip(1 - np.maximum(q, 0) / 40.1, 0, 1) ** 2
    return q


def march(S, img, P, az, el, t):
    """沿視線的雲厚（m）與有沒有撞到島。P＝(m,3)"""
    a, e = np.radians(az), np.radians(el); d = np.array([np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e)]); st = 120.; r = np.arange(1, 1250) * st
    q = np.empty((len(P), len(r), 4)); q[..., 0] = t; q[..., 1:3] = P[:, None, :2] + d[:2] * r[:, None]; q[..., 3] = P[:, 2:] + d[2] * r
    z = q[..., 3]; use = (z > 650) & (z < 2800); th = np.full(z.shape, -400.); th[use] = R.dist(S, q[use]); isl = (ground(img, q[..., 1], q[..., 2]) > np.maximum(z, 0)).any(1)
    return (np.clip(th / 40 + .5, 0, 1) * st).sum(1), isl


def main(vol, png, secs=45, t0=0, hfov=50):
    secs, t0, hfov = float(secs), float(t0), float(hfov); S = np.memmap(vol, np.uint8, "r").reshape(64, 2048, 2048); img = np.asarray(Image.open(png))[..., 0] / 255. * 2000
    pos = [sun(h) for h in HOURS]; mid = pos[4][0]; f = np.array([np.cos(np.radians(mid)), np.sin(np.radians(mid))]); print("太陽（方位, 仰角）：" + "  ".join("%.2f 時 %.1f, %.1f" % (h, *p) for h, p in zip(HOURS, pos)))
    n, e = np.meshgrid(np.arange(-26000, 34001, 1000.), np.arange(4000, 46001, 1500.), indexing="ij")
    for z in (150., 450., 3100.):
        P = np.stack([n.ravel(), e.ravel(), np.full(n.size, z)], 1); P = P[ground(img, P[:, 0], P[:, 1]) <= 0]; see = []
        for k, (az, el) in enumerate(pos):
            u = k / (len(pos) - 1) * secs; q = P.copy(); q[:, :2] += f * MS * u; e0 = max(el, -.35 if z < 1000 else -1.5); th, isl = march(S, img, q, az, e0, t0 + u); see.append(np.where(isl, 0, np.exp(-th / 60)))
        see = np.array(see).T; az = np.arange(-hfov / 2, hfov / 2 + .1, 2.5); top = np.zeros((len(P), len(az)))
        for j, a in enumerate(az):      # 島的輪廓：每個方位最高的仰角
            w = np.radians(mid + a); r = np.arange(500, 45000, 250.); g = ground(img, P[:, :1] + np.cos(w) * r, P[:, 1:2] + np.sin(w) * r); top[:, j] = np.degrees(np.arctan2(np.where(g > 0, g - z, -1e5), r)).max(1)
        up = np.where(top > -3, top + 3 if z > 1000 else top, 0).clip(0, 12); area = up.mean(1); score = see.mean(1) + see.min(1) + np.clip(area, 0, 1.5) * .5
        print("\n高 %.0f ft：太陽全程露出七成以上的起點 %d / %d" % (z / FT, (see.min(1) > .7).sum(), len(P)))
        for i in np.argsort(-score)[:6]:
            v = np.nonzero(top[i] > (-3 if z > 1000 else .3))[0]
            print("  start=(%.0f, %.0f, %.0f, %.1f)  露出 %s  島 %s" % (P[i, 0] / FT, P[i, 1] / FT, z / FT, mid, " ".join("%.2f" % x for x in see[i]), "左右 %.0f～%.0f 度、最高 %.1f 度" % (az[v[0]], az[v[-1]], top[i].max()) if len(v) else "不在畫面"))


def plan(vol, png, seed=1, secs=60):
    import random, time; import flight_path as F
    S = np.memmap(vol, np.uint8, "r").reshape(64, 2048, 2048); img = np.asarray(Image.open(png))[..., 0] / 255. * 2000; rnd = random.Random(int(seed)); hs = np.arange(17.6, 18.36, .01); tab = np.array([sun(h) for h in hs])
    hour = [(0, 17.78), (38, 17.87), (76, 17.94), (120, 18.11)]

    def route(x): return dict(start=(x[0], x[1], x[2], x[3]), ms=150, hour=hour, legs=[(x[4], 0, 0), (6, -10, x[5]), (x[6], x[7], x[8]), (6, -8, x[9]), (120 - 12 - x[4] - x[6], 0, x[10])])

    def cost(x, full=False):
        q = F.build(route(x)); k = np.arange(0, len(q), 120); g = q[k]; az, el = (np.interp(g[:, 7], hs, tab[:, j]) for j in (0, 1)); see = np.empty(len(k))
        for i in range(len(k)): th, isl = march(S, img, g[i:i + 1, 1:4], az[i], max(shown(el[i], g[i, 3]), .1), g[i, 0]); see[i] = 0 if isl[0] else np.exp(-th[0] / 60)
        up = shown(el, g[:, 3]) > -.25; _, d, near = R.view(S, q); dyaw = abs((g[:, 4] - az + 180) % 360 - 180); land = ground(img, g[:, 1], g[:, 2])
        c = ((1 - see) * up * np.where((g[:, 0] > 40) & (g[:, 0] < 78), .4, 1.)).sum() + (near ** 1.5).sum() * .25 + np.clip((d + 60) / 60, 0, 1).sum() * .2 + np.clip(dyaw - 14, 0, 90).sum() * .15 + (np.clip(land + 150 - g[:, 3], 0, 500) / 50).sum() + max(abs(q[-1, 3] - 330) - 60, 0) / 20
        w = [np.radians(az[-1] + a) for a in range(-22, 23, 4)]; r = np.arange(1000, 40000, 500.); c -= .12 * sum((ground(img, g[-1, 1] + np.cos(a) * r, g[-1, 2] + np.sin(a) * r) > g[-1, 3]).any() for a in w)      # 島要在畫面裡
        return (c, see, el, up, near, q) if full else c
    def new(): return [rnd.uniform(-90000, 90000), rnd.uniform(70000, 190000), rnd.uniform(9600, 11500), rnd.uniform(262, 278), rnd.uniform(28, 34), 0., rnd.uniform(33, 40), rnd.uniform(-60, -30), 0., 0., 0.]
    sd = [6000, 6000, 400, 4, 3, 1.5, 2, 5, 1.2, 1.5, .15]; lo = [-1e6, -1e6, 9400, 255, 26, -4, 31, -36, -3, -4, -.4]; hi = [1e6, 1e6, 12000, 285, 36, 4, 42, -20, 3, 4, .4]

    def fit(x):      # 下降的角度由起點高度決定，終點約 1,080 ft
        need = x[2] * FT - 330 - 150 * 6 * (np.sin(np.radians(10)) + np.sin(np.radians(8))); s = need / (150 * x[6]); x[7] = -float(np.degrees(np.arcsin(min(max(s, .1), .6)))); return x

    def ev(x):
        try: return cost(x)
        except SystemExit: return 1e9
    t0 = time.time(); pool = sorted((ev(x), x) for x in (fit(new()) for _ in range(60)))[:4]; best = pool[0]
    while time.time() - t0 < float(secs):
        T = .6 * (1 - (time.time() - t0) / float(secs)) + .02
        for j, (c, x) in enumerate(pool):
            y = list(x)
            for i in rnd.sample([0, 1, 2, 3, 4, 5, 6, 8, 9, 10], rnd.choice([1, 2, 3])): y[i] = min(max(y[i] + rnd.gauss(0, sd[i]), lo[i]), hi[i])
            fit(y); d = ev(y)
            if d < c or rnd.random() < np.exp((c - d) / T): pool[j] = (d, y)
            if d < best[0]: best = (d, y)
    c, see, el, up, near, q = cost(best[1], True); r = route(best[1]); print("代價 %.2f；看得到太陽的比例（每 2 秒，- ＝已沉下去）\n%s\n最靠近雲：%.2f（0～1，視野被近雲佔多少）\n%s" % (c, " ".join("%.1f" % s if u else "-" for s, u in zip(see, up)), near.max(), dict(start=tuple(round(v, 1) for v in r["start"]), ms=150, hour=hour, legs=[tuple(round(v, 2) for v in l) for l in r["legs"]])))


if __name__ == "__main__":
    if sys.argv[1:2] == ["plan"] and len(sys.argv) > 3: plan(*sys.argv[2:]); sys.exit()
    if len(sys.argv) < 3: raise SystemExit(__doc__)
    main(*sys.argv[1:])
