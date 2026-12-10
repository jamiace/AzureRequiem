#!/usr/bin/env python3
"""46.40：內政部 20 m DTM（data.gov.tw 35430，TGOS 分幅_新竹市DEM＋分幅_新竹縣DEM，每幅 .grd 為 TWD97 TM2 的 x y z 文字）
→ 細部區範圍（外擴 1.5 km）拼成一張 TWD97 TM2 格點：<GEO>/dtm/hsc_dtm20_twd97tm2.npy＋meta.json（-999＝沒有資料）"""
import os, glob, json, numpy as np
from pyproj import Transformer
import cfg
D = os.path.join(cfg.GEO, 'dtm')
t = Transformer.from_crs(4326, 3826, always_xy=True)
lo0, la1 = cfg.g2ll(cfg.X0, cfg.Z0); lo1, la0 = cfg.g2ll(cfg.X1, cfg.Z1)
E, N = t.transform([lo0, lo1, lo0, lo1], [la0, la0, la1, la1])
M = 1500
ex0 = (min(E) - M) // 20 * 20; ex1 = (max(E) + M) // 20 * 20 + 20; ny0 = (min(N) - M) // 20 * 20; ny1 = (max(N) + M) // 20 * 20 + 20
W = int((ex1 - ex0) / 20) + 1; H = int((ny1 - ny0) / 20) + 1
a = np.full((H, W), -999.0, np.float32); used = 0
for hp in sorted(glob.glob(os.path.join(D, 'tiles', '*.hdr'))):
    L = open(hp, 'rb').read().decode('big5', 'replace').split('\n')
    x0, y0, x1, y1 = (float(v) for v in L[11:15])
    if x1 < ex0 or x0 > ex1 or y1 < ny0 or y0 > ny1: continue
    v = np.loadtxt(hp[:-4] + '.grd', dtype=np.float64)
    c = np.round((v[:, 0] - ex0) / 20).astype(int); r = np.round((ny1 - v[:, 1]) / 20).astype(int)
    m = (c >= 0) & (c < W) & (r >= 0) & (r < H) & (v[:, 2] > -900)
    a[r[m], c[m]] = v[m, 2]; used += 1
print('tiles used', used, 'grid', a.shape, 'nodata', int((a < -900).sum()), 'range', float(a[a > -900].min()), float(a.max()))
np.save(os.path.join(D, 'hsc_dtm20_twd97tm2.npy'), a)
json.dump({'grid': {'x_min_center': ex0, 'y_max_center': ny1, 'w': W, 'h': H, 'step': 20}, 'source': '內政部 20 m DTM（分幅_新竹市DEM、分幅_新竹縣DEM）'}, open(os.path.join(D, 'hsc_dtm20_meta.json'), 'w', encoding='utf-8'), ensure_ascii=False)
