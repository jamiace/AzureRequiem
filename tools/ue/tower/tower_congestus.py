# -*- coding: utf-8 -*-
"""單獨的濃積雲塔（沒有鐵砧），照參考圖 16 的大塊擺：左上一座最大的隆起、往左一階一階降、右側肩膀、前面一道矮的。
  盒子 16×16×9 km，每格 31.25 m（512×512×288）。python tower_congestus.py <輸出資料夾> [種子]"""
import numpy as np, sys, os, time
import tower_sculpt as S, tower_render as R
DX, SH = 31.25, (288, 512, 512)
BIG = [(8000, 8800, 1800, 2900, 1.), (8000, 8700, 3500, 2500, 1.), (7700, 8500, 5000, 2050, 1.), (7400, 8300, 6200, 1600, 1.), (6700, 8100, 6700, 1050, 1.), (8200, 8300, 6900, 950, 1.),
       (9700, 8300, 3500, 1900, 1.), (9900, 8200, 4900, 1300, 1.), (10100, 8200, 5700, 800, 1.), (5800, 8000, 2400, 2000, 1.), (5300, 7800, 3500, 1300, 1.), (5000, 7700, 4250, 800, 1.),
       (3900, 7700, 1600, 1400, 1.), (11600, 8500, 1900, 1700, 1.), (12100, 8400, 2800, 1000, 1.), (7300, 6500, 1800, 1900, 1.), (7800, 6400, 2900, 1200, 1.), (9700, 6300, 1500, 1600, 1.), (5300, 6200, 1400, 1400, 1.)]
LV = ((2100., 620., .7), (900., 400., .7), (320., 180., .65), (125., 84., .5))
CAM = ((8300, -10000, 4300), (7900, 8000, 4300), 27)


def build(seed=5): return S.clean(S.build(DX, SH[1], SH[0], seed, BIG, lv=LV, keep=S.KEEP))


if __name__ == '__main__':
    out = sys.argv[1]; os.makedirs(out, exist_ok=True); t = time.time(); seed = int(sys.argv[2]) if len(sys.argv) > 2 else 5
    F = build(seed); F[:, :2] = F[:, -2:] = -900; F[:, :, :2] = F[:, :, -2:] = -900; F[-2:] = -900; np.save(out + '/congestus_F.npy', F); print('雲形 %.0f 秒' % (time.time() - t), flush=True)
    z = np.arange(SH[0], dtype=np.float32)[:, None, None] * DX; I = S.softbase(z, 1000.) * np.ones(SH, np.float32); d = np.clip(F / (48 + 252 * I), 0, 1); np.save(out + '/congestus_density_512x512x288_f16.npy', (d * d).astype(np.float16))
    a, P = R.shoot(F, DX, DX, (0, 0, 0), *CAM, 480, 640, '16', .5, None, .05, 40., I); R.Image.fromarray(a).save(out + '/congestus_16.png'); b, _ = R.shoot(F, DX, DX, (0, 0, 0), (8000, -16000, 300), (8000, 8000, 3300), 26, 740, 492, '04', .5, None, .05, 40., I); R.Image.fromarray(b).save(out + '/congestus_04.png')
    D = '/mnt/project-files/ue_cloud_refs/導演_1224/'      # 有參考圖才做並排
    for n, i, h, o in (('16_近看_濃積雲塔.jpg', a, 640, 'cmp16'), ('04_海上逆光積雲塔_雨幕.jpg', b, 492, 'cmp04')):
        if os.path.exists(D + n): R.sheet([R.Image.open(D + n).convert('RGB'), i], h, out + '/%s.jpg' % o)
    print('畫完 %.0f 秒' % (time.time() - t))
