"""海面細浪的斜率圖 T_AzrOceanSlope.png（512×512、可重複）：幾千道方向、波長、相位都不同的浪疊起來（依風浪的樣子分配），不是十幾道正弦波 → 不會有一圈圈的指紋。
  R、G＝順風／橫風方向的斜率（標準差 1，±5 → 0～1），B＝高度。數值【提案】
用法：python tools/ue/make_ocean_slopes.py <輸出資料夾>"""
import os, sys
import numpy as np
from PIL import Image

N = 512
r = np.random.default_rng(12)
k = np.fft.fftfreq(N, 1 / N); kx, ky = np.meshgrid(k, k); K = np.hypot(kx, ky) + 1e-9
th = np.arctan2(ky, kx)
E = np.exp(-(5.0 / K) ** 4) * K ** -4.2 * np.exp(-(K / 170) ** 2)          # 高度譜：最長的浪約一張圖 1/5，越短越矮
E *= 0.12 + np.cos(th) ** 2 * 1.0                                         # 多半順風，也有交叉的
H = np.sqrt(E) * (r.normal(size=(N, N)) + 1j * r.normal(size=(N, N))); H[0, 0] = 0
f = lambda a: np.fft.ifft2(a).real
h, sx, sy = f(H), f(1j * kx * H), f(1j * ky * H)
s = np.sqrt((sx ** 2 + sy ** 2).mean()); sx /= s; sy /= s; h /= h.std()
v = np.clip(np.stack([sx / 10 + .5, sy / 10 + .5, h / 8 + .5, np.ones_like(h)], -1), 0, 1)
Image.fromarray(np.round(v * 255).astype(np.uint8), "RGBA").save(os.path.join(sys.argv[1], "T_AzrOceanSlope.png"))
