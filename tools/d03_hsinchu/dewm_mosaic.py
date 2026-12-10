#!/usr/bin/env python3
"""46.40：mosaic.npy 分塊（4608² ＋四邊 192 重疊）跑 tools/d03_detail/nlsc_dewm.py 去「NLSC 2024」浮水印（z18 固定週期 310.25 × 224.5、clean）
→ <GEO>/nlsc/mosaic_clean.npy。樣板 tpl.npy 由青草湖水面上的字平均（make 時一次）。"""
import os, sys, json, subprocess, numpy as np
from PIL import Image
import cfg
D = os.path.join(cfg.GEO, 'nlsc'); m = np.load(os.path.join(D, 'mosaic.npy'), mmap_mode='r'); H, W = m.shape[:2]
o = np.lib.format.open_memmap(os.path.join(D, 'mosaic_clean.npy'), mode='w+', dtype=np.uint8, shape=m.shape)
DW = os.path.join(cfg.SRC, 'tools', 'd03_detail', 'nlsc_dewm.py'); TMP = os.path.join(D, 'chunk'); os.makedirs(TMP, exist_ok=True)
C, P = 4608, 192
env = dict(os.environ, DEWM_P='310.25,224.5', PYTHONUTF8='1')
for y in range(0, H, C):
    for x in range(0, W, C):
        y0, x0, y1, x1 = max(0, y - P), max(0, x - P), min(H, y + C + P), min(W, x + C + P)
        a = os.path.join(TMP, 'in.png'); b = os.path.join(TMP, 'out.png')
        Image.fromarray(np.array(m[y0:y1, x0:x1])).save(a)
        r = subprocess.run([sys.executable, DW, a, b, os.path.join(D, 'tpl.npy'), '1', 'clean'], env=env, capture_output=True, text=True)
        print(y, x, (r.stdout.strip().splitlines() or [''])[0][:120], r.stderr.strip()[-200:], flush=True)
        q = np.asarray(Image.open(b).convert('RGB')) if r.returncode == 0 else np.array(m[y0:y1, x0:x1])
        o[y:min(H, y + C), x:min(W, x + C)] = q[y - y0:y - y0 + min(C, H - y), x - x0:x - x0 + min(C, W - x)]
o.flush()
for f in os.listdir(TMP): os.remove(os.path.join(TMP, f))
os.rmdir(TMP); print('done')
