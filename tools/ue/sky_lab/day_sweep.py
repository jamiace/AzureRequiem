"""一整天逐段、每種天氣出小樣，找跳色、過曝、太暗、海比天亮的時刻。時刻和天氣的參數由 game_params.cpp 照遊戲流程算。
用法：python3 day_sweep.py <game_params 執行檔> <輸出資料夾> [天氣 0～5，可用逗號]      一張 160 px 約 5 秒；同時最多跑兩份（記憶體）
標記只是線索：雲剛好飄過太陽也會標跳色，要看拼圖確認。"""
import json, os, subprocess, sys

import numpy as np
from PIL import Image, ImageDraw

import kit_render as kr

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../.."))
KEYS = ROOT + "/ue/Config/AzrDuskKeys.json"
NAMES = ["晴", "多雲", "陰", "雨", "雷雨", "霧"]
HOURS = sorted({i / 2 for i in range(48)} | {5.25 + i / 12 for i in range(20)} | {17 + i / 12 for i in range(22)})
CAM = dict(pos_ft=[-40250, 10790, 400], pitch=14, vfov=50)


def params(items, seed=1, ft=400):
    out = subprocess.run([sys.argv[1], KEYS, str(seed), str(ft)], input="".join("%d %f\n" % i for i in items), capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def shot(r):
    p = dict(r["p"], PostManualEV=12.743, OceanGrid=0)
    p["PostExposureBias"] += r["ev"]
    s = dict(CAM, time=r["h"], date=r["date"], params=p, ue_air=1)
    az, el = kr.sun_of(s)[:2]
    s["yaw"] = az + 60 if el > 10 else az if el > -8 else 281      # 白天側光，日出日落正對太陽，夜裡固定一個方向
    if el > 10:
        s["ue_shadow"] = [3, 20]
    return s


def flags(r, im, prev):
    grey = im.astype(float) @ [.2126, .7152, .0722]
    hor = int(im.shape[0] * .775)
    sky, mean, out = grey[:hor].mean(), im[:hor].mean((0, 1)), []
    if prev is not None:
        step = np.abs(mean - prev[1]).max() / max((r["h"] - prev[0]) * 12, 1)
        if step > 14:
            out.append("每 5 分鐘跳 %.0f" % step)
    if (im[:hor].min(-1) > 250).mean() > .06:
        out.append("過曝")
    if sky < 9 or (r["el"] > 3 and sky < 60):
        out.append("太暗")
    if grey[hor + 3:].mean() > 1.25 * sky:
        out.append("海比天亮")
    return sky, mean, out


if __name__ == "__main__":
    os.makedirs(sys.argv[2], exist_ok=True)
    for w in [int(i) for i in (sys.argv[3] if len(sys.argv) > 3 else "0,1,2,3,4,5").split(",")]:
        prev, ims = None, []
        for r in params([(w, h) for h in HOURS]):
            im = kr.render(shot(r), 160)
            sky, mean, out = flags(r, im, prev)
            prev = (r["h"], mean)
            ims.append((r["h"], im))
            print(NAMES[w], "%02d:%02d" % divmod(round(r["h"] * 60), 60), "太陽 %.1f°" % r["el"], "天空亮度 %.0f" % sky, "、".join(out), flush=True)
        h0, w0 = ims[0][1].shape[:2]
        sheet = Image.new("RGB", (10 * w0, -(-len(ims) // 10) * h0))
        draw = ImageDraw.Draw(sheet)
        for i, (h, im) in enumerate(ims):
            at = (i % 10 * w0, i // 10 * h0)
            sheet.paste(Image.fromarray(im), at)
            draw.text((at[0] + 3, at[1] + 2), "%02d:%02d" % divmod(round(h * 60), 60), fill="white")
        sheet.save(f"{sys.argv[2]}/{w}.png")
