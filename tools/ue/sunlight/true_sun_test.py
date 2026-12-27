# -*- coding: utf-8 -*-
"""python3 true_sun_test.py：導演程式和 light.py 對 14 個時刻，每個方向的天空亮度誤差不超過六面平均的 6%（白天的霧讓太陽旁邊更亮，五個方位的餘弦級數在 17:00 差到 5.0%）、曝光差 0.05 級以內才算過（結束碼 0）"""
import subprocess, sys, numpy as np, light as L
S = L.HERE + "/../../../ue/Source/AzrWeather"; e = L.TMP + "/true_sun_test"; subprocess.check_call(["g++", "-std=c++20", "-O1", "-I" + S + "/Public", L.HERE + "/true_sun_test.cpp", S + "/Private/Core/AzrTrueSun.cpp", "-o", e])
H = [12, 16.2, 17, 17.5, 17.8, 17.95, 18.07, 18.12, 18.3, 18.5, 18.7, 19.03, 19.5, 21]; W = [L.when(h) for h in H]; bad = 0
for L.VIVID in (0., 1.):
    o = np.array([l.split() for l in subprocess.check_output([e, str(L.VIVID)], input="\n".join("%r %r %r %r" % tuple(w) for w in W), text=True).splitlines()], float)
    for h, w, r in zip(H, W, o):
        P = L.SET; el, Es = L.dusk(w[1], P["sun"]); airs = [L.Air(w[0], el, Es)] + ([L.Air(w[2], w[3], L.moonlux(w[3], P), L.MOON)] if w[3] > 6 and w[1] < 3 else []); k = L.six(airs, 294.9, 1.8, .35, P); ev = L.exposure(L.meter(airs, P), P, w[1]) - np.log2(1.2)
        d = (abs(r[3:21].reshape(6, 3) - k) / k.mean(0)).max(); g = L.bands(airs, 1.8, .35, P); db = (abs(r[21:].reshape(9, 3) - g) / g.mean(0)).max(); b = d > .06 or db > .08 or abs(ev - r[2]) > .05; bad += b; print(("平常 ", "超級好天氣 ")[int(L.VIVID)] + "%s %5.2f 時 天空最多差平均的 %.1f%%、曝光差 %.3f 級、高中低三段最多差 %.1f%%" % ("不通過" if b else "通過", h, d * 100, r[2] - ev, db * 100))
sys.exit(int(bad > 0))
