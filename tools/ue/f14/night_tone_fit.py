#!/usr/bin/env python3
"""夜裡機身換色：AzrAircraft.ush AzrAir_NightTone 最後兩個矩陣從這裡來。
「想要的螢幕顏色」→ 矩陣 A → AzrTone_Inv（AzrToneCore.h 的表）→ 矩陣 B → 場景顏色，再用照抄引擎的調色（下面 screen()：PostProcessCombineLUTs.usf ColorCorrectAll、TonemapCommon.ush FilmToneMap 和修藍，太陽 −29.4 度的設定）算回螢幕，讓差最小。
沒算：暈光、局部曝光、ExpandGamut（夜裡暗，影響不到 1%）、ACES 的紅色修正。
用法：python3 -I tools/ue/f14/night_tone_fit.py          核對著色器裡現在的矩陣（藍色系差超過 6／255 就失敗）
      python3 -I tools/ue/f14/night_tone_fit.py fit      重新擬合（約 1 分鐘，要 scipy），印出 A、B"""
import pathlib, re, subprocess, sys, tempfile
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[3]
SRC = r'''
#include <cstdio>
#include "Core/AzrToneCore.h"
int main() { const auto g = azrw::TrueSunShadowSoft(-29.4); const auto T = azrw::MakeToneTable(-29.4); std::printf("%.9g %.9g %.9g %.9g %.9g %.9g", g.contrast, g.shadowsMax, g.filmToe, g.filmShoulder, g.mid, g.saturation); for (double v : T.i) std::printf(" %.9g", v); }
'''
with tempfile.TemporaryDirectory() as d:
    c = pathlib.Path(d) / "t.cpp"; c.write_text(SRC)
    subprocess.check_call(["g++", "-std=c++20", "-O1", "-I", str(ROOT / "ue/Source/AzrWeather/Public"), str(c), str(ROOT / "ue/Source/AzrWeather/Private/Core/AzrTrueSun.cpp"), "-o", d + "/t"])
    v = [float(x) for x in subprocess.check_output([d + "/t"], text=True).split()]
CON, SMAX, TOE, SHO, MID, SAT = v[:6]; TAB = np.array(v[6:]); TX = -9 + np.arange(8) * 9 / 7

RGB_AP1 = np.array([[.6130973, .3395229, .0473793], [.0701942, .9163556, .0134526], [.0206156, .1095698, .8698151]])
AP1_AP0 = np.array([[.6954522, .1406787, .1638691], [.0447946, .8596711, .0955343], [-.0055259, .0040252, 1.0015007]])
BLUE = np.array([[.9404372683, -.0183068787, .0778696104], [.0083786969, .8286599939, .1629613092], [.0005471261, -.0008833746, 1.0003362486]])
UNBLUE = np.array([[1.06318, .0233956, -.0865726], [-.0106337, 1.20632, -.19569], [-.000590887, .00105248, .999538]])
AP0_AP1 = np.linalg.inv(AP1_AP0); AP1_RGB = np.linalg.inv(RGB_AP1); LUM = np.array([.2722287, .6740818, .0536895]); BC = .6      # BlueCorrection 引擎預設 .6
lin = lambda x: np.where(x / 255 <= .04045, x / 255 / 12.92, ((x / 255 + .055) / 1.055) ** 2.4)
enc = lambda x: 255 * np.where(x <= .0031308, x * 12.92, 1.055 * np.maximum(x, 1e-9) ** (1 / 2.4) - .055)
desat = lambda c, k: LUM @ c + (c - LUM @ c) * k
inv = lambda q: q * 2 ** np.interp(np.log2(np.maximum(q, 1e-6)), TX, TAB)


def film(x):
    slope, white = .88, .04; ts = 1 - TOE; hs = 1 + white - SHO; bt = .18 / ts - 1; tm = np.log10(.18) - .5 * np.log((1 + bt) / (1 - bt)) * (ts / slope); sm = (1 - TOE) / slope - tm; hm = SHO / slope - sm
    g = np.log10(np.maximum(x, 1e-10)); st = slope * (g + sm); tc = np.where(g < tm, 2 * ts / (1 + np.exp(-2 * slope / ts * (g - tm))), st); hc = np.where(g > hm, 1 + white - 2 * hs / (1 + np.exp(2 * slope / hs * (g - hm))), st)
    t = np.clip((g - tm) / (hm - tm), 0, 1); t = 1 - t if hm < tm else t; t = (3 - 2 * t) * t * t; return np.maximum(0, tc + (hc - tc) * t)


def screen(x):
    """場景顏色（曝光後）→ 螢幕 0～255"""
    c = RGB_AP1 @ x; t = np.clip(LUM @ c / SMAX, 0, 1); w = 1 - t * t * (3 - 2 * t); c = np.maximum(0, desat(c, SAT)); con = lambda k: .18 * (c / .18) ** k; c = con(MID * CON) * w + con(MID) * (1 - w)
    a = AP1_AP0 @ ((1 - BC) * c + BC * AP0_AP1 @ BLUE @ AP1_AP0 @ c); hi, lo = a.max(), a.min(); s = (max(hi, 1e-10) - max(lo, 1e-10)) / max(hi, 1e-2)
    yc = (a.sum() + 1.75 * np.sqrt(max(0, a[2] * (a[2] - a[1]) + a[1] * (a[1] - a[0]) + a[0] * (a[0] - a[2])))) / 3; sx = (s - .4) / .2; k = max(1 - abs(sx / 2), 0); g = .05 * (1 + np.sign(sx) * (1 - k * k)) / 2      # RRT 的 glow
    a = a * (1 + (g if yc <= .16 / 3 else 0 if yc >= .16 else g * (.08 / yc - .5))); f = np.maximum(desat(film(np.maximum(desat(AP0_AP1 @ a, .96), 0)), .93), 0)
    return enc(np.maximum(AP1_RGB @ ((1 - BC) * f + BC * AP0_AP1 @ UNBLUE @ AP1_AP0 @ f), 0))


def got(A, B, d): return screen(np.maximum(B @ inv(np.maximum(A @ lin(d), 0)), 0))


if sys.argv[1:] == ["fit"]:
    from scipy.optimize import least_squares
    T, W = [], []
    for b in (6, 12, 25, 50, 85, 130, 190):
        for g in (.5, .55, .6):
            for r in (.2, .3, .4): T.append([b * r, b * g, b]); W.append(3 if b == 85 else 1)      # 85＝機背、機翼的藍
        T += [[b, b, b], [b, b * .85, b * .35]]; W += [1, .35]      # 灰白、塗裝的黃：夜裡面積小
    T = np.array(T, float); P = np.concatenate([np.array([[.61972, .30649, .07379], [.0542, .84161, .1042], [.00669, .06856, .92475]]).ravel(), np.array([[2.05, -1.0, -.09], [-.18, 1.35, -.15], [-.04, -.19, 1.23]]).ravel()])
    res = lambda p: np.concatenate([w * (got(p[:9].reshape(3, 3), p[9:].reshape(3, 3), d) - d) / (4 + d.mean() * .25) for w, d in zip(W, T)] + [.02 * (p - P)])
    p = least_squares(res, P, max_nfev=60).x; print("A", p[:9].round(5).tolist(), "\nB", p[9:].round(5).tolist()); sys.exit()

F = re.search(r"float3 AzrAir_NightTone\(.*?\n}", (ROOT / "ue/Shaders/AzrAircraft.ush").read_text(encoding="utf-8"), re.S).group(0)
A, B = (np.array([[float(x) for x in m] for m in re.findall(r"dot\(%s, float3\((-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\)\)" % n, F)]) for n in "tx")
bad = 0
for d in ([4, 7, 13], [9, 22, 53], [12, 30, 65], [21, 42, 85], [20, 38, 78], [25, 46, 91], [30, 57, 85], [70, 110, 190], [60, 60, 60], [150, 130, 50]):
    o = got(A, B, np.array(d, float)); e = np.abs(o - d).max(); blue = d[2] > d[0] * 1.5; bad += blue and e > 6; print(f"想要 {d} → 螢幕 {o.round(0).astype(int).tolist()}，最多差 {e:.0f}{'' if blue else '（不判）'}")
sys.exit(1 if bad else 0)
