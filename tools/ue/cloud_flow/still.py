# -*- coding: utf-8 -*-
"""雲隨時間變形（AzrCloudVol.ush 的 AzrVol_Warp、AzrVol_Grow），離線畫幾格。雲形、打光、變形的式子都直接編譯遊戲那一份；不是 Unreal 畫面。
用法：python3 still.py <雲> <輸出資料夾> <機位> <過了幾分鐘,…> [--w 640]。每一格的陽光照變形後的雲重算"""
import argparse, os, sys, time, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE + "/../sunlight"); import light as L
A = argparse.ArgumentParser(); A.add_argument("vol"); A.add_argument("out"); A.add_argument("cam"); A.add_argument("t"); A.add_argument("--w", type=int, default=640); A.add_argument("--hour", type=float, default=15.88); A.add_argument("--iters", type=int, default=25); a = A.parse_args()
AT = (-32900, -53200)      # 同 cloud_disturb/still.py
C = {"w10k": dict(z=3048, yaw=0, pitch=-6, fov=75), "w20k": dict(z=6096, yaw=0, pitch=-14, fov=75), "low": dict(z=300, yaw=0, pitch=16, fov=75), "near": dict(z=3600, yaw=0, pitch=-12, fov=50), "top": dict(z=3048, yaw=4, pitch=-15, fov=32)}
c = C[a.cam]; os.makedirs(a.out, exist_ok=True); os.makedirs("/tmp/flow", exist_ok=True)
for n, t in enumerate(map(float, a.t.split(","))):
    P = {"at": AT, "t": t * 60}; k = "%04.0f" % (t * 10); f = "%s/Sun_t%s.u8" % (a.vol, k); t0 = time.time()
    if not os.path.exists(f) or os.environ.get("REDO"): j = "/tmp/flow/%s.j" % k; az, el = L.when(a.hour)[:2]; np.concatenate([L.vec(az, el), [0] * 11, [t * 60]]).astype("f4").tofile(j); L.run(a.vol, "%s %s s %d\n" % (j, f, a.iters))
    P["live"] = "t" + k; s = time.time(); img = L.frame(a.vol, a.hour, cam=(0, 0, c["z"]), yaw=c["yaw"], pitch=c["pitch"], fov=c["fov"], w=a.w, h=a.w * 9 // 16, P=P)
    f = "%s/%s_%05.1f分.png" % (a.out, a.cam, t); L.save(img, f); print(f, "陽光 %.0f 秒 畫 %.0f 秒" % (s - t0, time.time() - s), flush=True)
