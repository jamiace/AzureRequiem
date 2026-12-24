# -*- coding: utf-8 -*-
"""先擺大塊：在畫面上自己畫雲帶、留白、厚薄（構圖參考導演選的 05、09，不是描圖），投影到雲底那個高度，放進 64 km 布局的兩個角落。
  畫面以外的地方是一般的連片雲布局，兩者慢慢接起來，四邊照樣無縫。05、09 用同一張圖，各自的位移與走向見 SPOT。
用法：python sc_paint.py <輸出.npy> [種子]"""
import os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sc_layout import layout, fld, KM
import sc_preview as p

AKM = 80.0      # 小樣裡一張圖鋪多大（公里）
SPOT = {"day": dict(uv=(.05, .05), dir=295., cov=.82, grow=-.06, rough=.45, void=-2.2, ABaseM=1300., AThickM=720., far=(7, 15)), "dusk": dict(uv=(.50, .95), dir=328., cov=.78, grow=.05, rough=.06, void=-.9, ABaseM=2400., AThickM=800., far=(24, 34))}
W, H, PAD = 740, 416, 260


def kit(kind):
    """這種天空要填進 r15_sky.json 的位移、走向、大小"""
    s = SPOT[kind]; a = np.radians(s["dir"]); du, dv = (s["uv"][0] - .5) * AKM, (s["uv"][1] - .5) * AKM; c = p.VIEWS[kind]["cam"]
    return dict(ACov=s["cov"], ADir=s["dir"], AKm=AKM, AOffE=round(float(c[0] / 1000 - (du * np.sin(a) + dv * np.cos(a))), 2), AOffN=round(float(c[1] / 1000 - (du * np.cos(a) - dv * np.sin(a))), 2))


# （多邊形, 厚薄）：正＝雲、負＝藍天；後畫的蓋前面的。座標是 740×416 的畫面
DAY = [([(-260, -260), (1000, -260), (1000, 345), (-260, 345)], -1.0),
       ([(375, 185), (362, 122), (372, 92), (420, 50), (505, -10), (600, -120), (1000, -200), (1000, 330), (420, 335), (100, 325), (170, 300), (120, 262), (210, 235), (300, 230)], 1.05),
       ([(520, 95), (640, 70), (1000, 60), (1000, 190), (690, 200), (600, 185), (540, 150)], 1.5),
       ([(400, 60), (520, 20), (560, 60), (480, 130), (380, 140)], 1.25),
       ([(-260, 130), (0, 150), (110, 165), (215, 162), (270, 185), (285, 215), (215, 240), (100, 238), (0, 214), (-260, 200)], 1.15),
       ([(84, 60), (135, 78), (190, 102), (238, 122), (258, 150), (250, 178), (212, 170), (176, 134), (126, 98)], .55),
       ([(286, 168), (330, 172), (420, 185), (440, 225), (300, 230)], .8),
       ([(458, 190), (500, 180), (535, 186), (522, 214), (470, 226)], -.9), ([(252, 226), (300, 214), (312, 226), (296, 246), (262, 242)], -.6),
       ([(690, 210), (760, 200), (800, 214), (715, 222)], -.7), ([(545, 236), (610, 230), (640, 238), (560, 246)], -.5), ([(400, 290), (470, 284), (480, 292), (410, 298)], -.5),
       ([(610, 5), (700, 15), (760, 45), (690, 55), (640, 35)], -.35), ([(-260, 262), (0, 258), (55, 264), (0, 270), (-260, 272)], .4), ([(-260, 300), (0, 298), (120, 308), (30, 316), (-260, 316)], .5)]
s9 = lambda q: [(x * 740 / 596, y * 416 / 335 * .915) for x, y in q]
DUSK = [([(-260, -260), (1000, -260), (1000, 390), (-260, 390)], -1.0),
        (s9([(-200, -200), (420, -200), (375, 0), (335, 45), (288, 82), (276, 108), (300, 104), (342, 114), (356, 134), (330, 154), (240, 168), (100, 176), (0, 184), (-200, 190)]), 1.5),
        (s9([(300, 92), (380, 80), (460, 92), (400, 102), (330, 104)]), .5), (s9([(440, -60), (800, -100), (800, 70), (590, 62), (520, 30), (450, 14)]), 1.05), (s9([(480, 30), (560, 22), (580, 40), (500, 46)]), -.35),
        (s9([(352, 172), (400, 160), (470, 146), (560, 138), (800, 134), (800, 184), (560, 182), (430, 188)]), 1.35), (s9([(460, 108), (480, 106), (486, 114), (466, 118)]), .3), (s9([(500, 102), (520, 100), (524, 110), (504, 112)]), .3),
        (s9([(-200, 262), (0, 252), (70, 246), (140, 250), (185, 240), (235, 236), (285, 222), (335, 214), (400, 224), (480, 236), (800, 240), (800, 284), (430, 280), (300, 272), (150, 278), (-200, 280)]), 1.6),
        (s9([(205, 82), (213, 80), (214, 100), (208, 102)]), -.5)]


def place(lay, kind, seed):
    n = lay.shape[0]; S = SPOT[kind]; V = p.VIEWS[kind]; ss = 2; im = Image.new("F", ((W + 2 * PAD) * ss, (H + 2 * PAD) * ss), 0.)
    d = ImageDraw.Draw(im)
    for q, v in (DAY if kind == "day" else DUSK): d.polygon([((x + PAD) * ss, (y + PAD) * ss) for x, y in q], fill=float(v))
    im = nd.gaussian_filter(np.array(im), 4.0 * ss)
    a = np.radians(S["dir"]); y, x = np.mgrid[0:n, 0:n].astype(np.float64); wr = lambda t: (t + .5) % 1 - .5
    du, dv = wr((x + .5) / n - S["uv"][0]) * AKM * 1000, wr((y + .5) / n - S["uv"][1]) * AKM * 1000; R = np.random.default_rng(seed + 31)
    rr = np.hypot(du, dv) / 1000      # 邊緣不照直線走：越遠歪得越多（畫面上看起來一樣多），從高空看才不會是一條直邊
    for f, m, g in ((fld(R, .5, 3, 2.2, n=n), 90., .035), (fld(R, .15, .9, 1.8, n=n), 35., 0.), (fld(R, 2, 9, 2.6, n=n), 0., .085)): du = du + (m + 1000 * g * rr) * f; dv = dv + (m + 1000 * g * rr) * np.roll(f, n // 3, 0)
    E, N = du * np.sin(a) + dv * np.cos(a), du * np.cos(a) - dv * np.sin(a); F, Rt, U = p.axes(V); Z = S["ABaseM"] + .12 * S["AThickM"] - V["cam"][2]
    fz = E * F[0] + N * F[1] + Z * F[2]; f = H / 2 / np.tan(np.radians(V["vfov"] / 2)); ok = fz > 200; fz = np.maximum(fz, 200)
    X, Y = W / 2 + f * (E * Rt[0] + N * Rt[1]) / fz, H / 2 - f * (E * U[0] + N * U[1] + Z * U[2]) / fz; g = nd.map_coordinates(im, [np.clip((Y + PAD) * ss, 0, im.shape[0] - 1), np.clip((X + PAD) * ss, 0, im.shape[1] - 1)], order=1)
    r = np.hypot(E, N) / 1000; st = lambda t: t * t * (3 - 2 * t); c = lambda t: st(np.clip(t, 0, 1))
    w = ok * c((S["far"][1] - r) / (S["far"][1] - S["far"][0])) * c((X + 230) / 180) * c((W + 230 - X) / 180) * c((Y + 230) / 180)
    w = nd.gaussian_filter(w, 3, mode="wrap"); g = np.interp(g + S["grow"], [-1, -.3, .1, .5, 1.5], [S["void"], max(S["void"], -.5), .6, 1.05, 1.6])      # 薄的地方也要過得了門檻，邊緣才會慢慢變薄
    mid = lay - nd.gaussian_filter(lay, 1.6 * n / KM, mode="wrap")      # 原布局的中小起伏留著，畫的部分才不會光滑
    return ((1 - w) * lay + w * (g + S["rough"] * np.clip(mid, -1, 1))).astype(np.float32)


def painted(seed=3): l = layout(seed); return place(place(l, "day", seed), "dusk", seed)


if __name__ == "__main__":
    l = painted(int(sys.argv[2]) if len(sys.argv) > 2 else 3); np.save(sys.argv[1], l); Image.fromarray(np.uint8(np.clip((l + 3) / 4.5, 0, 1) * 255)).save(sys.argv[1][:-4] + ".png"); print(kit("day"), kit("dusk"))
