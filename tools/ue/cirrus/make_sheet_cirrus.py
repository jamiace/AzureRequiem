# -*- coding: utf-8 -*-
"""大片卷層雲幕（類型 20）：一整片柔的白幕，邊緣順風撕成長短不一的指狀，外面留大塊乾淨藍天。對照導演照片 18（主）、13、01。
和長絲卷雲的差別：主體是面、不是絲；濃淡在面裡慢慢變，只有邊緣才看得出纖維。
用法：python make_sheet_cirrus.py 20.npy；2048²（AZR_N=1024 是草稿）、四邊無縫、種子固定"""
import os, sys
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy import ndimage as nd
from cirrus_core import ss
from make_fibre_cirrus import N, PX, advect, sp_, wind


def sheet(seed=4100, cover=.32, fing=.62, turn=.11):
    """cover＝門檻（大＝少）；fing＝邊緣撕開多深；turn＝風轉多少"""
    st = 2. * N / 2048; nz = lambda F: (F - F.mean()) / F.std(); sp = lambda k, lo, hi, sl=2., a=1.: sp_(seed + k, lo, hi, sl, a); u, v = wind(seed, turn, 26, 70)
    for k, (lo, hi, q) in enumerate(((3., 14, .07), (.8, 4., .04))):
        p = sp(20 + k, lo, hi, 2.6); gy = np.roll(p, -1, 0) - np.roll(p, 1, 0); gx = np.roll(p, -1, 1) - np.roll(p, 1, 1); s = q / np.sqrt((gx ** 2 + gy ** 2).mean()); u = u + s * gy; v = v - s * gx
    one = np.ones((N, N), 'f4')
    str_ = lambda k, lo, hi, L, sl=1.6: nz(advect(sp(k, lo, hi, sl), u, v, one * L * PX, max(st, L * PX / 28), 64, True, 1.))
    g3, g2, g1 = str_(5, 2.2, 9., 7.5), str_(6, .7, 3., 3.6), str_(7, .10, .9, 1.3)      # 指狀：寬 3～6、1～2、0.2～0.5 km
    big = nz(sp(1, 13, 46, 2.8, 1.5)); c = sp(8, .12, 1.8, 1.8); c2 = sp(9, 1.2, 6., 2.2, 1.6)
    d = big - cover; edge = np.exp(-(d / .85) ** 2)      # 只有靠邊才撕得深
    e = d + fing * (.75 * g3 + .42 * g2 + .11 * g1) * (.30 + .70 * edge) + .10 * c2
    T = ss(-.30, 1.9, e) ** 1.5      # 一邊慢慢淡、裡面到底
    T = T * np.exp(.20 * c2 + (.02 + .24 * edge) * g1 * .5 + (.05 + .09 * edge) * g2 + .09 * c)
    thin = ss(-1.1, .4, d) * (1 - ss(.2, 1., d)) * ss(.2, 1.7, .8 * g2 + .6 * g1 + .35 * c2) * .16      # 邊外幾絲很淡的
    T = np.maximum(T, 0) + thin
    T = nd.gaussian_filter(T, .035 * PX, mode='wrap') * .80 - .012
    T = .95 * (1 - np.exp(-np.maximum(T, 0) / .95)); T *= ss(0, .02, T); return (1 - np.exp(-T)).astype('f4')


if __name__ == '__main__':
    A = sheet(); np.save(sys.argv[1], A); print('blank %.0f%% ' % (100 * (A == 0).mean()), *['>%.2f %.0f%%' % (t, 100 * (A > t).mean()) for t in (.05, .15, .3, .45)], 'max %.2f' % A.max())
