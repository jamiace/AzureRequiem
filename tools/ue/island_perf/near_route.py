# -*- coding: utf-8 -*-
"""貼近島面的連續拍攝路線：查地面會不會不見、樹有沒有浮起、換級時會不會跳（2026-12-27）。
用法：python tools/ue/island_perf/near_route.py <island_rock.py 輸出的 height.bin>　→ 同資料夾的 island_near.csv、island_out.csv
  island_near：從西北海上飛進島，全程貼著地面 50～500 m；第 54 秒消失的那一格（北 7691、東 -15668）就在起點附近
  island_out ：從島上空 500 m 往西北退到 46 km 外，鏡頭一直看著島：位移上限的分級、近處關掉位移的塊，全都會經過
欄位同 f14_hero.csv。只是鏡頭路線，不是飛機真的飛得出來的動作"""
import os, sys
import numpy as np
from scipy.ndimage import gaussian_filter1d, map_coordinates, maximum_filter1d
B = open(sys.argv[1], "rb").read()
N = int(np.frombuffer(B, "<i4", 1)[0]); X0, Y0, ST = np.frombuffer(B, "<f4", 3, 4); H = np.frombuffer(B, "<f4", N * N, 16).reshape(N, N)      # H[北, 東]
def ground(x, y): return np.maximum(map_coordinates(H, [(x - X0) / ST, (y - Y0) / ST], order=1, mode="nearest"), 0.0)

def save(name, note, t, x, y, z, yaw, pitch, fov):
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name), "w", encoding="utf-8", newline="\n") as f:
        f.write("t,x_m,y_m,z_m,yaw,pitch,roll,hour,vfov\n")
        for r in zip(t, x, y, z, yaw, pitch): f.write("%.5f,%.2f,%.2f,%.2f,%.3f,%.3f,0,16.2,%g\n" % (*r, fov))
    a = z - ground(x, y); print("%s：%s，%.0f 秒，離地 %.0f～%.0f m" % (name, note, t[-1], a.min(), a.max()))
    return a

FPS = 60
# ---- 貼近
P = np.array([(8300.0, -17000.0), (7000.0, -14600.0), (5200.0, -11800.0), (4300.0, -8800.0), (3600.0, -6000.0), (2000.0, -3500.0)])
d = np.r_[0, np.cumsum(np.hypot(*np.diff(P, axis=0).T))]; s = np.linspace(0, d[-1], 4000)
x, y = (gaussian_filter1d(np.interp(s, d, P[:, i]), 220, mode="nearest") for i in (0, 1))
s = np.r_[0, np.cumsum(np.hypot(np.diff(x), np.diff(y)))]; SPEED = 420.0; T = s[-1] / SPEED; t = np.arange(int(T * FPS)) / FPS      # 約 816 kt【提案】
x, y = np.interp(t * SPEED, s, x), np.interp(t * SPEED, s, y); g = ground(x, y)
want = 70 + 190 * (0.5 + 0.5 * np.cos(2 * np.pi * t / 13.0))      # 一下貼地、一下拉高
z = gaussian_filter1d(maximum_filter1d(g, FPS), FPS * 0.35, mode="nearest") + want
yaw = np.degrees(np.unwrap(np.arctan2(np.gradient(y), np.gradient(x)))); climb = np.degrees(np.arctan2(gaussian_filter1d(np.gradient(z), FPS * 0.6), SPEED / FPS))
a = save("island_near.csv", "貼近", t, x, y, z, yaw % 360, np.clip(climb * 0.6 - 9, -30, 14), 45)
assert t[-1] >= 10 and a.min() >= 50 and np.percentile(a, 95) <= 500, "離地高度不在 50～500 m"
# ---- 從近退到遠：水平距離等比例拉開
t = np.arange(26 * FPS) / FPS; k = np.clip(t / 24.0, 0, 1); k = k * k * (3 - 2 * k)
D = 1500.0 * (46000.0 / 1500.0) ** k; c = np.array([4000.0, -6000.0]); u = np.array([np.cos(np.radians(-45)), np.sin(np.radians(-45))])
x, y = c[0] + u[0] * D, c[1] + u[1] * D; z = np.maximum(ground(c[0] + u[0] * np.linspace(1500, 12000, 200), c[1] + u[1] * np.linspace(1500, 12000, 200)).max() + 500.0, 0) + 1500.0 * k
pitch = -np.degrees(np.arctan2(z - 700.0, D + 1000.0))
save("island_out.csv", "從近到遠", t, x, y, z, np.full(len(t), 135.0), pitch, 45)
