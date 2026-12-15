#!/usr/bin/env python3
"""⑦乙案：舊的 75 塊 z18（0.5 m）從原始航照重做需要的國土測繪中心圖磚清單。
  z18：每塊裡 0.5 m 範圍（PHOTO05_RUNS 100 m 格）外擴 60 遊戲 m；z17：每塊（含四邊 16 m 重疊）外擴 200 遊戲 m 裡、0.5 m 範圍以外的陸地分區格。
用法：python -I p75_tiles.py <zone_grid.json> <輸出 tiles.json>"""
import site, sys; sys.path.append(site.getusersitepackages())
import os, re, json, math
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
GAME = os.environ.get('AZR_GAME', 'D:/GitHub/AzureRequiem')
LAT0, LON0 = 25.178, 121.410; KX = 111320 * math.cos(math.radians(LAT0)) * 2; KZ = 222640
def ij(s): a = s.replace('m', '-').split('_'); return int(a[0]), int(a[1])
def p75():
    body = [tuple(map(int, l.split())) for l in open(os.path.join(HERE, 'p_body_4657.txt'), encoding='utf-8') if l.strip() and l[0] != '#']
    L = json.load(open(os.path.join(GAME, 'assets_local/photo_tiers/list.json'), encoding='utf-8'))
    return sorted(set(body) | {ij(n[2:]) for n in L['p']})
def cells05():
    s = open(os.path.join(SRC, 'src/world/d03PhotoMeta.ts'), encoding='utf-8').read()
    R = list(map(int, re.search(r'PHOTO05_RUNS: number\[\] = \[([^\]]*)\]', s).group(1).split(',')))
    c = set()
    for k in range(0, len(R), 3): c.update((R[k], q) for q in range(R[k + 1], R[k + 2] + 1))
    return c
def wm(x, z, Z):
    lon = LON0 + x / KX; lat = LAT0 - z / KZ; n = 2 ** Z
    return ((lon + 180) / 360 * n).astype(int), ((1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n).astype(int)
def zone_code(Z, x, z):
    ZX0 = (Z['lon0'] - 121.41) * KX; ZZ0 = (25.178 - Z['lat0']) * KZ; ZW = Z['dlon'] * KX; ZH = Z['dlat'] * KZ
    c = np.floor((x - ZX0) / ZW).astype(int); r = np.floor((z - ZZ0) / ZH).astype(int); code = np.array(Z['code'])
    ok = (r >= 0) & (c >= 0) & (r < code.shape[0]) & (c < code.shape[1]); out = np.zeros(x.shape, int); out[ok] = code[r[ok], c[ok]]; return out
def main():
    Z = json.load(open(sys.argv[1], encoding='utf-8')); C5 = cells05(); t18 = set(); t17 = set()
    for (i, j) in p75():
        x0, z0 = i * 2016 - 16, j * 2016 - 16
        g = np.arange(-200, 2048 + 200, 10.0) + 5
        X, Zz = np.meshgrid(x0 + g, z0 + g)
        inb = np.vectorize(lambda x, z: (math.floor((z + 194400) / 100), math.floor((x + 194400) / 100)) in C5)(X, Zz)
        # 0.5 m：外擴 60 m（10 m 取樣，往外 6 格）
        from scipy.ndimage import binary_dilation
        core = (X >= x0) & (X < x0 + 2048) & (Zz >= z0) & (Zz < z0 + 2048)
        b6 = binary_dilation(inb, iterations=6) & binary_dilation(core, iterations=6)
        tx, ty = wm(X[b6], Zz[b6], 18); t18 |= set(zip(ty.tolist(), tx.tolist()))
        land = zone_code(Z, X, Zz) > 0
        m17 = binary_dilation(land & ~inb, iterations=20)
        tx, ty = wm(X[m17], Zz[m17], 17); t17 |= set(zip(ty.tolist(), tx.tolist()))
    out = {'z18': sorted(t18), 'z17': sorted(t17), 'tiles': p75()}
    json.dump(out, open(sys.argv[2], 'w'))
    print('p 塊', len(out['tiles']), 'z18 圖磚', len(t18), 'z17 圖磚', len(t17))
if __name__ == '__main__': main()
