# -*- coding: utf-8 -*-
"""鏡頭邊緣拉扯與 Unreal 內建 Panini 校正（r.LensDistortion.Panini.D）的幾何帳，不用開 Unreal。
式子照引擎 5.9 Renderer/Private/PostProcess/LensDistortion.cpp 的 PaniniProjection 與左右對齊（ScreenFit 1）。用法：python3 geometry.py [垂直視角 …]"""
import sys
import numpy as np
W, H = 1920, 1080


def fwd(x, y, D, tx, S=0.0):
    """視線斜率 (x, y) → 校正後的斜率單位（左右對齊到原本的畫面寬）"""
    def raw(x, y):
        inv = 1 / np.sqrt(1 + x * x); sin = x * inv; tan = y * inv; k = (D + 1) / (D + inv); return sin * k, tan * k * (1 - S) + S * k * tan / inv
    fit = tx / raw(tx, 0.0)[0]; a, b = raw(x, y); return a * fit, b * fit


def px(yaw, pitch, D, vf, S=0.0):
    """方向（右、上，度）→ 1920×1080 的像素"""
    ty = np.tan(np.radians(vf / 2)); tx = ty * W / H; a, p = np.radians(yaw), np.radians(pitch)
    x, y = np.tan(a), np.tan(p) / np.cos(a); u, v = fwd(x, y, D, tx, S); return W / 2 * (1 + u / tx), H / 2 * (1 - v / ty)


def stretch(x, y, D, tx):
    """視線斜率 (x, y) 那裡，一個小圓在畫面上變成橢圓：長軸、短軸（相對原本不校正的正中央）"""
    e = 1e-5; d = np.array([x, y, 1.0]); d /= np.linalg.norm(d); a = np.cross(d, [0, 1, 0]); a /= np.linalg.norm(a); b = np.cross(a, d)
    P = lambda q: np.array(fwd(q[0] / q[2], q[1] / q[2], D, tx)); J = np.stack([(P(d + e * k) - P(d - e * k)) / (2 * e) for k in (a, b)], 1); return np.linalg.svd(J)[1]


def corner(D, tx, ty):
    """校正後畫面角落那一點對應的視線斜率（左右對齊，所以 x 不變）"""
    return tx, ty / fwd(tx, 1.0, D, tx)[1]


def line_bow(pitch, D, tx, ty):
    """鏡頭俯仰 pitch 度、不傾斜時，海平線正中央和左右邊差幾個像素（原本 0）"""
    y = np.tan(np.radians(pitch)); return abs(fwd(0.0, y, D, tx)[1] - fwd(tx, y, D, tx)[1]) / ty * H / 2


if __name__ == "__main__":
    for vf in [float(a) for a in sys.argv[1:]] or [62.0, 70.0, 45.0]:
        ty = np.tan(np.radians(vf / 2)); tx = ty * W / H; print("垂直 %.0f 度、水平 %.1f 度（16:9）" % (vf, 2 * np.degrees(np.arctan(tx))))
        for D in (0.0, 0.25, 0.5, 0.75, 1.0):
            c, e, k = stretch(1e-6, 1e-6, D, tx), stretch(tx, 1e-6, D, tx), stretch(*corner(D, tx, ty), D, tx)
            yy = np.linspace(0, ty, 4000); vis = np.degrees(np.arctan(yy[fwd(0.0, yy, D, tx)[1] <= ty][-1])) * 2
            bow = [line_bow(p, D, tx, ty) for p in (5, 12, 20)]
            print("  D %.2f：正中央放大 %.2f；左右邊 放大 %.2f 拉長 %.2f 倍；角落 放大 %.2f 拉長 %.2f 倍；正中央上下看得到 %.1f 度；海平線彎 俯 5／12／20 度 %.0f／%.0f／%.0f 像素"
                  % (D, c[0], e[0], e[0] / e[1], k[0], k[0] / k[1], vis, *bow))
