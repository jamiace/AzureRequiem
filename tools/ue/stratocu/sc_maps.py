# -*- coding: utf-8 -*-
"""連片斜向層積雲的分布圖，四種差很多的做法（都從同一張大布局出發，才比得出做法的差別）：
  A 雜訊帶（對照組）  B 大氣模擬算出的雲水厚度  C 布局被亂流帶著走、拉出絲和撕裂的邊  D 大小懸殊的雲胞往外鼓、併成一片
  F 定案：A 的布局＋B 的紋理＋一點 C
  輸出 4096×4096 float32，0～1 均勻分布，四邊無縫，一張 64 km。用法：python sc_maps.py <A|B|C|D|F> <輸出.npy> [布局種子] [B、F 用的模擬.npz]"""
import os, sys
import numpy as np
from scipy import ndimage as nd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sc_layout import fld, warp
from sc_paint import painted
KM, OUT = 64.0, 4096
BAND = .30      # 帶子和走向差幾弧度（斜的來源）


def up(a, n=OUT):
    k = n // a.shape[0]
    if k == 1: return a
    p = 8; return nd.zoom(np.pad(a, p, "wrap"), k, order=3, grid_mode=True, mode="nearest")[p * k:-p * k, p * k:-p * k].astype(np.float32)


def uniform(a, floor=.060):
    """去掉比 60 m 還細的顆粒，再攤平成 0～1 均勻分布"""
    s = floor * a.shape[0] / KM / 2.355; a = nd.gaussian_filter(a.astype(np.float32), s, mode="wrap")
    a = a + 1e-6 * np.random.default_rng(0).normal(size=a.shape).astype(np.float32)
    r = np.empty(a.size, np.float32); r[np.argsort(a.ravel(), kind="stable")] = np.linspace(0, 1, a.size, dtype=np.float32); return r.reshape(a.shape)


def raw_layout(seed, n):
    # 布局固定在 1024 上算，任何解析度都是同一張
    return up(painted(seed), n)


def std(a): return (a - a.mean()) / a.std()


def turb(a, seed, steps=14, lo=.25, hi=3.5, amp=.55, n=2048):
    """亂流帶著走：每一步的流場都變一點，回溯總位移後只取樣一次，邊緣不會糊"""
    R = np.random.default_rng(seed + 50); p0, p1 = (fld(R, lo, hi, 3.6, n=n, km=KM) for _ in range(2)); px = n / KM
    X = np.zeros((n, n), np.float32); Y = X.copy()
    for i in range(steps):
        th = i / steps * 1.2; p = np.cos(th) * p0 + np.sin(th) * p1; u = np.roll(p, -1, 0) - np.roll(p, 1, 0); v = -(np.roll(p, -1, 1) - np.roll(p, 1, 1))
        s = np.sqrt((u * u + v * v).mean()); u, v = u / s * amp / steps * 1.5, v / s * amp / steps
        X, Y = X + 0, Y + 0; X, Y = u + warp(X, u, v, KM), v + warp(Y, u, v, KM)
    return warp(a, X, Y, KM)


def m_a(seed): return (raw_layout(seed, OUT) + .10 * fld(np.random.default_rng(seed + 3), .06, .8, 1.6, 1.6, 1.0, BAND, OUT, KM)).astype(np.float32)


def les_tex(f):
    """模擬的雲水厚度 → 只留雲胞與雲縫的紋理（平均 0、標準差 1）"""
    z = np.load(f); dz = 1800. / z["ql"].shape[0]; l = z["ql"].sum(0) * dz * 1000.0; n = l.shape[0]; t = np.log(1 + l / 25.0)
    return std(t - nd.gaussian_filter(t, 1.2 * n / KM, mode="wrap")).astype(np.float32)


def m_b(seed, f): t = les_tex(f); return up((raw_layout(seed, 1024)[::1024 // t.shape[0], ::1024 // t.shape[0]] + .45 * t).astype(np.float32))


def m_f(seed, f):
    """定案：布局＋模擬的紋理（一區多、一區少，不會整片一樣大）＋少量細雜訊，最後被亂流輕輕帶一下"""
    R = np.random.default_rng(seed + 40); n = 2048; k = np.clip(.5 + .55 * fld(R, 3, 16, 2.4, n=n, km=KM), 0, 1.15)
    a = raw_layout(seed, n) + .26 * k * np.clip(up(les_tex(f), n), -2.5, 2) + (.05 + .07 * (1 - np.minimum(k, 1))) * fld(R, .06, .8, 1.6, 1.8, 1.0, BAND, n, KM)
    return up(turb(a.astype(np.float32), seed, amp=.14, lo=.2, hi=2.5))


def m_c(seed):
    a = nd.gaussian_filter(raw_layout(seed, 2048), 2, mode="wrap"); R = np.random.default_rng(seed + 9)
    a = std(a) + .15 * fld(R, .12, 2.5, 1.8, 1.8, 1.0, BAND, 2048, KM)
    return up(turb(a.astype(np.float32), seed))


def cells(lay, seed, n=2048):
    R = np.random.default_rng(seed + 77); px = n / KM; H = np.full((n, n), -3.0, np.float32); c, s = np.cos(BAND), np.sin(BAND)
    for r0, cnt in ((2.4, 300), (1.2, 1700), (.6, 6500), (.3, 20000)):
        for _ in range(cnt):
            x, y = R.uniform(0, n, 2); b = lay[int(y), int(x)]
            if b < -.9 + .25 * R.normal(): continue
            r = r0 * R.lognormal(0, .28); ar = R.uniform(1.2, 2.3); w = int(r * ar * px) + 1
            ix = np.arange(int(x) - w, int(x) + w + 1); iy = np.arange(int(y) - w, int(y) + w + 1); X = (ix - x)[None] / px; Y = (iy - y)[:, None] / px
            q = ((X * c + Y * s) / (r * ar)) ** 2 + ((-X * s + Y * c) / r) ** 2
            v = np.where(q < 1, b + .55 * r0 ** .45 * (np.sqrt(np.clip(1 - q, 0, 1)) - .55), -9).astype(np.float32); g = np.ix_(iy % n, ix % n); H[g] = np.maximum(H[g], v)
    return H


def m_d(seed):
    lay = std(nd.gaussian_filter(raw_layout(seed, 2048), 10, mode="wrap")); R = np.random.default_rng(seed + 5); w = [fld(R, .3, 5, 2.4, n=2048, km=KM) for _ in range(2)]
    return up(warp(cells(lay, seed), .28 * w[0], .28 * w[1], KM))


if __name__ == "__main__":
    k, out = sys.argv[1], sys.argv[2]; seed = int(sys.argv[3]) if len(sys.argv) > 3 else 3
    a = (m_b if k == "B" else m_f)(seed, sys.argv[4]) if k in "BF" else dict(A=m_a, C=m_c, D=m_d)[k](seed)
    np.save(out, uniform(a))
