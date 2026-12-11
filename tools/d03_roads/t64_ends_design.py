#!/usr/bin/env python3
"""46.xx（導演：觀音山隧道南北兩端的台64 好好修好）：兩端縱斷面的設計，產生 src/world/d03T64EndsData.ts。
輸入：t64_ends_sample.ts 的取樣 JSON（OSM 中心線每 4 m 一點、畫出來的地形、是不是橋、原本的線）。
設計（每個方向一條，從洞口往外到接點；變數 = 每 4 m 的路面高，凸的分段二次函數，半光滑牛頓法，見 solve）：
  - 平順：相鄰兩段坡度差的平方和最小（豎曲線）。坡度上限 GMAX_N（北端 7%）／GMAX_S（南端 6.5%）。
  - 洞口：接水平的隧道路面（高度＝隧道路面、坡度 0；45.89 導演：隧道裡路面完全水平）。
  - 接點：北端接八里交流道（S69 尾、S68 頭）的高度與坡度；南端接觀音山交流道的平面路段（地面上 0.06 m）、坡度 = 地形坡度。
  - 地形：橋（OSM bridge）留 3 m（箱型梁 2.2 m）；平面路段（南端，72 m 粗格地形）路面不低於地形 0.3 m，並輕輕拉向地形（路堤不要無故墊高）；
    北端全線是橋、在 36 m 細格地形上，接點前有一道 12% 的山坡，照坡度上限會低於地形（路塹）：WorldView 把新線底下的地形壓到路面下 0.6 m
    （新線的 reach 放大，見 d03T64Ends.ts），所以只給輕的罰分。
  - 南端平面路段填土超過 FILL_MAX 的地方畫成橋。
輸出：新線（每 ~16 m 一點；平面路段 wall = 1、橋 wall = 0，在橋／平面交界切開）、拿掉的線、匝道 S283 尾端改成拋物線接新高度。
用法：python -I t64_ends_design.py SAMPLES_JSON OUT_TS REPORT_JSON
"""
import sys, json, math
import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla

GMAX = 0.065
GMAX_N = float(__import__('os').environ.get('T64_GMAXN', '0.07'))      # 北端：八里交流道接點（S69／S68，地面上 6～10 m）到洞口之間有一道 12% 的山坡，6.5% 會在接點前挖 17 m 深，7% 是 14 m
GMAX_S = float(__import__('os').environ.get('T64_GMAXS', '0.065'))         # 坡度上限（遊戲與真實同比例：地圖水平、垂直都放大 2 倍）
W_CURV = float(__import__('os').environ.get('T64_WC', '300'))        # 相鄰坡度差（每 4 m）的權重
FILL_MAX = 5.0
# 新線底下壓地形的範圍（路面邊往外 m，平的部分 = reach − 15；一般的線 15）。北端接點前的路塹最深 ~16 m，0.5 的邊坡要 ~35 m 才接回原地形，
#   36 m 格點之間的三角形也要壓得到；南端只有接點附近幾 m 的路塹，放大太多會把旁邊另一個方向的地形也壓低
REACH_N, REACH_S, REACH_TIE, TIE_LEN = 45, 20, 4, 32
W_HARD = 4000.0       # 端點高度、坡度
W_GRADE = 3000.0      # 超過坡度上限（每 1 的超過量）
W_LB_BRIDGE = 8.0     # 橋：低於「地形 + 3 m」的罰分
W_LB_NORTH = float(__import__('os').environ.get('T64_WLBN', '2.0'))      # 北端（細格地形，可以挖）
W_LB_GRADE = float(__import__('os').environ.get('T64_WLBG', '5'))    # 平面路段：低於地形 + 0.3 m 的罰分
W_PULL = 0.15         # 平面路段：拉向地形 + 0.5 m
CLR_BRIDGE, CLR_GRADE = 3.0, 0.3


def solve(u, y0, g0, yEnd, gEnd, lb, wlb, pull, wpull, hard=None):
    """u：每點離洞口的距離（往外）；y0、g0：洞口的高度與坡度（dy/du）；yEnd、gEnd：接點（gEnd = None 不限）。回傳每點的 y。
    凸的分段二次函數，半光滑牛頓法（每輪依目前的 y 重算哪些點低於下限、哪些段超過坡度上限，解一次稀疏線性系統，配合線搜尋）：
      ½·W_CURV²·Σ（相鄰坡度差）² + ½·W_HARD²·（端點高度、坡度的誤差）² + ½·Σ wpull²·(y − pull)²
      + ½·Σ wlb²·max(0, lb − y)²（hard 的點權重再放大）+ ½·W_GRADE²·Σ max(0, |坡度| − GMAX)²"""
    n = len(u); ds = np.diff(u)
    r, c_, v = [], [], []
    for i in range(1, n - 1):
        a1, a2 = 1 / ds[i - 1], 1 / ds[i]
        for cc, vv in ((i - 1, a1), (i, -(a1 + a2)), (i + 1, a2)): r.append(i - 1); c_.append(cc); v.append(W_CURV * vv)
    rows = [sp.csr_matrix((v, (r, c_)), shape=(n - 2, n))]; rhs = [np.zeros(n - 2)]
    def row(ent, b, w):
        rr = sp.csr_matrix(([w * vv for _, vv in ent], ([0] * len(ent), [cc for cc, _ in ent])), shape=(1, n)); rows.append(rr); rhs.append(np.array([w * b]))
    row([(0, 1.0)], y0, W_HARD); row([(0, -1 / ds[0]), (1, 1 / ds[0])], g0, W_HARD); row([(n - 1, 1.0)], yEnd, W_HARD)
    if gEnd is not None: row([(n - 2, -1 / ds[-1]), (n - 1, 1 / ds[-1])], gEnd, W_HARD)
    A0 = sp.vstack(rows).tocsr(); b0 = np.concatenate(rhs)
    H0 = (A0.T @ A0 + sp.diags(wpull ** 2)).tocsr(); r0 = A0.T @ b0 + wpull ** 2 * pull
    G1 = sp.diags([-1 / ds, 1 / ds], [0, 1], shape=(n - 1, n)).tocsr()
    wl = wlb * (np.where(hard, 10.0, 1.0) if hard is not None else 1.0)
    WG = W_GRADE
    def f(y):
        e = A0 @ y - b0; g = G1 @ y
        return 0.5 * e @ e + 0.5 * ((wpull * (y - pull)) ** 2).sum() + 0.5 * ((wl * np.maximum(0, lb - y)) ** 2).sum() + 0.5 * WG ** 2 * (np.maximum(0, np.abs(g) - GMAX) ** 2).sum()
    y = spla.spsolve(H0.tocsc(), r0)
    for it in range(200):
        g = G1 @ y
        L = lb > y; Jp = g > GMAX; Jm = g < -GMAX; J = Jp | Jm
        GJ = sp.diags(J.astype(float)) @ G1
        H = H0 + sp.diags(np.where(L, wl ** 2, 0)) + WG ** 2 * (GJ.T @ GJ)
        rr = r0 + np.where(L, wl ** 2 * lb, 0) + WG ** 2 * (G1.T @ (np.where(Jp, GMAX, 0) + np.where(Jm, -GMAX, 0)))
        yn = spla.spsolve(H.tocsc(), rr)
        f0 = f(y); t = 1.0; d = yn - y
        while f(y + t * d) > f0 + 1e-12 and t > 1e-4: t *= 0.5
        y = y + t * d
        if np.abs(t * d).max() < 1e-6: break
    return y


def stats(u, y, gmx, br):
    gr = np.diff(y) / np.diff(u)
    # 20 m 弦的坡度、坡度變化
    k = 5
    g20 = (y[k:] - y[:-k]) / (u[k:] - u[:-k])
    dg20 = np.abs(g20[k:] - g20[:-k]) if len(g20) > k else np.zeros(1)
    clr = y - gmx
    return dict(maxGrade=float(np.abs(g20).max()), maxGradeChange20=float(dg20.max()), minClear=float(clr.min()), minClearGrade=float(clr[br == 0].min()) if (br == 0).any() else None,
                maxFill=float(clr[br == 0].max()) if (br == 0).any() else None, maxCut=float(max(0.0, -(y - gmx).min())))


def main():
    S = json.load(open(sys.argv[1], encoding='utf8'))
    out_ts, rep_path = sys.argv[2], sys.argv[3]
    hw = S['hw']
    lines, report = [], {}
    newEnd = {}
    global GMAX
    for C in S['chains']:
        sm = C['samples']
        u = np.array([p['u'] for p in sm]); br = np.array([p['br'] for p in sm])
        G = np.array([p['g'] for p in sm])            # 7 個橫向位置：-hw-3, -hw, -hw/2, 0, hw/2, hw, hw+3
        gdeck = G[:, 1:6].max(1)
        north = C['key'][0] == 'N'
        GMAX = GMAX_N if north else GMAX_S
        yFlat = C['portal'][2]
        if north:
            # 北端：全線是橋（OSM bridge）。接點：S69／S68 的高度、坡度（往洞口為正 → dy/du = -grade）
            # 北端在細格地形上：路面寬內的上坡側由高架底下的壓平挖開（WorldView），下限用路中心的地形
            gC = G[:, 3]
            lb = gC + CLR_BRIDGE; wlb = np.full(len(u), W_LB_NORTH); pull = np.zeros(len(u)); wpull = np.zeros(len(u))
            yEnd, gEnd = C['tieInfo']['y'], -C['tieInfo']['grade']
            # 洞口接水平的隧道路面（45.89 導演：隧道裡路面完全水平；露天段照舊水平）
            y = solve(u, yFlat, 0.0, yEnd, gEnd, lb, wlb, pull, wpull)
            st = stats(u, y, gdeck, br)
        else:
            # 南端：洞口接水平的隧道路面；平面路段路堤（不低於地形），橋留 3 m；接點在平面路段（地面上 0.06）
            lb = np.where(br == 1, gdeck + CLR_BRIDGE, gdeck + CLR_GRADE)
            wlb = np.where(br == 1, W_LB_BRIDGE, W_LB_GRADE)
            pull = gdeck + 0.5; wpull = np.where(br == 0, W_PULL, 0.0)
            yEnd = C['tieGround'] + 0.06
            # 接點前 20 m 的地形坡度（平面路段接上去）
            k = min(5, len(u) - 1); gEnd = float((sm[-1]['g'][3] - sm[-1 - k]['g'][3]) / (u[-1] - u[-1 - k]))
            y = solve(u, yFlat, 0.0, yEnd, gEnd, lb, wlb, pull, wpull)
            # OSM 的平面路段，填土（路中心）超過 FILL_MAX 的地方畫成橋（地形資料和 OSM 的橋頭位置對不太上；高的擋土牆不像真的），前後各多 3 點。
            #   只改畫法（wall），縱斷面不重解（重解會因為橋的下限高 3 m 越墊越高）
            hi = (br == 0) & (y - G[:, 3] > FILL_MAX)
            if hi.any():
                hi = np.convolve(hi.astype(float), np.ones(7), 'same') > 0
                print('  ', C['key'], '平面改橋', int(((br == 0) & hi).sum()), '點')
                br = np.where(hi, 1, br)
            st = stats(u, y, gdeck, br)
        newEnd[C['key']] = float(y[-1])
        report[C['key']] = {'name': C['name'], **st, 'tieY': float(y[-1]), 'len': float(u[-1])}
        print(C['key'], C['name'], {k: (round(v, 4) if isinstance(v, float) else v) for k, v in st.items()})
        # 新線：每 ~16 m 一點，在橋／平面交界切開（交界點兩條線共用）；方向：北端東行、南端東行 = 往洞口／從洞口（照行車方向排點）
        idx = list(range(0, len(u), 4))
        if idx[-1] != len(u) - 1: idx.append(len(u) - 1)
        # 橋／平面交界
        cuts = [i for i in range(1, len(u)) if br[i] != br[i - 1]]
        # 南端：接點前 TIE_LEN 切成另一條線（reach 小：72 m 粗格上，接點附近的格點被壓低會把接點的平面道路一起拉低，越壓越低）
        tieCut = len(u) - 1 - TIE_LEN // 4 if not north else None
        if tieCut: cuts.append(tieCut)
        idx = sorted(set(idx) | set(cuts))
        segs, cur = [], [idx[0]]
        for i in idx[1:]:
            cur.append(i)
            if i in cuts: segs.append(cur); cur = [i]
        if len(cur) > 1: segs.append(cur)
        # 行車方向：東行北端（NE）往洞口（u 遞減）、西行北端（NW）從洞口往外、南端東行（SE）從洞口往外、南端西行（SW）往洞口
        rev = C['key'] in ('NE', 'SW')
        for sg in segs:
            wall = 0 if br[sg[0]] == 1 else 1      # 這一段（到下一個交界之前）的點都和第一點同類
            if sg[0] == tieCut: wall = 0 if br[sg[-1]] == 1 else 1
            if north: wall = 0
            pts = []
            for i in (reversed(sg) if rev else sg):
                yy = float(y[i]); g = min(float(sm[i]['g'][3]), yy - 0.62)
                # 南端接點（接平面道路）的最後一段貼地（hug：離地 < 0.6 m）：接點那一點的路面 = max(地面高, 畫出來的地形) + 0.06
                #   （roadJoin.structHugVertexY）。前一段高架會把接點附近的地形壓到路面下 ~0.6 m，地面高取路面 − 0.59 → 接點路面跟著畫出來的平面道路
                if not north and len(u) - 1 in sg and i in sorted(sg)[-2:]: g = yy - 0.59
                pts += [round(sm[i]['x'], 2), round(sm[i]['z'], 2), round(yy, 3), round(g, 3)]
            lines.append({'w': 2 * hw, 'wall': wall, 'reach': REACH_N if north else REACH_TIE if sg[0] == tieCut else REACH_S, 'pts': pts, 'chain': C['key']})
        report[C['key']]['profile'] = [[round(float(a), 1), round(float(b), 3), round(float(c), 3), int(d)] for a, b, c, d in zip(u, y, gdeck, br)]
    # 匝道 S283（從谷底爬上來、在 (4936, 15731) 併入）：原本爬到舊高架尾端的 152.4，現在接南端東行的新接點高度（低 20 m）。
    #   從某一點 k0 起改成拋物線、到接點坡度 0：y = T − a·(L − s)²；k0 挑「剩下的高差 / 剩下的長度」最接近原本坡度一半的點（坡度連續、單調）
    regrade = []
    for R in S['regrade']:
        P = np.array(R['pts'], float).reshape(-1, 4); n = len(P)
        T = newEnd['SE']; cur = float(P[-1, 2])
        cum = np.concatenate([[0], np.cumsum(np.hypot(np.diff(P[:, 0]), np.diff(P[:, 1])))]); Lt = cum[-1]
        best = None
        for k in range(1, n - 2):
            Lk = Lt - cum[k]; slope = (P[k + 1, 2] - P[k - 1, 2]) / (cum[k + 1] - cum[k - 1]); rise = T - P[k, 2]
            if slope <= 0 or rise <= 0: continue
            err = abs(rise / Lk - slope / 2)
            if best is None or err < best[0]: best = (err, k)
        k0 = best[1]; L = Lt - cum[k0]; a = (T - P[k0, 2]) / (L * L)
        for k in range(k0, n):
            yv = T - a * (Lt - cum[k]) ** 2
            P[k, 2] = yv; P[k, 3] = min(P[k, 3], yv - 0.62)
        P[-2:, 3] = P[-2:, 2] - 0.59      # 接點的最後一段貼地（同南端新線）
        regrade.append({'sig': R['sig'], 'pts': [round(float(v), 3) for v in P.reshape(-1)]})
        report['regrade_' + R['tag']] = {'from': cur, 'to': float(T), 'k0': int(k0), 'len': float(L), 'slope0': float(2 * a * L)}
        print('regrade', R['tag'], report['regrade_' + R['tag']])
    data = {'drop': [d['sig'] for d in S['drop']], 'regrade': regrade, 'lines': [{k: v for k, v in L.items() if k != 'chain'} for L in lines]}
    hdr = ('/**\n * tools/d03_roads/t64_ends_design.py 產生（46.xx）：觀音山隧道兩端的台64 新縱斷面（見 d03T64Ends.ts）。\n'
           ' *   drop = 拿掉的原本的線 [點數, 頭 x, z, 尾 x, z]；regrade = 改高度的線（觀音山交流道匝道 S283 尾端）；\n'
           ' *   lines = 新線（pts = [x, z, 路面高, 地面高] × n；wall 1 = 平面路段路堤、0 = 橋；reach = 底下壓地形的範圍）\n */\n')
    ts = hdr + 'export const T64_DATA: { drop: number[][]; regrade: { sig: number[]; pts: number[] }[]; lines: { w: number; wall: number; reach: number; pts: number[] }[] } = ' + json.dumps(data, separators=(',', ':')) + ';\n'
    open(out_ts, 'w', encoding='utf8', newline='\n').write(ts)
    json.dump(report, open(rep_path, 'w', encoding='utf8'), ensure_ascii=False)
    print('lines', len(lines), [(L['chain'], L['wall'], len(L['pts']) // 4) for L in lines])


if __name__ == '__main__':
    main()
