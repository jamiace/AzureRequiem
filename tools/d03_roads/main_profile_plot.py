"""46.xx：七條主要道路的縱斷面「修改前／修改後」圖（每條路每個方向一張 PNG）。

用法：python -I main_profile_plot.py BEFORE_JSON AFTER_JSON OUT_DIR
  BEFORE_JSON / AFTER_JSON：main_profile.ts 的輸出（AZR_MAINPROF=off 量的是修改前）
每張圖分成好幾列（每列最多 ROW_KM 公里）：
  灰線 = 修改前的路面，藍線 = 修改後的路面，褐色 = 修改後路面寬內的地形最高點（PIL 畫，不需要 matplotlib），
  紅點 = 20 m 坡度超過上限的地方（修改後），橘色底 = 隧道。
"""
import sys, json, os, math
from PIL import Image, ImageDraw, ImageFont

FONT = 'C:/Windows/Fonts/msjh.ttc'
ROW_KM = 25.0
SLUG = {'國道1號': 'n1', '國道3號': 'n3', '國道5號': 'n5', '台9線北宜公路': 't9', '台2甲陽金公路': 't2a', '台64線': 't64', '台61線': 't61'}
CAP = {'國道1號': .07, '國道3號': .07, '國道5號': .07, '台61線': .07, '台64線': .07, '台9線北宜公路': .10, '台2甲陽金公路': .10}
W, PH, M, GAP = 2000, 300, 90, 70      # 圖寬、每列高、左邊界、列間距


def val(p, i):
    return p[i] if len(p) > i and p[i] is not None else None


def grade20(S):
    """每點往前 20 m 的坡度（20～24 m 內有點才算）"""
    g = [None] * len(S); j = 0
    for i in range(len(S)):
        while j < len(S) and S[j][0] - S[i][0] < 20: j += 1
        if j >= len(S): break
        a, b = val(S[i], 3), val(S[j], 3)
        if S[j][0] - S[i][0] <= 24 and a is not None and b is not None: g[i] = (b - a) / (S[j][0] - S[i][0])
    return g


def poly(dr, pts, col, w):
    seg = []
    for q in pts + [None]:
        if q is None:
            if len(seg) > 1: dr.line(seg, fill=col, width=w)
            seg = []
        else: seg.append(q)


def main():
    B = json.load(open(sys.argv[1], encoding='utf8')); A = json.load(open(sys.argv[2], encoding='utf8')); out = sys.argv[3]
    os.makedirs(out, exist_ok=True); files = []
    f = lambda n: ImageFont.truetype(FONT, n)
    for name, CH in A['roads'].items():
        CB = B['roads'].get(name, [])
        for ci, C in enumerate(CH):
            S = C['S']
            if len(S) < 10: continue
            mb = {p[0]: val(p, 3) for p in CB[ci]['S']} if ci < len(CB) else {}
            g = grade20(S); cap = CAP[name]
            s0, s1 = S[0][0] / 1000, S[-1][0] / 1000; nrow = max(1, math.ceil((s1 - s0) / ROW_KM - 1e-9))
            H = 80 + nrow * (PH + GAP) + 40
            im = Image.new('RGB', (W, H), 'white'); dr = ImageDraw.Draw(im)
            dr.text((M, 18), f'{name}　方向 {ci}（{C["len"] / 1000:.1f} km）　灰：修改前　藍：修改後　褐：路面寬內地形最高　紅點：20 m 坡度超過 {cap * 100:.0f}%　橘底：隧道', fill=(0, 0, 0), font=f(24))
            for r in range(nrow):
                a = s0 + r * ROW_KM; b = a + ROW_KM; top = 80 + r * (PH + GAP)
                R = [p for p in S if a <= p[0] / 1000 <= b]
                if not R: continue
                ys = [v for p in R for v in (val(p, 3), mb.get(p[0])) if v is not None]
                if not ys: continue
                lo, hi = min(ys), max(ys); pad = max(5, (hi - lo) * 0.1); lo -= pad; hi += pad
                X = lambda sk: M + (sk - a) / ROW_KM * (W - M - 20)
                Y = lambda y: max(top, min(top + PH, top + PH - (y - lo) / (hi - lo) * PH))      # 超出範圍的（地形）貼在框邊
                dr.rectangle([M, top, W - 20, top + PH], outline=(180, 180, 180))
                for p in R:      # 隧道底色
                    if val(p, 9): x = X(p[0] / 1000); dr.line([(x, top + 1), (x, top + PH - 1)], fill=(250, 226, 190))
                st = 10 ** math.floor(math.log10(max(1e-6, (hi - lo) / 4))); st *= 5 if (hi - lo) / st > 20 else (2 if (hi - lo) / st > 8 else 1)
                v = math.ceil(lo / st) * st
                while v <= hi:
                    dr.line([(M, Y(v)), (W - 20, Y(v))], fill=(235, 235, 235)); dr.text((8, Y(v) - 9), f'{v:g}', fill=(110, 110, 110), font=f(15)); v += st
                for k in range(int(math.ceil(a)), int(b) + 1):
                    dr.line([(X(k), top), (X(k), top + PH)], fill=(240, 240, 240)); dr.text((X(k) - 12, top + PH + 4), f'{k} km', fill=(90, 90, 90), font=f(14))
                gt = [None if (val(p, 20) if val(p, 20) is not None else val(p, 6)) is None else (X(p[0] / 1000), Y(val(p, 20) if val(p, 20) is not None else val(p, 6))) for p in R]
                poly(dr, gt, (139, 90, 43), 1)
                poly(dr, [None if mb.get(p[0]) is None else (X(p[0] / 1000), Y(mb[p[0]])) for p in R], (150, 150, 150), 2)
                poly(dr, [None if val(p, 3) is None else (X(p[0] / 1000), Y(p[3])) for p in R], (31, 95, 191), 2)
                i0 = S.index(R[0])
                for k, p in enumerate(R):
                    gg = g[i0 + k]
                    if gg is not None and abs(gg) > cap + 0.003 and val(p, 3) is not None:
                        x, y = X(p[0] / 1000), Y(p[3]); dr.ellipse([x - 3, y - 3, x + 3, y + 3], fill=(214, 39, 40))
            dr.text((M, H - 32), '沿線距離（km，遊戲座標；水平、垂直都是實際的 2 倍，坡度 = 實際坡度）；高度：遊戲單位', fill=(60, 60, 60), font=f(18))
            fn = os.path.join(out, f'{SLUG[name]}_dir{ci}.png'); im.save(fn, optimize=True); files.append(fn)
    print('\n'.join(files))


if __name__ == '__main__':
    main()
