#!/usr/bin/env python3
"""46.29：基隆細部區地形 → assets/terrain/lazy/d03_keelung.bin（格式同石門，無 WAT1）（gzip；'AZS1'、nx、nz、x0、z0、step（int32）＋ Int16 高度 × 4，每列差分）"""
import sys, gzip, struct, numpy as np
X0, Z0, STEP = 64800, 2048, 8
h = np.load(sys.argv[1] if len(sys.argv) > 1 else '/home/user/geo/keelung/shaped.npy')
nz, nx = h.shape
q = np.clip(np.round(h * 4), -32768, 32767).astype(np.int32)
q[:, 1:] = np.diff(q, axis=1)      # 每一列存差分（gzip 壓得比較小）；執行期累加回來
q = q.astype('<i2')
out = struct.pack('<4siiiii', b'AZS1', nx, nz, X0, Z0, STEP) + q.tobytes()
import os
if os.path.exists('/home/user/geo/keelung/cover.npy'):      # 地表覆蓋（cover.py）
    c = np.load('/home/user/geo/keelung/cover.npy'); out += struct.pack('<4siii', b'COV1', c.shape[1], c.shape[0], 16) + c.tobytes()
open('/home/user/src91/assets/terrain/lazy/d03_keelung.bin', 'wb').write(gzip.compress(out, 9))
print('bytes', len(gzip.compress(out, 9)))
