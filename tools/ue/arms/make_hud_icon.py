# -*- coding: utf-8 -*-
"""抬頭顯示右下角的 F-14 俯視圖示：用遊戲裡那架模型從正上方投影（同網頁 src/ui/Silhouette.ts：機身 300 點、四周留 8 點），描出外框存成點。
用法：python3 -I make_hud_icon.py <f14.bin>      印出 C++ 陣列，貼到 ue/Source/AzureRequiem/Hud/AzrCombatHudCore.cpp（要 numpy、pillow）"""
import struct, sys
import numpy as np
from PIL import Image, ImageDraw

b = open(sys.argv[1], "rb").read(); o = 4; nm, nn = struct.unpack_from("<2i", b, o); o += 8 + nm * 140; W, T = [], []


def rot(q):
    x, y, z, w = q; return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


for i in range(nn):
    o += 64; h = struct.unpack_from("<i3f4f3i3f2f3i", b, o); o += struct.calcsize("<i3f4f3i3f2f3i"); par, p, q, nv, nt, ns = h[0], np.array(h[1:4]), h[4:8], *h[-3:]; o += ns * 12
    M = np.eye(4); M[:3, :3] = rot(q); M[:3, 3] = p; W.append(M if par < 0 else W[par] @ M)
    if nv:
        v = np.frombuffer(b, "<f4", nv * 12, o).reshape(-1, 12)[:, :3]; o += nv * 48; t = np.frombuffer(b, "<u4", nt * 3, o).reshape(-1, 3); o += nt * 12; P = v @ W[-1][:3, :3].T + W[-1][:3, 3]; T.append(P[t][:, :, [0, 2]])
T = np.vstack(T); lo, hi = T.min((0, 1)), T.max((0, 1)); half = max(-lo[0], hi[0]); sc = 300 / (hi[1] - lo[1]); w = int(np.ceil(half * 2 * sc)) + 16; im = Image.new("L", (w, 316)); d = ImageDraw.Draw(im)
for t in T: d.polygon([(w / 2 + x * sc, 8 + (z - lo[1]) * sc) for x, z in t], fill=255, outline=255)
A = np.array(im) > 0; A |= A[:, ::-1]; A = np.pad(A, 1); im.save("/tmp/ic/mask.png")
# 沿外框走一圈（Moore），再抽掉直線上的點
y, x = np.argwhere(A)[0]; s = c = (y, x); N = [(0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1)]; k = 0; C = [c]
while True:
    for j in range(8):
        q = (k + 5 + j) % 8 if len(C) > 1 else j
        n = (c[0] + N[q][0], c[1] + N[q][1])
        if A[n]: c, k = n, q; break
    if c == s: break
    C.append(c)
C = np.array(C, float)[:, ::-1] - 1


def thin(P, e):
    if len(P) < 3: return P
    a, z = P[0], P[-1]; u = z - a; l = np.hypot(*u); D = np.abs(u[0] * (P[:, 1] - a[1]) - u[1] * (P[:, 0] - a[0])) / l if l else np.hypot(*(P - a).T); i = D.argmax()
    return np.array([a, z]) if D[i] < e else np.vstack([thin(P[:i + 1], e)[:-1], thin(P[i:], e)])


m = len(C) // 2; R = np.vstack([thin(C[:m + 1], 1.2)[:-1], thin(np.vstack([C[m:], C[:1]]), 1.2)[:-1]]); R = (R - [w / 2, 158]) * 136 / 316
print("//", len(R), "點，寬", round(w * 136 / 316, 1)); print(", ".join("%.1f, %.1f" % tuple(p) for p in R))
ImageDraw.Draw(im).rectangle((0, 0, w, 316), fill=0); ImageDraw.Draw(im).polygon([(x * 316 / 136 + w / 2, y * 316 / 136 + 158) for x, y in R], outline=255); im.save("/tmp/ic/out.png")
