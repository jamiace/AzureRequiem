"""32 份陽光 → Unreal 匯入用的切片圖 T_AzrVolSun.png（16384×16384 RGBA，512 一塊，先往右、再往下，共 1024 塊）。用法：python3 pack_sun.py <雲形資料夾> <輸出資料夾>
還沒算的時刻用最近的一份代替（會印出來），只夠試拍那個時刻，不能拿去錄別的時刻。"""
import os, sys, numpy as np
from PIL import Image
import bake_sun as B
Image.MAX_IMAGE_PIXELS = None

if __name__ == "__main__":
    d, o = sys.argv[1:3]; h = [round(x * 100) for x in B.hours()]; have = [x for x in h if os.path.exists("%s/Sun_%04d.u8" % (d, x))]
    if not have: sys.exit("一份都沒有：先跑 bake_sun.py")
    miss = [x for x in h if x not in have]; print("缺 %d 份，用最近的代替：%s" % (len(miss), miss) if miss else "32 份齊全")
    out = np.empty((16384, 16384, 4), "u1")
    for i, x in enumerate(h):
        a = np.fromfile("%s/Sun_%04d.u8" % (d, min(have, key=lambda q: abs(q - x))), "u1").reshape(32, 512, 512, 4)
        out[i * 512:i * 512 + 512] = a.transpose(1, 0, 2, 3).reshape(512, 16384, 4)
    Image.fromarray(out).save(o + "/T_AzrVolSun.png", compress_level=1)
