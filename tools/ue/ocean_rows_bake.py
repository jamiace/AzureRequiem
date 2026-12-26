#!/usr/bin/env python3
"""把日落、夜晚海面的橫向浪紋和太陽倒影的碎亮點烤成一張可以無縫重複的貼圖（導演 12-27 02:57：波浪好好運用貼圖去做）。

原本每個像素現算：一道浪紋要 3 組雜訊，疊 3 種大小 × 2 種寬度，交界處再乘 2（ue/Shaders/AzrOceanV2.ush 的 AzrV2_Rows、AzrV2_Grain）。
烤好後每一份只讀 1 次貼圖；花紋的算法、比例和動法都照原本的。

用法：python -I tools/ue/ocean_rows_bake.py <輸出資料夾>   → T_AzrOceanRows.png（256×1024 RGBA，要用 python 的 numpy、Pillow；沿視線那一邊本來就壓得扁，格子放少一點，縮小層兩個方向才會一起糊掉，遠處不會變成柵欄）
  R＝浪紋（-2.8～0.4 換成 0～1），一格 80×96 個單位
  G＝沿浪峰的細碎（0～1），同一組座標
  B＝碎亮點用的雜訊（0～1），一格 64×128 個小格
  A＝沒用到（1）
"""
import os
import sys

import numpy as np
from PIL import Image

NX, NY, SS = 256, 1024, 4            # SS：每一格先取 4 個點平均
TX, TY, TGX, TGY = 80, 96, 64, 128   # ＝ AzrOceanV2.ush 的 AZR_ROW_T、AZR_ROW_TG
LO, HI = -2.8, 0.4                  # ＝ AZR_ROW_LO、AZR_ROW_HI


def noise(rng, cx, cy, u, v):
    """格點亂數＋平滑內插（同 AzrV2_RowNoise），cx、cy 格一個週期；u、v 是 0～1"""
    g = rng.random((cy, cx), dtype=np.float32)
    x, y = u * cx, v * cy
    ix, iy = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - ix, y - iy
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    a, b = g[iy % cy, ix % cx], g[iy % cy, (ix + 1) % cx]
    c, d = g[(iy + 1) % cy, ix % cx], g[(iy + 1) % cy, (ix + 1) % cx]
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy


def sm(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def main(out):
    rng = np.random.default_rng(1227)
    tx, ty = ((np.arange(n, dtype=np.float32) + 0.5) / n for n in (NX * SS, NY))
    u, v = tx[None, :].repeat(NY, 0), ty[:, None].repeat(NX * SS, 1)
    n1 = noise(rng, int(TX * 0.45), int(TY / 2.4), u, v)
    n2 = noise(rng, int(TX * 0.9), TY, u, v)
    n3 = noise(rng, int(TX * 0.6), round(TY * 3.4), u, v)
    cr = 0.5 + 0.5 * np.cos(2 * np.pi * (0.5 * u * TX + 0.9 * n1))
    row = 0.36 - cr * cr * (0.20 + 1.75 * sm(0.15, 0.85, n2)) * (0.40 + 1.2 * n3)
    grain = noise(rng, TGX, TGY, u, v)
    assert row.min() >= LO and row.max() <= HI
    px = np.stack([(row - LO) / (HI - LO), n3, grain, np.ones_like(grain)], -1)
    px = px.reshape(NY, NX, SS, 4).mean(2)
    os.makedirs(out, exist_ok=True)
    path = os.path.join(out, "T_AzrOceanRows.png")
    Image.fromarray(np.rint(np.clip(px, 0, 1) * 255).astype(np.uint8), "RGBA").save(path)
    print("%s：浪紋平均 %.4f、起伏 %.3f；細碎平均 %.3f；碎亮點平均 %.3f、起伏 %.3f" % (path, row.mean(), row.std(), n3.mean(), grain.mean(), grain.std()))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
