# -*- coding: utf-8 -*-
"""積雨雲的塔身（第五版，可直接換掉 make_storm.py 的雲形）：盒子 48×24×13.5 km，主塔在 (9000,1500)。鐵砧由 tools/ue/cirrus/make_anvil.py 做，這裡只負責合在一起。
  大塊（125 m 格，一座座直立的塔）→ tower_sculpt.grow 一級一級往外鼓 → 轉成 1024×512×512。
  python tower_storm.py <輸出資料夾> [--draft] [--anvil anvil_density_s*.npy] [1618] [1736] [1712] [16] [04] [dusk]
  （後面的數字是要畫的小樣，不寫就不畫；1618／1736／1712 和 r17 實拍三張同機位、同太陽方向）"""
import numpy as np, sys, os, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from scipy import ndimage as nd
import tower_hier as TH, tower_detail as D, tower_sculpt as S, tower_render as R
LX, LY, LZ = 48000., 24000., 13500.
AX, AY = 9000., 1500.
# 塔：相對主塔中心的 x、y、半徑、塔頂高（m）、旁邊圍幾根小柱。每座都直立，高低差很多，塔和塔之間要露出缺口。
# 不可以從底到頂越排越窄（第四版右側就是這樣，實拍像火山煙柱）：右邊最高那座的外牆要直，外側直接掉到低雲
TOWERS = [(100, 1000, 3900, 12500, 6), (-6300, 200, 3000, 8700, 4), (8200, 700, 2700, 9200, 4), (-2300, -3300, 2400, 5600, 4), (3900, -3700, 2300, 4600, 3), (4700, 2700, 2400, 6000, 3),
          (-11300, 500, 2300, 4500, 3), (12500, 900, 1700, 3500, 2), (-8300, -4300, 1700, 3000, 2), (8900, -4000, 1700, 2900, 2)]
DZ = LZ / 512


def lobes(seed=24):
    """每座塔＝一根主柱＋幾根高低不同的小柱；柱子是一串大小不一、略微錯開的大團。種子 24 是從約 16 種排法裡挑的"""
    g = np.random.default_rng(seed); o = []
    def col(x, y, r, top):
        lx, ly = g.normal(0, .10, 2); z = 1400.
        while z < top - r: o.append((x + lx * (z - top / 2) + g.normal(0, .15 * r), y + ly * (z - top / 2) + g.normal(0, .15 * r), z, r * g.uniform(.86, 1.10) * (1.26 - .40 * z / top))); z += .65 * r
        o.append((x + lx * top / 2, y + ly * top / 2, top - r * .95, r * .95))
    for j, (x, y, r, top, n) in enumerate(TOWERS):
        col(x, y, .66 * r, top); a0 = g.uniform(0, 6.28)
        for i in range(n): q = r * g.uniform(.34, .58); a = a0 + 6.28 * (i + g.uniform(-.25, .25)) / n; d = r * 1.12 - q * .75; t = 1 - (.07 + .50 * ((i * .618 + g.uniform(0, .2)) % 1)); col(x + d * np.cos(a), y + d * np.sin(a), q, max(t * top, 2300))
        if j == 0: o = [(X, Y, Z * .935, R_) for X, Y, Z, R_ in o]      # 主塔壓低一點：往外鼓以後最高約 12.6 km，離盒頂 13.5 km 還有空間
    return o


def smax(a, b, k): h = np.clip(.5 + .5 * (a - b) / k, 0, 1); return b * (1 - h) + a * h + k * h * (1 - h)


def form(c=125., seed=3):
    """整體大形。回傳 F（m，正＝裡面）"""
    nx, ny, nz = int(LX / c), int(LY / c), int(LZ / c); z, y, x = np.meshgrid((np.arange(nz) + .5) * c, (np.arange(ny) + .5) * c - LY / 2 - AY, (np.arange(nx) + .5) * c - LX / 2 - AX, indexing='ij'); sh = z.shape
    n3 = lambda cell, s: TH.noise(sh, (cell / c,) * 3, seed + s); n2 = lambda cx, cy, s: TH.noise((ny, nx), (cy / c, cx / c), seed + s)
    wx, wy, wz = (520 * n3(2400., i) for i in range(3)); F = np.full(sh, -3000., np.float32)
    for X, Y, Z, r in lobes(): F = smax(r - np.sqrt((x + wx - X) ** 2 + (y + wy - Y) ** 2 + (z + wz - Z) ** 2), F, 300.)
    F = np.maximum(F, nd.gaussian_filter(F, 520. / c) - 40)      # 把黑洞一樣的凹坑填平
    # 底部的裙邊：低而寬的一層，塔不是憑空站著
    rr = np.hypot((x + 1500) / 16500., (y - 300) / 7500.); H = 1500 * np.clip(1 - rr, 0, 1) ** .5 * (1 + .5 * n2(3200., 2400., 11)) + 300 * n2(1500., 1300., 12); H = H * np.clip((H - 250) / 350, 0, 1); return smax(np.minimum((900 + H - z) * .7, (1 - rr) * 2500), F, 350.).astype(np.float32)


KEEP = (.75, .35, .06, .03)      # 凹處幾乎不留最細兩級：疏密由 tower_sculpt.grow 的 around 決定【提案】


def build(dx, seed=5, lv=((2300., 640., .7), (950., 410., .7), (400., 235., .6), (185., 130., .45))):      # 最細兩級比第五版大、鼓得更凸【提案】；瘤四面都長，背光面由 AzrStorm.ush 抹平
    sh = (int(round(LZ / dx)), int(LY / dx), int(LX / dx)); F = D.sdf(D.zoom(form(), sh, (dx / 250 - .5,) * 3, (dx / 125.,) * 3), dx); lv = [l for l in lv if l[0] > 3.2 * dx]
    F = S.clean(S.grow(F, dx, lv=lv, seed=seed, base=1050., keep=KEEP, around=True)); F[:, :2] = F[:, -2:] = -900; F[:, :, :2] = F[:, :, -2:] = -900; F[-2:] = -900
    return F, S.softbase(np.arange(sh[0], dtype=np.float32)[:, None, None] * dx, 1050.) * np.ones(sh, np.float32)


def add_anvil(F, I, dx, dz, fn):
    """接上卷雲組的鐵砧（make_anvil.py --save 的濃度）：距離取大的；離鐵砧比離塔近的地方，不管有沒有雲都當冰晶，薄邊才不會被塔身的硬邊切到"""
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'cirrus')); import make_anvil as V
    e = V.to_edge(np.load(fn).astype(np.float32)); k0 = int(np.ceil((V.Z0 + 1) * DZ / dz)); h = LX / 1024; T = F[k0:]; q = D.zoom(e, T.shape, ((k0 + .5) * dz / DZ - .5 - V.Z0, dx / h / 2 - .5, dx / h / 2 - .5), (dz / DZ, dx / h, dx / h)) if (dx, dz) != (h, DZ) else e[k0 - V.Z0:]
    F, I = F.copy(), I.copy(); I[k0:] = np.maximum(I[k0:], np.clip(.5 + (q - T) / 300, 0, 1)); F[k0:] = np.maximum(T, q); return F, I


CAMS = [((0., -28000., 900.), (3500., 0., 6200.), 62), ((9000., -21000., 5200.), (9000., 0., 5600.), 40), ((-14000., -40000., 9000.), (3000., 0., 6500.), 45)]
# r17 實拍三張的機位（換成盒子座標）：位置、朝向（從 +y 往右，度）、俯仰、直向視角；太陽方位也是相對 +y
SHOTS = {'1618': ((766., -20316., 762.), 0, 5, 60), '1736': ((766., -20316., 4572.), 0, 4, 40), '1712': ((-1635., -33007., 122.), -8, 11, 45)}
R.LIGHT.update({'1618': dict(R.LIGHT['16'], sun=(-71, 23)), '1736': dict(R.LIGHT['dusk'], sun=(-62, 5.5)), '1712': dict(R.LIGHT['04'], sun=(-65, 11))})


def aim(c, yaw, p): v = R.sundir(yaw, p); return tuple(c[i] + 1e4 * v[i] for i in range(3))


def export(F, I, out, anvil=None):
    """轉成 1024×512×512：密度 .npy（float16、z,y,x、0～1）＋可直接匯入的 T_AzrStorm_Atlas.png（格式同 make_storm.py）"""
    import make_storm as M
    n = M.NZ; dz = F.shape[0] / n; f = lambda a: D.zoom(a, (n,) + a.shape[1:], (dz * .5 - .5, 0, 0), (dz, 1, 1)); F, I = f(np.clip(F, -900, 900)), np.clip(f(I), 0, 1); F[0] = F[-2:] = -900
    np.savez_compressed(out + '/tower_F_1024x512x512_i16.npz', F=np.round(F).astype(np.int16), cell_m_zyx=np.array([M.DZ, M.DX, M.DX]))      # 只有塔身：到雲面的距離（m，正＝裡面），給鐵砧那邊合併用
    if anvil: F, I = add_anvil(F, I, M.DX, M.DZ, anvil)
    d = np.clip(F / (48 + 252 * I), 0, 1); np.savez_compressed(out + '/tower_density_1024x512x512_f16.npz', density=(d * d * (1 - .86 * I)).astype(np.float16), cell_m_zyx=np.array([M.DZ, M.DX, M.DX])); print('密度', flush=True)
    SK, SE = M.visib(F); up = lambda a, k: nd.zoom(a[k // 4], 4, order=1); A = np.zeros((32 * 512, 16 * 1024, 4), np.uint8); q = lambda v: np.clip(v * 255, 0, 255)
    for k in range(n): A[(k // 16) * 512:(k // 16 + 1) * 512, (k % 16) * 1024:(k % 16 + 1) * 1024] = np.stack([np.clip(128 + F[k] / 5, 0, 255), q(up(SK, k)), q(I[k]), q(up(SE, k))], -1).astype(np.uint8)
    R.Image.fromarray(A).save(out + '/T_AzrStorm_Atlas.png', compress_level=1); return F, I


if __name__ == '__main__':
    out = sys.argv[1]; os.makedirs(out, exist_ok=True); t = time.time(); draft = '--draft' in sys.argv; dx = 93.75 if draft else 46.875; anvil = sys.argv[sys.argv.index('--anvil') + 1] if '--anvil' in sys.argv else None
    F, I = build(dx); print('雲形 %.0f 秒' % (time.time() - t), F.shape, flush=True)
    if not draft: export(F, I, out, anvil); print('輸出 %.0f 秒' % (time.time() - t), flush=True)
    if anvil: F, I = add_anvil(F, I, dx, dx, anvil)
    for L in sys.argv[2:]:
        if L not in R.LIGHT: continue
        P = None; ims = []
        for c, a, fov in ([(SHOTS[L][0], aim(*SHOTS[L][:3]), SHOTS[L][3])] if L in SHOTS else [(c, a, f * .6) for c, a, f in CAMS]): im, P = R.shoot(F, dx, dx, (-LX / 2, -LY / 2, 0), c, a, fov, 960, 540, L, .5, P, .05, 50., I); ims.append(im)
        R.Image.fromarray(np.concatenate(ims)).save(out + '/preview_%s.jpg' % L, quality=92); print(L, '畫完 %.0f 秒' % (time.time() - t), flush=True)
