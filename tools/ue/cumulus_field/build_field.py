# -*- coding: utf-8 -*-
"""散布積雲群／雲海的交付檔。要先有 numba、scipy、pillow。
  python build_field.py shapes <輸出資料夾>            六種單朵：shape_*.npy（float16，[z,y,x]，1＝雲裡、0＝外面）＋ T_AzrFieldCumWide_Atlas.png（排法同 T_AzrRealCumWide）
  python build_field.py field <輸出資料夾> scatter|sea  擺位表 T_AzrField_<名稱>.png＋分布圖 .npy（同一批雲從正上方看）"""
import json, os, sys, time
import numpy as np
from concurrent.futures import ProcessPoolExecutor
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
NAMES = ['tower', 'twin', 'row', 'wide', 'small', 'rag']      # 圖集裡的順序，和 layout.py 的編號一致：左半 0～2、右半 3～5
SEED = dict(tower=11, twin=12, row=13, wide=14, small=15, rag=16)
N, NZ = 512, 170                                               # 圖集每朵 512×512×170 層，雲底約在第 12 層


def light(sd):
    """看得到多少天空、溝、海面：和 make_cumulus_hd.finish 同一組公式，改在半解析度算（省記憶體）"""
    from scipy import ndimage as nd
    from make_cumulus_hd import fib
    e = np.clip(sd[::2, ::2, ::2] * .5 + .5, 0, 1).astype(np.float32); sk, sea, ns = np.zeros_like(e), np.zeros_like(e), 0
    for dv in fib(26):
        if abs(dv[2]) < .12: continue
        od = np.zeros_like(e)
        for st in (2.5, 5, 9, 15, 24, 38): od += nd.shift(e, -dv * st, order=1, mode='constant', cval=0) * (st * .35)
        v = np.exp(-od * .16) * abs(dv[2])
        if dv[2] > 0: sk += v; ns += abs(dv[2])
        else: sea += v
    cr = sum(wt * np.clip(1 - 2.4 * (nd.gaussian_filter(e, s) - .42), 0, 1) for wt, s in ((.35, 1.0), (.35, 2.25), (.30, 5.0)))
    return [nd.zoom(q.astype(np.float32), 2, order=1) for q in (sk / ns, cr, sea / ns)]


def one(a):
    k, out = a
    import numba; numba.set_num_threads(2)
    from shapes import make
    sd = make(k, N, 192, SEED[k])
    np.save(os.path.join(out, 'shape_%s.npy' % k), np.clip(sd / 4 + .5, 0, 1).astype(np.float16))      # 邊緣 4 格由 0 到 1
    d2 = sd.transpose(2, 1, 0); sk, cr, sea = light(d2)
    t = np.stack([np.clip(128 + d2 * 10, 0, 255), np.clip(sk, 0, 1) * 255, cr * 255, np.clip(sea, 0, 1) * 255], -1).astype(np.uint8)[:, :, :NZ]
    t[[0, -1]] = 0; t[:, [0, -1]] = 0; t[:, :, -1] = 0; np.save(os.path.join(out, '_t_%s.npy' % k), t); return k


def shapes(out):
    os.makedirs(out, exist_ok=True)
    with ProcessPoolExecutor(2) as ex:
        for k in ex.map(one, [(k, out) for k in NAMES]): print(k, flush=True)
    A = np.zeros((32 * N, 16 * 2 * N, 4), np.uint8)
    for c, k in enumerate(NAMES):
        t = np.load(os.path.join(out, '_t_%s.npy' % k))
        for z in range(NZ):
            q = c % 3 * NZ + z; x = q % 16 * 2 * N + c // 3 * N; A[q // 16 * N:(q // 16 + 1) * N, x:x + N] = t[:, :, z].transpose(1, 0, 2)
        os.remove(os.path.join(out, '_t_%s.npy' % k))
    Image.fromarray(A).save(os.path.join(out, 'T_AzrFieldCumWide_Atlas.png'), compress_level=1)


def load(out, step=2):
    """從圖集讀回六朵（驗證與小樣都用這份，不用中間資料）"""
    Image.MAX_IMAGE_PIXELS = None; A = np.asarray(Image.open(os.path.join(out, 'T_AzrFieldCumWide_Atlas.png')))[:, :, 0]; V = np.zeros((6, NZ, N, N), np.uint8)
    for c in range(6):
        for z in range(NZ): q = c % 3 * NZ + z; x = q % 16 * 2 * N + c // 3 * N; V[c, z] = A[q // 16 * N:(q // 16 + 1) * N, x:x + N]
    V = V[:, ::step, ::step, ::step].astype(np.float32); r = (V - 128) / 127; return r * 12.7 * np.where(r > 0, 1 + 2 * r * r, 1) / step      # 和 AzrCumulusField.ush 同一條深度曲線


def encode(M, C):
    """8 位元 RGBA、512×256：上半每格 500 m 佔 4 個像素＝8 朵的編號（高、低位元組，0＝沒有）；下半每朵 4 個像素"""
    T = np.zeros((256, 512, 4), np.uint8); I = M.astype(int); b = np.stack([I >> 8, I & 255], -1).reshape(128, 512, 4); T[:128] = b
    W = lambda v: (v >> 8, v & 255)
    for i, c in enumerate(C):
        e, n, w, r = (int(round(v)) for v in (c[0] / 64000 * 65536 % 65536, c[1] / 64000 * 65536 % 65536, c[3] * 2 * 2048, c[4] / (2 * np.pi) * 65536 % 65536)); e, n, r = e & 65535, n & 65535, r & 65535
        T[128 + i // 128, i % 128 * 4:i % 128 * 4 + 4] = np.array([*W(e), *W(n), *W(w), *W(r), int(np.clip(round(c[2] / 4 + 128), 0, 255)), int(c[5]), int(round(c[6] * 100)), 255, 0, 0, 0, 255]).reshape(4, 4)
    return T


def decode(T, n=512):
    b = T[:128].reshape(128, 128, 8, 2).astype(int); M = (b[..., 0] << 8 | b[..., 1]).astype(np.int32); C = []
    for i in range(M.max()):
        q = T[128 + i // 128, i % 128 * 4:i % 128 * 4 + 4].reshape(-1).astype(int); u = lambda k: q[k] << 8 | q[k + 1]
        C.append((u(0) / 65536 * 64000, u(2) / 65536 * 64000, (q[8] - 128) * 4., u(4) / 2048 / 2 * 512 / n, u(6) / 65536 * 2 * np.pi, q[9], q[10] / 100))
    return M, np.array(C)


def field(out, name):
    from preview3d import place, topmap
    from field_core import Grid
    from layout import layout
    V = load(out); C, L = layout(V, name); C[:, 3] *= .5; Vq = V      # 每格公尺改成 512 格的
    C2 = C.copy(); C2[:, 3] *= 2; M, C2, cnt = place(C2, L, Vq); K = C2.copy(); K[:, 3] *= .5; T = encode(M, K)
    Image.fromarray(T).save(os.path.join(out, 'T_AzrField_%s.png' % name)); M2, C3 = decode(T, 256); dd = np.abs(C3[:, :2] - C2[:, :2]); dd = np.minimum(dd, L - dd); assert (M2 == M).all() and dd.max() < 1.1 and np.abs(C3[:, 3] - C2[:, 3]).max() < .01
    H = topmap(V, M2, C3, L, 4096, 4000.); g = Grid(4096, 1); H = np.maximum(g.blur(H, 22.0), 0); H[H < 12] = 0; top = float(H.max())
    np.save(os.path.join(out, '%s_雲頂高度比例_4096.npy' % name), (H / top).astype(np.float32)); np.save(os.path.join(out, '%s_A_給SkyKit_4096.npy' % name), ((H / top) ** (1 / .7)).astype(np.float32)); info = dict(name=name, clouds=len(C3), max_per_cell=int(cnt.max()), cover=float((H > 0).mean()), top_m=top, km=64)
    if name == 'sea':
        o = np.argsort((H + np.random.default_rng(1).random(H.shape) * 1e-3 * (H == 0) - 1e-3 * (H == 0)).ravel(), kind='stable'); U = np.empty(H.size, np.float32); U[o] = (np.arange(H.size) + .5) / H.size
        U = U.reshape(H.shape); q = np.linspace(0, 1, 33); info['height_m_at_u'] = [round(float(v), 1) for v in np.quantile(H, q)]; np.save(os.path.join(out, 'sea_R_均勻分布_4096.npy'), U)
    json.dump(info, open(os.path.join(out, '%s.json' % name), 'w'), ensure_ascii=False, indent=1); print(info)


if __name__ == '__main__':
    t = time.time(); (shapes if sys.argv[1] == 'shapes' else field)(*sys.argv[2:]); print('%.0f 秒' % (time.time() - t))
