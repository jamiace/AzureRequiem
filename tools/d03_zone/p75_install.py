#!/usr/bin/env python3
"""⑦乙案：p75.py 重做好的 75 塊 z18 放進鏡像 photo_tiers（取代 zone_tiers.py 原樣複製的舊檔），重算 R2 清單（同 zone_tiers.py 的比法：
  和部署版＋46.88 補圖比）；檢查報告彙整成 <鏡像>/p75_check.json／.txt。
用法：AZR_PATCH=<補圖鏡像> python -I p75_install.py <p75 工作資料夾> <鏡像根目錄>"""
import site, sys, os
sys.path.append(site.getusersitepackages())
import json, shutil, hashlib
GAME = os.environ.get('AZR_GAME', 'D:/GitHub/AzureRequiem')
DEPLOYED = os.path.join(GAME, 'assets_local/photo_tiers'); PATCH = os.environ.get('AZR_PATCH', '')
def sha(p): return hashlib.sha1(open(p, 'rb').read()).hexdigest()
def rp(path):
    if PATCH:
        c = os.path.join(PATCH, os.path.relpath(path, GAME))
        if os.path.exists(c): return c
    return path

def check(reps):
    """每個 100 m 格「看起來的解析度」（p75.py：輸出最接近 z18 原圖或 z17 原圖第幾層）和分區 A 比：
       0.5 m 範圍內（整格不在漸變帶）＝-1；範圍外：分區等級為整數的格＝那一級，等級漸變帶（400 m）的格＝介於上下兩級；補過圖的格、太平的格（判不出）另計"""
    import math
    S = dict(tiles=len(reps), cells=0, in_full=0, in_ok=0, out_int=0, out_int_ok=0, out_frac=0, out_frac_ok=0, edge05=0, patched=0, flat=0, finer=0, coarser=0, bad=[])
    for r in reps:
        for c in r['cells']:
            S['cells'] += 1
            if c['patched'] > 0: S['patched'] += 1; continue
            if c['w'][1] > 0 and c['w'][0] < 1: S['edge05'] += 1; continue
            if c['texture'] < 2e-3: S['flat'] += 1; continue
            lv = c['level']
            if c['kind'] == 'in' and c['w'][0] == 1:
                S['in_full'] += 1
                if lv == -1: S['in_ok'] += 1
                else: S['coarser'] += 1; S['bad'].append((r['tile'], c, '0.5 m 範圍內不是 0.5 m'))
                continue
            lo, hi = math.floor(c['lm'][0] + 1e-6), math.ceil(c['lm'][1] - 1e-6)
            k = 'out_int' if lo == hi else 'out_frac'
            S[k] += 1
            if lo <= lv <= hi: S[k + '_ok'] += 1
            elif lv < lo: S['finer'] += 1; S['bad'].append((r['tile'], c, '比分區規定細'))
            else: S['coarser'] += 1; S['bad'].append((r['tile'], c, '比分區規定粗'))
    return S

def main():
    wk, root = sys.argv[1], sys.argv[2]; out = os.path.join(root, 'assets_local/photo_tiers')
    reps = json.load(open(os.path.join(wk, 'p75_report.json'), encoding='utf-8'))
    for r in reps:
        k = os.path.join(wk, 'ktx', r['tile'] + '.ktx2')
        assert os.path.exists(k), k
        shutil.copyfile(k, os.path.join(out, r['tile'] + '.ktx2'))
    S = check(reps)
    S['mosaic_used'] = sorted({m for r in reps for m in r['mosaic_used']}); S['tiles_with_patch'] = sorted(r['tile'] for r in reps if r['patched_px'] > 0)
    S['miss'] = {r['tile']: [r['miss18'], r['miss17'], r['dewm18'], r['dewm17']] for r in reps if r['dewm18'] or r['dewm17']}
    json.dump(S, open(os.path.join(root, 'p75_check.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    # R2 清單（同 zone_tiers.py）
    mf = os.path.join(root, 'r2_manifest.json'); man = json.load(open(mf, encoding='utf-8'))
    p75n = {r['tile'] for r in reps}
    dep = set(os.listdir(DEPLOYED)); new = sorted(os.listdir(out)); add, ow, same = [], [], []
    for f in new:
        p = os.path.join(out, f); sz = os.path.getsize(p)
        if f not in dep: add.append((f, sz))
        elif f == 'list.json' or os.path.getsize(rp(os.path.join(DEPLOYED, f))) != sz or sha(rp(os.path.join(DEPLOYED, f))) != sha(p): ow.append((f, sz))
        else: same.append(f)
    rm = sorted(dep - set(new))
    fp = [x for x in man['from_patched'] if x[0] not in p75n]
    man.update({'add': add, 'overwrite': ow, 'delete': rm, 'unchanged': len(same),
                'add_MB': round(sum(s for _, s in add) / 1048576, 1), 'overwrite_MB': round(sum(s for _, s in ow) / 1048576, 1),
                'from_patched': fp, 'p75_regenerated': sorted(p75n), 'p75_mosaic_sources': S['mosaic_used'],
                'total_files': len(new), 'total_MB': round(sum(os.path.getsize(os.path.join(out, f)) for f in new) / 1048576, 1)})
    json.dump(man, open(mf, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    T = [f'# ⑦階段 a＋乙案：R2 azure-requiem/assets_local/photo_tiers/ 的變動（和 {DEPLOYED} 比' + (f'，已套用 46.88 補圖 {PATCH}' if PATCH else '') + '）',
         f'# 新增 {len(add)} 檔 {man["add_MB"]} MB；覆蓋 {len(ow)} 檔 {man["overwrite_MB"]} MB；刪除 {len(rm)} 檔；不變 {len(same)} 檔',
         '# 類型：ktx2 → image/ktx2、list.json → application/json（建議 Cache-Control no-cache）',
         f'# 從 46.88 補好的版本產生／複製的塊 {len(fp)} 個：' + '、'.join(f'{a}←{b}' for a, b in fp),
         f'# 乙案：從國土測繪中心原圖重做的 z18 塊 {len(p75n)} 個（補過的區域用 46.88 補好的版本：' + '、'.join(S['mosaic_used']) + '）']
    T += [f'ADD\t{f}\t{s}' for f, s in add] + [f'PUT\t{f}\t{s}' for f, s in ow] + [f'DEL\t{f}' for f in rm]
    open(os.path.join(root, 'r2_manifest.txt'), 'w', encoding='utf-8', newline='\n').write('\n'.join(T) + '\n')
    print('R2：新增', len(add), man['add_MB'], 'MB；覆蓋', len(ow), man['overwrite_MB'], 'MB；刪除', len(rm), '；不變', len(same), '；共', man['total_files'], '檔', man['total_MB'], 'MB')
    print({k: v for k, v in S.items() if k not in ('bad', 'mosaic_used', 'tiles_with_patch')}, '不合格', len(S['bad']))
    for t, c, why in S['bad'][:20]: print(' ', t, why, c)
if __name__ == '__main__':
    main()
