# -*- coding: utf-8 -*-
"""觀音山隧道洞口的牌子圖（1024 見方，四格；用在哪裡看 tools/ue/stage3/portals.ts 的 board）。用法：python3 -I tools/ue/stage3/signs.py <輸出 png> [字型]
字照導演 12-30 給的南、北兩側照片；照片上看不清楚的地名、紅牌的字、南側牌子下面三行是【提案】。全長照照片：看得出 234，最後一位模糊，讀成 9。"""
import sys
from PIL import Image, ImageDraw, ImageFont
FONT = sys.argv[2] if len(sys.argv) > 2 else "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"
S = Image.new("RGB", (1024, 1024), (229, 231, 228)); d = ImageDraw.Draw(S)


def t(x, y, s, n, c, w=0, a="mm"): d.text((x, y), s, font=ImageFont.truetype(FONT, n), fill=c, anchor=a, stroke_width=w, stroke_fill=c)


K, G, W = (22, 24, 26), (92, 98, 98), (240, 242, 238)
d.rectangle((6, 6, 505, 505), outline=G, width=6); t(255, 84, "觀音山隧道", 86, K, 2); t(255, 195, "全長 2349 公尺", 56, K, 1); t(255, 268, "行車請開頭燈", 44, K, 1); d.rectangle((20, 328, 493, 334), fill=G); t(255, 382, "保持安全距離", 46, K, 1); t(255, 454, "禁止變換車道", 46, K, 1)
d.rectangle((512, 0, 1023, 511), fill=(200, 24, 26)); d.ellipse((590, 78, 947, 435), fill=(240, 240, 238)); t(768, 254, "80", 236, (16, 16, 18), 6)
d.rectangle((0, 512, 511, 1023), fill=(0, 98, 66)); d.rectangle((10, 522, 501, 1013), outline=W, width=6)
for i, (a, b, c) in enumerate((("五股", "Wugu", "3"), ("新莊", "Xinzhuang", "9"), ("板橋", "Banqiao", "11"))):
    y = 600 + i * 150; t(40, y, a, 72, W, 1, "lm"); t(40, y + 56, b, 36, W, 0, "lm"); t(440, y + 10, c, 84, W, 2)
d.rectangle((512, 512, 716, 1023), fill=(168, 22, 30)); d.rectangle((520, 520, 708, 1015), outline=W, width=5)
for i, c in enumerate("隧道開頭燈"): t(613, 570 + i * 99, c, 82, W, 2)
S.save(sys.argv[1])
