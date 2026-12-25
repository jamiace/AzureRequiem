# -*- coding: utf-8 -*-
"""連續飛行影片找跳動：每一格和前一格比，24×14 塊各取平均差；某一格的差忽然比前後各 5 格的中位數大很多，就是跳或冒出新東西。
用法：python3 jump_check.py <影片.rgb> <寬> <高>。只抓突然的變化，抓不到慢慢換掉；慢慢換掉用 check.cpp 查。有跳動結束碼 1。"""
import sys, numpy as np
f, w, h = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); a = np.memmap(f, "u1", "r").reshape(-1, h, w, 3); gx, gy = 24, 14; bw, bh = w // gx, h // gy
g = np.stack([x[:bh * gy, :bw * gx].astype("f4").mean(2).reshape(gy, bh, gx, bw).mean((1, 3)) for x in a]); d = np.abs(np.diff(g, axis=0)); whole = d.mean((1, 2)); worst = np.percentile(d.reshape(len(d), -1), 98, axis=1); bad = []
for n, s in (("整張", whole), ("最差的塊", worst)):
    for i in range(len(s)):
        o = np.r_[s[max(0, i - 5):i], s[i + 1:i + 6]]; r = s[i] / max(np.median(o), .15)
        if r > 2.5 and s[i] > 1.5: bad.append((i + 1, n, round(float(r), 1), round(float(s[i]), 1)))
    print(n, "每格差 中位 %.2f 最大 %.2f（0～255）" % (np.median(s), s.max()))
print("格數", len(a), "跳動", bad or "沒有"); sys.exit(1 if bad else 0)
