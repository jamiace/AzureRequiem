# -*- coding: utf-8 -*-
"""連片斜向層積雲的平面布局（可重複，一張 64 km）：有走向的寬帶、大小懸殊的藍洞、往帶邊撕開。
  回傳值大約 −3～1.5：>0 是雲，數字越大越厚。x＝走向。用法：python sc_layout.py <輸出.npy> [種子] [雲量]"""
import sys
import numpy as np
from scipy import ndimage as nd
N, KM = 1024, 64.0


def fld(R, lo, hi, slope, ax=1.0, ay=1.0, ang=0.0, n=N, km=KM):
    f = np.fft.fftfreq(n, 1 / n) / km; X, Y = np.meshgrid(f, f); c, s = np.cos(ang), np.sin(ang)
    X, Y = c * X + s * Y, -s * X + c * Y; k = np.hypot(X * ax, Y * ay) + 1e-9
    a = k ** -(slope / 2 + 1) * np.exp(-(k * lo) ** 2) * (1 - np.exp(-(k * hi) ** 4))
    h = np.fft.ifft2(a * np.fft.fft2(R.normal(size=(n, n)))).real
    return ((h - h.mean()) / h.std()).astype(np.float32)


def warp(a, dx, dy, km=KM):
    n = a.shape[0]; p = n / km; y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    return nd.map_coordinates(a, [y + dy * p, x + dx * p], order=1, mode="grid-wrap")


def layout(seed=3, cover=.62, n=N, km=KM):
    R = np.random.default_rng(seed); F = lambda *a, **k: fld(R, *a, n=n, km=km, **k)
    b = F(.7, 4.6, 2.2, 1.9, 1.0, .30)                  # 順著走向拉長的寬帶，和走向差十幾度，才會斜
    clus = F(4, 45, 2.4); w = [F(1.6, 11, 2.6) for _ in range(2)] + [F(.35, 2.5, 2.0) for _ in range(2)]
    st = F(.35, 2.6, 1.8, 2.6, 1.0, .42); m = F(3, 20, 2.4)      # 一段一段的長條縫：有的地方多、有的地方沒有
    b = warp(b + .14 * clus, .55 * w[0], .55 * w[1], km)
    b = b + .34 * warp(st, .22 * w[0] + .07 * w[2], .22 * w[1] + .07 * w[3], km) * np.clip(.5 + .6 * m, 0, 1.6)
    b = (b - np.percentile(b, 100 * (1 - cover))) / b.std()
    return np.clip(np.where(b > 0, b * .75, b * 2.2), -3.0, 1.5).astype(np.float32)


if __name__ == "__main__":
    l = layout(int(sys.argv[2]) if len(sys.argv) > 2 else 3, float(sys.argv[3]) if len(sys.argv) > 3 else .64); np.save(sys.argv[1], l)
    from PIL import Image; Image.fromarray(np.uint8(np.clip((l + 3) / 4.5, 0, 1) * 255)).save(sys.argv[1].replace(".npy", ".png"))
