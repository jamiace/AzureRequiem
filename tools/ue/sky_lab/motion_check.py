# -*- coding: utf-8 -*-
"""飛行時遠處的雲會不會閃：照 Unreal 的走步方式（整條視線平分、空白處一次跳幾步、每格起點不同）連續算很多格，量每格之間差多少。
離線的起點花紋是 8 格一輪的交錯雜訊，和引擎用的不一定一樣；「混合後」假設每格新的佔 1/8、不搬移，只能比大小，不是 Unreal 的實際畫面。
只算海平線附近一小塊，一個像素和 1440p 的一個像素一樣大。
用法：python3 motion_check.py <清單.json> <名稱> <步數> <滿步數距離 km> <空白跳幾步> [格數] [爬升 m/格] [yaw] [pitch] [param=值 …]
低空的步數（AzrWeatherDirector.cpp）：沒開遠雲 1007 步、4 km、2 步；遠雲（追蹤 190 km）2700 步、120 km、連片雲 6 步，小積雲 3 步；沒有高空雲時雲層頂也收低，要比的話改 frame 的 layer。準備同 kit_render.py。"""
import sys, os, json, copy, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit_render as KR


def frame(shot, i, steps, full, skip, climb=0., yaw=None, pitch=1.5, w=160, h=64, speed=230 / 30, layer=(20, 15000)):
    s = copy.deepcopy(shot); f = 720 / np.tan(np.radians(s["vfov"] / 2)); s["vfov"] = float(np.degrees(2 * np.arctan(h / 2 / f))); s["h"] = h; s["pitch"] = pitch
    if yaw is not None: s["yaw"] = yaw
    y = np.radians(s["yaw"]); p = s["pos_ft"]; s["pos_ft"] = [p[0] + speed * i * np.cos(y) / .3048, p[1] + speed * i * np.sin(y) / .3048, p[2] + climb * i / .3048]
    d = s["params"].get("CloudTracingMaxKm", 100); s["ue_march"] = [steps, full, skip, layer[0], layer[1] + d * d / 12.72, i % 8, w]; s["ue_shadow"] = [s["params"].get("CloudShadowTracingKm", 8), 10 if s["time"] > 17.5 else 20]
    return KR.render(s, w, q=.35)


if __name__ == "__main__":
    a = [x for x in sys.argv[1:] if "=" not in x]; shot = {s["name"]: s for s in json.load(open(a[0]))["shots"]}[a[1]]; shot["params"].update({k: float(v) for k, v in (x.split("=") for x in sys.argv[1:] if "=" in x)})
    n = int(a[5]) if len(a) > 5 else 16; kw = dict(climb=float(a[6]) if len(a) > 6 else 0., yaw=float(a[7]) if len(a) > 7 else None, pitch=float(a[8]) if len(a) > 8 else 1.5)
    F = np.stack([frame(shot, i, float(a[2]), float(a[3]), float(a[4]), **kw) for i in range(max(n, 10))]).astype("f4"); e = F[:8].mean(0); d = []
    for x in F[8:]: e2 = e + (x - e) / 8; d.append(np.abs(e2 - e).mean(-1)); e = e2
    raw = np.abs(np.diff(F, axis=0)).mean(-1); d = np.stack(d); print(a[1], "逐格差（0～255） 平均 %.2f、最差百分之一 %.1f｜混合後 平均 %.2f、最差百分之一 %.2f" % (raw.mean(), np.percentile(raw, 99), d.mean(), np.percentile(d, 99)))
