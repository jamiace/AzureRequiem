# -*- coding: utf-8 -*-
"""S.u8、V.u8 → Unreal 匯入用的切片圖（先往右、再往下）。用法：python3 pack.py <資料夾> <輸出資料夾>"""
import sys, os, numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
d, o = sys.argv[1:3]; os.makedirs(o, exist_ok=True)
a = np.fromfile(d + "/S.u8", "u1").reshape(8, 8, 2048, 2048); Image.fromarray(a.transpose(0, 2, 1, 3).reshape(16384, 16384)).save(o + "/T_AzrVolS.png", compress_level=3)
v = np.fromfile(d + "/V.u8", "u1").reshape(4, 8, 1024, 1024, 2).transpose(0, 2, 1, 3, 4).reshape(4096, 8192, 2)
b = np.fromfile(d + "/D.u8", "u1").reshape(4, 8, 1024, 1024).transpose(0, 2, 1, 3).reshape(4096, 8192, 1) if os.path.exists(d + "/D.u8") else np.full(v.shape[:2] + (1,), 255, "u1")
k = np.fromfile(d + "/K.u8", "u1").reshape(3, 1024, 1024)[np.digitize(np.arange(32), (11, 21))]      # 這一格屬於哪朵雲（同 tex.h 的排法）；沒有它雲區西緣會切錯，所以缺了就停
if os.path.exists(d + "/A.u8"): k = np.fromfile(d + "/A.u8", "u1")      # 舊陰雨天：a 放每一格的天光（kit_look.py）
k = k.reshape(4, 8, 1024, 1024).transpose(0, 2, 1, 3).reshape(4096, 8192, 1)
Image.fromarray(np.dstack([v, b, k])).save(o + "/T_AzrVolV.png", compress_level=3)
