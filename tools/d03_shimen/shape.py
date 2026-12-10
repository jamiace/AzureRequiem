#!/usr/bin/env python3
"""46.22：石門細部區的人工構造造形（地形）＋ 構造物資料（src/world/d03ShimenStructs.ts）。
位置全部從國土測繪中心正射影像（z18 拼圖像素，geo.py）量；高程：DTM（內政部 20 m）＋公開資料（壩頂 EL 253、溢洪道堰頂 EL 235）。
輸入 base.npy（build_dem.py）→ 輸出 shaped.npy、d03ShimenStructs.ts。高度：遊戲原始高度＝真實 × 2。"""
import json, math, os, sys
import numpy as np
from scipy import ndimage as nd
import shapely
from shapely.geometry import Polygon as _Poly
class Path:
    def __init__(self, pts): self.p = _Poly(pts)
    def contains_points(self, xy): return shapely.contains_xy(self.p, xy[:, 0], xy[:, 1])
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from geo import px2ll, ll2g
X0, Z0, ST = -37376.0, 74752.0, 8.0
SRC = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
h = np.load('/home/user/geo/shimen/base.npy'); NZ, NX = h.shape
dem = np.load('/home/user/geo/shimen/dem_raw.npy')
GX, GZ = np.meshgrid(X0 + np.arange(NX) * ST, Z0 + np.arange(NZ) * ST)
def G(X, Y): return ll2g(*px2ll(X, Y))
def Gs(pts): return [G(*p) for p in pts]
C1 = (3701.33, 5560.85)      # 溢洪道特寫的原點（全圖像素）
def c1(x, y): return G(C1[0] + x, C1[1] + y)
def demAt(x, z): return float(nd.map_coordinates(dem, [[(z - Z0) / ST], [(x - X0) / ST]], order=1)[0])
def seg_dist(P, x, z):
    """點 (x, z) 陣列到折線 P 的距離與沿線位置（公尺）"""
    best = np.full(x.shape, 1e9); along = np.zeros(x.shape); acc = 0.0
    for (ax, az), (bx, bz) in zip(P[:-1], P[1:]):
        dx, dz = bx - ax, bz - az; L2 = dx * dx + dz * dz; L = math.sqrt(L2)
        t = np.clip(((x - ax) * dx + (z - az) * dz) / L2, 0, 1)
        d = np.hypot(ax + dx * t - x, az + dz * t - z)
        m = d < best; best[m] = d[m]; along[m] = acc + t[m] * L; acc += L
    return best, along
def window(P, r):
    xs = [p[0] for p in P]; zs = [p[1] for p in P]
    i0 = max(0, int((min(xs) - r - X0) / ST)); i1 = min(NX, int((max(xs) + r - X0) / ST) + 2)
    j0 = max(0, int((min(zs) - r - Z0) / ST)); j1 = min(NZ, int((max(zs) + r - Z0) / ST) + 2)
    return slice(j0, j1), slice(i0, i1)
def smooth01(t): t = np.clip(t, 0, 1); return t * t * (3 - 2 * t)

# ---------------------------------------------------------------- 壩頂（土石壩）：桃 63 壩頂道路，量自正射影像
CREST_EL = 253.0 * 2      # 原始高度（真實 EL 253 m；DTM 壩頂 254）
crest = Gs([(3228.6, 6748.6), (3292.9, 6777.1), (3435.7, 6805.7), (3578.6, 6834.3), (3664.3, 6851.4), (3764.3, 6860.0), (3892.9, 6848.6), (4007.1, 6822.9), (4078.6, 6791.4), (4150.0, 6755.7)])
DAM_END = 3800.0      # 壩體（堆石）只到這裡（全圖 X），再往東是山腳和溢洪道的路
sl = window(crest, 120)
x, z = GX[sl], GZ[sl]; d, s = seg_dist(crest, x, z)
w = 1 - smooth01((d - 14) / 70)      # 壩頂兩側 14 m（遊戲）平整，往外 70 m 漸變回 DTM
hh = h[sl]; hh[:] = np.where(d < 160, hh + (CREST_EL - hh) * w, hh)

# ---------------------------------------------------------------- 溢洪道（6 門弧形閘門；洩槽往北到後池）
SILL_EL = 235.0 * 2; GATE_TOP = 246.0 * 2; PIER_TOP = 258.0 * 2; DECK_EL = CREST_EL
wallL = [c1(443.3, 816.7), c1(446.7, 1173.3)]
wallR = [c1(546.7, 816.7), c1(556.7, 906.7), c1(580.0, 1006.7), c1(600.0, 1073.3), c1(623.3, 1140.0), c1(636.7, 1173.3)]
piers = [c1(px, 1173.3) for px in (450.0, 480.0, 510.0, 543.3, 573.3, 603.3, 633.3)]
axis0 = ((wallL[1][0] + wallR[-1][0]) / 2, (wallL[1][1] + wallR[-1][1]) / 2)      # 閘門線中點
axis1 = ((wallL[0][0] + wallR[0][0]) / 2, (wallL[0][1] + wallR[0][1]) / 2)        # 洩槽北端中點
ax, az = axis1[0] - axis0[0], axis1[1] - axis0[1]; AL = math.hypot(ax, az); ux, uz = ax / AL, az / AL
# 底板縱斷面：DTM 沿中線取樣、平滑、只往下（閘門後 30 m 是堰頂平段）
ss = np.arange(0, AL + 1, 4.0)
prof = np.array([demAt(axis0[0] + ux * t, axis0[1] + uz * t) for t in ss])
prof = nd.uniform_filter1d(prof, 9, mode='nearest')
prof[0] = SILL_EL
for k in range(1, len(prof)): prof[k] = min(prof[k], prof[k - 1] - 0.05)
prof = np.where(ss < 30, SILL_EL - (ss / 30) ** 2 * 6, prof)      # 堰頂下游的圓弧段
for k in range(1, len(prof)): prof[k] = min(prof[k], prof[k - 1])
END_EL = float(prof[-1])
poly = Path(wallL + wallR[::-1])
sl = window(wallL + wallR, 40); x, z = GX[sl], GZ[sl]
inside = poly.contains_points(np.c_[x.ravel(), z.ravel()]).reshape(x.shape)
tt = np.clip((x - axis0[0]) * ux + (z - axis0[1]) * uz, 0, AL)
fl = np.interp(tt, ss, prof)
grown = nd.binary_dilation(inside, iterations=1)      # 牆外一格也壓低到底板（牆是立體模型，地面不能從牆裡穿出）
hh = h[sl]; hh[:] = np.where(grown, np.minimum(hh, fl - 1.0), hh)
# 靜水池（洩槽北端到後池）：壓到後池水位下
basin = [c1(440, 816), c1(552, 816), c1(600, 752), c1(560, 718), c1(420, 722), c1(395, 770)]
bp = Path(basin); sl = window(basin, 20); x, z = GX[sl], GZ[sl]
bi = bp.contains_points(np.c_[x.ravel(), z.ravel()]).reshape(x.shape)
hh = h[sl]; hh[:] = np.where(bi, np.minimum(hh, 272.0 - 14), hh)
# 閘門上游（湖側）引水渠：堰頂高度以下壓到堰頂
appr = [c1(447, 1173), c1(637, 1173), c1(660, 1260), c1(430, 1260)]
ap = Path(appr); sl = window(appr, 20); x, z = GX[sl], GZ[sl]
ai = ap.contains_points(np.c_[x.ravel(), z.ravel()]).reshape(x.shape)
hh = h[sl]; hh[:] = np.where(ai, np.minimum(hh, SILL_EL - 2), hh)

# ---------------------------------------------------------------- 後池堰（後池大橋在堰頂上）
W0 = (4820.0, 3712.0)
def cw(x, y): return G(x, y)
weirA, weirB = cw(5353, 4079), cw(5831, 4579)      # 上游緣（西北端、東南端）
wx, wz = weirB[0] - weirA[0], weirB[1] - weirA[1]; WL = math.hypot(wx, wz)
nx_, nz_ = wz / WL, -wx / WL      # 法線：要指向下游（東北）
mid = ((weirA[0] + weirB[0]) / 2, (weirA[1] + weirB[1]) / 2)
if demAt(mid[0] + nx_ * 150, mid[1] + nz_ * 150) > demAt(mid[0] - nx_ * 150, mid[1] - nz_ * 150): nx_, nz_ = -nx_, -nz_
WEIR_W = 48.0 * 2; WEIR_CREST = 137.5 * 2; WEIR_TOE = 124.0 * 2
corners = [weirA, weirB, (weirB[0] + nx_ * WEIR_W, weirB[1] + nz_ * WEIR_W), (weirA[0] + nx_ * WEIR_W, weirA[1] + nz_ * WEIR_W)]
wp = Path(corners); sl = window(corners, 30); x, z = GX[sl], GZ[sl]
wi = nd.binary_dilation(wp.contains_points(np.c_[x.ravel(), z.ravel()]).reshape(x.shape), iterations=1)
along_n = (x - weirA[0]) * nx_ + (z - weirA[1]) * nz_
hh = h[sl]; hh[:] = np.where(wi, np.minimum(hh, WEIR_CREST - np.clip(along_n / WEIR_W, 0, 1) * (WEIR_CREST - WEIR_TOE) - 1.5), hh)

np.save('/home/user/geo/shimen/shaped.npy', h)

# ---------------------------------------------------------------- 排洪隧道出口（OSM 排洪隧道的下游端；兩管）
tun = [ll2g(121.25263, 24.81539), ll2g(121.25232, 24.81526)]
out = dict(
    crest=[[round(p[0], 1), round(p[1], 1)] for p in crest], crestEl=CREST_EL, damEndX=round(G(DAM_END, 6860)[0], 1),
    spill=dict(wallL=[[round(a, 1) for a in p] for p in wallL], wallR=[[round(a, 1) for a in p] for p in wallR], piers=[[round(a, 1) for a in p] for p in piers],
               axis0=[round(a, 1) for a in axis0], axis1=[round(a, 1) for a in axis1], prof=[round(float(v), 1) for v in prof[::2]], profStep=8.0,
               sill=SILL_EL, gateTop=GATE_TOP, pierTop=PIER_TOP, deck=DECK_EL),
    weir=dict(a=[round(a, 1) for a in weirA], b=[round(a, 1) for a in weirB], n=[round(nx_, 4), round(nz_, 4)], w=WEIR_W, crest=WEIR_CREST, toe=WEIR_TOE),
    tunnels=[[round(a, 1) for a in p] for p in tun],
)
with open(os.path.join(SRC, 'src/world/d03ShimenStructs.ts'), 'w', encoding='utf-8') as f:
    f.write('/** 由 tools/d03_shimen/shape.py 產生（46.22）。不要手動修改。石門大壩壩頂、溢洪道（洩槽牆、閘墩、縱斷面）、後池堰、排洪隧道出口；\n')
    f.write(' *  位置量自國土測繪中心正射影像，遊戲座標（水平 ×2）；高度是原始高度（真實 × 2，畫面高度＝原始 + 14）。 */\n')
    f.write('export const SHIMEN_ST = ' + json.dumps(out, separators=(',', ':')) + ';\n')
print('spill axis len', round(AL), 'end el', round(END_EL / 2, 1), 'weir len', round(WL), 'n', round(nx_, 2), round(nz_, 2))
