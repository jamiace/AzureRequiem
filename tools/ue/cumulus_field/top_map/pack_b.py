"""把連片雲第二張圖（R）、雲海雲堆（G）、小積雲（B）、雲海雲堆的遮蔽（A）合成一張 16 位元 RGBA，給 build_sky_kit.py 匯入。
用法：python pack_b.py <T_AzrSkyKitB.npy> <G_第七版_4096.npy> <B_小積雲_4096.npy> <A_遮蔽_4096.npy> <AZR_KIT_DIR>/T_AzrSkyKitBU.png　（四個 npy 都是 uint16、4096 見方）"""
import struct, sys, zlib
import numpy as np
r, g, b, v = (np.load(p) for p in sys.argv[1:5]); assert v.min() > 0 and r.shape == g.shape == b.shape == v.shape == (4096, 4096) and r.dtype == g.dtype == np.uint16; N = 4096
a = np.zeros((N, N, 4), ">u2"); a[..., 0] = r; a[..., 1] = g; a[..., 2] = b; a[..., 3] = v; raw = np.zeros((N, N * 8 + 1), np.uint8); raw[:, 1:] = a.view(np.uint8).reshape(N, -1)
c = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
open(sys.argv[5], "wb").write(b"\x89PNG\r\n\x1a\n" + c(b"IHDR", struct.pack(">IIBBBBB", N, N, 16, 6, 0, 0, 0)) + c(b"IDAT", zlib.compress(raw.tobytes(), 1)) + c(b"IEND", b""))
