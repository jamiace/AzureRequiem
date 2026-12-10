#!/usr/bin/env python3
"""
第 45.50 版：修補第三關海岸資料（不需要 .tmp 的原始資料，直接改 build_d03_geo.py 的輸出）。
  45.49 刪海上淺灘時，林口外海那道防波堤（約 x −22,600、z 9,700）和岸邊相連的一段被當成淺灘刪掉，防波堤斷成一截懸在海上。
  這裡把那一段接回來：距離場在接頭的範圍內取 45.48 版的陸地（兩份距離場取最大值＝聯集，往外平滑淡出），
  接頭附近的網格頂點高度修正也照 45.48 版，岸壁折線用同樣的方法（距離場 0 等高線）重算。
用法：python3 tools/patch_d03_coast.py 舊版(45.48)coast_sdf.png 舊版d03_coast.bin
  （舊版檔案從 git 取：game/Azure_Requiem/assets/coast_sdf-DYWPXCEH.png、d03_coast-2383e827.bin，commit b8c0306a）
"""
import os, sys, struct
import numpy as np
import scipy.ndimage as nd
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HALF, CG, GRID, EDGE_FADE = 64800.0, 20.0, 72.0, 5000.0
N1 = 1801
# 接頭的範圍（遊戲座標 x0, z0, x1, z1）：防波堤靠岸那一段（外側那一道離岸的仍然刪掉）
BOX = (-22830.0, 9640.0, -22260.0, 9722.0)
FADE = 40.0


def read_bin(p):
    b = open(p, 'rb').read()
    nc, nf, npl, npts, _ = struct.unpack('<5i', b[4:24]); o = 24
    ci = np.frombuffer(b, np.int32, nc, o); o += nc * 4; cy = np.frombuffer(b, np.float32, nc, o); o += nc * 4
    fi = np.frombuffer(b, np.int32, nf, o); o += nf * 4; fy = np.frombuffer(b, np.float32, nf, o); o += nf * 4
    L = np.frombuffer(b, np.int32, npl, o); o += npl * 4
    polys = []
    for n in L: polys.append(np.frombuffer(b, np.float32, n * 2, o).reshape(-1, 2)); o += n * 8
    return ci, cy, fi, fy, polys


def contours(sdfq):
    from skimage import measure
    from shapely.geometry import LineString
    polys = []
    for c in measure.find_contours(sdfq, 0.0):
        xs = -HALF + (c[:, 1] + 0.5) * CG; zs = -HALF + (c[:, 0] + 0.5) * CG
        if np.max(np.maximum(np.abs(xs), np.abs(zs))) > HALF - EDGE_FADE - 600 and np.min(np.maximum(np.abs(xs), np.abs(zs))) > HALF - EDGE_FADE - 600: continue
        if len(xs) < 3: continue
        ls = LineString(np.stack([xs, zs], 1)).simplify(2.5)
        p = np.asarray(ls.coords, np.float32)
        if len(p) >= 2: polys.append(p)
    return polys


def main():
    old_png, old_bin = sys.argv[1], sys.argv[2]
    png = os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')
    binp = os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_coast.bin')
    cur = np.asarray(Image.open(png)).copy(); old = np.asarray(Image.open(old_png))
    s49 = cur[..., 0].astype(np.float32) - 128; s48 = old[..., 0].astype(np.float32) - 128
    if '--check' in sys.argv:
        ref = read_bin(binp)[4]; new = contours(s49)
        same = len(ref) == len(new) and all(a.shape == b.shape and np.allclose(a, b) for a, b in zip(ref, new))
        print('contours reproduce current bin:', same, len(ref), len(new)); return
    cx = -HALF + (np.arange(cur.shape[0]) + 0.5) * CG
    r0, r1 = int((BOX[1] - FADE * 3 + HALF) / CG), int((BOX[3] + FADE * 3 + HALF) / CG) + 1
    c0, c1 = int((BOX[0] - FADE * 3 + HALF) / CG), int((BOX[2] + FADE * 3 + HALF) / CG) + 1
    Z, X = np.meshgrid(cx[r0:r1], cx[c0:c1], indexing='ij')
    dout = np.maximum(np.maximum(BOX[0] - X, X - BOX[2]), np.maximum(BOX[1] - Z, Z - BOX[3]))       # 到方框的距離（裡面 ≤ 0）
    w = np.clip(1 - np.maximum(dout, 0) / FADE, 0, 1)
    a = s49[r0:r1, c0:c1]; b = s48[r0:r1, c0:c1] - (1 - w) * 300
    u = np.maximum(a, b)
    q = np.clip(np.round(u + 128), 0, 255).astype(np.uint8)
    added = (q > 128) & (cur[r0:r1, c0:c1, 0] <= 128)
    print('land cells restored', int(added.sum()))
    # B 通道：陸地上存離水邊的距離（10 m 一單位）。補回來的格子照舊版
    cur[r0:r1, c0:c1, 0] = q
    cur[r0:r1, c0:c1, 2] = np.where(added, old[r0:r1, c0:c1, 2], cur[r0:r1, c0:c1, 2])
    Image.fromarray(cur).save(png, optimize=True)
    sdfq = cur[..., 0].astype(np.float32) - 128
    # 網格頂點的畫面高度修正：接頭附近（方框外擴 2 格）的粗格頂點照 45.48 版
    ci, cy, fi, fy, _ = read_bin(binp)
    oci, ocy, _, _, _ = read_bin(old_bin)
    def near(idx):
        gx = -HALF + (idx % N1) * GRID; gz = -HALF + (idx // N1) * GRID
        return (gx > BOX[0] - 2 * GRID) & (gx < BOX[2] + 2 * GRID) & (gz > BOX[1] - 2 * GRID) & (gz < BOX[3] + 2 * GRID)
    keep = ~near(ci); take = near(oci)
    ci2 = np.concatenate([ci[keep], oci[take]]); cy2 = np.concatenate([cy[keep], ocy[take]])
    o = np.argsort(ci2, kind='stable'); ci2 = ci2[o].astype(np.int32); cy2 = cy2[o].astype(np.float32)
    print('coarse raise', len(ci), '->', len(ci2), '(region old', int(take.sum()), 'new', int((~keep).sum()), ')')
    polys = contours(sdfq)
    npts = sum(len(p) for p in polys)
    with open(binp, 'wb') as f:
        f.write(b'AZC1' + struct.pack('<5i', len(ci2), len(fi), len(polys), npts, 0))
        f.write(ci2.tobytes()); f.write(cy2.tobytes()); f.write(np.asarray(fi, np.int32).tobytes()); f.write(np.asarray(fy, np.float32).tobytes())
        f.write(np.array([len(p) for p in polys], np.int32).tobytes())
        for p in polys: f.write(p.astype('<f4').tobytes())
    print('coast polylines', len(polys), npts)


if __name__ == '__main__':
    main()
