# -*- coding: utf-8 -*-
"""離線連續飛行錄影（評審路線）：直接跑 AzrSkyKit.ush 原文。爬升 → 原地轉一圈 → 俯衝穿雲。準備同 kit_render.py。不是 Unreal。
用法：python3 climb_film.py <輸出資料夾> [寬 426] [q 0.8] [每段格數 40,48,32]。已經算好的格子會跳過，可以接著算"""
import copy, json, math, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image, ImageDraw
import kit_render as R


def path(a, b, c):
    """每格（北 ft、東 ft、高 ft、方位、俯仰）。水平 150 m/s：爬升 40 秒、俯衝 25 秒"""
    n, e, o = -98425., 32808., []; u = (math.cos(math.radians(335)), math.sin(math.radians(335))); go = lambda s: s * 150 / .3048
    for i in range(a): k = i / (a - 1); o.append((n + u[0] * go(40 * k), e + u[1] * go(40 * k), 400 + 9600 * k, 335, 5 - 10 * k * k * (3 - 2 * k)))
    n, e = o[-1][:2]
    for i in range(1, b + 1): o.append((n, e, 10000, (335 + 360 * i / b) % 360, -5))
    for i in range(1, c + 1): k = i / c; o.append((n + u[0] * go(25 * k), e + u[1] * go(25 * k), 10000 - 9000 * k, 335, -5 - 17 * math.sin(math.pi * k) ** .5))
    return o


def main():
    a = sys.argv[1:]; o = a[0]; w = int(a[1]) if len(a) > 1 else 426; q = float(a[2]) if len(a) > 2 else .8; seg = [int(x) for x in (a[3] if len(a) > 3 else "40,48,32").split(",")]; os.makedirs(o, exist_ok=True)
    s0 = json.load(open(R.ROOT + "/tools/ue/r44_compare_shots.json"))["shots"][0]; s0["params"]["CloudRealKitTop"] = 1
    for i, (n, e, ft, yaw, pit) in enumerate(path(*seg)):
        f = f"{o}/f{i:03d}.png"
        if os.path.exists(f): continue
        s = copy.deepcopy(s0); s.update(pos_ft=[n, e, ft], yaw=yaw, pitch=pit, h=round(w * 9 / 16 / 2) * 2); im = Image.fromarray(R.render(s, w, q=q)); ImageDraw.Draw(im).text((6, 4), f"{ft:,.0f} ft  {yaw:.0f}", fill=(255, 255, 255)); im.save(f); print(i, int(ft), flush=True)
    subprocess.check_call(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "8", "-i", o + "/f%03d.png", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", o + "/flight.mp4"])


if __name__ == "__main__": main()
