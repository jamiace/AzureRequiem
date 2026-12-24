"""python polish.py <試算資料夾> <天空代號,...>：從綜合版（E）出發做局部微調，並把太陽旁的死黃再壓一次"""
import json
import sys
from multiprocessing import Pool
import numpy as np
from scipy.optimize import minimize
import fit
from skies import SKIES
from ue_sky import Sky


def job(a):
    d, k = a
    p = f"{d}/cand_{k}.json"; r = json.load(open(p)); x = r["E"]["x"]; sk = SKIES[k]
    sp = fit.space(sk, "E"); ks = [q for q in x if q in sp]
    lo, hi = np.array([sp[q] for q in ks], float).T

    def f(v):
        v = np.clip(v, 0, 1); y = {**x, **dict(zip(ks, map(float, lo + v * (hi - lo))))}
        o = fit.colours(Sky(fit.build(sk, y), fast=True), sk)
        return fit.score(o, sk) + 0.6 * sum(max(0, float(min(o[q][0], o[q][1]) - o[q][2]) - 0.52) ** 2 for q in ("y0", "y1", "y2", "y3", "y4", "sun"))
    v = np.clip((np.array([x[q] for q in ks]) - lo) / (hi - lo), 0.03, 0.97); e0 = f(v)
    for _ in range(3):      # Nelder-Mead 會提早卡住，換新的起始單形再走
        sim = np.vstack([v, v + np.where(v < 0.5, 0.15, -0.15) * np.eye(len(v))])
        v = np.clip(minimize(f, v, method="Nelder-Mead", options={"maxiter": 700, "initial_simplex": sim, "adaptive": True}).x, 0, 1)
    if f(v) < e0:
        y = {**x, **dict(zip(ks, map(float, lo + v * (hi - lo))))}
        r["E"] = {"x": y, "score": float(fit.score(fit.colours(Sky(fit.build(sk, y)), sk), sk))}
        json.dump(r, open(p, "w"), indent=1)
    return k, e0, f(v)


if __name__ == "__main__":
    with Pool(4) as pool:
        for q in pool.imap_unordered(job, [(sys.argv[1], k) for k in sys.argv[2].split(",")]):
            print(q[0], round(q[1], 5), "->", round(q[2], 5), flush=True)
