# -*- coding: utf-8 -*-
"""積雨雲的塔身（第五版，可直接換掉 make_storm.py 的雲形）：盒子 48×24×13.5 km，主塔在 (9000,1500)。鐵砧由 tools/ue/cirrus/make_anvil.py 做，這裡只負責合在一起。
  大塊（125 m 格，一座座直立的塔）→ tower_sculpt.grow 一級一級往外鼓 → 轉成 1024×512×512。
  python tower_storm.py <輸出資料夾> [--draft] [--group 天] [--anvil anvil_density_s*.npy] [1618] [1736] [1712] [16] [04] [dusk]
  （後面的數字是要畫的小樣，不寫就不畫；1618／1736／1712 和 r17 實拍三張同機位、同太陽方向）"""
import numpy as np, sys, os, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from scipy import ndimage as nd
import tower_hier as TH, tower_detail as D, tower_sculpt as S, tower_render as R
LX, LY, LZ = 48000., 24000., 13500.
AX, AY = 9000., 1500.
# 塔：相對主塔中心的 x、y、半徑、塔頂高（m）、旁邊圍幾根小柱。每座都直立，高低差很多，塔和塔之間要露出缺口。
# 不可以從底到頂越排越窄（第四版右側就是這樣，實拍像火山煙柱）：右邊最高那座的外牆要直，外側直接掉到低雲
# 前面三座要高到伸進鐵砧底下、而且比鐵砧前緣更靠前：塔縮在鐵砧後面，看起來就是蓋子壓在細柱上（第六版第一次的樣子，像蕈狀雲）
# 第十版＝第七版的排法：r24 下午實拍（1618、2,500 ft）是目前最好的一張。第八、九版改成前中後三層，用同一張實拍校正過的小樣並排看，塔身變窄、正面多出一條亮鉤，比第七版差 → 退回
TOWERS = [(100, 1000, 3900, 12500, 6), (-1300, -2500, 3300, 9900, 6), (2600, -2300, 3200, 10300, 6), (5900, -2300, 2700, 8900, 5), (-5900, -600, 3000, 8300, 5), (-3900, -1500, 2500, 7600, 4), (8600, 500, 2800, 9600, 4), (-3900, -4000, 2200, 5400, 4),
          (-10600, 300, 2400, 4700, 3), (12700, 700, 1900, 4200, 2), (8600, -3200, 2000, 4600, 3)]
# 塔旁邊被風扯出的薄片（照客機影片 075332）：相對主塔中心的 x、y、高度、半長、半寬、厚、往下風抬高（m）。順風＝−x，和鐵砧同方向。只放在輪廓兩側：放在塔正面會像一道疤【提案】
SHREDS = [(-9100, -1300, 6400, 3900, 1450, 330, 520), (-11200, 200, 7500, 2600, 1100, 260, 340), (9100, -3300, 6400, 2700, 1100, 290, 400), (12500, -500, 6900, 3000, 1200, 290, -330), (-13400, -700, 5300, 2000, 900, 240, 220)]
DZ = LZ / 512
# 塔群（--group 名字，預設不用）：塔和塔之間透出天空，照參考圖 04。每座＝相對主塔中心的 x、y、半徑、塔頂高（m）；最後是種子。沒有鐵砧【提案】
# 主體是一大片連在一起的塔、頂上的缺口深淺不一，旁邊再幾座小很多的。淘汰過：一根根細柱分開站（像海蝕柱）、往上收尖（像岩山）、每群收成一個圓頂（像鐘罩排在盤子上）
GROUPS = {'天': ([(-5200, -300, 1500, 6900), (-3000, 300, 1900, 9900), (-700, -900, 1400, 5700), (1500, 200, 1700, 10700), (3900, -700, 1300, 8000), (5800, 200, 1200, 4600), (10200, 900, 2100, 8600), (12600, 300, 1500, 6800), (8200, -600, 1200, 4300),
                 (-11500, -300, 1400, 4700), (-13600, 300, 1700, 6100), (-15600, -300, 1100, 3700), (-19800, 200, 1300, 3900), (-22000, 300, 1000, 2900)], 9, [(300, 0, 7600, 1500), (700, 100, 6400, 1500)]),      # 最後兩團：墊高第二座塔頭下面的凹處，不然塔頭像一個鉤子
          '地': ([(-4300, 200, 2000, 10800), (-2000, -900, 1600, 8700), (300, 300, 1500, 9700), (2300, -800, 1500, 6500), (4300, 200, 1200, 7400), (-6600, -500, 1400, 6300), (9300, 600, 1500, 5200), (11500, 500, 1900, 7600),
                 (-13200, 200, 1500, 5600), (-15300, -500, 1300, 4100), (-18300, 300, 1100, 4800), (-21500, 0, 1500, 3000)], 1),
          '玄': ([(-6000, 0, 1300, 5600), (-3900, -600, 1600, 8000), (-1600, 300, 1900, 10200), (800, -900, 1500, 9100), (3000, 300, 1900, 11000), (5300, -500, 1500, 7000), (7300, 400, 1200, 8100), (12300, 300, 1700, 5600),
                 (-12000, 400, 1200, 6600), (-14300, -300, 1600, 4600), (-17200, 300, 1200, 3300), (-21300, 300, 1500, 5000)], 2)}
GROUP = sys.argv[sys.argv.index('--group') + 1] if '--group' in sys.argv else None


def group_lobes(towers, seed, fill=()):
    """塔群：每座塔＝主柱＋塔頂一圈大小高矮不一的小頭（頂上才參差）＋塔身側面的小團；底下一條高矮疏密不同的低雲堤"""
    g = np.random.default_rng(seed); o = list(fill)
    for x, y, r, top in towers:
        lx = g.normal(-.10, .06); z = 1300.
        while z < top - 1.1 * r: o.append((x + lx * (z - 1300) + g.normal(0, .18 * r), y + g.normal(0, .18 * r), z, r * g.uniform(.82, 1.08) * (1.12 - .18 * (z / top)))); z += .6 * r
        xt, zt = x + lx * (top - 1300), top - 1.15 * r; o.append((xt, y, zt, .85 * r))
        for i in range(6): q = r * g.uniform(.26, .74); a = 6.28 * (i + g.uniform(-.35, .35)) / 6; e = g.uniform(.0, 1.35); d = r - .30 * q; o.append((xt + d * np.cos(a) * np.cos(e), y + d * np.sin(a) * np.cos(e) * .9, zt + d * np.sin(e), q))
        for i in range(int(top / 1500)): q = r * g.uniform(.25, .70); a = g.uniform(3.14, 6.28) if i % 3 else g.uniform(0, 3.14); zz = g.uniform(1500, max(top - 1.2 * r, 1700)); o.append((x + lx * (zz - 1300) + (r - .2 * q) * np.cos(a), y + (r - .2 * q) * np.sin(a), zz, q))
    for x in np.arange(-24000, 14500, 800.):
        w = .5 + .4 * np.sin(x / 2900 + seed) + .35 * np.sin(x / 1130 + 2 * seed)
        if w > .12: r = g.uniform(500, 1050); o.append((x + g.normal(0, 350), g.normal(-1300, 1200), 1200 + g.uniform(0, 900) * w, r))
    return o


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
    wk, sk, ls = (230, 170., group_lobes(*GROUPS[GROUP])) if GROUP else (520, 300., lobes())      # 塔群揉歪的力道小一點，塔頭才不會被拉成尖角
    wx, wy, wz = (wk * n3(2400., i) for i in range(3)); F = np.full(sh, -3000., np.float32)
    for X, Y, Z, r in ls: F = smax(r - np.sqrt((x + wx - X) ** 2 + (y + wy - Y) ** 2 + (z + wz - Z) ** 2), F, sk)
    F = np.maximum(F, nd.gaussian_filter(F, 520. / c) - 40)      # 把黑洞一樣的凹坑填平
    if GROUP: return F.astype(np.float32)      # 塔群自己有低雲堤，不要橢圓的裙邊：會變成一塊切齊的底板
    # 底部的裙邊：只在塔腳附近、薄薄一層，把塔腳連起來；寬的暗雲帶另外由 deck() 做（以前裙邊高 1.5 km 又往外鼓，左端就成了一條厚舌頭）
    rr = np.hypot((x + 500) / 12500., (y - 300) / 5600.); H = 650 * np.clip(1 - rr, 0, 1) ** .5 * (1 + .5 * n2(3200., 2400., 11)) + 160 * n2(1500., 1300., 12); H = H * np.clip((H - 250) / 350, 0, 1); return smax(np.minimum((900 + H - z) * .7, (1 - rr) * 2500), F, 350.).astype(np.float32)


def deck(F, dx, seed=61):
    """塔下的暗雲帶：寬而扁（厚 200～1,000 m）、一段長一段短、中間有破洞，雲底大致同高（約 1,050 m），上面再疊幾片短的。直接併進 F 的最下面幾層。數值全部【提案】
    不經過 grow()：往外鼓的圓頂會讓它變成一排圓包"""
    m = int((4800 if GROUP else 3300) / dx); sh = (m,) + F.shape[1:]; ny, nx = sh[1:]; X = (np.arange(nx, dtype=np.float32) + .5) * dx - LX / 2; Y = ((np.arange(ny, dtype=np.float32) + .5) * dx - LY / 2)[:, None]; z = (np.arange(m, dtype=np.float32) * dx)[:, None, None]
    n2 = lambda cx, cy, s: TH.noise((ny, nx), (cy / dx, cx / dx), seed + s); n3 = lambda cx, cz, s: TH.noise(sh, (cz / dx, cx * .5 / dx, cx / dx), seed + s); e = lambda x, y, a, b: np.exp(-((X - x) / a) ** 2 - ((Y - y) / b) ** 2)
    edge = np.minimum(LX / 2 - np.abs(X), LY / 2 - np.abs(Y)); wall = 2.5 * np.clip((3400 - edge) / 1800, 0, 2); y0 = -300 + 500 * np.sin(X / 5200); band = 1.2 * np.exp(-((Y - y0) / 3900) ** 4) - .85      # 離盒子邊 1.5 km 內收掉
    rag = 105 * n3(2100., 420., 10) + 85 * n3(850., 260., 11) + 60 * n3(340., 170., 12); G = np.full(sh, -900., np.float32)
    # 主層：塔腳和兩段雨（AzrStorm.ush 的 AZR_STORM_RAIN）的上面一定有
    gk = 1. if GROUP else 0.      # 塔群：雲帶加厚成一條沉沉的暗雲（照片 04：厚度約塔高的四分之一，右邊比左邊厚），原本那座不變
    band = band + gk * (.30 + .35 * np.clip(X / 16000, -.6, 1))
    for i, (z0, hh, c) in enumerate(((1050, 900 + 350 * gk, band + 1.15 * e(AX, AY, 11500, 4600) + .75 * e(-15600, -300, 4300, 2300) + .65 * e(15200, 300, 3600, 2100)), (1750 + 450 * gk, 330 + 120 * gk, band - .40 + .5 * e(AX, AY, 14000, 5000)))):
        t = np.clip(c + .50 * n2(8500., 2600., 20 * i) + .34 * n2(3600., 1200., 20 * i + 1) + .22 * n2(1500., 700., 20 * i + 2) + .10 * n2(620., 420., 20 * i + 3) - wall - .9 * np.clip((-4600 - Y) / 1800, 0, 1), -1.5, 1.7); zb = z0 + (70 + 90 * i) * n2(4800., 3000., 5 + i) + 25 * n2(1300., 800., 7 + i); H = hh * np.clip(t, 0, 2) ** .7 * (1 + .16 * n2(2300., 1500., 9 + i) + .16 * n2(800., 700., 11 + i))
        G = np.maximum(G, np.minimum(np.minimum(z - zb, (zb + H - z) * .8), t * 800.) + rag * np.clip(1.1 - .4 * t, .4, 1.3))      # 雲底那面不太受影響：t 大的地方雜訊收小
    G[:, edge < 1000] = -900; L, n = nd.label(G > 0); s = np.bincount(L.ravel()) * dx ** 3 / 1e9; G[nd.binary_dilation((s < .9)[L] & (L > 0), iterations=2) & (G < 200)] = -300; del L      # 小碎塊不要（像保麗龍屑）
    G = D.sdf(np.clip(G, -900, 900).astype(np.float32), dx); G[:, edge < 1000] = -900; F = F.copy(); F[:m] = np.where(G > F[:m] - 300, smax(G, F[:m], 200.), F[:m]); F[:2] = -900; return F.astype(np.float32)


def shreds(F, I, dx, seed=83):
    """把 SHREDS 併進 F、I（冰晶＝半透明的軟邊）。片身彎一點、厚薄不均、邊緣扯破、順風端拉尖；直接照距離寫，不經過 grow()"""
    F, I = F.copy(), I.copy(); nz, ny, nx = F.shape
    for n, (x0, y0, z0, a, b, h, rise) in enumerate(SHREDS):
        r = [(AX + x0 + LX / 2, 1.5 * a, nx), (AY + y0 + LY / 2, 2.2 * b, ny), (z0, 900., nz)]; s = [slice(max(int((c - q) / dx), 2), min(int((c + q) / dx), m - 2)) for c, q, m in r]
        x, y, z = (np.arange(q.start, q.stop, dtype=np.float32) for q in s); sh = (len(z), len(y), len(x)); x = ((x + .5) * dx - r[0][0])[None, None]; y = ((y + .5) * dx - r[1][0])[None, :, None]; z = ((z + .5) * dx - z0)[:, None, None]
        n3 = lambda cx, cy, cz, i: TH.noise(sh, (cz / dx, cy / dx, cx / dx), seed + 10 * n + i); u = x / a; v = (y + 260 * n3(2200., 1500., 1500., 0)) / (b * np.clip(.35 + .65 * (u + 1) / 1.1, .2, 1))      # 順風端（−x）窄
        mid = -rise * u + 170 * n3(1500., 900., 2500., 1) + 60 * n3(500., 400., 1500., 2); edge = (1 - np.sqrt(u * u + v * v)) * b * .55 + 230 * n3(1900., 420., 1100., 3) + 130 * n3(760., 190., 500., 4) + 60 * n3(330., 110., 250., 7)
        G = np.minimum(h * (.42 + .26 * n3(1100., 520., 900., 5)) - np.abs(z - mid) * .7, edge * .28) + 24 * n3(420., 170., 170., 6); f = F[s[2], s[1], s[0]]; i = I[s[2], s[1], s[0]]; w = np.clip(.5 + (G - f) / 200, 0, 1); G = np.where(np.minimum(edge, 400 - np.abs(z - mid)) < -300, -900, G)
        I[s[2], s[1], s[0]] = np.maximum(i, np.where(G > -200, .85 * w, 0)); F[s[2], s[1], s[0]] = np.maximum(f, G)
    return F, I


KEEP = (.75, .35, .06, .03)      # 凹處幾乎不留最細兩級：疏密由 tower_sculpt.grow 的 around 決定【提案】


def build(dx, seed=5, lv=((2300., 640., .7), (950., 410., .7), (400., 235., .6), (185., 130., .45))):      # 最細兩級比第五版大、鼓得更凸【提案】；瘤四面都長，背光面由 AzrStorm.ush 抹平
    sh = (int(round(LZ / dx)), int(LY / dx), int(LX / dx)); F = D.sdf(D.zoom(form(), sh, (dx / 250 - .5,) * 3, (dx / 125.,) * 3), dx); lv = [l for l in lv if l[0] > 3.2 * dx]
    F = S.clean(S.grow(F, dx, lv=lv, seed=seed, base=1050., keep=KEEP, around=True)); F[:, :2] = F[:, -2:] = -900; F[:, :, :2] = F[:, :, -2:] = -900; F[-2:] = -900
    return F, S.softbase(np.arange(sh[0], dtype=np.float32)[:, None, None] * dx, 1050.) * np.ones(sh, np.float32)


def add_anvil(F, I, dx, dz, fn):
    """接上卷雲組的鐵砧（make_anvil.py --save 的濃度）：距離取大的；離鐵砧比離塔近的地方，不管有沒有雲都當冰晶，薄邊才不會被塔身的硬邊切到"""
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'cirrus')); import make_anvil as V
    e = V.to_edge(np.load(fn).astype(np.float32)); k0 = int(np.ceil((V.Z0 + 1) * DZ / dz)); h = LX / 1024; T = F[k0:]; q = D.zoom(e, T.shape, ((k0 + .5) * dz / DZ - .5 - V.Z0, dx / h / 2 - .5, dx / h / 2 - .5), (dz / DZ, dx / h, dx / h)) if (dx, dz) != (h, DZ) else e[k0 - V.Z0:]
    F, I = F.copy(), I.copy(); I[k0:] = np.maximum(I[k0:], np.clip(.5 + (q - T) / 300, 0, 1) * np.clip((q + 260) / 200, 0, 1) * np.clip(np.arange(len(T), dtype=np.float32) * dz / 700, 0, 1)[:, None, None])      # 後兩項：離鐵砧遠的塔身不算冰晶、最下面 700 m 慢慢進來；少了的話塔身在 7.2 km 高有一條水平線
    F[k0:] = np.maximum(T, q); return F, I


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
    F, I = build(dx); F = deck(F, dx); F, I = shreds(F, I, dx) if '--shreds' in sys.argv else (F, I); print('雲形 %.0f 秒' % (time.time() - t), F.shape, flush=True)
    if not draft: export(F, I, out, anvil); print('輸出 %.0f 秒' % (time.time() - t), flush=True)
    if anvil: F, I = add_anvil(F, I, dx, dx, anvil)
    for L in sys.argv[2:]:
        if L not in R.LIGHT: continue
        P = None; ims = []
        for c, a, fov in ([(SHOTS[L][0], aim(*SHOTS[L][:3]), SHOTS[L][3])] if L in SHOTS else [(c, a, f * .6) for c, a, f in CAMS]): im, P = R.shoot(F, dx, dx, (-LX / 2, -LY / 2, 0), c, a, fov, 960, 540, L, .5, P, .05, 50., I); ims.append(im)
        R.Image.fromarray(np.concatenate(ims)).save(out + '/preview_%s.jpg' % L, quality=92); print(L, '畫完 %.0f 秒' % (time.time() - t), flush=True)
