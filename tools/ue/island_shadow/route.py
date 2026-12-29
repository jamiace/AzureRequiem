# -*- coding: utf-8 -*-
"""查島影會不會跳的錄影路線（-AzrFly=@<檔>）。太陽照導演說的 6～10 倍取 8 倍走。用法：python route.py <still|fly|near|day> <起始時刻> <秒數> <每秒幾點> <輸出.csv>
still＝鏡頭不動：畫面裡會動的只有影子（和浪），逐格相減就看得到跳；fly＝繞著島邊低空飛，和實際玩一樣；
near＝貼著台地林子上方繞（看一棵棵樹的明暗會不會忽然換），路線用島的高度檔查過，離地最少 187 m（24 秒以內）；
day＝鏡頭不動，太陽從起始時刻走到 18:30（縮時，看影子濃度有沒有跳）：一秒拍一張、之後用 24 張／秒播，影子圖才來得及每張重算"""
import math, sys

kind, hour, sec, fps, out = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]), sys.argv[5]
RATE = (18.5 - hour) * 3600 / sec if kind == "day" else 8.0
rows = ["t,x_m,y_m,z_m,yaw,pitch,roll,hour,vfov"]
for i in range(int(sec * fps) + 2):
    t = i / fps
    if kind == "near":      # 半徑 5.5 km、高 1,200 m、每秒 200 m
        a = math.radians(230 - 200 * t / 5500 * 57.29578)
        x, y, z = 4000 + 5500 * math.cos(a), -6000 + 5500 * math.sin(a), 1200
        yaw, pitch, roll = (math.degrees(math.atan2(-6000 - y, 4000 - x)) - 25) % 360, -12, 0
    elif kind != "fly":
        x, y, z, yaw, pitch, roll = 4000, -6000, 3048, 200, -35, 0
    else:      # 每秒 200 m，半徑 16 km 往左轉，看著島心前方
        a = math.radians(300 - 200 * t / 16000 * 57.29578)
        x, y, z = 4000 + 16000 * math.cos(a), -6000 + 16000 * math.sin(a), 1500
        yaw, pitch, roll = (math.degrees(math.atan2(-6000 - y, 4000 - x)) - 25) % 360, -8, 0
    rows.append("%.5f,%.2f,%.2f,%.2f,%.3f,%.3f,%.3f,%.6f,55" % (t, x, y, z, yaw, pitch, roll, hour + t * RATE / 3600))
open(out, "w").write("\n".join(rows) + "\n")
