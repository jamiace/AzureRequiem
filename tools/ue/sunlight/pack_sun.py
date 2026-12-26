"""32 份陽光 → Unreal 匯入用的切片圖 T_AzrVolSun.png（16384×16384 RGBA，一塊寬 1024 高 512，先往右、再往下，共 512 塊；Unreal 的立體圖最多 512 層，所以一塊的左半是第 0～15 份、右半是第 16～31 份）。用法：python3 pack_sun.py <雲形資料夾> <輸出資料夾> [從第幾份 幾份]
只裝幾份是給記憶體小的機器試拍用（匯入時 AZR_SUN_FIRST 設成第一份），用 8 份或 2 份。正式一定要 32 份。
還沒算的時刻用最近的一份代替（會印出來），只夠試拍那個時刻，不能拿去錄別的時刻。"""
import os, sys, numpy as np
from PIL import Image
import bake_sun as B
Image.MAX_IMAGE_PIXELS = None

if __name__ == "__main__":
    d, o = sys.argv[1:3]; h = [round(x * 100) for x in B.hours()]; have = [x for x in h if os.path.exists("%s/Sun_%04d.u8" % (d, x))]
    if not have: sys.exit("一份都沒有：先跑 bake_sun.py")
    miss = [x for x in h if x not in have]; print("缺 %d 份，用最近的代替：%s" % (len(miss), miss) if miss else "32 份齊全")
    if len(sys.argv) > 4: a, n = map(int, sys.argv[3:5]); h = h[a:a + n]
    if len(h) == 32: wide, cols, rows = 2, 16, 32      # 一層放兩份
    else: wide = 1; cols = rows = round((len(h) * 32) ** .5); assert cols * rows == len(h) * 32 <= 512
    per = len(h) // wide; out = np.empty((rows * 512, cols * wide * 512, 4), "u1")
    for i, x in enumerate(h):
        a = np.fromfile("%s/Sun_%04d.u8" % (d, min(have, key=lambda q: abs(q - x))), "u1").reshape(32, 512, 512, 4)
        for z in range(32): t = i % per * 32 + z; y, q = t // cols * 512, (t % cols * wide + i // per) * 512; out[y:y + 512, q:q + 512] = a[z]
    Image.fromarray(out).save(o + "/T_AzrVolSun.png", compress_level=1)
