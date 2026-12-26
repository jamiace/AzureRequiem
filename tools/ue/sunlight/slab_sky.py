# -*- coding: utf-8 -*-
"""薄的平板雲從下面、旁邊看，天空光是從哪裡來的：光子追蹤對 AzrVolSun_MidSky（AzrCloudVolSun.ush）
用法：python3 slab_sky.py [時刻…]；印出每種厚度、看的角度的「追蹤」和「式子」（已乘曝光），最後是比值的中位和一成、九成"""
import sys, numpy as np, light as L
rng = np.random.default_rng(2); AX = np.array([294.9, 114.9, 204.9, 24.9])      # ＋U、−U、−V、＋V


def mc(tau, el, az, n=15000, g=.85):
    """從鏡頭倒著追：回傳至少撞過一次的光子離開時的方向"""
    e, a = np.radians(el), np.radians(az); d = np.tile([np.cos(e) * np.sin(a), np.cos(e) * np.cos(a), np.sin(e)], (n, 1)); z = np.zeros(n); sc = np.zeros(n, bool); live = np.ones(n, bool)
    while live.any():
        i = np.where(live)[0]; z[i] += d[i, 2] * -np.log(rng.random(len(i))); out = (z[i] < 0) | (z[i] > tau); live[i[out]] = False; i = i[~out]; sc[i] = True
        t = (1 - g * g) / (1 - g + 2 * g * rng.random(len(i))); c = (1 + g * g - t * t) / (2 * g); s = np.sqrt(np.maximum(1 - c * c, 0)); p = rng.random(len(i)) * 2 * np.pi; w = d[i]
        u = np.cross(np.where(abs(w[:, 2:3]) < .9, [[0, 0, 1.]], [[1., 0, 0]]), w); u /= np.linalg.norm(u, axis=1)[:, None]; v = np.cross(w, u); d[i] = w * c[:, None] + s[:, None] * (np.cos(p)[:, None] * u + np.sin(p)[:, None] * v)
    return d[sc]


def formula(down, b, tau, el, az):      # 同 AzrVolSun_MidSky（從下往上看）
    mu = np.sin(np.radians(el)); O = .45 + mu / (.04 + .03 * tau + .008 * tau * tau); x = np.clip((mu - .3) / .65, 0, 1); x = x * x * (3 - 2 * x); hi = x + (.72 - x) * tau / (tau + .7); ck = 1 / (1 + .45 * tau)
    w = np.maximum(np.cos(np.radians(az - AX)), 0) ** 2 * ck + .25 * (1 - ck); return down / (1 + O) + (b[0] * hi + (b[1:5] * w[:, None]).sum(0) * (1 - hi)) * O / (1 + O)


M = {(t, e, z): mc(t, e, z) for t in (.4, 1., 2., 3.5) for e in (8, 20, 45) for z in (281, 100)}; R = []
for h in [float(x) for x in sys.argv[1:]] or [16.8, 17.5, 17.84, 18.08, 18.14, 18.3, 18.6]:
    saz, el, _, _ = L.when(h); P = dict(L.SET); s2, E = L.dusk(el, P["sun"]); A = [L.Air(saz, s2, E, hz=L.haze(el), dh=L.dayhaze(el), tw=L.twi(el), o3=L.oz(el), se=el)]; k = 2. ** -L.exposure(L.meter(A, P), P, el)
    down, b = L.six(A, 294.9, 1.8, .35, P)[1], L.bands(A, 1.8, .35, P); r = (np.arange(64) - 31.5) / 32; S = L.six(A, 0., 7., .35, P, np.meshgrid(np.arange(72) * 5. + 2.5, np.sign(r) * r * r * 90))[0]; print("%.2f 時 太陽 %.1f 度" % (h, el))
    for (t, e, z), d in M.items():
        q = np.degrees(np.arcsin(np.clip(d[:, 2], -1, 1))); i = np.clip(np.round(np.sign(q) * np.sqrt(abs(q) / 90) * 32 + 31.5).astype(int), 0, 63); c = S[i, (np.degrees(np.arctan2(d[:, 0], d[:, 1])) % 360 / 5).astype(int) % 72].mean(0); f = formula(down, b, t, e, z); R.append(f / c)
        print("  厚 %.1f 仰角 %2d 方位 %3d 追蹤" % (t, e, z), np.round(c * k, 3), "式子", np.round(f * k, 3))
print("式子÷追蹤：中位", np.round(np.median(R, 0), 2), "一成", np.round(np.quantile(R, .1, 0), 2), "九成", np.round(np.quantile(R, .9, 0), 2))
