#!/usr/bin/env python3
"""固定機位重查：新拍的跟修好那版並排，逐題判定。退步就不合併。
  python3 -I tools/ue/recheck/compare.py make  <新圖資料夾> <基準資料夾> <輸出資料夾>   並排圖、islands 連續格量測、checklist.md
  python3 -I tools/ue/recheck/compare.py check <輸出資料夾>                             每題都「通過」且寫了說明才回 0
基準資料夾：上一次「通過」的那批（導演認可的在共用資料夾 ue_基準圖_導演認可/機位/，一律先跟那裡比），檔名 <機位>.png/.jpg；沒有基準的題目跟他的影片、照片（ue_cloud_refs/）比，並照原話看，不能寫「跟上次一樣」。"""
import glob, importlib.util, os, sys
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("make_shots", os.path.join(HERE, "make_shots.py")); ms = importlib.util.module_from_spec(spec); spec.loader.exec_module(ms)
# 導演圈過「很喜歡」的地方：機位 → 每塊（左、上、右、下，畫面比例）。並排圖上框出來、每塊各報差多少，變差就不合併
LIKED = {"ok_island": [(0.13, 0.42, 0.29, 0.77), (0.41, 0.52, 0.52, 0.66), (0.53, 0.2, 0.78, 0.41), (0.67, 0.55, 0.88, 0.75)],
         "ok4_e": [(.54, .02, 1., .27), (.45, .15, .79, .38)], "ok4_s": [(.22, .03, .57, .24), (.56, .23, .85, .63)],
         "ok4_w": [(.24, .01, 1., .47), (.41, .67, .94, .97)], "ok4_n": [(.58, .08, .93, .30), (.49, .33, .72, .64), (.74, .34, .96, .69)]}
POP = 12.0      # 島影：一小塊（畫面 1/48 寬）兩格之間亮度跳多少（0～255）要人去看【提案】


def find(d, name):
    hit = [p for e in ("png", "jpg") for p in glob.glob(os.path.join(d, "**", name + "." + e), recursive=True)]
    return sorted(hit)[0] if hit else None


def load(p, w=1280):
    im = Image.open(p).convert("RGB"); return im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)


def cells(im):
    a = np.asarray(im.convert("L"), np.float32); n = a.shape[1] // 48; h, w = a.shape[0] // n * n, 48 * n
    return a[:h, :w].reshape(h // n, n, 48, n).mean((1, 3))


def pair(a, b, boxes=()):
    if b is None: return a, "沒有基準"
    b = b.resize(a.size); d = np.abs(cells(a) - cells(b)); y, x = np.unravel_index(d.argmax(), d.shape)
    o = Image.new("RGB", (a.width * 2 + 8, a.height)); o.paste(b, (0, 0)); o.paste(a, (a.width + 8, 0)); g = ImageDraw.Draw(o); t = ""
    for i, (l, u, r, v) in enumerate(boxes):
        for x0 in (0, a.width + 8): g.rectangle([x0 + l * a.width, u * a.height, x0 + r * a.width, v * a.height], outline=(255, 40, 40), width=2)
        q = d[int(u * d.shape[0]):int(np.ceil(v * d.shape[0])), int(l * d.shape[1]):int(np.ceil(r * d.shape[1]))]; t += "；喜歡的第 %d 塊平均差 %.1f、最差 %.0f" % (i + 1, q.mean(), q.max())
    return o, "平均差 %.1f，最差小塊 %.0f（橫 %d%%、直 %d%%）" % (d.mean(), d.max(), 100 * x / d.shape[1], 100 * y / d.shape[0]) + t


def island(new):
    ims = [find(new, "%s_%02d" % (ms.ISLAND[0], i)) for i in range(ms.SEQ)]
    if None in ims: return None, "缺 %d 格，不能判" % ims.count(None)
    c = [cells(load(p)) for p in ims]; d = np.array([np.abs(b - a) for a, b in zip(c, c[1:])])
    # 雲影慢慢移：相鄰兩格差不多大。忽然出現：某一格的變化遠大於前後
    k, y, x = np.unravel_index(d.argmax(), d.shape); s = Image.new("RGB", (4 * 640, 4 * 360))
    for i, p in enumerate(ims): s.paste(Image.open(p).convert("RGB").resize((640, 360)), (i % 4 * 640, i // 4 * 360))
    return s, "兩格之間最大跳動 %.1f（第 %d→%d 格，橫 %d%%、直 %d%%）%s" % (d.max(), k, k + 1, 100 * x / d.shape[2], 100 * y / d.shape[1], "，要放大看" if d.max() > POP else "")


def make(new, base, out):
    os.makedirs(out, exist_ok=True); md = os.path.join(out, "checklist.md")
    if os.path.exists(md): sys.exit("已經有 %s，換一個輸出資料夾，不蓋掉填好的結果" % md)
    rows = ["# 固定機位重查（左＝上次通過的，右＝這次）", "", "結果只填「通過」或「不通過」；說明寫看到什麼，不能空。", "", "| 機位 | 導演原話 | 不該出現 | 量到 | 結果 | 說明 |", "|---|---|---|---|---|---|"]
    for c in ms.CAMS:
        p = find(new, c[0]); note = "缺圖"
        if p: b = find(base, c[0]); im, note = pair(load(p), load(b) if b else None, LIKED.get(c[0], ())); im.save(os.path.join(out, c[0] + ".jpg"), quality=90)
        rows.append("| %s | %s | %s | %s |  |  |" % (c[0], c[8], c[9], note))
    im, note = island(new); c = ms.ISLAND
    if im: im.save(os.path.join(out, c[0] + ".jpg"), quality=90)
    rows += ["| %s | %s | %s | %s |  |  |" % (c[0], c[8], c[9], note)] + ["| %s | %s | %s | %s |  |  |" % r for r in ms.CLIPS]
    open(md, "w", encoding="utf-8").write("\n".join(rows) + "\n"); print(md)


def check(out):
    bad, seen = [], set()
    for ln in open(os.path.join(out, "checklist.md"), encoding="utf-8"):
        f = [x.strip() for x in ln.strip().strip("|").split("|")]
        if not ln.startswith("|") or len(f) != 6 or f[0] in ("機位", "---"): continue
        seen.add(f[0])
        if f[4] != "通過" or not f[5] or "缺" in f[3]: bad.append("%s：%s %s" % (f[0], f[4] or "還沒看", f[5] or "沒寫說明"))
    miss = {c[0] for c in ms.CAMS} | {ms.ISLAND[0]} | {r[0] for r in ms.CLIPS}
    bad += ["%s：清單裡不見了" % m for m in sorted(miss - seen)]
    print("\n".join(bad) if bad else "全部 %d 題通過" % len(seen)); return 1 if bad else 0


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) == 4 and a[0] == "make": make(*a[1:])
    elif len(a) == 2 and a[0] == "check": sys.exit(check(a[1]))
    else: sys.exit(__doc__)
