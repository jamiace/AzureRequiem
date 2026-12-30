#!/usr/bin/env python3
"""出擊準備頁的背景和展示台（網頁版是 CSS 即時算的，這裡照 src/styles.css 的數字先算成圖）。
用法：python3 -I make_sortie.py <Ui 資料夾，裡面要有 make_ui.py 做的 background.png>
輸出 sortie_back.png（標題夜空模糊壓暗＋三層漸層）、sortie_stage.png（機體後面的聚光，去背）"""
import sys, numpy as np
from PIL import Image, ImageFilter
D = sys.argv[1]; W, H = 1920, 1080; rng = np.random.default_rng(1)
def over(c, rgb, a): return c * (1 - a[..., None]) + np.array(rgb) * a[..., None]
def ramp(t, stops):      # 透明度照 CSS 的漸層停點
    return np.interp(t, [s[0] for s in stops], [s[1] for s in stops])
# .page.sx.acui::before：四邊多 30 px，cover、水平置中、垂直 70%；blur(14px) brightness(.5) saturate(1.1)
bg = Image.open(D + "/background.png").convert("RGB"); bw, bh = W + 60, H + 60; k = max(bw / bg.width, bh / bg.height); im = bg.resize((round(bg.width * k), round(bg.height * k)), Image.LANCZOS)
x0, y0 = (im.width - bw) // 2, round((im.height - bh) * .7); im = im.crop((x0, y0, x0 + bw, y0 + bh)).filter(ImageFilter.GaussianBlur(14)); c = np.asarray(im, float)[30:30 + H, 30:30 + W] * .5
lum = c @ np.array([.213, .715, .072]); c = lum[..., None] + (c - lum[..., None]) * 1.1
# ::after：最後寫的那層在最底
y, x = np.mgrid[0:H, 0:W] + .5; c = over(c, (2.5, 7, 16), .35 + .4 * y / H); r = np.hypot((x - W / 2) / (W / 2 * 2 ** .5), (y - H / 2) / (H / 2 * 2 ** .5)); c = over(c, (0, 0, 0), ramp(r, [(.5, 0), (1, .6)]))
r = np.hypot((x - .32 * W) / (.55 * W), (y - .55 * H) / (.55 * H)); c = over(c, (50, 110, 210), ramp(r, [(0, .3), (.7, 0)]))
Image.fromarray(np.clip(c + rng.random((H, W, 1)), 0, 255).astype(np.uint8)).save(D + "/sortie_back.png", optimize=True)      # 加半級雜訊，暗部漸層才不會一圈一圈
# .pf-spot：機體後面的聚光。網頁還有一片透視地板（.sx-grid），算過：露在框裡的只有最底 14 px，而且全在遮罩的透明區，實際看不到，所以不做
VW, VH = 1122, 783; y, x = np.mgrid[0:VH, 0:VW] + .5; r = np.hypot((x - .5 * VW) / (.48 * VW), (y - .54 * VH) / (.42 * VH)); a = ramp(r, [(0, .28), (.55, .1), (.75, 0)])
rgb = np.stack([ramp(r, [(0, u), (.55, v)]) for u, v in ((110, 40), (175, 90), (255, 180))], -1); Image.fromarray(np.clip(np.concatenate([rgb, a[..., None] * 255], 2) + rng.random((VH, VW, 1)), 0, 255).astype(np.uint8)).save(D + "/sortie_stage.png", optimize=True)
