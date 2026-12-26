"""有風浪的海面平均反射幾成天光：Cox-Munk 浪面斜率＋菲涅耳，跟 AzrOceanV2.ush（k49 那段）的平均值並列。
用法：python3 -I rough_sea_reflect.py   （幾秒）。沒算水裡透出來的光，也沒算浪與浪之間再反射一次。"""
import numpy as np

r = np.random.default_rng(1)
N = 400000


def fresnel(c):
    c = np.clip(c, 0, 1)
    t = np.sqrt(1 - (1 - c * c) / 1.34 ** 2)
    return .5 * (((c - 1.34 * t) / (c + 1.34 * t)) ** 2 + ((1.34 * c - t) / (1.34 * c + t)) ** 2)


def rough(deg, wind):
    s = np.sqrt((.003 + .00512 * wind) / 2)
    sx, sy = r.normal(0, s, (2, N))
    e = np.radians(deg)
    d = np.maximum(np.sin(e) - sx * np.cos(e), 0)      # 看得到的浪面，依投影面積加權
    return (d * fresnel(d / np.sqrt(1 + sx ** 2 + sy ** 2))).sum() / d.sum()


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def shader(deg):
    """照抄著色器：橫紋強弱 wv 當成標準常態，看不出來的細浪 unres 取 .3，遠海比例取 .45"""
    wv = r.normal(0, 1, N)
    t = np.tan(np.radians(deg))
    nr, fr = ss(0, .2, t), ss(0, .14, t)
    x, e0 = t - wv * (.01 + .05 * nr), .01 + .05 * nr
    g = .5 * (x + np.sqrt(x * x + e0 * e0))
    f = (1 - np.clip(g / np.sqrt(1 + g * g) + .25 * np.sqrt(.3) * (1 - .8 * nr), 0, 1)) ** 5
    dk = 1 + (ss(-.95 + .3 * nr, .95 + .1 * nr, wv) - 1) * (.38 + .605 * nr)
    cm = 1 + (1.35 + 1.25 * ss(.15, .6, t) - 1) * nr
    return (((.45 + (.95 * f - .45) * fr) * dk + .02 * nr * (1 - dk)) * cm).mean()


print('俯角  風 5     8      12 m/s   著色器')
for deg in (3, 5, 10, 15, 20, 27, 35, 45, 60):
    print(f'{deg:3d}  ' + '  '.join(f'{rough(deg, w):.3f}' for w in (5, 8, 12)) + f'    {shader(deg):.3f}')
