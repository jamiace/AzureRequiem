# -*- coding: utf-8 -*-
"""把大氣算好的「六個方向天空亮度、測光」寫成表，給導演程式（AzrTrueSun.cpp）每格查。只跟太陽高度有關、每 1 lux 的量；不是調色。平常那張太陽和月亮共用，另一張是超級好天氣。
用法：python3 make_table.py（改了 light.py 的 ATMO 或 AZR_SL 的值才要重跑）"""
import numpy as np, light as L
EL = np.r_[-6.5:0:.5, 0:9.01:.25, 9.5:15.01:.5, 16:30.1:2, 35:90.1:5]; SKY = 1e5      # 用 1e5 lux 算再除回去，免得小數太小
def rows(clr=None):      # clr＝0：平常（月亮也用）；None：照 L.clear
    out, ban = [], []
    for el in EL:
        A = L.Air(0., float(el), SKY, clr=clr); P = {**L.SET, "star": 0.}; k = L.six([A], 0., 1.8, .35, P) / SKY; q = L.six([A], 45., 1.8, .35, P) / SKY; m = (np.pi * A.grid().mean((0, 1)) + A.direct()) / SKY
        b = L.bands([A], 1.8, .35, P, (0., 45., 90., 135., 180.)) / SKY; ban.append(np.r_[el, b.ravel()])      # 高；中、低各五個方位
        out.append(np.r_[el, k[0], k[1], k[2], q[2], (k[4] + k[5]) / 2, q[3], k[3], m])      # q：朝向離太陽 45 度的那組，背面是 135 度（太陽在方位 0，＋軸 45 度、−軸 225 度）
    return out, ban


def table(name, k, R):
    f.write("static const double %s[%d][%d] = {\n" % (name, len(EL), k))
    for r in R: f.write("\t{" + ", ".join("%.5g" % v for v in r) + "},\n")
    f.write("};\n")


out, ban = rows(0.); L.VIVID = 1.; vout, vban = rows(); L.VIVID = 0.
f = open(L.HERE + "/../../../ue/Source/AzrWeather/Private/Core/AzrTrueSunTable.inc", "w", encoding="utf-8", newline="\n")
f.write("// tools/ue/sunlight/make_table.py 產生，不要手改。每列：太陽高度（度）；上、下、離太陽方位 0／45／90／135／180 度的天空亮度 RGB（每 1 lux，cd/m²）；測光 RGB\nstatic const int kTrueSunRows = %d;\n" % len(EL)); table("kTrueSun", 25, out)
f.write("// 天空切成高（35 度以上）；中（10～35）、低（0～10）離太陽方位 0／45／90／135／180 度。見 AzrVolSun_Band\n"); table("kTrueSunBand", 34, ban)
f.write("// 超級好天氣的天空（TrueSunClear 用幾成），排法同上\n"); table("kTrueVivid", 25, vout); table("kTrueVividBand", 34, vban)
for i, n in ((4, "Gold"), (5, "Clear")): L.SKYSET = i; o, b = rows(0.); f.write("// 日落專用的天空，第 %d 份（light.py 的 SKYAIR）\n" % i); table("kTrueDusk" + n, 25, o); table("kTrueDusk%sBand" % n, 34, b)
print(len(EL), "列")
