#!/usr/bin/env python3
"""⑦全圖單一系統：導演 12-15「A 純門檻規則」的 2 km 分區網格（不依賴 numpy，只用標準函式庫）。
  資料：ESA WorldCover 2021 v200 N24E120（10 m；50＝建成區；陸地＝不是 0 也不是 80）。
  網格：西北角 lon 120.44、lat 26.05，每格 2 km（東西 111320·cos(25.175°) m／度、南北 110574 m／度），98 欄 × 97 列（第 0 列在北）。
  比例＝建成像素 ÷ 陸地像素；≥0.25 → 1 市區 1.1 m；≥0.06 → 2 郊區 2 m；其他陸地 → 3（4 m 以上）；沒有陸地 → 0。
  像素依中心點歸格。面積以像素中心緯度的實際面積累加（km²）。
用法：python -I zone_grid.py <WorldCover tif> <輸出資料夾> [協調者網格 txt（比對用）]
輸出：zone_grid.txt（同協調者格式）、zone_grid.json（每格比例、陸地／建成 km²、代碼）"""
import sys, os, struct, zlib, math, json

LON0, LAT0, CELL = 120.44, 26.05, 2000.0
NC, NR = 98, 97
MX = 111320 * math.cos(math.radians(25.175)); MZ = 110574.0
DLON, DLAT = CELL / MX, CELL / MZ
T_CITY, T_SUB = 0.25, 0.06
GLAT0, GLON0 = 25.178, 121.410; GKX = 111320 * math.cos(math.radians(GLAT0)) * 2; GKZ = 222640; QC = 4032      # 遊戲投影（tools/d03_tiers/z18.py）
LAT_MIN = float(os.environ.get('ZONE_LAT_MIN', '24.3'))      # 南邊裁在地圖邊（遊戲 z = +194,400 約在 24.305°）；協調者的網格也是這樣算（第 96 列只算 24.3° 以北），代碼逐格一致

def tiff(path):
    f = open(path, 'rb'); h = f.read(8); bo = '<' if h[:2] == b'II' else '>'
    off = struct.unpack(bo + 'I', h[4:8])[0]; f.seek(off); n = struct.unpack(bo + 'H', f.read(2))[0]
    tags = {}
    for _ in range(n):
        t, ty, c, v = struct.unpack(bo + 'HHI4s', f.read(12)); tags[t] = (ty, c, v)
    def val(t):
        ty, c, v = tags[t]; sz = {1: 1, 2: 1, 3: 2, 4: 4, 12: 8}[ty]; fm = {1: 'B', 2: 'c', 3: 'H', 4: 'I', 12: 'd'}[ty]
        if sz * c <= 4: raw = v[:sz * c]
        else: p = struct.unpack(bo + 'I', v)[0]; cur = f.tell(); f.seek(p); raw = f.read(sz * c); f.seek(cur)
        return struct.unpack(bo + fm * c, raw)
    W, H = val(256)[0], val(257)[0]; assert val(259)[0] == 8 and val(258)[0] == 8, '只支援 8 位元 deflate'
    assert tags.get(317) is None or val(317)[0] == 1, '不支援 predictor'
    TW, TH = val(322)[0], val(323)[0]; offs, cnts = val(324), val(325)
    sc = val(33550); tp = val(33922)
    return f, W, H, TW, TH, offs, cnts, (tp[3], tp[4], sc[0], sc[1])

def main():
    tif, out = sys.argv[1], sys.argv[2]; os.makedirs(out, exist_ok=True)
    f, W, H, TW, TH, offs, cnts, (lon00, lat00, dx, dy) = tiff(tif)
    ntx = (W + TW - 1) // TW
    lon1, lat1 = LON0 + NC * DLON, LAT0 - NR * DLAT
    c0 = max(0, int((LON0 - lon00) / dx) - 1); c1 = min(W, int((lon1 - lon00) / dx) + 2)
    r0 = max(0, int((lat00 - LAT0) / dy) - 1); r1 = min(H, int((lat00 - lat1) / dy) + 2)
    # 每個像素欄（中心）→ 網格欄；切成連續段 [(網格欄, a, b)]（a、b 為 c0 起算的位移）
    # 同時切到遊戲 z17 格（4,032 遊戲 m）的欄：每段 = (網格欄, z17 欄, a, b)，另外統計「分區格 × z17 格」交集裡的陸地像素（航照分級用）
    def key(c):
        lon = lon00 + (c + 0.5) * dx
        return (math.floor((lon - LON0) / DLON), math.floor((lon - GLON0) * GKX / QC))
    segs = []; prev = None; a = 0
    for c in range(c0, c1 + 1):
        gc = key(c) if c < c1 else None
        if c == c0: prev = gc; continue
        if gc != prev:
            if prev is not None and 0 <= prev[0] < NC: segs.append((prev[0], prev[1], a, c - c0))
            prev = gc; a = c - c0
    built = [[0] * NC for _ in range(NR)]; land = [[0] * NC for _ in range(NR)]
    pair = {}
    bkm = [[0.0] * NC for _ in range(NR)]; lkm = [[0.0] * NC for _ in range(NR)]
    tx0, tx1 = c0 // TW, (c1 - 1) // TW
    for ty in range(r0 // TH, (r1 - 1) // TH + 1):
        tiles = []
        for tx in range(tx0, tx1 + 1):
            k = ty * ntx + tx; f.seek(offs[k]); tiles.append(zlib.decompress(f.read(cnts[k])))
        for rr in range(max(r0, ty * TH), min(r1, (ty + 1) * TH)):
            lat = lat00 - (rr + 0.5) * dy; gr = math.floor((LAT0 - lat) / DLAT)
            if not (0 <= gr < NR) or lat < LAT_MIN: continue
            qj = math.floor((GLAT0 - lat) * GKZ / QC)
            y = rr - ty * TH
            row = b''.join(t[y * TW:(y + 1) * TW] for t in tiles)
            row = row[c0 - tx0 * TW:c1 - tx0 * TW]
            pa = (dx * 111320 * math.cos(math.radians(lat))) * (dy * 110574) / 1e6
            Bg, Lg, bk, lk = built[gr], land[gr], bkm[gr], lkm[gr]
            for gc, qi, a, b in segs:
                s = row[a:b]; nb = s.count(50); nl = len(s) - s.count(0) - s.count(80)
                Bg[gc] += nb; Lg[gc] += nl; bk[gc] += nb * pa; lk[gc] += nl * pa
                if nl: k = (gr, gc, qi, qj); pair[k] = pair.get(k, 0) + nl
    code = [[0] * NC for _ in range(NR)]; ratio = [[0.0] * NC for _ in range(NR)]
    for r in range(NR):
        for c in range(NC):
            if land[r][c]:
                q = built[r][c] / land[r][c]; ratio[r][c] = q
                code[r][c] = 1 if q >= T_CITY else 2 if q >= T_SUB else 3
    tot = {'land': 0.0, '1': 0.0, '2': 0.0, '3': 0.0}; ncell = {'1': 0, '2': 0, '3': 0}
    for r in range(NR):
        for c in range(NC):
            k = code[r][c]
            if k: tot['land'] += lkm[r][c]; tot[str(k)] += lkm[r][c]; ncell[str(k)] += 1
    L = ['# ⑦ tools/d03_zone/zone_grid.py 重算（WorldCover 2021 v200 N24E120）。列號 空格 98 個代碼；沒列出的列全是 0。0 無陸地、1 市區 1.1 m、2 郊區 2 m、3 4 m 以上']
    for r in range(NR):
        s = ''.join(str(v) for v in code[r])
        if s.strip('0'): L.append(f'{r} {s}')
    open(os.path.join(out, 'zone_grid.txt'), 'w', encoding='utf-8', newline='\n').write('\n'.join(L) + '\n')
    json.dump({'lon0': LON0, 'lat0': LAT0, 'dlon': DLON, 'dlat': DLAT, 'nc': NC, 'nr': NR, 'code': code,
               'ratio': [[round(v, 4) for v in r] for r in ratio], 'land_km2': [[round(v, 4) for v in r] for r in lkm],
               'built_km2': [[round(v, 4) for v in r] for r in bkm], 'land_px': land, 'built_px': built,
               'totals_km2': {k: round(v, 1) for k, v in tot.items()}, 'cells': ncell,
               'z17_pairs': [[r, c, i, j, n] for (r, c, i, j), n in sorted(pair.items())]},
              open(os.path.join(out, 'zone_grid.json'), 'w', encoding='utf-8'))
    print('陸地 km²（依陸地像素面積）', {k: round(v) for k, v in tot.items()}, '格數', ncell,
          '以格數×4 km²', {k: v * 4 for k, v in ncell.items()})
    if len(sys.argv) > 3:
        ref = {}
        for ln in open(sys.argv[3], encoding='utf-8'):
            if ln[:1].isdigit(): r, s = ln.split(); ref[int(r)] = s
        diff = []
        for r in range(NR):
            s = ref.get(r, '0' * NC)
            for c in range(NC):
                if int(s[c]) != code[r][c]: diff.append((r, c, int(s[c]), code[r][c], round(ratio[r][c], 4)))
        print('和協調者網格不同的格：', len(diff))
        for d in diff: print('  列 %d 欄 %d：協調者 %d、重算 %d（比例 %.4f）' % d)
if __name__ == '__main__':
    main()
