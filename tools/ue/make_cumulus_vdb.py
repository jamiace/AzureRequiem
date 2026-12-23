"""用 Blender 內附的 openvdb（免費、開源）做一朵積雲，給 UE 的 Sparse Volume Texture 用。
用法 / usage: "<Blender>/5.3/python/bin/python.exe" make_cumulus_vdb.py 輸出.vdb
做法：一堆由大到小、往上疊的球 → 距離場 → 用反向 Worley 泡泡往外鼓 → 邊緣淡出。全部自己產生，沒有用到別人的素材。"""
import sys
import numpy as np
import openvdb as vdb

NX, NY, NZ = 448, 320, 256
VOX = 10.0            # 每格 10 m → 4.5 × 3.2 × 2.6 km
rng = np.random.default_rng(12)


def worley(cells, scale, seed):
    """回傳函式 f(x,y,z) → 到最近特徵點的距離（單位：格）；分塊算，記憶體不爆"""
    r = np.random.default_rng(seed)
    pts = r.random((cells, cells, cells, 3), dtype=np.float32)

    def f(x, y, z):
        p = np.stack([x, y, z], -1) / scale
        c = np.floor(p).astype(np.int32)
        fr = (p - c).astype(np.float32)
        best = np.full(x.shape, 9.0, np.float32)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    q = pts[(c[..., 0] + dx) % cells, (c[..., 1] + dy) % cells, (c[..., 2] + dz) % cells]
                    d = q + np.array([dx, dy, dz], np.float32) - fr
                    best = np.minimum(best, (d * d).sum(-1))
        return np.sqrt(best)
    return f


def balls():
    out = []
    # 主體：幾座高低不同的雲塔，底部連成一片
    for (cx, cy, h, w) in ((1500, 1500, 1500, 620), (2350, 1750, 2150, 720), (3050, 1450, 1250, 560), (900, 1750, 800, 460), (3650, 1750, 700, 400), (2000, 1050, 950, 480)):
        n = int(h / 130) + 3
        for i in range(n):
            t = i / (n - 1)
            r = w * (1.0 - 0.55 * t) * rng.uniform(0.75, 1.05)
            out.append((cx + rng.normal(0, w * 0.22), cy + rng.normal(0, w * 0.22), 230 + t * h * 0.86, r * 0.8))
            for _ in range(4):
                a = rng.uniform(0, 2 * np.pi)
                rr = r * rng.uniform(0.3, 0.55)
                out.append((cx + np.cos(a) * r * 0.75, cy + np.sin(a) * r * 0.75, 260 + t * h * 0.86 + rng.uniform(-60, 120), rr))
    return np.array(out, np.float32)


def main(path):
    B = balls()
    w1, w2, w3 = worley(16, 330.0, 1), worley(32, 140.0, 2), worley(64, 58.0, 3)
    dens = np.zeros((NX, NY, NZ), np.float32)
    y, z = np.meshgrid((np.arange(NY) + .5) * VOX, (np.arange(NZ) + .5) * VOX, indexing="ij")
    y, z = y.astype(np.float32), z.astype(np.float32)
    for ix in range(NX):
        x = np.full_like(y, (ix + .5) * VOX)
        # 平滑聯集的距離場（正＝裡面）
        acc = np.zeros_like(y)
        k = 70.0
        for bx, by, bz, br in B:
            if abs(x[0, 0] - bx) > br + 500:
                continue
            d = br - np.sqrt((x - bx) ** 2 + (y - by) ** 2 + (z - bz) ** 2)
            acc += np.exp(np.clip(d / k, -12, 40))
        e = k * np.log(np.maximum(acc, 1e-6))
        m = e > -20
        if not m.any():
            continue
        X, Y, Z, e = x[m], y[m], z[m], e[m]
        up = np.clip((Z - 150) / 500, 0.15, 1.0)          # 底部平、上面才鼓
        e = e - up * (150 * np.minimum(w1(X, Y, Z), 1.1) + 62 * np.minimum(w2(X, Y, Z), 1.1) + 24 * np.minimum(w3(X, Y, Z), 1.1))
        e = np.minimum(e, (Z - 190) * 1.3)                 # 平底
        soft = 45 + 130 * np.clip(1 - (Z - 190) / 350, 0, 1)
        dens[ix][m] = np.clip(e / soft, 0, 1) ** 1.3
    g = vdb.FloatGrid()
    g.name = "density"
    g.gridClass = vdb.GridClass.FOG_VOLUME
    g.copyFromArray(dens, tolerance=0.002)
    g.transform = vdb.createLinearTransform(voxelSize=1.0)
    vdb.write(path, grids=[g])
    print("寫入", path, "非空格", g.activeVoxelCount(), "比例 %.3f" % (g.activeVoxelCount() / dens.size), "平均", dens[dens > 0].mean())


if __name__ == "__main__":
    main(sys.argv[1])
