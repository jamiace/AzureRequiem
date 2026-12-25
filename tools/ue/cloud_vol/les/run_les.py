# -*- coding: utf-8 -*-
"""固定立體雲的雲形來源：用大氣流體模擬（../../cloud_les.py）算一塊積雲／層積雲頂，存多個時刻。
每塊 10.9 km、一格 42.5 × 42.5 × 40 m，水平可無縫重複。先粗算讓雲長出來，再加細一倍繼續算。
用法：NUMBA_NUM_THREADS=1 python3 run_les.py <輸出資料夾> <A|B|D|E|F|G|H> <粗算分鐘> <細算分鐘> [亂數]
存的是「比飽和多出多少水」（g/kg，正＝雲、負＝還差多少），不是只有雲水，拼接時才知道雲外離成雲多遠。數值【提案】"""
import sys, os
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..")); ARGV, sys.argv = sys.argv, sys.argv[:1]
import cloud_les as L

L.fft.rfft2 = (lambda f: lambda a, **k: f(a, **{**k, "workers": 1}))(L.fft.rfft2); L.fft.irfft2 = (lambda f: lambda a, **k: f(a, **{**k, "workers": 1}))(L.fft.irfft2)
# 高度、位溫（K）、總水量（g/kg）、海溫冷暖塊的波數與強弱
CASE = {
    "A": ([0, 600, 1950, 2300, 6000], [299, 299, 303.9, 311, 325], [15.6, 15.0, 9.6, 4.5, 1], 2.0, 1.1),    # 成群的濃積雲
    "B": ([0, 600, 1700, 2050, 6000], [299, 299, 302.9, 310, 325], [15.6, 15.0, 11.4, 5.0, 1], 2.6, 0.8),   # 潮濕、雲頂在逆溫下攤開成片
    "E": ([0, 600, 1750, 2700, 6000], [299, 299, 303.4, 310.5, 325], [15.6, 15.0, 9.2, 4.0, 1], 2.4, 1.2),   # 沒有硬蓋子、上層較乾：雲頂高低不一，不會攤成板
    "F": ([0, 600, 1500, 2500, 6000], [299, 299, 302.4, 310.0, 325], [15.6, 15.0, 10.2, 4.0, 1], 3.4, 1.0),   # 同上，矮一點、密一點
    "G": ([0, 600, 2300, 3300, 6000], [299, 299, 305.1, 312.0, 325], [15.6, 15.0, 8.6, 3.6, 1], 1.2, 1.9),   # 少數幾處很熱：長出 500～800 m 寬的大塔（一層 50 m，共 3.6 km 高）
    "H": ([0, 600, 2100, 3200, 6000], [299, 299, 304.4, 311.8, 325], [15.6, 15.0, 9.2, 3.8, 1], 1.9, 1.5),   # 同上，塔多一點
    "D": ([0, 600, 1350, 1700, 6000], [299, 299, 301.5, 309, 325], [15.6, 15.0, 11.6, 5.0, 1], 3.6, 0.7),   # 矮的小積雲
}


class Case(L.Les):
    def __init__(s, c, n, nz, dx, dz):
        super().__init__(n, nz, dx, dz); z, h, q, s.kh, s.ah = CASE[c]; s.h0, s.q0 = np.interp(s.z, z, h), np.interp(s.z, z, q) * 1e-3
        p, pp = np.empty(nz), 101500.0
        for k in range(nz):
            T = s.h0[k] * (pp / L.P0) ** (L.RD / L.CP); p[k] = pp * np.exp(-L.G * (dz / 2) / (L.RD * T)); pp *= np.exp(-L.G * dz / (L.RD * T))
        s.p, s.ex = p.astype("f4"), ((p / L.P0) ** (L.RD / L.CP)).astype("f4")

    def start(s, rng):
        super().start(rng); a = L.fft.rfft2(rng.normal(size=(s.n, s.n))); k = np.hypot(L.fft.fftfreq(s.n)[:, None], L.fft.rfftfreq(s.n)[None]) * s.n
        m = L.fft.irfft2(a * np.exp(-((k - s.kh) / 1.0) ** 2) * (k > 0), s=(s.n, s.n)); s.hot = np.clip(1 + s.ah * m / m.std(), 0.05, 3.5)


def excess(s):
    """總水量 － 飽和水量（以沒凝結時的溫度算），g/kg"""
    T = s.h * s.ex[:, None, None]; es = 611.2 * np.exp(17.67 * (T - 273.15) / (T - 29.65)); p = s.p[:, None, None]; return ((s.q - 0.622 * es / (p - 0.378 * es)) * 1e3).astype("f4")


if __name__ == "__main__":
    out, c, m1, m2 = ARGV[1], ARGV[2], float(ARGV[3]), float(ARGV[4]); seed = int(ARGV[5]) if len(ARGV) > 5 else 1226 + ord(c)
    dz = 50.0 if c in "GH" else 40.0; a = Case(c, 128, 36, 85.06, 2 * dz); a.start(np.random.default_rng(seed)); a.run(m1, c + " 粗")
    b = Case(c, 256, 72, 42.53, dz); b.refine(a); t = 0
    while t < m2:
        d = 9 if t == 0 else 7; ql = b.run(d, "%s 細 %d＋" % (c, t)); t += d; np.savez("%s/%s_%03d.tmp.npz" % (out, c, t), dz=dz, e=excess(b).astype("f2"), ql=(ql * 1e3).astype("f2")); os.replace("%s/%s_%03d.tmp.npz" % (out, c, t), "%s/%s_%03d.npz" % (out, c, t))
