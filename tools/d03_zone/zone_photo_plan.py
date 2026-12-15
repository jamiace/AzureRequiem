#!/usr/bin/env python3
"""⑦全圖單一系統：新分區（zone_grid.json）下，每塊 z17（4,032 遊戲 m＝真實 2,016 m）航照要放哪一級，
  和現在（46.57：本體 Q_TIER＋外圈 photo_tiers/list.json）比，要新做／刪掉幾塊、多少 MB。只讀檔，不改任何東西。
  規則：
    - 一塊 z17 蓋到的分區格（面積 > 0、代碼 > 0）取最細的一級當「資料等級」（1 → q 2048²、2 → r 1024²、3 → 不放，用遠景 f）；
      畫面上每個 2 km 格再由著色器夾到自己那一格的等級（見計畫第 4 節 (a)），所以資料只要「夠細」。
    - 細部區（石門、翡翠、基隆、新竹）不再例外：照分區。
    - 遠景 f（16,128 遊戲 m）：蓋到任何有陸地分區格的都要有。
    - 缺原始 z17 的陸地格＝要向國土測繪中心 WMTS 下載。
用法：python -I zone_photo_plan.py <zone_grid.json> [輸出 json]"""
import os, sys, json, math, re
SRC = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
GAME = os.environ.get('AZR_GAME', 'D:/GitHub/AzureRequiem')
ORIG_BODY = os.path.join(GAME, 'source/assets/terrain/photo17')      # 本體原始 z17（q_ 全部 543 塊都在）＋ 46.57 的 r_
ORIG_OUT = os.path.join(GAME, 'assets_local/photo17o')                 # 外圈原始 z17
TIERS = os.path.join(GAME, 'assets_local/photo_tiers')                 # 46.57 外圈分級
BODY_F = os.path.join(GAME, 'source/assets/terrain/photoF')
LAT0, LON0 = 25.178, 121.410; KX = 111320 * math.cos(math.radians(LAT0)) * 2; KZ = 222640
QC, FC = 4032, 16128
nm = lambda p, i, j: f'{p}_{i}_{j}'.replace('-', 'm')
def ij(s): a = s.replace('m', '-').split('_'); return int(a[0]), int(a[1])
def mb(p): return os.path.getsize(p) / 1048576

def main():
    Z = json.load(open(sys.argv[1], encoding='utf-8')); code = Z['code']; NC, NR = Z['nc'], Z['nr']
    L0, A0, DL, DA = Z['lon0'], Z['lat0'], Z['dlon'], Z['dlat']
    # 分區格 → 遊戲座標（遊戲投影：東西 KX、南北 KZ，線性）
    gx = lambda c: (L0 + c * DL - LON0) * KX
    gz = lambda r: (LAT0 - (A0 - r * DA)) * KZ
    def zcells(x0, z0, x1, z1):
        c0 = max(0, math.floor((LON0 + x0 / KX - L0) / DL)); c1 = min(NC - 1, math.floor((LON0 + x1 / KX - L0) / DL - 1e-9))
        r0 = max(0, math.floor((A0 - (LAT0 - z0 / KZ)) / DA)); r1 = min(NR - 1, math.floor((A0 - (LAT0 - z1 / KZ)) / DA - 1e-9))
        return [(r, c) for r in range(r0, r1 + 1) for c in range(c0, c1 + 1)]
    orig = {}
    for d in (ORIG_BODY, ORIG_OUT):
        for f in os.listdir(d):
            m = re.match(r'q_(m?\d+_m?\d+)\.ktx2$', f)
            if m and ij(m.group(1)) not in orig: orig[ij(m.group(1))] = os.path.join(d, f)
    # 現在的等級
    m17 = open(os.path.join(SRC, 'src/world/d03Photo17Meta.ts'), encoding='utf-8').read()
    gi = lambda k: int(m17.split(f'{k} = ')[1].split(',')[0].split(';')[0])
    QI0, QJ0, QNI, QNJ = gi('Q_I0'), gi('Q_J0'), gi('Q_NI'), gi('Q_NJ')
    qt = re.search(r"Q_TIER = '(\d+)'", open(os.path.join(SRC, 'src/render/d03Photo17Urls.ts'), encoding='utf-8').read()).group(1)
    cur = {}; body = set()
    for b in range(QNJ):
        for a in range(QNI):
            t = int(qt[b * QNI + a]); body.add((QI0 + a, QJ0 + b))
            if t: cur[(QI0 + a, QJ0 + b)] = t
    LT = json.load(open(os.path.join(TIERS, 'list.json'), encoding='utf-8'))
    for n in LT['q']: cur[ij(n[2:])] = 1
    for n in LT['r']: cur[ij(n[2:])] = 2
    for k in orig:
        cur.setdefault(k, 3)
    # 新的資料等級
    allq = set(orig)
    # 每個「分區格 × z17 格」交集裡有陸地像素（WorldCover，≥ MINPX）的，那塊 z17 至少要到那一格的等級
    MINPX = int(os.environ.get('ZONE_MINPX', '1'))
    need = {}; qland = {}
    for r, c, i, j, n in Z['z17_pairs']:
        qland[(i, j)] = qland.get((i, j), 0) + n
        if n >= MINPX and code[r][c]: need[(i, j)] = min(need.get((i, j), 9), code[r][c])
    for k in allq: need.setdefault(k, 0)      # 有原始檔但蓋不到任何陸地格（海）
    missing = sorted(k for k, t in need.items() if t and k not in orig)
    miss_land = {k: qland.get(k, 0) for k in missing}      # 缺的 z17 格裡的陸地像素數（1 像素約 77 m²）
    def size(k, t):
        p = orig.get(k)
        if not p: return 0.0
        q = mb(p)
        return q if t == 1 else q * 0.2755 if t == 2 else 0.0      # r＝同一檔去掉 mip 0（實測 r/q 平均比，見下）
    # r/q 大小比（實測：本體與外圈現有 r_ 對應的原始 q_）
    rat = []
    for d in (ORIG_BODY, TIERS):
        for f in os.listdir(d):
            if f.startswith('r_'):
                k = ij(f[2:-5])
                if k in orig: rat.append(mb(os.path.join(d, f)) / mb(orig[k]))
    rq = sum(rat) / len(rat)
    S = {'body': {}, 'outer': {}}
    for k in sorted(set(need) | set(cur)):
        t_new = need.get(k, 0); t_new = 3 if t_new in (0, 3) else t_new
        t_cur = cur.get(k, 3)
        if k not in orig: t_cur = 0
        reg = 'body' if k in body else 'outer'
        e = S[reg].setdefault((t_cur, t_new if k in orig else (-t_new if need.get(k) else 0)), [0, 0.0])
        e[0] += 1
        if k in orig: e[1] += mb(orig[k]) if t_new == 1 else mb(orig[k]) * rq if t_new == 2 else 0.0
    def tot(fn):
        n = 0; s = 0.0
        for reg in S:
            for (a, b), (c, m) in S[reg].items():
                if fn(reg, a, b): n += c; s += m
        return n, round(s, 1)
    out = {'z17_orig': len(orig), 'rq_ratio': round(rq, 4), 'missing_z17': len(missing), 'missing_land_km2': round(sum(miss_land.values()) * 77.4e-6, 3)}
    for reg in S:
        for t in (1, 2, 3):
            out[f'{reg}_now_{t}'] = sum(c for (a, b), (c, m) in S[reg].items() if a == t)
            out[f'{reg}_new_{t}'] = sum(c for (a, b), (c, m) in S[reg].items() if b == t)
        out[f'{reg}_changed'] = sum(c for (a, b), (c, m) in S[reg].items() if a != b and b > 0)
        for a, b in [(1, 2), (1, 3), (2, 1), (2, 3), (3, 1), (3, 2)]:
            c = S[reg].get((a, b), [0, 0])[0]
            if c: out[f'{reg}_{a}to{b}'] = c
    out['new_q_total'], out['new_q_MB'] = tot(lambda r, a, b: b == 1)
    out['new_r_total'], out['new_r_MB'] = tot(lambda r, a, b: b == 2)
    out['write_q'], out['write_q_MB'] = tot(lambda r, a, b: b == 1 and a != 1)
    out['write_r'], out['write_r_MB'] = tot(lambda r, a, b: b == 2 and a != 2)
    out['delete_qr'] = sum(c for reg in S for (a, b), (c, m) in S[reg].items() if a in (1, 2) and a != b)
    # 遠景 f：蓋到有陸地分區格的都要
    fneed = {(math.floor(i * QC / FC), math.floor(j * QC / FC)) for (i, j), n in qland.items() if n >= MINPX}
    fhave = {}
    for d in (BODY_F, TIERS):
        for f in os.listdir(d):
            if f.startswith('f_') and f.endswith('.ktx2'): fhave[ij(f[2:-5])] = os.path.join(d, f)
    out['far_have'] = len(fhave); out['far_need'] = len(fneed); out['far_missing'] = sorted(fneed - set(fhave)); out['far_unused'] = len(set(fhave) - fneed)
    out['far_have_MB'] = round(sum(mb(p) for p in fhave.values()), 1)
    # 0.5 m
    out['p_have'] = len([f for f in os.listdir(os.path.join(GAME, 'source/assets/terrain/photo')) if f.startswith('p_')]) + len(LT['p'])
    # 細部區航照（照分區後不再需要）
    det = {}
    for d in ('shimen', 'feitsui', 'keelung', 'hsinchu'):
        p = os.path.join(GAME, 'source/assets/terrain', d); fs = [f for f in os.listdir(p) if f.endswith('.ktx2')]
        det[d] = [len(fs), round(sum(mb(os.path.join(p, f)) for f in fs), 1)]
    out['detail_photos'] = det
    out['missing_list'] = [nm('q', *k) for k in missing]
    out['missing_land_px'] = {nm('q', *k): v for k, v in sorted(miss_land.items(), key=lambda a: -a[1])}
    if len(sys.argv) > 2: json.dump(out, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    for k, v in out.items():
        if k not in ('missing_list', 'missing_land_px', 'far_missing'): print(k, v)
    print('far_missing', out['far_missing'][:40])
    print('missing z17（有陸地）', len(missing), list(out['missing_land_px'].items())[:40])
if __name__ == '__main__':
    main()
