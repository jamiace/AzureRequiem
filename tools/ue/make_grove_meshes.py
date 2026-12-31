# -*- coding: utf-8 -*-
"""自己算出來的樹叢網格（不用任何外部素材）：每個檔是一叢樹（樹幹、枝條、一片片小枝葉、林下灌木），給島的植被用。
  A 闊葉混合、B 平頂寬冠、C 松、D 灌叢（陡坡、林緣、草地）、E 竹叢（導演 12-20：第一、二關島上也要用第三關的樹種，低處成片竹林）
樹冠＝好幾團大小不一的葉叢，每團是許多朝外、有點歪的小枝，一枝 5 片葉子（一片兩個三角形，約 0.15～0.45 m），裡面墊一顆暗的粗塊擋住空隙。近看是碎葉，不是光滑圓球（r34 近看退件）。數值都是【提案】

用法：python tools/ue/make_grove_meshes.py <輸出資料夾> [每枝幾片葉子，預設 5；手機用 1]   → SM_AzrGrove_A～E.obj（單位 cm、Z 向上）
UV：u＝這棵樹的亂數（顏色變化）、v＝明暗（0 樹幹與葉叢內側、1 樹頂外側）。輸出是產生物，不進 git。
"""
import os
import sys

import numpy as np

P_ = (1 + 5 ** .5) / 2
ICO_V = np.array([[-1, P_, 0], [1, P_, 0], [-1, -P_, 0], [1, -P_, 0], [0, -1, P_], [0, 1, P_], [0, -1, -P_], [0, 1, -P_], [P_, 0, -1], [P_, 0, 1], [-P_, 0, -1], [-P_, 0, 1]]) / np.hypot(1, P_)
ICO_F = np.array([[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
                  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]])

LEAF = 5      # 每根小枝幾片葉子；三角形跟著變多（Nanite 遠看自己簡化）【提案】


def unit(v):
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-9)


class Mesh:
    def __init__(self):
        self.v, self.n, self.t, self.f, self.k = [], [], [], [], 0

    def add(self, v, n, u, vis, f):
        self.v.append(v); self.n.append(n); self.t.append(np.stack([np.full(len(v), u), np.broadcast_to(np.clip(vis, .02, 1), len(v))], 1)); self.f.append(f + self.k); self.k += len(v)

    def stick(self, a, b, ra, rb, u):
        """樹幹、枝條：五角柱"""
        d = unit(b - a); x = unit(np.cross(d, [.3, .9, .2])); y = np.cross(d, x); w = np.arange(5) * 2 * np.pi / 5; ring = np.cos(w)[:, None] * x + np.sin(w)[:, None] * y
        i = np.arange(5); j = (i + 1) % 5; self.add(np.concatenate([a + ring * ra, b + ring * rb]), np.concatenate([ring, ring]), u, .02, np.concatenate([np.stack([i, j, i + 5], 1), np.stack([j, j + 5, i + 5], 1)]))

    def clump(self, r, c, rad, n, size, u, top, low, squash=.72, core=True):
        """一團葉叢：中心 c、半徑 rad、n 片小枝葉。top、low＝整棵樹的頂和底，決定明暗"""
        blob = ICO_V * rad * .80 * [1, 1, squash] * (1 + .3 * (r.random((12, 1)) - .5)) + c
        if core: self.add(blob, ICO_V, u, .30, ICO_F)
        d = unit(r.normal(size=(n, 3)) + [0, 0, .35]); rr = rad * (.72 + .42 * r.random(n) ** .8) * (1 + .16 * np.sin(3 * np.arctan2(d[:, 1], d[:, 0]) + 6.3 * r.random()))
        p = c + d * rr[:, None] * [1, 1, squash]; m = unit(d + .85 * r.normal(size=(n, 3)) * .6); x = unit(np.cross(m, r.normal(size=(n, 3)))); y = np.cross(m, x); s = size * r.uniform(.6, 1.35, n)[:, None] * 1.05
        nn0 = unit(d * .75 + m * .45 + [0, 0, .15]); h = np.clip((p[:, 2] - low) / max(top - low, .1), 0, 1); vis = (.50 + .32 * h + .22 * np.clip(d[:, 2], -.6, 1)) * r.uniform(.84, 1.10, n)
        # 每根小枝＝LEAF 片錯開的葉子，左右交替、各自歪一點、往尖端變小：貼到樹旁 30 m 內才不會看到大紙片
        L1 = max(LEAF - 1, 1); k = np.arange(LEAF); al = (k / L1 - .42) * .95; sd = np.where(k % 2, 1., -1.) * (.24 - .14 * k / L1); sz = (.56 - .16 * k / L1) * r.uniform(.8, 1.2, (n, LEAF))
        if LEAF == 1: al, sd, sz = al * 0, sd * 0, sz * 0 + 1      # 一枝一大片（390d1c6 的樣子），給不能用 Nanite 的手機
        P = p[:, None] + x[:, None] * (s * al)[..., None] + y[:, None] * (s * sd)[..., None] + m[:, None] * (s * (.10 * r.normal(size=(n, LEAF)) - .25 * al ** 2))[..., None]
        M_ = unit(m[:, None] + .42 * r.normal(size=(n, LEAF, 3))); X = unit(x[:, None] * .8 + y[:, None] * (np.sign(sd) * .75)[None, :, None] + .30 * r.normal(size=(n, LEAF, 3))); X = unit(X - M_ * (X * M_).sum(-1, keepdims=True)); Y = np.cross(M_, X); w = (s * sz)[..., None]
        q = np.stack([P - X * w * .5, P - Y * w * .27 + M_ * w * .08, P + X * w * .62, P + Y * w * .27 + M_ * w * .08], 2).reshape(-1, 3); g = n * LEAF
        i = np.arange(g)[:, None] * 4; self.add(q, np.repeat(unit(nn0[:, None] + .30 * M_).reshape(-1, 3), 4, 0), u, np.repeat((vis[:, None] * r.uniform(.90, 1.08, (n, LEAF))).ravel(), 4), np.concatenate([i + [0, 1, 2], i + [0, 2, 3]]))

    def arrays(self):
        return np.concatenate(self.v) * 100, np.concatenate(self.n), np.concatenate(self.t), np.concatenate(self.f)


def broad(M, r, x, y, H, R, flat=0.):
    """闊葉樹：主幹分叉，每根枝條頂著一團葉叢；flat＝1 平頂寬冠"""
    u = r.uniform(); lean = r.normal(size=2) * .06 * H; z0 = H * r.uniform(.30, .42); fork = np.array([x + lean[0] * .4, y + lean[1] * .4, z0]); M.stick(np.array([x, y, -4.]), fork, .035 * H, .024 * H, u)
    k = int(r.integers(9, 14)); w0 = r.uniform(0, 6.3); low = H * (.62 if flat else .30)
    for i in range(k):
        t = i / k; w = w0 + i * 2.4 + r.uniform(-.5, .5); q = R * (t ** .5) * r.uniform(.72, 1.08); top = (.90 - .22 * (q / R) ** 2 if flat else .84 - .46 * (q / R) ** 1.6) * r.uniform(.88, 1.1)
        c = np.array([x + lean[0] + np.cos(w) * q, y + lean[1] + np.sin(w) * q, H * top]); rad = R * r.uniform(.36, .60) * (1 - .25 * t)
        if i % 3 == 0: M.stick(fork, c - [0, 0, rad * .3], .014 * H, .006 * H, u)
        M.clump(r, c, rad, int(np.clip(44 * rad ** 1.5, 34, 150)), .74 + .06 * R, u, H, low, .52 if flat else .74)


def pine(M, r, x, y, H, R):
    """松：一層層往外平伸、下大上小、層間有空隙"""
    u = r.uniform(); M.stick(np.array([x, y, -4.]), np.array([x, y, H * .95]), .026 * H, .004 * H, u); k = int(r.integers(7, 10))
    # 每層的間隔、傾斜、每枝的高低和長短都不一樣：以前每層一樣遠、一樣平，遠看是一條條等距的細紋（12-30 查圖）。另開一組亂數，樹的位置和高度不變
    r2 = np.random.default_rng(int(u * 1e9)); ts = np.linspace(0, 1, k) + r2.uniform(-.42, .42, k) / (k - 1); ts[-1] = 1; ts = np.clip(ts, 0, 1); tilt = r2.normal(size=(k, 2)) * .16
    for i in range(k):
        t0, t = i / (k - 1), ts[i]; z = H * (.24 + .72 * t); g = r.uniform(.8, 1.12); r0, ro = (R * (1 - q) ** .8 * g + .25 for q in (t0, t)); m = max(1, int(round(6 * (1 - t0) + .6)))      # 枝數、葉數照等間隔的算，後面的樹才不會跟著換位置
        for j in range(m):
            w = i * 1.3 + j * 6.283 / m + r.uniform(-.35, .35); e = ro * .62 * r2.uniform(.72, 1.18); c = np.array([x + np.cos(w) * e, y + np.sin(w) * e, z - .10 * ro + (np.cos(w) * tilt[i, 0] + np.sin(w) * tilt[i, 1]) * e + r2.uniform(-.045, .045) * H * (1 - t)]); M.clump(r, c, max(ro * .48, .4), int(np.clip(30 * r0 ** 1.2, 14, 44)), .55, u, H, H * .1, .42)


def shrub(M, r, x, y, H):
    u = r.uniform(); k = int(r.integers(2, 5))
    for i in range(k): M.clump(r, np.array([x + r.normal() * H * .42, y + r.normal() * H * .42, H * r.uniform(.30, .52)]), H * r.uniform(.42, .68), int(np.clip(38 * H, 30, 80)), .34 + .07 * H, u, H, -.2, .70)


def bamboo(M, r, x, y, H):
    """一叢竹子：十幾根細竿從一處散開，越高越往外彎，梢頭下垂；葉子只長在上面三分之二，一撮撮往下掛"""
    for i in range(int(r.integers(9, 13))):
        u, w, h = r.uniform(), r.uniform(0, 6.283), H * r.uniform(.58, 1.12); o = np.array([np.cos(w), np.sin(w), 0]); a = np.array([x, y, 0]) + o * r.uniform(.1, 1.0); b = h * r.uniform(.14, .42)
        at = lambda t: a + o * b * t ** 2.6 + [0, 0, h * (t - .16 * t ** 6)]; P = [at(t) for t in (0, .3, .55, .78, 1.)]; P[0] = P[0] - [0, 0, 3.]
        for j in range(4): M.stick(P[j], P[j + 1], .075 * (1 - .2 * j), .075 * (1 - .2 * (j + 1)), u)
        for t in np.linspace(.46, 1.02, 7) + r.uniform(-.03, .03, 7): M.clump(r, at(t) + o * r.uniform(-.1, .3) - [0, 0, .2], (.80 - .75 * abs(t - .66)) * r.uniform(.75, 1.2), 20, .60, u, H, H * .2, 1.25, i % 3 == 0 and t < .8)


def ring(r, i, n, R):
    w = i * 2.4 + r.uniform(-.45, .45); q = (i / max(n - 1, 1)) ** .5 * R; return np.cos(w) * q, np.sin(w) * q


def grove(kind, seed):
    r = np.random.default_rng(seed); M = Mesh(); n = dict(A=6, B=4, C=7, D=0, E=7)[kind]
    for i in range(n):
        x, y = ring(r, i, n, 9.5)
        if kind == "A": H = r.uniform(6.5, 12.5); broad(M, r, x, y, H, H * r.uniform(.38, .52))
        elif kind == "B": H = r.uniform(7.5, 11.5); broad(M, r, x, y, H, H * r.uniform(.50, .64), 1.)
        elif kind == "C": H = r.uniform(7., 16.); pine(M, r, x, y, H, H * r.uniform(.20, .27))
        else: bamboo(M, r, x, y, r.uniform(9., 14.))
    for i in range(16 if kind == "D" else 7):      # 灌木：D 整叢都是；其他種在樹腳外圍，填林下的空地
        x, y = ring(r, i, 16, 9.5) if kind == "D" else (lambda w, q: (np.cos(w) * q, np.sin(w) * q))(r.uniform(0, 6.3), r.uniform(5., 13.)); shrub(M, r, x, y, r.uniform(1.1, 3.4) if kind == "D" else r.uniform(.9, 2.2))
    return M.arrays()


def main(out, leaf=LEAF):
    global LEAF
    LEAF = leaf
    os.makedirs(out, exist_ok=True)
    for name, seed in (("A", 3), ("B", 11), ("C", 29), ("D", 41), ("E", 57)):
        v, nr, t, f = grove(name, seed)
        with open(os.path.join(out, "SM_AzrGrove_%s.obj" % name), "w", newline="\n") as o:
            o.write("o SM_AzrGrove_%s\n" % name)
            o.writelines("v %.1f %.1f %.1f\n" % tuple(x) for x in v)
            o.writelines("vt %.3f %.3f\n" % tuple(x) for x in t)
            o.writelines("vn %.3f %.3f %.3f\n" % tuple(x) for x in nr)
            o.writelines("f %d/%d/%d %d/%d/%d %d/%d/%d\n" % tuple(i + 1 for i in x for _ in range(3)) for x in f)
        print(name, len(v), "頂點", len(f), "三角形")


if __name__ == "__main__":
    main(sys.argv[1], *map(int, sys.argv[2:3]))
