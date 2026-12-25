# -*- coding: utf-8 -*-
"""把 AzrSkyKit 用的分布圖 R 和兩張立體雜訊寫成純數值檔，給 bake.cpp 讀。
準備：python3 ../make_real_cloud_textures.py /tmp/realtex。用法：python3 export_tex.py <現用R_4096.npy> <輸出資料夾>"""
import sys, os, numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
r, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True)
np.load(r).astype("f4").tofile(out + "/R.f32")
for n, f, t in (("shape", "T_AzrRealShape", 128), ("detail", "T_AzrRealDetail", 64)):
    a = np.asarray(Image.open(f"/tmp/realtex/{f}_Atlas.png").convert("RGBA")); c = a.shape[1] // t
    np.ascontiguousarray(np.stack([a[z // c * t:z // c * t + t, z % c * t:z % c * t + t] for z in range(t)])).tofile(f"{out}/{n}.u8")
