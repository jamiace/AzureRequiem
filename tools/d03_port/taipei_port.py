#!/usr/bin/env python3
"""46.62（導演：「台北港的貨櫃、吊車 要根據新的地圖去調整喔」）：台北港（八里）的貨櫃場與岸橋 → src/world/d03TaipeiPort.ts

原本（45.2x～46.60）Port03.ts 在港口細格（高 1.5 的格點）裡自己找：岸橋放在「背後 300 m 都是港區、前面是水、岸線大致平行寫死的主軸
（z < 5200 是 −15°、以南 −27°）」的地方，貨櫃照寫死的原點 (−7300, 3000)／(−7300, 7100) 鋪滿整個港區。46.19 換成真實岸線、
46.37 換成 z17 航照之後位置都對不上：岸橋排在北側外海的防波堤上、貨櫃鋪在車輛物流區、草地和 2024 航照上還是海的填海區。

這支照真實資料重放（和外圈港口 tools/d03_outer/ports.py → d03Ports.ts 同一個做法）：
  - 貨櫃場：OSM 名稱有「櫃」或 port=cargo 的範圍，且航照上看得到貨櫃（tpcommon.container_pixels）的才算（目前只有第一貨櫃儲運中心；
    其內的 C1 空櫃區、危險櫃區併入）。格位和 Port03.containerYard 同一套（沿軸 14 × PORT_K、垂直 3 × PORT_K，每 17 排留 3 排通道），
    軸 = 場的最小外接矩形長邊或短邊（取和航照上貨櫃條紋方向接近的那一個）；格子原點在一個區塊內平移，挑和航照貨櫃最吻合的；
    一列（14 排）裡航照上有貨櫃的比例 ≥ COL_MIN 才放。每排的底面（24.4 × 4.9 m）不壓水面、本體街巷（外推 2 m）、建築（外推 4 m）、
    機場鋪面，離水 ≥ APRON（碼頭邊留給岸橋與拖車道），且在場的範圍內（內縮 6 m）。
  - 岸橋：OSM 的 man_made=crane（台北港貨櫃碼頭 N3～N6 的 13 座 Bridge Crane），貼到遊戲的岸線上：海側的腳離岸 SET m、吊臂朝水面
    （岸線方向取 200 m 內岸線像素的主方向）；沿岸線每 CRANE_EVERY 座留一座（45.95 導演要減半時是 2；46.63 導演：「放13 座」，台北港改成 1，13 座全放）。
需要（先跑 tools/d03_port/dump_game.ts，打包指令見該檔開頭）：<GEO>/game_ground.bin、game_roads.json；<GEO>/osm.json、z17/*.jpg（GEO = D:/Azure_Requiem/_geo/taipeiport）。
另存：<GEO>/yard_polys.json（舊版檢查用）、photo_game4m.npy（航照重取樣快取）。
用法：python -I tools/d03_port/taipei_port.py；之後 test/taipeiport-audit.ts（遊戲端檢查、輸出擺放 json）→ python -I tools/d03_port/photo_audit.py <擺放.json>（航照比對）
"""
import json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy.ndimage import binary_dilation, distance_transform_edt, uniform_filter
import tpcommon as T

sys.stdout.reconfigure(encoding='utf-8')
PK = T.PORT_K
HL, HW = 6.1 * PK, 1.25 * PK      # 一個 40 呎貨櫃的半長、半寬（遊戲公尺；Port03.containerYard）
DU, DV = 14 * PK, 3 * PK          # 格位間距
APRON = 44.0                      # 離水至少 44 m（岸橋陸側的腳在 30 m、腳外 6 m 走道＋拖車道；碼頭邊是空的）【提案】
COL_MIN = 0.42                    # 一列航照有貨櫃的比例門檻【提案】
SET = 8.0                         # 岸橋海側的腳離岸（m；WorldView.ts portGround 的海側軌道畫在離水 7.5～8.5 m、陸側 37.5～38.5 m）
CRANE_EVERY = 1                   # 46.63（導演：「放13 座」）：台北港照 OSM 放滿 13 座（不再照 45.95 隔一座留一座）
OUT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'world', 'd03TaipeiPort.ts'))

G = T.Ground(); ph = T.photo_game(G)
cm, roi = T.container_pixels(G, ph)
blk = uniform_filter(cm.astype(np.float32), 5) >= 0.12           # 航照上的貨櫃區塊（20 m 窗內有貨櫃像素 12% 以上）
water = G.sd <= 0
dw = distance_transform_edt(~water) * G.step                       # 離水距離（m，4 m 格）
road = G.road_mask(pad=2.0)
bldp = binary_dilation(G.bld, iterations=1)
print('container px', int(cm.sum()), 'blocks', int(blk.sum()), 'roads', len(G.roads))

def hull(pts):
    pts = sorted(set(pts))
    def half(seq):
        h = []
        for p in seq:
            while len(h) >= 2 and (h[-1][0] - h[-2][0]) * (p[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (p[0] - h[-2][0]) <= 0: h.pop()
            h.append(p)
        return h
    lo, up = half(pts), half(pts[::-1]); return lo[:-1] + up[:-1]
def mrr_axis(P):
    """最小外接矩形：回傳（長邊角度°，短邊角度°）"""
    H = hull([(round(x, 2), round(z, 2)) for x, z in P]); best = None
    for i in range(len(H)):
        a = math.atan2(H[(i + 1) % len(H)][1] - H[i][1], H[(i + 1) % len(H)][0] - H[i][0]); c, s = math.cos(a), math.sin(a)
        u = [x * c + z * s for x, z in H]; v = [-x * s + z * c for x, z in H]
        A = (max(u) - min(u)) * (max(v) - min(v))
        if best is None or A < best[0]: best = (A, a, max(u) - min(u), max(v) - min(v))
    _, a, lu, lv = best
    if lv > lu: a += math.pi / 2
    f = lambda d: ((math.degrees(d) + 90) % 180) - 90
    return f(a), f(a + math.pi / 2)
def stripe_axis(mask):
    """貨櫃條紋的長軸方向（°）：結構張量（梯度的主方向和條紋垂直）"""
    f = uniform_filter(mask.astype(np.float32), 3)
    gz, gx = np.gradient(f)
    jxx, jzz, jxz = (gx * gx).sum(), (gz * gz).sum(), (gx * gz).sum()
    th = 0.5 * math.atan2(2 * jxz, jxx - jzz)                      # 梯度主方向
    return ((math.degrees(th + math.pi / 2) + 90) % 180) - 90
def adiff(a, b): d = abs(a - b) % 180; return min(d, 180 - d)

# ---- 貨櫃場
els = T.osm()
yards_src = []
for e in els:
    t = e.get('tags', {})
    if e['type'] != 'way' or 'geometry' not in e or 'building' in t or 'highway' in t: continue
    nm = t.get('name', '')
    if not ('櫃' in nm or t.get('port') == 'cargo'): continue
    P = T.way_xy(e)
    if len(P) < 4 or P[0] != P[-1]: continue
    pm = T.poly_mask(G, [P])
    c = int((cm & pm).sum()) * G.step ** 2
    print('候選', e['id'], nm, '面積', int(pm.sum() * G.step ** 2), '航照貨櫃', c)
    if c < 5000: continue
    yards_src.append((e['id'], nm, P, pm))
# 小場在大場裡面（C1 空櫃區、危險櫃區在第一貨櫃儲運中心裡）：併入大場
yards_src.sort(key=lambda y: -y[3].sum())
sel = []
for y in yards_src:
    if any((y[3] & s[3]).sum() > 0.6 * y[3].sum() for s in sel): print('  併入大場', y[1]); continue
    sel.append(y)

yards, polys = [], []
for yi, (wid, nm, P, pm) in enumerate(sel):
    inner = T.poly_mask(G, [P], inset=6.0)
    okpx = inner & ~water & ~road & ~bldp & ~G.apt & (dw >= APRON)
    la, sa = mrr_axis(P); st = stripe_axis(cm & pm)
    ax = la if adiff(la, st) <= adiff(sa, st) else sa
    print(nm, '外接矩形長邊', round(la, 2), '短邊', round(sa, 2), '航照條紋', round(st, 2), '→ 軸', round(ax, 2))
    a = math.radians(ax); ux, uz, vx, vz = math.cos(a), math.sin(a), -math.sin(a), math.cos(a)
    cx = float(np.mean([p[0] for p in P])); cz = float(np.mean([p[1] for p in P]))
    rad = max(math.hypot(x - cx, z - cz) for x, z in P) + 50
    nu, nv = int(rad / DU) + 1, int(rad / DV / 17) + 1
    IU, BV, R = np.meshgrid(np.arange(-nu, nu + 1), np.arange(-nv, nv + 1), np.arange(14), indexing='ij')
    FP = [(0, 0), (-HL, -HW), (HL, -HW), (-HL, HW), (HL, HW), (0, -HW), (0, HW), (-HL / 2, 0), (HL / 2, 0)]
    best = None
    for ou in np.arange(0, DU, 4.0):
        for ov in np.arange(0, 17 * DV, 3.0):
            u = IU * DU + ou; v = (BV * 17 + R) * DV + ov
            X = cx + ux * u + vx * v; Z = cz + uz * u + vz * v
            ok = np.ones(X.shape, bool)
            for du, dv in FP: ok &= G.at(okpx, X + ux * du + vx * dv, Z + uz * du + vz * dv, False)
            ph_ = G.at(blk, X, Z, False)
            frac = (ph_ & ok).sum(-1) / np.maximum(ok.sum(-1), 1)
            keep = (frac >= COL_MIN) & (ok.sum(-1) >= 4)
            rows = ok & keep[..., None]
            sc = (ph_ & rows).sum() - 0.6 * (~ph_ & rows).sum()
            if best is None or sc > best[0]: best = (sc, ou, ov, rows, X, Z)
    sc, ou, ov, rows, X, Z = best
    ox, oz = cx + ux * ou + vx * ov, cz + uz * ou + vz * ov           # 格子原點平移到最吻合的位置
    cells = []
    for i, j, r in zip(*np.nonzero(rows)):
        cells += [int(IU[i, j, r]), int(BV[i, j, r] * 17 + r)]
    axk = round(ax + yi * 1e-3, 4)                                     # 各場的軸角錯開一點（containerYard 用軸角分列）
    y = float(np.percentile(G.gh[pm & ~water], 90)) + 0.05
    yards.append({'n': nm, 'ax': axk, 'cx': round(ox, 1), 'cz': round(oz, 1), 'y': round(max(4.2, y), 2), 'c': cells})
    polys.append([round(v, 1) for p in P for v in p])
    print('  原點平移', ou, ov, '吻合分數', round(float(sc)), '排數', len(cells) // 2, '列數', int((rows.sum(-1) > 0).sum()))

# ---- 岸橋
wpx = np.argwhere(water & binary_dilation(~water, iterations=1))       # 岸線（水那一側的像素）
wxz = np.stack([G.x0 + (wpx[:, 1] + 0.5) * G.step, G.z0 + (wpx[:, 0] + 0.5) * G.step], 1)
def sdat(x, z):
    """到岸距離（4 m 格雙線性內插，和遊戲的 d03ShoreDist 一致到 ±1 m）"""
    u = (x - G.x0) / G.step - 0.5; v = (z - G.z0) / G.step - 0.5; i = int(math.floor(u)); j = int(math.floor(v)); a = u - i; b = v - j
    if i < 0 or j < 0 or i + 1 >= G.nx or j + 1 >= G.nz: return -127.0
    D = G.sd
    return float((D[j, i] * (1 - a) + D[j, i + 1] * a) * (1 - b) + (D[j + 1, i] * (1 - a) + D[j + 1, i + 1] * a) * b)
near_yard = binary_dilation(np.any([s[3] for s in sel], 0), iterations=int(250 / G.step))
src = []
for e in els:
    t = e.get('tags', {})
    if e['type'] == 'node' and t.get('man_made') == 'crane':
        x, z = T.g(e['lon'], e['lat'])
        # 只要貨櫃場（含外推 250 m）附近的（多功能多用途開發區的 5 座是風機組裝場的吊車，不是岸橋）
        if G.at(near_yard, np.array([x]), np.array([z]), False)[0]: src.append((e['id'], x, z))
cr = []
for nid, x, z in src:
    d2 = (wxz[:, 0] - x) ** 2 + (wxz[:, 1] - z) ** 2; k = int(np.argmin(d2))
    sx, sz = wxz[k]; loc = wxz[d2 < 200 ** 2]
    c = loc - loc.mean(0); w, V = np.linalg.eigh(c.T @ c); tx, tz = V[:, 1]       # 岸線方向
    nx, nz = -tz, tx
    if sdat(sx + nx * 60, sz + nz * 60) > sdat(sx - nx * 60, sz - nz * 60): nx, nz = -nx, -nz      # 法線朝水面
    # 岸線上最近的點：沿法線往陸地走到到岸距離 = SET
    px, pz = sx, sz
    for s in np.arange(0, 80, 0.25):
        if sdat(sx - nx * s, sz - nz * s) >= SET: px, pz = sx - nx * s, sz - nz * s; break
    yaw = math.atan2(nx, nz)
    cr.append([float(px), float(pz), yaw, float((px - src[0][1]) * tx + (pz - src[0][2]) * tz)])
cr.sort(key=lambda q: q[3])
keep = []
for i, q in enumerate(cr):
    if i % CRANE_EVERY: continue
    x, z, yaw, _ = q; c, s = math.cos(yaw), math.sin(yaw)
    W = lambda lx, lz: sdat(x + lx * c + lz * s, z - lx * s + lz * c)
    legs = min(W(-9, 0), W(9, 0), W(-9, -30), W(9, -30)); tip = max(W(0, 40), W(0, 60))
    if legs <= 0 or tip >= 0: print('  岸橋不合格（腳', legs, '吊臂', tip, '）', x, z); continue
    gy = float(G.at(G.gh, np.array([x - s * 15]), np.array([z - c * 15]), 0)[0])
    keep.append([round(x, 1), round(z, 1), round(yaw, 4), round(max(4.2, gy + 0.05), 2)])
print('OSM 岸橋', len(src), '→ 保留（CRANE_EVERY）', len(keep))

with open(OUT, 'w', encoding='utf-8', newline='\n') as fo:
    fo.write('// 46.62：tools/d03_port/taipei_port.py 產生（OpenStreetMap 貢獻者，ODbL；航照：內政部國土測繪中心）。台北港（八里）的貨櫃場與岸橋，遊戲座標。\n')
    fo.write('/** 貨櫃場：ax 軸角（度）、(cx, cz) 格子原點、y 地面高、c = [iu, iv, …]（位置 = 原點 + 軸向 iu × 14 × PORT_K + 垂直 iv × 3 × PORT_K；iv % 17 < 14） */\n')
    fo.write('export const TP_YARDS: { n: string; ax: number; cx: number; cz: number; y: number; c: number[] }[] = ' + json.dumps(yards, ensure_ascii=False, separators=(',', ':')) + ';\n')
    fo.write('/** 岸橋：[x, z, yaw, 地面高]（局部 +z 朝水面，海側的腳在局部 z = 0） */\n')
    fo.write('export const TP_CRANES: number[][] = ' + json.dumps(keep, separators=(',', ':')) + ';\n')
    fo.write('/** 貨櫃場範圍（OSM，[x0, z0, x1, z1, …]）：檢查用（test/taipeiport-audit.ts） */\n')
    fo.write('export const TP_YARD_POLYS: number[][] = ' + json.dumps(polys, separators=(',', ':')) + ';\n')
json.dump(polys, open(os.path.join(T.GEO, 'yard_polys.json'), 'w'))
print('written', OUT, os.path.getsize(OUT))
