#!/usr/bin/env python3
"""46.56：z17 航照依分區規劃分級，產生執行端要的檔案。
  每個 z17 格（4,032 遊戲 m）：取格內陸地（細部區以外）的規劃代碼（plan.py；0.5 m 的部分由 z18 蓋上，不算）最細的那一級：
    1 → 1.1 m：沿用 z17 q_<i>_<j>.ktx2
    2 → 2.2 m：r_<i>_<j>.ktx2＝同一檔丟掉 mip 0（ktx2_strip.cjs，無損）
    3 → 4 m：只用遠景層 f_*（far.mjs）
    格內陸地全是 0.5 m 時，底下那層照建成區門檻（cell_built）。沒有陸地的格子只用遠景層。
  本體（Q 格範圍內）：<src>/assets/terrain/photo17/（刪掉非 1.1 m 的 q_、寫 r_）、assets/terrain/photoF/（本體範圍的遠景塊）、
    src/render/d03Photo17Urls.ts（Q_URLS、Q_TIER）、src/render/d03PhotoFarUrls.ts。
  外圈：D:/Azure_Requiem/assets_local/photo_tiers/（q_ 複製、r_、f_、list.json；p_ 由 z18.py 加進 list.json）。
用法：python tiers.py <遠景塊資料夾（far.mjs 輸出）>
"""
import os, sys, json, shutil, subprocess, math
import numpy as np
import plan
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
ORIG_BODY = os.environ.get('Q_ORIG', 'D:/Azure_Requiem/source/assets/terrain/photo17')      # 原始 z17（不改）
ORIG_OUT = 'D:/Azure_Requiem/assets_local/photo17o'
OUT_T = os.environ.get('TIERS_OUT', 'D:/Azure_Requiem/assets_local/photo_tiers')
BODY_Q = os.path.join(SRC, 'assets/terrain/photo17'); BODY_F = os.path.join(SRC, 'assets/terrain/photoF')
QC = 4032; FC = 16128
meta = open(os.path.join(SRC, 'src/world/d03Photo17Meta.ts'), encoding='utf-8').read()
gi = lambda k: int(meta.split(f'{k} = ')[1].split(',')[0].split(';')[0])
QI0, QJ0, QNI, QNJ = gi('Q_I0'), gi('Q_J0'), gi('Q_NI'), gi('Q_NJ')
FI0, FJ0 = math.floor(QI0 / 4), math.floor(QJ0 / 4); FNI = math.floor((QI0 + QNI - 1) / 4) - FI0 + 1; FNJ = math.floor((QJ0 + QNJ - 1) / 4) - FJ0 + 1
nm = lambda p, i, j: f'{p}_{i}_{j}'.replace('-', 'm')
def body(i, j): return QI0 <= i < QI0 + QNI and QJ0 <= j < QJ0 + QNJ

def cell_tiers():
    g = plan.grid(); L = plan.land(); N = plan.N; cx = plan.X0 + (np.arange(N) + 0.5) * plan.G
    cb = np.load(plan.D + '/cell_built.npy')
    det = np.zeros((N, N), bool)
    for (a, b, t, nx, nz) in plan.DETAIL.values(): det[np.ix_((cx >= b) & (cx < b + t * nz), (cx >= a) & (cx < a + t * nx))] = True
    ci = np.floor(cx / QC).astype(int)
    out = {}
    for j in range(ci.min(), ci.max() + 1):
        rr = np.nonzero(ci == j)[0]
        for i in range(ci.min(), ci.max() + 1):
            cc = np.nonzero(ci == i)[0]
            sub = np.ix_(rr, cc); m = L[sub] & ~det[sub]
            if not m.any(): out[(i, j)] = 3; continue
            c = g[sub][m]; nz = c[c > 0]
            if nz.size: out[(i, j)] = int(nz.min())
            else:
                b = float(cb[sub][m].mean()); out[(i, j)] = 1 if b >= 0.25 else 2 if b >= 0.06 else 3
    return out

def main():
    far = sys.argv[1]
    T = cell_tiers()
    src = {}
    for d in (ORIG_BODY, ORIG_OUT):
        for f in os.listdir(d):
            if f.startswith('q_') and f.endswith('.ktx2'):
                k = f[2:-5].replace('m', '-').split('_'); key = (int(k[0]), int(k[1]))
                if key not in src: src[key] = os.path.join(d, f)
    os.makedirs(OUT_T, exist_ok=True); os.makedirs(BODY_F, exist_ok=True)
    strip = []; lst = {'q': [], 'r': [], 'f': [], 'p': [], 'source': '內政部國土測繪中心正射影像（政府資料開放授權條款第 1 版）；46.56 分級：q 1.1 m、r 2.2 m、f 遠景 4 m、p 0.5 m'}
    qurl = [''] * (QNI * QNJ); qtier = ['0'] * (QNI * QNJ); cnt = {1: 0, 2: 0, 3: 0}; byt = {'q_body': 0, 'r_body': 0, 'q_out': 0, 'r_out': 0}
    for (i, j), p in sorted(src.items()):
        t = T.get((i, j), 3); cnt[t] += 1
        if body(i, j):
            k = (j - QJ0) * QNI + (i - QI0); qtier[k] = str(t)
            for pre in ('q', 'r'):
                f = os.path.join(BODY_Q, nm(pre, i, j) + '.ktx2')
                if os.path.exists(f): os.remove(f)
            if t == 1: shutil.copyfile(p, os.path.join(BODY_Q, nm('q', i, j) + '.ktx2')); qurl[k] = nm('q', i, j)
            elif t == 2: strip.append(f"1\t{p}\t{os.path.join(BODY_Q, nm('r', i, j) + '.ktx2')}"); qurl[k] = nm('r', i, j)
        else:
            for pre in ('q', 'r'):
                f = os.path.join(OUT_T, nm(pre, i, j) + '.ktx2')
                if os.path.exists(f): os.remove(f)
            if t == 1: shutil.copyfile(p, os.path.join(OUT_T, nm('q', i, j) + '.ktx2')); lst['q'].append(nm('q', i, j))
            elif t == 2: strip.append(f"1\t{p}\t{os.path.join(OUT_T, nm('r', i, j) + '.ktx2')}"); lst['r'].append(nm('r', i, j))
    lf = os.path.join(OUT_T, '_strip.txt'); open(lf, 'w', encoding='utf-8', newline=chr(10)).write('\n'.join(strip) + '\n')
    subprocess.run(['node', os.path.join(HERE, 'ktx2_strip.cjs'), '--list', lf], check=True); os.remove(lf)
    # 遠景
    furl = [''] * (FNI * FNJ)
    for f in os.listdir(BODY_F):
        if f.endswith('.ktx2'): os.remove(os.path.join(BODY_F, f))
    for f in sorted(os.listdir(far)):
        if not f.endswith('.ktx2'): continue
        k = f[2:-5].replace('m', '-').split('_'); i, j = int(k[0]), int(k[1])
        if FI0 <= i < FI0 + FNI and FJ0 <= j < FJ0 + FNJ:
            shutil.copyfile(os.path.join(far, f), os.path.join(BODY_F, f)); furl[(j - FJ0) * FNI + (i - FI0)] = f[:-5]
        else:
            shutil.copyfile(os.path.join(far, f), os.path.join(OUT_T, f)); lst['f'].append(f[:-5])
    old = os.path.join(OUT_T, 'list.json')
    if os.path.exists(old): lst['p'] = json.load(open(old, encoding='utf-8')).get('p', [])
    json.dump(lst, open(old, 'w', encoding='utf-8'), ensure_ascii=False)
    # 執行端 import 清單
    L = ['// 自動產生：tools/d03_tiers/tiers.py（46.56 分級：q_ 1.1 m、r_ 2.2 m（z17 去掉 mip 0）；空字串＝4 m 只用遠景層或沒有）']
    for u in qurl:
        if u: L.append(f"import {u} from '../../assets/terrain/photo17/{u}.ktx2';")
    L.append('export const Q_URLS: string[] = [' + ', '.join(u or "''" for u in qurl) + '];')
    L.append('/** 每格一個字：0＝沒有資料、1＝1.1 m、2＝2.2 m、3＝4 m（遠景層） */')
    L.append("export const Q_TIER = '" + ''.join(qtier) + "';")
    open(os.path.join(SRC, 'src/render/d03Photo17Urls.ts'), 'w', encoding='utf-8', newline=chr(10)).write('\n'.join(L) + '\n')
    L = ['// 自動產生：tools/d03_tiers/tiers.py（46.56 遠景 4 m：每塊 16,128 遊戲 m，2048²；本體範圍的塊，外圈的在 assets_local/photo_tiers）']
    for u in furl:
        if u: L.append(f"import {u} from '../../assets/terrain/photoF/{u}.ktx2';")
    L.append(f'export const F_I0 = {FI0}, F_J0 = {FJ0}, F_NI = {FNI}, F_NJ = {FNJ};')
    L.append('export const F_URLS: string[] = [' + ', '.join(u or "''" for u in furl) + '];')
    open(os.path.join(SRC, 'src/render/d03PhotoFarUrls.ts'), 'w', encoding='utf-8', newline=chr(10)).write('\n'.join(L) + '\n')
    json.dump({f'{i},{j}': t for (i, j), t in T.items() if (i, j) in src}, open(os.path.join(OUT_T, '_tiers_cells.json'), 'w'))
    print('cells', cnt, 'body far', sum(1 for u in furl if u), 'outer far', len(lst['f']), 'outer q', len(lst['q']), 'outer r', len(lst['r']))
if __name__ == '__main__':
    main()
