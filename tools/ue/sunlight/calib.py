# -*- coding: utf-8 -*-
"""校準：引擎做得到的公式（三階多重散射）對逐顆光子追蹤。十五個場面（正午 65 度到日落 5 度 × 朝太陽、側、背；低空與 3,300 m）一起對，只求一組參數。esc 就是 AzrSunLight.ush 的 AZR_SL_ESC。
用法：python3 calib.py <雲 .u8> make|fit|check"""
import sys, os, numpy as np, light as L
from scipy.optimize import least_squares
from scipy.ndimage import uniform_filter
S = [(24.6, 262., 10., 122.), (24.6, 172., 10., 122.), (24.6, 82., 10., 122.), (5., 262., 10., 122.), (5., 172., 10., 122.), (5., 82., 10., 122.), (24.6, 262., -14., 3300.), (24.6, 82., -14., 3300.), (5., 82., -10., 3300.),
     (65., 0., -14., 2896.), (65., 262., -40., 2896.), (65., 82., -14., 2896.), (65., 0., 10., 122.), (45., 82., -25., 3300.), (45., 262., 8., 122.)]
W, H = 128, 72; CACHE = L.TMP + "/pt_%s.npz" % os.path.basename(os.path.normpath(sys.argv[1] if len(sys.argv) > 1 else ""))
KEYS = ["C", "O", "E", "g1", "g2", "blend", "scale", "esc"]; LO = [.05, .02, .02, .3, -.6, 0, .2, 0]; HI = [1, .9, 1, .92, .3, .9, 40, .97]


def shot(vol, s, P=None, mode="ue", spp=64, w=W, h=H):
    el, yaw, pit, z = s; fw = L.vec(yaw, pit); a = np.radians(yaw); rt = np.array([np.cos(a), -np.sin(a), 0]); up = np.cross(rt, fw); tx = np.tan(np.radians(31))
    one = np.ones((64, 128, 3)); one[:, :, 1:] = 1; k6 = np.zeros((6, 3)); k6[0, 0] = k6[1, 1] = k6[2, 2] = 1      # 日光 1；天空三色分別只亮上、下、朝太陽一面：純看雲，不混大氣
    return L.cloud(vol, (0, 0, z), (rt * tx, up * tx * h / w, fw), w, h, L.vec(262., el), (0, 0, 1), 1., 0., k6, one, {**L.SET, "far": 45., "at": (14000, 9000), **(P or {})}, mode, spp)


def avg(a): return uniform_filter(a, (5, 5, 0))[2::4, 2::4]


if __name__ == "__main__":
    vol = sys.argv[1]
    if sys.argv[2] == "make": np.savez(CACHE, *[shot(vol, s, mode="pt", spp=int(sys.argv[3])) for s in S]); sys.exit()
    z = np.load(CACHE); R = [z[f"arr_{i}"] for i in range(len(S))]
    def cmp(P):
        o = []
        for s, r in zip(S, R): u = avg(shot(vol, s, P)); q = avg(r); m = (q[..., 3] < .3) & (u[..., 3] < .3); o.append((u[m] / (1 - u[m][:, 3:4]), q[m] / (1 - q[m][:, 3:4])))
        return o
    lg = lambda v: np.log(v + .006)
    ELS = sorted({q[0] for q in S})
    def bias(o): return {e: np.exp(-np.mean(np.concatenate([lg(a[:, 0]) - lg(b[:, 0]) for q, (a, b) in zip(S, o) if q[0] == e]))) for e in ELS}      # 每個太陽高度各差幾倍：SUNK 的來源
    def f(x):
        o = cmp({**dict(zip(KEYS, x)), "sunk": 0}); k = bias(o); return np.concatenate([(lg(a[:, 0] * k[q[0]]) - lg(b[:, 0])) * np.sqrt((b[:, 0] / .08 + .3) / len(a)) for q, (a, b) in zip(S, o)])
    x = [L.SET[k] for k in KEYS]
    if sys.argv[2] == "fit":
        x = least_squares(f, x, bounds=(LO, HI), diff_step=.04, verbose=0, max_nfev=int(sys.argv[3]) if len(sys.argv) > 3 else 12, x_scale=[.3, .2, .3, .1, .2, .3, 2, .3]).x; print({k: round(float(v), 3) for k, v in zip(KEYS, x)})
    print("每個太陽高度要乘幾倍", {k: round(float(v), 3) for k, v in bias(cmp({**dict(zip(KEYS, x)), 'sunk': 0})).items()})
    for s, (a, b) in zip(S, cmp(dict(zip(KEYS, x)))):
        u, v = a[:, 0], b[:, 0]; print("太陽 %4.1f 朝 %3.0f 高 %4.0f m：日光 引擎÷標準 %.2f、平均差 %.0f%%、相關 %.2f；亮 %.3f／%.3f 暗 %.3f／%.3f" % (s[0], s[1], s[3], np.median((u + .006) / (v + .006)), 100 * (np.exp(np.mean(abs(lg(u) - lg(v)))) - 1), np.corrcoef(lg(u), lg(v))[0, 1], np.percentile(u, 90), np.percentile(v, 90), np.percentile(u, 10), np.percentile(v, 10)), "｜天光 上 下 朝太陽 引擎／標準", " ".join("%.2f／%.2f(相關%.2f)" % (a[:, 4 + i].mean(), b[:, 4 + i].mean(), np.corrcoef(a[:, 4 + i], b[:, 4 + i])[0, 1]) for i in range(3)))
