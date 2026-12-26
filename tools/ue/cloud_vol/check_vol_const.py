# -*- coding: utf-8 -*-
"""雲層的高度寫在兩個地方（著色器、C++），改一邊忘了另一邊時停下來。用法：python3 check_vol_const.py"""
import os, re
R = os.path.dirname(os.path.abspath(__file__)) + "/../../../ue/"; g = lambda p, k: float(re.search(k + r" = ([\d.]+)", open(R + p, encoding="utf-8").read()).group(1))
v = "Shaders/AzrCloudVol.ush"; top, li, km = g(v, "AZRV_Z0") + g(v, "AZRV_H"), g(v, "AZRV_LIGHT"), g("Source/AzrWeather/Public/Core/AzrTrueSun.h", "kVolTopKm")
assert 0 <= km * 1000 - top < 60, "雲層頂 %.0f m，C++ 是 %.0f m" % (top, km * 1000)
assert abs(li - 1050 * km) < 1, "往太陽走的高度 %.1f m，應該是 %.1f m" % (li, 1050 * km); t = open(os.path.dirname(os.path.abspath(__file__)) + "/tex.h", encoding="utf-8").read(); assert abs(float(re.search(r"VOL_H = ([\d.]+)", t).group(1)) - g(v, "AZRV_H")) < 1, "tex.h 的 VOL_H 和著色器不同"
print("一致：雲層頂 %.0f m" % top)
