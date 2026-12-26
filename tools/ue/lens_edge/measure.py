# -*- coding: utf-8 -*-
"""飛行中和停住後同一格相減：邊緣有沒有比正中間更糊。用法：python3 measure.py <影格資料夾> 飛行最後一格:停住最後一格 …
路線（route.py）在同一個位置、方向停 12 格，停住最後一格＝四分之一取樣和反鋸齒都補滿的清楚版。只看雲（兩張都比 90 亮），每格分九區，印「飛行中細節 ÷ 清楚版細節」與平均差。
注意：存出來的圖比 fly_frames.csv 晚一格，「飛行最後一格」要用表上剛停住的那一格（差一格就會把位移當成糊）"""
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter as G


def load(d, i):
    a = np.asarray(Image.open("%s/fly_%05d.jpg" % (d, i)).convert("RGB")).astype("f4")[:-12]; return a @ np.array([.2126, .7152, .0722], "f4")


if __name__ == "__main__":
    d = sys.argv[1]
    for pair in sys.argv[2:]:
        i, j = map(int, pair.split(":")); a, b = load(d, i), load(d, j); h, w = a.shape; cl = (G(a, 4) > 90) & (G(b, 4) > 90)
        print("第 %d 格（飛行中）對第 %d 格（停住）" % (i, j))
        for nm, (s0, s1) in (("細節 1～3 像素", (.7, 2)), ("3～10 像素", (2, 6))):
            fa, fb = G(a, s0) - G(a, s1), G(b, s0) - G(b, s1)
            for r, rn in enumerate(("上", "中", "下")):
                o = []
                for c in range(5):
                    q = np.s_[h * r // 3:h * (r + 1) // 3, w * c // 5:w * (c + 1) // 5]; m = cl[q]
                    o.append("  ─ " if m.mean() < .15 else "%.2f" % (fa[q][m].std() / max(fb[q][m].std(), 1e-6)))
                print("  %s %s：左→右 %s" % (nm, rn, " ".join(o)))
        e = np.abs(a - b); print("  平均差 左→右十等分：" + " ".join("%.1f" % e[:, w * c // 10:w * (c + 1) // 10].mean() for c in range(10)))
