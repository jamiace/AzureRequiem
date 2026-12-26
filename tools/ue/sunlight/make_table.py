# -*- coding: utf-8 -*-
"""把大氣算好的「六個方向天空亮度、測光」寫成表，給導演程式（AzrTrueSun.cpp）每格查。只跟太陽高度有關、每 1 lux 的量，太陽和月亮共用；不是調色。
用法：python3 make_table.py（改了 light.py 的 ATMO 或 AZR_SL 的值才要重跑）"""
import numpy as np, light as L
EL = np.r_[-6.5:0:.5, 0:9.01:.25, 9.5:15.01:.5, 16:30.1:2, 35:90.1:5]; SKY = 1e5      # 用 1e5 lux 算再除回去，免得小數太小
out, ban = [], []
for el in EL:
    A = L.Air(0., float(el), SKY); P = {**L.SET, "star": 0.}; k = L.six([A], 0., 1.8, .35, P) / SKY; q = L.six([A], 45., 1.8, .35, P) / SKY; m = (np.pi * A.grid().mean((0, 1)) + A.direct()) / SKY
    b = L.bands([A], 1.8, .35, P, (0., 45., 90., 135., 180.)) / SKY; ban.append(np.r_[el, b.ravel()])      # 高；中、低各五個方位
    out.append(np.r_[el, k[0], k[1], k[2], q[2], (k[4] + k[5]) / 2, q[3], k[3], m])      # q：朝向離太陽 45 度的那組，背面是 135 度（太陽在方位 0，＋軸 45 度、−軸 225 度）
f = open(L.HERE + "/../../../ue/Source/AzrWeather/Private/Core/AzrTrueSunTable.inc", "w", encoding="utf-8", newline="\n")
f.write("// tools/ue/sunlight/make_table.py 產生，不要手改。每列：太陽高度（度）；上、下、離太陽方位 0／45／90／135／180 度的天空亮度 RGB（每 1 lux，cd/m²）；測光 RGB\nstatic const int kTrueSunRows = %d;\nstatic const double kTrueSun[%d][25] = {\n" % (len(EL), len(EL)))
for r in out: f.write("\t{" + ", ".join("%.5g" % v for v in r) + "},\n")
f.write("};\n// 天空切成高（35 度以上）；中（10～35）、低（0～10）離太陽方位 0／45／90／135／180 度。見 AzrVolSun_Band\nstatic const double kTrueSunBand[%d][34] = {\n" % len(EL))
for r in ban: f.write("\t{" + ", ".join("%.5g" % v for v in r) + "},\n")
f.write("};\n"); f.close()
f = open(L.HERE + "/../../../ue/Source/AzrWeatherShaders/Private/AzrAirDirect.inc", "w", encoding="utf-8", newline="\n")      # 雲底下的空氣要扣的比例
f.write("// tools/ue/sunlight/make_table.py 產生，不要手改。每列：太陽高度（度）；空氣的光裡太陽直接照到佔幾成 RGB，視線高 .3、4、12 度，各和太陽夾 1、6、14、28、60 度（light.py 的 direct_share）\nstatic const int kAirDirectRows = %d;\nstatic const double kAirDirect[%d][46] = {\n" % ((len(L.SHADEEL),) * 2))
for el in L.SHADEEL: f.write("\t{" + ", ".join("%.4g" % v for v in np.r_[el, L.direct_share(el).ravel()]) + "},\n")
f.write("};\n"); f.close(); print(len(EL), "列")
