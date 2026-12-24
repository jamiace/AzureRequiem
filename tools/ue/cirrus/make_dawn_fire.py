# -*- coding: utf-8 -*-
"""火燒雲與清晨的高空雲，做法同 make_sky08_veil.py（大塊濃淡 × 不成排的絮粒，不用拖尾）。
類型 11＝火燒雲：滿天撕開的大片薄雲，厚薄懸殊、邊緣軟（照片 25、28）；類型 16＝清晨：很淡的斜長薄幕，大半留空（照片 38、52、30）。
用法：python make_dawn_fire.py 類型11.npy 類型16.npy；2048²、56 km、四邊無縫、種子固定"""
import os, sys
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from make_sky08_veil import layer, finish


def fire(): return finish(layer(2300, 3.8, 2.4, -.25, .40, .7), .16, .62)
def dawn(): return finish(layer(2400, 3.0, 5.0, 1.0, .20, .5), .16, .45)


if __name__ == '__main__':
    for f, g in zip(sys.argv[1:3], (fire, dawn)):
        A = g(); np.save(f, A); print(f, '空白 %.0f%% >.05 %.0f%% >.15 %.0f%% 最大 %.2f' % (100 * (A == 0).mean(), 100 * (A > .05).mean(), 100 * (A > .15).mean(), A.max()))
