# -*- coding: utf-8 -*-
"""山谷雲霧離線小樣：著色器原文（../sky_lab/kit_render.py）＋真的島嶼地形（islands.bin）。山的顏色是簡單的林地，只用來看霧和山的關係。
用法：AZR_FOG_GND=<T_AzrFogGround.png> python valley_fog.py <islands.bin> <輸出.png> <機位名> [寬] [其他參數 json]"""
import json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd
H_ = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [H_, H_ + "/../sky_lab"]
import kit_render as KR
import fog_ground as FG

SKY = dict(CloudRealKit=1, CloudRealKitACov=0, CloudRealKitBCov=0, CloudRealKitCAmt=.5, CloudRealKitDens=.03, CloudRealKitLit=.6, CloudRealKitShade=1.5, CloudRealKitFog=1)
VIEW = {      # 位置：東、北、高（m）
    "dawn": dict(at=(-14600, 4300, 900), yaw=72, pitch=-3, vfov=42, time=6.9), "day": dict(at=(-14600, 4300, 900), yaw=72, pitch=-3, vfov=42, time=10.),
    "low": dict(at=(-13000, 9500, 380), yaw=125, pitch=4, vfov=45, time=8.), "sea": dict(at=(-17000, 13000, 1500), yaw=140, pitch=-6, vfov=40, time=9.), "night": dict(at=(-14600, 4300, 900), yaw=72, pitch=0, vfov=42, time=22.)}


def terrain(H, at, az, el, far=45000.):
    """每個像素打到地面的距離（沒打到＝1e9）"""
    t = np.full(az.shape, 30.); d = np.stack([np.cos(el) * np.sin(az), np.cos(el) * np.cos(az), np.sin(el)]); hit = np.full(az.shape, 1e9); c = 2 * FG.HALF / FG.N
    h = lambda x, y: nd.map_coordinates(H, [(4000 - y + FG.HALF) / c - .5, (x + 6000 + FG.HALF) / c - .5], order=1, mode="constant")
    for _ in range(420):
        z = at[2] + d[2] * t; g = z - h(at[0] + d[0] * t, at[1] + d[1] * t); on = (g < 0) & (hit > 1e8) & (z > -5) & (h(at[0] + d[0] * t, at[1] + d[1] * t) > 0); hit[on] = t[on]; t = t + np.clip(g * .35, 6 + t * .002, 400)
        if (t > far).all(): break
    return hit, d, h


def view(name, w=640, q=.6, extra=None):
    v = VIEW[name]; at = v["at"]; h = w * 9 // 16; f = h / 2 / np.tan(np.radians(v["vfov"] / 2)); y, x = np.mgrid[0:h, 0:w] + .5; p = np.radians(v["pitch"]); cx, cy = (x - w / 2) / f, (h / 2 - y) / f
    fw, up = np.cos(p) - cy * np.sin(p), np.sin(p) + cy * np.cos(p); az = np.radians(v["yaw"]) + np.arctan2(cx, fw); el = np.arctan2(up, np.hypot(cx, fw)); H, _ = FG.ground(sys.argv[1]); hit, d, hf = terrain(H, at, az, el)
    shot = dict(name=name, pos_ft=[a / .3048 for a in (at[1], at[0], at[2])], yaw=v["yaw"], pitch=v["pitch"], vfov=v["vfov"], time=v["time"], params=dict(KR.CLEAR, **SKY, **(extra or {})), far_m=hit, ue_shadow=[3, 20])
    im, P = KR.render(shot, w, q=q, parts=True); saz, sel, maz, mel = KR.sun_of(shot); land = hit < 1e8; X, Y = at[0] + d[0] * hit, at[1] + d[1] * hit; X, Y = np.where(land, X, 0), np.where(land, Y, 0)
    z = hf(X, Y); gx, gy = (hf(X + 40, Y) - hf(X - 40, Y)) / 80, (hf(X, Y + 40) - hf(X, Y - 40)) / 80; n = np.sqrt(1 + gx ** 2 + gy ** 2); night = "Le" not in P; a, e = np.radians(maz if night else saz), np.radians(mel if night else sel)
    nl = np.clip((-gx * np.cos(e) * np.sin(a) - gy * np.cos(e) * np.cos(a) + np.sin(e)) / n, 0, 1); steep = np.clip((n - 1.25) / .6, 0, 1); alb = np.array([.030, .042, .022]) * (1 - steep[..., None]) + np.array([.060, .056, .048]) * steep[..., None]
    if night:      # 月光下的山：只留輪廓
        from ue_sky import post
        G = alb * (nl[..., None] * 1.0 + .30) * np.array([.7, .85, 1.1]) * .3; F = np.where(land[..., None], G * P["T"] + P["L"] / KR.NIGHT_LUM, P["F"] / KR.NIGHT_LUM); return np.uint8(np.clip(post(np.maximum(F, 1e-5), P["s"].p["PostProcess"]), 0, 1) * 255 + .5)
    s = P["s"]; hk = at[2] / 1000; k = 4; G = alb / np.pi * (nl[..., None] * s.sun_trans(.6) * s.E * (sel > 0) + s.irradiance(hk) * (.45 + .55 / n)[..., None])
    al, at_ = s.aerial(P["ra"][::k, ::k], P["el"][::k, ::k], np.where(land, hit, 3e4)[::k, ::k] / 1000, hk, 12); u = lambda v: np.stack([nd.zoom(v[..., j], k, order=1)[:h, :w] for j in range(3)], -1); al, at_ = u(al), u(at_)
    F = np.where(land[..., None], (G * at_ + al) * P["T"] + P["L"] * P["at"] + P["al"] * (1 - P["T"]), P["F"]); return np.uint8(np.clip(s.display(np.maximum(F, 1e-4)), 0, 1) * 255 + .5)


if __name__ == "__main__":
    a = sys.argv; r = view(a[3], int(a[4]) if len(a) > 4 else 640, extra=json.loads(a[5]) if len(a) > 5 else None); Image.fromarray(r).save(a[2])
