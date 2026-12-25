"""雲海第十版的側面限坡（輕版）：只把太直的牆攤到最陡 S（高／寬），往外墊 up、往內削 1-up；雲頂、低處、排法都不動。
疊在 CloudRealKitUNear 下面用：UNear 只擺 50 m，一格掉一兩百公尺的牆從 30,000 ft 看仍是直的。之後照舊跑 skyvis.py、pack_b.py【提案，未實拍】
用法：python side_limit.py <第十版 g.npy> <輸出 g.npy>"""
import sys
import numpy as np
from numba import njit
from scipy import ndimage as nd
from heaps import noise, enc, N, C, TH


@njit(fastmath=True)
def lean(h, S, it):
    """和 heaps.lean 一樣，但坡度每格可不同、用 16 方向量距離，斜坡不會有八角稜線"""
    n = h.shape[0]; o = h.copy(); D = ((0, -1, 1.), (-1, 0, 1.), (-1, -1, 1.41421), (-1, 1, 1.41421), (-1, -2, 2.23607), (-1, 2, 2.23607), (-2, -1, 2.23607), (-2, 1, 2.23607))
    for q in range(it):
        for s in (1, -1):
            for j0 in range(n):
                for i0 in range(n):
                    j = j0 if s > 0 else n - 1 - j0; i = i0 if s > 0 else n - 1 - i0; v = o[j, i]; a = S[j, i] * C
                    for dj, di, l in D:
                        w = o[(j + s * dj) % n, (i + s * di) % n] - a * l
                        if w > v: v = w
                    o[j, i] = v
    return o


def dec(g):
    t = np.linspace(0, 1, 65536); return (TH * np.maximum.accumulate(t ** .85 + .12 * (1 - np.exp(-25 * t)) * np.exp(-8 * t)))[g].astype('f4')


def stat(n, T):
    m = np.maximum(abs(np.roll(T, -1, 1) - T), abs(np.roll(T, -1, 0) - T)); print(n, '最高 %.0f 平均 %.0f；每格落差 p99.9 %.0f 最大 %.0f；陡過 75 度 %.3f%%、70 度 %.3f%%' % (T.max(), T.mean(), np.percentile(m, 99.9), m.max(), (m > C * 3.73).mean() * 100, (m > C * 2.75).mean() * 100))


def lite(T,S=2.3,up=.65):
    s=(S*np.exp(.2*noise(np.random.default_rng(95),1.4,1.8))).clip(1.6,3.2).astype('f4'); a=lean(T,s,2); b=-lean(-T,s,2); w=up*a+(1-up)*b; k=nd.gaussian_filter(np.clip((nd.maximum_filter(a-b,3,mode='wrap')-25)/60,0,1),1.5,mode='wrap')
    return (T*(1-k)+nd.gaussian_filter(w,1.2,mode='wrap')*k).astype('f4')
if __name__=='__main__': np.save(sys.argv[2],np.round(np.clip(enc(lite(dec(np.load(sys.argv[1])))),0,1)*65535).astype(np.uint16))
