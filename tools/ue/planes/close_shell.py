#!/usr/bin/env python3
"""把 Hastur 的電漿殼補平：離機身固定距離的一整片封閉表面。
  網頁版把每個頂點沿法線推出去（GameView.ts ensurePlasma），註解寫「不會裂開」；但無人機模型有 251 條邊沒有接起來，一推就裂，翼尖還會翹出尖角。
  這裡推的距離一樣（機身最長邊的 10%），只是改成量「離機身多遠」，所以不會有裂口。和網頁版不同的只有外形；協調者 12-30 同意。
  python3 -I tools/ue/planes/close_shell.py <hastur_shell.bin> <輸出 hastur_shell_closed.bin> [格子公尺]     需要 numpy、scipy、scikit-image"""
import sys
import numpy as np
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import connected_components
from skimage.measure import marching_cubes


def read(b):
    """AZF1（export-hastur-shell.ts 寫的那一種：一個零件、一段）。傳回 檔頭、頂點 n×12（位置、法線、貼圖座標、沒推之前的位置、1）、三角形"""
    for o in range(4, 2000, 4):
        nv, nt, one, a, c, n = np.frombuffer(b, "<i4", 6, o)
        if one == 1 and a == 0 and c == 0 and n == nt and len(b) == o + 24 + nv * 48 + nt * 12:
            return b[:o], np.frombuffer(b, "<f4", nv * 12, o + 24).reshape(nv, 12).astype(float), np.frombuffer(b, "<i4", nt * 3, o + 24 + nv * 48).reshape(nt, 3)
    raise SystemExit("不是 hastur_shell.bin")


def samples(P, I, step):
    """機身表面每隔 step 一點"""
    out = [P]
    for t in P[I]:
        k = int(np.ceil(max(np.linalg.norm(t[1] - t[0]), np.linalg.norm(t[2] - t[1]), np.linalg.norm(t[0] - t[2])) / step))
        i, j = np.meshgrid(np.arange(k + 1), np.arange(k + 1)); m = i + j <= k; a, c = i[m] / k, j[m] / k
        out.append(t[0] + a[:, None] * (t[1] - t[0]) + c[:, None] * (t[2] - t[0]))
    return np.concatenate(out)


def close(V, I, h):
    P = V[:, 8:11]; D = 0.1 * np.ptp(P, 0).max(); S = samples(P, I, 0.03); tree = cKDTree(S)
    lo = P.min(0) - D - 3 * h; n = np.ceil((P.max(0) + D + 3 * h - lo) / h).astype(int) + 1
    G = np.stack(np.meshgrid(*[np.arange(k) for k in n], indexing="ij"), -1).reshape(-1, 3) * h + lo
    F = tree.query(G, workers=-1)[0].reshape(n) - D
    v, f, _, _ = marching_cubes(F, 0.0, spacing=(h, h, h)); v += lo
    k, l = connected_components(coo_matrix((np.ones(len(f) * 2), (np.r_[f[:, 0], f[:, 1]], np.r_[f[:, 1], f[:, 2]])), shape=(len(v),) * 2), False)
    big = np.argmax([np.ptp(v[l == q], 0).prod() for q in range(k)]); f = f[l[f[:, 0]] == big]; u, f = np.unique(f, return_inverse=True); v = v[u]; f = f.reshape(-1, 3)      # 只留最外面那一片
    if (np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]) * v[f].mean(1)).sum() < 0: f = f[:, ::-1]      # 朝外
    N = np.zeros_like(v); c = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for q in range(3): np.add.at(N, f[:, q], c)
    e = np.r_[f[:, :2], f[:, 1:], f[:, [2, 0]]]; A = coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(len(v),) * 2).tocsr(); A = ((A + A.T) > 0).astype(float) + diags(np.ones(len(v)))
    N /= np.linalg.norm(N, axis=1, keepdims=True)
    for _ in range(2): N = A @ N; N /= np.linalg.norm(N, axis=1, keepdims=True)      # 去掉格子留下的細紋
    out = np.zeros((len(v), 12)); out[:, :3] = v; out[:, 3:6] = N; out[:, 8:11] = v - N * D; out[:, 11] = 1
    return out, f, D, tree


def check(W, f, D, tree):
    """每條邊剛好兩面、離機身的距離對，不對就停"""
    e = np.sort(np.r_[f[:, :2], f[:, 1:], f[:, [2, 0]]], 1); uses = np.unique(e, axis=0, return_counts=True)[1]; d = tree.query(W[:, :3])[0]
    if not (uses == 2).all(): raise SystemExit("還有 %d 條邊沒接好" % (uses != 2).sum())
    if abs(d - D).max() > 0.06: raise SystemExit("離機身的距離不對：%.3f～%.3f，要 %.3f" % (d.min(), d.max(), D))
    return d


if __name__ == "__main__":
    src = open(sys.argv[1], "rb").read(); h = float(sys.argv[3]) if len(sys.argv) > 3 else 0.12; head, V, I = read(src); W, f, D, tree = close(V, I, h)
    d = check(W, f, D, tree)
    open(sys.argv[2], "wb").write(head + np.array([len(W), len(f), 1, 0, 0, len(f)], "<i4").tobytes() + W.astype("<f4").tobytes() + f.astype("<i4").tobytes())
    print("封閉殼：頂點 %d、三角形 %d，每條邊剛好兩面，離機身 %.3f～%.3f 公尺（網頁版 %.3f）" % (len(W), len(f), d.min(), d.max(), D))
