#!/usr/bin/env python3
"""內陸水面（W_*.s3m）拿掉落在海面上的那些格子：網頁版靠顏色混成一樣看不出來，Unreal 的海面是另一個材質，會看到一片片浮在岸邊的亮板。
用法：python3 -I water_clip.py <轉出的資料夾> [只印不寫]。離岸距離用 stage3_height.bin（正＝水，負＝陸地）；水位高過 MAXH 的是真的上游河段、埤塘，不動"""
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
    a = np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1) / 2; bad = (SH[j, i] > -ST) & (T[:, :, 2].max(1) < MAXH); tot += a.sum(); cut += a[bad].sum()
    if bad.any() and not DRY:      # 退化成一點：檔案大小、頂點都不變，匯入時會自己丟掉
        J = I[~bad]
        if len(J) == 0: J = np.zeros((1, 3), "<u4")
        q = r[:o] + J.astype("<u4").tobytes(); q[8:12] = np.int32(len(J)).tobytes(); open(f, "wb").write(q)
    if bad.any(): print(os.path.basename(f), int(bad.sum()), "/", int(m))
print("水面 %.2f km²，拿掉 %.2f km²" % (tot / 1e6, cut / 1e6))
# 第二趟：主河道裡還剩一小片一小片水位 4～7 m 的（水位是從地形推的，河邊有雜訊），一樣會浮在海面上。連在一起的一片，面積小、水位中位數低的拿掉；真的上游河段又長又高，留著
if not DRY:
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    F, own, idx, C, A, Y, K = [], [], [], [], [], [], []
    for f in sorted(glob.glob(D + "/W_*.s3m")):
        r = open(f, "rb").read(); n, m = np.frombuffer(r, "<i4", 2, 4); o = len(r) - m * 12; I = np.frombuffer(r, "<u4", m * 3, o).reshape(-1, 3); it = at[os.path.basename(f)[:-4]]
        P = np.frombuffer(r, "<f4", n * 3, 12).reshape(-1, 3) / 100.0 + [-it["cz"], it["cx"], 0]; T = P[I]; c = T.mean(1)
        i = np.clip(((c[:, 0] - N0) / ST).round().astype(int), 0, NN - 1); j = np.clip(((c[:, 1] - E0) / ST).round().astype(int), 0, NE - 1); w = np.nonzero(SH[j, i] > -ST)[0]
        own += [len(F)] * len(w); F.append((f, r, o, I)); idx.append(w); C.append(np.round(T[w][:, :, :2]).astype(np.int64)); A.append(np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1)[w] / 2); Y.append(T[w][:, :, 2].max(1))
    own, idx, C, A, Y = np.array(own), np.concatenate(idx), np.concatenate(C), np.concatenate(A), np.concatenate(Y); u, v = np.unique(C.reshape(-1, 2), axis=0, return_inverse=True); v = v.reshape(-1, 3); q = np.arange(len(v)).repeat(3)
    k, lab = connected_components(coo_matrix((np.ones(len(q)), (q, v.ravel() + len(v))), shape=(len(v) + len(u),) * 2), False); lab = lab[:len(v)]; ar = np.bincount(lab, A, k); s = np.argsort(lab); b = np.searchsorted(lab[s], np.arange(k + 1)); med = np.array([np.median(Y[s[b[a]:b[a + 1]]]) if b[a + 1] > b[a] else 99 for a in range(k)])
    drop = ((ar < 120000) & (med < 7.0))[lab]; print("又拿掉零碎的 %.2f km²" % (A[drop].sum() / 1e6))
    for a, (f, r, o, I) in enumerate(F):
        d = idx[drop & (own == a)]
        if len(d): J = np.delete(I, d, 0); J = J if len(J) else np.zeros((1, 3), "<u4"); q = bytearray(r[:o] + J.astype("<u4").tobytes()); q[8:12] = np.int32(len(J)).tobytes(); open(f, "wb").write(q)
# 第三趟：五股端台64 旁邊那條小河（約 1.8 km）：下面已經有海面的水道，上面這層的水位卻是 3～15 m 忽高忽低（量到堤防、橋去了），從橋上看是一片鋸齒的藍板浮著。整段用海面，這層拿掉
FLAT = [(8150, 9200, 16850, 18800)]      # 網頁座標 x0, x1, z0, z1
for f in [] if DRY else sorted(glob.glob(D + "/W_*.s3m")):
    r = open(f, "rb").read(); n, m = np.frombuffer(r, "<i4", 2, 4); o = len(r) - m * 12; I = np.frombuffer(r, "<u4", m * 3, o).reshape(-1, 3); it = at[os.path.basename(f)[:-4]]
    P = np.frombuffer(r, "<f4", n * 3, 12).reshape(-1, 3) / 100.0 + [-it["cz"], it["cx"], 0]; i = np.clip(((P[:, 0] - N0) / ST).round().astype(int), 0, NN - 1); j = np.clip(((P[:, 1] - E0) / ST).round().astype(int), 0, NE - 1); wet = (SH[j, i] > -ST)[I].any(1); c = P[I].mean(1); bad = np.zeros(m, bool)
    for x0, x1, z0, z1 in FLAT: bad |= wet & (c[:, 1] > x0) & (c[:, 1] < x1) & (-c[:, 0] > z0) & (-c[:, 0] < z1)
    if bad.any(): J = I[~bad]; J = J if len(J) else np.zeros((1, 3), "<u4"); q = bytearray(r[:o] + J.astype("<u4").tobytes()); q[8:12] = np.int32(len(J)).tobytes(); open(f, "wb").write(q); print("五股端小河", os.path.basename(f), int(bad.sum()), "/", int(m))
