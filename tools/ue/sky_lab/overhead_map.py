# -*- coding: utf-8 -*-
"""從正下方看連片雲：把遊戲用的雲算式（AzrSkyKit.ush 原文）沿垂直線加起來，畫出「哪裡抬頭有雲」的俯視圖，並統計隨便挑一個地方抬頭是空的、是滿的各有多少。
比轉一圈快得多，適合先挑設定，再用 ring_check.py 看畫面。只看擋不擋光，不看顏色；鏡頭固定在低空，每個地方都當成在正上方。
用法：python3 overhead_map.py <清單.json> <名字>[,<名字>…] <輸出.png> [--size 100] [--step 0.4] [--set 參數=值,參數=值]    準備同 kit_render.py（要設 AZR_KIT_*）"""
import sys, os, json
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit_render as R, kit_cost as C
C.BODY = '''
	float3 pw = float3(px.x, px.y, 0.0) * 100000.0, cm = float3(pw.xy, cam.z); float od = 0.0, tm = 0.0, z0 = K.ABaseM - 0.7 * K.AThickM, dz = (1.7 * K.AThickM + (K.Even > 0.0 ? 900.0 : 0.0)) / 60.0;
	for (int i = 0; i < 60; i++) { float3 rel = float3(0.0, 0.0, (z0 + (i + 0.5) * dz) * 100.0 - cm.z), cd = AzrKit_CDIn(K, rel, cm, w, Map, Map2, S); if (cd.x > 1.5e-5 && cd.z < 2.0) { tm = max(tm, cd.y); od += AzrKit_MediaIn(P, K, rel, cm, w, cd, Map, Map2, S, Shape, S, Detail, S, 0.0, sunW, 0.0).Extinction * dz; } }
	float3 L = float3(tm * 1000.0, od, 0.0), Ls = float3(0.0, 0.0, 0.0); float TT[1] = {0.0}, dm = 0.0, dw = 1.0;
'''
def column(shot, ush, N, E_):
    """N、E_：公里。回傳雲塊厚度（m，挖邊之前）與整條垂直線的光學厚度"""
    R.textures(); p = shot["params"]; d, names = C.shader(ush); K = {n: p.get("CloudRealKit" + n, R.KIT.get(n, 0.)) for n in names}; saz, sel, _, _ = R.sun_of(shot); a, e = np.radians(saz), np.radians(sel)
    E = np.zeros(260, "f4"); E[2] = shot["pos_ft"][2] * .3048; E[3:6] = [np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e)]; E[6] = p.get("CloudTracingMaxKm", 100); E[7] = 1; E[140:140 + len(names)] = [K[n] for n in names]
    px = np.stack([N.ravel(), E_.ravel()], -1).astype("f4"); o = np.concatenate([np.asarray(R._work((d, E, np.ones(48, "f4"), c, np.full(len(c), 1e9, "f4")))).reshape(-1, 8) for c in np.array_split(px, max(1, len(px) // 20000))]); return o[:, 0].reshape(N.shape), o[:, 1].reshape(N.shape)
def stats(od, step, rad=3.0):
    """每個地方半徑 3 公里內有雲（光學厚度 1.5 以上）的比例：抬頭看到的大致就是這一圈"""
    import scipy.ndimage as nd
    r = int(round(rad / step)); y, x = np.mgrid[-r:r + 1, -r:r + 1]; k = (x * x + y * y <= r * r).astype("f4"); m = (od > 1.5).astype("f4"); w = nd.convolve(m, k / k.sum(), mode="nearest")[r:-r, r:-r]
    return m.mean() * 100, (w < .08).mean() * 100, (w < .15).mean() * 100, (w > .85).mean() * 100, w
if __name__ == "__main__":
    from PIL import Image
    a = sys.argv[1:]; o = dict(size="100", step="0.4", set="")
    for k in list(o):
        if "--" + k in a: i = a.index("--" + k); o[k] = a[i + 1]; del a[i:i + 2]
    S = {s["name"]: s for s in json.load(open(a[0], encoding="utf-8"))["shots"]}; st = float(o["step"]); g = np.arange(-float(o["size"]) / 2, float(o["size"]) / 2, st); N, E_ = np.meshgrid(g[::-1], g, indexing="ij"); I = []
    for n in a[1].split(","):
        s = S[n]; s["pos_ft"] = [0, 0, 3500]
        for kv in filter(None, o["set"].split(",")): k, v = kv.split("="); s["params"]["CloudRealKit" + k] = float(v)
        T, od = column(s, R.ROOT + "/ue/Shaders/AzrSkyKit.ush", N, E_); c, e1, e2, f, w = stats(od, st); at = lambda x, y: int(round(100 * (od[(N - y) ** 2 + (E_ - x) ** 2 < 9] > 1.5).mean()))
        print(f"{n} {o['set']}｜雲量 {c:.0f}%｜抬頭幾乎沒雲（3 km 內 <8%）的地方 {e1:.0f}%、很少（<15%）{e2:.0f}%、全滿（>85%）{f:.0f}%｜5 km 北東南西 {[at(0, 5), at(5, 0), at(0, -5), at(-5, 0)]}、15 km {[at(0, 15), at(15, 0), at(0, -15), at(-15, 0)]}、40 km {[at(0, 40), at(40, 0), at(0, -40), at(-40, 0)]}", flush=True); I.append((255 * (1 - np.exp(-od))).astype("u1"))
    Image.fromarray(np.concatenate(I, 1)).save(a[2])
