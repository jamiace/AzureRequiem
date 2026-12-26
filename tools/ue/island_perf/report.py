# -*- coding: utf-8 -*-
"""把一輪量測變成表：python report.py <拍圖資料夾（shots_result.json 和 png）> <輸出.md>
毫秒＝同機位兩次 base 的平均 − 這一項；兩次 base 的差＝誤差，省的比誤差小就當沒量到。save_* 另外比畫面（平均差、最差 32×32 小塊，0～255）並存並排圖"""
import json, os, sys
import numpy as np
from PIL import Image

d, out = sys.argv[1], sys.argv[2]; R = {s["name"]: s for s in json.load(open(d + "/shots_result.json", encoding="utf-8"))["shots"]}
img = lambda n: np.asarray(Image.open("%s/%s.png" % (d, n)).convert("RGB")).astype("f4")


def diff(a, b):
    e = np.abs(a - b).mean(2); h, w = (v // 32 * 32 for v in e.shape)
    return e.mean(), e[:h, :w].reshape(h // 32, 32, w // 32, 32).mean((1, 3)).max()


L = []
for cam in dict.fromkeys(n.split("__")[0] for n in R):
    a, b = (R[cam + "__" + k]["gpu_ms"] for k in ("base", "base_again")); base = (a + b) / 2; A = img(cam + "__base"); n0 = diff(A, img(cam + "__base_again"))
    L += ["## %s：整格 %.2f 毫秒，誤差 %.2f 毫秒；同設定重拍畫面差 平均 %.3f、最差小塊 %.1f" % (cam, base, abs(a - b), *n0), "", "| 項目 | 整格毫秒 | 少了 | 畫面平均差 | 最差小塊 |", "|---|---|---|---|---|"]
    for n in R:
        c, k = n.split("__")
        if c != cam or k.startswith("base"): continue
        g = R[n]["gpu_ms"]; pic = ("", "")
        if k.startswith("save_"):
            B = img(n); pic = tuple("%.3f" % v for v in diff(A, B)); Image.fromarray(np.concatenate([A, B], 1).astype("u1")).save("%s/並排_%s.jpg" % (os.path.dirname(out) or ".", n), quality=92)
        L.append("| %s | %.2f | %.2f%s | %s | %s |" % (k, g, base - g, "（小於誤差）" if abs(base - g) <= abs(a - b) else "", *pic))
    L.append("")
open(out, "w", encoding="utf-8").write("\n".join(L)); print("\n".join(L))
