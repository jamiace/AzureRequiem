#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
多重散射擬合：網頁版 8 階 → UE 體積雲 3 項（octave 0＋2 階額外）。

  用法：python3 -I tools/ue/cloud_ms_fit.py      （需要 numpy；不寫任何檔案，約 10 秒）

  網頁（takram three-clouds 0.7.6 clouds.frag approximateMultipleScattering，MULTI_SCATTERING_OCTAVES＝8，
        VolumetricSky.ts PERF_BASE 'clouds.multiScatteringOctaves': 8）：
      S_web(τ) = Σ_{i=0..7} 0.5^i · exp(−τ · 0.5^i) · phase(g · 0.5^i)
    網頁每一步的亮度＝日光 × S_web(τ_sun) × 散射係數，再乘「真的」消光算出的往鏡頭透射（只有一條）。
  UE（Volumetric Advanced Material Output：MultiScatteringContribution C、Occlusion O、Eccentricity E，八度數 2）：
      第 k 階：散射 × C^k、往太陽的消光 × O^k、相位 g × E^k（k＝0, 1, 2；Wrenninge 2013 的寫法）
    相位項不擬合（E 直接用網頁的 0.5；兩邊第 0、1、2 階的相位相同，網頁第 3～7 階接近各向同性）。

  【結論，ROG 2026-12-22 讀 UE 5.9 VolumetricCloud.usf】正確的是下面的「C：引擎實際算式」，A、B 只留作紀錄：
    C：往鏡頭的透射只有一條（TransmittanceToView 只在 ms＝0 更新，同 A），但是
       (1) 第 2 個額外階的倍率是 C³、O³，不是 C²、O²（SetupParticipatingMediaContext：每階乘完後倍率自己平方）；
       (2) 每一步的解析積分 (1 − e^(−σ_k·dt)) ÷ σ_k 用的是「那一階變小的消光」，步長的光學厚度 x＝σ·dt 越大，高階光越亮。
       x 用晴天典型值 1（消光最多 0.1/m、每步 24.4 m）；x→0 的擬合是 C 0.636、O 0.400。

  原本的兩個假設：
    A：UE 只把「往太陽」的消光 × O^k，往鏡頭的透射每一階都用真的消光（和網頁一樣只有一條）。
       → 每個取樣點的 S_ue(τ) = Σ_k C^k · exp(−τ · O^k) 直接和 S_web(τ) 比。
    B：UE 每一階另外有自己的「往鏡頭透射」，也用 消光 × O^k 算（若 ParticipatingMedia 的 TransmittanceToView 是每階一條）。
       → 不能只比一個取樣點，要比整條視線積分後的亮度：
          視線光學深度 t 處，往太陽的光學深度＝τ0 ＋ a·t（a＝0 側光、0.5、1 順著太陽看進去），
          網頁 R_web = ∫ S_web(τ0 + a t) e^{−t} dt；UE R_ue = Σ_k C^k ∫ e^{−O^k (τ0 + a t)} e^{−O^k t} dt（解析積分）。
          B 底下第 k 階往鏡頭也只衰減 O^k 倍，深處的高階光被放大，擬合出的 C 會小很多。

  擬合範圍：τ 0～40（含雲邊、薄雲 0～5）。加權：τ<5 權重 3、5～40 權重 1【提案】（薄雲與雲邊最常看到、也最容易看出差別）。
  準則：加權 RMS 相對誤差最小（預設）；另印「最大誤差最小」（薄雲 1.5 倍重）的一組；也印最大相對誤差（0～5、5～40 分開）。
  舊版（2026-12-22 第一版）只擬合 τ 5～40，得 C=0.38、O=0.204，這裡一起印出它在新範圍的誤差做對照。
"""
import numpy as np

OCT_WEB = 8


def s_web(tau):
    return sum(0.5 ** i * np.exp(-tau * 0.5 ** i) for i in range(OCT_WEB))


def s_ue(tau, c, o):
    """A：每個取樣點。c、o 可以是陣列（廣播）"""
    return sum(c ** k * np.exp(-tau * o ** k) for k in range(3))


# ---- 假設 A：取樣點
TAU = np.concatenate([np.linspace(0.0, 5.0, 201)[:-1], np.geomspace(5.0, 40.0, 300)])
W_TAU = np.where(TAU < 5.0, 3.0, 1.0)
WEB_A = s_web(TAU)

# ---- 假設 B：視線積分（解析式）
#   ∫0^∞ e^{−α(τ0 + a t)} e^{−β t} dt = e^{−α τ0} / (α a + β)
TAU0 = TAU
A_SLOPE = (0.0, 0.5, 1.0)


def r_web(tau0, a):
    return sum(0.5 ** i * np.exp(-0.5 ** i * tau0) / (0.5 ** i * a + 1.0) for i in range(OCT_WEB))


def r_ue(tau0, a, c, o, view_scaled):
    out = 0.0
    for k in range(3):
        ok = o ** k
        beta = ok if view_scaled else 1.0
        out = out + c ** k * np.exp(-ok * tau0) / (ok * a + beta)
    return out


C_GRID = np.arange(0.02, 1.0001, 0.002)
O_GRID = np.arange(0.02, 1.0001, 0.002)


def stats(rel, w):
    lo = TAU < 5.0
    return (np.sqrt(np.sum(w * rel * rel) / np.sum(w)), np.abs(rel[lo]).max(), np.abs(rel[~lo]).max())


def fit_a(minimax=False):
    best = None
    for c in C_GRID:
        ue = s_ue(TAU[None, :], c, O_GRID[:, None])
        rel = ue / WEB_A[None, :] - 1.0
        if minimax:
            e = np.abs(rel * np.where(TAU < 5.0, 1.0, 1.0 / 1.5)[None, :]).max(axis=1)      # 薄雲的最大誤差算 1.5 倍重
        else:
            e = np.sqrt(np.sum(W_TAU * rel * rel, axis=1) / W_TAU.sum())
        j = int(np.argmin(e))
        if best is None or e[j] < best[0]:
            best = (e[j], c, O_GRID[j])
    return best[1], best[2]


def rel_b(c, o, view_scaled):
    rels = []
    for a in A_SLOPE:
        rels.append(r_ue(TAU0, a, c, o, view_scaled) / r_web(TAU0, a) - 1.0)
    return rels


def fit_b(view_scaled):
    best = None
    webs = [r_web(TAU0, a) for a in A_SLOPE]
    for c in C_GRID:
        tot = 0.0
        for a, wb in zip(A_SLOPE, webs):
            ue = r_ue(TAU0[None, :], a, c, O_GRID[:, None], view_scaled)
            rel = ue / wb[None, :] - 1.0
            tot = tot + np.sum(W_TAU * rel * rel, axis=1)
        e = np.sqrt(tot / (W_TAU.sum() * len(A_SLOPE)))
        j = int(np.argmin(e))
        if best is None or e[j] < best[0]:
            best = (e[j], c, O_GRID[j])
    return best[1], best[2]


def report_a(name, c, o):
    rel = s_ue(TAU, c, o) / WEB_A - 1.0
    rms, mx_lo, mx_hi = stats(rel, W_TAU)
    pts = " / ".join("%.3f" % (s_ue(t, c, o) / s_web(t)) for t in (0.0, 1.0, 5.0, 10.0, 20.0, 40.0))
    print("  %s：C=%.3f、O=%.3f → 加權 RMS %.1f%%、最大誤差 τ0～5 %.1f%%、τ5～40 %.1f%%；UE÷網頁 τ=0/1/5/10/20/40：%s"
          % (name, c, o, rms * 100, mx_lo * 100, mx_hi * 100, pts))


def report_b(name, c, o, view_scaled):
    rels = rel_b(c, o, view_scaled)
    allr = np.concatenate(rels)
    w = np.concatenate([W_TAU] * len(A_SLOPE))
    rms = np.sqrt(np.sum(w * allr * allr) / w.sum())
    mx = max(np.abs(r).max() for r in rels)
    per = "、".join("a=%.1f 最大 %.1f%%" % (a, np.abs(r).max() * 100) for a, r in zip(A_SLOPE, rels))
    print("  %s：C=%.3f、O=%.3f → 加權 RMS %.1f%%、最大 %.1f%%（%s）" % (name, c, o, rms * 100, mx * 100, per))


# ---- C：引擎實際算式（x＝一步的光學厚度）
def s_engine(tau, c, o, x):
    f = lambda y: (1.0 - np.exp(-y)) / y
    return np.exp(-tau) + c * np.exp(-tau * o) * f(o * x) / f(x) + c ** 3 * np.exp(-tau * o ** 3) * f(o ** 3 * x) / f(x)


def fit_c(x):
    best = None
    for c in C_GRID:
        rel = s_engine(TAU[None, :], c, O_GRID[:, None], x) / WEB_A[None, :] - 1.0
        e = np.sqrt(np.sum(W_TAU * rel * rel, axis=1) / W_TAU.sum())
        j = int(np.argmin(e))
        if best is None or e[j] < best[0]:
            best = (e[j], c, O_GRID[j])
    return best


def main():
    print("== C 引擎實際算式（UE 5.9 原始碼）")
    for x in (1e-3, 0.5, 1.0, 2.0, 5.0):
        e, c, o = fit_c(x)
        print("  每步光學厚度 %.3g：C=%.3f、O=%.3f → 加權 RMS %.1f%%" % (x, c, o, e * 100))
    for name, c, o in (("0.46／0.244", 0.46, 0.244), ("0.6／0.204", 0.6, 0.204), ("0.38／0.204", 0.38, 0.204)):
        rel = s_engine(TAU, c, o, 1.0) / WEB_A - 1.0
        print("  對照 %s（x＝1）：加權 RMS %.1f%%" % (name, np.sqrt(np.sum(W_TAU * rel * rel) / W_TAU.sum()) * 100))
    print("== 假設 A（往鏡頭透射只有一條，和網頁相同）：比每個取樣點的 S(τ)，τ 0～40")
    ca, oa = fit_a()
    report_a("A 新擬合（τ 0～40、薄雲加權 RMS 最小）【提案，預設】", ca, oa)
    cm, om = fit_a(True)
    report_a("A 新擬合（τ 0～40、最大誤差最小，薄雲 1.5 倍重）", cm, om)
    report_a("A 舊值（只擬合 τ 5～40）", 0.38, 0.204)
    report_a("A 對照：ROG 看圖選過的 0.6", 0.6, 0.204)
    report_a("A 對照：直接用網頁的 0.5／0.5", 0.5, 0.5)
    print("== 假設 A 的視線積分檢查（同一組值，不另外擬合）")
    report_b("A 新擬合", ca, oa, False)
    report_b("A 舊值", 0.38, 0.204, False)
    print("== 假設 B（每階另有往鏡頭透射，也 × O^k）：比視線積分後的亮度")
    cb, ob = fit_b(True)
    report_b("B 擬合", cb, ob, True)
    report_b("B 底下用 A 新擬合的值", ca, oa, True)
    report_b("B 底下用舊值", 0.38, 0.204, True)


if __name__ == "__main__":
    main()
