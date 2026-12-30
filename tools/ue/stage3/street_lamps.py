"""街道的路燈放在哪裡：照 AzrStage3.ush 的 AzrS3_Road 畫光圈的同一個位置（離路緣 1.5 公尺，同側每 48 或 36 公尺一盞，兩側錯開），燈才會站在光圈正中間。
用法：python3 -I tools/ue/stage3/street_lamps.py <R_*.s3m 的資料夾（road_order.py 之後）> <輸出 stage3_street_lamps.bin> [洞口外燈頭.json] [網頁版素材資料夾：加上主要道路]
格式：'S3S1'、格數、盞數（int32）；每格（1 公里）int32×4：北、東（公里）、第一盞、幾盞；每盞 8 bytes：uint16 北、東（格內 0～65535）、int16 高（5 公分）、uint8 朝路內的方向（256＝一圈，UE yaw）、uint8 燈桿高（10 公分）"""
import glob, json, os, struct, sys
from multiprocessing import Pool
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from road_order import samples
CELL = 4032
LM_X0, LM_Z0, LM_G, LM_N = -16384.0, -12288.0, 5.0, (560, 712)      # 光圖的起點、格距、塊數：和 AzrStage3.ush 的 AZR_S3_LM 一樣
BIG_M, SMALL_M = 12.0, 9.0      # 燈桿高（公尺）【提案】：網頁版街道只有光圈，沒有燈


def tile(path):
    b = open(path, "rb").read(); n, m = struct.unpack_from("<ii", b, 4); i, j = [int(a.replace("m", "-")) for a in os.path.basename(path)[2:-4].split("_")]
    P = np.frombuffer(b, "<f4", n * 3, 12).reshape(-1, 3).astype(np.float64) / 100; uv = np.frombuffer(b, "<f4", n * 2, 12 + n * 24).reshape(-1, 2); hw = np.frombuffer(b, "<f4", n * 2, 12 + n * 32).reshape(-1, 2)[:, 0]; T = np.frombuffer(b, "<u4", m * 3, 12 + n * 52).reshape(-1, 3)
    T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2])]; A, U, H = P[T], uv[T].astype(np.float64), hw[T].max(1).astype(np.float64); sp = np.where(H >= 13.9, 48.0, 36.0); out = []
    det = (U[:, 1, 0] - U[:, 0, 0]) * (U[:, 2, 1] - U[:, 0, 1]) - (U[:, 1, 1] - U[:, 0, 1]) * (U[:, 2, 0] - U[:, 0, 0])
    for sd in (1, 0):
        u = np.where(sd, 1, -1) * (H - 1.5); q0 = np.ceil(U[:, :, 1].min(1) / sp - 0.5 * sd); cnt = (np.floor(U[:, :, 1].max(1) / sp - 0.5 * sd) - q0 + 1).clip(0).astype(int); cnt[(np.abs(det) < 1e-4) | (H < 3)] = 0
        t = np.repeat(np.arange(len(T)), cnt); k = np.arange(len(t)) - np.repeat(np.cumsum(cnt) - cnt, cnt); v = (q0[t] + k + 0.5 * sd) * sp[t]; d = np.c_[u[t], v] - U[t, 0]; e, f = U[t, 1] - U[t, 0], U[t, 2] - U[t, 0]
        r = (d[:, 0] * f[:, 1] - d[:, 1] * f[:, 0]) / det[t]; s = (e[:, 0] * d[:, 1] - e[:, 1] * d[:, 0]) / det[t]; ok = (r > -1e-4) & (s > -1e-4) & (r + s < 1.0001); t, r, s, e, f = t[ok], r[ok], s[ok], e[ok], f[ok]
        E1, E2 = A[t, 1] - A[t, 0], A[t, 2] - A[t, 0]; p = A[t, 0] + r[:, None] * E1 + s[:, None] * E2; o = (E1 * f[:, 1:2] - E2 * e[:, 1:2])[:, :2] / det[t][:, None] * (1 if sd else -1); o /= np.maximum(np.linalg.norm(o, axis=1), 1e-6)[:, None]      # 往路外
        out.append(np.c_[p, o, H[t]])
    L = np.concatenate(out); L = L[np.unique(np.round(L[:, :3] / [1.5, 1.5, 4]), axis=0, return_index=True)[1]]; al = len(L)
    # 燈落在別條路裡面 7 公尺以上（路口、疊在一起的車道）就不放，免得插在車道中間。落進 1.7 公尺以上的地方記下來：那裡兩條路各畫各的光圈會像拼磚，改讀光圖（light_map）
    ti, W, c = samples(A); z = (W * A[ti][:, :, 2]).sum(1); dep = H[ti] - np.abs((W * U[ti][:, :, 0]).sum(1)); inside = dep > 1.7; dep, c, z = dep[inside], c[inside], z[inside]; base = c.min(0); span = c[:, 1].max() - base[1] + 2; key = (c[:, 0] - base[0]) * span + c[:, 1] - base[1]; o = np.argsort(key); key, z, dep = key[o], z[o], dep[o]
    q = np.round(L[:, :2] + L[:, 3:5] * 1.1).astype(np.int64) - base; qk = q[:, 0] * span + q[:, 1]; a, e = np.searchsorted(key, qk), np.searchsorted(key, qk, "right"); deep = np.zeros(len(L))
    for k in range(8): g = a + k < e; deep[g] = np.maximum(deep[g], np.where(np.abs(z[a[g] + k] - L[g, 2]) < 5, dep[a[g] + k], 0))
    at = lambda q: np.c_[q[:, 0] - (j + 0.5) * CELL, q[:, 1] + (i + 0.5) * CELL]; trig = at(L[deep > 0]); L = L[deep < 7]
    return np.c_[at(L), L[:, 2], np.arctan2(-L[:, 4], -L[:, 3]), np.where(L[:, 5] >= 13.9, BIG_M, SMALL_M)], trig, al


def dedupe(L, near=12.0):
    """同一段路在資料裡疊了好幾份：12 公尺內、朝同一邊的燈只留一盞（桿子高的先留），不然四、五根燈桿擠在一起。回傳（留下的, 拿掉的）"""
    from scipy.spatial import cKDTree
    q = cKDTree(L[:, :2]).query_pairs(near, output_type="ndarray"); q = q[(np.cos(L[q[:, 0], 3] - L[q[:, 1], 3]) > 0.5) & (np.abs(L[q[:, 0], 2] - L[q[:, 1], 2]) < 5) & (L[q].min(1)[:, 4] > 0)]
    rank = np.empty(len(L), int); rank[np.lexsort((np.arange(len(L)), -L[:, 4]))] = np.arange(len(L)); a, b = np.where(rank[q[:, 0]] < rank[q[:, 1]], q.T, q.T[::-1]); gone = np.zeros(len(L), bool); o = np.argsort(rank[a])
    for i, j in zip(a[o], b[o]):
        if not gone[i]: gone[j] = True
    print("重複的燈拿掉", int(gone.sum()), "盞"); return L[~gone], L[gone]


def light_map(L, trig, out):
    """路疊在一起的地方：地上的光照真的有的燈一盞一盞加起來（和 AzrS3_LampSide 同一條式子），5 公尺一格，16 格一塊、四周多留 1 格。S3_LampMap_<k>.png＝亮度×100、S3_LampIdx.png＝每塊在哪一格（R、G＝編號低、高位元組，255、255＝沒有）"""
    G = LM_G; to = lambda q: np.c_[q[:, 1] - LM_X0, -q[:, 0] - LM_Z0] / G; NX, NZ = LM_N; t = to(trig); S = np.zeros((NZ, NX), bool)
    for dx in (-5, 0, 5):
        for dz in (-5, 0, 5): a, b = ((t[:, 0] + dx) // 16).astype(int), ((t[:, 1] + dz) // 16).astype(int); k = (a >= 0) & (b >= 0) & (a < NX) & (b < NZ); S[b[k], a[k]] = True
    ids = np.full((NZ, NX), -1); z, x = np.nonzero(S); ids[z, x] = np.arange(len(z)); M = np.zeros((len(z), 18, 18), np.float32); p = to(L); big = L[:, 4] > 10; H, K = np.where(big, 10.6, 7.0), np.where(big, 1.0, 0.7); R = 9
    dn, de = np.cos(L[:, 3]), np.sin(L[:, 3]); dirx, dirz = de, -dn      # 朝路內，換成網頁的東、南
    for u in range(-R, R + 1):
        for v in range(-R, R + 1):
            cx, cz = np.floor(p[:, 0]).astype(int) + u, np.floor(p[:, 1]).astype(int) + v; ox, oz = (cx + 0.5 - p[:, 0]) * G, (cz + 0.5 - p[:, 1]) * G; ac, al = ox * dirx + oz * dirz, ox * dirz - oz * dirx; f = K / (1 + ac * ac / (2 * H * H) + al * al / (H * H)) ** 2
            for ex in (-1, 0, 1):      # 同一格也可能是隔壁塊多留的那一圈
                for ez in (-1, 0, 1):
                    a, b = cx // 16 + ex, cz // 16 + ez; lx, lz = cx - a * 16 + 1, cz - b * 16 + 1; k = (lx >= 0) & (lx < 18) & (lz >= 0) & (lz < 18) & (a >= 0) & (b >= 0) & (a < NX) & (b < NZ); k[k] = ids[b[k], a[k]] >= 0
                    if k.any(): np.add.at(M, (ids[b[k], a[k]], lz[k], lx[k]), f[k].astype(np.float32))
    n = -(-len(z) // 3136); im = np.zeros((max(n, 2), 1008, 1008), np.uint8)
    for q in range(len(z)): w = q % 3136; im[q // 3136, w // 56 * 18:w // 56 * 18 + 18, w % 56 * 18:w % 56 * 18 + 18] = np.clip(M[q] * 100, 0, 255)
    from PIL import Image
    for k, a in enumerate(im): Image.fromarray(a).save("%s/S3_LampMap_%d.png" % (out, k), compress_level=1)
    e = np.where(ids < 0, 65535, ids); Image.fromarray(np.dstack([e & 255, e >> 8, e * 0]).astype("u1")).save(out + "/S3_LampIdx.png"); print("光圖 %d 塊、%d 層，顯示卡 %.1f MB" % (len(z), len(im), len(im) * 1008 * 1008 / 2e6), "最亮", M.max())


def under_decks(L, src, room=1.0, least=5.0):
    """高架橋底下的燈：桿子比橋底高的話，燈頭會從橋面穿出來。橋底夠高就把桿子縮短（橋底留 room 公尺），剩不到 least 公尺、或站在匝道的路面上，整盞拿掉（V_*.s3m＝高架）"""
    L = L.copy(); gone = np.zeros(len(L), bool); cut = 0; head = L[:, :2] + np.c_[np.cos(L[:, 3]), np.sin(L[:, 3])] * 1.5
    for path in sorted(glob.glob(os.path.join(src, "V_*.s3m"))):
        b = open(path, "rb").read(); n, m = struct.unpack_from("<ii", b, 4); i, j = [int(a.replace("m", "-")) for a in os.path.basename(path)[2:-4].split("_")]; org = np.array([-(j + 0.5) * CELL, (i + 0.5) * CELL])
        P = np.frombuffer(b, "<f4", n * 3, 12).reshape(-1, 3).astype(np.float64) / 100; T = np.frombuffer(b, "<u4", m * 3, 12 + n * 52).reshape(-1, 3); A = P[T]; N = np.cross(A[:, 1] - A[:, 0], A[:, 2] - A[:, 0]); A = A[np.abs(N[:, 2]) > 0.7 * np.linalg.norm(N, axis=1)]
        if not len(A): continue
        lo, hi = A[:, :, :2].min((0, 1)), A[:, :, :2].max((0, 1)); at = np.nonzero(((L[:, :2] - org > lo - 3) & (L[:, :2] - org < hi + 3)).all(1) & (L[:, 4] > 0))[0]
        if not len(at): continue
        ti, W, c = samples(A); z = (W * A[ti][:, :, 2]).sum(1); base = c.min(0) - 8; span = c[:, 1].max() - base[1] + 16; key = (c[:, 0] - base[0]) * span + c[:, 1] - base[1]; o = np.argsort(key); key, z = key[o], z[o]
        for off, q in [((dx, dy), h) for h in (0, 1) for dx in (-1, 0, 1) for dy in (-1, 0, 1)]:
            g = np.round((head if q else L[:, :2])[at] - org).astype(np.int64) + off - base; ok = (g >= 0).all(1) & (g[:, 1] < span); k = np.where(ok, g[:, 0] * span + g[:, 1], -1); a, e = np.searchsorted(key, k), np.searchsorted(key, k, "right")
            for r in range(int((e - a).max(initial=0))):
                on = a + r < e; w = at[on]; up = z[a[on] + r] - L[w, 2]
                if off == (0, 0) and not q: gone[w[np.abs(up) < 2]] = True
                low = (up > 2) & (up < L[w, 4] + room); f = w[low]; cut += len(np.unique(f)); np.minimum.at(L[:, 4], f, up[low] - room)
    gone |= (L[:, 4] > 0) & (L[:, 4] < least); print("高架底下：拿掉 %d 盞、縮短過 %d 次" % (gone.sum(), cut)); return L[~gone]


def in_main(L, src, assets, depth=4.0):
    """站在主要道路裡面（離標線的路緣 depth 公尺以上）的燈整盞拿掉：街道從主要道路底下穿過、兩條主要道路併在一起時，桿子會站在車道上。
    路緣照著色器 AzrS3_MainRoad 的算法：有標線的照半寬（單向的柏油比標線寬約 5 公尺，照柏油算會把路邊好好的整排燈拿掉），沒標線的照柏油邊"""
    import main_lamps as M; from PIL import Image; from scipy.ndimage import map_coordinates
    a = np.asarray(Image.open(assets + "/roadmark.png").convert("RGB")).astype(np.float32); rd = (np.asarray(Image.open(assets + "/roads.png").convert("RGB"))[..., 0].astype(np.float32) - 128) / 8; hw = (a[..., 2] - 128 * (a[..., 2] > 127.5)) / 4; off = a[..., 0] / 4 - 32
    y, x = (-L[:, 0] - M.Z0) / M.G - .5, (L[:, 1] - M.X0) / M.G - .5; at = lambda q: map_coordinates(q, [y, x], order=1, mode="constant", cval=99); i, j = np.floor(y).astype(int).clip(0, rd.shape[0] - 2), np.floor(x).astype(int).clip(0, rd.shape[1] - 2)
    C = [(i + u, j + v) for u in (0, 1) for v in (0, 1)]; h, o = np.stack([hw[c] for c in C]), np.stack([off[c] for c in C]); one = (np.ptp(h, axis=0) < 0.6) & (h.min(0) >= 1) & (np.ptp(o, axis=0) < 14)      # 四格是同一條路：內插；不是：取離路緣最近的
    cd = np.where(one, h.mean(0) - np.abs(at(off)), np.where((h >= 1).any(0), np.where(h >= 1, h - np.abs(o), 99).min(0), -at(rd)))
    dz = np.abs(L[:, 2] - M.height(src + "/stage3_height.bin")(L[:, 0], L[:, 1])); bad = (cd > depth) & (-at(rd) > depth) & (dz < 4) & (L[:, 4] > 0); print("站在主要道路裡面：拿掉 %d 盞" % bad.sum()); return L[~bad]


def main(src, dst, extra=None, assets=None):
    R, tr, al = [], [], 0
    if extra: H = np.array(json.load(open(extra))); R.append(np.c_[-H[:, 2], H[:, 0], H[:, 1], np.zeros((len(H), 2))])      # 別的模型已經有桿子的燈頭（網頁座標 東、高、南）：桿高 0＝只加光
    with Pool(int(os.environ.get("AZR_JOBS", "2"))) as P:
        for r, t, a in P.imap(tile, sorted(glob.glob(os.path.join(src, "R_*.s3m")))): R.append(r); tr.append(t); al += a
    k = 1 if extra else 0; S, cut = dedupe(np.concatenate(R[k:])); R[k:] = [S]; tr.append(cut[:, :2]); light_map(S, np.concatenate(tr), os.path.dirname(os.path.abspath(dst)))
    if assets: import main_lamps; R.append(main_lamps.lamps(src, assets)); R = [in_main(np.concatenate(R), src, assets)]
    save(under_decks(np.concatenate(R), src), al, dst)


def save(L, al, dst):
    c = np.floor(L[:, :2] / 1000).astype(int); o = np.lexsort((c[:, 1], c[:, 0])); L, c = L[o], c[o]; u, first, num = np.unique(c, axis=0, return_index=True, return_counts=True)
    rec = np.zeros(len(L), np.dtype([("n", "<u2"), ("e", "<u2"), ("z", "<i2"), ("y", "u1"), ("h", "u1")])); f = L[:, :2] / 1000 - c; rec["n"], rec["e"] = (f * 65535).round().T; rec["z"] = (L[:, 2] / 0.05).round(); rec["y"] = (L[:, 3] / (2 * np.pi) * 256).round().astype(int) & 255; rec["h"] = (L[:, 4] * 10).round()
    open(dst, "wb").write(b"S3S1" + struct.pack("<ii", len(u), len(L)) + np.c_[u, first, num].astype("<i4").tobytes() + rec.tobytes()); print("街道路燈 %d 盞（其中只有光、沒有桿子 %d），%d 格，最擠的一格 %d 盞，%.1f MB" % (len(L), int((L[:, 4] == 0).sum()), len(u), num.max(), os.path.getsize(dst) / 1e6))


if __name__ == "__main__": main(*sys.argv[1:5])
