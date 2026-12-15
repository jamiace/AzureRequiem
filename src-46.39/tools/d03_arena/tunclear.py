#!/usr/bin/env python3
"""46.00（使用者：挖穿的隧道洞口和外面道路要接得漂亮）：大條隧道（d03TunnelsBig.ts）的洞口段與引道走廊裡，把 d03_aroads.bin 的
  地面道路底色（距離場設成「離路很遠」）和標線清掉：引道已經是 3D 的路面＋標線，底下的地面底色會在雙管引道中間露出一塊塊沒有標線的灰色。
  走廊 = 洞口段（挖開長度 + 20 m）＋引道折線，往外 半寬 + 12 m。
用法：tunclear.py IN_AZR2.bin OUT_AZR2.bin"""
import sys, json, gzip, struct, re
import numpy as np, shapely
from shapely.geometry import LineString, Point
import shapely.ops
import rasterio.features, rasterio.transform
HALF, CELL = 64800.0, 16.0
src, dst = sys.argv[1], sys.argv[2]
b = bytearray(gzip.decompress(open(src, 'rb').read()))
assert b[:4] == b'AZR2'
nt, _, n, t = struct.unpack('<HHII', b[4:16]); N = nt * t
idx = np.frombuffer(bytes(b[16:16 + nt * nt * 2]), np.uint16).reshape(nt, nt)
off = 16 + nt * nt * 2
data = np.frombuffer(b, np.uint8, n * t * t * 2, off).reshape(n, t, t, 2).copy()
o = off + n * t * t * 2
mn = struct.unpack('<I', b[o:o + 4])[0]; o += 4
idx2 = np.frombuffer(bytes(b[o:o + nt * nt * 2]), np.uint16).reshape(nt, nt); o2 = o + nt * nt * 2
mdata = np.frombuffer(b, np.uint8, mn * t * t * 2, o2).reshape(mn, t, t, 2).copy()
ts = open('src/world/d03TunnelsBig.ts').read()
T = json.loads(ts[ts.index('}[] = [') + 6:].rstrip().rstrip(';'))
geo = []
for B in T:
    P = np.array(B['pts']).reshape(-1, 3); hw = B['w'] / 2; c = B.get('cut') or [0, 0]
    for e in (0, 1):
        m = min(len(P) - 1, int(np.ceil((c[e] + 20) / 10)))
        Q = P[:m + 1] if e == 0 else P[len(P) - 1 - m:]
        if len(Q) >= 2: geo.append(LineString(Q[:, :2]).buffer(hw + 12, quad_segs=4))
    for Q in (B.get('ap') or []):
        if not Q or len(Q) < 4: continue
        L = LineString(np.array(Q).reshape(-1, 2))
        if L.length < 30: continue
        # 外端留 20 m 不清（平頭）：地面的路接到 3D 引道底下，不會在引道盡頭露出一段草地
        geo.append(shapely.ops.substring(L, 0, L.length - 20).buffer(hw + 12, quad_segs=4, cap_style='flat'))
        geo.append(Point(Q[0], Q[1]).buffer(hw + 12, quad_segs=8))
print('bores', len(T), 'shapes', len(geo))
# 整張圖展開成 N×N（urb、dist、標線 R、G），改完再切回 64×64 區塊
U = np.zeros((N, N), np.uint8); Dd = np.full((N, N), 255, np.uint8); R = np.zeros((N, N), np.uint8); G = np.zeros((N, N), np.uint8)
for tz in range(nt):
    for tx in range(nt):
        k = idx[tz, tx]
        if k != 65535: U[tz * t:(tz + 1) * t, tx * t:(tx + 1) * t] = data[k, :, :, 0]; Dd[tz * t:(tz + 1) * t, tx * t:(tx + 1) * t] = data[k, :, :, 1]
        k = idx2[tz, tx]
        if k != 65535: R[tz * t:(tz + 1) * t, tx * t:(tx + 1) * t] = mdata[k, :, :, 0]; G[tz * t:(tz + 1) * t, tx * t:(tx + 1) * t] = mdata[k, :, :, 1]
m = rasterio.features.rasterize([(g, 1) for g in geo], out_shape=(N, N), transform=rasterio.transform.from_origin(-HALF, -HALF, CELL, -CELL), fill=0, dtype='uint8', all_touched=True).astype(bool)
print('cleared road cells', int((Dd[m] < 255).sum()), 'mark cells', int((R[m] > 0).sum()))
Dd[m] = 255; R[m] = 0; G[m] = 0
# 46.01（使用者：引道和外面道路的接縫要看不出來）：3D 引道盡頭前 40 m 到盡頭外 140 m，地面的路照引道的樣子重畫：
#   半寬 11.9 m（路緣內 1.2 m 的邊線在 ±10.7、車道線在 ±3.7，和 3D 引道的線對齊），單向、沒有中央線；盡頭外 60～140 m 漸漸縮回原本約 8 m 的半寬
if len(sys.argv) > 3:
    RAW = json.load(open(sys.argv[3]))
    HW0, NEW = 8.0, 0
    BEST = np.full((N, N), 1e9, np.float32)      # 兩條引道的延伸重疊（雙管併成一條路）：每一格歸給最近的中心線，標線不會互相蓋出箭頭狀的 V 字
    for bi, B in enumerate(T):
        for e in (0, 1):
            Q = (B.get('ap') or [[], []])[e]; raw = RAW[bi]['ap'][e] or []
            if not Q or len(Q) < 4 or len(raw) < 4: continue
            L0 = LineString(np.array(Q).reshape(-1, 2)).length
            C = LineString(np.array(raw).reshape(-1, 2))
            s0, s1 = max(0.0, L0 - 40), min(C.length, L0 + 140)
            if s1 - s0 < 20: continue
            seg = shapely.ops.substring(C, s0, s1)
            box = seg.buffer(20, quad_segs=2)
            cm_ = rasterio.features.rasterize([(box, 1)], out_shape=(N, N), transform=rasterio.transform.from_origin(-HALF, -HALF, CELL, -CELL), fill=0, dtype='uint8', all_touched=True)
            jz, ix = np.nonzero(cm_)
            px = -HALF + (ix + 0.5) * CELL; pz = -HALF + (jz + 0.5) * CELL
            pts = shapely.points(px, pz)
            sa = shapely.line_locate_point(C, pts); d = shapely.distance(C, pts)
            a_ = shapely.get_coordinates(shapely.line_interpolate_point(C, np.maximum(sa - 1, 0))); b_ = shapely.get_coordinates(shapely.line_interpolate_point(C, sa + 1))
            cr = (b_[:, 0] - a_[:, 0]) * (pz - a_[:, 1]) - (b_[:, 1] - a_[:, 1]) * (px - a_[:, 0])
            off = np.where(cr >= 0, d, -d)
            sl = sa - L0
            ok = (sa >= s0) & (sa <= s1) & (sa > 0.5) & (sa < C.length - 0.5)
            hwT = np.where(sl <= 60, 11.9, 11.9 + (HW0 - 11.9) * np.clip((sl - 60) / 80, 0, 1))
            sdf = d - hwT
            dv = np.clip(np.round(np.clip(sdf, -16, 16) * 8 + 128), 0, 255).astype(np.uint8)
            ok &= sdf < 16
            Dd[jz[ok], ix[ok]] = np.minimum(Dd[jz[ok], ix[ok]], dv[ok])
            mk = ok & (sdf < 6) & (d < BEST[jz, ix])
            BEST[jz[mk], ix[mk]] = d[mk]
            R[jz[mk], ix[mk]] = np.clip(np.round(off[mk] * 4 + 128), 1, 255).astype(np.uint8)
            ph = (np.floor((sa[mk] % 64.0) / 64.0 * 128) % 128).astype(np.uint8)
            G[jz[mk], ix[mk]] = ph * 2 + 1
            NEW += int(mk.sum())
    print('continuation mark cells', NEW)
# 46.02（使用者：高速公路不能中斷）：地形蓋不住、做不成挖空隧道的短隧道／淺層地下段（埔頂、台北聯絡線），照一般路面畫在地面（單向、有標線）
if len(sys.argv) > 4:
    for o in json.load(open(sys.argv[4])):
        C = LineString(np.array(o['pts']).reshape(-1, 2))
        if C.length < 4: continue
        C = shapely.ops.substring(C, -0.0, C.length)
        ext = C.buffer(o['hw'] + 20, quad_segs=2)
        cm_ = rasterio.features.rasterize([(ext, 1)], out_shape=(N, N), transform=rasterio.transform.from_origin(-HALF, -HALF, CELL, -CELL), fill=0, dtype='uint8', all_touched=True)
        jz, ix = np.nonzero(cm_)
        px = -HALF + (ix + 0.5) * CELL; pz = -HALF + (jz + 0.5) * CELL
        pts = shapely.points(px, pz)
        sa = shapely.line_locate_point(C, pts); d = shapely.distance(C, pts)
        a_ = shapely.get_coordinates(shapely.line_interpolate_point(C, np.maximum(sa - 1, 0))); b_ = shapely.get_coordinates(shapely.line_interpolate_point(C, sa + 1))
        cr = (b_[:, 0] - a_[:, 0]) * (pz - a_[:, 1]) - (b_[:, 1] - a_[:, 1]) * (px - a_[:, 0])
        off = np.where(cr >= 0, d, -d)
        sdf = d - o['hw']
        dv = np.clip(np.round(np.clip(sdf, -16, 16) * 8 + 128), 0, 255).astype(np.uint8)
        ok = sdf < 16
        Dd[jz[ok], ix[ok]] = np.minimum(Dd[jz[ok], ix[ok]], dv[ok])
        mk = ok & (sdf < 6) & (R[jz, ix] == 0)
        R[jz[mk], ix[mk]] = np.clip(np.round(off[mk] * 4 + 128), 1, 255).astype(np.uint8)
        G[jz[mk], ix[mk]] = (np.floor((sa[mk] % 64.0) / 64.0 * 128) % 128).astype(np.uint8) * 2 + 1
    print('open tunnels painted')
# 46.01（使用者：路口有多畫出來的箭頭）：相鄰兩格的中心線距離差超過 17 m（16 m 一格，同一條路最多差 16 m）= 兩格屬於不同的路，
#   著色器內插出來的中心線距離是錯的（畫成散亂的 V 字、箭頭）：這種格子不畫標線（整張圖）
O = R.astype(np.float32); has = R > 0; O = (O - 128) / 4
bad = np.zeros((N, N), bool)
for ax in (0, 1):
    a_ = np.take(O, range(0, N - 1), axis=ax); b_ = np.take(O, range(1, N), axis=ax)
    h2 = np.take(has, range(0, N - 1), axis=ax) & np.take(has, range(1, N), axis=ax)
    j = h2 & (np.abs(a_ - b_) > 17)
    if ax == 0: bad[:-1] |= j; bad[1:] |= j
    else: bad[:, :-1] |= j; bad[:, 1:] |= j
print('mark cells', int(has.sum()), 'cleared as mixed', int(bad.sum()))
R[bad] = 0; G[bad] = 0
tiles = []; idxN = np.full((nt, nt), 65535, np.uint16); mt = []; idx2N = np.full((nt, nt), 65535, np.uint16)
for tz in range(nt):
    for tx in range(nt):
        sl_ = (slice(tz * t, (tz + 1) * t), slice(tx * t, (tx + 1) * t))
        d_, u_ = Dd[sl_], U[sl_]
        if (d_ < 255).any() or (u_ > 3).any(): idxN[tz, tx] = len(tiles); tiles.append(np.stack([u_, d_], -1))
        r_ = R[sl_]
        if (r_ > 0).any(): idx2N[tz, tx] = len(mt); mt.append(np.stack([r_, G[sl_]], -1))
print('tiles', n, '->', len(tiles), 'mark tiles', mn, '->', len(mt))
out = b'AZR2' + struct.pack('<HHII', nt, nt, len(tiles), t) + idxN.tobytes() + np.stack(tiles).tobytes() + struct.pack('<I', len(mt)) + idx2N.tobytes() + np.stack(mt).tobytes()
open(dst, 'wb').write(gzip.compress(out, 9))
