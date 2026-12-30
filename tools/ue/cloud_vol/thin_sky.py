# -*- coding: utf-8 -*-
"""把一份天空太滿的地方拿掉一些雲塊，留下的雲形狀、大小、位置都不動（12-30：晴天的雲移高後，有四分之一的地方抬頭像陰天）。
用法：python3 thin_sky.py <有 S.u8 的資料夾> <輸出資料夾> [一處最多蓋幾成，預設 .5]。只寫 S.u8；接著 relight_v.cpp、sunlight/bake_g、bake_sun、三支 pack。
做法：從正上方看的厚度圖（先抹平 400 m），哪裡 8 km 內蓋太滿，就從那裡最薄的地方開始拿，拿到不滿為止；厚實的雲塔留著。切的地方是兩朵之間最薄的一段，再收成圓邊。數值都是【提案】。"""
import os, sys, numpy as np
from scipy.ndimage import gaussian_filter, binary_dilation, binary_opening, distance_transform_edt, find_objects, label
src, dst = sys.argv[1:3]; LIM = float(sys.argv[3]) if len(sys.argv) > 3 else .5; os.makedirs(dst, exist_ok=True); n, m = 1024, 87100 / 1024
S = np.fromfile(src + "/S.u8", "u1").reshape(64, 2048, 2048); th = np.zeros((2048, 2048), "f4")
for k in range(64): th += S[k] > 153
t = th.reshape(n, 2, n, 2).mean((1, 3)); full = t > .5; P = 128

rg = np.random.default_rng(7); nz = lambda q: (lambda a: a / a.std())(gaussian_filter(rg.standard_normal((n, n)), q, mode="wrap")); N = nz(1.2) * .30 + nz(2.6) * .45 + nz(6) * .6 + nz(13) * .5      # 100～2,500 m 都有的不規則：切口才會像原本的雲邊那樣碎，不是一條光滑的線（12-30 30,000 ft 第一次拍像剪紙）
g = (.5 * gaussian_filter(t, 1.5, mode="wrap") + .5 * gaussian_filter(t, 6, mode="wrap")) * 72 * np.exp(.38 * N * np.clip((7 - gaussian_filter(t, 3, mode="wrap")) / 3, 0, 1));      # 4 層（約 290 m）以上的厚雲漸漸不打亂，雲塔才不會破洞
R = 8000 / m / 1.8; T = np.zeros((n, n), "f4"); loc = gaussian_filter(full.astype("f4"), R, mode="wrap"); print("蓋住 %.1f%%，最滿的一處 %.0f%%" % (full.mean() * 100, loc.max() * 100))
CT = dst + '/T_%g.npy' % LIM; keep = os.path.exists(CT) and os.path.getmtime(CT) > os.path.getmtime(src + '/S.u8')      # 門檻算一次約 2 分鐘，只改後面的修剪就沿用；改到前面的式子要先刪這個檔
if keep: T = np.load(CT)
for i in range(0 if keep else 400):
    loc = gaussian_filter((full & (g >= T)).astype("f4"), R, mode="wrap")
    if loc.max() <= LIM + .01: break
    T += gaussian_filter(np.maximum(loc - LIM, 0), R / 2, mode="wrap") * 60      # 哪裡還太滿，那裡的門檻就慢慢往上：先拿掉最薄的，厚的雲塔留到最後
np.save(CT, T); loc = gaussian_filter((full & (g >= T)).astype('f4'), R, mode='wrap'); G = g < T; lab, c = label(~G); a = np.bincount(lab.ravel()); G |= a[lab] < 5      # 剩不到 .04 平方公里的碎屑一起拿掉
disk = lambda q: np.hypot(*np.mgrid[-q:q + 1, -q:q + 1]) <= q + .3; body = np.pad(~G & full, P, mode="wrap")      # 切剩的細高一根（寬不到 700 m、厚超過 200 m）會像浮在空中的灰柱子，拿掉；薄的碎絮留著
G |= (gaussian_filter(t, 1, mode="wrap") > 2.8) & ~binary_dilation(binary_opening(body, disk(4)), disk(3))[P:-P, P:-P]
zone = gaussian_filter((T > 5).astype("f4"), 2, mode="wrap") > .3      # 只查動過的地方
for _ in range(3):      # 切完只剩細線連著的（寬不到 500 m）斷開；斷開後剩下一小朵孤零零、圓圓厚厚的（像剪剩的球）整朵拿掉，扁的碎絮留著（12-30 查證組、拍照點 7 km 外那朵）
    body = np.pad(~G & full, P, mode="wrap"); G |= full & zone & ~binary_dilation(binary_opening(body, disk(3)), disk(1))[P:-P, P:-P] & (gaussian_filter(t, 1, mode="wrap") > .9)
    body = np.pad(~G & full, P, mode="wrap"); knob = body & ~binary_dilation(binary_opening(body, disk(5)), disk(2)) & np.pad(zone, P, mode="wrap"); lab, c = label(knob, np.ones((3, 3)))      # 還連在大雲上、伸出去的圓頭（寬不到 900 m、厚超過 100 m；一般地點 5,000 ft 朝北那張像骨頭的尾端）切掉；扁的、伸出不到 170 m 的不動
    pk = np.zeros(c + 1); np.maximum.at(pk, lab.ravel(), np.pad(t, P, mode="wrap").ravel()); a = np.bincount(lab.ravel()); bad = (pk > 1.5) & (a >= 6); bad[0] = False; print("連著的圓頭 %d 個" % bad.sum())
    G |= (bad[lab] | (binary_dilation(bad[lab], disk(1)) & ~binary_dilation(binary_opening(body, disk(5)), disk(1))))[P:-P, P:-P] & full
    lab, c = label(np.pad(~G & full, P, mode="wrap"), np.ones((3, 3))); a = np.bincount(lab.ravel()); pk = np.zeros(c + 1); np.maximum.at(pk, lab.ravel(), np.pad(t, P, mode="wrap").ravel())
    d = 2 * np.sqrt(a / np.pi) * m; box = np.array([1] + [max(q.stop - q.start for q in o) * m for o in find_objects(lab)]); bad = (d < 2200) & (pk > 1.6) & (d / box > .55); bad[0] = False
    print("孤立的圓塊 %d 朵" % (bad & (np.bincount(lab.ravel(), (np.pad(zone, P, mode="wrap") > 0).ravel()) > 0)).sum()); G |= bad[lab][P:-P, P:-P] & zone & full
G &= gaussian_filter((T > 5).astype("f4"), 2) > .3; print("剩 %.1f%%，最滿的一處 %.0f%%；拿掉的平均厚 %.0f m、留下的 %.0f m" % ((full & ~G).mean() * 100, loc.max() * 100, 72 * t[G & full].mean(), 72 * t[~G & full].mean()))
W = np.pad(G, P, mode="wrap"); sd = (distance_transform_edt(W) - distance_transform_edt(~W))[P:-P, P:-P] * m      # 拿掉的裡面是正的（公尺）
def up(a): a = np.pad(a, 1, mode="wrap"); i = (np.arange(2048) + .5) / 2 + .5; j = i.astype(int); f = (i - j).astype("f4"); a = a[:, j] * (1 - f) + a[:, j + 1] * f; return a[j] * (1 - f[:, None]) + a[j + 1] * f[:, None]
sd = up(gaussian_filter(sd, .7, mode="wrap").astype("f4")); out = np.empty_like(S); H = np.maximum(th, 1); below = np.zeros_like(th); A = np.clip(H * 72 * .35, 70, 260); near = np.abs(sd) < 350; ball = np.hypot(*np.mgrid[-2:3, -2:3]) <= 2.3
for k in range(64):      # 切口：越靠近那一段的上下緣收得越進去（厚的雲收得多），側面是圓的；切完剩下不到 200 m 寬的薄片（像一根刺）削掉
    solid = S[k] > 153; r = np.clip(np.abs((below + .5) / H * 2 - 1), 0, 1); cut = sd + A * r * r - 10; below += solid
    out[k] = np.clip(np.minimum(S[k], 153 - cut * (255 / 640)), 0, 255)      # 離雲面多遠（m）：(v/255)*640−384，正的是雲裡
    q = np.pad(out[k] > 153, 4, mode="wrap"); thin = (q & ~binary_opening(q, ball))[4:-4, 4:-4] & near; out[k][thin] = np.minimum(out[k][thin], 137)
out.tofile(dst + "/S.u8"); np.save(dst + "/gone.npy", G)
from PIL import Image; T = sum((out[k] > 153).astype("f4") for k in range(64)); Image.fromarray(np.hstack([np.clip(q * 8, 0, 255).astype("u1")[::2, ::2] for q in (th, T)])).save(dst + "/plan.png")
