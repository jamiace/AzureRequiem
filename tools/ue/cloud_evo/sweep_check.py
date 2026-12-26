# -*- coding: utf-8 -*-
"""分批更新的接縫檢查（一條線上的小模型，不是真的貼圖）。
做法：兩份雲形 A、B，一條更新線沿著 87.1 km 一圈慢慢掃；掃到的地方只改「當下完全沒在用」的那一份，兩份的比重隨位置連續變化。
這裡照顯示卡的讀法（線性、含縮小層）讀出來，和「每格整片重算」比，並單獨看更新線附近。DEAD＝更新線前後留多寬不混（一圈的幾成），要蓋過縮小層的一格。"""
import numpy as np
N, L, T, VOX = 2048, 87100., 10., 42.53; rng = np.random.default_rng(3); c, r, v = rng.uniform(0, L, 90), rng.uniform(150, 900, 90), rng.uniform(-2, 3, 90); x = (np.arange(N) + .5) * VOX


def S(x, t):      # 90 朵雲各自走、慢慢變小：離雲面多遠
    d = (x[..., None] - c - v * np.asarray(t)[..., None] + L / 2) % L - L / 2; return np.clip((r * (1 - .1 * np.sin(np.asarray(t)[..., None] / 200 + c)) - abs(d)).max(-1), -384, 256)


def read(a, u, l):      # 線性讀第 l 級縮小層
    a = a.reshape(-1, 2 ** l).mean(1); n = len(a); p = u * n - .5; i = np.floor(p).astype(int); f = p - i; return a[i % n] * (1 - f) + a[(i + 1) % n] * f


def test(DEAD, l, t):
    u0 = x / L; u = np.linspace(0, 1, 40000, endpoint=False) + 1e-6
    ph = lambda u: t / (2 * T) - u      # 每一份 2T 秒重寫一次，兩份差半圈
    A = S(x, 2 * T * (np.floor(ph(u0)) + u0) + T); B = S(x, 2 * T * (np.floor(ph(u0) + .5) + u0))      # A、B 各存那一格「上次更新時預先算好的未來時刻」
    f = ph(u) % 1; tri = np.clip((.5 - abs(f - .5)) * 2 * (1 + 2 * DEAD) - DEAD, 0, 1); I = read(A, u, l) * tri + read(B, u, l) * (1 - tri); E = read(S(x, np.full(N, t)), u, l); e = abs(I - E); near = np.minimum(f, 1 - f) < .02; near |= abs(f - .5) < .02; j = abs(np.diff(I - E))
    return e.mean(), e.max(), e[near].max(), j.max()


for DEAD in (0., .06):
    for l in (0, 2, 4):
        q = np.array([test(DEAD, l, t) for t in np.linspace(3000, 3020, 60)]); print(f"留空 {DEAD:.2f} 縮小層 {l}：和每格重算差 平均 {q[:, 0].mean():.2f} m、最大 {q[:, 1].max():.1f} m；更新線旁最大 {q[:, 2].max():.1f} m；相鄰兩點（2 m）差值跳動最大 {q[:, 3].max():.2f} m")
