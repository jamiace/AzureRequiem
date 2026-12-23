"""整片天空的大結構（先有布局、再有單朵細節）。輸出兩張 2048×2048、可重複、一張 = 102.4 km 的圖：
  T_AzrSkyLow.png  R 到低雲邊緣的水平距離（−3000～3000 m → 0～1，正＝在雲裡）、G 雲頂起伏（中尺度的丘）、B 雲頂多高（× 4000 m）、A 邊緣撕碎的程度
  T_AzrSkyHigh.png R 中層雲（高積雲／高層雲薄幕）、G 卷雲絲、B 中層的波紋、A 1
  低雲是有走向的雲帶：帶狀雜訊 → 領域扭曲 → 大尺度疏密 → 取門檻 → 算距離。數值【提案】，沒有外部素材。
用法：python tools/ue/make_sky_layout.py <輸出資料夾> [種子]"""
import os, struct, sys, zlib
import numpy as np
from PIL import Image
from scipy import ndimage as nd

N, KM = 2048, 102.4
f = np.fft.fftfreq(N, 1 / N) / KM; FX, FY = np.meshgrid(f, f)          # 每公里幾個週期；x＝順風方向
seed = int(sys.argv[2]) if len(sys.argv) > 2 else 7
R = np.random.default_rng(seed)


def fld(lo, hi, slope, ax=1.0, ay=1.0):
    """波長 hi→lo 公里、越短越弱的雜訊；ax、ay 拉長倍率"""
    k = np.hypot(FX * ax, FY * ay) + 1e-9
    a = np.where(k > 1 / hi, k ** -(slope / 2 + 1), 0) * np.exp(-(1 / (k * hi)) ** 6 * 0) * np.exp(-(k * lo) ** 2)
    a = a * (1 - np.exp(-(k * hi) ** 4))
    h = np.fft.ifft2(a * np.fft.fft2(R.normal(size=(N, N)))).real
    return ((h - h.mean()) / h.std()).astype(np.float32)


yy, xx = np.mgrid[0:N, 0:N].astype(np.float32); PX = N / KM
def warp(a, dx, dy): return nd.map_coordinates(a, [yy + dy * PX, xx + dx * PX], order=1, mode="grid-wrap")
def unit(a, p=1): lo, hi = np.percentile(a, [p, 100 - p]); return np.clip((a - lo) / (hi - lo), 0, 1)


# 低雲
band = fld(2.0, 17, 2.2, 1.0, 2.0)                                   # 順風拉長的雲帶
clus = fld(6, 46, 2.0)                                               # 哪裡密、哪裡空
w1, w2, w3, w4 = fld(3, 16, 2.5), fld(3, 16, 2.5), fld(.6, 3.5, 2.0), fld(.6, 3.5, 2.0)
b = warp(band, 1.5 * w1 + .16 * w3, 1.5 * w2 + .16 * w4)
b = b + .75 * clus + .17 * fld(.35, 2.4, 1.6) + .05 * fld(.12, .7, 1.4)
b = (b - np.percentile(b, 100 - 36)) / b.std()
# ---- 親手畫的主角天空：在畫面上畫（寬 1841、地平線 y=640），再投影到雲底那個高度的平面。照著底稿的走向自己畫，不是描圖
CAM_N, CAM_E, YAW = -40250 * .3048 / 1000, 10790 * .3048 / 1000, np.radians(345)      # 公里
FOC, CX, HY, DH = 1314., 921., 640., (5000 - 1000) * .3048 / 1000
PAD = 900
from PIL import ImageDraw
W0, H0 = 1841 + 2 * PAD, HY + 700
E = [(440, 510), (560, 515), (700, 500), (800, 462), (900, 450), (1000, 448), (1080, 420), (1200, 430), (1300, 395), (1420, 370), (1500, 340), (1600, 290), (1700, 250), (1760, 235), (1841, 220), (1950, 190), (2200, 120), (2700, 0)]      # 右邊大雲帶：靠我們這邊的雲底線
LOOP = [(-500, 360), (-200, 400), (0, 400), (50, 330), (100, 250), (170, 215), (290, 245), (390, 240), (460, 165), (530, 155), (620, 235), (720, 240), (880, 235)]      # 左邊薄雲：彎彎的邊
polys = [(E + [(2700, 600), (1700, 585), (1450, 575), (1200, 570), (1000, 585), (700, 590), (520, 570)], 0),
         (LOOP + [(900, 330), (840, 420), (700, 500), (560, 520), (470, 545), (330, 560), (150, 570), (0, 575), (-500, 575)], 500),
         ([(-500, 545), (0, 548), (70, 562), (200, 548), (310, 522), (330, 540), (200, 575), (0, 585), (-500, 585)], 700)]
HERO = True      # 左邊那塊改用大氣模擬的大積雲（AzrCloudReal.ush 的 AzrReal_Hero），這裡不畫薄雲
puffs = ([] if HERO else [(345, 545, 24), (392, 515, 20), (455, 462, 28), (640, 412, 14), (675, 262, 11), (360, 412, 14)]) + [(1590, 20, 16), (1650, 15, 24), (1760, 25, 30)]
im = Image.new("L", (W0, int(H0)), 0); tm = Image.new("F", (W0, int(H0)), 300.); D1, D2 = ImageDraw.Draw(im), ImageDraw.Draw(tm)
for i, (pts, t) in enumerate(polys):
    if HERO and i == 1: continue
    q = [(x + PAD, y + 600) for x, y in pts]; D1.polygon(q, fill=255); D2.polygon(q, fill=float(t or 400))
for x, y, r in puffs: D1.ellipse((x + PAD - r, y + 600 - r * .5, x + PAD + r, y + 600 + r * .5), fill=255); D2.ellipse((x + PAD - r * 2, y + 600 - r, x + PAD + r * 2, y + 600 + r), fill=420.)
im = np.asarray(im, np.float32) / 255; tm = np.array(tm)
gy, gx = np.mgrid[0:N, 0:N].astype(np.float32); ea = gx / PX - KM / 2 - CAM_E; no = gy / PX - KM / 2 - CAM_N      # 圖的欄＝東、列＝北
ea = ea + .18 * w3 + .10 * fld(.25, 1.6, 1.8); no = no + .18 * w4 + .10 * fld(.25, 1.6, 1.8)
fw = no * np.cos(YAW) + ea * np.sin(YAW); ri = -no * np.sin(YAW) + ea * np.cos(YAW); fs = np.maximum(fw, .05)
X = CX + FOC * ri / fs; Y = HY - FOC * DH / fs
smp = lambda a: nd.map_coordinates(a, [np.clip(Y + 600, 0, H0 - 1), np.clip(X + PAD, 0, W0 - 1)], order=1, mode="nearest")
ps = smp(im) > .5; pd = (nd.distance_transform_edt(ps) - nd.distance_transform_edt(~ps)) / PX
wv = np.clip((fw - 1.2) / 1.5, 0, 1) * np.clip((36 - fw) / 10, 0, 1) * np.clip((np.abs(X - CX) * -1 + 1500) / 400, 0, 1)
b = wv * np.clip(pd / .5, -2, 2) + (1 - wv) * b
# 雲裡的小洞補起來：從上面看是一個個邊緣整齊的圓洞（導演最討厭）；真的雲隙是大片、不規則的
hl, hn = nd.label(np.pad(b <= 0, 60, "wrap")); ha = nd.sum_labels(np.ones_like(hl, np.float32), hl, np.arange(hn + 1)); b = np.where((ha[hl] < 14.0 * PX * PX)[60:-60, 60:-60] & (b <= 0), .05, b)
o = np.pad(b > 0, 60, "wrap"); o = nd.gaussian_filter(nd.binary_opening(o, iterations=3).astype(np.float32), 2.0) > .5
d = (nd.distance_transform_edt(o) - nd.distance_transform_edt(~o))[60:-60, 60:-60] / PX * 1000
d = nd.gaussian_filter(d, 2.0, mode="wrap")      # 輪廓修圓，雲頂才不會有尖角
tp = 250 + 1100 * unit(nd.gaussian_filter(warp(fld(2, 14, 2.4), w1, w2) + .8 * clus, 6, mode="wrap")) ** 1.6
# 右邊大雲帶：靠我們的這一面最高（一座一座的），往後 4 公里慢慢降成一片
mk = Image.new("L", (W0, int(H0)), 0); ImageDraw.Draw(mk).polygon([(x + PAD, y + 600) for x, y in polys[0][0]], fill=255)
inb = nd.gaussian_filter(smp(np.asarray(mk, np.float32) / 255), 3)
ey = np.interp(X, [q[0] for q in E], [q[1] for q in E]); beh = fw - FOC * DH / np.maximum(HY - ey, 30)
peak = np.interp(X, [470, 600, 700, 850, 1000, 1120, 1250, 1330, 1420, 1530, 1620, 1690, 1790, 1900], [300, 600, 900, 1250, 1100, 1150, 1500, 1300, 1250, 2000, 2000, 1000, 1900, 1700])
tb = 900 + (peak - 900) * np.exp(-np.maximum(beh - .8, 0) / 2.2)
tpaint = smp(tm) * (1 - inb) + tb * inb
# 左邊那片：外緣一圈厚而亮，中間薄到透出藍天
ly = np.interp(X, [q[0] for q in LOOP], [q[1] for q in LOOP]); lb = np.maximum(fw - FOC * DH / np.maximum(HY - ly, 30), 0)
mk = Image.new("L", (W0, int(H0)), 0); ImageDraw.Draw(mk).polygon([(x + PAD, y + 600) for x, y in polys[1][0]], fill=255)
inl = nd.gaussian_filter(smp(np.asarray(mk, np.float32) / 255), 2) * (0 if HERO else 1)
tpaint = tpaint * (1 - inl) + inl * (170 + 420 * np.exp(-(lb / (.32 + .12 * w3)) ** 2) + 110 * np.clip(fld(.6, 5, 2.0), -.5, 2))
env = wv * tpaint + (1 - wv) * tp
# 雲頂的高低（r13c）：大團上面長中團、中團上面長小團，一座一座鼓起來；離雲邊越近越薄。原本裡面幾乎等厚，從上面看是一塊板子
def domes(rk, cover, seed2, p=.6):
    """半徑約 rk 公里的圓丘散在整張圖上（可重複），高＝0～1"""
    r = np.random.default_rng(seed2); H = np.zeros((N, N), np.float32); n = int(cover * KM * KM / (np.pi * rk * rk))
    for _ in range(n):
        cx, cy = r.uniform(0, N, 2); a = rk * PX * r.uniform(.55, 1.35); ax = r.uniform(.75, 1.3); h = r.uniform(.55, 1) * min(a / (rk * PX), 1.15); w = int(a * 1.35) + 1
        ix = np.arange(int(cx) - w, int(cx) + w + 1); iy = np.arange(int(cy) - w, int(cy) + w + 1)
        q = ((ix - cx) / (a * ax))[None, :] ** 2 + ((iy - cy) * ax / a)[:, None] ** 2
        v = h * np.clip(1 - q, 0, 1) ** p      # 側面陡、頂圓（指數大會變成一座座雪山）
        s = np.ix_(iy % N, ix % N); H[s] = np.maximum(H[s], v)
    return H
D3, D2k, D1k, D05 = domes(2.9, 1.1, 11), domes(1.5, 1.5, 12), domes(.8, 1.7, 13), domes(.42, 1.7, 14)
TW = warp(domes(1.35, .34, 21, .42), .35 * w3, .35 * w4); TW2 = warp(domes(.75, .5, 22, .42), .2 * w4, .2 * w3)      # 高塔：少少幾座，側面陡
D3, D2k = warp(D3, .5 * w3, .5 * w4), warp(D2k, .25 * w3, .25 * w4)
top = 600 * D3 + 720 * D2k * (.35 + .65 * D3) + 420 * D1k * (.4 + .6 * D2k) + 160 * D05 * (.4 + .6 * D1k)
bulk = np.clip((nd.gaussian_filter((d > 0).astype(np.float32), 1.3 * PX, mode="wrap") - .3) / .6, 0, 1); rim = .25 + .75 * (1 - np.exp(-np.maximum(d, 0) / 380))      # 中間鼓、邊緣薄
tall = (170 + top * (.1 + 1.0 * bulk) * np.clip(env / 850, .45, 1.2)) * rim * (1 - .5 * np.clip(wv * inb, 0, 1))      # 右邊雲帶的後段壓低：從海面看才是一條斜帶，不是一堵牆
tall = .75 * tall + (2100 * TW * (.65 + .35 * D1k) + 1000 * TW2 * (.35 + .65 * TW)) * np.clip((bulk - .25) / .45, 0, 1) * rim * (1 - np.clip(wv * inb, 0, 1))      # 高塔從低矮的雲盤裡冒出來（右邊主角雲帶不加）
wide = nd.gaussian_filter(nd.maximum_filter(np.maximum(d, 0), int(1.2 * PX), mode="wrap"), .4 * PX, mode="wrap"); tall *= np.clip(wide / 1800, .3, 1)      # 窄的雲長不高：不然遠看是一座尖尖的雪山
tall = 3600 * (1 - np.exp(-tall / 3600))
front = wv * inb * np.exp(-(np.maximum(beh - .5, 0) / .9) ** 2)      # 右邊雲帶靠我們的那一面：維持原本畫的高度
Tm = front * env + (1 - front) * tall
thick = nd.gaussian_filter(np.clip(Tm / 4000, 0, 1), 1.2, mode="wrap")
lump = unit(warp(fld(.35, 2.6, 1.7), .2 * w3, .2 * w4))
fld(1.0, 7, 2.0)      # 只為了讓後面的亂數和之前相同（卷雲的樣子不變）
gy_, gx_ = np.gradient(nd.gaussian_filter(thick, 1.5, mode="wrap") * 4000, 1000 / PX); steep = 1 / np.sqrt(1 + gx_ ** 2 + gy_ ** 2)      # 垂直距離換成到雲面的距離：陡的塔側面才吃得到細節，不會是光滑的布簾
R = np.random.default_rng(seed + 100); d = d + (90 * fld(.2, 1.4, 1.6) + 40 * fld(.1, .4, 1.2)) * (1 - .6 * wv * inb) + 120 * (1 - wv)      # 雲邊參差（獨立的亂數，不影響其他圖）
d = d - 450 * np.clip(1.5 - nd.maximum_filter(thick, int(.35 * PX), mode="wrap") * 4000 / 170, 0, 1) * (1 - wv * inb)      # 太薄的一層整個拿掉，不留一條薄薄的弧
low = np.stack([np.clip(d / 6000 + .5, 0, 1), lump, thick, steep], -1)
# 中層：一大片薄幕，裡面有波紋；卷雲：順風的細絲，繞著彎
m = warp(fld(1.0, 34, 2.0, .6, 1.8), .8 * w2, .8 * w1); m = unit(m + .6 * fld(8, 60, 2.0))
rip = unit(warp(fld(.25, 1.3, 1.0, 1.6, .7), .5 * w1, .5 * w2))
g1, g2 = fld(18, 60, 3), fld(18, 60, 3); c1 = fld(.12, 24, 1.1, .12, 2.2); c2 = unit(fld(5, 40, 2.4, .7, 1.4))
c3 = fld(.5, 30, 2.0, .3, 1.5)
cir = np.clip(.62 * unit(warp(c3, 2.5 * g1, 2.5 * g2)) + .38 * unit(warp(c1, 2.5 * g1, 2.5 * g2)) - .3, 0, 1) ** 1.3 * 1.7 * np.clip((c2 - .5) / .5, 0, 1) ** 1.5
high = np.stack([m, cir, rip, np.ones_like(m)], -1)
for n, a in (("T_AzrSkyLow", low), ("T_AzrSkyHigh", high)):
    if n == "T_AzrSkyLow":      # 16 位元：8 位元的雲厚一階 16 公尺，從上面看會是一條條等高線
        v = np.round(np.clip(a, 0, 1) * 65535).astype(">u2")
        raw = b"".join(b"\0" + r.tobytes() for r in v)
        ck = lambda t, c: struct.pack(">I", len(c)) + t + c + struct.pack(">I", zlib.crc32(t + c))
        open(os.path.join(sys.argv[1], n + ".png"), "wb").write(b"\x89PNG\r\n\x1a\n" + ck(b"IHDR", struct.pack(">IIBBBBB", N, N, 16, 6, 0, 0, 0)) + ck(b"IDAT", zlib.compress(raw, 3)) + ck(b"IEND", b""))
        continue
    Image.fromarray(np.round(np.clip(a, 0, 1) * 255).astype(np.uint8), "RGBA").save(os.path.join(sys.argv[1], n + ".png"), compress_level=3)
