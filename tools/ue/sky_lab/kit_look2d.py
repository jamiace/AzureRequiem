# -*- coding: utf-8 -*-
"""舊陰雨天雲底、雲頂的細紋理：立體雲圖一格 85×144 m，存不下當時那種幾十公尺的深淺，所以另外沿著雲底、雲頂各算一張平面圖（一格 21 m）。
存進第 3 份天空本來全空的 T_AzrVolHi（沒有上層雲，azr.CloudHigh 要是 0），不多佔顯存。
用法：python3 kit_look2d.py <params.json> <雲的資料夾（S.u8、A.u8）> <輸出 T_AzrVolHi.png> [n=4096 face=0 或 1]
R＝雲底、G＝雲頂的天光（同 VolV 的 a：除以 .64 再開根號，直接就是那個數，不是倍數——立體圖上下 144 m 才一格，雲底會混到上面亮的那格，倍數修不回來）、B＝雲頂多高（同 VolS 的高度）、A＝雲底多高。沒有雲的抄最近有雲的，貼圖接縫附近慢慢換成立體圖的。
算式是 AzrSkyKit.ush 原文（同 kit_volume.py），從雲面往裡每 28 m 取一點、共 8 點，照眼睛看進去的透光加權平均（只取兩點時細絲不見、塊太大：對當時的樣子相關 .76；12-30）。讀的地方：AzrCloudPass.usf 的 AzrP_LitAt。"""
import json, os, sys, time
import numpy as np
from multiprocessing import get_context
import kit_volume as kv, kit_render as kr
from kit_volume import world, uv_of
_C = {}


def work(a):
    d, E, p = a; import slangpy as sp
    U = sp.BufferUsage
    if "dev" not in _C:
        dev = _C["dev"] = sp.create_device(type=sp.DeviceType.cpu); s = dev.create_slang_session(sp.SlangCompilerOptions({"include_paths": [d], "defines": {"EXTK": "1.0"}})); m = s.load_module(d + "/p.slang")
        _C["k"] = dev.create_compute_kernel(s.link_program([m], [m.entry_point("vol")])); b = lambda v: dev.create_buffer(element_count=v.size, struct_size=4, usage=U.shader_resource, data=np.ascontiguousarray(v))
        _C["t"] = dict(TexG=b(kr._gnd()), TexT=b(kr._thun()), **{t: b(np.load(f"{kr.CACHE}/{x}.npy")) for t, x in dict(TexM="m", TexB="b", TexH="h", TexS="s", TexD="d").items()})
    dev = _C["dev"]; n = len(p); q = np.ascontiguousarray(p[:, :2].astype("f4")); z = np.ascontiguousarray(p[:, 2].astype("f4")); o = dev.create_buffer(element_count=n * 3, struct_size=4, usage=U.unordered_access | U.copy_source)
    _C["k"].dispatch([n, 1, 1], vars=dict(E=dev.create_buffer(element_count=E.size, struct_size=4, usage=U.shader_resource, data=E), Px=dev.create_buffer(element_count=n, struct_size=8, usage=U.shader_resource, data=q), Pz=dev.create_buffer(element_count=n, struct_size=4, usage=U.shader_resource, data=z), OutV=o, **_C["t"]))
    return o.to_numpy().view("f4").reshape(n, 3)[:, :2].copy()


if __name__ == "__main__":
    if sys.argv[1] == "merge":      # merge <雲底.npy> <雲頂.npy> <輸出.png>
        from PIL import Image; from scipy import ndimage as nd; a, b = np.load(sys.argv[2]), np.load(sys.argv[3]); k = a.shape[1] // b.shape[1]; w = k; u = lambda x: nd.zoom(np.pad(x, w, "wrap"), k, order=1, grid_mode=True, mode="nearest")[w * k:-w * k, w * k:-w * k] if k > 1 else x
        Image.fromarray(np.dstack([a[0], u(b[0]), u(b[1]), a[1]])).save(sys.argv[4], compress_level=1); sys.exit()
    pj, d3, out = sys.argv[1:4]; o = dict(n=4096, camz=610., camhi=6096., zlo=1170., zhi=1260., far=1000., farhi=3000., ns=8, dz=28., zin=-20., r0=0, r1=0, face=-1, nofine=0, ce=-5000., cn=-5000., band=5000., L=87100., sunaz=240.7, sunel=46.14); o.update({k: float(v) for k, v in (x.split("=") for x in sys.argv[4:])}); n = int(o["n"]); L = o["L"]; NS, DZ, Z0 = int(o["ns"]), o["dz"], o["zin"]; r0, r1 = int(o["r0"]), int(o["r1"]) or n      # r0、r1＝只算這幾列，存成 .npy（試算用）
    from scipy import ndimage as nd; from PIL import Image
    S = np.fromfile(d3 + "/S.u8", "u1").reshape(64, 2048, 2048); m = S > 153; has = m.any(0); f = S.astype("f4") - 153.5
    def face(rev):
        i = m[::-1].argmax(0) if rev else m.argmax(0); i = 63 - i if rev else i; j = np.clip(i + (1 if rev else -1), 0, 63); a, b = (np.take_along_axis(f, q[None], 0)[0] for q in (i, j)); t = np.where(j == i, 0, a / np.maximum(a - b, 1e-3)); return 700. + 72. * (i + .5 + (j - i) * t)
    zb, zt = face(False), face(True); mean = zb[has].mean(); up = lambda a: nd.zoom(np.pad(a, 1, "wrap"), n / 2048, order=1, grid_mode=True, mode="nearest")[n // 2048:-(n // 2048), n // 2048:-(n // 2048)]
    H = up(has.astype("f4")) > .5; ZB, ZT = up(np.where(has, zb, mean)), up(np.where(has, zt, mean)); print("雲底、雲頂 m", np.percentile(zb[has], [5, 50, 95]), np.percentile(zt[has], [5, 50, 95]), flush=True); del S, m, f
    p = json.loads((lambda t: t if t.endswith("]") else t + "]")(open(pj).read().rstrip()))[0]["p"]; kr.textures(); d, names = kv.shader(); s = open(d + "/v.slang", encoding="utf-8").read()
    if o["nofine"]:      # 抬頭看的三層小團（50～260 m，立體的）不烤進平面圖：斜著看會被拉成長條。AzrCloudPass.usf 的 AzrP_OldUp 照原式現算、乘回去（離線：三層乘回去和原式相關 1.00）
        f, t = d + "/AzrSkyKit.ush", open(d + "/AzrSkyKit.ush", encoding="utf-8").read()
        for w in ("nearSky += mk * lerp(0.35", "nearSky += fk * 0.42 * (0.52 - u1)", "nearSky += uk * 0.9 * (0.47 - u1)"): assert t.count(w) == 1, w; t = t.replace(w, w.replace("nearSky", "fineSky"))
        open(f, "w", encoding="utf-8").write(t)
    s = s.replace("RWStructuredBuffer<float> OutV;", "RWStructuredBuffer<float> OutV; StructuredBuffer<float> Pz;").replace("E[1] + (float(id.y) + 0.5) * E[2]", "Pz[id.x]"); assert "Pz[id.x]" in s
    s = s.replace("OutV[q] = e; OutV[q + 1] = e > 0.0 ? a : 0.0;", "OutV[q] = a; OutV[q + 1] = e;"); open(d + "/p.slang", "w", encoding="utf-8").write(s)
    E = np.zeros(260, "f4"); a, e = np.radians(o["sunaz"]), np.radians(o["sunel"]); E[:11] = [1, 0, 0, o["camz"], o["far"], np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e), o["camhi"], o["zlo"], o["zhi"]]; E[140:140 + len(names)] = [p.get("CloudRealKit" + k, kr.KIT.get(k, 0.)) for k in names]
    kv.light(E, o["sunel"], p["SunIntensity"]); cu, cv = uv_of(o["ce"], o["cn"]); g = (np.arange(n) + .5) / n; A = (np.fromfile(d3 + "/A.u8", "u1").reshape(32, 1024, 1024) / 255.) ** 2 * .64; A = A.astype("f4"); t0 = time.time(); R = np.zeros((2, n, n), "f4"); C = R.copy(); Q = np.zeros((n, n), "f4"); gy, gx = np.gradient(ZB if o["face"] == 0 else ZT, L / n); NZ = 1 / np.sqrt(1 + gx * gx + gy * gy); del gx, gy
    with get_context("spawn").Pool(int(os.environ.get("AZR_J", 4))) as P:
        for j0 in range(r0, r1, 128):      # 一次 128 列：點的清單全放進記憶體要 16 GB
            jobs = []
            for j in range(j0, min(j0 + 128, r1)):
                x = np.nonzero(H[j])[0]
                if len(x):
                    q = np.stack(world(g[x], np.full(len(x), g[j]), cu, cv), -1)
                    for b, (Z, sg, far) in enumerate(((ZB, 1, o["far"]), (ZT, -1, o["farhi"]))):
                        if int(o["face"]) == 1 - b: continue
                        F = E.copy(); F[4] = far; jobs.append((b, j, x, np.concatenate([np.c_[q, Z[j, x] + sg * (DZ * i + Z0)] for i in range(NS)]), F))
            for (b, j, x, q, _), r in zip(jobs, P.imap(work, [(d, F, q) for _, _, _, q, F in jobs], chunksize=4)):
                k = len(x); cz = np.clip((q[:, 2] - 700.) / 144. - .5, 0, 31); cy = np.full(len(q), g[j] * 1024 - .5) % 1024; cx = np.tile(g[x] * 1024 - .5, NS) % 1024
                c = nd.map_coordinates(A, [cz, cy, cx], order=1, mode="grid-wrap").reshape(NS, k)[1:4].mean(0); v, e = r[:, 0].reshape(NS, k), np.maximum(r[:, 1].reshape(NS, k), 0)
                T = np.exp(-np.cumsum(e, 0) * DZ); w = np.concatenate([np.ones((1, k)), T[:-1]]) - T; q0 = w.sum(0); R[b, j, x] = np.where(q0 > .05, (v * w).sum(0) / np.maximum(q0, 1e-6), c); C[b, j, x] = c
                if b == 1 or int(o["face"]) == 0:      # 細高度：從外面往裡第一次濃到 .004 的地方，比立體圖的雲面往外（+）或往裡多少，乘上斜面的斜度（m）
                    h = e >= .004; i0 = h.argmax(0); c0 = np.arange(k); p0 = np.maximum(i0 - 1, 0); t = np.where(i0 > 0, (.004 - e[p0, c0]) / np.maximum(e[i0, c0] - e[p0, c0], 1e-6), 1.); off = -(Z0 + DZ * (p0 + np.where(i0 > 0, np.clip(t, 0, 1), 0)))
                    Q[j, x] = np.where(h.any(0), off, -Z0 - DZ * NS) * NZ[j, x]
            if j0 % 1024 == 0: print(j0, round(time.time() - t0), flush=True)
    if r1 - r0 < n: np.save(out, np.concatenate([R[:, r0:r1], Q[None, r0:r1], (ZB if o["face"] == 0 else ZT)[None, r0:r1]])); sys.exit()
    pos = lambda x, c: (x - c + .5) % 1; fd = lambda c: np.clip(np.minimum(pos(g, c), 1 - pos(g, c)) / (o["band"] / L), 0, 1); R = C + (R - C) * (fd(cv)[:, None] * fd(cu)[None]); del C; near = nd.distance_transform_edt(~H, return_distances=False, return_indices=True); R = np.sqrt(np.clip(R[:, near[0], near[1]] / .64, 0, 1))
    q8 = lambda a: np.round(np.clip(a, 0, 1) * 255).astype("u1")
    if o["face"] >= 0: b = int(o["face"]); np.save(out, np.stack([q8(R[b]), q8(((ZT if b else ZB) - 700) / 4608), q8(Q / 128. + .5)])); print("秒", round(time.time() - t0, 1)); sys.exit()      # 只算一面（0＝雲底、1＝雲頂），再用 merge 合起來：雲底一格要 10 m 細絲才在，雲頂 21 m 就夠
    Image.fromarray(np.dstack([q8(R[0]), q8(R[1]), q8((ZT - 700) / 4608), q8((ZB - 700) / 4608)])).save(out, compress_level=3); print("秒", round(time.time() - t0, 1), "天光", [np.percentile(r[H] ** 2 * .64, [5, 50, 95]).round(3) for r in R])
