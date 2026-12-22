#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
多重散射擬合：網頁版 8 階 → UE 體積雲 3 項（octave 0＋最多 2 階額外）。

  用法：python -I tools/ue/cloud_ms_fit.py      （需要 numpy；不寫任何檔案）

  網頁（takram three-clouds 0.7.6 clouds.frag approximateMultipleScattering，MULTI_SCATTERING_OCTAVES＝8，
        VolumetricSky.ts PERF_BASE 'clouds.multiScatteringOctaves': 8）：
      S_web(τ) = Σ_{i=0..7} 0.5^i · exp(−τ · 0.5^i) · phase(g · 0.5^i)
  UE（Volumetric Advanced Material Output：MultiScatteringContribution C、Occlusion O、Eccentricity E，八度數 2）：
      S_ue(τ)  = Σ_{k} C^k · exp(−τ · O^k) · phase(g · E^k)
    k 的寫法 Epic 文件只說「每一階的貢獻／遮蔽／相位衰減」，沒有公式。這裡兩種都算：
      A：k = 0, 1, 2（每階再乘一次，Wrenninge 2013 的寫法；採用這個）
      B：k = 0, 1, 3（每階把係數平方：若 UE 引擎原始碼是 factor *= factor）
  τ＝往太陽的光學深度。擬合範圍 5～40（雲的內部；τ<5 時 octave 0 佔大部分，兩邊幾乎相同）；相位項不擬合（E 直接用網頁的 0.5）。
  準則：相對誤差的最大值最小（minimax），也印 RMS 最小的解。
"""
import numpy as np

TAU = np.geomspace(5.0, 40.0, 400)
WEB = sum(0.5 ** i * np.exp(-TAU * 0.5 ** i) for i in range(8))


def ue(c, o, ks):
    return sum(c ** k * np.exp(-TAU * o ** k) for k in ks)


def fit(ks, minimax):
    best = None
    for c in np.arange(0.20, 0.80, 0.002):
        for o in np.arange(0.05, 0.60, 0.002):
            r = ue(c, o, ks) / WEB - 1.0
            e = np.abs(r).max() if minimax else np.sqrt(np.mean(r * r))
            if best is None or e < best[0]:
                best = (e, c, o)
    _, c, o = best
    r = ue(c, o, ks) / WEB - 1.0
    return c, o, np.abs(r).max(), np.sqrt(np.mean(r * r))


def main():
    for name, ks in (("A（k=0,1,2，採用）", (0, 1, 2)), ("B（k=0,1,3）", (0, 1, 3))):
        for crit, mm in (("最大誤差最小", True), ("RMS 最小", False)):
            c, o, mx, rms = fit(ks, mm)
            print("%s %s：貢獻 C=%.3f、遮蔽 O=%.3f → 最大相對誤差 %.1f%%、RMS %.1f%%" % (name, crit, c, o, mx * 100, rms * 100))
    c, o = 0.38, 0.204
    r = ue(c, o, (0, 1, 2)) / WEB - 1.0
    print("採用值 C=0.38、O=0.204（A）：最大相對誤差 %.1f%%、RMS %.1f%%；τ=5/10/20/40 時 UE÷網頁 = %s"
          % (np.abs(r).max() * 100, np.sqrt(np.mean(r * r)) * 100,
             " / ".join("%.3f" % (ue(c, o, (0, 1, 2))[np.argmin(abs(TAU - t))] / WEB[np.argmin(abs(TAU - t))]) for t in (5, 10, 20, 40))))
    r = ue(0.5, 0.5, (0, 1, 2)) / WEB - 1.0
    print("對照：直接用網頁的 0.5／0.5（只有 3 項）：τ=40 時 UE÷網頁 = %.3f（深處少掉大部分多重散射，雲心會太暗）" % (r[-1] + 1.0))


if __name__ == "__main__":
    main()
