#!/usr/bin/env python3
"""核對 AzrToneCore.h 的調色曲線：同一格夜裡 F-14（20:12），機身材質自己發光 ×1 和 ×4 各拍一張，算的和 Unreal 畫面量到的比。
用法：python3 -I tools/ue/f14/tone_check.py（要有 g++）。差 25% 以內算過（最差的是右平尾 ×1，算的少 25%）；機背是凹凸最多的一塊，平均後不是單一亮度，只列出來不判。"""
import pathlib, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[3]
SRC = r'''
#include <cstdio>
#include "Core/AzrToneCore.h"
int main() { const auto g = azrw::TrueSunShadowSoft(-29.4); double x; while (std::scanf("%lf", &x) == 1) { const double l = azrw::ToneFwd(x, g); std::printf("%.2f\n", 255 * (l <= .0031308 ? l * 12.92 : 1.055 * std::pow(l, 1 / 2.4) - .055)); } }
'''
CASES = [("左翼", .01712, 13.5, 47.4), ("左平尾", .01617, 11.4, 44.4), ("右平尾", .01946, 17.8, 59.4), ("機背", .01278, 5.8, 32.4)]      # 場景亮度（綠）、×1 和 ×4 時畫面的綠（0～255），2026-12-27 量

with tempfile.TemporaryDirectory() as d:
    c = pathlib.Path(d) / "t.cpp"; c.write_text(SRC); subprocess.check_call(["g++", "-std=c++20", "-O1", "-I", str(ROOT / "ue/Source/AzrWeather/Public"), str(c), str(ROOT / "ue/Source/AzrWeather/Private/Core/AzrTrueSun.cpp"), "-o", d + "/t"])
    o = [float(v) for v in subprocess.run([d + "/t"], input=" ".join(f"{x} {4 * x}" for _, x, _, _ in CASES), capture_output=True, text=True, check=True).stdout.split()]
bad = 0
for i, (n, _, a, b) in enumerate(CASES):
    r = (o[2 * i] / a, o[2 * i + 1] / b); bad += n != "機背" and any(abs(v - 1) > .26 for v in r); print(f"{n}：×1 算 {o[2*i]:.1f} 量 {a}（{r[0]:.2f}）；×4 算 {o[2*i+1]:.1f} 量 {b}（{r[1]:.2f}）")
sys.exit(1 if bad else 0)
