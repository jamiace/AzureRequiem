# -*- coding: utf-8 -*-
"""把一份天空的雲整片往上移，雲形、光一個字都不改：六張匯入圖按高度搬格子。
用法：python3 raise_sky.py <原本的匯入圖資料夾> <輸出資料夾> [移幾個 144 m，預設 11＝1,584 m＝5,197 ft]
移的是固定高度（AzrCloudVol.ush 的 AZRV_Z0 700 m～5,308 m 不變），著色器、材質、程式都不用改；最頂上被擠掉的那幾層有雲就停。
T_AzrVolV 的第四通道是雲的編號（用高度的格子存三張平面圖，不是高度），不可以移；T_AzrVolHi 是上層雲，不動。"""
import os, shutil, sys, numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None

def tiles(a, h, w):      # 切片圖的每一塊（先往右、再往下）
    return [(y, x) for y in range(0, a.shape[0], h) for x in range(0, a.shape[1], w)]
def shift(a, h, w, n, per, below=None):
    """每 per 塊是一根高度軸，整根往上移 n 塊。底下空出來的填最底那一塊；below(塊, 往下第幾塊)＝要另外算"""
    t = tiles(a, h, w); out = np.empty_like(a)
    for i, (y, x) in enumerate(t):
        s = i - n if i % per >= n else i - i % per; q = t[s]; b = a[q[0]:q[0] + h, q[1]:q[1] + w]
        out[y:y + h, x:x + w] = b if i % per >= n or below is None else below(b, n - i % per)
    return out

if __name__ == "__main__":
    src, dst = sys.argv[1:3]; n = int(sys.argv[3]) if len(sys.argv) > 3 else 11; os.makedirs(dst, exist_ok=True)
    if os.path.samefile(src, dst): sys.exit("輸出資料夾不可以是原本那個")
    load = lambda k: np.asarray(Image.open("%s/T_AzrVol%s.png" % (src, k))); save = lambda k, a, c=3: Image.fromarray(a).save("%s/T_AzrVol%s.png" % (dst, k), compress_level=c)
    a = load("S"); t = tiles(a, 2048, 2048); top = max(int(a[y:y + 2048, x:x + 2048].max()) for y, x in t[64 - 2 * n:])
    if top > 153 - 40: sys.exit("最頂上要擠掉的那幾層有雲（%d），移太高" % top)      # 153＝雲面（(153/255)×640−384＝0）
    # 離雲面多遠：一層 72 m，往下每層再遠 72 m（一級 2.51 m）
    save("S", shift(a, 2048, 2048, 2 * n, 64, lambda b, k: np.clip(b.astype(np.int16) - round(k * 72 / 640 * 255), 0, 255).astype("u1"))); del a
    v = load("V").copy(); v[..., :3] = shift(v[..., :3], 1024, 1024, n, 32); save("V", v); del v
    for g in ("G0", "G1"): save(g, shift(load(g), 512, 512, n, 32))
    s = load("Sun")
    if s.shape[0] * s.shape[1] != 16384 * 16384: sys.exit("陽光要 32 份齊全的那張")
    o = np.empty_like(s)
    for h in (0, 512):      # 一塊寬 1024 高 512：左半第 0～15 份、右半第 16～31 份
        half = np.concatenate([s[:, x:x + 512] for x in range(h, 16384, 1024)], 1); half = shift(half, 512, 512, n, 32)
        for i, x in enumerate(range(h, 16384, 1024)): o[:, x:x + 512] = half[:, i * 512:i * 512 + 512]
    save("Sun", o, 1); shutil.copyfile(src + "/T_AzrVolHi.png", dst + "/T_AzrVolHi.png")
    print("往上移 %d m（%d ft），被擠掉的最頂層最高值 %d（雲面 153）" % (n * 144, round(n * 144 / .3048), top))
