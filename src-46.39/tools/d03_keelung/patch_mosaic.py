#!/usr/bin/env python3
"""46.29：基隆 NLSC 航照原始圖資的馬賽克遮蔽（海軍基地一帶、西側山坡）補圖。
   在指定框內找「平坦色塊」（7×7 亮度標準差小）當遮罩；港區那塊用多尺度擴散補（平滑的鋪面/水色），山坡那塊從右側林地複製紋理。
用法：patch_mosaic.py in.jpg out.jpg"""
import sys, numpy as np
from PIL import Image
from scipy import ndimage as nd
Image.MAX_IMAGE_PIXELS = None
im = np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(np.float32)
def flatmask(x0, y0, x1, y1, thr, minpx):
    a = im[y0:y1, x0:x1]; L = a @ np.array([0.299, 0.587, 0.114], np.float32)
    m1 = nd.uniform_filter(L, 7); m2 = nd.uniform_filter(L * L, 7); sd = np.sqrt(np.maximum(m2 - m1 * m1, 0))
    f = nd.binary_opening(sd < thr, iterations=2)
    lab, n = nd.label(f); sz = nd.sum(f, lab, range(1, n + 1))
    keep = np.isin(lab, 1 + np.nonzero(sz >= minpx)[0])
    keep = nd.binary_closing(keep, iterations=6); keep = nd.binary_fill_holes(keep)
    return nd.binary_dilation(keep, iterations=4)
def pullpush(a, m):
    """m True = 要補；多尺度平均往下推"""
    if min(a.shape[:2]) < 4 or not m.any(): 
        o = a.copy(); 
        if m.all(): o[:] = a[~m].mean(0) if (~m).any() else 128
        return o
    w = (~m).astype(np.float32)
    H, W = m.shape; h2, w2 = (H + 1) // 2, (W + 1) // 2
    pa = np.zeros((h2 * 2, w2 * 2, 3), np.float32); pw = np.zeros((h2 * 2, w2 * 2), np.float32)
    pa[:H, :W] = a * w[..., None]; pw[:H, :W] = w
    sa = pa.reshape(h2, 2, w2, 2, 3).sum((1, 3)); sw = pw.reshape(h2, 2, w2, 2).sum((1, 3))
    small = np.where(sw[..., None] > 0, sa / np.maximum(sw, 1e-6)[..., None], 0)
    small = pullpush(small, sw <= 0)
    up = nd.zoom(small, (H / h2, W / w2, 1), order=1)[:H, :W]
    o = a.copy(); o[m] = up[m]; return o
# A：港區（海軍基地）
x0, y0, x1, y1 = 1450, 5600, 2450, 6700
mA = flatmask(x0, y0, x1, y1, 4.0, 1500)
sub = im[y0:y1, x0:x1]; f = pullpush(sub, mA)
rng = np.random.default_rng(1); f[mA] += rng.normal(0, 3.0, (mA.sum(), 1)).astype(np.float32)
im[y0:y1, x0:x1] = f; print('A px', int(mA.sum()))
# B：西側山坡（林地）
x0, y0, x1, y1 = 0, 10250, 560, 11350
mB = flatmask(x0, y0, x1, y1, 5.5, 800)
src = im[y0:y1, x0 + 560:x1 + 560].copy()
src *= (im[y0:y1, x0:x1][~mB].mean(0) / src.mean((0, 1)))[None, None, :] if (~mB).any() else 1
feather = np.clip(nd.distance_transform_edt(mB) / 6.0, 0, 1)[..., None]
im[y0:y1, x0:x1] = im[y0:y1, x0:x1] * (1 - feather) + src * feather; print('B px', int(mB.sum()))
Image.fromarray(np.clip(im + 0.5, 0, 255).astype(np.uint8)).save(sys.argv[2], quality=93)
