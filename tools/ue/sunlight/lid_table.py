# -*- coding: utf-8 -*-
"""量低雲頭上那幾層雲（中層雲、卷雲）被太陽照亮後灑到低雲的光，印出 light.py 的 LID 和 AzrTrueSun.cpp 的 kLid 要的表（上層雲形或打光改了才要重跑，約 3 分鐘）。
用法：python3 lid_table.py <固定立體雲的資料夾，要有 Hi.u8、Hi2.u8>
鏡頭在低雲頂 5.4 km，八個地點平均；每個方向照 cos² 加權（同 light.py 的 six），有上層雲減沒有上層雲。太陽盤四周太亮的（3 萬 cd/m² 以上）收在 3 萬。"""
import sys, numpy as np, light as L

AT = [(5298, -4064), (20000, 30000), (-15000, 20000), (40000, 0), (-30000, -20000), (0, 45000), (10000, -40000), (-45000, 5000)]
N = 40


def one(vol, el, yaw, pitch, fov):
    f = np.tan(np.radians(fov / 2)); y, x = np.mgrid[0:N, 0:N] + .5; X = (x / N * 2 - 1) * f; Y = (1 - y / N * 2) * f; c = 1 / np.sqrt(1 + X * X + Y * Y); top = pitch > 45; r = []
    for at in AT:
        q = [L.frame(vol, 12, cam=(0, 0, 5400.), yaw=yaw, pitch=pitch, fov=fov, w=N, h=N, parts=True, at=(250., float(el), 0., -50.), P=dict(at=at, hi=h, under=0, nolow=1, lid=0))[1] for h in (1, 0)]
        w = c ** 5 * (q[1]["bg"].max(-1) < 5e4) * (1 if top else np.degrees(np.arcsin(Y * c)) > 5); r.append((np.minimum(q[0]["L"] - q[1]["L"], 3e4) * w[..., None]).sum((0, 1)) / (w if top else c ** 5).sum())      # 平視的下半邊是海，不算這份光，但分母要算
    return np.mean(r, 0) / L.SET["sun"] * 1e6


if __name__ == "__main__":
    for el in L.LIDEL: print("    " + str([int(round(v / 10) * 10) for v in np.concatenate([one(sys.argv[1], el, 0, 89.9, 130)] + [one(sys.argv[1], el, 250 + a, 0, 100) for a in (0, 45, 90, 135, 180)])]) + ",", flush=True)
