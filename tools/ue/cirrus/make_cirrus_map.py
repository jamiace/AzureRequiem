# -*- coding: utf-8 -*-
"""卷雲分布圖（ue_雲資料規格.md 第 1 種，T_AzrSkyKit 的 B 通道）：4096×4096、64 km、四邊無縫、欄＝順風。
  做法：大片冰晶先被亂流拉扯，再沿著微彎的風往下游拖尾；粗細不同的絲「加」在大片的厚度上再收成薄紗，
  所以厚的地方是一整片白、絲只在變薄的邊緣露出來，而且有的地方完全沒有絲。
  值＝從正下方往上看的不透明度 B；換回光學厚度 τ＝−ln(1−B)，每公尺消光＝τ ÷ 雲厚。
  用法：python make_cirrus_map.py <輸出資料夾> [--n 4096] [--seed 77] [--cover 0.75] [--ref 參考18.jpg 參考02.jpg]"""
import sys, os, time, argparse
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cirrus_core import *
unit = lambda a: (a - a.mean()) / a.std()
sp = lambda x: np.log1p(np.exp(np.clip(x, -30, 30)))


def fields(n, seed, km=KM):
    k = n / 2048.      # 一格 31 m 時的長度
    fu, fv = flow(n, seed, .16, 7, 60, 2.8); U = 1 + .4 * fu      # 微彎的風：絲順同一股風，但不平行
    M = .8 * spec(n, seed + 1, 3, 60, 2.3, 1.5) + .5 * spec(n, seed + 2, 1.2, 10, 1.9, 1.4)
    X, Y = backmap(*[(a * k).astype(np.float32) for a in flow(n, seed + 3, 1., 2.5, 30, 2.5)], 45., 30); M = unit(samp(M, X, Y))
    Lr = np.exp(np.clip(.8 * spec(n, seed + 4, 1.5, 20, 2.0), -1.5, 1.8)) * k      # 拖尾有長有短
    M = unit(trail(M, U, fv, 18 * Lr)); g = .10 * spec(n, seed + 12, 4, 30, 2.4)
    # 順風方向平順、橫風方向銳利。幾組絲的走向差 3～6 度，互相交錯；全部同一個方向就會像動態模糊
    def two(a, L, dv=0.): v = (fv + dv).astype(np.float32); return unit(trail(trail(a.astype(np.float32), U, v, L), U, v, L * .45))
    wide = two(spec(n, seed + 5, .30, 4, 1.4), 70 * Lr); mid = two(np.exp(1.1 * spec(n, seed + 6, .07, 1.4, 1.0)), 75 * Lr, .11 + g)
    f1 = two(np.exp(1.3 * spec(n, seed + 7, .022, .40, .5)), 80 * Lr, -.09 + g); f2 = two(np.exp(1.6 * spec(n, seed + 13, .022, .30, .4)), 50 * Lr, .05 - g)
    tuft = two(spec(n, seed + 8, .15, 1.6, 1.5), 14 * Lr)
    a, b = flow(n, seed + 9, 1., 3, 14, 2.5); yy, xx = np.mgrid[0:n, 0:n].astype(np.float32); s = n / (km * 1000); X, Y = xx + s * 220 * a, yy + s * 110 * b      # 幾公里大的亂流把絲推彎一點
    w = lambda f: samp(f, X, Y)
    return dict(M=w(M), wide=w(wide), mid=w(mid), fine=w(unit(np.maximum(f1, .9 * f2))), tuft=w(tuft), A=ss(-.8, 1.4, spec(n, seed + 11, 2, 18, 2.0)))


def combine(f, cut=.75, big=2.2, w=.45, m=.45, fi=.40, tu=.1, soft=(.15, .7), gain=.17, sat=.8, mod=(.3, .3, .25), veil=.015):
    """cut 越大雲越少、big 越大厚薄越分明、soft＝（最清楚、最化開）的邊緣、w／m／fi＝粗、中、細絲、gain＝濃度、A＝哪裡絲多哪裡絲少"""
    e = .2 + .8 * f['A']; so = soft[0] + (soft[1] - soft[0]) * ss(-.8, 1.2, .6 * (1 - f['A']) - f['wide'])      # 同一片雲有的邊銳利、有的邊化開
    s = big * (f['M'] - cut) + e * (w * f['wide'] + m * f['mid'] + fi * f['fine']) + tu * f['tuft']
    t = gain * so * sp(s / so) + veil * sp((f['M'] - cut + 1.0) / .5)
    t = t * np.exp(mod[0] * f['wide'].clip(-2.5, 2.5) + mod[1] * f['mid'].clip(-2, 3) + mod[2] * f['fine'].clip(-2, 3.5) - .12)      # 厚的地方裡面也有順風的濃淡
    return (sat * (1 - np.exp(-np.maximum(t - .012, 0) / sat))).astype(np.float32)      # 空白的地方是真的 0


thick = lambda T: (45 + 80 * np.clip(T / .4, 0, 1)).astype(np.float32)      # 半厚（m）：太厚的話斜看會把細絲抹掉


if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('out'); p.add_argument('--n', type=int, default=4096); p.add_argument('--seed', type=int, default=77); p.add_argument('--cover', type=float, default=.75); p.add_argument('--ref', nargs=2); p.add_argument('--set', default='', help='改 combine 的參數，例如 w=.5,soft=.7'); a = p.parse_args()
    os.makedirs(a.out, exist_ok=True); t = time.time(); f = fields(a.n, a.seed); T = combine(f, **{'cut': a.cover, **eval('dict(%s)' % a.set)}); H = np.zeros_like(T); B = 1 - np.exp(-T)
    np.save(os.path.join(a.out, 'cirrus_B_s%d.npy' % a.seed), B.astype(np.float32)); print('分布圖 %.0f 秒；空白 %.0f%%、最大 %.2f；無縫差（邊／內）%.4f／%.4f' % (time.time() - t, 100 * (B <= 0).mean(), B.max(), abs(B[:, 0] - B[:, -1]).mean(), abs(B[:, 1] - B[:, 0]).mean()), flush=True)
    Image.fromarray((np.clip(B / .55, 0, 1) * 255).astype(np.uint8)).resize((1024, 1024), 1).save(os.path.join(a.out, '俯視_s%d.jpg' % a.seed), quality=90)
    if a.ref:
        import cirrus_core as cc; cc.VIEWS.update({'18': ((0., 0., 8000.), 0., 17.3, 27.5, 12000., 900, 690), '02': ((0., 0., 120.), 0., 13.5, 26., 9800., 900, 375)})
        r18 = Image.open(a.ref[0]).convert('RGB').crop((0, 0, 3000, 2300)); r02 = Image.open(a.ref[1]).convert('RGB').crop((0, 0, 480, 200)); q = a.n // 2048; T2, H2 = T[::q, ::q].copy(), H[::q, ::q].copy()
        W = Image.new('RGB', (1810, 1075), 'white'); W.paste(r18.resize((900, 690), 3), (0, 0)); W.paste(r02.resize((900, 375), 3), (0, 700))
        for v, r, y in (('18', r18, 0), ('02', r02, 700)):
            s, o = find_view(T2, H2, thick(T2), v, r, n=160); W.paste(Image.fromarray(shots(T, H, thick(T), off=o, views=(v,), S=170, zmax=130., shear=.15)[0]), (910, y))
        W.save(os.path.join(a.out, '並排_s%d.jpg' % a.seed), quality=94)
    print('%.0f 秒' % (time.time() - t))
