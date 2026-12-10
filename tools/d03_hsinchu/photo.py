#!/usr/bin/env python3
"""46.40：新竹細部區底色＝國土測繪中心正射影像（PHOTO2 z18，真實約 0.54 m；fetch_photo.py 下載、dewm_mosaic.py 去浮水印）。
低頻色彩對齊周圍的外圈 z17 航照（assets_local/photo17o，decode_o17.cjs 解出的 16 m 一像素，畫面上乘 Q_GAIN 1.3），框邊不會有色差：
  照片與外圈 z17 都在線性空間模糊 σ 150 m 後相除，夾在 0.5～2.6，乘回去（細節仍是 z18 照片的）。
輸出：<GEO>/ph/s_<tx>_<tz>.jpg（2048 m 一塊；核心區（清大、交大、園區）2048²＝遊戲 1 m/px，其餘 1024²），s_ov.jpg（整區縮圖 16 m/px）
     → ktx2_enc.mjs → assets/terrain/hsinchu/*.ktx2，src/render/d03HsinchuPhotos.ts
資料來源：內政部國土測繪中心（政府資料開放授權條款第 1 版），使用者 2026-12-09 授權用於遊戲。"""
import os, math, json
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates as mc, gaussian_filter, distance_transform_edt
import cfg
Image.MAX_IMAGE_PIXELS = None
Z = 18; NN = 256 * 2 ** Z
X0, Z0, TILE, NTX, NTZ = cfg.X0, cfg.Z0, cfg.TILE, cfg.NTX, cfg.NTZ
CORE = {(tx, tz) for tx in range(2, 8) for tz in range(3, 7)}      # 清大、交大光復、園區核心：遊戲 1 m 一像素
OUT = os.path.join(cfg.GEO, 'ph'); D = os.path.join(cfg.GEO, 'nlsc')
GAIN17 = 1.3      # d03Photo17Meta Q_GAIN（外圈 z17 在畫面上的增益）
def srgb2lin(a): a = a / 255.0; return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
def lin2srgb(l): return np.clip(np.where(l <= 0.0031308, l * 12.92, 1.055 * np.power(np.maximum(l, 0), 1 / 2.4) - 0.055) * 255 + 0.5, 0, 255).astype(np.uint8)
mos = np.load(os.path.join(D, 'mosaic_clean.npy'), mmap_mode='r'); MJ = json.load(open(os.path.join(D, 'mosaic.json')))
def sample(gx, gz):
    lon, lat = cfg.g2ll(gx, gz)
    X = (lon + 180) / 360 * NN - MJ['col0'] * 256 - 0.5; Y = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * NN - MJ['row0'] * 256 - 0.5
    y0, y1 = max(0, int(Y.min()) - 2), min(mos.shape[0], int(Y.max()) + 3); x0, x1 = max(0, int(X.min()) - 2), min(mos.shape[1], int(X.max()) + 3)
    sub = np.asarray(mos[y0:y1, x0:x1]).astype(np.float32)
    o = np.stack([mc(sub[..., c], [Y - y0, X - x0], order=1, mode='nearest') for c in range(3)], -1)
    have = (X >= 0) & (Y >= 0) & (X <= mos.shape[1] - 1) & (Y <= mos.shape[0] - 1) & (o.sum(-1) > 6)
    return o, have
def grade0(o):
    lin = srgb2lin(o); lu = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    k = 0.25 + 0.6 * np.clip((0.06 - lu) / 0.05, 0, 1)
    return lin + (lu[..., None] - lin) * k[..., None]
# 外圈 z17 參考（16 m 一像素）
RD = os.path.join(cfg.GEO, 'o17ref'); REF = {}
def ref17(gx, gz):
    o = np.full(gx.shape + (3,), np.nan, np.float32)
    I = np.floor(gx / 4032).astype(int); J = np.floor(gz / 4032).astype(int)
    for i, j in set(zip(I.ravel().tolist(), J.ravel().tolist())):
        n = f'q_{i}_{j}'.replace('-', 'm')
        if n not in REF:
            p = os.path.join(RD, n + '.rgba'); REF[n] = np.fromfile(p, np.uint8).reshape(256, 256, 4)[..., :3].astype(np.float32) if os.path.exists(p) else None
        im = REF[n]
        if im is None: continue
        m = (I == i) & (J == j); span = 2048 * 4032 / 2016; g = 16 * 4032 / 2016
        u = (gx[m] - i * 4032 + g) / span * 256 - 0.5; v = (gz[m] - j * 4032 + g) / span * 256 - 0.5
        o[m] = np.stack([mc(im[..., c], [v, u], order=1, mode='nearest') for c in range(3)], -1)
    return o
def main():
    os.makedirs(OUT, exist_ok=True)
    n = 16; g = X0 + (np.arange(TILE * NTX // n) + 0.5) * n; h = Z0 + (np.arange(TILE * NTZ // n) + 0.5) * n
    GX, GZ = np.meshgrid(g, h); o0, have0 = sample(GX, GZ)
    ref = ref17(GX, GZ); okr = np.isfinite(ref).all(-1)
    reflin = np.where(okr[..., None], srgb2lin(np.nan_to_num(ref)) * GAIN17, 0)
    def bl(a, w): return np.stack([gaussian_filter(a[..., c] * w, 150 / n) for c in range(3)], -1) / np.maximum(gaussian_filter(w.astype(np.float32), 150 / n), 1e-4)[..., None]
    CORR = np.clip(bl(reflin, okr) / np.maximum(bl(grade0(o0), have0), 1e-4), 0.5, 2.6).astype(np.float32)
    print('ref coverage', round(float(okr.mean()), 3), 'corr pct', np.percentile(CORR.reshape(-1, 3), [5, 50, 95], axis=0).round(2).tolist(), flush=True)
    np.save(os.path.join(cfg.GEO, 'photo_corr.npy'), CORR)
    def grade(o, gx, gz):
        u = (gx - X0) / n - 0.5; v = (gz - Z0) / n - 0.5
        cf = np.stack([mc(CORR[..., c], [v, u], order=1, mode='nearest') for c in range(3)], -1)
        return lin2srgb(grade0(o) * cf)
    miss = 0
    for tz in range(NTZ):
        for tx in range(NTX):
            nn = 2048 if (tx, tz) in CORE else 1024; px = TILE / nn
            gg = X0 + tx * TILE + (np.arange(nn) + 0.5) * px; hh = Z0 + tz * TILE + (np.arange(nn) + 0.5) * px
            GXt, GZt = np.meshgrid(gg, hh)
            o, have = sample(GXt, GZt)
            if not have.all():
                miss += int((~have).sum())
                if not have.any(): print('tile', tx, tz, 'no photo'); continue
                _, (iy, ix) = distance_transform_edt(~have, return_indices=True); o = o[iy, ix]
            Image.fromarray(grade(o, GXt, GZt)).save(f'{OUT}/s_{tx:02d}_{tz:02d}.jpg', quality=92)
            print('tile', tx, tz, nn, round(float(have.mean()), 3), flush=True)
    Image.fromarray(grade(o0, GX, GZ)).save(f'{OUT}/s_ov.jpg', quality=92)
    # 對照：同範圍的外圈 z17（畫面上的顏色）
    Image.fromarray(lin2srgb(reflin)).save(os.path.join(cfg.GEO, 'ref17_ov.jpg'), quality=92)
    print('missing px', miss)
if __name__ == '__main__':
    main()
