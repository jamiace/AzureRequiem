# -*- coding: utf-8 -*-
"""高空雲小樣：下面的層積雲照 stratocu/sc_preview.py（AzrSkyKit.ush 的形狀），天空與雲的顏色用 sky_lab/recipes 的預測值，上面疊 high_table.json 的兩層高空雲。
  只用來看大塊位置、疏密、上方空不空；不是 Unreal 畫面。
  用法：python high_preview.py <高空雲資料夾> <層積雲分布圖.npy> <輸出資料夾> [--sky 代號,…] [--w 640]"""
import os, sys, json, glob, argparse
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as nd
H = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [H, os.path.join(H, '..', 'stratocu')]
import sc_preview as sp
lin = lambda c: (np.asarray(c, np.float64) / 255) ** 2.2
VIEWS = [('1,000 ft 抬頭 22°', 305., 22., 62.), ('10,000 ft 抬頭 8°', 3048., 8., 55.), ('30,000 ft 平視', 9144., 3., 55.), ('30,000 ft 抬頭 30°', 9144., 30., 60.)]


def pyr(B):
    o = [B.astype(np.float32)]
    while o[-1].shape[0] > 32: b = o[-1]; o.append(b.reshape(b.shape[0] // 2, 2, -1, 2).mean((1, 3)))
    return o


def tap(P, u, v, l):
    l = np.clip(l, 0, len(P) - 1.001); r = np.zeros_like(u)
    for k in range(len(P)):
        w = np.clip(1 - abs(l - k), 0, 1); m = w > 0
        if m.any(): n = P[k].shape[0]; r[m] += w[m] * nd.map_coordinates(P[k], [v[m] % 1 * n - .5, u[m] % 1 * n - .5], order=1, mode='grid-wrap')
    return r


def high(maps, L, cam, d):
    """AzrCirrus.ush 的 AzrHigh_Sheet：一張薄片，用視線穿過的那一點取圖；斜看時沿著視線多取幾點平均"""
    P = maps[L['Kind']]
    dz = L['BaseM'] + 250 - cam[2]; t = np.where(d[..., 2] * dz > 1e-9, dz / np.where(abs(d[..., 2]) < 1e-6, 1e-6, d[..., 2]), 1e9); hx, hy = d[..., 0] * t, d[..., 1] * t; g = np.minimum(np.hypot(hx, hy), 4e5); e = np.stack([d[..., 0], d[..., 1]], -1) / np.maximum(np.hypot(d[..., 0], d[..., 1]), 1e-6)[..., None]
    a = np.radians(L['Dir']); s, c = np.sin(a), np.cos(a); lod = np.log2(np.maximum(np.minimum(t, 4e5) * .0009 / (L['Km'] * 1000 / P[0].shape[0]), 1e-3)); foot = np.minimum(.0011 * g * g / max(abs(dz), 300.), .12 * g); w = 0
    for i in range(5):
        k = g + foot * (i - 2) * .4; x, y = cam[0] + e[..., 0] * k - L['OffE'] * 1000, cam[1] + e[..., 1] * k - L['OffN'] * 1000; uv = (x * s + y * c) / (L['Km'] * 1000) + .5, (x * c - y * s) / (L['Km'] * 1000) + .5, lod; w = w + .2 * (tap(maps[L['Kind']], *uv) + (L['Veil'] * tap(maps[1], *uv) if L['Veil'] > 0 else 0))
    tau = -np.log(1 - np.minimum(w, .98)) * L['Amt'] * np.minimum(1 / np.maximum(abs(d[..., 2]), .05), 20.) ** .35      # 斜看略濃一點，但不照實際路徑長度（那樣遠處會一片死白）
    return (1 - np.exp(-tau)) * (1 - np.clip((g - 7e4) / 8e4, 0, 1) ** 2 * (3 - 2 * np.clip((g - 7e4) / 8e4, 0, 1))) * (t < 1e8)


def picture(key, R, hi, maps, low, V, el, w, h, on=True):
    name, z, pitch, vf = V; day = R['SunElevationDeg'] > 12; saz = 253. if day else 267.; yaw = 335. if day else 281.; P = R['predicted_srgb']; F, Rr, U = sp.axes(dict(yaw=yaw, pitch=pitch)); f = h / 2 / np.tan(np.radians(vf / 2)); yy, xx = np.mgrid[0:h, 0:w]
    d = F + ((xx + .5 - w / 2) / f)[..., None] * Rr + ((h / 2 - yy - .5) / f)[..., None] * U; d /= np.linalg.norm(d, axis=-1, keepdims=True); az, e0 = np.radians(saz), np.radians(R['SunElevationDeg']); S = np.array([np.sin(az) * np.cos(e0), np.cos(az) * np.cos(e0), np.sin(e0)]); mu = d @ S
    e = np.degrees(np.arcsin(np.clip(d[..., 2], 0, 1))); K = [0, 5, 14, 30, 70]; im = np.stack([np.interp(e, K, lin([P[k] for k in ('hor', 'low', 'mid', 'up', 'zen')])[:, i]) for i in range(3)], -1); fd = (.5 + .5 * mu)[..., None]
    g = np.exp((mu - 1) * 25)[..., None] * .6; im = im * (1 - g) + lin(P['sun']) * g
    CT = R.get('CloudTint', {}).get('Layers', {}).get('high'); T = CT['predicted_srgb'] if CT else dict(lit=(248, 250, 253), shade=np.array(P['up']) * .35 + 150) if day and not key.startswith('night') else dict(lit=P['lit'], shade=P['shade']); cam = np.array([10000. if day else 3289., -30000. if day else -12268., z])
    if on:
        for L in sorted(hi, key=lambda q: -abs(q['BaseM'] - z)):
            if L['Amt'] <= 0: continue
            a = high(maps, L, cam, d)[..., None]; k = np.clip(1.15 - .55 * a / .5, .35, 1) * (.65 + .35 * fd ** 2); c = lin(T['shade']) * (1 - k) + lin(T['lit']) * k; im = im * (1 - a) + c * a
    o = low; a = o[..., 3:4]; k = np.clip(o[..., 0:1] / np.maximum(np.percentile(o[..., 0], 97), 1e-6), 0, 1) ** .8; q = R.get('CloudTint', {}).get('Layers', {}).get('low'); Q = q['predicted_srgb'] if q else dict(lit=P['lit'], shade=P['shade'])
    sea = lin(P['sea']) if z > 1500 else lin(P['sea_near']) * .5 + lin(P['sea']) * .5; dn = np.exp(np.minimum(d[..., 2:3], 0) * 14); im = np.where(d[..., 2:3] < 0, sea * (1 - dn) + lin(P['hor']) * dn, im); tr = np.exp(-o[..., 4:5] / 65000.)
    return np.uint8(np.clip(im * (1 - a) + a * ((lin(Q['shade']) * (1 - k) + lin(Q['lit']) * k) * tr + lin(P['hor']) * (1 - tr)), 0, 1) ** (1 / 2.2) * 255)


def empty(maps, layers, z, n=400, seed=1):
    """隨機換位置和方位，仰角 10～60 度那一塊天空：平均遮多少、有多少地方幾乎是空的（遮不到 4%）"""
    r = np.random.default_rng(seed); az = r.uniform(0, 2 * np.pi, (n, 1)) + np.radians(np.linspace(-35, 35, 9)); o = []
    for e in np.radians((10, 18, 28, 40, 55)):
        d = np.stack([np.sin(az) * np.cos(e), np.cos(az) * np.cos(e), np.full_like(az, np.sin(e))], -1); tr = 1.; p = np.random.default_rng(seed + 1).uniform(-9e4, 9e4, (2, n, 1))
        for L in layers:
            if L['BaseM'] > z: tr = tr * (1 - high(maps, L, [p[0], p[1], z], d))
        o.append(1 - tr)
    m = np.stack(o).mean((0, 2)); return m.mean(), (m < .04).mean()


if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('maps'); p.add_argument('kit'); p.add_argument('out'); p.add_argument('--sky', default=''); p.add_argument('--w', type=int, default=640); a = p.parse_args(); os.makedirs(a.out, exist_ok=True); w, h = a.w, a.w * 9 // 16
    tab = json.load(open(os.path.join(H, 'high_table.json'), encoding='utf-8'))['skies']; maps = [pyr(np.load(os.path.join(a.maps, 'high_%s.npy' % c))) for c in 'RGBA']; font = ImageFont.truetype(sorted(glob.glob('/usr/share/fonts/**/*CJK*Regular*', recursive=True) + glob.glob('/usr/share/fonts/**/wqy*', recursive=True) + glob.glob('/usr/share/fonts/**/*.ttf', recursive=True))[0], w // 34)
    low = {}; Pm = None
    for kind in ('day', 'dusk'):
        for i, V in enumerate(VIEWS):
            fn = os.path.join(a.out, 'low_%s_%d_%d.npy' % (kind, i, w))
            if not os.path.exists(fn):
                if Pm is None: Pm = sp.prep(np.load(a.kit)); tex = sp.textures()
                keep = {}; m0 = sp.march; sp.march = lambda *q: keep.setdefault('o', m0(*q)); sp.VIEWS[kind]['vfov'] = V[3]; sp.render(Pm, kind, pos=(*sp.VIEWS[kind]['cam'][:2], V[1]), pitch=V[2], w=w, h=h, tex=tex, gn=256, step=60.); sp.march = m0; np.save(fn, keep['o'])
            low[kind, i] = np.load(fn)
    for key in (a.sky.split(',') if a.sky else tab):
        print(key, '　'.join('%s ft 往上看：平均遮 %.0f%%、%.0f%% 的地方幾乎空' % (f, 100 * m, 100 * q) for f, (m, q) in ((f, empty(maps, tab[key]['layers'], f / 3.28084)) for f in (1000, 30000))), flush=True)
        R = json.load(open(os.path.join(H, '..', 'sky_lab', 'recipes', key + '.json'), encoding='utf-8')); kind = 'day' if R['SunElevationDeg'] > 12 else 'dusk'; G = Image.new('RGB', (w * 4 + 12, h * 2 + 4))
        for i, V in enumerate(VIEWS):
            for j, on in enumerate((False, True)):
                I = Image.fromarray(picture(key, R, tab[key]['layers'], maps, low[kind, i], V, 0, w, h, on)); ImageDraw.Draw(I).text((8, 6), ('%s｜%s｜%s' % (R['name'], V[0], '加高空雲' if on else '沒有高空雲')), font=font, fill='white', stroke_width=2, stroke_fill='black'); G.paste(I, (i * (w + 4), j * (h + 4)))
        G.save(os.path.join(a.out, key + '.jpg'), quality=92)
