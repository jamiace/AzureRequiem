#!/usr/bin/env python3
"""46.31：NLSC z17 航照原圖的馬賽克遮蔽（約 34 px 方格、每格單色）自動找出並補圖。
偵測：7×7 亮度標準差很小的平坦像素 → 閉運算把相鄰方格連成一塊 → 只留「塊內各方格顏色差異大」的連通區（水面也平坦，但整塊同色，會被排除）。
補圖：在 8 個方向、距離約 1.1×外框大小處找遮罩最少、亮度標準差像陸地的區塊整塊複製，依邊緣顏色比例校色，6 px 羽化。
用法：patch_mosaic17.py in.jpg out.jpg [debug_mask.png]"""
import sys, numpy as np
from PIL import Image
from scipy import ndimage as nd
Image.MAX_IMAGE_PIXELS = None
im = np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(np.float32)
H, W = im.shape[:2]
L = im @ np.array([0.299, 0.587, 0.114], np.float32)
m1 = nd.uniform_filter(L, 7); m2 = nd.uniform_filter(L * L, 7)
sd = np.sqrt(np.maximum(m2 - m1 * m1, 0))
flat = nd.binary_opening(sd < 2.2, iterations=2)
reg = nd.binary_closing(flat, structure=np.ones((3, 3)), iterations=8)
reg = nd.binary_fill_holes(reg)
lab, n = nd.label(reg)
objs = nd.find_objects(lab)
mask = np.zeros((H, W), bool)
kept = []
for k, sl in enumerate(objs, 1):
    if sl is None: continue
    hh, ww = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
    r = lab[sl] == k
    if r.sum() < 6000: continue
    f = flat[sl] & r
    if f.sum() < 0.45 * r.sum(): continue
    # 方格顏色差異：平坦像素的亮度以 34 px 格取平均，看格與格之間的標準差
    Ls = L[sl]
    vals = []
    for y in range(0, hh - 20, 34):
        for x in range(0, ww - 20, 34):
            ff = f[y:y + 34, x:x + 34]
            if ff.sum() > 300: vals.append(Ls[y:y + 34, x:x + 34][ff].mean())
    if len(vals) < 6 or np.std(vals) < 9: continue
    # 方格邊界：水平/垂直方向的亮度跳變集中在固定間距（簡化：跳變比例要高）
    gx = np.abs(np.diff(Ls, axis=1))[r[:, 1:]]
    if (gx > 6).mean() > 0.25: continue          # 太亂＝真實紋理
    # 方格週期：水平跳變（|dL/dx|>8）在欄位上的分布，對某個週期 P（16–80 px）取 mod 後要明顯集中；水面、河道沒有週期
    def period(G):
        col = G.sum(0).astype(np.float64)
        if col.sum() < 50: return 0, 0
        bp, bs = 0, 0
        for P in range(16, 81):
            h = np.bincount(np.arange(col.size) % P, weights=col, minlength=P)
            sc = h.max() / max(h.mean(), 1e-6)
            if sc > bs * 1.15: bp, bs = P, sc
        return bp, bs
    def isgrid(Lw, rw):
        px, sx = period((np.abs(np.diff(Lw, axis=1)) > 8) & rw[:, 1:])
        py, sy = period(((np.abs(np.diff(Lw, axis=0)) > 8) & rw[1:, :]).T)
        if min(sx, sy) < 4.0 or px == 0 or py == 0: return False, min(sx, sy), px, py
        q = max(px, py) / min(px, py)
        return min(abs(q - 1), abs(q - 2), abs(q - 3)) <= 0.04, min(sx, sy), px, py   # 兩方向週期一致（或整數倍）＝方格；水面/田地的假週期對不上
    ok, best, px, py = isgrid(Ls, r)
    if False:   # 停用：松山機場這種大塊試過，鄰近複製會帶進河道/別的遮蔽，比原本更怪
        # 大塊（例如松山機場）：不同遮蔽區格子不對齊，整塊算不出週期 → 切 480 px 視窗各自判斷，只留通過的視窗
        sub = np.zeros_like(r); npass = 0; ntry = 0
        for y in range(0, hh, 480):
            for x in range(0, ww, 480):
                rw = r[y:y + 480, x:x + 480]
                if rw.sum() < 40000 or (f[y:y + 480, x:x + 480].sum() < 0.5 * rw.sum()): continue
                ntry += 1
                g, _, _, _ = isgrid(Ls[y:y + 480, x:x + 480], rw)
                if g: sub[y:y + 480, x:x + 480] = rw; npass += 1
        if npass >= 2 and npass >= 0.3 * ntry: r = sub; ok = True; best = npass
    if not ok: continue
    mask[sl] |= r
    kept.append((sl, int(r.sum()), round(float(best), 1), px, py))
mask = nd.binary_dilation(mask, iterations=5)
print('patches', len(kept), [(s[0].start, s[1].start, s[0].stop - s[0].start, s[1].stop - s[1].start, a, v) for s, a, v, _, _ in kept], [(k[3], k[4]) for k in kept])
if len(sys.argv) > 3: Image.fromarray((mask * 255).astype(np.uint8)).resize((W // 8, H // 8)).save(sys.argv[3])
out = im.copy()
lab2, n2 = nd.label(mask)
for k, sl in enumerate(nd.find_objects(lab2), 1):
    if sl is None: continue
    m = lab2[sl] == k
    y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
    hh, ww = y1 - y0, x1 - x0
    best = None
    for dy, dx in [(0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (-1, -1), (1, -1), (-1, 1)]:
        for s in (1.1, 1.6, 2.2):
            sy, sx = y0 + int(dy * hh * s), x0 + int(dx * ww * s)
            if sy < 0 or sx < 0 or sy + hh > H or sx + ww > W: continue
            mm = mask[sy:sy + hh, sx:sx + ww][m].mean()
            ssd = sd[sy:sy + hh, sx:sx + ww][m]
            dark = (L[sy:sy + hh, sx:sx + ww][m] < 25).mean()
            cost = mm * 10 + dark * 5 + (np.median(ssd) < 4) * 3 + s * 0.1
            if best is None or cost < best[0]: best = (cost, sy, sx)
    if best is None: continue
    _, sy, sx = best
    src = im[sy:sy + hh, sx:sx + ww].copy()
    ring = nd.binary_dilation(m, iterations=25) & ~m
    if ring.any():
        tgt = im[y0:y1, x0:x1][ring].mean(0); sm = src[ring].mean(0)
        src *= np.clip(tgt / np.maximum(sm, 1), 0.7, 1.4)[None, None, :]
    fe = np.clip(nd.distance_transform_edt(m) / 6.0, 0, 1)[..., None]
    out[y0:y1, x0:x1] = out[y0:y1, x0:x1] * (1 - fe) + src * fe
Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8)).save(sys.argv[2], quality=93)
