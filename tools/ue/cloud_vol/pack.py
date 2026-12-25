# -*- coding: utf-8 -*-
"""S.u8、V.u8 → Unreal 匯入用的切片圖（先往右、再往下）。用法：python3 pack.py <資料夾> <輸出資料夾>"""
import sys, os, numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
d, o = sys.argv[1:3]; os.makedirs(o, exist_ok=True)
a = np.fromfile(d + "/S.u8", "u1").reshape(8, 8, 2048, 2048); Image.fromarray(a.transpose(0, 2, 1, 3).reshape(16384, 16384)).save(o + "/T_AzrVolS.png", compress_level=3)
v = np.fromfile(d + "/V.u8", "u1").reshape(4, 8, 1024, 1024, 2).transpose(0, 2, 1, 3, 4).reshape(4096, 8192, 2)
Image.fromarray(np.dstack([v, np.full(v.shape[:2] + (1,), 255, "u1"), np.full(v.shape[:2] + (1,), 255, "u1")])).save(o + "/T_AzrVolV.png", compress_level=3)
