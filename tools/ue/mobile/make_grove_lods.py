# -*- coding: utf-8 -*-
"""手機沒有 Nanite：樹叢遠看用的三層網格（近處那層就是電腦版原本的網格，不動）。
引擎自動簡化會先丟掉小葉、只剩葉團裡墊的暗粗塊（電腦版 r39 遠看變黑球就是這樣），所以自己做：葉子抽掉幾成、留下的放大到總面積不變；粗塊改成葉子的亮度。數值都是【提案】

用法：python tools/ue/mobile/make_grove_lods.py <輸出資料夾>   → SM_AzrGrove_A～E_L1～L3.obj、grove_lods.json（原網格的三角形數，匯入時核對是不是同一版樹）
要和內容裡的樹同一版的 tools/ue/make_grove_meshes.py 一起用。"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import make_grove_meshes as G      # noqa: E402

KINDS = (("A", 3), ("B", 11), ("C", 29), ("D", 41), ("E", 57))
KEEP = (1 / 3, 1 / 10, 0.0)      # 三層各留幾成葉子；最遠一層只剩葉團
OCT_V = np.array([[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], float)
OCT_F = np.array([[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [1, 0, 5], [2, 1, 5], [3, 2, 5], [0, 3, 5]])


class Parts(G.Mesh):
    """照原本的順序長樹，另外記下每一塊是樹枝、葉團粗塊還是葉子"""
    def __init__(self):
        super().__init__(); self.kind = []

    def add(self, v, n, u, vis, f):
        self.kind.append("leaf" if np.ndim(vis) else "core" if vis > .1 else "stick"); super().add(v, n, u, vis, f)


def build(kind, seed):
    old, G.Mesh = G.Mesh, Parts; made = []
    init = Parts.__init__
    def keep(self): init(self); made.append(self)
    Parts.__init__ = keep
    try: G.grove(kind, seed)
    finally: G.Mesh, Parts.__init__ = old, init
    return made[0]


def lod(M, level):
    r = np.random.default_rng(level + 1); O = G.Mesh(); keep = KEEP[level]
    for i, k in enumerate(M.kind):
        v, n, t, u = M.v[i], M.n[i], M.t[i], M.t[i][0, 0]
        if k == "stick":
            if level < 2 or i == 0 or M.kind[i - 1] != "stick": O.add(v, n, u, t[:, 1], M.f[i] - M.f[i].min())
        elif k == "core":
            leaf = M.t[i + 1][:, 1].mean()      # 緊跟在後面的就是這一團的葉子
            if level == 0: O.add(v, n, u, t[:, 1], M.f[i] - M.f[i].min()); continue
            c = v.mean(0); half = np.abs(v - c).max(0) * (1.0 if level == 1 else 1.60)
            if level == 1: O.add(v, n, u, np.full(len(v), leaf * .72), M.f[i] - M.f[i].min())
            else: O.add(c + OCT_V * half, OCT_V, u, np.clip(leaf * .94 * (1 + .25 * OCT_V[:, 2]), 0, 1), OCT_F)
        elif keep > 0:
            q = v.reshape(-1, 4, 3); m = max(4, int(round(len(q) * keep))); s = np.sort(r.permutation(len(q))[:m]); c = q[s].mean(1, keepdims=True)
            j = np.arange(m)[:, None] * 4
            O.add((c + (q[s] - c) * (len(q) / m) ** .5).reshape(-1, 3), n.reshape(-1, 4, 3)[s].reshape(-1, 3), u, t[:, 1].reshape(-1, 4)[s].ravel(), np.concatenate([j + [0, 1, 2], j + [0, 2, 3]]))
    return O.arrays()


def save(path, name, v, n, t, f):
    with open(path, "w", newline="\n") as o:
        o.write("o %s\n" % name)
        o.writelines("v %.1f %.1f %.1f\n" % tuple(x) for x in v)
        o.writelines("vt %.3f %.3f\n" % tuple(x) for x in t)
        o.writelines("vn %.3f %.3f %.3f\n" % tuple(x) for x in n)
        o.writelines("f %d/%d/%d %d/%d/%d %d/%d/%d\n" % tuple(i + 1 for i in x for _ in range(3)) for x in f)


def main(out):
    os.makedirs(out, exist_ok=True); info = {}
    for kind, seed in KINDS:
        M = build(kind, seed); info[kind] = [int(len(M.arrays()[3]))]
        for level in range(3):
            name = "SM_AzrGrove_%s_L%d" % (kind, level + 1); a = lod(M, level); save(os.path.join(out, name + ".obj"), name, *a); info[kind].append(int(len(a[3])))
    with open(os.path.join(out, "grove_lods.json"), "w") as o: json.dump(info, o)
    print(info)


if __name__ == "__main__":
    main(sys.argv[1])
