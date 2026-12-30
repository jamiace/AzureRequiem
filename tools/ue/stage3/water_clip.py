#!/usr/bin/env python3
"""內陸水面（W_*.s3m）拿掉落在海面上的那些格子：網頁版靠顏色混成一樣看不出來，Unreal 的海面是另一個材質，會看到一片片浮在岸邊的亮板。
用法：python3 -I water_clip.py <轉出的資料夾> [只印不寫]。離岸距離用 stage3_height.bin（負＝水）；水位高過 MAXH 的是真的上游河段、埤塘，不動"""
import glob, json, os, sys
import numpy as np
D = sys.argv[1]; DRY = len(sys.argv) > 2; MAXH = 4.0
b = open(D + "/stage3_height.bin", "rb").read(); NN, NE = np.frombuffer(b, "<i4", 2, 4); N0, E0, ST = np.frombuffer(b, "<f8", 3, 12)
SH = np.frombuffer(b, "<i2", NN * NE, 36 + NN * NE * 2).reshape(NE, NN)
at = {i["name"]: i for i in json.load(open(D + "/manifest.json"))["items"]}
tot = cut = 0.0
for f in sorted(glob.glob(D + "/W_*.s3m")):
    r = bytearray(open(f, "rb").read()); n, m = np.frombuffer(r, "<i4", 2, 4); o = len(r) - m * 12
    I = np.frombuffer(bytes(r), "<u4", m * 3, o).reshape(-1, 3); P = np.frombuffer(bytes(r), "<f4", n * 3, 12).reshape(-1, 3)
    it = at[os.path.basename(f)[:-4]]; T = P[I] / 100.0; c = T.mean(1); x, z = it["cx"], it["cz"]
    i = np.clip(((c[:, 0] - z - N0) / ST).round().astype(int), 0, NN - 1); j = np.clip(((c[:, 1] + x - E0) / ST).round().astype(int), 0, NE - 1)
    a = np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1) / 2; bad = (SH[j, i] < 0) & (T[:, :, 2].max(1) < MAXH); tot += a.sum(); cut += a[bad].sum()
    if bad.any() and not DRY:      # 退化成一點：檔案大小、頂點都不變，匯入時會自己丟掉
        J = I[~bad]
        if len(J) == 0: J = np.zeros((1, 3), "<u4")
        q = r[:o] + J.astype("<u4").tobytes(); q[8:12] = np.int32(len(J)).tobytes(); open(f, "wb").write(q)
    if bad.any(): print(os.path.basename(f), int(bad.sum()), "/", int(m))
print("水面 %.2f km²，拿掉 %.2f km²" % (tot / 1e6, cut / 1e6))
