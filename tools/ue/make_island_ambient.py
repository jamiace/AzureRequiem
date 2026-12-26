# -*- coding: utf-8 -*-
"""島的天光遮蔽圖 T_AzrIsleAmb.png（1024 RGBA，線性）：島自己把天擋掉幾成。給關掉 Lumen 時用（azr.IsleAmbient 1）。
島的形狀換了（重跑 island_rock.py、height.bin 變了）就要重算；太陽、天氣變了不用。4 核心約 10 秒。
用法：python tools/ue/make_island_ambient.py <height.bin> <輸出資料夾>（要 g++ 或 clang++、numpy、Pillow）"""
import os, re, shutil, subprocess, sys, tempfile
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__)); N = 1024


def main(src, out):
    cc = os.environ.get("CXX") or shutil.which("clang++") or shutil.which("g++"); d = tempfile.mkdtemp()
    try:
        exe, raw = os.path.join(d, "bake"), os.path.join(d, "amb.rgba")
        subprocess.check_call([cc, "-std=c++17", "-O3", "-march=native", "-ffast-math", "-pthread", HERE + "/island_ambient/bake.cpp", "-o", exe])
        t = subprocess.check_output([exe, src, raw, str(N), "check"], encoding="utf-8"); print(t)
        x0, y0, s = [float(v) for v in re.search(r"X0 (\S+) Y0 (\S+) 一邊 (\S+) m", t).groups()]
        w = [float(v) for v in re.search(r"AZR_ISL_AMB = float3\((.*?)\)", open(HERE + "/../../ue/Shaders/AzrIslandReal.ush", encoding="utf-8").read()).group(1).split(",")]
        if max(abs(a - b) for a, b in zip(w, (x0, y0, s))) > 0.5: raise SystemExit("AzrIslandReal.ush 的 AZR_ISL_AMB 要改成 %.2f, %.2f, %.2f" % (x0, y0, s))
        os.makedirs(out, exist_ok=True); Image.fromarray(np.fromfile(raw, np.uint8).reshape(N, N, 4), "RGBA").save(os.path.join(out, "T_AzrIsleAmb.png"))
    finally:
        shutil.rmtree(d)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
