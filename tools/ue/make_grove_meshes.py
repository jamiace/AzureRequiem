# -*- coding: utf-8 -*-
"""自己算出來的樹叢網格（不用任何外部素材）：每個檔是一叢 5～6 棵樹（樹幹＋很多小葉團），給島的植被用。

用法：python tools/ue/make_grove_meshes.py <輸出資料夾>   → SM_AzrGrove_A/B/C.obj（單位 cm、Z 向上）
UV：u＝這棵樹的亂數（顏色變化）、v＝明暗（0 樹幹與葉叢內側、1 樹頂外側）。輸出是產生物，不進 git。
"""
import os
import sys

import numpy as np


def ico():
    p = (1 + 5 ** .5) / 2
    v = np.array([[-1, p, 0], [1, p, 0], [-1, -p, 0], [1, -p, 0], [0, -1, p], [0, 1, p], [0, -1, -p], [0, 1, -p], [p, 0, -1], [p, 0, 1], [-p, 0, -1], [-p, 0, 1]], float)
    f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
         [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]]
    v = [x / np.linalg.norm(x) for x in v]
    mid, out = {}, []

    def m(a, b):
        k = (min(a, b), max(a, b))
        if k not in mid:
            x = v[a] + v[b]
            v.append(x / np.linalg.norm(x))
            mid[k] = len(v) - 1
        return mid[k]
    for a, b, c in f:
        x, y, z = m(a, b), m(b, c), m(c, a)
        out += [[a, x, z], [b, y, x], [c, z, y], [x, y, z]]
    return np.array(v), np.array(out)


def grove(seed, count, pine):
    r = np.random.default_rng(seed)
    iv, iface = ico()
    V, N, T, F, n = [], [], [], [], 0
    for t in range(count):
        ang, rad = t * 2.4 + r.uniform(-.4, .4), (t / max(count - 1, 1)) ** .5 * 9.5
        cx, cy = np.cos(ang) * rad, np.sin(ang) * rad
        H = r.uniform(7.5, 12.5) * (1.25 if pine else 1)
        R = r.uniform(3.4, 5.0) * (.62 if pine else 1)
        rnd = r.uniform()
        # 樹幹（往地下多埋 4 m，斜坡上才不會懸空）
        a = np.arange(6) / 6 * 2 * np.pi
        ring = np.stack([np.cos(a), np.sin(a), 0 * a], 1)
        tv = np.concatenate([ring * .38 + [cx, cy, -4], ring * .2 + [cx, cy, H * .7]])
        tf = np.array([[i, (i + 1) % 6, 6 + i] for i in range(6)] + [[(i + 1) % 6, 6 + (i + 1) % 6, 6 + i] for i in range(6)])
        V.append(tv); N.append(np.concatenate([ring, ring])); T.append(np.tile([rnd, .02], (12, 1))); F.append(tf + n); n += 12
        k = 34
        for b in range(k):
            u, w = r.uniform(-.55, 1), r.uniform(0, 2 * np.pi)
            s = np.sqrt(max(0, 1 - u * u))
            d = np.array([s * np.cos(w), s * np.sin(w), u])
            if pine:
                hh = (b + .5) / k
                c = np.array([cx, cy, H * (.22 + .78 * hh)]) + np.array([np.cos(w), np.sin(w), 0]) * R * (1 - hh) * r.uniform(.6, 1)
                br = (.55 + 1.0 * (1 - hh)) * r.uniform(.8, 1.2)
                vis = .35 + .65 * hh
            else:
                c = np.array([cx, cy, H * .68]) + d * np.array([R, R, H * .34]) * r.uniform(.6, 1)
                br = R * r.uniform(.22, .36)
                vis = .3 + .7 * (u + .55) / 1.55
            bump = 1 + .55 * (r.random(len(iv)) - .5)
            p = iv * bump[:, None] * br * [1, 1, .75]
            nn = iv * .55 + d * .45 + [0, 0, .15]
            V.append(p + c); N.append(nn / np.linalg.norm(nn, axis=1)[:, None])
            T.append(np.stack([np.full(len(iv), rnd), np.clip(vis * (.6 + .4 * iv[:, 2]) + .12, .05, 1)], 1))
            F.append(iface + n); n += len(iv)
    return np.concatenate(V) * 100, np.concatenate(N), np.concatenate(T), np.concatenate(F)


def main(out):
    os.makedirs(out, exist_ok=True)
    for name, seed, count, pine in (("A", 3, 6, False), ("B", 11, 5, False), ("C", 29, 6, True)):
        v, nr, t, f = grove(seed, count, pine)
        with open(os.path.join(out, "SM_AzrGrove_%s.obj" % name), "w", newline="\n") as o:
            o.write("o SM_AzrGrove_%s\n" % name)
            o.writelines("v %.1f %.1f %.1f\n" % tuple(x) for x in v)
            o.writelines("vt %.3f %.3f\n" % tuple(x) for x in t)
            o.writelines("vn %.3f %.3f %.3f\n" % tuple(x) for x in nr)
            o.writelines("f %d/%d/%d %d/%d/%d %d/%d/%d\n" % tuple(i + 1 for i in x for _ in range(3)) for x in f)
        print(name, len(v), "頂點", len(f), "三角形")


main(sys.argv[1])
