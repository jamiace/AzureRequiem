# -*- coding: utf-8 -*-
"""晴天那份雲（認可白天05）：旁邊沒有大雲的扁薄小塊改成透光的薄絮。用法：python3 thin_bits.py <有 S.u8、D.u8 的資料夾>
為什麼：這些小塊只有 70～200 m 厚，濃度卻是滿的，從旁邊看是一片片實心的扁白片，在島的山頂前排成一排，像貼上去的（12-28 ROG 試玩 110～150 秒）。
r18 認可圖裡同樣大小的小塊是半透明的碎絮；這份雲當初把濃度乘了四倍才變實心。只改濃度 D，雲的形狀、位置不動。
第一次跑會把原本的存成 D_before_thin.u8，之後都從它算，重跑不會越改越淡。做完重跑 pack.py，只要重匯 T_AzrVolV。數值都是【提案】。"""
import sys, os, shutil, numpy as np
from scipy.ndimage import maximum_filter, minimum_filter, gaussian_filter, label
d = sys.argv[1]; keep = d + "/D_before_thin.u8"
if not os.path.exists(keep): shutil.copyfile(d + "/D.u8", keep)
D = np.fromfile(keep, "u1").reshape(32, 1024, 1024); S = np.memmap(d + "/S.u8", "u1", "r", shape=(64, 2048, 2048)); th = np.zeros((2048, 2048), "f4")
for k in range(64): th += S[k] > 153      # 153＝雲面；一層 72 m
near = maximum_filter(th, size=29, mode="wrap")      # 左右約 600 m 內最厚的地方有幾層
big = gaussian_filter(np.clip((near.reshape(1024, 2, 1024, 2).mean((1, 3)) - 3.0) / 2.0, 0, 1), 1.5, mode="wrap")      # 3 層（約 220 m）以下＝孤立小塊，5 層以上＝大雲，不動
lab, n = label(th.reshape(1024, 2, 1024, 2).max((1, 3)) > 0, np.ones((3, 3))); area = np.bincount(lab.ravel()); area[0] = 1 << 30      # 從上往下看連成一塊的雲各有幾格（一格 85 m）
tiny = (area[lab] < 110).astype("f4"); big = np.minimum(big, 1.0 - gaussian_filter(maximum_filter(tiny, 5, mode="wrap"), 1.0, mode="wrap") * (minimum_filter(np.where(area[lab] < 1 << 30, area[lab], 0) < 110, 5, mode="wrap")))      # 不到 0.8 平方公里的單獨一小朵，再厚也算孤立小塊（起點朝 195 度、遠山前那一朵，雲層專家 12-28）
print("單獨小朵 %d 塊" % (area[1:] < 110).sum())
o = np.minimum(D, np.rint(D * big + 26.0 * (1.0 - big))).astype("u1"); o.tofile(d + "/D.u8")      # 26／255＝.10：程式裡「真的薄層」的濃度，100 m 厚約透過三成
m = th.reshape(1024, 2, 1024, 2).mean((1, 3)) > 0.5; print("有雲的地方 %.1f%%，改成薄絮的 %.1f%%" % (m.mean() * 100, (m & (big < 0.5)).mean() * 100))
