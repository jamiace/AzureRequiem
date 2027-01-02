# -*- coding: utf-8 -*-
"""核彈推開固定立體雲，離線畫幾格。雲形、打光、推開雲的式子都直接編譯遊戲那一份（AzrCloudVol.ush、AzrCloudVolSun.ush、AzrCloudDisturb.ush、AzrCloudDisturb.h）。
用法：python3 still.py <雲> <輸出資料夾> <機位> <引爆後幾秒,…>  [--light live|map|old] [--w 640]
  --light photon＝逐顆光子追蹤（當標準答案，約 3 分鐘）；live＝被推開的雲重算散開的陽光（AzrSunScatter.ush，遊戲每格現算的那一份）；map＝讀推開以前那一格；old＝當作雲沒被推開（座標不換）"""
import argparse, os, sys, time, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE + "/../sunlight"); import light as L
A = argparse.ArgumentParser(); A.add_argument("vol"); A.add_argument("out"); A.add_argument("cam"); A.add_argument("t"); A.add_argument("--light", default="live"); A.add_argument("--w", type=int, default=640); A.add_argument("--hour", type=float, default=15.88); A.add_argument("--nofire", type=int, default=0); A.add_argument("--iters", type=int, default=40); a = A.parse_args()
AT = (-32900, -53200)      # 爆心（−32900, −28200）四周雲最滿（八成三），洞看得最清楚
# 爆心在鏡頭正前方 25 km、離海面 1,500 m。at＝鏡頭在雲的座標（東、北，m）；朝北看時 z 是高度
C = {"w30k": dict(at=AT, z=9144, yaw=0, pitch=-20, fov=91.5, d=25000),      # 30,000 ft，並排用
     "w10k": dict(at=AT, z=3048, yaw=0, pitch=0, fov=91.5, d=25000),      # 10,000 ft 平視，同網頁版起始位置
     "w20k": dict(at=AT, z=6096, yaw=0, pitch=-14, fov=91.5, d=25000),
     "ue": dict(at=(-45178, 0), z=6004, yaw=90, pitch=-3, fov=91.5, d=20000),      # 雲端 Unreal 拍的那個機位，可以直接對
     "ued": dict(at=(-45178, 0), z=6004, yaw=90, pitch=-36, fov=91.5, d=20000),      # 同上，往下 36 度
     "u30": dict(at=(-45178, 0), z=6004, yaw=90, pitch=-6, fov=51, d=20000),      # 導演 12-29 13:13 定案的視角（直向 30 度）
     "u28": dict(at=(-45178, 0), z=6000, yaw=90, pitch=-5, fov=51, d=28000),      # 驗收 12-29 指定的並排機位
     "far": dict(at=(-45178, 0), z=6000, yaw=105, pitch=-6, fov=16, d=28000, nyaw=90),      # 同 u28，拉近看對面那一側的牆
     "near": dict(at=(-45178, 0), z=6000, yaw=83, pitch=-13, fov=18, d=28000, nyaw=90),      # 同 u28，拉近看正前方的牆
     "fix": dict(at=AT, z=6000, yaw=0, pitch=-3, fov=62, d=20000),      # 驗收的固定鏡頭
     "top": dict(at=AT, z=26000, yaw=0, pitch=-58, fov=80, d=16000),
     "low": dict(at=AT, z=300, yaw=0, pitch=14, fov=75, d=25000),
     "in": dict(at=AT, z=3600, yaw=0, pitch=-6, fov=80, d=0)}      # 就在爆心上面（看洞壁）
# 機位也可以寫「爆心東,爆心北,離爆心幾公里,從爆心看往哪個方位,鏡頭方位」：10,000 ft、抬頭 6 度（第一關晴天：<雲>＝認可白天05 搬高 1,584 m，環境變數 AZR_UP=1584）
if "," in a.cam: q = list(map(float, a.cam.split(","))); b = np.radians(q[3]); C[a.cam] = dict(at=(q[0] + 1e3 * q[2] * np.sin(b), q[1] + 1e3 * q[2] * np.cos(b)), z=3050, yaw=q[4], pitch=6, fov=91.5, d=1e3 * q[2], nyaw=q[3] + 180)
c = C[a.cam]; y = np.radians(c.get("nyaw", c["yaw"])); c["e"] = c["at"][0] + np.sin(y) * c["d"]; c["n"] = c["at"][1] + np.cos(y) * c["d"]; os.makedirs(a.out, exist_ok=True)
for t in map(float, a.t.split(",")):
    dis = [c["e"], c["n"], 1500, t, 0] if t >= 0 else []; P = {"at": c["at"], "dis": dis, "nofire": a.nofire}; t0 = time.time()
    if a.light in ("live", "photon") and dis:
        k = ("p" if a.light == "photon" else "x") + "%03d" % round(t if t >= 100 else t * 10 % 1000); f = "%s/Sun_%s.u8" % (a.vol, k); j = "/tmp/dis/%s.j" % k
        if not os.path.exists(f) or os.environ.get("REDO"): az, el = L.when(a.hour)[:2]; np.concatenate([L.vec(az, el), [0], dis]).astype("f4").tofile(j); L.run(a.vol, "%s %s %s %d\n" % (j, f, *(("b", 12) if a.light == "photon" else ("s", a.iters))))
        P["live"] = k
    s = time.time(); img = L.frame(a.vol, a.hour, cam=(0, 0, c["z"]), yaw=c["yaw"], pitch=c["pitch"], fov=c["fov"], w=a.w, h=a.w * 9 // 16, P=P); f = "%s/%s_%s_%05.1f.png" % (a.out, a.cam, a.light, t); L.save(img, f); print(f, "陽光 %.0f 秒 畫 %.0f 秒" % (s - t0, time.time() - s), flush=True)
