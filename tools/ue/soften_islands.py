# -*- coding: utf-8 -*-
"""把島上太陡的峭壁削緩，產生 Unreal 專用的高度檔（格式和 islands.bin 相同；原檔不動，網頁版照舊讀原檔）。
做法：從海邊往上走，每一公尺最多只能升高這麼多（山腳緩、越高越陡，每個地方的上限不同），超過的削掉。只削低、不墊高，所以海岸線和海底一格都不變。數值【提案】。
12/30：第二關六座島和 Santorini 的山頂、稜線保持網頁版高度（restore）。
用法：python tools/ue/soften_islands.py <islands.bin> <輸出 islands_soft.bin> [D01 或 D02]　第二關的六座島：islands_d02-32c5bb80.bin → islands_soft_d02.bin，最後加 D02。需要 numpy、scipy、numba"""
import os, re, sys
import numpy as np
from numba import njit
from scipy import ndimage as nd

HERE = os.path.dirname(os.path.abspath(__file__))
FOOT, TOP, RISE_M = 31.0, 46.0, 420.0       # 坡度上限（度）：山腳、高處、升到多高才放到最陡
HEAD = 11.0                                  # 少數岬角可以再陡幾度（還看得到一段岩壁，不是全島同一種坡）


def islands(stage="D01"):
    s = open(HERE + "/../../ue/Source/AzureRequiem/Sim/AzrIslandData.generated.h", encoding="utf-8").read(); at = [m.start() for m in re.finditer(r"ISLAND_HM\w*\(\)", s)] + [len(s)]; k = {"D01": 0, "D02": 1}[stage]; s = s[at[k]:at[k + 1]]
    return [(int(a), float(b), int(c), float(z)) for a, b, c, z in re.findall(r"\{(\d+), ([\d.]+), (\d+), [\d.]+, (-?[\d.]+), \"", s)]


def smooth_noise(n, cell, seed):
    """-1～1 左右的平滑起伏，cell＝一團幾格"""
    r = nd.gaussian_filter(np.random.default_rng(seed).normal(size=(n, n)), cell / 2.5, mode="wrap"); return np.clip(r / r.std() / 2, -1, 1)


@njit(cache=True)
def carve(h, lim_lo, lim_hi, dx):
    """h ≤ 每個鄰點 + 距離 × 那裡的坡度上限；來回掃到不再變"""
    n = h.shape[0]; O = ((-1, 0), (0, -1), (-1, -1), (-1, 1), (-1, 2), (-2, 1), (-1, -2), (-2, -1), (-1, 3), (-3, 1), (-1, -3), (-3, -1), (-2, 3), (-3, 2), (-2, -3), (-3, -2))
    for it in range(200):
        mx = 0.0
        for d in (1, -1):
            for a in range(n):
                i = a if d > 0 else n - 1 - a
                for b in range(n):
                    j = b if d > 0 else n - 1 - b
                    if h[i, j] <= 0: continue
                    v = h[i, j]
                    for p, q in O:
                        k, l = i + p * d, j + q * d
                        if 0 <= k < n and 0 <= l < n:
                            g = max(h[k, l], 0.0); t = min(g / RISE_M, 1.0); c = g + dx * np.sqrt(p * p + q * q) * (lim_lo[i, j] + (lim_hi[i, j] - lim_lo[i, j]) * t)
                            if c < v: v = c
                    if v < h[i, j]: mx = max(mx, h[i, j] - v); h[i, j] = v
        if mx < 0.05: break
    return h


def soften(raw, half, seed):
    n = raw.shape[0]; dx = 2 * half / (n - 1); a, b = smooth_noise(n, 900 / dx, seed), smooth_noise(n, 330 / dx, seed + 1); head = np.clip((smooth_noise(n, 1500 / dx, seed + 2) - 0.45) / 0.2, 0, 1)
    d = 5.0 * a + 2.5 * b + HEAD * head
    return carve(raw.astype(np.float64).copy(), np.tan(np.radians(FOOT + d)), np.tan(np.radians(TOP + d)), dx)


RIDGE = {"D01": (4,), "D02": (0, 1, 2, 3, 4, 5)}      # 這幾座的山頂、稜線保持網頁版高度（D01:4＝Santorini）；其他第一關的島照導演認可的樣子，不動
STEEP = 68.0                                 # 山頂、稜線會被削掉的地方，改用這個坡度上限（度）：山形照原本的地形，只收掉接近直立的牆【提案】


def ridges(raw, dx, rad=250.0):
    """山頂和稜線的格子：附近 250 m 內接近最高、起伏超過 40 m、高過全島最高點的 35%【提案】"""
    w = int(rad / dx); y, x = np.ogrid[-w:w + 1, -w:w + 1]; fp = x * x + y * y <= w * w; m = nd.maximum_filter(raw, footprint=fp); lo = nd.minimum_filter(np.maximum(raw, 0.0), footprint=fp)
    return (raw >= m - 0.12 * (m - lo)) & (raw > 0.35 * raw.max()) & (m - lo > 40.0)


def lost(raw, h, dx):
    """0～1：哪裡的稜線被削掉（少 8 m 以上），400 m 內整片算、到 900 m 漸漸收掉"""
    A = ridges(raw, dx) & (raw - h > 8.0)
    if not A.any(): return np.zeros_like(raw)
    t = np.clip((900.0 - nd.distance_transform_edt(~A) * dx) / 500.0, 0, 1); return t * t * (3 - 2 * t)


def restore(raw, h, dx):
    """削緩時從海邊往上算，緊貼著海的高山爬不到原來的高度，山頂會被削掉（Lord Howe 804 → 631 m）。那一帶改成照原本的地形，只收掉接近直立的牆"""
    lim = np.full_like(raw, np.tan(np.radians(STEEP))); return h + lost(raw, h, dx) * (np.maximum(carve(raw.astype(np.float64).copy(), lim, lim, dx), h) - h)


def slope(h, dx):
    a, b = np.gradient(h, dx); return np.degrees(np.arctan(np.hypot(a, b)))


if __name__ == "__main__":
    src = np.fromfile(sys.argv[1], "<u2"); out = src.copy(); stage = sys.argv[3] if len(sys.argv) > 3 else "D01"
    for k, (n, half, off, z0) in enumerate(islands(*sys.argv[3:4])):
        u = src[off:off + n * n].reshape(n, n); raw = u * 0.1 + z0; h = soften(raw, half, 100 * k + 7 + 5000 * (stage == "D02")); h = restore(raw, h, 2 * half / (n - 1)) if k in RIDGE[stage] else h; new = np.where(raw > 0, np.maximum(np.round((h - z0) * 10), np.floor(-z0 * 10) + 1), u).astype("<u2")      # 陸地最低留 0.1 m：海岸線不動
        out[off:off + n * n] = np.minimum(new, u).ravel(); L = raw > 2; f = new * 0.1 + z0; dx = 2 * half / (n - 1); s0, s1 = slope(raw, dx)[L], slope(f, dx)[L]
        assert ((raw > 0) == (f > 0)).all() and (np.minimum(new, u) <= u).all()
        print("第 %d 座：最高 %.0f → %.0f m，削掉最多 %.0f m；超過 45 度 %.1f%% → %.1f%%，超過 55 度 %.1f%% → %.1f%%" % (k, raw.max(), f.max(), (raw - f).max(), (s0 > 45).mean() * 100, (s1 > 45).mean() * 100, (s0 > 55).mean() * 100, (s1 > 55).mean() * 100))
    out.tofile(sys.argv[2])
