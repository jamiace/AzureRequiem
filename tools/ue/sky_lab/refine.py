"""python refine.py <試算資料夾> <天空代號,...>：從已經有的幾組出發，再找一次綜合版（E），兩個起點挑好的"""
import json
import sys
from multiprocessing import Pool
import fit


def job(a):
    return a[0], fit.fit(a[0], "E", seed=a[2], pop=4, gens=26, start=a[1])


if __name__ == "__main__":
    todo = []
    for k in sys.argv[2].split(","):
        r = json.load(open(f"{sys.argv[1]}/cand_{k}.json"))
        todo += [(k, r["E"]["x"], 1), (k, min((r[q] for q in "CD"), key=lambda z: z["score"])["x"], 2)]
    with Pool(4) as pool:
        res = pool.map(job, todo, chunksize=1)
    for k in sys.argv[2].split(","):
        x, e = min((r[1] for r in res if r[0] == k), key=lambda z: z[1])
        p = f"{sys.argv[1]}/cand_{k}.json"; r = json.load(open(p)); r["E"] = {"x": x, "score": e}
        json.dump(r, open(p, "w"), indent=1); print(k, [round(q[1][1], 5) for q in res if q[0] == k])
