#!/usr/bin/env python3
"""讓 F-14 每片舵面都動到的路線（導演 12-16 08:58：「截图的时候要截所有的舵面都做动的情形」）。
0 平飛 → 2 右滾 → 5 左滾 → 9 拉桿 → 14 收油門、開減速板、減到 80 m/s（襟翼、縫翼放下） → 26 加速到 400 m/s（邊轉邊加速，主翼收到 68 度，三片襟翼由內到外依序鎖上） → 48 結束。
用法：python3 -I surface_route.py > f14_surface.csv；要看每一秒舵面幾度用 surface_check.cpp"""
import math
HZ, T = 60, 50; g = 9.81
def key(t, K):
    for (a, x), (b, y) in zip(K, K[1:]):
        if t <= b: k = max(0, min(1, (t - a) / (b - a))); return x + (y - x) * k * k * (3 - 2 * k)
    return K[-1][1]
BANK = [(0, 0), (2, 0), (3.4, 70), (4.6, 70), (6.6, -65), (7.6, -65), (8.8, 0), (32, 0), (34, 70), (39, 81), (41, 81), (43, 0), (50, 0)]      # 32～42 秒邊加速邊轉：襟翼要在大攻角才放下，這樣看得到收翼時三片依序鎖上
CLIMB = [(0, 0), (9, 0), (11.5, 26), (13.0, 26), (16, 0), (50, 0)]      # 航跡仰角
SPEED = [(0, 215), (12, 200), (24, 80), (27, 80), (47, 405), (50, 405)]
x = y = 0.0; z = 3000.0; hd = 0.0; print("t,x_m,y_m,z_m,yaw,pitch,roll,hour,vfov")
for i in range(T * HZ + 1):
    t = i / HZ; v = key(t, SPEED); b = math.radians(key(t, BANK)); c = math.radians(key(t, CLIMB))
    if i % 6 == 0: print("%.5f,%.3f,%.3f,%.3f,%.3f,%.3f,%.3f,15.2,60" % (t, x, y, z, math.degrees(hd), math.degrees(c), math.degrees(b)))
    hd += g * math.tan(b) / v / HZ; x += v * math.cos(c) * math.cos(hd) / HZ; y += v * math.cos(c) * math.sin(hd) / HZ; z += v * math.sin(c) / HZ
