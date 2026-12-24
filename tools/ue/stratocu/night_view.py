# -*- coding: utf-8 -*-
"""夜晚的雲離線小樣：雲用 kit_render 跑真正的著色器（環境光＋月光），天空底色、海面、曝光是這裡粗估的，只能看雲形與明暗分布。
用法：python night_view.py <shots.json> <輸出資料夾> [名字…]　（月亮方位、仰角照 date、time 算；環境光、月光用網頁那套的相對值）"""
import json, os, sys
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "sky_lab"))
import kit_render as k

AMB, MOON, SKY = [.012, .021, .034], [.070, .084, .115], np.array([.0012, .0025, .0060])      # 相對值，和 AzrWeatherDirector 的比例相同；天空底色【提案】


def view(sh, w=640, expo=9.):
    saz, sel, maz, mel = k.sun_of(sh); a, e = np.radians(maz), np.radians(mel); d = [np.sin(a) * np.cos(e), np.cos(a) * np.cos(e), np.sin(e)]
    _, o = k.render(dict(sh, night=dict(amb=AMB, moon=MOON, dir=d)), w, parts=True)
    L, T, el, az = o["Le"], o["T"], o["el"], o["ra"] + saz; h = L.shape[0]
    c = np.clip(np.sin(np.radians(el)) * d[2] + np.cos(np.radians(el)) * np.cos(np.radians(az - maz)) * np.cos(e), -1, 1); ang = np.degrees(np.arccos(c))
    B = SKY * (1 + 1.2 * np.exp(-np.maximum(el, 0) / 12))[..., None] + np.array([.8, .9, 1.]) * (.05 * np.exp(-ang / 4) + 2. * (ang < .35))[..., None]
    F = B * T + L; hz = int(np.argmin(np.abs(el[:, w // 2])))
    if 0 < hz < h - 2:      # 海：天空倒過來壓暗
        n = h - hz; r = F[hz - np.minimum(np.arange(n) // 2 + 1, hz)]; F[hz:] = .35 * r.mean(1, keepdims=True) * np.exp(-np.arange(n) / (h * .6))[:, None, None] + .15 * r
    v = 1 - np.exp(-expo * np.maximum(F, 0)); return Image.fromarray(np.uint8(np.clip(v, 0, 1) ** (1 / 2.2) * 255 + .5)), (maz, mel)


if __name__ == "__main__":
    os.makedirs(sys.argv[2], exist_ok=True)
    for s in json.load(open(sys.argv[1], encoding="utf-8"))["shots"]:
        if len(sys.argv) == 3 or s["name"] in sys.argv[3:]: im, m = view(s); im.save(f"{sys.argv[2]}/{s['name']}.png"); print(s["name"], m)
