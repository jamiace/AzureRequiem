# -*- coding: utf-8 -*-
"""G0.u8、G1.u8（bake_g.cpp）排成一張張切片的 PNG，給 ue/Scripts/build_cloud_vol_sun.py 匯入。用法：pack_g.py <資料夾> <輸出資料夾>。32 片排 8×4，每片 512；G1 的 B、A 固定 255"""
import os, sys, numpy as np
from PIL import Image
d, o = sys.argv[1:3]; os.makedirs(o, exist_ok=True)
for n in ("G0", "G1"): Image.fromarray(np.fromfile("%s/%s.u8" % (d, n), "u1").reshape(4, 8, 512, 512, 4).transpose(0, 2, 1, 3, 4).reshape(2048, 4096, 4)).save("%s/T_AzrVol%s.png" % (o, n), compress_level=3)
