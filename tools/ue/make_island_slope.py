# -*- coding: utf-8 -*-
"""島地面的坡度圖：把 T_AzrRealMap 的 G、B 兩色「往右、往上各變多少」先算好。島的著色器以前要同一張圖讀三個位置相減才知道坡度，有了這兩張讀一次就好。
輸出兩張 1024 RGBA（線性、不壓縮、可重複、要 mip）：
  T_AzrIsleSlopeG：R＝G 色、G／B＝G 色的坡度、A＝B 色
  T_AzrIsleSlopeB：R＝B 色、G／B＝B 色的坡度、A＝G 色
坡度＝每一整張圖變多少，0.5＝平，滿格＝RANGE（要和 AzrIslandReal.ush 的 AZR_ISL_SLOPE_G／B 一樣）。縮小的 mip 直接平均就是對的（坡度的平均＝平均的坡度）。
出處：Mikkelsen, Surface Gradient–Based Bump Mapping Framework（JCGT 2020）；分塊接合時混的是坡度：Mikkelsen, Practical Real-Time Hex-Tiling（JCGT 2022）。
用法：python tools/ue/make_island_slope.py <T_AzrRealMap.png> <輸出資料夾>"""
import os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd

RANGE = {"G": 48.0, "B": 84.0}


def main(src, out):
    a = np.asarray(Image.open(src).convert("RGBA")) / 255.0; n = a.shape[0]
    for k, c, o in (("G", 1, 2), ("B", 2, 1)):
        d = [nd.gaussian_filter(a[..., c], 1.0, order=q, mode="wrap") * n for q in ((0, 1), (1, 0))]      # 高斯 1 格：原圖只有 8 位元，直接相減會有階梯
        worst = max(float(np.abs(x).max()) for x in d); print(k, "最陡 %.1f、滿格 %.0f" % (worst, RANGE[k]))
        if worst > RANGE[k]: raise SystemExit("坡度超出滿格，RANGE 要加大（著色器也要改）")
        im = np.stack([a[..., c], 0.5 + 0.5 * d[0] / RANGE[k], 0.5 + 0.5 * d[1] / RANGE[k], a[..., o]], -1)
        Image.fromarray(np.round(im * 255).astype(np.uint8), "RGBA").save(os.path.join(out, "T_AzrIsleSlope%s.png" % k))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
