# -*- coding: utf-8 -*-
"""台64 沿線（兩側 150 m）的路口：站在路中間的燈桿拿掉。detail.ts、street_lamps.py 都只跟同一類的路比，街道和匝道、幾條街疊成一個大路口時會漏。
判定：從桿腳往路外走 12 m，每 2 m 一點，最多一點沒踩在街道路面上（高差 3.5 m 內：疊在一起的幾條街高低會差 2～3 m）。街道的燈、高架的燈都查；高架之間的中央護欄不算（那裡沒有街道）。地上的光不動，只拿掉燈桿和燈頭【提案】
用法：python3 -I tools/ue/stage3/lamp_clean.py <stage3_lamps.bin> <stage3_street_lamps.bin>（兩個都就地改） <轉出的網格資料夾>
"""
import glob, json, os, struct, sys
import numpy as np
CELL, WIDE, OUT = 4032, 150.0, 12
REC = np.dtype([("n", "<u2"), ("e", "<u2"), ("z", "<i2"), ("y", "u1"), ("h", "u1")])


def streets(src, line):
    """沿線的街道三角形：東、南、高"""
    A, lo, hi = [], line.min(0) - WIDE - 20, line.max(0) + WIDE + 20
    for f in sorted(glob.glob(src + "/R_*.s3m")):
        b = open(f, "rb").read(); n, m = struct.unpack_from("<ii", b, 4); i, j = [int(q.replace("m", "-")) for q in os.path.basename(f)[2:-4].split("_")]
        P = np.frombuffer(b, "<f4", n * 3, 12).reshape(-1, 3).astype(float) / 100; T = np.frombuffer(b, "<u4", m * 3, 12 + n * 52).reshape(-1, 3); v = np.c_[P[:, 1] + (i + .5) * CELL, (j + .5) * CELL - P[:, 0], P[:, 2]][T]
        A.append(v[((v[:, :, :2].max(1) > lo) & (v[:, :, :2].min(1) < hi)).all(1)])
    return np.concatenate(A)


def main(deck, street, src):
    from scipy.spatial import cKDTree
    D = np.concatenate([np.array(d)[:, [0, 2]] for d in json.load(open(src + "/t64_design.json"))]); near = cKDTree(D); A = streets(src, D); G = {}
    for k, (a, b) in enumerate(zip(np.floor(A[:, :, :2].min(1) / 16).astype(int), np.floor(A[:, :, :2].max(1) / 16).astype(int))):
        for u in range(a[0], b[0] + 1):
            for v in range(a[1], b[1] + 1): G.setdefault((u, v), []).append(k)

    def on(x, z, y):
        a = A[G.get((int(x // 16), int(z // 16)), [])]
        if not len(a): return False
        p, q, r = a[:, 0], a[:, 1], a[:, 2]; d = (q[:, 1] - r[:, 1]) * (p[:, 0] - r[:, 0]) + (r[:, 0] - q[:, 0]) * (p[:, 1] - r[:, 1]); d = np.where(np.abs(d) < 1e-6, np.inf, d)
        s = ((q[:, 1] - r[:, 1]) * (x - r[:, 0]) + (r[:, 0] - q[:, 0]) * (z - r[:, 1])) / d; t = ((r[:, 1] - p[:, 1]) * (x - r[:, 0]) + (p[:, 0] - r[:, 0]) * (z - r[:, 1])) / d
        return bool(((s >= 0) & (t >= 0) & (s + t <= 1) & (d < np.inf) & (np.abs(s * p[:, 2] + t * q[:, 2] + (1 - s - t) * r[:, 2] - y) < 3.5)).any())

    def bad(L):
        """L：北、東、高、朝路內的方向、桿高"""
        g = np.zeros(len(L), bool)
        for k in np.nonzero((near.query(np.c_[L[:, 1], -L[:, 0]])[0] < WIDE) & (L[:, 4] > 0))[0]:
            n, e, y, w = L[k, :4]; g[k] = sum(on(e - np.sin(w) * (1.1 + c), -n + np.cos(w) * (1.1 + c), y) for c in range(2, OUT + 1, 2)) >= OUT // 2 - 1
        return g
    b = open(deck, "rb").read(); L = np.frombuffer(b, "<f4", offset=8).reshape(-1, 6).astype(float); g = bad(L); K = L[~g].astype("<f4"); open(deck, "wb").write(b"S3L1" + struct.pack("<i", len(K)) + K.tobytes())
    print("高架的燈站在路口中間：拿掉 %d／%d 盞" % (g.sum(), len(L)))
    b = open(street, "rb").read(); nu, n = struct.unpack_from("<ii", b, 4); c = np.frombuffer(b, "<i4", nu * 4, 12).reshape(-1, 4); r = np.frombuffer(b, REC, n, 12 + nu * 16); o = np.repeat(c[:, :2], c[:, 3], axis=0); assert (c[:, 2] == np.r_[0, np.cumsum(c[:, 3])[:-1]]).all()
    L = np.c_[(o[:, 0] + r["n"] / 65535) * 1000, (o[:, 1] + r["e"] / 65535) * 1000, r["z"] * .05, r["y"] / 256 * 2 * np.pi, r["h"]]; g = bad(L); cnt = np.add.reduceat((~g).astype(int), c[:, 2]); k = cnt > 0; c = np.c_[c[k, :2], np.r_[0, np.cumsum(cnt[k])[:-1]], cnt[k]].astype("<i4")
    open(street, "wb").write(b"S3S1" + struct.pack("<ii", len(c), int((~g).sum())) + c.tobytes() + r[~g].tobytes())
    print("街道的燈站在路口中間：拿掉 %d／%d 盞" % (g.sum(), len(L)))


if __name__ == "__main__": main(*sys.argv[1:4])
