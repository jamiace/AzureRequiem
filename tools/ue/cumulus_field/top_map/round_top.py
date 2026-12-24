# -*- coding: utf-8 -*-
"""把尖頂、尖稜磨成圓頭：用兩種半徑的球在雲頂底下滾一遍（形態學的開運算），球滾不進去的尖角就削掉。
先把幾公里寬的大團裡最高的那些堆得更高（hero：主角雲），低處壓低，才會有高雲堆和中間的藍洞。約 2 分鐘。
用法：python round_top.py <mix.py 的輸出.npy> <輸出.npy>"""
import sys
import numpy as np
from numba import njit, prange
PX, TOP = 100000 / 4096, 5200.      # 雲海預設：一格圖鋪 100 km、UThickM 5200


@njit(parallel=True, fastmath=True)
def ball(H, R, sign):
    """sign＝1 球往外撐、-1 球往裡削；H、R 單位都是 m"""
    n = H.shape[0]; r = int(R / PX); O = np.empty_like(H); D = []
    for a in range(-r, r + 1):
        for b in range(-r, r + 1):
            d = (a * a + b * b) * PX * PX
            if d <= R * R: D.append((a, b, np.float32(R - np.sqrt(R * R - d))))
    for y in prange(n):
        for x in range(n):
            m = np.float32(-1e9)
            for a, b, h in D:
                v = sign * H[(y + a) % n, (x + b) % n] - h
                if v > m: m = v
            O[y, x] = sign * m
    return O


def blur(A, px):
    n = A.shape[0]; f = np.fft.fftfreq(n); g = np.exp(-2 * (np.pi * px * f) ** 2); return np.fft.irfft2(np.fft.rfft2(A) * g[:, None] * g[:n // 2 + 1][None], s=A.shape)


def hero(A, lo=.6, hi=1.6, px=82):
    A = A.astype(np.float64) ** .85; B = blur(A, px); a, b = np.quantile(B[::8, ::8], [.5, .93]); t = np.clip((B - a) / (b - a), 0, 1); O = A * (lo + (hi - lo) * t * t * (3 - 2 * t)); return O / O.max()


def round_top(A):
    H = A.astype(np.float32) * np.float32(TOP); O = H
    for R, k in ((130., .9), (300., .7), (520., .6)): P = ball(ball(O, R, -1), R, 1); O = O + k * (P - O)
    return np.clip(O / TOP, 0, 1).astype(np.float32)


if __name__ == '__main__': np.save(sys.argv[2], round_top(hero(np.load(sys.argv[1]))))
