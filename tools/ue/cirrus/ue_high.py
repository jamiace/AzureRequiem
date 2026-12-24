# -*- coding: utf-8 -*-
"""高空雲疊在 Unreal 實拍上看：照搬 AzrSkyKit.ush 的 AzrKit_HiExt（含鏡頭離雲層近時的柔化、四格併圖後只剩 2048 的解析度），
  400 ft 用導演認可的基準 05 當底（低雲留在前面），30,000 ft 和 14,000 ft 用實拍的天空顏色。先確認重現得出實拍的毛病，再拿來判斷新圖。
  用法：render(tiles, layers, view, soft_fix=False) → uint8 圖；tiles＝[羽毛, 薄幕, 波紋, 長帶] 各 n×n 的 0～1"""
import os, sys, functools
import numpy as np
from PIL import Image
from scipy import ndimage as nd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from high_preview import pyr, tap
R = '/mnt/project-files/Azure_Requiem/'
GAIN = 2.6      # 引擎裡的薄雲比照算式算的濃（ROG 12-25 比對截圖量到：不透明度 a 要換成 1−(1−a)^2.6）
ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
F = .3048
#            位置（東, 北, 高 m）、方位、仰角、直向視角、底圖
VIEWS = {'400ft': ((32808 * F, -98425 * F, 122.), 335., 17., 50., R + 'ue_基準圖_導演認可/基準_平常白天05_1612_0400ft_r18.png'),
         '30000ft': ((32808 * F, -98425 * F, 9144.), 335., 2., 50., R + 'ue_cloud_out/_實拍_r19_最新/1612_30000ft_白天05_羽毛卷雲_低雲像爆米花.png'),
         '14000ft': ((32808 * F, -98425 * F, 4267.), 335., 8., 50., None),
         '14000ft_330': ((10790 * F, -40250 * F, 4267.), 330., -8., 50., None), '14000ft_250': ((10790 * F, -40250 * F, 4267.), 250., -8., 50., None),
         '抬頭': ((32808 * F, -98425 * F, 3048.), 200., 40., 60., None)}


@functools.lru_cache(None)
def rough():
    a = np.load(R + 'ue_cloud_out/連片層積雲/分布圖_連片層積雲_4096.npy').astype(np.float32); a = a if a.ndim == 2 else a[..., 0]; return pyr(a / max(a.max(), 1e-6))


def rays(yaw, pitch, vf, w, h):
    y, p = np.radians(yaw), np.radians(pitch); f = np.array([np.sin(y) * np.cos(p), np.cos(y) * np.cos(p), np.sin(p)]); r = np.array([np.cos(y), -np.sin(y), 0]); u = np.cross(r, f); k = h / 2 / np.tan(np.radians(vf / 2)); yy, xx = np.mgrid[0:h, 0:w]
    d = f + ((xx + .5 - w / 2) / k)[..., None] * r + ((h / 2 - yy - .5) / k)[..., None] * u; return d / np.linalg.norm(d, axis=-1, keepdims=True)


def tau(P, L, cam, d, soft_fix=False, texel=2048.):
    """一層高空雲沿視線的光學厚度。L＝(Kind,Amt,Veil,BaseM,Km,Dir,OffE,OffN,Mask,Soft,Rat)。soft_fix＝不做「鏡頭離雲層近就換成糊圖」"""
    kind, amt, veil, base, km, dr, oe, on, mask, soft, rat = L; zs = base + 250.; up = abs(zs - cam[2]); s, c = np.sin(np.radians(dr)), np.cos(np.radians(dr)); dz = np.where(abs(d[..., 2]) < 1e-5, 1e-5, d[..., 2]); t = (zs - cam[2]) / dz; ok = t > 0; t = np.where(ok, np.minimum(t, 4e5), 4e5)
    X, Y = d[..., 0] * t, d[..., 1] * t; g = np.hypot(X, Y)
    def uv(x, y): x, y = x + cam[0] - oe * 1000, y + cam[1] - on * 1000; return ((x * s + y * c) / (km * 1000) + .5) * rat, (x * c - y * s) / (km * 1000) + .5
    u, v = uv(X, Y); fade = 1 - ss(45000., 130000., g)
    if mask > 0: rl = tap(rough(), u * .61 + .19, v * .61 + .19, np.full_like(u, 7.5)); fade = fade * (1 + mask * (ss(.42, .72, rl) - 1))
    vz = np.maximum(abs(d[..., 2]), .05); l = np.maximum(np.log2(np.maximum(t * .0009 / (km * 1000 / texel), 1e-3)), 0); foot = np.minimum(.0011 * g * g / max(up, 300.), .12 * g); w = 0
    for i in (-1, 0, 1): k = np.where(foot < 20, 0, i * foot * .7 / np.maximum(g, 1)); a, b = uv(X * (1 + k), Y * (1 + k)); w = w + (tap(P[int(kind)], a, b, l) + (veil * tap(P[1], a, b, l) if veil else 0)) / 3
    w = -np.log(1 - np.minimum(w, .95)); nb = np.zeros_like(w) if soft_fix else (1 - ss(2800., 4500., up)) * ss(.20, .45, vz); so = np.maximum(soft, .6 * nb)
    if so.max() > 0:
        lb = np.maximum(l + .8, 3.3); k = tap(P[int(kind)], u, v, lb) + (veil * tap(P[1], u, v, lb) if veil else 0); k = -np.log(1 - np.minimum(k, .95)); lp = tap(rough(), v * 5.3 + .13, u * 5.3 + .13, np.maximum(l + 3.5, 4.6)) - .5
        q = ss(.02, .10, k); w = w + so * ((w + (k - w) * q) * np.exp(1.1 * lp * (1 - .7 * nb)) - w); w = w * (1 + nb * (ss(.03, .24, w) - 1))
    return np.where(ok, .7 * w * ss(.002, .015, w) * amt * fade * vz ** -.35, 0)


@functools.lru_cache(None)
def base(view, w):
    """底圖（線性光）和「天空看得到多少」的遮罩"""
    cam, yaw, pitch, vf, fn = VIEWS[view]; h = w * 9 // 16; d = rays(yaw, pitch, vf, w, h); e = np.degrees(np.arcsin(np.clip(d[..., 2], -1, 1)))
    if view == '400ft':
        I = np.asarray(Image.open(fn).convert('RGB').resize((w, h), 1), np.float32) / 255; sat = (I[..., 2] - I[..., 0]); want = np.interp(e, [0, 5, 14, 30, 45], [.16, .30, .55, .72, .72])      # 藍天的 B−R；低雲越白越小
        sky = ss(.35, .95, sat / want) * ss(1., 4., e); return d, I ** 2.2, sky[..., None]
    c = np.array([[0, 190, 212, 230], [3, 140, 185, 226], [8, 70, 135, 208], [15, 24, 88, 176], [28, 6, 48, 130], [60, 2, 22, 78]], np.float32); I = np.stack([np.interp(e, c[:, 0], c[:, i]) for i in (1, 2, 3)], -1) / 255; I[e < 0] = (.05, .28, .55)
    return d, (I ** 2.2).astype(np.float32), (e > .2).astype(np.float32)[..., None]


def render(tiles, layers, view, soft_fix=False, w=960, sun=(253., 28.), P=None):
    P = P or [pyr(np.asarray(t, np.float32)) for t in tiles]; d, I, sky = base(view, w); cam = VIEWS[view][0]; az, el = np.radians(sun); S = np.array([np.sin(az) * np.cos(el), np.cos(az) * np.cos(el), np.sin(el)]); mu = d @ S; o = I
    for L in sorted(layers, key=lambda q: -abs(q[3] - cam[2])):
        if L[1] <= 0: continue
        t = GAIN * tau(P, L, cam, d, soft_fix, P[0][0].shape[0]); a = (1 - np.exp(-t))[..., None] * sky; k = (.80 + .20 * np.exp(-1.2 * t) + .12 * np.clip(mu, 0, 1) ** 4)[..., None]; o = o * (1 - a) + a * np.array([.80, .84, .92]) * k
    return np.uint8(np.clip(o, 0, 1) ** (1 / 2.2) * 255)


NOW = [(0, .5, 0, 11600, 96, 262, 33, 34, .35, 0, 2.2)]      # AZR_KIT_HI 第 11 組
if __name__ == '__main__':      # python ue_high.py <高空雲資料夾> <輸出.jpg>：照現在的參數畫，和實拍比
    src, out = sys.argv[1:3]; half = lambda a: a.reshape(a.shape[0] // 2, 2, -1, 2).mean((1, 3)); T = [half(np.load(os.path.join(src, 'high_%s.npy' % c))) for c in 'RGBA']; P = [pyr(t) for t in T]; rows = []
    for r in ([(0, .7, 0, 11600, 96, 300, 21, 41, .35, .8, 2.2)], [(0, .36, 0, 11600, 96, 262, 38, 34, .35, 0, 2.2)], NOW): rows.append(np.hstack([render(T, r, v, w=640, P=P) for v in ('400ft', '30000ft')]))
    Image.fromarray(np.vstack(rows)).save(out, quality=92)
