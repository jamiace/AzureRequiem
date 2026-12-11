#!/usr/bin/env python3
"""46.67：把 review.ts 記錄的 2D 繪圖指令（已是畫面座標）點陣化成 PNG（3 倍超取樣、填色 evenodd／nonzero、虛線、裁切、文字）。
只用來產生給導演看的檢查圖；遊戲本身用瀏覽器的 canvas 畫。
用法：python render.py IN.json OUT.png"""
import sys, json, re, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont

SS = 3
src = json.load(open(sys.argv[1], encoding='utf8'))
cx0, cy0, cx1, cy1 = [int(round(v)) for v in src['crop']]
W, H = (cx1 - cx0) * SS, (cy1 - cy0) * SS
img = np.zeros((H, W, 3), np.float32)
img[:] = (0.20, 0.24, 0.22)       # 遊戲畫面（HUD 底下的天空／地面）的代表色：中性的暗灰綠，看得出雷達底色的半透明


def col(s):
    s = s.strip()
    if s.startswith('#'):
        h = s[1:]
        if len(h) == 3: h = ''.join(c * 2 for c in h)
        return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)), 1.0
    m = re.match(r'rgba?\(([^)]+)\)', s)
    v = [float(x) for x in m.group(1).split(',')]
    return (v[0] / 255, v[1] / 255, v[2] / 255), (v[3] if len(v) > 3 else 1.0)


def pts(p):
    return [((p[i] - cx0) * SS, (p[i + 1] - cy0) * SS) for i in range(0, len(p) - 1, 2)]


def fill_mask(paths, rule):
    acc = np.zeros((H, W), bool)
    for q in paths:
        pp = pts(q['p'])
        if len(pp) < 3: continue
        xs = [x for x, _ in pp]; ys = [y for _, y in pp]
        bx0, by0 = max(0, int(min(xs)) - 1), max(0, int(min(ys)) - 1); bx1, by1 = min(W, int(max(xs)) + 2), min(H, int(max(ys)) + 2)
        if bx1 <= bx0 or by1 <= by0: continue
        m = Image.new('1', (bx1 - bx0, by1 - by0), 0); ImageDraw.Draw(m).polygon([(x - bx0, y - by0) for x, y in pp], fill=1)      # 只畫外框範圍（快）
        a = np.asarray(m, bool); sl = acc[by0:by1, bx0:bx1]
        acc[by0:by1, bx0:bx1] = (sl ^ a) if rule == 'evenodd' else (sl | a)
    return acc


def dashed(pp, dash):
    if not dash: return [pp]
    out, cur, on, k, left = [], [pp[0]], True, 0, dash[0] * SS
    for a, b in zip(pp[:-1], pp[1:]):
        L = math.hypot(b[0] - a[0], b[1] - a[1]); s = 0.0
        while L - s > left:
            s += left; t = s / L; p = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
            if on: cur.append(p); out.append(cur)
            cur = [p]; on = not on; k = (k + 1) % len(dash); left = dash[k] * SS
        left -= L - s
        if on: cur.append(b)
        else: cur = [b]
    if on and len(cur) >= 2: out.append(cur)
    return out


def stroke_mask(paths, lw, dash):
    m = Image.new('L', (W, H), 0); d = ImageDraw.Draw(m); w = max(1, int(round(lw * SS)))
    for q in paths:
        pp = pts(q['p'])
        if q.get('c'): pp = pp + [pp[0]]
        for seg in dashed(pp, dash):
            if len(seg) >= 2: d.line(seg, fill=255, width=w, joint='curve')
            if w >= 3:
                for x, y in (seg[0], seg[-1]): d.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=255)
    return np.asarray(m, np.float32) / 255


clipdefs = {}
FONT = 'C:/Windows/Fonts/consola.ttf'
for o in src['ops']:
    if o['t'] == 'clipdef':
        clipdefs[o['id']] = fill_mask(o['paths'], o['rule']); continue
    if o['t'] == 'fill': a = fill_mask(o['paths'], o['rule']).astype(np.float32)
    elif o['t'] == 'stroke': a = stroke_mask(o['paths'], o['lw'], o['dash'])
    elif o['t'] == 'text':
        m = Image.new('L', (W, H), 0); d = ImageDraw.Draw(m)
        f = ImageFont.truetype(FONT, max(6, int(round(o['px'] * SS))))
        x, y = (o['x'] - cx0) * SS, (o['y'] - cy0) * SS
        anchor = {'left': 'l', 'start': 'l', 'center': 'm', 'right': 'r', 'end': 'r'}[o['align']] + ('m' if o.get('base') == 'middle' else 's')
        if 'lw' in o: d.text((x, y), o['s'], font=f, fill=255, anchor=anchor, stroke_width=max(1, int(o['lw'] * SS / 2)))
        else: d.text((x, y), o['s'], font=f, fill=255, anchor=anchor)
        a = np.asarray(m, np.float32) / 255
    else: continue
    for c in o.get('clips', []): a = a * clipdefs[c]
    rgb, al = col(o['col']); al *= o.get('ga', 1.0)
    ys, xs = np.nonzero(a > 0)
    if not len(ys): continue
    y0_, y1_, x0_, x1_ = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    aa = a[y0_:y1_, x0_:x1_, None] * al
    img[y0_:y1_, x0_:x1_] = img[y0_:y1_, x0_:x1_] * (1 - aa) + np.array(rgb, np.float32) * aa
out = Image.fromarray(np.clip(img * 255 + 0.5, 0, 255).astype(np.uint8)).resize((W // SS, H // SS), Image.LANCZOS)
out.save(sys.argv[2], optimize=True)
print(sys.argv[2], out.size)
