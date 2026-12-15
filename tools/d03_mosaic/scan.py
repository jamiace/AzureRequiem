#!/usr/bin/env python3
"""46.88：掃描所有航照層（本體 photo17 q/r、photoF f、photo p；外圈 photo_tiers q/r/f/p；母檔 photo17o q）找馬賽克遮蔽。
用法（Blender 附的 Python，見 common.py）：python -I tools/d03_mosaic/scan.py [--only 子字串] [--np 12]
輸出：.tmp/mosaic_report/regions.json、regions.csv、criteria.txt、before/*.jpg（每區一張）、tiles/*.jpg（每張有命中的圖一張總覽）
      .tmp/mosaic_work/masks/<rel>.png（掃描層解析度的遮罩，補圖用）"""
import os, sys, json, math, time, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
import numpy as np, cv2
import detect as D

def airports():
    t = open(os.path.join(C.WT, 'src/world/d03Airports.ts'), encoding='utf-8').read()
    rw = json.loads(t.split('export const D03_RUNWAYS: D03Runway[] = ')[1].split(';\n')[0])
    return [(np.array(r['p']).reshape(-1, 2), r['w']) for r in rw]
AIR = None
def near_airport(x, z, r=2500):
    global AIR
    if AIR is None: AIR = airports()
    for p, w in AIR:
        for k in range(len(p) - 1):
            a, b = p[k], p[k + 1]; d = b - a; L2 = max(d @ d, 1e-9)
            t = np.clip(((x - a[0]) * d[0] + (z - a[1]) * d[1]) / L2, 0, 1)
            if math.hypot(x - a[0] - t * d[0], z - a[1] - t * d[1]) < r + w / 2: return True
    return False

def thumb(img, m, x0, y0, x1, y1, out, maxs=384):
    H, W = img.shape[:2]; mw, mh = x1 - x0, y1 - y0; pad = int(max(mw, mh) * 0.25) + 8
    a0, b0, a1, b1 = max(0, x0 - pad), max(0, y0 - pad), min(W, x1 + pad), min(H, y1 + pad)
    v = img[b0:b1, a0:a1].copy(); mm = m[b0:b1, a0:a1]
    sc = maxs / max(v.shape[:2]); v = cv2.resize(v, (max(1, int(v.shape[1] * sc)), max(1, int(v.shape[0] * sc))), interpolation=cv2.INTER_AREA if sc < 1 else cv2.INTER_NEAREST)
    mm = cv2.resize(mm, (v.shape[1], v.shape[0]), interpolation=cv2.INTER_NEAREST)
    cs, _ = cv2.findContours(mm, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE); cv2.drawContours(v, cs, -1, (255, 40, 40), 1)
    cv2.imwrite(out, v[:, :, ::-1], [cv2.IMWRITE_JPEG_QUALITY, 88])

def tag(e): return e['rel'].replace('/', '__')[:-5]

def work(batch):
    lv = C.SCAN_LEVEL[batch[0]['layer']]
    imgs = C.decode([e['path'] for e in batch], lv)
    res = []
    for e in batch:
        img = imgs[e['path']]
        t = time.time()
        m, info = D.detect_multi(img)
        regs = []
        if m.any():
            md = os.path.join(C.WORK, 'masks', os.path.dirname(e['rel'])); os.makedirs(md, exist_ok=True)
            cv2.imwrite(os.path.join(md, os.path.basename(e['rel'])[:-5] + '.png'), m * 255)
            n, lab, st, cen = cv2.connectedComponentsWithStats(m, connectivity=8)
            full, s_full, org = C.GEOM[e['layer']]; f = full / img.shape[0]       # 掃描層 → 全解析度
            for k in range(1, n):
                x0, y0, w, h, ar = (int(v) for v in st[k])
                if ar < 40: continue
                cx, cy = cen[k]
                gx, gz = C.px2g(e['layer'], e['i'], e['j'], cx * f, cy * f)
                lon, lat = C.g2ll(gx, gz)
                gx0, gz0 = C.px2g(e['layer'], e['i'], e['j'], x0 * f, y0 * f); gx1, gz1 = C.px2g(e['layer'], e['i'], e['j'], (x0 + w) * f, (y0 + h) * f)
                lo0, la0 = C.g2ll(gx0, gz0); lo1, la1 = C.g2ll(gx1, gz1)
                pxs = s_full * f                    # 掃描層一像素＝幾遊戲 m
                cl = [d for d in info if x0 <= d['cx'] <= x0 + w and y0 <= d['cy'] <= y0 + h]
                r = {'id': f"{tag(e)}#{k}", 'set': e['set'], 'layer': e['layer'], 'rel': e['rel'], 'tile': os.path.basename(e['rel'])[:-5],
                     'bbox_px': [round(x0 * f), round(y0 * f), round((x0 + w) * f), round((y0 + h) * f)], 'scan_level': lv,
                     'lon': round(lon, 6), 'lat': round(lat, 6), 'bbox_ll': [round(lo0, 6), round(la1, 6), round(lo1, 6), round(la0, 6)],
                     'game_xz': [round(gx), round(gz)], 'area_px_full': int(ar * f * f), 'area_m2_real': round(ar * (pxs / 2) ** 2),
                     'P_full_px': round(float(np.median([d['P'] for d in cl])) * f, 1) if cl else None,
                     'theta': round(float(np.median([d['theta'] for d in cl])), 2) if cl else None, 'n_blocks': int(sum(d['n_blocks'] for d in cl if d.get('pass') != 2)),
                     'airport': near_airport(gx, gz)}
                bd = os.path.join(C.REPORT, 'before'); os.makedirs(bd, exist_ok=True)
                thumb(img, (lab == k).astype(np.uint8), x0, y0, x0 + w, y0 + h, os.path.join(bd, r['id'].replace('#', '_r') + '.jpg'))
                regs.append(r)
            td = os.path.join(C.REPORT, 'tiles'); os.makedirs(td, exist_ok=True)
            v = img.copy(); cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE); cv2.drawContours(v, cs, -1, (255, 40, 40), 2)
            cv2.imwrite(os.path.join(td, tag(e) + '.jpg'), cv2.resize(v, (512, 512), interpolation=cv2.INTER_AREA)[:, :, ::-1], [cv2.IMWRITE_JPEG_QUALITY, 85])
        res.append({'rel': e['rel'], 'set': e['set'], 'layer': e['layer'], 'frac': float(m.mean()), 'regions': regs, 'sec': round(time.time() - t, 2)})
    return res

def main():
    a = sys.argv[1:]; only = None; NP = 12
    while a:
        if a[0] == '--only': only = a[1]; a = a[2:]
        elif a[0] == '--np': NP = int(a[1]); a = a[2:]
        else: a = a[1:]
    os.makedirs(C.REPORT, exist_ok=True); os.makedirs(C.WORK, exist_ok=True)
    open(os.path.join(C.REPORT, 'criteria.txt'), 'w', encoding='utf-8').write(D.CRITERIA + '\n' + D.grow.__doc__)
    print(D.CRITERIA)
    inv = C.inventory()
    # photo_tiers 的 q_ 是 photo17o 的複本：同大小同內容就不重掃（報告照 photo17o）
    o17 = {os.path.basename(e['path']): e for e in inv if e['set'] == 'photo17o'}
    todo = []; dup = []
    for e in inv:
        if only and only not in e['rel']: continue
        if e['set'] == 'tiers' and e['layer'] == 'q':
            o = o17.get(os.path.basename(e['path']))
            if o and os.path.getsize(o['path']) == os.path.getsize(e['path']) and C.sha(o['path']) == C.sha(e['path']): dup.append(e['rel']); continue
        todo.append(e)
    print('files', len(inv), 'to scan', len(todo), 'tiers q_ = photo17o copies', len(dup), flush=True)
    batches = []
    for L in 'qrfp':
        es = [e for e in todo if e['layer'] == L]
        batches += [es[k:k + 6] for k in range(0, len(es), 6)]
    from multiprocessing import Pool
    out = []; t0 = time.time()
    with Pool(NP) as P:
        for k, r in enumerate(P.imap_unordered(work, batches)):
            out += r
            hit = [x for x in r if x['regions']]
            if hit or k % 20 == 0: print(f'[{k + 1}/{len(batches)} {time.time() - t0:.0f}s]', ' '.join(f"{x['rel'].split('/')[-1]}:{len(x['regions'])}" for x in hit), flush=True)
    regs = [g for x in out for g in x['regions']]
    json.dump({'criteria': D.CRITERIA, 'tiers_q_copies': dup, 'files': len(inv), 'scanned': len(out), 'regions': regs,
               'tiles_hit': sorted(x['rel'] for x in out if x['regions'])}, open(os.path.join(C.REPORT, 'regions.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    with open(os.path.join(C.REPORT, 'regions.csv'), 'w', encoding='utf-8-sig') as f:
        f.write('id,set,layer,tile,x0,y0,x1,y1,lon,lat,lon0,lat0,lon1,lat1,area_m2_real,area_px_full,P_full_px,theta,n_blocks,airport\n')
        for g in sorted(regs, key=lambda g: -g['area_m2_real']):
            f.write(','.join(str(v) for v in [g['id'], g['set'], g['layer'], g['tile'], *g['bbox_px'], g['lon'], g['lat'], *g['bbox_ll'], g['area_m2_real'], g['area_px_full'], g['P_full_px'], g['theta'], g['n_blocks'], int(g['airport'])]) + '\n')
    by = {}
    for g in regs: by.setdefault(f"{g['set']}/{g['layer']}", []).append(g)
    for k, v in sorted(by.items()): print(k, 'regions', len(v), 'tiles', len({g['rel'] for g in v}), 'area km2(real)', round(sum(g['area_m2_real'] for g in v) / 1e6, 3))
if __name__ == '__main__':
    main()
