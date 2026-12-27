#!/usr/bin/env python3
"""核對 ue/Shaders/AzrPlaneTone.usf：太陽 40 度到 −5 度，「網頁想要的顏色」經過反算、再過一次 Unreal 的調色，差多少（滿分 255）。
Unreal 的調色用 night_tone_fit.py 的 screen()（照抄引擎），這裡補上它沒算的白平衡和暗部增益；反算用 .usf 的係數和 Core/AzrPlaneToneCore.h 的參數。
沒算：ExpandGamut、傍晚的局部曝光、泛光。最大差超過 7／255 就失敗（尾翼的飽和黃 240,170,0 和純黃 240,200,40 只印不算；飽和黃超過 40 也失敗：12-27 牛頓法衝過頭，尾翼黃帶變純紅）。
用法：python3 -I tools/ue/f14/plane_tone_check.py"""
import pathlib, re, subprocess, sys, tempfile
import numpy as np

HERE = pathlib.Path(__file__).resolve().parent; ROOT = HERE.parents[2]; UE = ROOT / "ue/Source/AzrWeather"
fit = (HERE / "night_tone_fit.py").read_text(encoding="utf-8"); fit = fit[:fit.index("def got(")]
usf = (ROOT / "ue/Shaders/AzrPlaneTone.usf").read_text(encoding="utf-8")
mat = lambda var, after: np.array([[float(x) for x in m] for m in re.findall(r"dot\(%s, float3\((-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\)\)" % var, usf[usf.index(after):])[:3]])
A0, B0, M1, MF, M2 = mat("t", "q = max("), mat("i", "x = max("), mat("c", "float3 a = "), mat("a", "f = log2(max("), mat("o", "return max(")
SRC = r'''
#include <cstdio>
#include <cstdlib>
#include "Core/AzrPlaneToneCore.h"
int main(int, char** v) { const double e = atof(v[1]); const auto P = azrw::MakePlaneTone(e); const auto T = azrw::MakeToneTable(e); for (const auto& r : P.wb) for (double x : r) std::printf("%.9g ", x); for (const auto& r : {P.cc, P.f0, P.f1}) for (int i = 0; i < 4; i++) std::printf("%.9g ", r[i]); for (double x : T.i) std::printf("%.9g ", x); }
'''
AP1 = np.array([[.6130973, .3395229, .0473793], [.0701942, .9163556, .0134526], [.0206156, .1095698, .8698151]]); Y = np.array([.2722287, .6740818, .0536895])


def shader(P, x):
    """.usf 的 PtUnreal"""
    wb, cc, f0, f1 = P[:12].reshape(3, 4), P[12:16], P[16:20], P[20:24]; c = np.maximum(wb[:, :3] @ x, 0); l = c @ Y; u = np.clip(l / cc[0], 0, 1); w = 1 - u * u * (3 - 2 * u)
    e = np.log2(np.maximum(l + (c - l) * cc[1], 1e-7) / .18); c = .18 * (2 ** (e * cc[2]) * wb[:, 3] * w + 2 ** (e * cc[3]) * (1 - w)); a = M1 @ c; hi, lo = a.max(), a.min(); s = (max(hi, 1e-10) - max(lo, 1e-10)) / max(hi, 1e-2)
    yc = (a.sum() + 1.75 * np.sqrt(max(0, a[2] * (a[2] - a[1]) + a[1] * (a[1] - a[0]) + a[0] * (a[0] - a[2])))) / 3; sx = (s - .4) * 5; k = max(1 - abs(sx / 2), 0); g = .025 * (1 + np.sign(sx) * (1 - k * k)); a = a * (1 + (g if yc <= .16 / 3 else 0 if yc >= .16 else g * (.08 / yc - .5)))
    f = np.log2(np.maximum(MF @ a, 1e-10)) * .30103; st = .88 * (f + f1[0]); tc = np.where(f <= f0[2], f0[0] / (1 + np.exp(f0[1] * (f - f0[2]))), st); hc = np.where(f >= f0[3], 1.04 - f1[1] / (1 + np.exp(f1[2] * (f - f0[3]))), st)
    t = np.clip((f - f0[2]) * f1[3], 0, 1); t = 1 - t if f0[3] < f0[2] else t; return np.maximum(M2 @ np.maximum(tc + (hc - tc) * t * t * (3 - 2 * t), 0), 0)


C = [[b * r, b * g, b * k] for b in (12, 30, 60, 100, 140, 180, 215) for r, g, k in ((1, 1, 1), (.8, .93, 1), (1, .95, .85), (.45, .65, 1), (1, .75, .35), (1, .72, .62), (1, .6, .45))] + [[230, 120, 70], [180, 70, 40], [250, 235, 200], [30, 12, 5], [12, 25, 60], [240, 170, 0], [240, 200, 40]]
R = [[b, b * g, b * k] for b in (120, 170, 216, 240, 252) for g, k in ((.55, .45), (.4, .35), (.32, .25), (.42, .1))]      # 夕陽照到的橘紅色，只在太陽 10 度以下驗
bad = 0
with tempfile.TemporaryDirectory() as d:
    c = pathlib.Path(d) / "t.cpp"; c.write_text(SRC, encoding="utf-8"); subprocess.check_call(["g++", "-std=c++20", "-O1", "-I", str(UE / "Public"), str(c), str(UE / "Private/Core/AzrTrueSun.cpp"), "-o", d + "/t"])
    for el in (40, 24, 14, 9, 5.5, 4, 2.8, 2, 1, 0, -2, -5):
        P = np.array([float(x) for x in subprocess.check_output([d + "/t", str(el)], text=True).split()]); G = {"__file__": str(HERE / "night_tone_fit.py")}; sys.argv = ["x", str(el)]; exec(fit.replace("EL = -29.4", "EL = float(sys.argv[1])").replace("@EL@", str(el)) .replace("-29.4)", "%s)" % el), G)
        ref = fit[fit.index("def screen("):].replace("RGB_AP1 @ x;", "np.maximum(WB @ x, 0);").replace("con(MID * CON) * w", "con(MID * CON) * GN * w"); assert "GN" in ref and "WB" in ref; G["WB"] = P[:12].reshape(3, 4)[:, :3]; G["GN"] = P[[3, 7, 11]]; exec(ref, G); E, D = [], []
        for want in np.array((R if el < 10 else []) + C, float):
            t = np.maximum(G["lin"](want), 2e-4); q = np.maximum(A0 @ t, 0); x = np.maximum(B0 @ (q * 2 ** np.interp(np.log2(np.maximum(q, 1e-6)), -9 + np.arange(8) * 9 / 7, P[24:32])), 1e-5)
            for _ in range(3): x = np.clip(x * np.clip(t / np.maximum(shader(P, x), 2e-4), 1 / 3, 3) ** .65, .02 * x.max() + 1e-6, 40)
            h = .02 * x.max(); y = shader(P, x); Ji = np.linalg.inv(np.stack([(shader(P, x + h * np.eye(3)[k]) - y) / h for k in range(3)], 1) + 1e-5 * np.eye(3))
            e_ = np.abs(np.sqrt(np.maximum(y, 0)) - np.sqrt(t)).max()
            for _ in range(2):      # 誤差變小才收（同 .usf）
                x2 = np.clip(x + np.clip(Ji @ (t - y), -.6 * x.max(), .6 * x.max()), 1e-6, 40); y2 = shader(P, x2); e2 = np.abs(np.sqrt(np.maximum(y2, 0)) - np.sqrt(t)).max()
                if e2 < e_: x, y, e_ = x2, y2, e2
            E.append(np.abs(G["screen"](x) - want).max()); D.append(np.abs(G["enc"](shader(P, x)) - G["screen"](x)).max())
        bad |= max(E[:-2]) > 7 or E[-2] > 40 or max(D) > 1; print("太陽 %5.1f 度：最大 %.1f、中位 %.1f、飽和黃 %.1f、純黃 %.1f；著色器和引擎算式差 %.2f；中性灰的白平衡 %s" % (el, max(E[:-2]), np.median(E), E[-2], E[-1], max(D), (P[:12].reshape(3, 4)[:, :3].sum(1)).round(3).tolist()))
sys.exit(int(bad))
