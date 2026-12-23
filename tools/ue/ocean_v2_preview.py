#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
新海面 OceanV2 的「CPU 草圖」：不開 UE，用烘焙工具同一份浪（tools/ue/ocean_v2_bake.py，第 0 格）畫一張很簡化的海面，
只用來看「整體」：浪的大小層次、有沒有格子狀重複、近處有沒有指紋細紋、離岸轉藍的範圍、白浪與碎浪的分布。
光照是極簡模型（天空漸層＋GGX 太陽高光＋Schlick 菲涅耳＋水色＋薄霧），不是 UE 的 Single Layer Water，不能拿來判斷 UE 的顏色與亮度。

  用法（repo 根目錄；需要 numpy、Pillow）：
    python3 -I tools/ue/ocean_v2_preview.py <輸出資料夾> [--weather clear|storm] [--alt-ft 1000] [--pitch -12] [--w 960]
  輸出：<輸出資料夾>/ocean_v2_<天氣>_<高度>ft_<俯角>.png（不進 repo）
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ocean_v2_bake as B   # noqa: E402

# AzrGroundCore OceanV2Compute 的結果（tools/ue/ocean_v2_test.cpp 印出來的；晴＝寫實晴天、storm＝雷雨）
WEATHER = {
    "clear": dict(gain=(0.232, 0.190, 0.0339), chop=0.6, jt=0.815, js=0.068, cov=0.0032, u10=7.2, surf=0.5),
    "storm": dict(gain=(0.674, 0.326, 0.0470), chop=0.6, jt=0.827, js=0.102, cov=0.0445, u10=14.4, surf=1.8),
}


def hash2(ix, iy, np):
    return np.modf(np.sin(ix * 127.1 + iy * 311.7) * 43758.5453)[0] % 1.0


def vnoise(x, y, np):
    ix, iy = np.floor(x), np.floor(y)
    fx, fy = x - ix, y - iy
    ux, uy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    a, b = hash2(ix, iy, np), hash2(ix + 1, iy, np)
    c, d = hash2(ix, iy + 1, np), hash2(ix + 1, iy + 1, np)
    return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy


def pyramid(f, np):
    lv = [f]
    while lv[-1].shape[0] > 1:
        a = lv[-1]
        lv.append(0.25 * (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2]))
    return lv


def sample(pyr, u, v, lod, np):
    """u, v：以格子為 1 的座標（重複）；lod：每個像素自己的 mip（取最近的一層＋雙線性）"""
    out = np.zeros_like(u)
    li = np.clip(np.round(lod), 0, len(pyr) - 1).astype(int)
    for L in np.unique(li):
        m = li == L
        a = pyr[L]
        n = a.shape[0]
        x = (u[m] % 1.0) * n - 0.5
        y = (v[m] % 1.0) * n - 0.5
        x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
        tx, ty = x - x0, y - y0
        x0 %= n; y0 %= n
        x1, y1 = (x0 + 1) % n, (y0 + 1) % n
        out[m] = (a[y0, x0] * (1 - tx) + a[y0, x1] * tx) * (1 - ty) + (a[y1, x0] * (1 - tx) + a[y1, x1] * tx) * ty
    return out


def main():
    import numpy as np
    from PIL import Image
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        return 2
    out = args[0]
    opt = {"--weather": "clear", "--alt-ft": "1000", "--pitch": "-12", "--w": "960"}
    for i in range(1, len(args) - 1, 2):
        opt[args[i]] = args[i + 1]
    wx = WEATHER[opt["--weather"]]
    alt = float(opt["--alt-ft"]) * 0.3048
    pitch = math.radians(float(opt["--pitch"]))
    W = int(opt["--w"]); H = W * 9 // 16
    os.makedirs(out, exist_ok=True)
    # 三層浪（第 0 格）、mip 金字塔；貼圖座標的 (列, 行) = (v, u)
    pyrs = []
    for c in range(3):
        fr, st, T = B.bake(c, np, frames=1)
        f = fr[0]
        pyrs.append({k: pyramid(f[k], np) for k in ("h", "su", "sv", "duu", "dvv", "duv")})
    # 鏡頭：往北（+x）看，太陽在前方偏右、仰角 35°（側逆光）；浪從西南邊來
    fov = math.radians(70)
    jj, ii = np.mgrid[0:H, 0:W].astype(np.float64)
    sx = (ii + 0.5) / W * 2 - 1
    sy = 1 - (jj + 0.5) / H * 2
    th = math.tan(fov / 2)
    d = np.stack([np.ones_like(sx), sx * th, sy * th * H / W], -1)
    cp, sp = math.cos(pitch), math.sin(pitch)
    d = np.stack([d[..., 0] * cp - d[..., 2] * sp, d[..., 1], d[..., 0] * sp + d[..., 2] * cp], -1)
    d /= np.linalg.norm(d, axis=-1, keepdims=True)
    sun = np.array([math.cos(math.radians(35)) * math.cos(math.radians(25)), math.cos(math.radians(35)) * math.sin(math.radians(25)), math.sin(math.radians(35))])
    sea = d[..., 2] < -1e-4
    t = np.where(sea, alt / np.maximum(-d[..., 2], 1e-4), 0)
    P = np.stack([d[..., 0] * t, d[..., 1] * t], -1)
    pixang = fov / W
    foot = np.maximum(t * pixang / np.maximum(-d[..., 2], 0.02), 1e-3)
    wind = math.radians(225 + 180)       # 浪從 225° 來 → 往 45° 走（UE：X 北、Y 東）
    du = np.array([math.cos(wind), math.sin(wind)]); dv = np.array([-du[1], du[0]])
    Qu = P[..., 0] * du[0] + P[..., 1] * du[1]
    Qv = P[..., 0] * dv[0] + P[..., 1] * dv[1]
    # 岸邊：前方 4 km 一座半徑 1.5 km 的圓形島（離岸距離＝解析）
    isl = np.array([4000.0, 600.0]); R = 1500.0
    dist = np.hypot(P[..., 0] - isl[0], P[..., 1] - isl[1]) - R
    depth = np.maximum(0, dist * 0.08)
    acc = {k: np.zeros(P.shape[:2]) for k in ("h", "su", "sv", "duu", "dvv", "duv")}
    res = np.zeros(P.shape[:2])
    grp = 0.72 + 0.56 * vnoise(P[..., 0] / 7300 + 3.3, P[..., 1] / 7300 + 8.1, np)
    for c in range(3):
        L = B.CASCADE_L[c]; n = B.CASCADE_RES[c]
        lam = math.sqrt([600, 50, 4.17][c] * [50, 4.17, 0.7][c])
        att = np.clip(depth / (0.35 * lam), 0, 1); att = att * att * (3 - 2 * att)
        g = wx["gain"][c] * att * (grp if c == 0 else 1)
        nz = vnoise(P[..., 0] / (0.55 * L) + c * 7.13, P[..., 1] / (0.55 * L) - c * 3.71, np)
        tt = np.clip((nz - 0.3) / 0.4, 0, 1); w = tt * tt * (3 - 2 * tt)
        N = np.sqrt(w * w + (1 - w) ** 2)
        for sc, wt, off in ((1.0, w / N, (0, 0)), (0.7937, (1 - w) / N, (371.3 * L / 2399, -517.9 * L / 2399))):
            lod = np.log2(np.maximum(foot, 1e-4) / (L * sc / n))
            u = (Qu + off[0]) / (L * sc); v = (Qv + off[1]) / (L * sc)
            for k in acc:
                val = sample(pyrs[c][k], u, v, lod, np)
                acc[k] += g * wt * val * (sc if k == "h" else 1)
        cut = np.clip(3 * foot, [50, 4.17, 0.7][c], [600, 50, 4.17][c])
        if c == 0:
            a = 1 / 600 ** 2; r = np.clip((1 / cut ** 2 - a) / (1 / 50 ** 2 - a), 0, 1)
        else:
            r = np.clip(np.log([600, 50, 4.17][c] / cut) / math.log([600, 50, 4.17][c] / [50, 4.17, 0.7][c]), 0, 1)
        res += (wx["gain"][c] ** 2) * [0.00322083, 0.0755632, 8.68693][c] * r
    lam_c = wx["chop"]
    m11 = 1 + lam_c * acc["duu"]; m22 = 1 + lam_c * acc["dvv"]; m12 = lam_c * acc["duv"]
    J = m11 * m22 - m12 * m12; Jc = np.maximum(J, 0.1)
    gu = (m22 * acc["su"] - m12 * acc["sv"]) / Jc; gv = (m11 * acc["sv"] - m12 * acc["su"]) / Jc
    gx = gu * du[0] + gv * dv[0]; gy = gu * du[1] + gv * dv[1]
    # 碎浪（只做斜率與泡沫）
    k = 2 * math.pi / 34; om = math.sqrt(9.81 * k)
    ph = k * dist + 2 * math.pi * (vnoise(P[..., 0] / 180, P[..., 1] / 180, np) * 1.3)
    dd = np.maximum(dist, 0)
    env = np.clip((dd - 1.5) / 20.5, 0, 1) * (1 - np.clip((dd - 90) / 170, 0, 1))
    A = wx["surf"] * env
    rx = (P[..., 0] - isl[0]) / np.maximum(dist + R, 1); ry = (P[..., 1] - isl[1]) / np.maximum(dist + R, 1)
    sl = A * (-0.5 * np.sin(ph)) * k
    gx += sl * rx; gy += sl * ry
    nrm = np.stack([-gx, -gy, np.ones_like(gx)], -1)
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    total = 0.003 + 0.00512 * wx["u10"]
    rough = np.maximum(np.sqrt(np.sqrt(np.maximum(total - res, 2.5e-4))), 0.03)
    # 白浪
    fw = np.clip((wx["jt"] - J) / (0.6 * wx["js"]), 0, 1)
    brk = 0.62 * vnoise(P[..., 0] / 3.1, P[..., 1] / 3.1, np) + 0.38 * 0.5
    caps = np.clip(fw * 1.6 - (1 - brk) * 0.9, 0, 1)
    q = (ph / (2 * math.pi)) % 1.0
    zone = (1 - np.clip((dd - 30) / 55, 0, 1)) * np.clip((dd - 0.5) / 5.5, 0, 1)
    foam = np.maximum(caps, np.clip(np.exp(-q / 0.13) * zone * min(1, wx["surf"] / 0.4) * 1.5 - (1 - brk) * 0.8, 0, 1))
    # 光照（極簡）
    V = -d
    Rv = 2 * np.sum(V * nrm, -1, keepdims=True) * nrm - V
    Rz = np.clip(Rv[..., 2], 0, 1)
    zen, hor = np.array([0.18, 0.38, 0.85]), np.array([0.75, 0.85, 0.95])
    sky = hor + (zen - hor) * (Rz[..., None] ** 0.45)
    Hh = V + sun; Hh /= np.linalg.norm(Hh, axis=-1, keepdims=True)
    a2 = (rough ** 2) ** 2
    nh = np.clip(np.sum(nrm * Hh, -1), 0, 1)
    D = a2 / (math.pi * (nh * nh * (a2 - 1) + 1) ** 2)
    nv = np.clip(np.sum(nrm * V, -1), 1e-3, 1)
    F = 0.02 + 0.98 * (1 - nv) ** 5
    nl = np.clip(np.sum(nrm * sun[None, None], -1), 0, 1)
    spec = D * F * 0.25 / nv * nl * 4.0   # 太陽照度相對天空約 4 倍（示意值）
    deep = np.clip((dist - 100) / 600, 0, 1); deep = deep * deep * (3 - 2 * deep)
    body = np.array([0.06, 0.42, 0.40])[None, None] * (1 - deep[..., None]) + np.array([0.012, 0.075, 0.19])[None, None] * deep[..., None]
    col = sky * F[..., None] + body * (1 - F[..., None]) * (0.55 + 0.45 * sun[2]) + spec[..., None] * np.array([1.0, 0.95, 0.85])
    col = col * (1 - foam[..., None]) + np.array([0.9, 0.93, 0.95]) * foam[..., None]
    land = dist < 0
    col[land] = np.array([0.18, 0.32, 0.12])
    col[land & (dist > -40)] = np.array([0.75, 0.68, 0.52])
    haze = 1 - np.exp(-t / 40000.0)
    col = col * (1 - haze[..., None]) + hor * haze[..., None]
    skyc = hor + (zen - hor) * (np.clip(d[..., 2], 0, 1)[..., None] ** 0.45)
    col = np.where(sea[..., None], col, skyc)
    col = col * 0.9 / (1 + col * 0.9) * 1.25   # 簡易 Reinhard（示意，不是 UE 的色調映射）
    img = (np.clip(col, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)
    name = "ocean_v2_%s_%dft_%d.png" % (opt["--weather"], int(float(opt["--alt-ft"])), int(float(opt["--pitch"])))
    Image.fromarray(img).save(os.path.join(out, name))
    print(os.path.join(out, name))
    return 0


if __name__ == "__main__":
    sys.exit(main())
