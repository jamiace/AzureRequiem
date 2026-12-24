# -*- coding: utf-8 -*-
"""火燒雲與清晨的高空雲，做法同 make_sky08_veil.py（大塊濃淡 × 不成排的絮粒，不用拖尾）。
類型 11＝火燒雲：滿天撕開的大片薄雲，厚薄懸殊、邊緣軟（照片 25、28）；類型 16＝清晨：很淡的斜長薄幕，大半留空（照片 38、52、30）。
用法：python make_dawn_fire.py 類型11.npy 類型16.npy；2048²、56 km、四邊無縫、種子固定"""
import os, sys
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from cirrus_core import spec, samp
from make_sky08_veil import layer, finish, N, KM, PX


def fire(seed=2300):
    """連成大片、裡面平順、只有邊緣撕散。粗細懸殊：中間幾十公里相連，邊上才有絮和短纖維"""
    sp = lambda k, lo, hi, sl=2., ax=1.: spec(N, seed + k, lo, hi, sl, ax, km=KM); X, Y = np.meshgrid(np.arange(N, dtype=np.float32), np.arange(N, dtype=np.float32))
    wx, wy = sp(1, 5, 24, 2.8), sp(2, 5, 24, 2.8); x, y = X + 1.4 * PX * wx, Y + 1.0 * PX * wy
    d = 1.0 * samp(sp(3, 1.6, 30, 2.3, 2.4), x, y) + .5 * sp(4, 7, 40, 2.6) + .40 * samp(sp(9, .5, 6, 1.8, 1.8), x, y) + .30
    e = np.exp(-(np.where(d < 0, d / .9, d / 1.1)) ** 2)      # 邊緣帶
    f = .7 * samp(sp(5, .07, 1.6, 1.5, 1.7), X + .35 * PX * sp(6, 5, 18, 2.8), Y + .35 * PX * sp(7, 5, 18, 2.8)) + .7 * samp(sp(8, .07, 3., 1.5), X + .5 * PX * wx, Y + .5 * PX * wy)
    d = d + .34 * e * f; body = np.log1p(np.exp(2.6 * d)) / 2.6; roll = samp(sp(10, .8, 7, 2.0, 2.2), x, y)      # 裡面的濃淡是一道道寬的起伏
    return finish(body * np.exp(.40 * roll + (.20 + .22 * e) * f - .12), .20, .62)


def dawn(): return finish(layer(2400, 3.0, 5.0, 1.0, .20, .5), .16, .45)


if __name__ == '__main__':
    for f, g in zip(sys.argv[1:3], (fire, dawn)):
        A = g(); np.save(f, A); print(f, '空白 %.0f%% >.05 %.0f%% >.15 %.0f%% 最大 %.2f' % (100 * (A == 0).mean(), 100 * (A > .05).mean(), 100 * (A > .15).mean(), A.max()))
