# -*- coding: utf-8 -*-
"""離線連續爬升錄影：照搬 AzrSkyKit.ush 原文，一路往前飛、往上爬、鏡頭慢慢往下看。準備同 kit_render.py。不是 Unreal。
用法：python3 climb_film.py <輸出資料夾> [格數 48] [寬 384] [起 ft 400] [迄 ft 12000] [q 0.8]"""
import copy, json, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw
import kit_render as R


def main():
    a = sys.argv[1:]; o = a[0]; n, w, f0, f1, q = [t(a[i + 1]) if len(a) > i + 1 else d for i, (t, d) in enumerate([(int, 48), (int, 384), (float, 400.), (float, 12000.), (float, .8)])]; os.makedirs(o, exist_ok=True)
    s0 = json.load(open(R.ROOT + "/tools/ue/r44_compare_shots.json"))["shots"][0]; s0["params"]["CloudRealKitTop"] = 1; yaw = np.radians(s0["yaw"])
    for i in range(n):
        k = i / (n - 1); s = copy.deepcopy(s0); ft = f0 + (f1 - f0) * k; go = 6000 / .3048 * k      # 全程往前 6 km
        s["pos_ft"] = [s0["pos_ft"][0] + go * np.cos(yaw), s0["pos_ft"][1] + go * np.sin(yaw), ft]; e = k * k * (3 - 2 * k); s["pitch"] = 12 - 27 * e
        im = Image.fromarray(R.render(s, w, q=q)); ImageDraw.Draw(im).text((6, 4), f"{ft:,.0f} ft", fill=(255, 255, 255)); im.save(f"{o}/f{i:03d}.png"); print(i, int(ft), flush=True)
    subprocess.check_call(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "8", "-i", o + "/f%03d.png", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", o + "/climb.mp4"])


if __name__ == "__main__": main()
