# -*- coding: utf-8 -*-
"""鏡頭不動的動態找閃動。用法：python3 flicker.py <逐格.npy>… [每格秒數 每份雲幾秒]
每 8×8 點取平均亮度（0～255），看：1. 一格忽然跳多少；2. 一亮一暗又一亮（來回閃）的格子有幾成；3. 換下一份雲的那一格有沒有比平常跳得多。"""
import sys, numpy as np
f = [a for a in sys.argv[1:] if a.endswith(".npy")]; r = [float(a) for a in sys.argv[1:] if not a.endswith(".npy")]
for p in f:
    a = np.load(p, mmap_mode="r"); n, h, w = a.shape[:3]; b = a[:, :h // 8 * 8, :w // 8 * 8].astype("f4").mean(3).reshape(n, h // 8, 8, w // 8, 8).mean((2, 4)); d = np.diff(b, axis=0); m = abs(d).mean((1, 2)); med = np.array([np.median(m[max(0, i - 5):i + 6]) for i in range(len(m))])
    flip = (d[1:] * d[:-1] < 0) & (np.minimum(abs(d[1:]), abs(d[:-1])) > 3); print(f"{p.split('/')[-1]}：{n} 格，整張每格平均變 {np.median(m):.2f}、最大 {m.max():.2f}；和前後比最突出 {(m / np.maximum(med, .05)).max():.2f} 倍（第 {(m / np.maximum(med, .05)).argmax() + 1} 格）；最差的小塊 99.9% 在 {np.percentile(abs(d), 99.9):.1f} 內；來回閃 {flip.mean() * 100:.3f}%")
    if len(r) == 2:
        t = np.arange(n) * r[0] / r[1]; k = np.floor(t[1:]) != np.floor(t[:-1]); print(f"  跨過換雲那一格平均變 {m[k].mean():.3f}，其他 {m[~k].mean():.3f}")
