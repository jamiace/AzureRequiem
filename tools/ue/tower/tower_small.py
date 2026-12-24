# -*- coding: utf-8 -*-
"""塔前面的小雲：六朵獨立的積雲，換掉現在那份（大氣模擬的，表面是一根根一樣粗的指頭，實拍像珊瑚）。
  和大塔同一套做法：少數幾個大團 → 大包中、中包小，小瘤只長在朝上的凸稜。前三朵高、後三朵扁。
  格式同 make_cumulus_hd.py --packwide：python tower_small.py <輸出資料夾> [種子] → T_AzrTowerCumWide_Atlas.png、preview.jpg；加 --draft 只畫小樣
  這裡的公尺是雕形用的假單位（一格當 31.25 m），真正多大由著色器決定。"""
import numpy as np, sys, os, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import tower_hier as TH, tower_detail as D, tower_sculpt as S, tower_render as R, tower_storm as T
DX, N, NZ, BASE = 31.25, 512, 192, 420.
LV = ((1500., 520., .8), (700., 300., .75), (330., 120., .65))      # 不做更細的一級：再細就變成石膏上的顆粒
# 每朵幾座塔：x、y（相對中心）、半徑、塔頂高（m）
SHAPES = [[(300, 200, 2100, 4300), (-2300, 100, 1700, 3500), (2600, -200, 1600, 2900), (-300, -1900, 1500, 2300), (-4400, 300, 1300, 2000), (4600, 300, 1100, 1700)],
          [(-1700, 0, 1900, 3700), (1500, 300, 1800, 4200), (3900, -200, 1500, 2700), (200, -1900, 1500, 2100), (-4200, -300, 1300, 2400)],
          [(-900, 200, 2000, 3900), (1700, -500, 1700, 3100), (3900, 300, 1500, 3500), (-3400, -300, 1600, 2500), (-5200, 200, 1100, 1700), (900, -2000, 1300, 1900)],
          [(-600, 0, 1800, 2500), (1900, 200, 1500, 2000), (-3200, 100, 1400, 1800), (4000, -200, 1100, 1500), (500, -1600, 1200, 1600)],
          [(900, 100, 1700, 2800), (-1500, -200, 1500, 1900), (3000, -100, 1100, 1600), (-3500, 200, 1000, 1500)],
          [(-3300, 0, 1500, 1900), (-1000, 300, 1500, 2300), (1500, -200, 1400, 1800), (3700, 200, 1300, 2100), (5300, 0, 900, 1400), (-5200, -200, 900, 1400)]]


def one(sp, seed, c=125.):
    z, y, x = np.meshgrid(*[(np.arange(m // 4) + .5) * c for m in (NZ, N, N)], indexing='ij'); x -= N * DX / 2; y -= N * DX / 2; sh = z.shape; g = np.random.default_rng(seed)
    wx, wy, wz = (420 * (TH.noise(sh, (2000 / c,) * 3, seed + i) + .45 * TH.noise(sh, (900 / c,) * 3, seed + 10 + i)) for i in range(3)); F = np.full(sh, -3000., np.float32)      # 揉歪，不然一顆顆像蛋
    for X, Y, r, top in sp:
        for i in range(5):      # 主柱＋四根高低不同的小柱，重疊很多，連成一體
            q = r * (.8 if i == 0 else g.uniform(.35, .62)); a = g.uniform(0, 6.28); d = 0 if i == 0 else r - q * .55; t = top if i == 0 else max(top * g.uniform(.45, .95), 1400.); h = BASE + 300; bx, by = X + d * np.cos(a), Y + .7 * d * np.sin(a)
            while True:
                h = min(h, t - q * .9); F = T.smax(q * g.uniform(.85, 1.1) * (1.2 - .3 * h / t) - np.sqrt((x + wx - bx - g.normal(0, .2 * q)) ** 2 + (y + wy - by - g.normal(0, .2 * q)) ** 2 + (z + wz - h) ** 2), F, 350.)
                if h >= t - q * .9: break
                h += .6 * q
    F = D.sdf(D.zoom(F, (NZ, N, N), (-.375,) * 3, (.25,) * 3), DX); F = S.clean(S.grow(F, DX, lv=LV, seed=seed, keep=S.KEEP, base=BASE, ridge=True))
    F[:, :3] = F[:, -3:] = -900; F[:, :, :3] = F[:, :, -3:] = -900; F[-3:] = F[:2] = -900; return F


if __name__ == '__main__':
    import make_cumulus_hd as H
    out = sys.argv[1]; a = [int(v) for v in sys.argv[2:] if v.isdigit()]; seed = a[0] if a else 40; t = time.time(); ims = []; dirs = []
    for i, sp in enumerate(SHAPES):
        F = one(sp, seed + i); d = '%s/s%d' % (out, i); os.makedirs(d, exist_ok=True); dirs.append(d); c = N * DX / 2; I = S.softbase(np.arange(NZ, dtype=np.float32)[:, None, None] * DX, BASE) * np.ones(F.shape, np.float32)
        ims.append(np.concatenate([R.shoot(F, DX, DX, (0, 0, 0), (c, c - 24000, 2600), (c, c, 2300), 22, 640, 330, L, .5, None, .05, 40., I)[0] for L in ('16', 'dusk')], 1))
        if '--draft' not in sys.argv:
            sd, sk, cr, sea, e = H.finish(np.ascontiguousarray((F / DX).transpose(2, 1, 0))); Q = np.stack([np.clip(128 + sd * 10, 0, 255), np.clip(sk, 0, 1) * 255, cr * 255, np.clip(sea, 0, 1) * 255], -1).astype(np.uint8); Q[[0, -1]] = 0; Q[:, [0, -1]] = 0
            A = np.zeros((12 * 512, 16 * 512, 4), np.uint8)
            for z in range(NZ): A[(z // 16) * 512:(z // 16 + 1) * 512, (z % 16) * 512:(z % 16 + 1) * 512] = Q[:, :, z].transpose(1, 0, 2)
            R.Image.fromarray(A).save(d + '/atlas.png', compress_level=1)
        print(i, '雲頂第 %d 層' % np.where((F > 0).any((1, 2)))[0][-1], '%.0f 秒' % (time.time() - t), flush=True)
    R.Image.fromarray(np.concatenate(ims)).save(out + '/preview.jpg', quality=92)
    if '--draft' not in sys.argv: H.packwide(out + '/T_AzrTowerCumWide_Atlas.png', dirs)
