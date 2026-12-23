"""立體雲形（第十輪）：一團一團的球從大到小往外長（大團上長中團、中團上長小團），排成彎彎的雲帶、大小懸殊、中間留白；整塊上下左右都不規則。
烤成可重複的 512×512×96 體積圖（44 km × 44 km × 7.68 km）。全部自己算，沒有外部素材。需要 numba、scipy。
用法：python tools/ue/make_cloud_shapes.py <輸出資料夾>
  T_AzrRealVol_Atlas.png 12×8 張 512²：R 到雲面的距離（−0.8～1.2 km → 0～1，正＝裡面）、G 在這朵雲裡的相對高度、B 看得到多少天空（0～1）、A 1
  z＝1.7 km 的那一片＝CloudBaseFt"""
import os, sys
import numpy as np
from numba import njit
from PIL import Image
from scipy import ndimage as nd

N, NZ, KM, DZ, Z0 = 512, 96, 44.0, 0.08, 1.7
DX = KM / N
R = np.random.default_rng(1223)
B = []      # x, y, z, r, 這朵雲的底、頂


def unit(up):
    v = R.normal(size=3); v[2] += up
    return v / np.linalg.norm(v)


def grow(p, r, lo, hi, up=0.35, rmin=0.085):
    # 往下長的比往上短，深度各處隨機 → 底部有高有低，不會整排停在同一個高度
    if p[2] < Z0:
        p = np.array([p[0], p[1], Z0 + (p[2] - Z0) * 0.6])
    if p[2] - r < R.uniform(0.3, 0.75):
        return
    B.append((*p, r, lo, hi))
    if r < rmin * 1.9:
        return
    for _ in range(int(R.integers(7, 12)) if r > 0.45 else int(R.integers(4, 8))):
        c = r * R.uniform(0.28, 0.58)
        if c < rmin:
            continue
        d = unit(up)
        grow(p + d * (r * R.uniform(0.78, 1.0)), c, lo, hi, up, rmin)


def plume(x, y, w, h, z=None):
    """w：身體半徑、h：從腰往上多高。沒有平底：身體是一堆高低不同的團，有的往下垂"""
    z = Z0 + R.normal() * 0.42 if z is None else z
    lo, hi = max(0.1, z - 0.9 * w - 0.2), z + h
    tilt = R.normal(size=2) * 0.35
    for _ in range(int(5 + 7 * w)):
        o = R.normal(size=2) * w * np.array([0.75, 0.55])
        r = w * R.uniform(0.26, 0.56)
        grow(np.array([x + o[0], y + o[1], z + float(np.clip(o @ tilt, -0.5, 0.8)) + R.normal() * 0.18 * w]), r, lo, hi, 0.2)
    p, r, lean = np.array([x, y, z + 0.2 * w]), w * 0.62, R.normal(size=2) * 0.12
    while p[2] + r * 0.6 < z + h and r > 0.16:
        grow(p.copy(), r * R.uniform(0.8, 1.2), lo, hi, 0.45)
        s = r * R.uniform(0.55, 0.95)
        p += np.array([lean[0] * s + R.normal() * 0.28 * r, lean[1] * s + R.normal() * 0.28 * r, s])
        r *= R.uniform(0.86, 1.1)


def wisps(x, y, z, s, n):
    """掉出來的碎雲：扁長的一小串"""
    for _ in range(n):
        a, q = R.uniform(0, 6.283), np.array([x, y, z]) + R.normal(size=3) * np.array([s, s, 0.2 * s + 0.15])
        r = min(0.4, 0.085 * np.exp(R.exponential(0.7)))
        for k in range(int(R.integers(4, 11))):
            grow(q + np.array([np.cos(a), np.sin(a), R.normal() * 0.35]) * k * r * 0.8 + R.normal(size=3) * r * np.array([0.7, 0.7, 0.4]), min(r, 0.42) * R.uniform(0.45, 1.1), q[2] - r, q[2] + r * 1.5, 0.1, 0.07)


def system(x, y, a, length, w, h, bend):
    """一整條雲帶：一頭細碎、一頭堆成大雲"""
    t, big = 0.0, R.uniform(0.55, 0.9)
    while t < length:
        k = np.exp(-((t / length - big) / 0.3) ** 2)
        ww = w * (0.22 + 0.78 * k) * R.uniform(0.7, 1.25)
        off = R.normal(size=2) * w * 0.55
        plume(x + off[0], y + off[1], ww, h * (0.12 + 0.88 * k * R.uniform(0.35, 1.0) ** 1.5) + 0.5 * ww, Z0 + 0.5 * np.sin(t / 2.7 + x) + R.normal() * 0.3)
        if R.random() < 0.75:
            wisps(x + R.normal() * w * 1.3, y + R.normal() * w * 1.3, Z0 + R.uniform(-0.6, 1.0) + 0.4 * h * k * R.random(), 0.8 * w, int(R.integers(1, 4)))
        s = ww * R.uniform(0.5, 1.05)
        a += bend * s + R.normal() * 0.12
        x, y, t = x + np.cos(a) * s, y + np.sin(a) * s, t + s


@njit(cache=True)
def splat(b, f, lo, hi):
    k = 0.05
    for i in range(b.shape[0]):
        x, y, z, r, l, h = b[i]
        m = r + 0.82
        for iz in range(max(0, int((z - m) / DZ)), min(NZ, int((z + m) / DZ) + 2)):
            for iy in range(int(np.floor((y - m) / DX)), int((y + m) / DX) + 2):
                for ix in range(int(np.floor((x - m) / DX)), int((x + m) / DX) + 2):
                    d = r - np.sqrt(((ix + .5) * DX - x) ** 2 + ((iy + .5) * DX - y) ** 2 + ((iz + .5) * DZ - z) ** 2)
                    if d < -0.82:
                        continue
                    a, c = iy % N, ix % N
                    o = f[iz, a, c]
                    if d > o:
                        lo[iz, a, c], hi[iz, a, c] = l, h
                    t = min(max(0.5 + 0.5 * (d - o) / k, 0.0), 1.0)
                    f[iz, a, c] = o + (d - o) * t + k * t * (1 - t)


def main(out):
    #       起點 x,y   方向  長  身寬 高  彎
    for s in ((3, 6, 0.5, 21, 2.3, 3.2, 0.05), (27, 4, 1.9, 15, 1.5, 1.8, -0.10), (8, 26, 0.1, 17, 1.2, 1.4, 0.11), (30, 29, 0.9, 13, 2.6, 4.2, -0.06), (20, 39, -0.3, 9, 0.6, 0.6, 0.15), (38, 16, 1.3, 7, 0.7, 0.9, 0.2), (14, 17, 2.4, 11, 1.1, 1.3, -0.12), (41, 38, 1.0, 12, 1.4, 2.6, 0.12)):
        system(*s)
    for _ in range(9):
        x, y = R.uniform(0, KM, 2); w = 0.22 * np.exp(R.exponential(0.5))
        plume(x, y, min(w, 0.9), w * R.uniform(0.6, 1.6)); wisps(x, y, Z0 + R.normal() * 0.5, 1.2, int(R.integers(1, 5)))
    b = np.array(B, np.float64)
    print("球", len(b), "最高", (b[:, 2] + b[:, 3]).max(), "最低", (b[:, 2] - b[:, 3]).min())
    f = np.full((NZ, N, N), -0.82, np.float32); lo, hi = np.full_like(f, Z0 - .5), np.full_like(f, Z0 + 1)
    splat(b, f, lo, hi)
    # 揉一揉：三個方向各用平滑的亂數推開 100～300 m → 球變成不規則的團，看不出是球
    def smooth(s):
        a = nd.gaussian_filter(R.normal(size=f.shape).astype(np.float32), (s * DX / DZ, s, s), mode=("nearest", "wrap", "wrap"))
        return a / a.std()
    w = [0.13 * smooth(9.0) + 0.055 * smooth(3.5) for _ in range(3)]
    g = np.meshgrid(np.arange(NZ), np.arange(N), np.arange(N), indexing="ij", sparse=True)
    c = [g[0] + w[0] * 0.7 / DZ, g[1] + w[1] / DX, g[2] + w[2] / DX]
    c[0] = np.clip(c[0], 0, NZ - 1)
    f = nd.map_coordinates(f, c, order=1, mode="grid-wrap")
    f[:2] = np.minimum(f[:2], -0.35); f[-2:] = np.minimum(f[-2:], -0.35)
    pad = 24
    occ = np.pad(f > 0, ((0, 0), (pad, pad), (pad, pad)), "wrap")
    ed = nd.distance_transform_edt(occ, sampling=(DZ, DX, DX))[:, pad:-pad, pad:-pad].astype(np.float32)
    f = np.where(f > 0, np.maximum(f, ed - 0.06), f)
    zc = ((np.arange(NZ) + .5) * DZ)[:, None, None]
    h = np.clip((zc - lo) / np.maximum(hi - lo, 0.3), 0, 1).astype(np.float32)
    h = nd.gaussian_filter(h, (1, 3, 3), mode=("nearest", "wrap", "wrap"))
    # 看得到多少天空：往上、往四周斜上看，前面的雲越厚越暗
    d = np.clip(f / 0.15, 0, 1); ao = np.zeros_like(f)
    for wgt, dx, dy in ((.36, 0, 0), (.16, 1.3, .3), (.16, -.3, 1.3), (.16, -1.3, -.3), (.16, .3, -1.3)):
        T, L, od = np.ones((N, N), np.float32), DZ * np.sqrt(1 + (dx * dx + dy * dy)), np.zeros((N, N), np.float32)
        for z in range(NZ - 1, -1, -1):
            ao[z] += wgt * np.exp(-1.5 * od)
            od = od + d[z] * L
            if dx or dy:
                od = nd.shift(od, (dy * DZ / DX, dx * DZ / DX), order=1, mode="grid-wrap")
    cov = (f > 0).any(0).mean()
    print("遮住天空的比例 %.2f" % cov)
    v = np.round(np.stack([np.clip((f + 0.8) / 2.0, 0, 1), h, np.clip(ao, 0, 1), np.ones_like(f)], -1) * 255).astype(np.uint8)
    img = np.zeros((8 * N, 12 * N, 4), np.uint8)
    for z in range(NZ):
        img[z // 12 * N:(z // 12 + 1) * N, z % 12 * N:(z % 12 + 1) * N] = v[z]
    Image.fromarray(img, "RGBA").save(os.path.join(out, "T_AzrRealVol_Atlas.png"), compress_level=2)
    # 檢查圖：俯視厚度＋幾個側視（正交投影的天光）
    top = np.clip(np.clip(f, 0, 1).sum(0) / 6, 0, 1)
    side = []
    for y0 in (0, 128, 256, 384):
        m = f[:, y0:y0 + 128]; hit = (m > 0).argmax(1); any_ = (m > 0).any(1)
        side.append(np.where(any_, np.take_along_axis(ao[:, y0:y0 + 128], hit[:, None], 1)[:, 0] * 0.9 + 0.1, 0)[::-1])
    Image.fromarray((np.vstack([top] + side) * 255).astype(np.uint8)).resize((1024, 1024 + 768), Image.BICUBIC).save(os.path.join(out, "_vol_preview.png"))


main(sys.argv[1])
