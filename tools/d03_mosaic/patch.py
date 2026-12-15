#!/usr/bin/env python3
"""46.88：依 scan.py 的結果（扣掉 review.json 判為誤判的區）補圖，輸出全解析度 PNG，之後 encode.py 壓成 KTX2。
  網格（同網格的圖塊像素對齊，可拼成一張畫布一起補，跨圖塊不會有接縫）：
    q2：z17（2 遊戲 m／像素）：本體 photo17 的 q_、photo17o 的 q_、本體 r_（放大 2 倍拼進來，補完再縮回）
    p1：z18（1 m）：本體 photo、photo_tiers 的 p_
    f8：遠景（8 m）：先從補好的 q2 縮 4 倍蓋到對應像素（遠景本來就是 z17 的 mip 2），再補 f 自己偵測到、q2 沒蓋到的
  photo_tiers 的 q_（photo17o 複本）、r_（photo17o 去 mip 0）由 encode.py 從補好的 photo17o 產生，不另外補。
用法：python -I tools/d03_mosaic/patch.py [--only 畫布編號,...] [--max N]
輸出：.tmp/mosaic_work/patched_png/<rel>.png、.tmp/mosaic_work/patched.json、.tmp/mosaic_report/after/*.jpg"""
import os, sys, json, math, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
import numpy as np, cv2
import fill as F

def _airfields():
    t = open(os.path.join(C.WT, 'src/world/d03Airports.ts'), encoding='utf-8').read()
    return [np.array(p, np.float64).reshape(-1, 2) for p in json.loads(t.split('export const D03_AIRFIELDS: number[][] = ')[1].split(';\n')[0])]
AIRFIELDS = _airfields()
OUTP = os.path.join(C.WORK, 'patched_png'); AFTER = os.path.join(C.REPORT, 'after')
GRID = {'q2': (2.0, 2016, 16, 2048), 'p1': (1.0, 2016, 16, 2048), 'f8': (8.0, 2016, 16, 2048)}   # 遊戲 m／像素、格距（像素）、重疊、邊長

def tile_org(g, i, j):
    s, N, G, T = GRID[g]; return i * N - G, j * N - G            # 全域像素索引（左上角）

class Src:
    """網格上各圖塊的來源（全解析度解碼，快取）"""
    def __init__(s, inv):
        s.by = {}
        for e in inv: s.by[(e['set'], e['layer'], e['i'], e['j'])] = e
        s.cache = {}; s.patched = {}
    def get(s, e, lv=0):
        k = (e['path'], lv)
        if k not in s.cache:
            if len(s.cache) > 40: s.cache.pop(next(iter(s.cache)))
            s.cache[k] = C.decode([e['path']], lv)[e['path']]
        return s.cache[k]
    def cur(s, e):
        """目前內容（已補過就用補過的）"""
        if e['rel'] in s.patched: return s.patched[e['rel']]
        return s.get(e)
    def q2(s, i, j):
        """q2 網格 (i, j) 的 2048² 內容與來源清單（寫回用）"""
        for key in (('body', 'q', i, j), ('photo17o', 'q', i, j)):
            if key in s.by: return s.cur(s.by[key]), [s.by[key]], 'q'
        if ('body', 'r', i, j) in s.by:
            e = s.by[('body', 'r', i, j)]; return cv2.resize(s.cur(e), (2048, 2048), interpolation=cv2.INTER_CUBIC), [e], 'r'
        return None, [], None

def load_regions():
    R = json.load(open(os.path.join(C.REPORT, 'regions.json'), encoding='utf-8'))
    rv = os.path.join(C.REPORT, 'review.json')
    rej = set(json.load(open(rv, encoding='utf-8')).get('reject', [])) if os.path.exists(rv) else set()
    return [g for g in R['regions'] if g['id'] not in rej], rej

def region_mask(g, full):
    """區的遮罩（全解析度，該圖塊座標）"""
    m = cv2.imread(os.path.join(C.WORK, 'masks', g['rel'][:-5] + '.png'), cv2.IMREAD_GRAYSCALE)
    m = (m > 0).astype(np.uint8)
    n, lab = cv2.connectedComponents(m, connectivity=8)
    k = int(g['id'].split('#')[1]); mm = (lab == k).astype(np.uint8)
    return cv2.resize(mm, (full, full), interpolation=cv2.INTER_NEAREST)

def merge_boxes(boxes, pad):
    """[(x0,y0,x1,y1,payload)] → 合併重疊（含 pad）的框"""
    bs = [[b[0], b[1], b[2], b[3], [b[4]]] for b in boxes]
    ch = True
    while ch:
        ch = False; out = []
        while bs:
            a = bs.pop()
            k = 0
            while k < len(bs):
                b = bs[k]
                if a[0] - pad < b[2] and b[0] - pad < a[2] and a[1] - pad < b[3] and b[1] - pad < a[3]:
                    a = [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3]), a[4] + b[4]]; bs.pop(k); ch = True
                else: k += 1
            out.append(a)
        bs = out
    return bs

def canvas(g, src, box, getter):
    """box：全域像素 (x0,y0,x1,y1) → 畫布 uint8、valid、[(tile key, 畫布內位置)]"""
    s, N, G, T = GRID[g]; x0, y0, x1, y1 = box
    Wc, Hc = x1 - x0, y1 - y0
    img = np.zeros((Hc, Wc, 3), np.uint8); val = np.zeros((Hc, Wc), bool)
    tiles = []
    for j in range(math.floor((y0 + G) / N) - 1, math.floor((y1 + G) / N) + 1):
        for i in range(math.floor((x0 + G) / N) - 1, math.floor((x1 + G) / N) + 1):
            a, info, kind = getter(i, j)
            if a is None: continue
            ox, oy = tile_org(g, i, j)
            # 只貼內部（重疊邊由隔壁負責），但畫布邊上沒有隔壁時也貼
            ix0, iy0, ix1, iy1 = ox + G, oy + G, ox + G + N, oy + G + N
            cx0, cy0, cx1, cy1 = max(ix0, x0), max(iy0, y0), min(ix1, x1), min(iy1, y1)
            if cx1 > cx0 and cy1 > cy0:
                img[cy0 - y0:cy1 - y0, cx0 - x0:cx1 - x0] = a[cy0 - oy:cy1 - oy, cx0 - ox:cx1 - ox]
            fx0, fy0, fx1, fy1 = max(ox, x0), max(oy, y0), min(ox + T, x1), min(oy + T, y1)
            if fx1 > fx0 and fy1 > fy0: tiles.append((i, j, info, kind, ox, oy))
    val = img.astype(np.int32).sum(2) > 6
    return img, val, tiles

def thumbs(name, before, after, M):
    os.makedirs(AFTER, exist_ok=True)
    H, W = before.shape[:2]; sc = min(1.0, 900 / max(H, W))
    b = cv2.resize(before, (max(1, int(W * sc)), max(1, int(H * sc))), interpolation=cv2.INTER_AREA)
    a = cv2.resize(after, (b.shape[1], b.shape[0]), interpolation=cv2.INTER_AREA)
    mm = cv2.resize(M.astype(np.uint8), (b.shape[1], b.shape[0]), interpolation=cv2.INTER_NEAREST)
    cs, _ = cv2.findContours(mm, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE); b = b.copy(); cv2.drawContours(b, cs, -1, (255, 40, 40), 1)
    sep = np.full((b.shape[0], 6, 3), 255, np.uint8)
    cv2.imwrite(os.path.join(AFTER, name + '.jpg'), np.concatenate([b, sep, a], 1)[:, :, ::-1], [cv2.IMWRITE_JPEG_QUALITY, 88])

def save(e, a, rec, before_size=None):
    p = os.path.join(OUTP, e['rel'][:-5] + '.png'); os.makedirs(os.path.dirname(p), exist_ok=True)
    cv2.imwrite(p, a[:, :, ::-1], [cv2.IMWRITE_PNG_COMPRESSION, 1])
    rec[e['rel']] = {'png': p, 'layer': e['layer'], 'set': e['set'], 'src': e['path']}

def run_grid(g, regs, src, sat, rec, only, mx, done_masks):
    s, N, G, T = GRID[g]
    layers = {'q2': ('q', 'r'), 'p1': ('p',), 'f8': ('f',)}[g]
    boxes = []
    for r in regs:
        if r['layer'] not in layers: continue
        i, j = (src.by[(r['set'], r['layer'], *map(int, r['tile'][2:].replace('m', '-').split('_')))]['i'], src.by[(r['set'], r['layer'], *map(int, r['tile'][2:].replace('m', '-').split('_')))]['j'])
        f = 2 if (g == 'q2' and r['layer'] == 'r') else 1
        ox, oy = tile_org(g, i, j)
        b = r['bbox_px']
        boxes.append((ox + b[0] * f, oy + b[1] * f, ox + b[2] * f, oy + b[3] * f, r))
    pad = int(round(500 / s))
    cvs = merge_boxes(boxes, pad)
    cvs.sort(key=lambda b: -(b[2] - b[0]) * (b[3] - b[1]))
    print(g, 'canvases', len(cvs), flush=True)
    getter = (lambda i, j: src.q2(i, j)) if g == 'q2' else (lambda i, j: (lambda e: (src.cur(e), [e], g[0]) if e else (None, [], None))(src.by.get(('body', g[0], i, j)) or src.by.get(('tiers', g[0], i, j))))
    for ci, cb in enumerate(cvs):
        name = f'{g}_{ci:03d}'
        if only and name not in only: continue
        if mx and ci >= mx: break
        t0 = time.time()
        m = int(round(400 / s))
        box = (cb[0] - m, cb[1] - m, cb[2] + m, cb[3] + m)
        def build(box):
            img, val, tiles = canvas(g, src, box, getter)
            M = np.zeros(val.shape, np.uint8); airport = False
            for r in cb[4]:
                e = src.by[(r['set'], r['layer'], *map(int, r['tile'][2:].replace('m', '-').split('_')))]
                f = 2 if (g == 'q2' and r['layer'] == 'r') else 1
                full = C.GEOM[r['layer']][0]
                rm = region_mask(r, full)
                if f == 2: rm = cv2.resize(rm, (full * 2, full * 2), interpolation=cv2.INTER_NEAREST)
                ox, oy = tile_org(g, e['i'], e['j'])
                ax0, ay0 = max(ox, box[0]), max(oy, box[1]); ax1, ay1 = min(ox + rm.shape[1], box[2]), min(oy + rm.shape[0], box[3])
                if ax1 > ax0 and ay1 > ay0: M[ay0 - box[1]:ay1 - box[1], ax0 - box[0]:ax1 - box[0]] |= rm[ay0 - oy:ay1 - oy, ax0 - ox:ax1 - ox]
                airport |= bool(r.get('airport'))
            return img, val, tiles, M, airport
        img, val, tiles, M, airport = build(box)
        # 機場：OSM 機場外框（D03_AIRFIELDS）內有 ≥ 25% 已偵測為遮蔽 → 整個機場外框都補（邊緣糊掉、偵測漏掉的格子一起蓋掉）
        hit = []
        for poly in AIRFIELDS:
            P = np.round(poly / s - [box[0], box[1]]).astype(np.int32)
            if P[:, 0].max() < 0 or P[:, 1].max() < 0 or P[:, 0].min() >= M.shape[1] or P[:, 1].min() >= M.shape[0]: continue
            pm = np.zeros(M.shape, np.uint8); cv2.fillPoly(pm, [P], 1)
            pv = (pm > 0) & val
            if pv.sum() and (M.astype(bool) & pv).sum() / pv.sum() >= 0.25: hit.append(poly)
        if hit:
            mg = int(round(300 / s))
            nb = (min(box[0], min(int(p[:, 0].min() / s) - mg for p in hit)), min(box[1], min(int(p[:, 1].min() / s) - mg for p in hit)),
                  max(box[2], max(int(p[:, 0].max() / s) + mg for p in hit)), max(box[3], max(int(p[:, 1].max() / s) + mg for p in hit)))
            if nb != box: box = nb; img, val, tiles, M, airport = build(box)
            # 只收外框內「平滑」的地方（遮蔽格；周長 ~80 遊戲 m 視窗內 ≥ 60% 平坦）、且和已偵測的範圍相連；外框內真實的航照（有紋理）保留
            import detect as DT
            _, Gc = DT.grad(img)
            wn = max(5, int(80 / s)) | 1
            smooth = cv2.blur((Gc < 1.2).astype(np.float32), (wn, wn)) >= 0.6
            for poly in hit:
                pm = np.zeros(M.shape, np.uint8); cv2.fillPoly(pm, [np.round(poly / s - [box[0], box[1]]).astype(np.int32)], 1)
                pm = cv2.dilate(pm, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * int(30 / s) + 1,) * 2))
                add = (pm.astype(bool) & smooth & val) | M.astype(bool)
                n_, lab = cv2.connectedComponents(add.astype(np.uint8), connectivity=8)
                keep = np.unique(lab[M.astype(bool)]); keep = keep[keep > 0]
                M = np.isin(lab, keep).astype(np.uint8)
                M = cv2.morphologyEx(M, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * int(40 / s) + 1,) * 2))
            airport = True
        if g in done_masks:     # f8：q2 已經蓋過的地方不再補
            M &= (1 - done_masks[g](box, M.shape)).astype(np.uint8)
            if not M.any(): continue
        dil = int(round(8 / s)) + 3
        M = cv2.dilate(M, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * dil + 1,) * 2)).astype(bool) & val
        x0g, z0g = box[0] * s, box[1] * s           # 全域像素索引 0 的左上角＝遊戲座標 0
        out, alpha = F.fill(img, M, val, x0g, z0g, s, sat, airport=airport, seed=ci + 11)
        thumbs(name, img, out, M)
        # 寫回各圖塊
        nt = 0
        for (i, j, info, kind, ox, oy) in tiles:
            for e in info:
                a = src.cur(e).copy()
                if kind == 'r':      # 本體 r_（1024²）：畫布縮 2 倍
                    fx0, fy0 = max(ox, box[0]), max(oy, box[1]); fx1, fy1 = min(ox + 2048, box[2]), min(oy + 2048, box[3])
                    fx0 += (fx0 - ox) % 2; fy0 += (fy0 - oy) % 2; fx1 -= (fx1 - ox) % 2; fy1 -= (fy1 - oy) % 2
                    if fx1 <= fx0 or fy1 <= fy0: continue
                    sub_al = alpha[fy0 - box[1]:fy1 - box[1], fx0 - box[0]:fx1 - box[0]]
                    if sub_al.max() <= 0: continue
                    ds = lambda z: cv2.resize(z, ((fx1 - fx0) // 2, (fy1 - fy0) // 2), interpolation=cv2.INTER_AREA)
                    al = ds(sub_al.astype(np.float32))[..., None]; o = ds(out[fy0 - box[1]:fy1 - box[1], fx0 - box[0]:fx1 - box[0]])
                    rx0, ry0 = (fx0 - ox) // 2, (fy0 - oy) // 2
                    reg = a[ry0:ry0 + o.shape[0], rx0:rx0 + o.shape[1]]
                    a[ry0:ry0 + o.shape[0], rx0:rx0 + o.shape[1]] = np.clip(reg * (1 - al) + o * al + 0.5, 0, 255).astype(np.uint8)
                else:
                    fx0, fy0 = max(ox, box[0]), max(oy, box[1]); fx1, fy1 = min(ox + T, box[2]), min(oy + T, box[3])
                    sub_al = alpha[fy0 - box[1]:fy1 - box[1], fx0 - box[0]:fx1 - box[0]]
                    if sub_al.max() <= 0: continue
                    sel = sub_al > 0
                    tgt = a[fy0 - oy:fy1 - oy, fx0 - ox:fx1 - ox]
                    tgt[sel] = out[fy0 - box[1]:fy1 - box[1], fx0 - box[0]:fx1 - box[0]][sel]
                src.patched[e['rel']] = a; save(e, a, rec); nt += 1
                rec[e['rel']].setdefault('canvases', []).append(name)
        print(name, 'box', box, 'px', M.sum(), 'tiles', nt, 'airport', airport, f'{time.time() - t0:.1f}s', flush=True)
        rec.setdefault('_canvases', {})[name] = {'grid': g, 'box_px': list(map(int, box)), 'game_xz0': [x0g, z0g], 'scale': s, 'mask_px': int(M.sum()), 'airport': airport,
                                                  'regions': [r['id'] for r in cb[4]], 'after_thumb': os.path.join(AFTER, name + '.jpg')}

def far_from_q2(src, rec):
    """遠景 f_：補好的 z17（q2）縮 4 倍蓋到對應像素（far.mjs 的對應：f 像素 kx ↔ q 格 i = floor(x/4032)、mx = kx − 12 + 2016F − 504i）"""
    changed = {}
    for rel, v in list(rec.items()):
        if rel.startswith('_') or v['layer'] not in ('q', 'r') or v['set'] == 'tiers': continue
        e = next(x for x in src.by.values() if x['rel'] == rel)
        a = src.patched[rel]; o = src.get(e)
        if v['layer'] == 'q': A, O = cv2.resize(a, (512, 512), interpolation=cv2.INTER_AREA), cv2.resize(o, (512, 512), interpolation=cv2.INTER_AREA)
        else: A, O = cv2.resize(a, (512, 512), interpolation=cv2.INTER_AREA), cv2.resize(o, (512, 512), interpolation=cv2.INTER_AREA)
        d = np.abs(A.astype(np.int32) - O.astype(np.int32)).max(2) > 0
        changed[(e['i'], e['j'])] = (A, d)
    hit = {}
    for (i, j), (A, d) in changed.items():
        for Fi in (math.floor((i * 4032 - 200) / 16128), math.floor((i * 4032 + 4232) / 16128)):
            for Fj in (math.floor((j * 4032 - 200) / 16128), math.floor((j * 4032 + 4232) / 16128)):
                hit.setdefault((Fi, Fj), set()).add((i, j))
    masks = {}
    for (Fi, Fj), cells in hit.items():
        e = src.by.get(('body', 'f', Fi, Fj)) or src.by.get(('tiers', 'f', Fi, Fj))
        if not e: continue
        a = src.cur(e).copy(); mk = np.zeros((2048, 2048), bool)
        ky, kx = np.mgrid[0:2048, 0:2048]
        x = Fi * 16128 - 128 + (kx + 0.5) * 8; z = Fj * 16128 - 128 + (ky + 0.5) * 8
        ci = np.floor(x / 4032).astype(int); cj = np.floor(z / 4032).astype(int)
        for (i, j) in cells:
            A, d = changed[(i, j)]
            sel = (ci == i) & (cj == j)
            mx = kx[sel] - 12 + 2016 * Fi - 504 * i; my = ky[sel] - 12 + 2016 * Fj - 504 * j
            ok = (mx >= 0) & (my >= 0) & (mx < 512) & (my < 512)
            ys, xs = ky[sel][ok], kx[sel][ok]; mx, my = mx[ok], my[ok]
            dd = d[my, mx]
            a[ys[dd], xs[dd]] = A[my[dd], mx[dd]]; mk[ys[dd], xs[dd]] = True
        if mk.any():
            src.patched[e['rel']] = a; save(e, a, rec); rec[e['rel']]['from_q2'] = True; masks[(Fi, Fj)] = mk
            v = np.concatenate([cv2.resize(src.get(e), (768, 768), interpolation=cv2.INTER_AREA), np.full((768, 6, 3), 255, np.uint8), cv2.resize(a, (768, 768), interpolation=cv2.INTER_AREA)], 1)
            cv2.imwrite(os.path.join(AFTER, 'f8_from_q2_' + os.path.basename(e['rel'])[:-5] + '.jpg'), v[:, :, ::-1], [cv2.IMWRITE_JPEG_QUALITY, 85])
    print('far tiles updated from q2', len(masks), flush=True)
    def done(box, shape):
        out = np.zeros(shape, np.uint8)
        for (Fi, Fj), mk in masks.items():
            ox, oy = tile_org('f8', Fi, Fj)
            ax0, ay0 = max(ox, box[0]), max(oy, box[1]); ax1, ay1 = min(ox + 2048, box[2]), min(oy + 2048, box[3])
            if ax1 > ax0 and ay1 > ay0: out[ay0 - box[1]:ay1 - box[1], ax0 - box[0]:ax1 - box[0]] |= mk[ay0 - oy:ay1 - oy, ax0 - ox:ax1 - ox]
        return cv2.dilate(out, np.ones((9, 9), np.uint8))
    return done

def main():
    a = sys.argv[1:]; only = None; mx = 0; grids = ['q2', 'p1', 'f8']
    while a:
        if a[0] == '--only': only = set(a[1].split(',')); a = a[2:]
        elif a[0] == '--max': mx = int(a[1]); a = a[2:]
        elif a[0] == '--grids': grids = a[1].split(','); a = a[2:]
        else: a = a[1:]
    regs, rej = load_regions()
    print('regions', len(regs), 'rejected', len(rej), flush=True)
    src = Src(C.inventory()); sat = F.Sat(); rec = {}
    done = {}
    if 'q2' in grids:
        run_grid('q2', regs, src, sat, rec, only, mx, done)
        done['f8'] = far_from_q2(src, rec)
    if 'p1' in grids: run_grid('p1', regs, src, sat, rec, only, mx, done)
    if 'f8' in grids: run_grid('f8', regs, src, sat, rec, only, mx, done)
    json.dump(rec, open(os.path.join(C.WORK, 'patched.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('patched files', sum(1 for k in rec if not k.startswith('_')))
if __name__ == '__main__':
    main()
