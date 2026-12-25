# -*- coding: utf-8 -*-
"""到處飛、四面看：從島的四個方位、幾種距離與高度各轉一圈，挑出海平線空帶最長、雲最偏一邊的地方。
輸出一張長條圖總覽（每列一圈，左右 360 度，中間朝北）和一張數字表。數字只看雲擋不擋得住（透光率），不看顏色。
用法：python3 ring_check.py <清單.json> <名字> <輸出資料夾> [--km 5,15,40] [--ft 400,3500,10000,30000] [--dir N,E,S,W] [--w 480]
島中心＝原點。pos_ft＝[北, 東, 高]"""
import sys, os, json, copy, time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
DIR = {"N": (1, 0), "E": (0, 1), "S": (-1, 0), "W": (0, -1)}
def longest(b):
    """一圈裡連續 True 最長幾格（頭尾相接）"""
    if b.all(): return len(b)
    b = np.roll(b, -int(np.argmin(b))); n = m = 0
    for v in b: n = n + 1 if v else 0; m = max(m, n)
    return m
def measure(T, el, ft):
    """空帶＝海平線上方 0.15～1.5 度裡大半沒有雲（透光 0.6 以上）的方位，連起來最長幾度；20,000 ft 以上人在雲上面，海平線上方本來就沒雲，改看海平線下方 0.1～1.5 度。偏一邊＝最多和最少的半圈，雲量差多少"""
    dip = np.degrees(np.sqrt(2 * ft * .3048 / 6360e3)); e = el[:, 0]; deg = 360 / T.shape[1]; hi = ft >= 20000; b = (e > -dip - 1.5) & (e < -dip - .1) if hi else (e > -dip + .15) & (e < -dip + 1.5); gap = (T[b] > .6).mean(0) > .6; low = ft < 9000
    s = (e > 1.5) & (e < 35) if low else (e < 0) & (e > -25); c = (T[s] < .5).mean(0); half = np.array([np.roll(c, -i)[:len(c) // 2].mean() for i in range(len(c))])
    return dict(gap=longest(gap) * deg, gap_all=gap.mean() * 100, cover=c.mean() * 100, side=(half.max() - half.min()) * 100)
def main():
    import kit_render as R
    from PIL import Image, ImageDraw
    a = sys.argv[1:]; o = dict(km="5,15,40", ft="400,3500,10000,30000", dir="N,E,S,W", w="480")
    for k in list(o):
        if "--" + k in a: i = a.index("--" + k); o[k] = a[i + 1]; del a[i:i + 2]
    f, name, out = a[:3]; s0 = [s for s in json.load(open(f, encoding="utf-8"))["shots"] if s["name"] == name][0]; os.makedirs(out, exist_ok=True); w = int(o["w"]); rows = []
    for ft in map(int, o["ft"].split(",")):
        for km in map(float, o["km"].split(",")):
            for d in o["dir"].split(","):
                s = copy.deepcopy(s0); s["pos_ft"] = [DIR[d][0] * km * 1000 / .3048, DIR[d][1] * km * 1000 / .3048, ft]; low = ft < 9000; s.update(yaw=0, pitch=0, vfov=20, ring=[-4, 36] if low else [-30, 10], h=w // 9)
                t = time.time(); im, p = R.render(s, w, parts=True); m = measure(p["T"][..., 0], p["el"], ft); tag = f"{ft:>5} ft {km:4.0f} km {d}"; rows.append((tag, m, im)); Image.fromarray(im).save(f"{out}/{name}_{ft}_{km:.0f}_{d}.png")
                print(f"{name} {tag}｜海平線空帶最長 {m['gap']:4.0f} 度、共 {m['gap_all']:3.0f}%｜雲量 {m['cover']:3.0f}%、半圈差 {m['side']:3.0f}%｜{time.time() - t:.0f} 秒", flush=True)
    h = rows[0][2].shape[0]; I = Image.new("RGB", (w + 130, (h + 3) * len(rows)), (20, 20, 20)); D = ImageDraw.Draw(I)
    for i, (t, m, im) in enumerate(rows): I.paste(Image.fromarray(im), (130, i * (h + 3))); D.text((3, i * (h + 3) + 4), f"{t}\ngap {m['gap']:.0f}  side {m['side']:.0f}", fill="white")
    I.save(f"{out}/{name}_總覽_{o['ft'].replace(',', '-')}.png")
if __name__ == "__main__": main()
