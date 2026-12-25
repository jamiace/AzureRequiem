# -*- coding: utf-8 -*-
"""固定在世界座標的雲：做「擺放圖」（4096²，可重複，一格約 21 m）。
哪裡雲多沿用連片層積雲組的 R 圖（現用R_4096.npy）；一朵朵雲用統計擺放：小的多、大的少、成群，一朵由幾個雲泡組成。
輸出 T_AzrWorldCloud.npy／.png，u16 RGBA：R 雲頂高出雲底多少（÷3000 m，0＝沒雲）、G 到雲邊的水平距離（÷1200 m）、B 雲底起伏（0.5＝不動，±150 m）、A 結實程度（0 散碎、1 花椰菜）
用法：python3 make_map.py <輸出資料夾> [--seed 5] [--cov 0.5]"""
import os, argparse, subprocess, numpy as np
from scipy import ndimage as nd
from numba import njit
from PIL import Image
N = 4096; KM = 87.1; PX = KM * 1000 / N
RMAP = "/mnt/project-files/Azure_Requiem/ue_cloud_out/連片層積雲/現用R_4096.npy"


@njit(cache=True)
def stamp(H, C, X, Y, RX, RY, CA, SA, HT, K):
    """圓頂疊圓頂，軟性取最大；C 是結實程度"""
    n = H.shape[0]
    for i in range(len(X)):
        rr = int(max(RX[i], RY[i]) + 2); x0 = int(X[i]); y0 = int(Y[i])
        for dy in range(-rr, rr + 1):
            for dx in range(-rr, rr + 1):
                fx = dx + x0 - X[i]; fy = dy + y0 - Y[i]
                u = (fx * CA[i] + fy * SA[i]) / RX[i]; v = (-fx * SA[i] + fy * CA[i]) / RY[i]; q = u * u + v * v
                if q >= 1: continue
                h = HT[i] * (1 - .45 * q - .55 * q * q); a = (y0 + dy) % n; b = (x0 + dx) % n; o = H[a, b]
                m = max(o, h); s = K * max(0.0, 1 - abs(o - h) / (3 * K)) ** 2 * (1 if o > 0 else 0) * (1 - q)
                if h > o: C[a, b] = i
                H[a, b] = m + s


def build(seed, cov, cap=2000., big=1.0):
    rng = np.random.default_rng(seed); R = np.load(RMAP).astype("f4")
    g = lambda a, m: nd.gaussian_filter(a, m / PX, mode="wrap")
    n_ = lambda m: (lambda a: a / a.std())(g(rng.standard_normal((N, N)).astype("f4"), m)); mac = (lambda a: a / a.std())(g(R, 1500) - .5) + .75 * n_(1500) + .55 * n_(650); mac = np.argsort(np.argsort(mac[::8, ::8].ravel())).reshape(N // 8, N // 8) / (N // 8) ** 2   # 拉平
    mac = np.clip(nd.zoom(mac, 8, order=1, mode="grid-wrap", grid_mode=True), 0, 1).astype("f4")
    w = np.clip((mac - (1 - cov)) / 0.35, 0, 1)      # 0＝開闊海面、1＝雲多
    # 一朵朵雲：半徑冪次分布，成群
    P = []; W = w + 0.05; cdf = np.cumsum(W[::8, ::8].ravel()); cdf /= cdf[-1]; n8 = N // 8
    nc = int(15000 * cov / 0.5)
    j = np.searchsorted(cdf, rng.random(nc)); cx, cy = (j % n8 + rng.random(nc)) * 8, (j // n8 + rng.random(nc)) * 8
    r = 130 * (1 - rng.random(nc)) ** (-1 / 1.75); r = np.minimum(r, 1500 * big)      # 雲的半徑 m
    lw = w[cy.astype(int) % N, cx.astype(int) % N]; r *= 0.55 + 0.75 * lw
    for x, y, rc, l in zip(cx, cy, r, lw):
        k = max(1, int(rng.poisson(1 + (rc / 210) ** 1.45))); k = min(k, 60); ang = rng.normal(0, .45); vig = rng.lognormal(0, .33)
        top = min((0.72 * rc ** 0.98 + 70) * vig, cap)
        for _ in range(k):
            q = np.sqrt(rng.random()) * rc if k > 1 else 0.; t = rng.random() * 2 * np.pi; ex = q * np.cos(t) * 1.55; ey = q * np.sin(t) * .8
            s = 1 - .60 * (q / rc) ** 2.4 if k > 1 else 1.; rb = np.clip(rc * rng.uniform(.28, .62) * (0.6 + .5 * s), 60, 720) if k > 1 else rc
            P.append((x + (ex * np.cos(ang) - ey * np.sin(ang)) / PX, y + (ex * np.sin(ang) + ey * np.cos(ang)) / PX, rb * rng.uniform(1., 1.45) / PX, rb / PX, ang + rng.normal(0, .5), max(top * s * rng.uniform(.5, 1.05), 0.5 * rb)))
    P = np.array(P); H = np.zeros((N, N), "f4"); C = np.zeros((N, N), "f4"); P = P[np.argsort(-P[:, 5])]
    stamp(H, C, P[:, 0], P[:, 1], np.maximum(P[:, 2], 2.5), np.maximum(P[:, 3], 2.5), np.cos(P[:, 4]), np.sin(P[:, 4]), P[:, 5], 70.)
    # 雲多的地方底下連成一片（層積雲），厚薄跟著 R 的細紋
    sh = np.clip((mac - (1 - cov * .62)) / .22, 0, 1); f = g(R, 60) - g(R, 900); sheet = (sh * 260 + 620 * f * (sh > 0) - 90) * (sh > .02); H = np.maximum(H, np.clip(sheet, 0, None)) + .35 * np.minimum(H, np.clip(sheet, 0, None))
    H = nd.gaussian_filter(H, 2.5, mode="wrap"); H[H < 25] = 0
    pad = 80; M = np.pad(H > 0, pad, mode="wrap"); D = nd.distance_transform_edt(M)[pad:-pad, pad:-pad] * PX; O = nd.distance_transform_edt(~M)[pad:-pad, pad:-pad] * PX; E = nd.gaussian_filter(D - O, 2.0, mode="wrap")      # 有正負的水平距離
    base = 0.5 + 0.5 * np.clip((g(rng.standard_normal((N, N)).astype("f4"), 1400) * 1400 / PX * 3.5) * .5, -1, 1)
    sol = np.clip(g(np.clip(H / 700, 0, 1), 120), 0, 1)
    return H, E, base, sol


if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("out"); a.add_argument("--seed", type=int, default=5); a.add_argument("--cov", type=float, default=.5); a.add_argument("--cap", type=float, default=2000); a.add_argument("--big", type=float, default=1.); a = a.parse_args(); os.makedirs(a.out, exist_ok=True)
    H, E, b, s = build(a.seed, a.cov, a.cap, a.big); print("蓋住", (H > 0).mean(), "最高", H.max(), "雲頂 50/90/99%", np.percentile(H[H > 0], [50, 90, 99]))
    q = lambda v: np.round(np.clip(v, 0, 1) * 65535).astype("u2"); T = np.stack([q(H / 3000), q(E / 2400 + .5), q(b), q(s)], -1); np.save(a.out + "/T_AzrWorldCloud.npy", T); T.astype("<u2").tofile(a.out + "/map.u16"); subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba64le", "-s", "4096x4096", "-i", a.out + "/map.u16", "-pix_fmt", "rgba64be", a.out + "/T_AzrWorldCloud.png"], check=True)
    Image.fromarray((np.clip(H[:2048, :2048] / 1500, 0, 1) ** .7 * 255).astype("u1")).save(a.out + "/map_look.png")
