# -*- coding: utf-8 -*-
"""離線連續飛行錄影，並逐格檢查雲有沒有換掉。
用法：python3 film.py <資料夾> <路線> <輸出.mp4> [寬 高 每秒格數]。路線：climb（400→10,000 ft）、dive（30,000→400 ft）、turn（3,500 ft 轉一圈）、through（穿雲）"""
import subprocess, sys, os, numpy as np
D, R, OUT = sys.argv[1:4]; W, H, FPS = [int(x) for x in sys.argv[4:7]] if len(sys.argv) > 6 else (640, 360, 15)
FT = .3048; SUN = (257.6, 24.55); s = lambda t: t * t * (3 - 2 * t)
def path(r):
    """每格：東 北 高（m） 方位 俯仰 視角 太陽方位 仰角；水平 150 m/s，和 ROG 的 AzrFly 一樣往方位 335 直飛"""
    n = {"climb": 40, "dive": 40, "turn": 24, "through": 30}[r] * FPS; o = []
    for i in range(n):
        k = i / (n - 1); t = i / FPS; e, w, z, yaw, p = 10000., -30000., 400 * FT, 335., 0.
        if r == "climb": z = (400 + 9600 * k) * FT; p = 8 - 22 * s(k)
        if r == "dive": z = (30000 - 29600 * s(k)) * FT; p = -14 - 14 * np.sin(np.pi * k) + 22 * max(k - .8, 0) / .2 * 1.
        if r == "turn": z = 3500 * FT; yaw += 360 * k; p = 8
        if r == "through": z = (6200 - 3400 * s(k)) * FT; p = -6 + 8 * k
        if r != "turn": e += 150 * t * np.sin(np.radians(yaw)); w += 150 * t * np.cos(np.radians(yaw))
        o.append((e, w, z, yaw, p, 60., *SUN))
    return np.array(o)
P = path(R); T = OUT + ".path"; np.savetxt(T, P, "%.3f"); subprocess.run([D + "/fly", D, T, OUT + ".rgb", str(W), str(H), OUT + ".a"], check=True, stderr=subprocess.DEVNULL)
subprocess.run(f"ffmpeg -loglevel error -y -f rawvideo -pix_fmt rgb24 -s {W}x{H} -r {FPS} -i '{OUT}.rgb' -c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart '{OUT}'", shell=True, check=True)
A = np.fromfile(OUT + ".rgb", "u1").reshape(-1, H, W, 3)
d = np.array([np.abs(A[i + 1].astype("i2") - A[i]).mean() for i in range(len(A) - 1)]); m = np.array([np.median(d[max(0, i - 7):i + 8]) for i in range(len(d))])
print(R, len(A), "格；相鄰格平均差 中位 %.2f 最大 %.2f；和前後一秒比最突出 %.2f 倍（第 %d 格）" % (np.median(d), d.max(), ((d + .3) / (m + .3)).max(), ((d + .3) / (m + .3)).argmax()))
for f in (T, OUT + ".rgb", OUT + ".a"): os.remove(f)
