#!/usr/bin/env python3
"""46.50（導演：河保留河水色，河口往海漸變成海的藍，不要色差線）：外圈（d03_owat）的內陸水面裡（本體見 river_tint.py），
   沿著水面（不跨陸地）到海的距離 ≤ 1200 m（遊戲）的格子，每 ~60 m 取一點（位置、距離），寫成 src/world/d03MouthPts.ts。
   遊戲裡內陸水面的頂點依最近一點的距離決定往海色漸變多少（0 m＝海色、1200 m＝河水色）。只連到海的水體才有點：近海的魚塭、池子不會變藍。
   用法：python mouth_blend.py"""
import os, gzip, struct, base64, numpy as np, scipy.ndimage as nd
from PIL import Image
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEO = 'D:/Azure_Requiem/_geo/water'
MAXD = 1200.0
PTS = []
def geo(tag, Wm, SEA, x0, z0, cg, blk, skip=None):
    seed = Wm & nd.binary_dilation(SEA, structure=np.ones((3, 3)))
    D = np.full(Wm.shape, np.inf, np.float32); D[seed] = 0
    cur = seed.copy(); reached = seed.copy(); st = 0
    while st * cg < MAXD:
        st += 1
        nxt = nd.binary_dilation(cur, structure=np.ones((3, 3))) & Wm & ~reached
        if not nxt.any(): break
        D[nxt] = st * cg; reached |= nxt; cur = nxt
    jj, ii = np.nonzero(np.isfinite(D))
    bj, bi = jj // blk, ii // blk; key = bj.astype(np.int64) * 1000000 + bi
    o = np.lexsort((D[jj, ii], key)); key, jj, ii = key[o], jj[o], ii[o]
    first = np.r_[True, key[1:] != key[:-1]]
    n0 = len(PTS)
    for j, i in zip(jj[first], ii[first]):
        x, z = x0 + (i + 0.5) * cg, z0 + (j + 0.5) * cg
        if skip and skip(x, z): continue
        PTS.append((x, z, float(D[j, i])))
    print(tag, 'seed cells', int(seed.sum()), 'points', len(PTS) - n0)
# 主地圖（20 m）：海＝海岸距離場是水、又沒有內陸水面網格
b = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_wlev.bin')).read()
CN, T, nt, K = struct.unpack('<4i', b[4:20]); idx = np.frombuffer(b, np.int32, nt * nt, 20).reshape(nt, nt)
q = np.frombuffer(b, np.int16, K * T * T, 20 + nt * nt * 4).reshape(K, T, T)
W = np.zeros((CN, CN), bool)
for j, i in zip(*np.nonzero(idx >= 0)): W[j * T:(j + 1) * T, i * T:(i + 1) * T] = q[idx[j, i]] != -32768
sdf = np.array(Image.open(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')))[..., 0].astype(np.int16) - 128
# geo('body', …)：本體改用 river_tint.png（和海面畫的大河同一張比例圖），這裡不再出點
del W, sdf
# 外圈（24 m → 48 m）：同 find_mouths.py
b = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_owat.bin')).read()
NT, T, PX, K, NL = struct.unpack_from('<5i', b, 4); o = 24
idx = np.frombuffer(b, np.int16, NT * NT, o).reshape(NT, NT); o += NT * NT * 2
sd = np.frombuffer(b, np.uint8, K * PX * PX, o).reshape(K, PX, PX); o += K * PX * PX
yq = np.frombuffer(b, np.int16, K * PX * PX, o).reshape(K, PX, PX)
HALF = 194400.0; H = PX // 2; N = NT * H; cg = T / H
Wm = np.zeros((N, N), bool); Sm = np.zeros((N, N), bool)
for tj, ti in zip(*np.nonzero(idx >= 0)):
    k = idx[tj, ti]; s = sd[k].astype(np.int16) - 128; fy = yq[k] != -32768
    w2 = ((s < 0) & fy).reshape(H, 2, H, 2).any(axis=(1, 3)); sea2 = ((s < 0) & ~fy).reshape(H, 2, H, 2).any(axis=(1, 3))
    sl = (slice(tj * H, (tj + 1) * H), slice(ti * H, (ti + 1) * H)); Wm[sl] = w2; Sm[sl] = sea2 & ~w2
H72 = np.fromfile(os.path.join(GEO, 'outer_h72.f32'), np.float32).reshape(5401, 5401)
Sm |= nd.zoom(H72 < -0.5, N / 5401.0, order=0)[:N, :N] & ~Wm
geo('outer', Wm, Sm, -HALF, -HALF, cg, 2, skip=lambda x, z: abs(x) < 64800 and abs(z) < 64800)
a = np.array(PTS, np.float64)
xz = np.round(a[:, :2] / 8).astype(np.int16); d = np.minimum(255, np.round(a[:, 2] / 8)).astype(np.uint8)
buf = xz.tobytes() + d.tobytes()
out = os.path.join(ROOT, 'src', 'world', 'd03MouthPts.ts')
open(out, 'w', encoding='utf-8').write('// 由 tools/d03_water/mouth_blend.py 產生，不要手改。內陸水面離海（沿水面）≤ 1200 m 的點：Int16 x/8, z/8 交錯，接著 Uint8 距離/8\n'
  f'export const MOUTH_N = {len(a)};\nexport const MOUTH_B64 = \'{base64.b64encode(buf).decode()}\';\n')
print('total', len(a), 'bytes', len(buf))
