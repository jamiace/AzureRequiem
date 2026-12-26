# -*- coding: utf-8 -*-
"""排繞島路線：正面飛向島 → 繞著飛 → 爬高從雲上往下看，鏡頭一直看著島。挑的是雲最不擋島、太陽在側面、至少 15 秒看得到山頂、又不撞山的走法；不改雲，雲形一換要重跑。
用法：island_find.py <S.u8> <T_AzrFogGround.png> <時刻> [種子=1] [跑幾秒=60] [水平視角=60]
印出 flight_path.py 用的一條路線。需要 numpy、Pillow"""
import os, random, sys, time, numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import flight_path as F, route_opt as R
from sunset_find import ground, sun
FT = .3048; TGT = [(12000, 1000), (9000, -3500), (6500, -7500), (5000, -13000), (4500, -19000), (0, -6500), (-4500, -5500), (7500, 2000), (2150, -9250)]      # 島上八個地方，最後一個是山頂（北 m, 東 m）


def main(vol, png, hour, seed=1, secs=60, hfov=60):
    S = np.memmap(vol, np.uint8, "r").reshape(64, 2048, 2048); img = np.asarray(Image.open(png))[..., 0] / 255. * 2000; rnd = random.Random(int(seed)); hour, half = float(hour), float(hfov) / 2; T = np.array(TGT, float); T = np.column_stack([T, ground(img, T[:, 0], T[:, 1]) + 60]); saz = sun(hour)[0]

    def route(x): return dict(start=tuple(x[:4]), ms=190, hour=[(0, hour)], look=(x[4], x[5], x[6]), bank=.3, legs=[(20, x[7], x[8], "look"), (25, x[9], x[10], "look"), (25, x[11], x[12], "look"), (25, x[13], x[14], "look"), (20, 0, x[15], "look")])

    def cost(x, full=False):
        q = F.build(route(x)); g = q[::180]; clear = g[:, 3] - np.max([ground(img, g[:, 1] + a, g[:, 2] + b) for a in (-400, 0, 400) for b in (-400, 0, 400)], 0); see = np.zeros(len(g)); s = np.linspace(.02, 1, 110); peak = []
        for i, r in enumerate(g):
            d = T - r[1:4]; L = np.linalg.norm(d, axis=1); w = np.abs((np.degrees(np.arctan2(d[:, 1], d[:, 0])) - r[4] + 180) % 360 - 180) < half; p = r[1:4] + d[:, None] * s[:, None]; m = np.empty((*p.shape[:2], 4)); m[..., 0] = r[0]; m[..., 1:] = p
            th = (np.clip(R.dist(S, m.reshape(-1, 4)).reshape(m.shape[:2]) / 40 + .5, 0, 1).mean(1) * L); hide = (ground(img, p[:, :-3, 0], p[:, :-3, 1]) > p[:, :-3, 2]).any(1); peak.append(w * ~hide * np.exp(-th / 80)); see[i] = (w * ~hide * np.exp(-th / 150) * np.clip(L / 3000, 0, 1) * np.clip(14000 / L, 0, 1)).sum() / 3
        top = np.array([L_[8] for L_ in peak]); run = best_ = 0
        for v in top: run = run + 1 if v > .8 else 0; best_ = max(best_, run)
        see = np.minimum(see, 1); _, d, near = R.view(S, q); rel = np.radians(g[:, 4] - saz); front = np.clip(-np.cos(rel), -1, 1)      # 太陽在側面，山才有亮面暗面
        big = np.zeros(len(g)); az_ = np.arange(-half, half + .1, half / 8); rr = np.geomspace(500, 26000, 60)
        for i, r in enumerate(g):
            w_ = np.radians(r[4] + az_)[:, None]; G = ground(img, r[1] + np.cos(w_) * rr, r[2] + np.sin(w_) * rr); el_ = np.degrees(np.arctan2(G - r[3], rr)); on = G > 5; big[i] = np.where(on.any(1), np.where(on, el_, -99).max(1) - np.maximum(np.where(on, el_, 99).min(1), r[5] - 22), 0).clip(0, 30).mean()      # 島在畫面裡平均佔幾度高
        mid = (g[:, 0] > 30) & (g[:, 0] < 95); c = np.clip(9 - big[mid], 0, 9).mean() * 1.6 + np.clip(4 - big, 0, 4).mean() * .8 + max(5 - best_, 0) * 1.5 + (1 - see).sum() / len(g) * 10 + (near ** 1.5).mean() * 12 + np.clip((250 - clear) / 100, 0, 5).sum() + np.clip(np.abs(front) - .55, 0, 1).mean() * 14 + max(abs(q[-1, 3] - 3400) - 300, 0) / 200 + np.clip((np.abs(np.diff(g[:, 4])) - 18) / 6, 0, 9).sum() + np.clip(np.abs(q[:, 5]).max() - 40, 0, 50) / 5
        return (c, see, near, clear, q) if full else c

    def new():
        a = rnd.uniform(0, 2 * np.pi); D = rnd.uniform(13000, 19000); n, e = 5500 + D * np.cos(a), -6500 + D * np.sin(a); return [n / FT, e / FT, rnd.uniform(1500, 3500), (np.degrees(a) + 180 + rnd.uniform(-15, 15)) % 360, 5500., -6500., 700., 1, 0, 3, rnd.uniform(-3, 3), 10, rnd.uniform(-3, 3), 14, rnd.uniform(-3, 3), rnd.uniform(-2, 2)]
    sd = [5000, 5000, 200, 8, 900, 900, 150, 1.5, .4, 2, .7, 3, .8, 3, .8, .7]

    def ev(x):
        for i in (7, 9, 11, 13): x[i] = min(max(x[i], -4), 22)
        for i in (8, 10, 12, 14, 15): x[i] = min(max(x[i], -3.2), 3.2)
        x[2] = min(max(x[2], 1200), 4500); x[6] = min(max(x[6], 300), 1300)
        try: return cost(x)
        except SystemExit: return 1e9
    OLD = [45842.0, -54473.0, 1317.1, 244.7, 2634, -1102, 820, -2.22, -3.2, 12.97, 1.33, 4.39, 3.2, 22.0, -3.1, 1.1]      # 上一條好路線也當起點
    t0 = time.time(); pool = sorted((ev(x), x) for x in [list(OLD)] + [new() for _ in range(40)])[:5]; best = pool[0]
    while time.time() - t0 < float(secs):
        t = 1.2 * (1 - (time.time() - t0) / float(secs)) + .03
        for j, (c, x) in enumerate(pool):
            y = list(x)
            for i in rnd.sample(range(16), rnd.choice([1, 2, 3])): y[i] += rnd.gauss(0, sd[i])
            d = ev(y)
            if d < c or rnd.random() < np.exp((c - d) / t): pool[j] = (d, y)
            if d < best[0]: best = (d, y)
    c, see, near, clear, q = cost(best[1], True); r = route(best[1])
    print("代價 %.2f；太陽方位 %.0f；每 3 秒看得到多少島 %s\n最靠近雲 %.2f，離地最低 %.0f ft，高度 %.0f～%.0f ft\n%s" % (c, saz, " ".join("%.1f" % s for s in see), near.max(), clear.min() / FT, q[:, 3].min() / FT, q[:, 3].max() / FT, dict(start=tuple(round(float(v), 1) for v in r["start"]), ms=190, hour=r["hour"], look=tuple(round(float(v)) for v in r["look"]), bank=.3, legs=[(l[0], round(float(l[1]), 2), round(float(l[2]), 2), "look") for l in r["legs"]])))


if __name__ == "__main__":
    if len(sys.argv) < 4: raise SystemExit(__doc__)
    main(*sys.argv[1:])
