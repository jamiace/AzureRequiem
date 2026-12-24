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
    Lr = np.exp(.7 * spec(n, seed + 4, 3, 25, 2.4)) * k      # 拖尾有長有短
    M = unit(trail(M, U, fv, 25 * Lr))
    two = lambda a, L: unit(trail(trail(a, U, fv, L), U, fv, L * .7))      # 收集兩次：上游端也是慢慢出現，不會有一顆顆的頭
    wide = two(spec(n, seed + 5, .35, 4, 1.4), 60 * Lr); fine = two(spec(n, seed + 6, .06, 1.2, .9), 34 * Lr)
    tuft = two(np.exp(1.2 * spec(n, seed + 7, .3, 3, 1.4)), 22 * Lr)
    return dict(M=M, wide=wide, fine=fine, tuft=tuft, A=ss(-.8, 1.6, spec(n, seed + 8, 3, 25, 2.2)), H=110 * spec(n, seed + 9, 6, 40, 2.6))


def combine(f, cut=.75, soft=.55, w=.42, fi=.45, tu=.15, gain=.19, veil=.02, sat=.8, big=1.45):
    """cut 越大雲越少、soft 越大邊緣越長、w／fi／tu＝粗絲／細絲／小團、gain＝濃度、A＝哪裡有絲哪裡沒有"""
    e = .4 + .6 * f['A']; s = big * (f['M'] - cut) + e * (w * f['wide'] + tu * f['tuft'] + fi * f['fine'])
    t = gain * soft * sp(s / soft) + veil * sp((f['M'] - cut + 1.0) / .5)
    t = t * np.exp(e * (.34 * f['wide'] + .22 * f['fine']) - .06)      # 厚的地方裡面也有順風的濃淡，不是一塊白板
    return (sat * (1 - np.exp(-np.maximum(t - .012, 0) / sat))).astype(np.float32)      # 空白的地方是真的 0


thick = lambda T: (90 + 140 * np.clip(T / .4, 0, 1)).astype(np.float32)

if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('out'); p.add_argument('--n', type=int, default=4096); p.add_argument('--seed', type=int, default=77); p.add_argument('--cover', type=float, default=.75); p.add_argument('--ref', nargs=2); p.add_argument('--set', default='', help='改 combine 的參數，例如 w=.5,soft=.7'); a = p.parse_args()
    os.makedirs(a.out, exist_ok=True); t = time.time(); f = fields(a.n, a.seed); T = combine(f, **{'cut': a.cover, **eval('dict(%s)' % a.set)}); H = f['H'].astype(np.float32); B = 1 - np.exp(-T)
    np.save(os.path.join(a.out, 'cirrus_B_s%d.npy' % a.seed), B.astype(np.float32)); print('分布圖 %.0f 秒；空白 %.0f%%、最大 %.2f；無縫差（邊／內）%.4f／%.4f' % (time.time() - t, 100 * (B <= 0).mean(), B.max(), abs(B[:, 0] - B[:, -1]).mean(), abs(B[:, 1] - B[:, 0]).mean()), flush=True)
    Image.fromarray((np.clip(B / .55, 0, 1) * 255).astype(np.uint8)).resize((1024, 1024), 1).save(os.path.join(a.out, '俯視_s%d.jpg' % a.seed), quality=90)
    if a.ref:
        r18 = Image.open(a.ref[0]).convert('RGB').crop((0, 0, 3000, 2875)); r02 = Image.open(a.ref[1]).convert('RGB').crop((0, 0, 480, 200)); T2 = T[::a.n // 2048, ::a.n // 2048].copy(); H2 = H[::a.n // 2048, ::a.n // 2048].copy()
        W = Image.new('RGB', (1470, 1130), 'white'); W.paste(r18.resize((720, 690), 3), (0, 0)); W.paste(r02.resize((720, 300), 3), (0, 700))
        for v, r, q in (('18', r18, (740, 0)), ('02', r02, (740, 700))):
            s, o = find_view(T2, H2, thick(T2), v, r); print(v, '%.2f' % s, flush=True); W.paste(Image.fromarray(shots(T, H, thick(T), off=o, views=(v,), S=150, zmax=600.)[0]).resize((720, 690 if v == '18' else 427), 3), q)
        W.save(os.path.join(a.out, '並排_s%d.jpg' % a.seed), quality=93)
    print('%.0f 秒' % (time.time() - t))
