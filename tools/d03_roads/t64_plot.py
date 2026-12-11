#!/usr/bin/env python3
"""46.xx：觀音山隧道兩端台64 的縱斷面圖（PNG）與數據。輸入 t64_profile.ts 的 JSON。
用法：python -I t64_plot.py PROFILE_JSON END(N|S) TITLE OUT_PNG [METRICS_JSON]
圖：每個方向一格——上：路面高（依種類上色）、路面寬內最高的地形、路中心地形、洞口、封閉段起點、OSM 的橋；下：坡度（20 m 弦）。
數據（洞口外到接點＋隧道露天段）：最大坡度、20 m 內最大坡度變化、台階（4 m 內高差 > 1 m）、重疊的路面（同一點兩層路面高差 0.3～8 m）、
  路面與地形的最小間距、洞口高差、地形挖洞的路面誤差。"""
import sys, json, math
from PIL import Image, ImageDraw, ImageFont

FONT = 'C:/Windows/Fonts/msjh.ttc'
COL = {'S': (31, 111, 209), 'Sw': (142, 68, 173), 'Sh': (230, 126, 34), 'P': (160, 82, 45), 'G': (90, 90, 90), 'To': (46, 157, 87), 'Tc': (20, 90, 50), 'none': (200, 0, 0)}
NAME = {'S': '高架（箱型梁＋橋墩）', 'Sw': '路堤（擋土牆到地面）', 'Sh': '高架線的貼地段', 'P': '畫在地形上的路', 'G': '地面立體路面', 'To': '隧道露天段', 'Tc': '隧道封閉段'}


def metrics(C):
    sm = C['samples']; tieU = C.get('tieU') or 3000
    rng = [p for p in sm if -tieU - 1 <= p['s'] <= C['openLen'] + 40 and p['y'] is not None]
    s = [p['s'] for p in rng]; y = [p['y'] for p in rng]
    g20 = []
    for i in range(len(rng) - 5):
        g20.append((y[i + 5] - y[i]) / (s[i + 5] - s[i]))
    dg = [abs(g20[i + 5] - g20[i]) for i in range(len(g20) - 5)]
    steps = [p for p, q in zip(rng, rng[1:]) if abs(q['y'] - p['y']) > 1.0]
    dbl = 0; prev = False
    for p in rng:
        on = any(a['el'] != p['el'] and a['d'] < 12.2 and 0.3 < abs(a['y'] - p['y']) < 8 for a in p.get('all', []))
        if on and not prev: dbl += 1
        prev = on
    out = [p for p in rng if p['s'] <= 0 and p['k'] in ('S', 'Sw', 'Sh', 'G') and p.get('gd') is not None]
    clr = min((p['y'] - p['gd'] for p in out), default=None)
    clrC = min((p['y'] - p['g'] for p in out), default=None)
    fill = max((p['y'] - p['g'] for p in out if p['k'] in ('Sw', 'Sh', 'G', 'P')), default=None)
    gap = sum(1 for p in out if p['k'] == 'S' and 2.5 < p['y'] - p['g'] < (2.6 if p.get('rch') else 4.0))      # 箱型梁底下有空隙、又沒有橋墩（離地 < 4 m 不放橋墩；46.xx 新線 < 2.6 m）
    o0 = next((p for p in sm if p['s'] <= 0 and p['s'] > -4.1 and p['y'] is not None), None)
    pm = abs(o0['y'] - C['portal'][2]) if o0 else None
    cd = [p['cd'] - 0.6 - p['y'] for p in sm if p['k'] in ('To', 'Tc') and p.get('cd') is not None and p['s'] < C['cut'] + 20]
    return {'maxGrade': max(abs(v) for v in g20), 'maxGradeChange20m': max(dg) if dg else 0, 'steps': len(steps), 'doubleDeck': dbl,
            'minClearDeckWidth': clr, 'minClearCenter': clrC, 'maxFill': fill, 'gapNoPier': gap, 'portalDy': pm,
            'cutDeckErr': max(cd) if cd else None, 'kinds': sorted({p['k'] for p in rng})}


def draw(D, end, title, outp):
    CH = [c for c in D['chains'] if c['end'] == end]
    W, PH, GH, M = 1800, 470, 170, 70
    H = 90 + len(CH) * (PH + GH + 108) + 60
    im = Image.new('RGB', (W, H), (255, 255, 255)); dr = ImageDraw.Draw(im)
    f = lambda n: ImageFont.truetype(FONT, n)
    dr.text((M, 20), title, fill=(0, 0, 0), font=f(30))
    top = 80
    allm = []
    for C in CH:
        m = metrics(C); allm.append(m)
        tieU = C.get('tieU') or 3000
        sm = [p for p in C['samples'] if p['s'] >= -tieU - 400]
        x0, x1 = min(p['s'] for p in sm), max(p['s'] for p in sm)
        ys = [p['y'] for p in sm if p['y'] is not None] + [p['g'] for p in sm] + [p['gd'] for p in sm if p.get('gd') is not None]
        y0, y1 = math.floor(min(ys) / 20) * 20 - 10, math.ceil(max(ys) / 20) * 20 + 10
        L, R = M + 40, W - 40
        X = lambda s: L + (s - x0) / (x1 - x0) * (R - L)
        Y = lambda v: top + 40 + (y1 - v) / (y1 - y0) * (PH - 40)
        dr.text((L, top), C['name'] + f'（隧道第 {C["bore"]} 管）', fill=(0, 0, 0), font=f(24))
        # 格線
        for v in range(int(y0), int(y1) + 1, 20):
            dr.line([(L, Y(v)), (R, Y(v))], fill=(232, 232, 232)); dr.text((M - 30, Y(v) - 9), str(v), fill=(110, 110, 110), font=f(15))
        for sx in range(int(math.ceil(x0 / 500) * 500), int(x1) + 1, 500):
            dr.line([(X(sx), top + 40), (X(sx), top + PH)], fill=(232, 232, 232)); dr.text((X(sx) - 20, top + PH + 3), f'{sx} m', fill=(90, 90, 90), font=f(15))
        # 地形（路中心，填色）與路面寬內最高
        poly = [(X(p['s']), Y(p['g'])) for p in sm] + [(X(sm[-1]['s']), top + PH), (X(sm[0]['s']), top + PH)]
        dr.polygon(poly, fill=(226, 212, 182))
        dr.line([(X(p['s']), Y(p['g'])) for p in sm], fill=(150, 120, 80), width=2)
        gd = [(X(p['s']), Y(p['gd'])) for p in sm if p.get('gd') is not None]
        for a, b in zip(gd[::2], gd[1::2]): dr.line([a, b], fill=(110, 80, 40), width=1)
        # OSM 的橋
        run = None
        for p in sm:
            if p['s'] <= 0 and p['br']:
                run = [p['s'], p['s']] if run is None else [run[0], p['s']]
            elif run: dr.rectangle([X(run[0]), top + PH - 12, X(run[1]), top + PH - 4], fill=(150, 200, 255)); run = None
        if run: dr.rectangle([X(run[0]), top + PH - 12, X(run[1]), top + PH - 4], fill=(150, 200, 255))
        # 洞口、封閉段起點、接點
        dr.line([(X(0), top + 40), (X(0), top + PH)], fill=(0, 0, 0), width=2); dr.text((X(0) + 4, top + 42), '洞口', fill=(0, 0, 0), font=f(17))
        xo = X(C['openLen'])
        for yy in range(top + 40, top + PH, 10): dr.line([(xo, yy), (xo, yy + 5)], fill=(0, 0, 0), width=2)
        dr.text((xo + 4, top + 42), '封閉段起點', fill=(0, 0, 0), font=f(17))
        xt = X(-tieU)
        for yy in range(top + 40, top + PH, 10): dr.line([(xt, yy), (xt, yy + 5)], fill=(120, 120, 120), width=1)
        dr.text((xt + 4, top + 42), '接點（交流道）', fill=(90, 90, 90), font=f(17))
        # 路面
        prev = None
        for p in sm:
            if p['y'] is None: prev = None; continue
            q = (X(p['s']), Y(p['y']))
            if prev: dr.line([prev[0], q], fill=COL.get(p['k'], (0, 0, 0)), width=4)
            for a in p.get('all', []):
                if a['el'] != p['el'] and a['d'] < 12.2 and 0.3 < abs(a['y'] - p['y']) < 30: dr.ellipse([q[0] - 2, Y(a['y']) - 2, q[0] + 2, Y(a['y']) + 2], fill=(220, 30, 30))
            prev = (q, p)
        # 坡度
        gt = top + PH + 48
        gs, gy_ = [], []
        sv = [p for p in sm if p['y'] is not None]
        for i in range(len(sv) - 5):
            a, b = sv[i], sv[i + 5]
            if b['s'] - a['s'] < 30: gs.append((a['s'] + b['s']) / 2); gy_.append((b['y'] - a['y']) / (b['s'] - a['s']) * 100)
        gmax = min(20, max(8, math.ceil(max(abs(v) for v in gy_) / 2) * 2)) if gy_ else 12      # 超過 ±20% 的畫在邊上
        gy_ = [max(-gmax, min(gmax, v)) for v in gy_]
        G = lambda v: gt + GH / 2 - v / gmax * (GH / 2)
        for v in (-gmax, -6, 0, 6, gmax):
            dr.line([(L, G(v)), (R, G(v))], fill=(200, 200, 200) if v else (150, 150, 150)); dr.text((M - 30, G(v) - 9), f'{v}%', fill=(110, 110, 110), font=f(14))
        dr.text((L, gt - 20), '坡度（20 m 弦，往右＝往隧道裡為正；超過 ±20% 畫在邊上）', fill=(60, 60, 60), font=f(16))
        pts = [(X(a), G(b)) for a, b in zip(gs, gy_)]
        for a, b in zip(pts, pts[1:]): dr.line([a, b], fill=(200, 40, 40), width=2)
        dr.line([(X(0), gt), (X(0), gt + GH)], fill=(0, 0, 0), width=1)
        # 數據
        def fm(v, k=1, u=''):
            return '—' if v is None else f'{v:.{k}f}{u}'
        txt = (f"最大坡度 {m['maxGrade'] * 100:.1f}%　20 m 內最大坡度變化 {m['maxGradeChange20m'] * 100:.2f}%　台階（4 m 內高差 > 1 m）{m['steps']}　重疊路面 {m['doubleDeck']} 處　"
               f"洞口高差 {fm(m['portalDy'], 2, ' m')}　路面與地形最小間距（路寬內）{fm(m['minClearDeckWidth'], 1, ' m')}　地形挖洞路面誤差 {fm(m['cutDeckErr'], 2, ' m')}")
        dr.text((L, gt + GH + 8), txt, fill=(0, 0, 0), font=f(17))
        top = gt + GH + 60
    # 圖例
    lx = M
    for k in ('S', 'Sw', 'Sh', 'P', 'To', 'Tc'):
        dr.line([(lx, H - 30), (lx + 30, H - 30)], fill=COL[k], width=5); dr.text((lx + 36, H - 41), NAME[k], fill=(0, 0, 0), font=f(16)); lx += 60 + len(NAME[k]) * 16
    dr.rectangle([lx, H - 34, lx + 30, H - 26], fill=(150, 200, 255)); dr.text((lx + 36, H - 41), 'OSM 橋', fill=(0, 0, 0), font=f(16)); lx += 120
    dr.ellipse([lx, H - 33, lx + 6, H - 27], fill=(220, 30, 30)); dr.text((lx + 12, H - 41), '同一點另一層路面', fill=(0, 0, 0), font=f(16)); lx += 170
    dr.rectangle([lx, H - 36, lx + 30, H - 24], fill=(226, 212, 182)); dr.text((lx + 36, H - 41), '地形（路中心；深色細線＝路寬內最高）', fill=(0, 0, 0), font=f(16))
    im.save(outp)
    return allm


if __name__ == '__main__':
    D = json.load(open(sys.argv[1], encoding='utf8'))
    ms = draw(D, sys.argv[2], sys.argv[3], sys.argv[4])
    names = [c['name'] for c in D['chains'] if c['end'] == sys.argv[2]]
    res = dict(zip(names, ms))
    print(json.dumps(res, ensure_ascii=False, indent=1))
    if len(sys.argv) > 5: json.dump(res, open(sys.argv[5], 'w', encoding='utf8'), ensure_ascii=False, indent=1)
