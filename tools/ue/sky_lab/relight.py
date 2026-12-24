"""把導演認可的 r18 實拍拆開再重新打光：天空、雲的暗面（天光）、雲的亮面（陽光）、海。不改參數時和實拍逐像素相同。
  from relight import Shot;  s = Shot("08");  im = s.render(par={...面板參數...}, cloud=dict(amb=(r,g,b), warm=(r,g,b)), add=f)
  par  ＝ base_ue.SHOTS[..]["par"] 裡要改的面板參數；comp＝元件層級的覆寫（ue_sky.DEFAULT 的格式）
  cloud＝雲的天光、陽光各乘多少（可以是數字、三色、或 (H,W)、(H,W,3) 的陣列）；thin＝天空透過雲的比例再乘多少
  add  ＝ f(s, new) 回傳要多加的亮度 (H,W,3)，單位 cd/m²；或回傳 (add, mul)
近似：雲只拆成「透出來的天空＋天光＋陽光」三種顏色；雲的形狀不會變；海只照上方天空的平均變化縮放。"""
import copy, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd
from base_ue import SHOTS, component, view
from ue_sky import Sky, merged

EV = {"08": 14.63, "09": 14.39}      # 用基準圖上段天空對出來的曝光（比程式寫的 12.74 暗 1.6～1.9 級，原因沒查；上段天空對完差約 5 級）
ISLAND = np.array([(1090, 693), (1170, 681), (1280, 640), (1400, 600), (1500, 577), (1600, 571), (1600, 708), (1200, 706)]) / 1600


def _poly(w, h):
    from PIL import ImageDraw
    m = Image.new("L", (w, h)); ImageDraw.Draw(m).polygon([tuple(p * w) for p in ISLAND], fill=255); return np.asarray(m) > 0


def invert(s, rgb, n=60):
    """畫面色 → 亮度（逐像素迭代；到頂的顏色只是其中一個可能值）"""
    L = np.full(rgb.shape, 1500.) * 2. ** (s.p["PostProcess"]["FixedEV100"] - 13.) * np.maximum(rgb, .02) ** 2.2; t = np.clip(rgb, .004, .996)
    lo = lambda v: np.log(v / (1 - v)); T = lo(t)
    for i in range(n):
        o = np.clip(s.display(L), .004, .996); L = np.clip(L * np.exp(np.clip(.42 * (T - lo(o)), -.6, .6)), 1e-2, 4e5)
    return L


class Shot:
    def __init__(self, key, w=960):
        S = SHOTS[key]; h = w * 9 // 16; self.key, self.S, self.w, self.h = key, S, w, h
        self.rgb = np.asarray(Image.open(S["img"]).convert("RGB").resize((w, h), Image.LANCZOS)) / 255.
        self.az, self.el, self.sunel = view(w, h, S); self.old = self.sky(dict(S["par"]))
        cache = f"/tmp/relight_{key}_{w}.npz"
        if os.path.exists(cache): L = np.load(cache)["L"]
        else: L = invert(self.old, self.rgb); np.savez(cache, L=L)
        self.L = L; self.island = _poly(w, h); self.isky = (self.el > 0.05) & ~self.island; self.sea = (self.el <= 0.05) & ~self.island
        self.err = L * 0 + self.rgb - self.old.display(L)      # 反推不回去的殘差
        S0 = self.field(self.old)
        # 模型在貼海平線那幾度太紅：用沒有雲的像素對一條隨仰角變的修正
        c = np.log(np.maximum(L, 1e-3) / S0); a = abs(self.az); knots = np.array([0., 1., 2.5, 5., 9., 16., 40.]); C = np.zeros((len(knots), 3))
        for i, k in enumerate(knots):
            m = self.isky & (abs(self.el - k) < (.5 if k < 3 else 1.2)) & (a > 6) & (a < 45)
            q = c[m]
            if len(q) and k < (4 if key == "09" else 12):
                g = np.abs(q - np.median(q, 0)).sum(1); C[i] = np.median(q[g <= np.quantile(g, .5)], 0)
        self.C = np.exp(np.stack([np.interp(self.el, knots, C[:, j]) for j in range(3)], -1)); self.S0 = S0 * self.C
        self.f = .5 + .5 * np.cos(np.radians(self.az))[..., None]
        self.A = self._amb(self.old); self.W = self._warm(self.old)
        self._unmix()

    def sky(self, par, comp=None):
        p = component(dict(self.S["par"], **par), self.sunel)
        for k, v in (comp or {}).items():
            if isinstance(v, dict): p[k].update(v)
            else: p[k] = v
        m = merged(p); m["PostProcess"]["AutoExposureBias"] += 0; m["PostProcess"]["FixedEV100"] = EV[self.key]; s = Sky(m, fast=True); s.par = dict(self.S["par"], **par); return s

    def field(self, s):
        """整個天空的亮度（低解析算完放大）"""
        k = 6; a, e = self.az[::k, ::k], np.maximum(self.el[::k, ::k], .15); o = s.sky(a, e, self.S["h"], 40)
        yy, xx = np.mgrid[0:self.h, 0:self.w] / k
        return np.stack([nd.map_coordinates(o[..., c], [yy, xx], order=1, mode="nearest") for c in range(3)], -1)

    def _amb(self, s): return float(s.irradiance(2.4) @ [.2126, .7152, .0722]) * np.array([.62, .66, 1.35]) * s.par["KitShade"] / (2 * np.pi) * np.ones(self.f.shape)
    def _warm(self, s):
        f = self.f; l = float(s.irradiance(2.4) @ [.2126, .7152, .0722]); return l * (np.array([15., 4.7, 3.7]) * (1 - f * f) + np.array([31., 10.2, 2.6]) * f * f) * .9 * (.6 + .4 * f) / (2 * np.pi)

    def _unmix(self):
        """每個像素＝t×天空＋a×天光色＋b×陽光色，t≤1，非負；湊不齊的放進 rest"""
        B = np.stack([self.S0, self.A, self.W], -1); y = self.L; wt = 1 / np.maximum(y, y.max(-1, keepdims=True) * .05); Bw = B * wt[..., None]; yw = y * wt
        x = np.zeros(y.shape); x[..., 0] = 1.
        G = np.einsum("...ki,...kj->...ij", Bw, Bw) + np.eye(3) * 1e-6; r = np.einsum("...ki,...k->...i", Bw, yw)
        r[..., 0] += .02; G[..., 0, 0] += .02      # 分不出來時當成天空
        for _ in range(200):
            for i in range(3):
                x[..., i] = np.clip(x[..., i] + (r[..., i] - np.einsum("...j,...j->...", G[..., i, :], x)) / G[..., i, i], 0, 1. if i == 0 else 60.)
        # 太陽旁邊平滑的亮光是天空不是雲：顏色和模型差一點就會被當成雲，改了以後會出現一圈圈
        lum = np.log(np.maximum(y.sum(-1), 1e-3)); rough = nd.gaussian_filter(abs(nd.gaussian_gradient_magnitude(lum, 1.)), 2); ang = np.hypot(self.az * np.cos(np.radians(self.el)), self.el - self.sunel)
        near = self.isky & (((ang < 14) & (rough < .02)) | (self.el < 3.1)) & (self.key == "08"); x[near] = [1, 0, 0]
        x[~self.isky] = 0; self.t, self.a, self.b = (x[..., i:i + 1] for i in range(3)); self.rest = self.L - self.t * self.S0 - self.a * self.A - self.b * self.W

    def render(self, par=None, comp=None, cloud=None, add=None, thin=1., sea=1., raw=False):
        n = self.sky(par or {}, comp); c = dict(amb=1., warm=1.); c.update(cloud or {}); g = lambda v: (np.asarray(v, float)[..., None] if np.ndim(v) == 2 else np.asarray(v, float))
        S1 = self.field(n) * self.C; self.S1 = S1; A1, W1 = self._amb(n), self._warm(n)
        L = self.t * thin * S1 + self.a * A1 * g(c["amb"]) + self.b * W1 * g(c["warm"]) + self.rest * np.clip(S1 / self.S0, .2, 4)
        if add is not None:
            o = add(self, n); ad, mu = o if isinstance(o, tuple) else (o, 1.); L = L * g(mu) + ad
        L = np.where(self.isky[..., None], L, self.L); r = np.ones((self.w, 3))      # 海、島：照同一方位上方 1～25 度的平均變化
        m = self.isky & (self.el < 25)
        num = np.stack([nd.gaussian_filter1d((L[..., k] * m).sum(0), self.w / 30) for k in range(3)], -1); den = np.stack([nd.gaussian_filter1d((self.L[..., k] * m).sum(0), self.w / 30) for k in range(3)], -1)
        r = num / np.maximum(den, 1e-6); r = r * n.par["OceanReflection"] / self.S["par"]["OceanReflection"]
        L = np.where(self.sea[..., None], self.L * r[None] * sea, np.where(self.island[..., None], self.L * r.mean(0) ** .7, L)); L = np.maximum(L, 1e-3)
        if raw: return L, n
        # 泛光不變：已經在實拍裡。反推殘差照加，沒改動時和實拍相同
        return np.uint8(np.clip(n.display(L) + self.err, 0, 1) * 255 + .5)


def sheet(key, items, path, w=960):
    """參考照片、認可版、各種試法排在一起。items＝[(名字, 圖陣列)]"""
    from PIL import ImageDraw, ImageFont
    import glob
    R = glob.glob(f"/mnt/project-files/ue_cloud_refs/導演_1224/{key}_*")[0]; h = w * 9 // 16; ref = Image.open(R).convert("RGB"); ref.thumbnail((w, h))
    base = Image.open(SHOTS[key]["img"]).convert("RGB").resize((w, h)); al = [("參考照片", ref), ("認可的 r18 實拍", base)] + [(n, Image.fromarray(i).resize((w, h))) for n, i in items]
    try: F = ImageFont.truetype(next(iter(glob.glob("/usr/share/fonts/**/wqy*.ttc", recursive=True))), 24)
    except StopIteration: F = ImageFont.load_default()
    c = Image.new("RGB", (w * 2 + 10, (h + 40) * ((len(al) + 1) // 2)), (24, 24, 26)); d = ImageDraw.Draw(c)
    for i, (n, im) in enumerate(al):
        x, y = i % 2 * (w + 10), i // 2 * (h + 40); d.text((x + 6, y + 6), n, font=F, fill="white"); c.paste(im, (x, y + 38))
    c.save(path, quality=92)
