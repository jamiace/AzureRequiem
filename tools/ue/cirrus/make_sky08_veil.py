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


def layer(seed, bandw, stretch, cover, tear, veil):
    """三種東西混在一起（r29 實拍和照片 20 並排後重做）：連著的薄幕打底、帶子一側邊緣亮而清楚另一側散開、裡面是細紋；只有少數地方碎成小片。
    整片用同一種絮粒會一塊塊一樣碎、一樣軟，像棉花。"""
    sp = lambda k, lo, hi, sl=2., ax=1.: spec(N, seed + k, lo, hi, sl, ax, km=KM); blur = lambda F, r: nd.gaussian_filter(F, r * PX, mode='wrap')
    wx, wy = sp(1, 1.5, 12, 2.4), sp(2, 1.5, 14, 2.4)
    band = samp(sp(3, bandw * .45, bandw * 4.5, 1.9, stretch), X + 1.2 * PX * wx, Y + .55 * PX * wy); big = sp(4, 5, 30, 2.6)
    qx, qy = X + .4 * PX * sp(6, 4, 14, 2.8), Y + .4 * PX * sp(7, 4, 14, 2.8)
    rip = samp(sp(5, .08, 1.8, 1.7, 1.3).T, qx, qy); fib = samp(sp(11, .07, 3.5, 1.8, 2.2), qx, qy); c = samp(sp(8, .07, 2.6, 1.7), qx, qy)      # 橫紋、順著帶子的細纖維、碎絮
    z = ss(-.8, .8, sp(10, 3, 16, 2.4)); br = ss(.6, 1.6, sp(12, 3, 16, 2.4)); fine = (.6 * z * rip + (.9 - .5 * z) * fib + .55 * c) * (1 - br) + 1.15 * c * br
    lump = sp(9, 1.2, 8, 2.0, 2.0); d = band + .55 * big + .25 * lump - cover
    g = np.roll(blur(band, .5), -2, 0) - np.roll(blur(band, .5), 2, 0); side = ss(-.6, .6, g / g.std())      # 1＝清楚的那一側
    e = d + (tear * (1 + .5 * br)) * fine; soft = np.log1p(np.exp(1.7 * e)) / 1.7; crisp = ss(-.15, .8, e) * (.55 + .5 * np.maximum(e, 0))
    rim = side * ss(-.15, .7, e) * np.exp(-np.maximum(e - .5, 0) * 1.3)      # 亮邊
    T = (soft * (1 - side) + crisp * side) * np.exp(.30 * fine + .12 * lump - .1) * (1 - .25 * br) + .55 * rim * np.exp(.35 * fine)
    v = blur(np.log1p(np.exp(1.6 * (d + 1.0))) / 1.6, .8) * ss(-1.2, .8, sp(13, 5, 26, 2.6))
    return T + veil * v * np.exp(.18 * fine + .2 * lump)


def finish(T, k, cap):
    T = np.maximum(T * k - .012, 0); T = cap * (1 - np.exp(-T / cap)); T *= ss(0, .015, T); return (1 - np.exp(-T)).astype(np.float32)


def main(): return finish(layer(2100, 3.2, 5.5, .25, .34, .30), .15, .55)
def second(): return finish(layer(2200, 5.0, 3.0, 1.1, .42, .16), .17, .5)


if __name__ == '__main__':
    for f, g in zip(sys.argv[1:3], (main, second)):
        A = g(); np.save(f, A); print(f, '空白 %.0f%% >.05 %.0f%% >.15 %.0f%% >.3 %.0f%% 最大 %.2f' % tuple([100 * (A == 0).mean()] + [100 * (A > t).mean() for t in (.05, .15, .3)] + [A.max()]))
