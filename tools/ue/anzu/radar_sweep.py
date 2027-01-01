#!/usr/bin/env python3
"""把 radar_sweep 的輸出畫成並排的雷達圖。顏色和光暈讀 SAzrFlightHud.cpp 的表，光暈是近似（高斯模糊）。
用法：radar_sweep.py <SAzrFlightHud.cpp> <輸出.png> <剩幾秒,逗號分開> <標題=frames.txt> [<標題=frames.txt>…]"""
import re, sys
from PIL import Image, ImageDraw, ImageFilter, ImageChops, ImageFont
import numpy as np
src = open(sys.argv[1]).read(); Z = 2
def table(n):
    s = src[src.index(n + '[] = {') + len(n) + 6:]; s = re.sub(r'//.*', '', s[:s.index('};')])
    return [tuple(int(v, 0) for v in m.split(',')) for m in re.findall(r'FColor\(([^)]*)\)', s)] if 'Color' in n else [float(v.strip(' f\n{')) for v in s.split(',')]
COLS = {}
def cols(path):
    global src; src = open(path).read(); return table('CoreColor'), table('CoreAlpha'), table('HaloColor'), table('HaloAlpha')
def load(f):
    o = []
    for l in open(f):
        t = l.split()
        if t[0] == 'F': o.append(dict(left=float(t[1]), lock=t[2] == '1', fire=t[3] == '1', yaw=float(t[4]), box=[float(x) for x in t[5:9]], it=[]))
        else: o[-1]['it'].append(t)
    return o
def over(im, c, m):      # m：0～1 的遮罩
    im += (np.array(c, float) - im) * m[..., None]
def draw(fr, T):
    CC, CA, HC, HA = T; x0, y0, x1, y1 = fr['box']; W, H = int((x1 - x0) * Z), int((y1 - y0) * Z); im = np.zeros((H, W, 3)) + (96, 112, 128)
    P = lambda v: [((float(v[i]) - x0) * Z, (float(v[i + 1]) - y0) * Z) for i in range(0, len(v), 2)]
    yy, xx = np.mgrid[0:H, 0:W]
    for t in fr['it']:
        c = int(t[1])
        if t[0] == 'Q':
            p = P(t[2:10]); a = [float(v) for v in t[10:14]]; k = Image.new('L', (W, H)); ImageDraw.Draw(k).polygon(p, fill=255); m = np.asarray(k) / 255.
            over(im, CC[c], m * (a[0] + a[1]) / 2 * CA[c])
        else:
            w = float(t[2]) * Z; al = float(t[4]); plain = t[5] == '1'; p = P(t[8:]); p = p + p[:1] if t[3] == '1' else p
            def line(wd):
                k = Image.new('L', (W, H)); ImageDraw.Draw(k).line(p, fill=255, width=max(1, round(wd)), joint='curve'); return k
            k = line(w)
            if not plain:
                over(im, CC[c], np.asarray(k.filter(ImageFilter.GaussianBlur(3 * Z))) / 255. * al * CA[c]); over(im, HC[c], np.asarray(line(w + 4.5 * Z)) / 255. * al * HA[c])
            over(im, CC[c], np.asarray(k) / 255. * al * CA[c])
    return Image.fromarray(im.clip(0, 255).astype('uint8'))
if __name__ == '__main__':
    import glob
    ft = ([f for n in ('NotoSansCJK*Reg*', '*CJK*', '*wqy*', '*.tt[cf]') for f in glob.glob('/usr/share/fonts/**/' + n, recursive=True) if f.endswith(('ttc', 'ttf', 'otf'))] + [None])[0]
    F = lambda n: ImageFont.truetype(ft, n) if ft else ImageFont.load_default()
    want = [float(v) for v in sys.argv[3].split(',')]; rows = []
    for a in sys.argv[4:]:
        name, f = a.split('=')[:2]; f, _, s = f.partition('@'); T = cols(s or sys.argv[1]); fr = load(f); row = []
        for w in want:
            q = min(fr, key=lambda z: abs(z['left'] - w)); i = draw(q, T); row.append((i, ('開火' if q['fire'] else f"剩 {q['left']:.1f} 秒" + ('，已鎖定' if q['lock'] else ''))))
        rows.append((name, row))
    w, h = rows[0][1][0][0].size; O = Image.new('RGB', (len(want) * (w + 12) + 12, sum(h + 100 for _ in rows) + 12), (18, 20, 24)); d = ImageDraw.Draw(O); y = 8
    for name, row in rows:
        d.text((12, y), name, font=F(34), fill='white')
        for j, (i, s) in enumerate(row): x = 12 + j * (w + 12); d.text((x, y + 48), s, font=F(28), fill=(255, 190, 120)); O.paste(i, (x, y + 90))
        y += h + 100
    O.save(sys.argv[2])
