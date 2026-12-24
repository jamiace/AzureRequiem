# -*- coding: utf-8 -*-
"""日落 08 的高空雲（類型 4 主層、5 陪襯）。連續的薄幕，濃淡成寬帶、沿 x 軸（Dir 朝太陽，透視使它從太陽張開），
帶子裡是橫過帶子的細碎波紋與絮粒。不用拖尾、不畫一條一條的線：拖尾在 Unreal 會變成筆刷痕。
用法：python make_sky08_veil.py 主層.npy 陪襯.npy；2048²、四邊無縫、種子固定"""
import os, sys
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy import ndimage as nd
from cirrus_core import spec, ss, samp
N, KM = 2048, 56.; PX = N / KM
X, Y = np.meshgrid(np.arange(N, dtype=np.float32), np.arange(N, dtype=np.float32))


def layer(seed, bandw, stretch, cover, tear, rip):
    sp = lambda k, lo, hi, sl=2., ax=1.: spec(N, seed + k, lo, hi, sl, ax, km=KM)
    wx, wy = sp(1, 1.5, 12, 2.4), sp(2, 1.5, 14, 2.4)
    band = samp(sp(3, bandw * .45, bandw * 4.5, 1.9, stretch), X + 1.2 * PX * wx, Y + .55 * PX * wy)      # 寬帶：幾公里寬、彎、寬窄不一
    big = sp(4, 5, 30, 2.6)
    # 橫過帶子的細碎波紋：波長和方向到處在變，一區有、一區沒有
    qx, qy = X + .4 * PX * sp(6, 4, 14, 2.8), Y + .4 * PX * sp(7, 4, 14, 2.8)
    g = samp(sp(5, .09, 1.5, 1.5, 1.3).T, qx, qy)
    c = samp(sp(8, .07, 3.0, 1.5), qx, qy)      # 不分方向的絮粒
    lump = sp(9, .7, 5, 1.7, 1.4); z = ss(-1.0, 1.0, sp(10, 2, 14, 2.2)); fine = (rip * z * g + (1.15 - .7 * z) * c) / 1.0
    d = band + .55 * big + .38 * lump + tear * fine - cover
    body = np.log1p(np.exp(2.0 * d)) / 2.0      # 往外慢慢變薄，不是切出來的邊
    T = body * np.exp(.40 * fine + .22 * lump - .15) + .30 * nd.gaussian_filter(body, 1.0 * PX, mode='wrap') * np.exp(.25 * lump)      # 底下墊一層連著的淡幕，絮粒才不會各自飄著
    return T


def finish(T, k, cap):
    T = np.maximum(T * k - .012, 0); T = cap * (1 - np.exp(-T / cap)); T *= ss(0, .015, T); return (1 - np.exp(-T)).astype(np.float32)


def main(): return finish(layer(2100, 3.2, 5.5, .0, .36, .8), .15, .55)
def second(): return finish(layer(2200, 5.0, 2.2, 1.0, .45, .9), .17, .5)


if __name__ == '__main__':
    for f, g in zip(sys.argv[1:3], (main, second)):
        A = g(); np.save(f, A); print(f, '空白 %.0f%% >.05 %.0f%% >.15 %.0f%% >.3 %.0f%% 最大 %.2f' % tuple([100 * (A == 0).mean()] + [100 * (A > t).mean() for t in (.05, .15, .3)] + [A.max()]))
