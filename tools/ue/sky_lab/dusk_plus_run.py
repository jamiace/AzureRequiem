# -*- coding: utf-8 -*-
"""日落 08、09「在認可版上加什麼」的離線合成：濃橘天空、雲剪影、扇形淡光／明暗分區、斜光。
用法：NUMBA_NUM_THREADS=1 python3 dusk_plus_run.py <輸出資料夾>。輸出每套「參考｜認可｜候選」並排圖和拍圖清單 shots.json。
數值和 ue/Shaders/AzrSkyKit.ush 的「日落的加料」、AzrWeatherDirector.cpp 的 SkyDuskGlow 相同；改一邊要改另一邊。"""
import json, os, sys
import numpy as np
from scipy import ndimage as nd
from relight import Shot, sheet
from dusk_plus import p08cloud, p08sky, p09beam, p09split
BASE = "/mnt/project-files/Azure_Requiem/ue_基準圖_導演認可/基準參數_r18.json"
CR = "CloudRealKit"
# (標題, 拍圖清單名字, 離線用的值, Unreal 參數)
S08 = [("候選 A（推薦）離線預測", "dusk08_plusA", dict(k=1, Rim=1., Fan=1.3), {"SkyDuskGlow": 1, "PostExposureBias": 1.486, "PostSaturation": 1.554, CR + "Rim": 1, CR + "Fan": 1.3}),
       ("候選 B（雲只改一半）離線預測", "dusk08_plusB", dict(k=1, Rim=.6, Fan=.8), {"SkyDuskGlow": 1, "PostExposureBias": 1.486, "PostSaturation": 1.554, CR + "Rim": .6, CR + "Fan": .8})]
SKY9 = {"SkyDuskRayleigh": .054, "SkyDuskOzone": .0050, CR + "SplitKm": -10.2, CR + "BeamOff": 9.66}
S09 = [("候選 A（分得最開）離線預測", "dusk09_plusA", dict(amt=1., beam=.9), {**SKY9, CR + "Split": 1, CR + "Beam": .9}),
       ("候選 B（保住左上金雲）離線預測", "dusk09_plusB", dict(amt=.7, beam=.8), {**SKY9, CR + "Split": .7, CR + "Beam": .8})]


def r08(s, k, Rim, Fan):
    im = s.render(**{**p08sky.apply(s, k), **p08cloud.apply(s, Rim=Rim, Fan=Fan, dark=(.60, .72, 1.25), glow=.45)}) / 255.
    # 太陽旁反推不出藍色的一圈（離線工具的瑕疵）：改變量從外圍平滑補進來，不然會畫出假的圈
    ang = np.hypot(s.az, s.el - s.sunel); R = nd.binary_dilation((abs(s.err).max(-1) > .024) & (ang < 14) & s.isky, iterations=5); ok = (s.isky & ~R & (s.t[..., 0] > .97)).astype(float)
    dl = im - s.rgb; G = nd.gaussian_filter; fill = np.stack([G(dl[..., c] * ok, (4, 14)) / np.maximum(G(ok, (4, 14)), 1e-6) for c in range(3)], -1)
    w = np.clip(G(R.astype(float), 2) * 1.3, 0, 1)[..., None] * s.isky[..., None]
    return np.uint8(np.clip(im * (1 - w) + (s.rgb + fill) * w, 0, 1) * 255 + .5)


def r09(s, amt, beam):
    k = dict(km=-10.2, fill=.22, lift=np.array([1.7, 1.6, 1.15]), fillc=(1.0, 1.18, .50), deep=(.46, .84, 1.38), rose=(1.05, .78, 1.12), amt=amt)
    S = ((1 - p09split.mask(s, dict(p09split.D, **k))[0]) * amt)[..., None]; f = p09beam.addA(dict(p09beam.BEAM, amt=beam))
    def add(sh, n):
        a, m = f(sh, n); return a * (1 - S), 1 + np.maximum(m - 1, 0) * (1 - S) + np.minimum(m - 1, 0) * (1 - .8 * S)
    return s.render(**{**p09split.apply(s, **k), **p09beam.SKY, "add": add})


if __name__ == "__main__":
    out = sys.argv[1]; os.makedirs(out, exist_ok=True); base = {x["name"]: x for x in json.load(open(BASE, encoding="utf-8"))["shots"]}; shots = []
    for key, src, fn, L in (("08", "du_a08", r08, S08), ("09", "f09", r09, S09)):
        s = Shot(key, 960); sheet(key, [(t, fn(s, **v)) for t, _, v, _ in L], f"{out}/日落{key}_參考_認可_候選.jpg")
        for _, name, _, p in L: b = base[src]; shots.append({**b, "name": name, "params": {**b["params"], **p}})
    json.dump({"shots": shots}, open(f"{out}/shots.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
