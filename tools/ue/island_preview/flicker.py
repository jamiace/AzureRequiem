# -*- coding: utf-8 -*-
"""離線量閃爍：同一個機位，鏡頭挪 6 個不到一格的位置各畫一張，算每個像素的亮度跳多少（0～255 的標準差）。細節比像素還小，挪一點點亮度就會亂跳，飛行時就是閃。
python3 tools/ue/island_preview/flicker.py <名稱> <輸出資料夾> <網格資料夾> <T_AzrRealMap.png> 北 東 高 yaw pitch vfov 太陽方位 太陽仰角
樹的種類、近景貼圖照 run.py 的環境變數（AZR_GROVE、AZR_CANOPY＋AZR_CARDS、AZR_ISLE_NEAR_DIR）。輸出 <名稱>_0～5.png 和 <名稱>.npy（平均、跳動、只因邊緣移動的理想值）。"""
import os, subprocess, sys
import numpy as np
from PIL import Image

W, H = 1280, 720
OFFSETS = [(-.42, -.25), (-.25, .33), (-.08, -.42), (.08, .08), (.25, -.08), (.42, .42)]

if __name__ == "__main__":
    tag, out, mesh, real = sys.argv[1:5]; c = [float(x) for x in sys.argv[5:13]]; px = c[5] / H; F = []
    for i, (a, b) in enumerate(OFFSETS):
        o = "%s/%s_%d.png" % (out, tag, i); q = [c[0], c[1], c[2], c[3] + a * px, c[4] + b * px, c[5], c[6], c[7]]
        subprocess.run([sys.executable, os.path.dirname(os.path.abspath(__file__)) + "/run.py", mesh, real, o, *map(str, q), str(W), str(H)], check=True, stdout=subprocess.DEVNULL)
        F.append(np.asarray(Image.open(o).convert("RGB"), float) @ [.2126, .7152, .0722])
    F = np.stack(F); m, s = F.mean(0), F.std(0); gy, gx = np.gradient(m); ideal = np.hypot(gx * .29, gy * .31); np.save("%s/%s.npy" % (out, tag), np.stack([m, s, ideal]))
    k = s > .02; b = s[:704].reshape(11, 64, 20, 64).mean((1, 3)); y, x = np.unravel_index(b.argmax(), b.shape)
    print("%s：跳動平均 %.2f、最差 1%% %.1f、最差 64×64 小塊 %.1f（x%d y%d）、理想 %.2f、亮度 %.1f" % (tag, s[k].mean(), np.percentile(s[k], 99), b.max(), x * 64, y * 64, ideal[k].mean(), m[k].mean()))
