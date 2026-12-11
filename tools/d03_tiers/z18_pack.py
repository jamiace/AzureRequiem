#!/usr/bin/env python3
"""46.56：z18.py 的 PNG → KTX2（enc.mjs，平行），放到本體 assets/terrain/photo/ 或外圈 assets_local/photo_tiers/，
寫 src/world/d03PhotoMeta.ts、src/render/d03PhotoUrls.ts、photo_tiers/list.json 的 p。
用法：ENC=<ktx2-encoder 資料夾> python z18_pack.py <z18.py 的工作資料夾> [detail.py 的工作資料夾（新竹細部區的 0.5 m 格）]
另外寫 PHOTO05_RUNS：實際是 0.5 m 的 100 m 格（建築 LOD 的等級 0 區，Buildings.regionTier）"""
import os, sys, json, subprocess, shutil
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
OUT_T = os.environ.get('TIERS_OUT', 'D:/Azure_Requiem/assets_local/photo_tiers'); BODY = os.path.join(SRC, 'assets/terrain/photo')
IN = 2016; HALF = 64800; NP = int(os.environ.get('NP', '16')); Q = os.environ.get('Q18', '160')
def ij(n): a = n[2:].replace('m', '-').split('_'); return int(a[0]), int(a[1])
def main():
    wk = sys.argv[1]; png = os.path.join(wk, 'png'); kd = os.path.join(wk, 'ktx'); os.makedirs(kd, exist_ok=True)
    names = sorted(f[:-4] for f in os.listdir(png) if f.endswith('.png'))
    todo = [n for n in names if not os.path.exists(os.path.join(kd, n + '.ktx2'))]
    procs = []
    for k in range(NP):
        part = todo[k::NP]
        if not part: continue
        lf = os.path.join(wk, f'enc_{k}.txt'); open(lf, 'w', encoding='utf-8', newline=chr(10)).write('\n'.join(f'{os.path.join(png, n + ".png")}\t{os.path.join(kd, n + ".ktx2")}\t{Q}' for n in part) + '\n')
        procs.append((subprocess.Popen(['node', os.path.join(HERE, 'enc.mjs'), lf], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL), lf))
    for p, lf in procs: p.wait(); os.remove(lf)
    # 舊檔（46.16 的 p_00～p_39 等）不刪：程式不再引用，等上線確認後另外清
    lst = json.load(open(os.path.join(OUT_T, 'list.json'), encoding='utf-8'))
    body, outer = [], []
    for n in names:
        i, j = ij(n); cx, cz = i * IN + IN / 2, j * IN + IN / 2
        if abs(cx) < HALF and abs(cz) < HALF: shutil.copyfile(os.path.join(kd, n + '.ktx2'), os.path.join(BODY, n + '.ktx2')); body.append(n)
        else: shutil.copyfile(os.path.join(kd, n + '.ktx2'), os.path.join(OUT_T, n + '.ktx2')); outer.append(n)
    lst['p'] = outer; json.dump(lst, open(os.path.join(OUT_T, 'list.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    # 樣本塊（d03Tex 用第一塊決定壓縮格式）放最前面：隨便哪一塊都是 2048²
    with open(os.path.join(SRC, 'src/world/d03PhotoMeta.ts'), 'w', encoding='utf-8', newline=chr(10)) as f:
        f.write('// 自動產生：tools/d03_tiers/z18_pack.py（46.56：0.5 m 九處，國土測繪中心正射影像 z18，政府資料開放授權條款第 1 版）\n')
        f.write('export const PHOTO_T = 2048, PHOTO_G = 16;\n')
        f.write('/** 本體的 z18 塊 [i, j, i, j, ...]：左上角（含重疊邊）＝ (i × 2016 − 16, j × 2016 − 16)；外圈的塊在 assets_local/photo_tiers（list.json 的 p） */\n')
        f.write('export const PHOTO_CELLS: number[] = [' + ', '.join(f'{ij(n)[0]}, {ij(n)[1]}' for n in body) + '];\n')
        # 0.5 m 的 100 m 格（z18 遮罩＋新竹細部區），每列連續的一段 [列, 起欄, 迄欄（含）]
        import numpy as np
        cells = set()
        for f2 in os.listdir(os.path.join(wk, 'mask')):
            if f2[:-4] in names: cells |= {tuple(v) for v in np.load(os.path.join(wk, 'mask', f2)).tolist()}
        if len(sys.argv) > 2:
            for e in json.load(open(os.path.join(sys.argv[2], 'detail_tiles.json'), encoding='utf-8')): cells |= {tuple(v) for v in e.get('cells05', [])}
        runs = []
        for r, c in sorted(cells):
            if runs and runs[-3] == r and runs[-1] == c - 1: runs[-1] = c
            else: runs += [r, c, c]
        f.write('/** 實際是 0.5 m 的 100 m 格（格 (r, c) ＝ 遊戲 x ∈ [−194400 + 100c, +100)、z ∈ [−194400 + 100r, +100)）：每列連續的一段 [列, 起欄, 迄欄（含）, ...]。建築 LOD 的等級 0 區（Buildings.regionTier）用 */\n')
        f.write('export const PHOTO05_RUNS: number[] = [' + ', '.join(map(str, runs)) + '];\n')
        print('0.5 m cells', len(cells), 'runs', len(runs) // 3)
    L = ['// 自動產生：tools/d03_tiers/z18_pack.py（每塊一張 2048² KTX2，順序同 PHOTO_CELLS）']
    for n in body: L.append(f"import {n} from '../../assets/terrain/photo/{n}.ktx2';")
    L.append('export const PHOTO_URLS: string[] = [' + ', '.join(body) + '] as unknown as string[];')
    open(os.path.join(SRC, 'src/render/d03PhotoUrls.ts'), 'w', encoding='utf-8', newline=chr(10)).write('\n'.join(L) + '\n')
    sz = lambda d, ns: sum(os.path.getsize(os.path.join(d, n + '.ktx2')) for n in ns) / 1048576
    print('z18 body', len(body), round(sz(BODY, body), 1), 'MB; outer', len(outer), round(sz(OUT_T, outer), 1), 'MB')
if __name__ == '__main__':
    main()
