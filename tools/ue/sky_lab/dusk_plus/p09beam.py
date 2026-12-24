"""09beam：日落 09 的 A 寬斜光、B 海平線濃橘＋上段藍紫。
單獨試某一項用；成圖在 ../dusk_plus_run.py"""
import numpy as np

BEAM = dict(amt=1.35, period=60., h=20., off=22., side=.45, wide=.42, edge=.03, air=.36, gain=.55, dark=.34, lo=(15., 5.0, 4.3), hi=(14.5, 6.8, 3.5))
SKY = dict(par=dict(SkyDuskRayleigh=.054, SkyDuskOzone=.0050))
ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def beam(az, el, sunel, cam=(0., .122), B=BEAM):
    """az＝離太陽的方位（右＋）、el、sunel（度）；cam＝(垂直太陽方位的水平位置 km，往右＋；高度 km)。回傳 (光 0～1, 影 0～1, 離太陽的角度)"""
    a, e, s = np.radians(az), np.radians(el), np.radians(max(sunel, 2.6))
    x, y, z = np.cos(e) * np.sin(a), np.cos(e) * np.cos(a), np.sin(e)          # 右、往太陽、上
    c = y * np.cos(s) + z * np.sin(s); v = z * np.cos(s) - y * np.sin(s); sn = np.hypot(x, v); an = np.degrees(np.arctan2(sn, c))
    th = np.arctan2(x, v)                                                     # 繞著太陽轉的角度，0＝正上方，右＋
    u = (cam[0] - B["off"]) / B["period"]; n0 = np.floor(u + .5); L = 0.; D = 0.
    for i in (-1, 0, 1):
        dx = (n0 + i - u) * B["period"]; H = B["h"] - cam[1]
        q = th - np.arctan2(dx, H); q = np.arctan2(np.sin(q), np.cos(q))        # 視線與「太陽＋擋光點」平面的夾角
        w = np.exp(-(dx / B["period"] / B["side"]) ** 2 * .5)
        L = L + w * ss(-B["edge"], B["edge"], q) * np.exp(-(np.maximum(q, 0) / B["wide"]) ** 2 * 2)
        D = D + w * ss(B["edge"], -B["edge"], q) * np.exp(-(np.minimum(q, 0) / .9) ** 2 * 2)
    return L, D, an, x, v


def addA(B=BEAM):
    def f(s, n):
        L, D, an, x, v = beam(s.az, s.el, s.sunel, B=B)
        lum = float(n.irradiance(2.4) @ [.2126, .7152, .0722])
        g = ss(5, 20, an) * (.35 + .65 * np.exp(-an / 45.)) * (1 - ss(60, 110, an)) * ss(3, 14, s.el)
        far = ss(12, 50, an)[..., None]; col = np.array(B["lo"]) * (1 - far) + np.array(B["hi"]) * far
        ad = lum * .9 / (2 * np.pi) * .16 * B["air"] * 6.25 * B["amt"] * (L * g)[..., None] * col
        m = B["amt"] * g[..., None] * (1 - s.t)                               # 只改雲；雲縫裡的天空不壓暗
        mu = 1 + m * L[..., None] * B["gain"] * np.array([1., .75, .35]) - m * np.minimum(D, 1)[..., None] * B["dark"] * np.array([1., .85, .5])
        return ad, np.maximum(mu, 0)
    return f


def recipe_A(shot, **k): return dict(add=addA(dict(BEAM, **k)))
def recipe_B(shot): return SKY
def apply(shot): return dict(recipe_B(shot), **recipe_A(shot))
