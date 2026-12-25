# -*- coding: utf-8 -*-
"""山谷雲霧用的地面高度圖 T_AzrFogGround.png（1024×1024，RGBA 8 位元；列＝由北往南、欄＝由西往東）。
R＝高度／2,000 m、G＝糊開約 700 m 的高度／2,000 m、B＝附近 900 m 內最高的地面（再抹順）／2,000 m，低雲不貼到島用（AzrSkyKit.ush 的 AzrKit_OffGround）。範圍和 make_shore_map.py 相同（El Hierro，半寬 16,625 m）。
用法：python fog_ground.py <islands_soft.bin（沒有就 islands.bin）> <AZR_KIT_DIR>"""
import os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd

SIDE, HALF, Z0, N = 606, 16625.0, -100.0, 1024      # AzrIslandData.generated.h 第一筆


def ground(path):
    """(高度, 糊開的高度)，公尺；海＝0"""
    h = np.frombuffer(open(path, "rb").read(), "<u2", SIDE * SIDE).reshape(SIDE, SIDE) * .1 + Z0      # 列＝南、欄＝東
    g = (np.arange(N) + .5) / N * (SIDE - 1); H = nd.map_coordinates(h, np.meshgrid(g, g, indexing="ij"), order=1)
    H = np.where(H > 0, H + 1.5 + 12.5 * np.clip(H / 8, 0, 1) ** 2 * (3 - 2 * np.clip(H / 8, 0, 1)), 0)      # AzrGroundCore 的 VisualHeight
    return H, nd.gaussian_filter(H, 700 / (2 * HALF / N))


def envelope(H, r=900, s=250):
    """附近 r 公尺內最高的地面，再抹順 s 公尺：崖邊外側也算高，雲才不會貼著崖壁"""
    c = 2 * HALF / N; k = int(r / c); y, x = np.mgrid[-k:k + 1, -k:k + 1]; return nd.gaussian_filter(nd.maximum_filter(H, footprint=x * x + y * y <= k * k), s / c)


if __name__ == "__main__":
    H, B = ground(sys.argv[1]); q = [np.uint8(np.clip(v / 2000, 0, 1) * 255 + .5) for v in (H, B, envelope(H))]
    Image.fromarray(np.stack([*q, 0 * q[0] + 255], -1), "RGBA").save(os.path.join(sys.argv[2], "T_AzrFogGround.png"))
    print("最高 %.0f m" % (q[0].max() / 255 * 2000))
