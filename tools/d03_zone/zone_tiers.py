#!/usr/bin/env python3
"""⑦階段 a：全圖航照照新分區（zone_grid.json）組成一個資料夾＋清單，取代 tools/d03_tiers/tiers.py（46.57 的本體／外圈兩份）。
  每塊 z17 的資料等級＝它蓋到的有陸地分區格（交集裡 WorldCover 陸地 ≥ MINPX 像素）最細的一級：
    1 → q_<i>_<j>.ktx2（原始 z17 原樣複製）、2 → r_<i>_<j>.ktx2（去掉 mip 0，ktx2_strip.cjs 無損）、3 → 不放（畫面用遠景 f）。
  畫面上每個 2 km 格再由著色器夾到自己的等級（src/world/d03ZoneMeta.ts、d03PhotoStream.ts），資料只要夠細。
  遠景 f：有陸地的 z17 所在的 16 km 塊；0.5 m p：現有 75 塊＋zone_photos.py 新做的。
  原始 z17：source/assets/terrain/photo17、assets_local/photo17o（只讀）＋ zone_photos.py 的 orig17（翡翠底下 6 塊）。
輸出（都不碰部署資料夾）：
  <鏡像>/assets_local/photo_tiers/（全部檔＋list.json）、<鏡像>/r2_manifest.json／.txt（和目前部署的 photo_tiers 比：新增、覆蓋、刪除）、
  src/world/d03ZoneMeta.ts。
用法：python -I zone_tiers.py <zone_grid.json> <zone_photos 工作資料夾> <鏡像根目錄>"""
import site, sys, os
sys.path.append(site.getusersitepackages())
import json, math, re, shutil, subprocess, hashlib
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
GAME = os.environ.get('AZR_GAME', 'D:/GitHub/AzureRequiem')
ORIG = [os.path.join(GAME, 'source/assets/terrain/photo17'), os.path.join(GAME, 'assets_local/photo17o')]
DEPLOYED = os.path.join(GAME, 'assets_local/photo_tiers')
BODY_F = os.path.join(GAME, 'source/assets/terrain/photoF'); BODY_P = os.path.join(GAME, 'source/assets/terrain/photo')
# 46.88 補圖（遮蔽修正）：AZR_PATCH＝補好的檔的鏡像根目錄（同遊戲資料夾的相對路徑；例如 D:/Azure_Unreal/_wt/mosaic/.tmp/patched）。
#   有補好的版本就一律用它（來源、比對部署版都用），輸出的塊也記下是從補好的版本來的
PATCH = os.environ.get('AZR_PATCH', '')
PATCHED_USED = set()
def rp(path, out_name=None):
    if PATCH:
        rel = os.path.relpath(path, GAME)
        if not rel.startswith('..'):
            c = os.path.join(PATCH, rel)
            if os.path.exists(c):
                if out_name: PATCHED_USED.add((out_name, rel.replace(os.sep, '/')))
                return c
    return path
MINPX = int(os.environ.get('ZONE_MINPX', '100'))      # 約 0.008 km²：小於這個的陸地（外海礁岩）不要求航照
QC, FC = 4032, 16128
nm = lambda p, i, j: f'{p}_{i}_{j}'.replace('-', 'm')
def ij(s): a = s.replace('m', '-').split('_'); return int(a[0]), int(a[1])
def sha(p): return hashlib.sha1(open(p, 'rb').read()).hexdigest()

def main():
    Z = json.load(open(sys.argv[1], encoding='utf-8')); wk = sys.argv[2]; root = sys.argv[3]
    out = os.path.join(root, 'assets_local', 'photo_tiers'); shutil.rmtree(out, ignore_errors=True); os.makedirs(out)
    code = Z['code']
    O = {}
    for d in [os.path.join(wk, 'orig17')] + ORIG:
        if not os.path.isdir(d): continue
        for f in os.listdir(d):
            m = re.match(r'q_(m?\d+_m?\d+)\.ktx2$', f)
            if m: O.setdefault(ij(m.group(1)), os.path.join(d, f))
    need = {}; qland = {}
    for r, c, i, j, n in Z['z17_pairs']:
        qland[(i, j)] = qland.get((i, j), 0) + n
        if n >= MINPX and code[r][c]: need[(i, j)] = min(need.get((i, j), 9), code[r][c])
    lst = {'q': [], 'r': [], 'f': [], 'p': [], 'source': '內政部國土測繪中心正射影像（政府資料開放授權條款第 1 版）；⑦全圖單一分區（導演 12-15）：q 1.1 m、r 2 m、f 遠景 4 m、p 0.5 m'}
    strip = []; missing = []
    for k, t in sorted(need.items()):
        if t == 3: continue
        p = O.get(k)
        if not p: missing.append((nm('q', *k), t, qland.get(k, 0))); continue
        if t == 1: shutil.copyfile(rp(p, nm('q', *k)), os.path.join(out, nm('q', *k) + '.ktx2')); lst['q'].append(nm('q', *k))
        else: strip.append(f"1\t{rp(p, nm('r', *k))}\t{os.path.join(out, nm('r', *k) + '.ktx2')}"); lst['r'].append(nm('r', *k))
    lf = os.path.join(out, '_strip.txt'); open(lf, 'w', encoding='utf-8', newline='\n').write('\n'.join(strip) + '\n')
    subprocess.run(['node', os.path.join(SRC, 'tools/d03_tiers/ktx2_strip.cjs'), '--list', lf], check=True); os.remove(lf)
    # 遠景
    fneed = {(math.floor(i * QC / FC), math.floor(j * QC / FC)) for (i, j), n in qland.items() if n >= MINPX}
    fsrc = {}
    for d in (BODY_F, DEPLOYED, os.path.join(wk, 'far_new')):      # 後面的蓋前面的（重做的 f_1_3、f_2_3）
        if not os.path.isdir(d): continue
        for f in os.listdir(d):
            if f.startswith('f_') and f.endswith('.ktx2'): fsrc[ij(f[2:-5])] = os.path.join(d, f)
    fmiss = []
    for k in sorted(fneed):
        if k in fsrc: shutil.copyfile(rp(fsrc[k], nm('f', *k)), os.path.join(out, nm('f', *k) + '.ktx2')); lst['f'].append(nm('f', *k))
        else: fmiss.append(nm('f', *k))
    # 0.5 m：本體 57 塊（PHOTO_CELLS）＋外圈 18 塊＋新做的
    psrc = {}
    for ln in open(os.path.join(HERE, 'p_body_4657.txt'), encoding='utf-8'):
        if ln[:1] in '-0123456789': i, j = map(int, ln.split()); psrc[(i, j)] = os.path.join(BODY_P, nm('p', i, j) + '.ktx2')
    for n in json.load(open(os.path.join(DEPLOYED, 'list.json'), encoding='utf-8'))['p']: psrc[ij(n[2:])] = os.path.join(DEPLOYED, n + '.ktx2')
    pn = os.path.join(wk, 'p_new')
    if os.path.isdir(pn):
        for f in os.listdir(pn):
            if f.endswith('.ktx2'): psrc[ij(f[2:-5])] = os.path.join(pn, f)
    for k, p in sorted(psrc.items()): shutil.copyfile(rp(p, nm('p', *k)), os.path.join(out, nm('p', *k) + '.ktx2')); lst['p'].append(nm('p', *k))
    json.dump(lst, open(os.path.join(out, 'list.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    # 執行端分區表
    NC, NR = Z['nc'], Z['nr']
    KX = 111320 * math.cos(math.radians(25.178)) * 2; KZ = 222640
    zs = ''.join(str(code[r][c]) for r in range(NR) for c in range(NC))
    L = ['// 自動產生：tools/d03_zone/zone_tiers.py（⑦全圖單一分區，導演 2026-12-15「A 純門檻規則」；資料 ESA WorldCover 2021 v200）',
         '// 每 2 km 一格（西北角 lon 120.44、lat 26.05），代碼：0 沒有陸地、1 市區 1.1 m、2 郊區 2 m、3 4 m 以上。遊戲座標：col = floor((x − ZONE_X0) ÷ ZONE_W)、row = floor((z − ZONE_Z0) ÷ ZONE_H)',
         f'export const ZONE_NC = {NC}, ZONE_NR = {NR};',
         f'export const ZONE_X0 = {(Z["lon0"] - 121.41) * KX:.3f}, ZONE_Z0 = {(25.178 - Z["lat0"]) * KZ:.3f}, ZONE_W = {Z["dlon"] * KX:.4f}, ZONE_H = {Z["dlat"] * KZ:.4f};',
         f"export const ZONE_CODES = '{zs}';"]
    open(os.path.join(SRC, 'src/world/d03ZoneMeta.ts'), 'w', encoding='utf-8', newline='\n').write('\n'.join(L) + '\n')
    # R2 清單：和目前部署的 photo_tiers 比
    dep = {f for f in os.listdir(DEPLOYED)}
    new = sorted(os.listdir(out)); add, ow, same = [], [], []
    for f in new:
        p = os.path.join(out, f); sz = os.path.getsize(p)
        if f not in dep: add.append((f, sz))
        elif f == 'list.json' or os.path.getsize(rp(os.path.join(DEPLOYED, f))) != sz or sha(rp(os.path.join(DEPLOYED, f))) != sha(p): ow.append((f, sz))
        else: same.append(f)
    rm = sorted(dep - set(new))
    man = {'prefix': 'azure-requiem/assets_local/photo_tiers/', 'add': add, 'overwrite': ow, 'delete': rm, 'unchanged': len(same),
           'add_MB': round(sum(s for _, s in add) / 1048576, 1), 'overwrite_MB': round(sum(s for _, s in ow) / 1048576, 1),
           'baseline': '部署版' + ('＋補圖 ' + PATCH if PATCH else ''), 'from_patched': sorted(PATCHED_USED),
           'total_files': len(new), 'total_MB': round(sum(os.path.getsize(os.path.join(out, f)) for f in new) / 1048576, 1)}
    json.dump(man, open(os.path.join(root, 'r2_manifest.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    T = [f'# ⑦階段 a：R2 azure-requiem/assets_local/photo_tiers/ 的變動（和 {DEPLOYED} 比' + (f'，已套用 46.88 補圖 {PATCH}' if PATCH else '') + '）',
         f'# 新增 {len(add)} 檔 {man["add_MB"]} MB；覆蓋 {len(ow)} 檔 {man["overwrite_MB"]} MB；刪除 {len(rm)} 檔；不變 {len(same)} 檔',
         '# 類型：ktx2 → image/ktx2、list.json → application/json（建議 Cache-Control no-cache）']
    T += [f'# 從 46.88 補好的版本產生／複製的塊 {len(PATCHED_USED)} 個：' + '、'.join(f'{a}←{b}' for a, b in sorted(PATCHED_USED))] if PATCH else []
    T += [f'ADD\t{f}\t{s}' for f, s in add] + [f'PUT\t{f}\t{s}' for f, s in ow] + [f'DEL\t{f}' for f in rm]
    open(os.path.join(root, 'r2_manifest.txt'), 'w', encoding='utf-8', newline='\n').write('\n'.join(T) + '\n')
    print({k: len(v) for k, v in lst.items() if isinstance(v, list)}, '缺 z17', missing, '缺遠景', fmiss)
    print('R2：新增', len(add), man['add_MB'], 'MB；覆蓋', len(ow), man['overwrite_MB'], 'MB；刪除', len(rm), '；不變', len(same), '；資料夾共', man['total_files'], '檔', man['total_MB'], 'MB')
if __name__ == '__main__':
    main()
