# -*- coding: utf-8 -*-
"""一組高空雲（12-24，導演：「高空也要有雲，才會有那個豐富與複雜感」）。四種各一張，合成 T_AzrHigh 的四個通道；
  格式同卷雲分布圖：4096×4096、64 km、四邊無縫、欄＝順風、值＝從正下方往上看的不透明度、空白是真的 0。
  R 羽毛卷雲：少數幾片，一根彎彎的主軸往旁邊長出細羽，外加幾條淡淡的長絲（參考 10 左上、13）
  G 薄幕：大片淡淡的白紗，只有寬而軟的濃淡，太陽和藍天透得過來（參考 01、14）
  B 細波紋：高空的小波紋，一小片一小片的魚鱗，大小不一、邊緣散掉
  A 濃片長帶：厚白的大片往下游拉開，邊緣撕成寬絲，片和片之間留大塊藍天（參考 18、02）
  用法：python make_high_set.py <輸出資料夾> [--n 4096] [--seed 5] [--only R,G,B,A]
  四個通道都在時一併寫出 T_AzrHigh.png（16 位元 RGBA，可直接匯入；要開 mip、線性、不壓成 sRGB）。數值全部【提案】"""
import sys, os, time, argparse
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cirrus_core import *
from make_cirrus_map import unit, sp, _strand


def wind(n, seed, bend=.35, eddy=.18, lo=2., hi=16.):
    """微彎的風：大尺度慢慢轉向，再加一點渦"""
    u, v = flow(n, seed, eddy, lo, hi, 2.4); t = bend * spec(n, seed + 1, 8, 50, 2.8); u = np.cos(t) + u; v = np.sin(t) + v; q = np.sqrt(u * u + v * v) + 1e-3
    return (u / q).astype(np.float32), (v / q).astype(np.float32)


def stir(F, n, seed, amp, lo, hi, T=30.):
    k = n / 2048.; X, Y = backmap(*[(a * k).astype(np.float32) for a in flow(n, seed, amp, lo, hi, 2.4)], T, 24); return samp(F, X, Y)


def pull(F, W, L):
    """往下游拖，頭也慢慢淡進來：只拖一邊的話，每條絲的頭會像用刀切齊"""
    F = trail(F.astype(np.float32), *W, L); F = trail(F, *W, L * .5); return trail(F, -W[0], -W[1], L * .35)


def out(t, sat=.9): return (sat * (1 - np.exp(-np.maximum(t - .008, 0) / sat))).astype(np.float32)


def patches(n, s):
    """濃片長帶"""
    k = n / 2048.; W = wind(n, s, .30, .16); W2 = wind(n, s + 5, .42, .34, 1.2, 9)
    M = stir(.9 * spec(n, s + 10, 5, 60, 2.6, 1.7) + .38 * spec(n, s + 11, 1.2, 12, 2.0, 1.5), n, s + 12, 1., 3, 30, 40.); L = np.exp(np.clip(.7 * spec(n, s + 13, 2, 24, 2.), -1.3, 1.4)) * k
    M = unit(trail(unit(M).astype(np.float32), *W, 26 * L)); wide = unit(pull(spec(n, s + 14, .35, 6, 1.9), W, 60 * L)); mid = unit(pull(np.exp(1.0 * spec(n, s + 15, .08, 2.4, 1.5)), W2, 40 * L)); fine = unit(pull(np.exp(1.2 * spec(n, s + 16, .025, .8, 1.)), W2, 40 * L))
    lump = stir(spec(n, s + 17, .10, 4., 1.9, 1.5), n, s + 18, .5, 1.5, 8, 10.)      # 片的內部是軟的團，不是絲
    e = ss(-.5, 1.3, spec(n, s + 19, 3, 24, 2.)); so = .28 + .5 * (1 - e)
    x = 1.7 * (M - .70) + (.35 + .5 * e) * wide + (.12 + .30 * e) * mid + .16 * e * fine + .26 * lump
    x = x - 1.6 * np.maximum(-.35 - M, 0); t = .34 * so * sp(x / so); t = t * ss(.12, .55, nd.gaussian_filter((x > 0).astype(np.float32), .7 * n / KM, mode='wrap'))      # 離大片太遠的零星亮屑壓掉
    return out(t * np.exp(.24 * lump + .16 * mid.clip(-2, 2.5) * e + .10 * fine.clip(-2, 3) * e + .2 * wide.clip(-2, 2) - .06), .95)


def veil(n, s):
    """薄幕"""
    k = n / 2048.; W = wind(n, s, .25, .12); L = np.exp(np.clip(.6 * spec(n, s + 13, 3, 30, 2.), -1.2, 1.2)) * k
    M = unit(trail(stir(spec(n, s + 10, 4, 70, 2.8, 1.5), n, s + 11, 1., 4, 34, 40.), *W, 60 * L)); wide = unit(pull(spec(n, s + 12, .6, 10, 2.1), W, 90 * L)); fib = unit(pull(np.exp(.9 * spec(n, s + 14, .06, 2.0, 1.5)), W, 80 * L)); soft = spec(n, s + 16, .3, 7, 2.2, 1.6)
    p = ss(-.3, 1.2, spec(n, s + 15, 3, 20, 2.2)); t = .13 * .7 * sp((M + .75 + .35 * wide) / .7) * np.exp(.34 * wide.clip(-2, 2) + (.04 + .20 * p) * fib.clip(-2, 2.5) + .16 * soft - .1)
    return out(t, .5)


def band(n, seed, lam, dl, ang, da):
    """只留一種波長、一個走向附近的雜訊：天然的波紋，會分叉、會斷，不是畫出來的正弦條紋。lam＝波長（km）"""
    m = min(n, 2048); w = np.fft.fft2(np.random.default_rng(seed).normal(size=(m, m)).astype(np.float32))
    if n > m: q = np.zeros((n, n), np.complex64); h = m // 2; w2 = np.fft.fftshift(w); a = n // 2 - h; q[a:a + m, a:a + m] = w2; w = np.fft.ifftshift(q)
    ky = np.fft.fftfreq(n, KM / n)[:, None]; kx = np.fft.fftfreq(n, KM / n)[None]; r = np.sqrt(kx * kx + ky * ky) + 1e-9; d = np.arctan2(ky, kx) - ang; d = np.arctan(np.tan(d))
    f = np.fft.ifft2(w * np.exp(-(np.log(r * lam) / dl) ** 2 - (d / da) ** 2)).real; return (f / f.std()).astype(np.float32)


def ripples(n, s):
    """細波紋：一小片一小片的魚鱗，大小不一，邊緣漸漸散掉；只有少數幾片裡面看得出排成波"""
    k = n / 2048.; z = spec(n, s + 12, 2.5, 14, 2.2); X, Y = backmap(*[(a * k).astype(np.float32) for a in flow(n, s + 9, .55, 1.2, 9, 2.2)], 30., 24); w3 = [ss(-1.1, -.3, -z), 0, ss(-1.1, -.3, z - .3)]; w3[1] = np.maximum(1 - w3[0] - w3[2], 0); q = sum(w3) + 1e-6
    # 魚鱗：沒有固定方向，三種大小在不同的地方出現；波：只留一點點，走向也散開
    G = sum(w * samp(band(n, s + 20 + i, l, .42, .5, 3.), X, Y) for i, (w, l) in enumerate(zip(w3, (.42, .70, 1.15)))) / q
    R = samp(band(n, s, .62, .34, .55, .42) * ss(-.2, .5, z) + band(n, s + 1, .95, .34, .10, .45) * ss(.2, -.5, z), X, Y); w = .75 * ss(.4, 1.6, spec(n, s + 10, 1.5, 9, 2.))
    x = (1 - .5 * w) * G + w * R + .40 * spec(n, s + 4, .10, .9, 1.4)
    big = spec(n, s + 5, 5, 45, 2.4, 1.3); M = stir(unit(.55 * big + .75 * spec(n, s + 6, 1.0, 6.5, 1.8, 1.5) + .30 * spec(n, s + 11, .25, 2, 1.7)), n, s + 7, .7, 3, 20, 30.)      # 很多小片，聚成幾群
    env = ss(.25, 1.9, M) ** 1.2; t = env * (.24 * .5 * sp((x + 1.1 * ss(.8, 2.4, M) - .35) / .5) + .02) * np.exp(.35 * spec(n, s + 8, .8, 7, 2.)); return out(t.astype(np.float32), .7)


def feathers(n, s, num=30):
    """羽毛卷雲"""
    r = np.random.default_rng(s); px = n / KM; O = np.zeros((n, n), np.float32); c = r.uniform(0, KM, (5, 2)); base = .22 * spec(n, s + 1, 8, 50, 2.8)
    for i in range(num):
        q = (c[r.integers(5)] + r.normal(size=2) * (7., 4.5)) % KM; S = float(np.clip(3.2 * np.exp(.55 * r.normal()), 1.4, 8.)); an = float(base[int(q[1] * px) % n, int(q[0] * px) % n]) + .15 * r.normal(); sg = r.choice([-1., 1.]); cu = sg * r.uniform(.12, .5); amp = r.uniform(.4, 1.)
        m = int(min(2 * S * 4.6 * px, n)); I = np.zeros((m, m), np.float32); K = int(60 * S ** .8); p1, p2, p3 = r.uniform(0, 6.28, 3)
        for j in range(K):
            f = r.beta(1.1, 1.5); x = (f - .5) * 3.0; y = cu * x * x + .05 * np.sin(5 * x + p1)      # 主軸
            clump = .55 + .45 * np.sin(9 * f + p2) * np.sin(23 * f + p3); hk = -sg * (.95 - .35 * f) + .14 * r.normal() + .15 * np.sin(6 * f + p3)
            _strand(I, x + .05 * r.normal(), y + .035 * r.normal(), np.cos(an), np.sin(an), hk + 2 * cu * x * .6, r.uniform(.7, 1.5), y, .0, float((1.5 * np.exp(.45 * r.normal())) * (.35 + .9 * np.sin(np.pi * min(f * .85 + .12, 1.)))), S, px, .018 * np.exp(.5 * r.normal()), .075, max(.05, clump) * np.exp(.55 * r.normal()), .06, p1 + f)
        I += .55 * nd.gaussian_filter(I, .05 * S * px) + .5 * nd.gaussian_filter(I, .16 * S * px); I *= amp / np.percentile(I[I > I.max() * .03], 97)
        y = (np.arange(m) - m // 2 + int(q[1] * px)) % n; x = (np.arange(m) - m // 2 + int(q[0] * px)) % n; O[np.ix_(y, x)] = np.maximum(O[np.ix_(y, x)], I) + .3 * np.minimum(O[np.ix_(y, x)], I)
    k = n / 2048.; O = stir(O, n, s + 2, .6, .6, 5, 12.); O = stir(O, n, s + 3, .16, .15, .7, 7.)
    # 幾條很長的淡絲：源頭很少，每條濃淡、長短都不同
    W = wind(n, s + 5, .32, .16, 2.5, 18); src = np.maximum(spec(n, s + 7, .08, 2.5, 1.5) - 2.2, 0) * ss(.9, 2.4, spec(n, s + 8, 2, 12, 2.2)) ** 1.5; L = np.exp(np.clip(.7 * spec(n, s + 9, 2, 20, 2.), -1.2, 1.3)) * 120 * k
    F = pull(src, W, L); F = stir(F, n, s + 6, .5, 1.5, 9, 14.); F = stir(F, n, s + 16, .12, .25, 1.6, 9.);      # 打散，才不會像飛機拉的線
    F = F / np.percentile(F, 99.3); F = np.minimum(F, 2.); h = nd.gaussian_filter(F, .35 * px, mode='wrap')
    t = .72 * O * np.exp(.18 * spec(n, s + 4, .3, 3, 1.8)) + .20 * h      # 長絲只留糊開的：清楚的細線貼近看像閃電或飛機拉的線
    return out(t, .8)


KINDS = dict(R=('羽毛卷雲', feathers, 0), G=('薄幕', veil, 100), B=('細波紋', ripples, 200), A=('濃片長帶', patches, 300))
if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('out'); p.add_argument('--n', type=int, default=4096); p.add_argument('--seed', type=int, default=5); p.add_argument('--only', default='R,G,B,A'); a = p.parse_args(); os.makedirs(a.out, exist_ok=True)
    for c in a.only.split(','):
        t0 = time.time(); name, fn, d = KINDS[c]; T = fn(a.n, a.seed * 1000 + d); T[T < .003] = 0; B = (1 - np.exp(-T)).astype(np.float32); np.save(os.path.join(a.out, 'high_%s.npy' % c), B)
        g = lambda x: abs(x).mean(); print('%s %s：%.0f 秒，空白 %.0f%%、平均 %.2f、最大 %.2f；無縫差（邊／內）橫 %.4f／%.4f、直 %.4f／%.4f' % (c, name, time.time() - t0, 100 * (B <= 0).mean(), B.mean(), B.max(), g(B[:, 0] - B[:, -1]), g(B[:, 1] - B[:, 0]), g(B[0] - B[-1]), g(B[1] - B[0])), flush=True)
        Image.fromarray((np.clip(B / .6, 0, 1) ** .8 * 255).astype(np.uint8)).resize((1024, 1024), 1).save(os.path.join(a.out, '俯視_%s_%s.jpg' % (c, name)), quality=90)
    have = [os.path.join(a.out, 'high_%s.npy' % c) for c in 'RGBA']
    if all(map(os.path.exists, have)):
        K = np.stack([np.load(f) for f in have], -1)
        if K.shape[0] == 4096: argv, sys.argv = sys.argv, sys.argv[:1]; sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')); import make_sky_kit as sk; sys.argv = argv; sk.png16(K, os.path.join(a.out, 'T_AzrHigh.png')); print('T_AzrHigh.png')
