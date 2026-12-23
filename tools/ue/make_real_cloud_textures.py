"""寫實雲（小樣 A）的可重複雜訊圖：128³ 形狀、64³ 細節、1024² 雲團分布圖。只用 numpy 自己算，沒有外部素材。
用法：python tools/ue/make_real_cloud_textures.py <輸出資料夾>
  T_AzrRealShape_Atlas.png  16×8 張 128²：R 低頻 Perlin、G／B／A＝Worley F1 距離，一格 1/4、1/8、1/16 週期（0＝泡泡中心、1＝泡泡之間的溝）
  T_AzrRealDetail_Atlas.png 8×8 張 64²：R／G／B＝Worley F1 1/4、1/8、1/16 週期、A＝絲狀 Perlin
  T_AzrRealMap.png          R 雲團（直方圖拉平：門檻＝雲量）、G 高低變化（拉平）、B 層狀雲（拉平）、A 大尺度疏密（拉平）"""
import os, sys
import numpy as np
from PIL import Image

RNG = np.random.default_rng(20261223)


def worley(n, f, dim):
    """可重複的 F1 距離，單位＝一格邊長，夾在 0～1"""
    pts = RNG.random((f,) * dim + (dim,)).astype(np.float32)
    ax = (np.arange(n, dtype=np.float32) + 0.5) / n * f
    out = np.full((n,) * dim, 9.0, np.float32)
    grid = np.meshgrid(*[ax] * dim, indexing="ij")
    cell = [np.floor(g).astype(int) for g in grid]
    fr = [g - c for g, c in zip(grid, cell)]
    for off in np.ndindex(*(3,) * dim):
        o = [k - 1 for k in off]
        p = pts[tuple((c + k) % f for c, k in zip(cell, o))]
        d = sum((p[..., i] + o[i] - fr[i]) ** 2 for i in range(dim))
        np.minimum(out, d, out=out)
    return np.clip(np.sqrt(out), 0, 1)


def perlin(n, f, dim):
    g = RNG.normal(size=(f,) * dim + (dim,)).astype(np.float32)
    g /= np.linalg.norm(g, axis=-1, keepdims=True)
    ax = (np.arange(n, dtype=np.float32) + 0.5) / n * f
    grid = np.meshgrid(*[ax] * dim, indexing="ij")
    cell = [np.floor(q).astype(int) for q in grid]
    fr = [q - c for q, c in zip(grid, cell)]
    w = [t * t * t * (t * (t * 6 - 15) + 10) for t in fr]
    out = np.zeros((n,) * dim, np.float32)
    for c in np.ndindex(*(2,) * dim):
        v = g[tuple((q + k) % f for q, k in zip(cell, c))]
        d = sum(v[..., i] * (fr[i] - c[i]) for i in range(dim))
        for i in range(dim):
            d = d * (w[i] if c[i] else 1 - w[i])
        out += d
    return out


def fbm(n, f, octs, dim, gain=0.5):
    return sum(perlin(n, f * 2 ** o, dim) * gain ** o for o in range(octs))


def eq(a):
    r = np.empty(a.size, np.float32)
    r[np.argsort(a, axis=None)] = np.arange(a.size, dtype=np.float32) / (a.size - 1)
    return r.reshape(a.shape)


def norm(a, k=2.6):
    return np.clip((a - a.mean()) / (a.std() * 2 * k) + 0.5, 0, 1)


def atlas(vol, cols, path):
    n = vol.shape[0]
    rows = n // cols
    img = np.zeros((rows * n, cols * n, 4), np.uint8)
    for z in range(n):
        img[(z // cols) * n:(z // cols + 1) * n, (z % cols) * n:(z % cols + 1) * n] = np.round(vol[z] * 255)
    Image.fromarray(img, "RGBA").save(path)


def main(out):
    os.makedirs(out, exist_ok=True)
    atlas(np.stack([norm(fbm(128, 3, 4, 3))] + [worley(128, f, 3) for f in (4, 8, 16)], -1), 16, os.path.join(out, "T_AzrRealShape_Atlas.png"))
    atlas(np.stack([worley(64, f, 3) for f in (4, 8, 16)] + [norm(1 - np.abs(fbm(64, 4, 3, 3)))], -1), 8, os.path.join(out, "T_AzrRealDetail_Atlas.png"))
    n = 1024
    # 雲團：大塊 Perlin＋兩種大小的 Worley 泡泡群 → 連成一片、邊緣伸出小團。1 km 以下的起伏交給 3D 雜訊（這裡留著會變成直上直下的柱子）
    big = fbm(n, 4, 3, 2, 0.5)
    clump = 1 - (worley(n, 8, 2) ** 2 * 0.6 + worley(n, 17, 2) ** 2 * 0.3)
    r = big / big.std() * 0.9 + clump / clump.std() * 0.55
    f = np.fft.fftfreq(n)
    r = np.fft.ifft2(np.fft.fft2(r) * np.exp(-2 * (np.pi * 7) ** 2 * (f[:, None] ** 2 + f[None] ** 2))).real      # 約 330 m 的高斯模糊
    g = fbm(n, 6, 4, 2) + 0.25 * r / r.std() * 0.2
    b = fbm(n, 5, 6, 2, 0.6)
    a = fbm(n, 2, 3, 2)
    Image.fromarray(np.round(np.stack([eq(r), eq(g), eq(b), eq(a)], -1) * 255).astype(np.uint8), "RGBA").save(os.path.join(out, "T_AzrRealMap.png"))

    # 卷雲：沿彎曲的流線拉長的細絲（沿一個方向做線積分），R 細絲、G 成片的範圍
    n = 1024
    src = norm(perlin(n, 128, 2) + perlin(n, 64, 2)) ** 1.5
    wx, wy = fbm(n, 2, 3, 2) * 1.6, fbm(n, 2, 3, 2) * 1.6
    ang = 0.15 + wx
    yy, xx = np.meshgrid(np.arange(n, dtype=np.float32), np.arange(n, dtype=np.float32), indexing="ij")
    acc, tot = np.zeros((n, n), np.float32), 0.0
    px, py = xx.copy(), yy.copy()
    for i in range(140):
        w = np.exp(-i / 55.0)      # 頭濃尾淡
        ix, iy = px.astype(int) % n, py.astype(int) % n
        acc += src[iy, ix] * w
        tot += w
        px += np.cos(ang[iy, ix]) * 1.5
        py += np.sin(ang[iy, ix]) * 1.5
    fib = eq(acc)
    cover = eq(fbm(n, 3, 5, 2, 0.55) + wy * 0.05)
    Image.fromarray(np.round(np.stack([fib, cover, fib * 0, fib * 0 + 1], -1) * 255).astype(np.uint8), "RGBA").resize((2048, 2048), Image.BICUBIC).save(os.path.join(out, "T_AzrRealCirrus.png"))


if __name__ == "__main__":
    main(sys.argv[1])
