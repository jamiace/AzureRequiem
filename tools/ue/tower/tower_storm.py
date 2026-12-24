# -*- coding: utf-8 -*-
"""積雨雲的塔身（可直接換掉 make_storm.py 的雲形）：盒子 48×24×13.5 km，主塔在 (9000,1500)、鐵砧往 −x。
  大塊（125 m 格，手擺）→ tower_sculpt.grow 一級一級往外鼓 → 轉成 1024×512×512。
  python tower_storm.py <輸出資料夾> [--draft] [16] [04] [dusk]   （後三個是要畫的小樣光線，不寫就不畫；種子固定 3／5）"""
import numpy as np, sys, os, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from scipy import ndimage as nd
import tower_hier as TH, tower_detail as D, tower_sculpt as S, tower_render as R
LX, LY, LZ = 48000., 24000., 13500.
AX, AY = 9000., 1500.
# 主塔（相對主塔中心的 x、y，z、半徑 m）：從底到頂一樣粗、側面接近直的，上風側（右）是一整面到頂的花椰菜牆；
# 旁邊幾座各自站得出來的側塔，高低差很多、中間有缺口。不可以排成斜坡：遠看會變成火山錐
BIG = [(0, 900, 1800, 5200), (100, 900, 4300, 4900), (0, 800, 6800, 4600), (0, 700, 8500, 4200), (1900, -300, 9700, 2600), (3600, 200, 8300, 2700), (3300, 1500, 9400, 2200), (-1500, -1700, 9000, 2300),
       (1000, -2300, 7100, 2300), (3400, -1700, 5400, 2500), (-2700, -1900, 5600, 2400),
       (5200, -600, 3000, 3300), (6200, -300, 5000, 2300), (6500, -100, 6600, 1500), (8300, 100, 2100, 2500), (8700, 100, 3300, 1600), (11300, 700, 1700, 1700),
       (-4700, -1200, 2600, 3000), (-5000, -1300, 4500, 1900), (-7400, -900, 1900, 2000), (-7700, -900, 2700, 1300), (-10200, 0, 1500, 1500),
       (200, -4000, 2100, 2800), (-300, -4000, 4000, 1900), (4200, -4800, 1700, 2100), (-3400, -5000, 1500, 1800),
       (-2500, -2150, 7000, 1700), (-6100, -1900, 4900, 1400)]      # 最後兩顆：墊平日落時最黑的兩個凹處


# 大團之間的深縫（相對主塔中心，m）：太陽低的時候會變成邊界很硬的黑影，只把這幾處墊高，其他地方不動
FILL = [(-2726, -3455, 6961), (-4246, -4080, 3731), (-6231, -2950, 4999), (-2541, -4205, 3007)]


def smax(a, b, k): h = np.clip(.5 + .5 * (a - b) / k, 0, 1); return b * (1 - h) + a * h + k * h * (1 - h)


def form(c=125., seed=3):
    """整體大形。回傳 F（m）、冰晶 I（0～1）、墊高過的地方（0～1）"""
    nx, ny, nz = int(LX / c), int(LY / c), int(LZ / c); z, y, x = np.meshgrid((np.arange(nz) + .5) * c, (np.arange(ny) + .5) * c - LY / 2 - AY, (np.arange(nx) + .5) * c - LX / 2 - AX, indexing='ij'); sh = z.shape
    n3 = lambda cell, s: TH.noise(sh, (cell / c,) * 3, seed + s); n2 = lambda cx, cy, s: TH.noise((ny, nx), (cy / c, cx / c), seed + s)
    wx, wy, wz = (520 * n3(2400., i) for i in range(3)); F = np.full(sh, -3000., np.float32)
    for X, Y, Z, r in BIG: F = smax(r - np.sqrt((x + wx - X) ** 2 + (y + wy - Y) ** 2 + (z + wz - Z) ** 2), F, 500.)
    F = np.maximum(F, nd.gaussian_filter(F, 520. / c) - 40)      # 把黑洞一樣的凹坑填平
    w = np.zeros_like(F)
    for X, Y, Z in FILL: w = np.maximum(w, np.exp(-(((x - X) ** 2 + (y - Y) ** 2 + (z - Z) ** 2) / 1900. ** 2) ** 2))
    for r in (1200., 1000., 800.): F = F + w * np.maximum(nd.gaussian_filter(F, r / c) - 25 - F, 0)
    # 底部的裙邊：低而寬的一層，塔不是憑空站著
    rr = np.hypot((x - 700) / 13500., (y - 300) / 7000.); H = 1050 * np.clip(1 - rr, 0, 1) ** .5 * (1 + .45 * n2(2600., 2200., 11)) + 260 * n2(1500., 1300., 12); H = H * np.clip((H - 250) / 350, 0, 1); F = smax(np.minimum((900 + H - z) * .7, (1 - rr) * 2500), F, 350.)
    # 鐵砧：從塔頂張開；底面是一個往外抬高的喇叭，不是平板插在柱子上
    th = np.arctan2(y, -(x + 900)); r = np.hypot(x + 900, y); lo = .5 + .5 * np.cos(th); big, mid = n2(6500., 4200., 13), n2(2600., 1500., 14)
    RR = (2600. + 20200. * lo ** 2.4) * (1 + .07 * big + .035 * mid); t = r / RR; u = np.clip(1 - t, 0, 1)
    top = 11900 + 170 * big * u + 60 * mid - 650 * t ** 2; th0 = 160 + 1900 * u ** 1.1 + 1500 * np.exp(-(r / 6500.) ** 2); bot = top - th0 + 130 * mid * u ** .5
    A = np.minimum(np.minimum(top - z, z - bot) * .85, (1 - t) * RR * .28); h = np.clip(.5 + .5 * (A - F) / 1100., 0, 1); F = smax(A, F, 1100.)
    I = np.clip(h * np.clip((r - 3800.) / 5000. * lo * 1.6, 0, 1) * np.clip((z - 8200.) / 1600., 0, 1), 0, 1)
    F = smax(1700 - np.sqrt((x - 300) ** 2 + (y - 500) ** 2 + (z - 11000) ** 2), F, 300.)      # 穿出鐵砧的雲頂
    return F.astype(np.float32), I.astype(np.float32), w.astype(np.float32)


def build(dx, seed=5, lv=((2300., 640., .7), (950., 410., .7), (340., 190., .65), (155., 80., .5))):
    F, I, B = form(); sh = (int(round(LZ / dx)), int(LY / dx), int(LX / dx)); f = lambda a: D.zoom(a, sh, (dx / 250 - .5,) * 3, (dx / 125.,) * 3)
    F = D.sdf(f(F), dx); I = np.clip(f(I), 0, 1); lv = [l for l in lv if l[0] > 3.2 * dx]
    G = S.grow(F, dx, lv=lv, seed=seed, base=1050., keep=S.KEEP, ridge=True, boost=f(B)[::4, ::4, ::4]); w = np.clip(I * 1.6, 0, 1); G = G * (1 - w) + F * w      # 冰晶的鐵砧不長花椰菜
    I = np.maximum(I, S.softbase(np.arange(sh[0], dtype=np.float32)[:, None, None] * dx, 1050.))
    G = S.clean(G)
    for a in (G,): a[:, :2] = a[:, -2:] = -900; a[:, :, :2] = a[:, :, -2:] = -900; a[-2:] = -900
    return G, I


CAMS = [((0., -28000., 900.), (3500., 0., 6200.), 62), ((9000., -21000., 5200.), (9000., 0., 5600.), 40), ((-14000., -40000., 9000.), (3000., 0., 6500.), 45)]


def export(F, I, out):
    """轉成 1024×512×512：密度 .npy（float16、z,y,x、0～1）＋可直接匯入的 T_AzrStorm_Atlas.png（格式同 make_storm.py）"""
    import make_storm as M
    n = M.NZ; dz = F.shape[0] / n; f = lambda a: D.zoom(a, (n,) + a.shape[1:], (dz * .5 - .5, 0, 0), (dz, 1, 1)); F, I = f(np.clip(F, -900, 900)), np.clip(f(I), 0, 1); F[0] = F[-2:] = -900
    d = np.clip(F / (48 + 252 * I), 0, 1); np.savez_compressed(out + '/tower_density_1024x512x512_f16.npz', density=(d * d * (1 - .86 * I)).astype(np.float16), cell_m_zyx=np.array([M.DZ, M.DX, M.DX])); print('密度', flush=True)
    SK, SE = M.visib(F); up = lambda a, k: nd.zoom(a[k // 4], 4, order=1); A = np.zeros((32 * 512, 16 * 1024, 4), np.uint8); q = lambda v: np.clip(v * 255, 0, 255)
    for k in range(n): A[(k // 16) * 512:(k // 16 + 1) * 512, (k % 16) * 1024:(k % 16 + 1) * 1024] = np.stack([np.clip(128 + F[k] / 5, 0, 255), q(up(SK, k)), q(I[k]), q(up(SE, k))], -1).astype(np.uint8)
    R.Image.fromarray(A).save(out + '/T_AzrStorm_Atlas.png', compress_level=1); return F, I


if __name__ == '__main__':
    out = sys.argv[1]; os.makedirs(out, exist_ok=True); t = time.time(); draft = '--draft' in sys.argv; dx = 93.75 if draft else 46.875
    F, I = build(dx); print('雲形 %.0f 秒' % (time.time() - t), F.shape, flush=True)
    if not draft: export(F, I, out); print('輸出 %.0f 秒' % (time.time() - t), flush=True)
    for L in sys.argv[2:]:
        if L not in R.LIGHT: continue
        P = None; ims = []
        for c, a, fov in CAMS: im, P = R.shoot(F, dx, dx, (-LX / 2, -LY / 2, 0), c, a, fov * .6, 960, 580, L, .5, P, .05, 50., I); ims.append(im)
        R.Image.fromarray(np.concatenate(ims)).save(out + '/preview_%s.jpg' % L, quality=92); print(L, '畫完 %.0f 秒' % (time.time() - t), flush=True)
