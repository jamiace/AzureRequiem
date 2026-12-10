#!/usr/bin/env python3
"""46.29：基隆細部區底色（同翡翠 photo.py；低頻色彩對外圈 Sentinel sb_6_4）＝國土測繪中心正射影像（PHOTO2 z18，真實約 0.54 m）。
用法：python3 photo.py <mosaic.jpg>:<col0>:<row0> [...]（ROG 拼好的 z18 整張；先跑 nlsc_dewm.py 去浮水印）
輸出：/home/user/geo/feitsui/ph/s_<tx>_<tz>.jpg（2048 m 一塊；核心區 2048²＝遊戲 1 m/px，其餘 1024²），s_ov.jpg（整區縮圖 16 m/px）
     → ktx2_enc.mjs → assets/terrain/feitsui/*.ktx2，src/render/d03FeitsuiPhotos.ts
資料來源：內政部國土測繪中心（政府資料開放授權條款第 1 版），使用者 2026-12-09 授權用於遊戲。"""
import sys, os, math, subprocess
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates
Image.MAX_IMAGE_PIXELS = None
LAT0, LON0, S = 25.178, 121.410, 2.0
COS0 = math.cos(math.radians(LAT0)); Z = 18; NN = 256 * 2 ** Z
X0, Z0, TILE, NTX, NTZ = 64800, 2048, 2048, 7, 9
CORE = {(tx, tz) for tx in range(0, 4) for tz in range(1, 5)}      # 基隆港、市區：遊戲 1 m 一像素
OUT = '/home/user/geo/keelung/ph'
SRC = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
def srgb2lin(a): a = a / 255.0; return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
def lin2srgb(l): return np.clip(np.where(l <= 0.0031308, l * 12.92, 1.055 * np.power(np.maximum(l, 0), 1 / 2.4) - 0.055) * 255 + 0.5, 0, 255).astype(np.uint8)
def main():
    os.makedirs(OUT, exist_ok=True)
    mos = []
    for spec in sys.argv[1:]:
        p, c0, r0 = spec.rsplit(':', 2); im = np.asarray(Image.open(p).convert('RGB')); mos.append((im, int(c0), int(r0)))
    def sample(gx, gz):
        """遊戲座標格點（2D 陣列）→ RGB；多張拼圖依序填（先到先用）"""
        lon = LON0 + gx / S / (111320 * COS0); lat = LAT0 - gz / S / 111320
        px = (lon + 180) / 360 * NN; py = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * NN
        o = np.zeros(gx.shape + (3,), np.float32); have = np.zeros(gx.shape, bool)
        for im, c0, r0 in mos:
            H, W = im.shape[:2]; X = px - c0 * 256 - 0.5; Y = py - r0 * 256 - 0.5
            m = (~have) & (X >= 0) & (X <= W - 1) & (Y >= 0) & (Y <= H - 1)
            if not m.any(): continue
            for c in range(3): o[..., c][m] = map_coordinates(im[..., c], [Y[m], X[m]], order=1)
            have |= m & (im[np.clip(Y.astype(int), 0, H - 1), np.clip(X.astype(int), 0, W - 1)].sum(-1) > 6)
        return o, have
    def grade0(o):
        # 和 46.16 同：線性空間降飽和（暗處多降，陰影不偏藍）
        lin = srgb2lin(o); lu = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
        k = 0.25 + 0.6 * np.clip((0.06 - lu) / 0.05, 0, 1)
        return lin + (lu[..., None] - lin) * k[..., None]
    # 46.27（ROG overview：細部區比外面的本體暗、偏藍，邊界一條斜線很明顯）：低頻色彩對齊本體用的 Sentinel-2 底色（絕對值）：
    #   照片與 Sentinel 都在線性空間模糊 σ 150 m 後相除，夾在 0.5～2.6，乘回去（細節仍是照片的）
    from scipy.ndimage import gaussian_filter, map_coordinates as mc
    sat = np.asarray(Image.open('/home/user/geo/outer/sat/sb_6_4.jpg').convert('RGB')).astype(np.float32); SH = sat.shape[0]
    SB, SBX, SBZ = 43200.0, -194400.0 + 6 * 43200.0, -194400.0 + 4 * 43200.0      # 外圈 9×9 超級塊 (6, 4)
    n = 16; g = X0 + (np.arange(TILE * NTX // n) + 0.5) * n; h = Z0 + (np.arange(TILE * NTZ // n) + 0.5) * n
    GX, GZ = np.meshgrid(g, h); o0, have0 = sample(GX, GZ)
    ref = np.stack([mc(sat[..., c], [(GZ - SBZ) / SB * (SH - 1), (GX - SBX) / SB * (SH - 1)], order=1) for c in range(3)], -1)
    bl = lambda a: np.stack([gaussian_filter(a[..., c], 150 / n) for c in range(3)], -1)
    CORR = np.clip(bl(srgb2lin(ref)) / np.maximum(bl(grade0(o0)), 1e-4), 0.5, 2.6).astype(np.float32)
    print('corr pct', np.percentile(CORR.reshape(-1, 3), [5, 50, 95], axis=0).round(2).tolist(), flush=True)
    def grade(o, gx=None, gz=None):
        lin = grade0(o)
        if gx is None: gx, gz = GX, GZ
        u = (gx - X0) / n - 0.5; v = (gz - Z0) / n - 0.5
        cf = np.stack([mc(CORR[..., c], [v, u], order=1, mode='nearest') for c in range(3)], -1)
        return lin2srgb(lin * cf * GAIN)
    miss = 0
    for tz in range(NTZ):
        for tx in range(NTX):
            n = 2048 if (tx, tz) in CORE else 1024; px = TILE / n
            g = X0 + tx * TILE + (np.arange(n) + 0.5) * px; h = Z0 + tz * TILE + (np.arange(n) + 0.5) * px
            GX, GZ = np.meshgrid(g, h)
            o, have = sample(GX, GZ)
            if not have.all():
                miss += int((~have).sum())
                # 缺圖的像素：用最近的有圖像素補（邊條），全缺就略過這塊
                if not have.any(): print('tile', tx, tz, 'no photo'); continue
                from scipy.ndimage import distance_transform_edt
                _, (iy, ix) = distance_transform_edt(~have, return_indices=True); o = o[iy, ix]
            Image.fromarray(grade(o, GX, GZ)).save(f'{OUT}/s_{tx:02d}_{tz:02d}.jpg', quality=92)
            print('tile', tx, tz, n, round(float(have.mean()), 3), flush=True)
    n = 16; g = X0 + (np.arange(TILE * NTX // n) + 0.5) * n; h = Z0 + (np.arange(TILE * NTZ // n) + 0.5) * n
    GX, GZ = np.meshgrid(g, h); o, have = sample(GX, GZ)
    Image.fromarray(grade(o)).save(f'{OUT}/s_ov.jpg', quality=92)
    print('missing px', miss)
GAIN = float(os.environ.get('SH_GAIN', '1.0'))
if __name__ == '__main__':
    main()
