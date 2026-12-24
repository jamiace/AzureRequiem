# -*- coding: utf-8 -*-
"""把著色器裡「四次取樣的平順內插」（AzrReal_Soft，B-spline）先算好，執行時讀一次就好。畫面一樣、日落的雲少掉四分之三的貼圖讀取。
  python tools/ue/make_soft_maps.py <clouds_real 資料夾>   → T_AzrSoftMap4、T_AzrSoftMap5、T_AzrSoftLow（各 512×512、16 位元 RGBA PNG）
來源：T_AzrRealMap.png、T_AzrSkyLow.png；它們重做時這支也要重跑。"""
import os, struct, sys, zlib
import numpy as np

def read_png(p):
    b = open(p, 'rb').read(); i = 8; dat = b''
    while i < len(b):
        n, t = struct.unpack('>I4s', b[i:i + 8]); c = b[i + 8:i + 8 + n]; i += 12 + n
        if t == b'IHDR': w, h, d, ct = struct.unpack('>IIBB', c[:10])
        elif t == b'IDAT': dat += c
    ch = {0: 1, 2: 3, 4: 2, 6: 4}[ct]; bp = ch * d // 8; raw = np.frombuffer(zlib.decompress(dat), np.uint8).reshape(h, 1 + w * bp).copy()
    out = np.zeros((h, w * bp), np.uint8); prev = np.zeros(w * bp, np.int64)
    for y in range(h):
        f, r = raw[y, 0], raw[y, 1:].astype(np.int64)
        if f == 0: cur = r
        elif f == 2: cur = (r + prev) & 255
        elif f == 1: cur = np.cumsum(r.reshape(-1, bp), 0).reshape(-1) & 255
        else:
            cur = np.zeros_like(r)
            for x in range(len(r)):
                a = cur[x - bp] if x >= bp else 0; u = prev[x]; c = prev[x - bp] if x >= bp else 0
                if f == 3: q = (a + u) >> 1
                else:
                    e = a + u - c; pa, pb, pc = abs(e - a), abs(e - u), abs(e - c); q = a if pa <= pb and pa <= pc else u if pb <= pc else c
                cur[x] = (r[x] + q) & 255
        out[y] = cur; prev = cur
    a = out.reshape(h, w, ch) if d == 8 else out.reshape(h, w, ch, 2).astype(np.uint16) @ np.array([256, 1], np.uint16)
    return a.astype(np.float64) / (255 if d == 8 else 65535)

def write_png16(p, a):
    v = np.round(np.clip(a, 0, 1) * 65535).astype('>u2'); h, w, _ = v.shape
    raw = b''.join(b'\0' + v[y].tobytes() for y in range(h)); ck = lambda t, c: struct.pack('>I', len(c)) + t + c + struct.pack('>I', zlib.crc32(t + c))
    open(p, 'wb').write(b'\x89PNG\r\n\x1a\n' + ck(b'IHDR', struct.pack('>IIBBBBB', w, h, 16, 6, 0, 0, 0)) + ck(b'IDAT', zlib.compress(raw, 9)) + ck(b'IEND', b''))

def mip(a, n):
    for _ in range(n): a = (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2]) / 4
    return a

def soft(a, N=512):
    """每個輸出格的中心算一次 B-spline（重複邊）"""
    def ax(a, n):
        x = (np.arange(N) + .5) / N * n - .5; i = np.floor(x).astype(int); f = (x - i)[:, None, None]
        w = [(1 - f) ** 3 / 6, (4 - 6 * f ** 2 + 3 * f ** 3) / 6, None, f ** 3 / 6]; w[2] = 1 - w[0] - w[1] - w[3]
        return sum(w[k] * a[(i + k - 1) % n] for k in range(4))
    return ax(ax(a, a.shape[0]).transpose(1, 0, 2), a.shape[1]).transpose(1, 0, 2)

if __name__ == '__main__':
    d = sys.argv[1]; M = read_png(os.path.join(d, 'T_AzrRealMap.png')); L = read_png(os.path.join(d, 'T_AzrSkyLow.png')); print(M.shape, L.shape)
    write_png16(os.path.join(d, 'T_AzrSoftMap4.png'), soft(mip(M, 4))); write_png16(os.path.join(d, 'T_AzrSoftMap5.png'), soft(mip(M, 5)))
    l4, l5, l6 = soft(mip(L, 4)), soft(mip(L, 5)), soft(mip(L, 6))
    write_png16(os.path.join(d, 'T_AzrSoftLow.png'), np.stack([l4[..., 0], l5[..., 1], l6[..., 0], np.ones_like(l4[..., 0])], -1)); print('完成')
