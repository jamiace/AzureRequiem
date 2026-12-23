"""離岸距離圖 T_AzrShore.png（2048×2048，涵蓋參考島高度圖的範圍；R＝離岸距離 −200～1000 m → 0～1，正＝海）。海水近岸翠綠、往外轉藍用。
用法：python tools/ue/make_shore_map.py D:/azr_store/assets_source/terrain/islands.bin <輸出資料夾>；印出的半寬（m）要和 AzrOcean.ush AZR_SHORE_HALF_M 相同"""
import os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd

n, b, off, z0 = 606, 16625.0, 0, -100.0      # El Hierro（AzrIslandData.generated.h 第一筆）
h = np.frombuffer(open(sys.argv[1], "rb").read(), "<u2", n * n, off * 2).reshape(n, n) * .1 + z0      # 列＝南、欄＝東
N = 2048
g = (np.arange(N) + .5) / N * (n - 1)
H = nd.map_coordinates(h, np.meshgrid(g, g, indexing="ij"), order=1)[::-1]                            # 列＝北
px = 2 * b / N; o = H > 0
d = (nd.distance_transform_edt(~o) - nd.distance_transform_edt(o)) * px
d = nd.gaussian_filter(d, 1.0)
v = np.round(np.clip((d + 200) / 1200, 0, 1) * 255).astype(np.uint8)
v[0] = v[-1] = 255; v[:, 0] = v[:, -1] = 255
Image.fromarray(np.stack([v, v, v, np.full_like(v, 255)], -1), "RGBA").save(os.path.join(sys.argv[2], "T_AzrShore.png"))
print("半寬 %.1f m、一格 %.1f m、陸地 %.3f" % (b, px, o.mean()))
