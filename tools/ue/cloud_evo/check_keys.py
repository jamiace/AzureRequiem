# -*- coding: utf-8 -*-
"""兩份雲之間用內插補，會差多少。用法：python3 check_keys.py <時刻資料夾> <前> <真正的中間> <後>
比雲面附近（±100 m）每一格：內插出來的雲面位置和直接算的差幾公尺；再比雲面的銳利度，內插時變糊、到點又變利，就會看成一閃一閃。"""
import sys, numpy as np
d, a, m, b = sys.argv[1:5]; R = lambda t: np.memmap(f"{d}/{t}/S.u8", "u1", "r", shape=(64, 2048, 2048))[8:52, :1024, :1024].astype("f4") * (640 / 255) - 384
A, M, B = R(a), R(m), R(b); w = (float(m) - float(a)) / (float(b) - float(a)); I = A * (1 - w) + B * w; n = abs(M) < 100; e = abs(I - M)[n]
g = lambda V: np.sqrt(sum(np.square(np.diff(V, axis=k))[:43, :1023, :1023] for k in (1, 2)))[n[:43, :1023, :1023]].mean()
print(f"{a}→{m}→{b} 秒：雲面位置差 平均 {e.mean():.2f} m，99% 在 {np.percentile(e, 99):.1f} m 內（一格 42.5 m）；銳利度 前 {g(A):.2f} 中間內插 {g(I):.2f} 中間直接算 {g(M):.2f} 後 {g(B):.2f}")
