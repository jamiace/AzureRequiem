"""09split：看不見的遠方雲塔擋住低太陽，影子邊界＝平行太陽方位的一條世界直線（在雲底平面上），從畫面看就是從太陽往斜上方張開的分界。
apply(shot, **K) 回傳 render() 的參數字典。單獨試某一項用；成圖在 ../dusk_plus_run.py"""
import numpy as np
from scipy import ndimage as nd
UP = 2400 - .36 * 950 - 122        # A 層雲底高度－鏡頭（m）；和著色器 AzrKit_Shaft 用同一個 up
CAM = (-12.34, -3.01)          # 鏡頭在世界裡（km）：往太陽右方、往太陽。位置北 -40250 ft、東 10790 ft（pos_ft＝[北, 東, 高]），太陽方位約 268.7 度
D = dict(period=44., amt=1., side=1., km=-10.94, width=1.4, wave=.8, far0=10., far1=30., sun0=9., sun1=24., deep=(.38, .70, 1.12), rose=(1.00, .74, 1.05), keep=.04, fill=.52, fillw=.62, fillc=(1.05, 1.14, .55), flat=.35, air=0., airc=(.18, .36, .88), lift=1.2)

def ss(a, b, x): x = np.clip((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x)

def mask(s, k):
    """照得到＝1、影子裡＝0；另回傳水平距離 km、要補光的地方"""
    az, el = np.radians(s.az), np.radians(np.maximum(s.el, .3)); r = np.minimum(UP / np.tan(el), 90e3) / 1000
    lat, lon = r * np.sin(az), r * np.cos(az)          # lat：太陽右邊幾 km；lon：往太陽幾 km
    # 大起伏：兩個很慢的波（著色器裡一樣用 sin，不查貼圖），順太陽方向拉長
    la, lo = lat + CAM[0], lon + CAM[1]               # 世界座標（和著色器同一套）
    w = k["wave"] * (np.sin(lo / 5.1 + 1.19) * .6 + np.sin(lo / 2.3 + la * .35 + 7.63) * .3)
    P = k["period"]; u = k["side"] * (la - k["km"]) + w; u = u - P * np.round(u / P)      # 每 P 公里一明一暗，飛多遠都有
    x = np.where(u > 0, np.minimum(u, P / 2 - u), np.maximum(u, -P / 2 - u))
    # 帶寬隨距離略增：遠處邊界在畫面上不會變成一條細線
    W = k["width"] * (1 + r / 14.)
    lit = ss(-W, W, x)
    sh = (1 - lit) * (1 - ss(k["far0"], k["far1"], r))      # 遮的雲塔在遠方：比它更遠的地方照得到，海平線那條金色留著
    an = np.degrees(np.arccos(np.clip(np.sin(el) * np.sin(np.radians(s.sunel)) + np.cos(el) * np.cos(np.radians(s.sunel)) * np.cos(az), -1, 1)))
    g = ss(k["sun0"], k["sun1"], an)
    return 1 - sh * g, r, (1 - sh) * g      # 太陽旁邊的光暈在影子前面，不壓

def apply(s, **kw):
    k = dict(D, **kw); M, r, Lt = mask(s, k); S = (1 - M) * k["amt"]; S = S[..., None]; f = s.f; v = lambda x: np.array(x)
    # 影子裡的天光：抬頭深藍，往下往太陽轉紫（遠處照亮的空氣染上來）
    ro = (ss(4, 20, r)[..., None] * (.35 + .65 * f ** 3)); deep = v(k["deep"]) * (1 - ro) + v(k["rose"]) * ro
    am = np.median(s.a[s.isky & (s.a[..., 0] > .1)]); fl = (np.maximum(s.a, .05) / am) ** (-k["flat"]); fl = np.clip(fl, .6, 1.7)
    L = k["amt"] * (Lt * (1 - ss(12, 32, r)))[..., None]; F = L * k["fill"]      # 照得到、又不是遠方：暗塊補進陽光色，碎塊連成一片
    amb = (1 - S) * (1 - F + F * k["fillw"] * v(k["fillc"]) * s.W / s.A) + S * deep * fl
    warm = (1 - S * (1 - k["keep"])) * (1 + L * (k["lift"] - 1)) + S * (1 - k["keep"]) * .55 * deep * s.A / s.W
    if not k["air"]: return dict(cloud=dict(amb=amb, warm=warm))      # 預設不動天空：壓暗天空要多一層空氣、比較花時間，畫面差別很小
    a = S * k["air"]; ac = v(k["airc"]) * (1 - ro) + v((.55, .36, .70)) * ro
    thin = 1 - a + a * ac * s.A * 2.2 / s.S0      # 影子裡的空氣：吃掉一部分後面的天空，換成很淡的深藍
    return dict(cloud=dict(amb=amb, warm=warm), thin=thin)
