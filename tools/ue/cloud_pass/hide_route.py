# -*- coding: utf-8 -*-
"""azr.CloudPass.HideSea 的考試路線：雲海上急轉加快速滾轉 → 俯衝穿過雲 → 從雲底出來看到海。14 秒，每秒 60 列（-AzrFly=@檔案 的格式）。
看什麼：新露出來的海（畫面邊、雲縫、穿出雲底那一刻）有沒有一塊一塊慢半拍才出現、顏色不對。
用法：python3 hide_route.py <輸出.csv>"""
import sys
import numpy as np

HZ, V = 60, 230.0
t = np.arange(0, 14 * HZ + 1) / HZ
ease = lambda a, b: np.clip((t - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((t - a) / (b - a), 0, 1))
roll = 65 * (ease(.6, 1.4) - 2 * ease(2.4, 3.6) + ease(4.6, 5.4)) + 30 * (ease(11.0, 11.8) - ease(13, 13.8))      # 最快約 160 度／秒
yaw = 315 + np.cumsum(np.tan(np.radians(roll)) * 9.81 / V * 57.3 * 1.6) / HZ
pitch = -10 - 34 * (ease(5.2, 6.4) - ease(10.0, 11.4)) + 8 * ease(10.2, 11.6)
p, y = np.radians(pitch), np.radians(yaw)
pos = np.cumsum(np.stack([np.cos(p) * np.cos(y), np.cos(p) * np.sin(y), np.sin(p)], 1) * V / HZ, 0) + np.array([1593.0, -359.0, 2080.0])
print("最低 %.0f m、最高 %.0f m、滾轉最快 %.0f 度／秒" % (pos[:, 2].min(), pos[:, 2].max(), np.abs(np.diff(roll)).max() * HZ))
np.savetxt(sys.argv[1], np.column_stack([t, pos, yaw % 360, pitch, roll, np.full(len(t), 15.8)]), "%.4f", ",", header="t,x_m,y_m,z_m,yaw,pitch,roll,hour", comments="")
