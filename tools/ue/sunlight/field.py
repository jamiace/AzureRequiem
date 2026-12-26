# -*- coding: utf-8 -*-
"""試光用的雲：一片固定在世界座標的立體雲（只拿來試光，不是要交的雲形）。
用法：python3 field.py <輸出 .u8> [cu|deck|both]；32 km 見方可重複、每格 31.25 m、160 層（5 km）。值 0～255＝雲量"""
import sys, numpy as np
from numba import njit, prange
from scipy import ndimage as nd, fft as sf
SRC = "/mnt/project-files/Azure_Requiem/ue_cloud_out/散布積雲群與雲海/shape_%s.npy"
N, NZ, DX = 1024, 160, 31.25


@njit(parallel=True, fastmath=True)
def stamp(F, S, cx, cy, base, m, ang):
    nz, ny, nx = S.shape; r = .5 * nx * m / DX; ca, sa = np.cos(ang), np.sin(ang)
    for z in prange(F.shape[0]):
        q = ((z + .5) * DX - base) / m
        if q < 0 or q > nz - 1.001: continue
        k = int(q); fz = q - k
        for y in range(int(cy - r * 1.42), int(cy + r * 1.42) + 1):
            for x in range(int(cx - r * 1.42), int(cx + r * 1.42) + 1):
                a, b = (x - cx) * DX / m, (y - cy) * DX / m; u = a * ca + b * sa + nx * .5; v = -a * sa + b * ca + ny * .5
                if u < 0 or v < 0 or u >= nx - 1.001 or v >= ny - 1.001: continue
                i, j = int(u), int(v); fx, fy = u - i, v - j; s = 0.
                for c in range(8):
                    w = (fx if c & 1 else 1 - fx) * (fy if c & 2 else 1 - fy) * (fz if c & 4 else 1 - fz); s += w * S[k + (c >> 2), j + (c >> 1 & 1), i + (c & 1)]
                t = F[z, y % F.shape[1], x % F.shape[2]]; F[z, y % F.shape[1], x % F.shape[2]] = max(t, s)


def noise2(r, km, p=1.0):
    f = np.hypot(*np.meshgrid(sf.fftfreq(N, DX / 1000), sf.fftfreq(N, DX / 1000))); A = np.exp(-(f * km) ** 2) if p == 1 else 1 / (1 + (f * km) ** p); A[0, 0] = 0
    a = sf.ifft2(sf.fft2(r.standard_normal((N, N))) * A).real; return a / a.std()


def main(out, kind):
    r = np.random.default_rng(7); F = np.zeros((NZ, N, N), "f4")
    if kind in ("cu", "both"):
        names = ["wide", "row", "twin", "tower", "small", "rag"]; big = [nd.gaussian_filter(np.load(SRC % n).astype("f4")[:, ::2, ::2][::2], .5) for n in names]; big = [b[6:] for b in big]      # 每格 2 倍；雲底對齊
        band = noise2(r, 5.) + .5 * noise2(r, 1.6); L = []
        for _ in range(6000):
            x, y = r.uniform(0, N, 2); b = band[int(y), int(x)]
            if b < -.1 or len(L) > 520: continue
            w = min(5200., 900 * r.random() ** -.75) * (0.55 + .45 * min(b, 1.8))
            if any(np.hypot((x - a + N / 2) % N - N / 2, (y - c + N / 2) % N - N / 2) * DX < .36 * (w + q) for a, c, q in L): continue
            L.append((x, y, w)); k = 5 if w < 600 and r.random() < .5 else 4 if w < 900 else r.integers(0, 4); S = big[k]; stamp(F, S, x, y, 1150 + r.normal() * 25, w / S.shape[2], r.uniform(0, 6.28))
        print("積雲", len(L), "朵")
    if kind in ("deck", "both"):
        h = .8 * noise2(r, 3.) + .55 * noise2(r, .8) + .35 * noise2(r, .28); t = np.clip(h + (.35 if kind == "deck" else -.35), 0, 2.2) * 210; z = ((np.arange(NZ) + .5) * DX)[:, None, None]; b0 = 3450 - .30 * t + 25 * noise2(r, 1.2); F = np.maximum(F, (np.clip((z - b0) / 60 + .5, 0, 1) * np.clip((b0 + t - z) / 60 + .5, 0, 1) * np.clip(t / 60, 0, 1)).astype("f4"))
    print("雲蓋住的面積", float((F.max(0) > .3).mean())); np.clip(np.round(F * 255), 0, 255).astype("u1").tofile(out)


if __name__ == "__main__": main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "cu")
