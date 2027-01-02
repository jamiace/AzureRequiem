# -*- coding: utf-8 -*-
"""第三關匯出：畫在地面上的主要道路（網頁版 d03Tex.ts 的 loadD03Roads）和樹的底色圖。
用法：python -I tools/ue/stage3/roads.py <素材資料夾> <航照 PNG 資料夾> <輸出資料夾>
  S3_Mark_<k>.png   標線：R 到中心線的帶號距離×4＋128、G 虛線相位、B 路寬的一半×4（＋128＝單向）、A 到路緣的距離（128＋公尺×8），只存有標線的塊
  S3_Road_<k>.png   到路緣的距離，只存有路但沒有標線的塊
                    8 m 一格，切成 16 格一塊（四周多留 1 格給內插），一層 56×56 塊。塊切得小，空的地方才不佔顯示卡：64 格一塊要 87 MB，16 格一塊 42 MB，數值一樣
  S3_RoadIdx.png    每塊在哪裡：上半是路、下半是標線；R、G＝編號的低、高位元組，255、255＝沒有
  S3_RoadFar.png    16 m 一格的縮小版，遠處用（有 mip）
  S3_TreeColor.png  32 m 一格，航照裡樹的顏色（只取偏綠的點平均；附近沒有綠的地方用旁邊的）
"""
import glob, os, sys
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
A, PH, OUT = sys.argv[1:4]
T, P, L = 16, 1, 56
S = T + 2 * P
road = np.asarray(Image.open(A + "/roads.png").convert("RGB"))[..., 0]; mark = np.asarray(Image.open(A + "/roadmark.png").convert("RGB"))
if os.path.exists(OUT + "/roads_erase.json"):      # 改道的山路（portals.ts 的 reroute）：原本畫在地面上的那一段擦掉
    import json
    road, mark = road.copy(), mark.copy(); g, RX0, RZ0 = 8.0, -16120.0, -9352.0      # src/world/d03RoadsMeta.ts
    for e in json.load(open(OUT + "/roads_erase.json")):
        if e.get("t64"):      # 台64 主線自己有橋面（t64_level.ts）：地面上多畫的那一份擦掉；只擦中心線上連續畫了 80 m 以上的那幾段；窄的小路（半寬不到 7 m）留著
            from scipy.ndimage import binary_dilation
            c = np.array(e["p"], float).reshape(-1, 2); i, j = np.floor((c - [RX0, RZ0]) / g).astype(int).T; on = binary_dilation(road < 150, iterations=1)[j, i]; s = np.r_[0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]; run = np.zeros(len(c), bool); k = 0
            while k < len(c):
                q = k
                while on[k] and q + 1 < len(c) and on[q + 1]: q += 1
                if on[k] and s[q] - s[k] > 80: run |= (s > s[k] - 40) & (s < s[q] + 40)
                k = q + 1
            i0, j0 = i.min() - 8, j.min() - 8; i1, j1 = i.max() + 9, j.max() + 9; x = RX0 + (np.arange(i0, i1) + 0.5) * g; z = RZ0 + (np.arange(j0, j1) + 0.5) * g; c = c[run]; near = np.zeros((j1 - j0, i1 - i0), bool)
            for q in range(0, len(c), 64): near |= (np.hypot(x[None, :, None] - c[q:q + 64, 0], z[:, None, None] - c[q:q + 64, 1]).min(2) < e["r"])
            hw = (mark[j0:j1, i0:i1, 2] & 127) / 4.0; on = road[j0:j1, i0:i1] < 250; small = binary_dilation(on & (hw > 1) & (hw < 7), iterations=2) & (hw < 7); hit = near & on & ~small
            road[j0:j1, i0:i1][hit] = 255; mark[j0:j1, i0:i1][hit] = (128, 0, 0); print("擦掉地面上多畫的台64", hit.sum(), "格，沿路", int(run.sum()), "點"); continue
        q = np.array(e["p"], float).reshape(-1, 2); s = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]; m = 0 if e.get("all") else e["r"]; t = np.arange(m, s[-1] - m, 2.0); c = np.c_[np.interp(t, s, q[:, 0]), np.interp(t, s, q[:, 1])]
        i0, j0 = np.floor((c.min(0) - e["r"] - [RX0, RZ0]) / g).astype(int); i1, j1 = np.ceil((c.max(0) + e["r"] - [RX0, RZ0]) / g).astype(int); x = RX0 + (np.arange(i0, i1) + 0.5) * g; z = RZ0 + (np.arange(j0, j1) + 0.5) * g
        hit = (np.hypot(x[None, :, None] - c[:, 0], z[:, None, None] - c[:, 1]).min(2) < e["r"]); road[j0:j1, i0:i1][hit] = 255; mark[j0:j1, i0:i1][hit] = (128, 0, 0); print("擦掉改道的路", hit.sum(), "格")
nz, nx = road.shape; tz, tx = -(-nz // T), -(-nx // T)


def pack(src, has, name, skip=None):
    pad = np.pad(src, ((P, T * tz - nz + P), (P, T * tx - nx + P)) + ((0, 0),) * (src.ndim - 2), mode="edge"); idx = np.full((tz, tx), 65535, "u2"); out = []
    for z in range(tz):
        for x in range(tx):
            t = pad[z * T:z * T + S, x * T:x * T + S]
            if has(t) and (skip is None or skip[z, x] == 65535): idx[z, x] = len(out); out.append(t)
    n = -(-len(out) // (L * L))
    for k in range(n):
        im = np.zeros((S * L, S * L) + src.shape[2:], "u1")
        for q, t in enumerate(out[k * L * L:(k + 1) * L * L]): im[q // L * S:q // L * S + S, q % L * S:q % L * S + S] = t
        Image.fromarray(im).save("%s/%s_%d.png" % (OUT, name, k), compress_level=1)
    print(name, len(out), "塊", n, "層"); return idx


# 透明度 0 的點匯入時顏色會被引擎改掉，所以最小 1（離路緣 16 m 以內的路面，畫起來一樣）
both = np.dstack([mark, np.maximum(road, 1)]); i1 = pack(both, lambda t: (t[..., 2] > 0).any(), "S3_Mark"); i0 = pack(road, lambda t: (t < 255).any(), "S3_Road", i1)
ix = np.vstack([i0, i1]); Image.fromarray(np.dstack([ix & 255, ix >> 8, ix * 0]).astype("u1")).save(OUT + "/S3_RoadIdx.png")
far = np.asarray(Image.fromarray(road).resize((nx // 2, nz // 2), Image.BOX)); far = np.pad(far, ((0, -far.shape[0] % 4), (0, -far.shape[1] % 4)), mode="edge"); Image.fromarray(far).save(OUT + "/S3_RoadFar.png"); print("S3_RoadFar", far.shape)      # 長寬補成 4 的倍數，不然顯示卡不能壓縮

# 樹的底色：範圍和 export.ts 的 RANGE 一樣（x −16128～28224、z −12096～44352）
X0, Z0, X1, Z1, C = -16128, -12096, 28224, 44352, 32; w, h = (X1 - X0) // C, (Z1 - Z0) // C
acc, wt = np.zeros((h, w, 3)), np.zeros((h, w)); lin = lambda c: np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
num = lambda t: -int(t[1:]) if t[0] == "m" else int(t)
for kind, S0, pad in (("f", 16128, 128), ("p", 2016, 16), ("r", 4032, 32), ("q", 4032, 32)):      # 後面的蓋掉前面的（同一處兩張都有時用市區那張）
    for f in sorted(glob.glob("%s/%s_*.png" % (PH, kind))):
        i, j = [num(t) for t in os.path.basename(f)[2:-4].split("_")]; x0, z0 = i * S0, j * S0
        if x0 >= X1 or z0 >= Z1 or x0 + S0 <= X0 or z0 + S0 <= Z0: continue
        im = Image.open(f).convert("RGB"); N = im.size[0]; k = N / (S0 + 2 * pad); n = S0 // C; m = 4 if n <= 126 else 2      # 每格取 m×m 點
        c = lin(np.asarray(im.resize((n * m, n * m), Image.BOX, box=(pad * k, pad * k, (pad + S0) * k, (pad + S0) * k)), "f4") / 255)
        g = c[..., 1] / np.maximum((c[..., 0] + c[..., 2]) / 2, 1e-3); y = c @ np.array([0.2126, 0.7152, 0.0722]); q = np.clip((g - 1.03) / 0.15, 0, 1) * np.clip((0.22 - y) / 0.10, 0, 1) + 1e-4
        blk = lambda a: a.reshape(n, m, n, m, -1).sum((1, 3)); num3, den = blk(c * q[..., None]), blk(q)[..., 0]
        ax, az = max(0, (X0 - x0) // C), max(0, (Z0 - z0) // C); bx, bz = min(n, (X1 - x0) // C), min(n, (Z1 - z0) // C); u, v = (x0 - X0) // C, (z0 - Z0) // C
        acc[v + az:v + bz, u + ax:u + bx] = num3[az:bz, ax:bx]; wt[v + az:v + bz, u + ax:u + bx] = den[az:bz, ax:bx]


def soft(a, r):
    """附近平均：r 格的方框模糊兩次"""
    for _ in range(2):
        for ax in (0, 1):
            n = a.shape[ax]; c = np.cumsum(np.insert(a, 0, 0, axis=ax), axis=ax); i = np.arange(n); hi, lo = np.minimum(i + r + 1, n), np.maximum(i - r, 0); a = np.take(c, hi, ax) - np.take(c, lo, ax)
    return a


DEF, col = np.array([0.047, 0.076, 0.024]), acc.copy(); w0 = wt.copy()      # 都沒有綠的（海上、大片水泥）用平均的闊葉色【提案】
for r, k in ((2, 0.10), (8, 0.02)): n = m * m * (2 * r + 1) ** 4 / 16; col += soft(acc, r) * k / n; w0 += soft(wt, r) * k / n
col = (col + DEF * 0.01) / (w0 + 0.01)[..., None]
col = 0.2 * col + 0.8 * 1.35 * DEF * ((col @ [0.2126, 0.7152, 0.0722]) / (DEF @ [0.2126, 0.7152, 0.0722]))[..., None]      # 航照的樹偏灰藍，往葉子的綠拉八成、亮 1.35 倍（對照導演 12-30 給的觀音山照片：樹 (75,102,63)，原本遊戲裡 (64,66,63)）【提案】
print("樹的底色：平均", (acc.sum((0, 1)) / wt.sum()).round(3), "有綠的格子 %.0f%%" % (100 * (wt > 0.5).mean()))
# a＝這一格被樹叢蓋住幾成（stage3_trees.bin，先跑 trees.ts）：樹和樹之間的地面照這個畫樹冠（AzrStage3.ush 的 AzrS3_Forest）
b = open(OUT + "/stage3_trees.bin", "rb").read(); I0, J0, TW, TH, TN = np.frombuffer(b, "<i4", 5, 4); st = np.frombuffer(b, "<i4", TW * TH + 1, 24)
e = np.frombuffer(b, np.dtype([("x", "<u2"), ("z", "<u2"), ("y", "<i2"), ("k", "u1"), ("s", "u1")]), TN, 24 + 4 * (TW * TH + 1)); ch = np.repeat(np.arange(TW * TH), np.diff(st))
cx = ((I0 + ch % TW) * 1008 + e["x"] / 64 - X0) / C - 0.5; cz = ((J0 + ch // TW) * 1008 + e["z"] / 64 - Z0) / C - 0.5; ar = 0.75 * (0.21 * e["s"].astype("f8")) ** 2 / C ** 2; cov = np.zeros((h + 1, w + 1)); u, v = np.floor(cx).astype(int), np.floor(cz).astype(int)
for a in (0, 1):
    for q in (0, 1): np.add.at(cov, (np.clip(v + q, 0, h), np.clip(u + a, 0, w)), ar * np.abs(1 - a - (cx - u)) * np.abs(1 - q - (cz - v)))
cov = np.clip(cov[:h, :w], 0, 1); print("樹蓋住的比例：平均 %.2f，過半的格子 %.0f%%" % (cov.mean(), 100 * (cov > 0.5).mean()))
srgb = np.where(col <= 0.0031308, col * 12.92, 1.055 * np.maximum(col, 1e-6) ** (1 / 2.4) - 0.055); tc = np.dstack([np.clip(srgb * 255 + 0.5, 0, 255), cov * 255]).astype("u1"); tc = np.pad(tc, ((0, -h % 4), (0, -w % 4), (0, 0)), mode="edge"); print("S3_TreeColor", tc.shape); Image.fromarray(tc).save(OUT + "/S3_TreeColor.png")      # 補成 4 的倍數：1388×1764，範圍 44416×56448 m
