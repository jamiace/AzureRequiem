#!/usr/bin/env python3
"""⑦全圖單一系統：分區與航照的自動檢查（只讀檔、不開遊戲）。每項印 PASS／FAIL／未建立 和數字，有 FAIL 時結束碼 1。
  C1 分區網格：zone_grid.json（zone_grid.py 從 WorldCover 重算）逐格＝zone_grid_ref.txt（導演 12-15 定案、協調者算的網格）。
  C2 每格等級：由比例重新套門檻（≥0.25 → 1、≥0.06 → 2、其他陸地 → 3、沒陸地 → 0）＝json 裡的代碼。
  C3 執行端分區表：src/world/d03ZoneMeta.ts（階段 a 產生；ZONE_CODES 98×97 字）＝網格。還沒有就寫「未建立」。
  C4 航照資料等級：每塊 z17 的資料等級（q＝1、r＝2、沒有＝只有遠景 3）不可比它蓋到的任何陸地格粗；
     每個 2 km 陸地格實際畫出的解析度（階段 a 前＝z17 塊的等級；階段 a 後＝分區表夾住）和分區一致的格數；細部區自己的航照蓋掉的格數。
  C5 0.5 m 九處：PHOTO05_RUNS 和 zones05_ref.json（12-11 定案、46.56 產出）完全相同、每格落在所屬那一處的外框內、不碰二重疏洪道【提案：用 D03.ts 的疏洪道圓形近似】；
     每格都有 z18 塊（p_）蓋到（不是靠細部區航照）。
  C6 遠景層：有陸地的 z17 格所在的遠景塊都有檔案。
用法：python -I zone_check.py <zone_grid.json>
  環境變數 TIERS_DIR：要檢查的 photo_tiers 資料夾（預設＝目前部署的；階段 a 產出的鏡像在 .tmp/deploy/assets_local/photo_tiers）；
  ZONE_MINPX：小於這麼多陸地像素（1 像素約 77 m²）的交集不要求航照（預設 100，外海礁岩）。"""
import os, sys, json, re, math, hashlib
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
GAME = os.environ.get('AZR_GAME', 'D:/GitHub/AzureRequiem')
TIERS = os.environ.get('TIERS_DIR', os.path.join(GAME, 'assets_local/photo_tiers'))
BODY_F = os.path.join(GAME, 'source/assets/terrain/photoF')
QC, FC, IN18 = 4032, 16128, 2016
DETAIL = {'shimen': (-37376, 74752, 2048, 11, 6), 'keelung': (64800, 2048, 2048, 7, 9), 'feitsui': (27136, 51200, 2048, 8, 6), 'hsinchu': (-91136, 76800, 2048, 9, 9)}
FLOODWAY = (12500, 21000, 2600)      # src/game/D03.ts「三重北側、二重疏洪道」的圓（遊戲 m）【提案：之後換成 OSM 外形】
def ij(s): a = s.replace('m', '-').split('_'); return int(a[0]), int(a[1])
bad = 0
def rep(name, ok, msg):
    global bad
    tag = 'PASS' if ok is True else 'FAIL' if ok is False else ok
    if ok is False: bad += 1
    print(f'[{tag}] {name}：{msg}')

def main():
    Z = json.load(open(sys.argv[1], encoding='utf-8')); code = Z['code']; NC, NR = Z['nc'], Z['nr']
    # C1
    ref = {}
    for ln in open(os.path.join(HERE, 'zone_grid_ref.txt'), encoding='utf-8'):
        if ln[:1].isdigit(): r, s = ln.split(); ref[int(r)] = s
    d1 = [(r, c) for r in range(NR) for c in range(NC) if int(ref.get(r, '0' * NC)[c]) != code[r][c]]
    rep('C1 分區網格＝定案網格', not d1, f'{NR}×{NC} 格，不同 {len(d1)} 格 {d1[:10]}')
    # C2
    d2 = []
    for r in range(NR):
        for c in range(NC):
            q, L = Z['ratio'][r][c], Z['land_px'][r][c]
            want = 0 if not L else 1 if Z['built_px'][r][c] / L >= 0.25 else 2 if Z['built_px'][r][c] / L >= 0.06 else 3
            if want != code[r][c]: d2.append((r, c))
    n = {k: sum(1 for r in range(NR) for c in range(NC) if code[r][c] == k) for k in (1, 2, 3)}
    rep('C2 每格門檻', not d2, f'市區 {n[1]}、郊區 {n[2]}、4 m 以上 {n[3]} 格；陸地 km² {Z["totals_km2"]}；不符 {len(d2)}')
    # C3
    zm = os.path.join(SRC, 'src/world/d03ZoneMeta.ts'); zcodes = None
    if os.path.exists(zm):
        m = re.search(r"ZONE_CODES = '(\d+)'", open(zm, encoding='utf-8').read()); zcodes = m.group(1) if m else ''
        d3 = [k for k in range(NR * NC) if k >= len(zcodes) or int(zcodes[k]) != code[k // NC][k % NC]]
        rep('C3 執行端分區表', not d3, f'不同 {len(d3)} 格')
    else: rep('C3 執行端分區表', '未建立', 'src/world/d03ZoneMeta.ts 還沒有（階段 a 產生）')
    # C4：資料等級
    m17 = open(os.path.join(SRC, 'src/world/d03Photo17Meta.ts'), encoding='utf-8').read()
    gi = lambda k: int(m17.split(f'{k} = ')[1].split(',')[0].split(';')[0])
    QI0, QJ0, QNI, QNJ = gi('Q_I0'), gi('Q_J0'), gi('Q_NI'), gi('Q_NJ')
    u17 = os.path.join(SRC, 'src/render/d03Photo17Urls.ts')      # 46.57 的打包清單（⑦階段 a 起刪掉，全部在 list.json）
    qt = re.search(r"Q_TIER = '(\d+)'", open(u17, encoding='utf-8').read()) if os.path.exists(u17) else None
    data = {}
    if qt:
        qt = qt.group(1)
        for b in range(QNJ):
            for a in range(QNI):
                t = int(qt[b * QNI + a])
                if t in (1, 2): data[(QI0 + a, QJ0 + b)] = t
    LT = json.load(open(os.path.join(TIERS, 'list.json'), encoding='utf-8'))
    for n_ in LT.get('q', []): data[ij(n_[2:])] = 1
    for n_ in LT.get('r', []): data[ij(n_[2:])] = 2
    need = {}; cellt = {}; MINPX = int(os.environ.get('ZONE_MINPX', '100'))
    for r, c, i, j, px in Z['z17_pairs']:
        if not code[r][c] or px < MINPX: continue
        need[(i, j)] = min(need.get((i, j), 9), code[r][c]); cellt.setdefault((r, c), []).append((i, j))
    coarse = [k for k, t in need.items() if data.get(k, 3) > t]
    rep('C4a z17 資料夠細', not coarse, f'{len(need)} 塊有陸地；比所需粗的 {len(coarse)} 塊（2.2→1.1 或 4→更細）')
    det_box = [(a, b, a + t * nx, b + t * nz) for (a, b, t, nx, nz) in DETAIL.values()]
    def in_det(i, j):
        x, z = (i + 0.5) * QC, (j + 0.5) * QC
        return any(a <= x < c and b <= z < d for a, b, c, d in det_box)
    exact = finer = coarser = mixed = det = 0
    for (r, c), ks in cellt.items():
        if qt and any(in_det(i, j) for i, j in ks): det += 1; continue      # 階段 a 前：細部區用自己的航照
        if zcodes is not None: shown = {min(code[r][c], 3) if data.get(k, 3) <= code[r][c] else data.get(k, 3) for k in ks}
        else: shown = {data.get(k, 3) for k in ks}
        if shown == {code[r][c]}: exact += 1
        elif max(shown) < code[r][c]: finer += 1
        elif min(shown) > code[r][c]: coarser += 1
        else: mixed += 1
    tot = len(cellt)
    rep('C4b 每格畫出的解析度＝分區', exact == tot, f'陸地格 {tot}：一致 {exact}、全比分區細 {finer}、全比分區粗 {coarser}、部分不符 {mixed}、被細部區自己的航照蓋住 {det}')
    # C5：0.5 m
    s = open(os.path.join(SRC, 'src/world/d03PhotoMeta.ts'), encoding='utf-8').read()
    R = list(map(int, re.search(r'PHOTO05_RUNS: number\[\] = \[([^\]]*)\]', s).group(1).split(',')))
    mP = re.search(r'PHOTO_CELLS: number\[\] = \[([^\]]*)\]', s); P = list(map(int, mP.group(1).split(','))) if mP else []
    Z5 = json.load(open(os.path.join(HERE, 'zones05_ref.json'), encoding='utf-8'))
    same = hashlib.sha1(','.join(map(str, R)).encode()).hexdigest() == Z5['runs_sha']
    cells = [(r, c) for k in range(0, len(R), 3) for r, c in ((R[k], cc) for cc in range(R[k + 1], R[k + 2] + 1))]
    out_box = 0; flood = 0
    for r, c in cells:
        x0, z0 = -194400 + c * 100, -194400 + r * 100
        if not any(b['box_game'][0] <= x0 and x0 + 100 <= b['box_game'][2] and b['box_game'][1] <= z0 and z0 + 100 <= b['box_game'][3] for b in Z5['zones']): out_box += 1
        if math.hypot(x0 + 50 - FLOODWAY[0], z0 + 50 - FLOODWAY[1]) < FLOODWAY[2]: flood += 1
    rep('C5a 0.5 m 範圍＝12-11 定案', same and len(cells) == Z5['total_cells'], f'{len(cells)} 格（真實 {len(cells) * 0.0025:.2f} km²），定案 {Z5["total_cells"]} 格；{len(Z5["zones"])} 處')
    rep('C5b 0.5 m 不超出九處外框', out_box == 0, f'超出 {out_box} 格')
    rep('C5c 二重疏洪道沒有 0.5 m', flood == 0, f'疏洪道近似圓內 {flood} 格（圓心 {FLOODWAY[:2]}、半徑 {FLOODWAY[2]} 遊戲 m；【提案】近似，非 OSM 外形）')
    tiles = {(P[k], P[k + 1]) for k in range(0, len(P), 2)} | {ij(n_[2:]) for n_ in LT.get('p', [])}
    unc = sum(1 for r, c in cells if (math.floor((-194400 + c * 100 + 50) / IN18), math.floor((-194400 + r * 100 + 50) / IN18)) not in tiles)
    rep('C5d 0.5 m 每格都有 z18 塊', unc == 0, f'z18 塊 {len(tiles)}；沒有 z18 塊（現在靠新竹細部區航照）的 0.5 m 格 {unc}')
    # C6
    fhave = set()
    for d in (BODY_F, TIERS):
        if os.path.isdir(d): fhave |= {ij(f[2:-5]) for f in os.listdir(d) if f.startswith('f_') and f.endswith('.ktx2')}
    lst_f = {ij(n[2:]) for n in LT.get('f', [])}
    if not qt: fhave = lst_f
    fneed = {(math.floor(i * QC / FC), math.floor(j * QC / FC)) for (i, j) in need}
    rep('C6 遠景層覆蓋', fneed <= fhave, f'需要 {len(fneed)} 塊、有 {len(fhave)}、缺 {sorted(fneed - fhave)}')
    # C7：清單裡的檔都在、資料夾裡沒有清單外的 ktx2
    names = [n for k in ('q', 'r', 'f', 'p') for n in LT.get(k, [])]
    miss = [n for n in names if not os.path.exists(os.path.join(TIERS, n + '.ktx2'))]
    extra = [f for f in os.listdir(TIERS) if f.endswith('.ktx2') and f[:-5] not in set(names)]
    rep('C7 清單與檔案一致', not miss and not extra, f'{TIERS}：清單 {len(names)} 檔，缺 {len(miss)} {miss[:5]}、清單外 {len(extra)} {extra[:5]}')
    print('FAIL 項數', bad)
    return 1 if bad else 0
if __name__ == '__main__':
    sys.exit(main())
