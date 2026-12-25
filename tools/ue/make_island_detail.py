# -*- coding: utf-8 -*-
"""島的近景細節貼圖：把專案原有的 Poly Haven 空拍貼圖（CC0，來源見 assets_source/terrain/CREDITS.md）去掉大塊明暗、只留草叢、碎石、岩面的細紋。
輸出兩張 512 RGBA：T_AzrIsleNearGrass、T_AzrIsleNearRock。R＝明暗（0.5＝不變）、G B＝法線的左右、上下（0.5＝平）、A＝255。
用法：python tools/ue/make_island_detail.py [assets_source/terrain] [輸出資料夾]"""
import os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd
SRC = sys.argv[1] if len(sys.argv) > 1 else "D:/azr_store/assets_source/terrain"
OUT = sys.argv[2] if len(sys.argv) > 2 else "D:/Azure_Unreal/ue_import/island_near"
os.makedirs(OUT, exist_ok=True); blur = lambda a, s: nd.gaussian_filter(a, s, mode="wrap")
def even(a, s):
    """減掉大塊起伏，再把各處的對比拉成一樣：重複時才沒有認得出來的斑塊；平均剛好 0"""
    d = a - blur(a, s); d = d / np.sqrt(blur(d * d, s * 1.5) + 1e-8); d = np.clip(d, -2.6, 2.6); return (d - d.mean()) / d.std()
for name, s, kn in (("Grass", 14.0, 0.16), ("Rock", 34.0, 0.17)):
    f = SRC + "/" + name.lower(); a = np.asarray(Image.open(f + "_diff.jpg").convert("RGB")) / 255.0; n = np.asarray(Image.open(f + "_nor.jpg").convert("RGB")) / 255.0
    lum = (np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4) @ [0.2126, 0.7152, 0.0722]); o = [0.5 + 0.17 * even(np.log(lum + 0.01), s), 0.5 + kn * even(n[..., 0], s), 0.5 + kn * even(n[..., 1], s), np.ones(lum.shape)]
    Image.fromarray((np.clip(np.stack(o, -1), 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA").save("%s/T_AzrIsleNear%s.png" % (OUT, name)); print(name, [round(float(np.clip(x, 0, 1).mean()), 3) for x in o[:3]])
