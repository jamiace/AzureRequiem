# -*- coding: utf-8 -*-
"""量連續格的閃爍（Unreal 實拍，鏡頭在飛）：把前一格、後一格照光流挪到這一格的位置，同一個地方的亮度在三格之間忽亮忽暗多少（0～255）。
一路變亮或變暗（太陽、霧）不算，只算來回跳：|這一格 − 前後兩格的平均|。前後兩格自己都對不起來的地方（遮擋、出畫面）不算。
python tools/ue/island_preview/flicker_frames.py <輸出.png> <名稱>=<連續原圖資料夾> [<名稱>=<資料夾> …]
兩個資料夾要同一條路線、同樣格數、未壓縮。輸出每組的數字和跳動熱圖（全部格的平均）。數字只能同一次、同一條路線互相比。"""
import glob, sys
import cv2
import numpy as np


def load(p): return cv2.cvtColor(cv2.imdecode(np.fromfile(p, np.uint8), cv2.IMREAD_COLOR), cv2.COLOR_BGR2GRAY)


def warp(a, b, flow, gx, gy):
    """把 b 挪到 a 的位置"""
    f = flow.calc(a, b, None); mx, my = gx + f[..., 0], gy + f[..., 1]
    return cv2.remap(b, mx, my, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE).astype(np.float32), (mx > 1) & (my > 1) & (mx < a.shape[1] - 2) & (my < a.shape[0] - 2)


def measure(folder):
    P = sorted(glob.glob(folder + "/*.png")); assert len(P) >= 3, folder + "：不到三張 png"
    flow = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM); F = [load(p) for p in P[:3]]; h, w = F[0].shape
    gx, gy = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32)); S = np.zeros((h, w), np.float32); C = np.zeros((h, w), np.float32)
    for i in range(1, len(P) - 1):
        if i > 1: F = [F[1], F[2], load(P[i + 1])]
        a, ka = warp(F[1], F[0], flow, gx, gy); b, kb = warp(F[1], F[2], flow, gx, gy); k = ka & kb & (np.abs(a - b) < 40)
        S += np.where(k, np.abs(F[1] - (a + b) / 2), 0); C += k
    return S / np.maximum(C, 1), C > (len(P) - 2) * .3, len(P)


if __name__ == "__main__":
    out = []
    for arg in sys.argv[2:]:
        name, folder = arg.split("=", 1); m, k, n = measure(folder); b = cv2.resize(m, (m.shape[1] // 64, m.shape[0] // 64), interpolation=cv2.INTER_AREA); y, x = np.unravel_index(b.argmax(), b.shape)
        print("%s（%d 格）：跳動平均 %.2f、最差 1%% %.1f、最差小塊 %.1f（x%d y%d）" % (name, n, m[k].mean(), np.percentile(m[k], 99), b.max(), x * 64, y * 64)); out.append(m)
    cv2.imencode(".png", cv2.applyColorMap(np.clip(np.hstack(out) * 16, 0, 255).astype(np.uint8), cv2.COLORMAP_INFERNO))[1].tofile(sys.argv[1])
