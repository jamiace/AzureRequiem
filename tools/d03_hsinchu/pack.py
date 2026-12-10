#!/usr/bin/env python3
"""46.40：新竹細部區 → assets/terrain/lazy/d03_hsinchu.bin（格式同翡翠：gzip；'AZS1'＋差分 int16×4 高度、'COV1' 地表覆蓋、'WAT1' 水面層）"""
import os, gzip, struct, numpy as np
import cfg
G = lambda f: os.path.join(cfg.GEO, f)
h = np.load(G('shaped.npy')); nz, nx = h.shape
q = np.clip(np.round(h * 4), -32768, 32767).astype(np.int32); q[:, 1:] = np.diff(q, axis=1)
out = struct.pack('<4siiiii', b'AZS1', nx, nz, cfg.X0, cfg.Z0, cfg.STEP) + q.astype('<i2').tobytes()
c = np.load(G('cover.npy')); out += struct.pack('<4siii', b'COV1', c.shape[1], c.shape[0], 16) + c.tobytes()
w = np.load(G('water.npy')); wm = w > -32768; wv = np.where(wm, w, 0).astype(np.int32); wv[:, 1:] = np.diff(wv, axis=1)
out += struct.pack('<4sii', b'WAT1', w.shape[1], w.shape[0]) + np.packbits(wm, axis=None).tobytes() + wv.astype('<i2').tobytes()
z = gzip.compress(out, 9)
open(os.path.join(cfg.SRC, 'assets', 'terrain', 'lazy', 'd03_hsinchu.bin'), 'wb').write(z)
print('bytes', len(z))
