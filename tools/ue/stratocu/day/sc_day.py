# -*- coding: utf-8 -*-
"""白天連片雲的離線小樣第 2 版：形狀與天光照搬 r19 的 AzrKit_Edge／AzrKit_Media（id 1、2、低空、白天），直射光用近似，
  再用導演認可的 r18 05 實拍，把「直射、天光、海面反光、天空」四項的顏色一次配好，所以顏色可以跟實拍直接比。仍然不是 Unreal 畫面。"""
import json, os, sys, time
import numpy as np
from numba import njit, prange
from PIL import Image
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import sc_preview as sp
from sc_preview import s2, s3, sst, hg, gs

HERE = os.path.dirname(os.path.abspath(__file__)) + "/"
TMP = os.environ.get("AZR_TMP", "/tmp") + "/"
BASE = os.environ.get("AZR_BASE", "/mnt/project-files/Azure_Requiem/ue_基準圖_導演認可/基準_平常白天05_1612_0400ft_r18.png")
R18 = dict(ACov=.84, ABaseM=1300, AThickM=720, AKm=87.1, ADir=294.9, AOffE=30, AOffN=14, ARag=1.4, BCov=.2, BMix=1, BBaseM=3900, BThickM=220, Dens=.022, Shade=3.)


def lerp(a, b, t): return a + (b - a) * t


# X（邊緣，全 0＝認可版）：0 連片雲薄紗濃度（×L8） 1 往外多寬 m 2（沒用到） 3 絮絲長度 m 4 橫向壓縮 5 門檻 6 對比 7 絮絲偏幾度 8 離邊越遠門檻加多少
#   9 清楚／柔和分段的強度 10 主體軟段的濃度爬升再加長 m 11 中層雲薄紗濃度（×L8，只在雲底下看才有） 12 中層往外多寬（r） 13、14 中層低頻位移
@njit(fastmath=True)
def shred(De, X, L, x, y, z, dz, n0, n1, n2, dist):
    """彎曲、有長有短的絮絲 0–1。貼圖取樣 2 次（同一次取樣的不同通道不另算）；n0..n2＝已經有的低頻值，拿來彎"""
    sc = L[10]; ca = np.cos(X[7] * .0174533); sa = np.sin(X[7] * .0174533); dx = L[11] * ca + L[12] * sa; dy = L[12] * ca - L[11] * sa
    a = x * dx + y * dy + dz * .8 + (n1 - .5) * 350 * sc; b = -x * dy + y * dx + ((n2 - .5) * 300 + (n0 - .5) * 400) * sc
    p = 1 / (X[3] * sc); u = a * p; v = b * p * X[4]; w = z * p * X[4]
    d3 = s3(De, u, v, w, 3); d0 = s3(De, u, v, w, 0); d1 = s3(De, u, v, w, 1)
    p *= 3.1; u = (a + (d0 - .5) * 110) * p + .37; v = (b + (d1 - .5) * 90) * p * 1.5; w = z * p * 1.5; f = min(max(1.5 - dist / 22000, 0.0), 1.0)
    return .25 * d3 + .26 * d0 + .21 * d1 + (.07 * s3(De, u, v, w, 3) + .21 * s3(De, u, v, w, 0) if f > 0 else 0.0) * f + (1 - f) * .14


@njit(fastmath=True)
def ext(Rm, RL, Sh, De, L, X, x, y, z, fine, dist):
    """回傳（消光 1/m, 厚度 T, 高低 h, gap）"""
    if z < L[1] - .85 * L[2] - 120 or z > L[1] + 1.3 * L[2] + 120: return 0.0, 0.0, 0.0, .5
    dx = x - L[6]; dy = y - L[7]; u = (dx * L[4] + dy * L[5]) / L[3] + .5; v = (dx * L[5] - dy * L[4]) / L[3] + .5
    r = (s2(Rm, u, v) - 1 + L[0]) / max(.75, .25 + L[0])
    ve = 0.0
    if X[11] > 0 and fine > 1 and L[10] < .8 and -X[12] < r < .3:      # 中層雲（B）外圍的薄紗：從 Cover 門檻往外；低頻要另外查 1 次
        rl = s2(RL, v * 1.7 + .31, u * 1.7 + .31); dz = z - L[1] - (rl - .5) * .55 * L[2]; g = 1 - (dz / 150) ** 2
        if g > 0:
            p = 1 / (9100 * L[10]); xx = x * p + X[13]; yy = y * p + X[14]; c0 = s3(Sh, xx, yy, z * p, 0); c1 = s3(Sh, xx, yy, z * p, 1); c2 = s3(Sh, xx, yy, z * p, 2)
            q = sst(-X[12] * min(1.0, .4 + 6000 / max(dist, 1.0)) * (.35 + .65 * sst(.35, .65, c0)), .06, r) * (.45 + .55 * sst(.38, .62, c0))
            if q > 0: m = sst(0.0, 1.0, (shred(De, X, L, x, y, z, dz, c0, c1 * 2.5 - .75, c2 * 2.5 - .75, dist) - .42 - .6 * (1 - q)) / X[6]); ve = X[11] * L[8] * m * q * g * min(1.0, 6500 / max(dist, 1.0))
    if r <= 0: return ve, 0.0, .5 if ve > 0 else 0.0, .5
    rl = s2(RL, v * 1.7 + .31, u * 1.7 + .31); t = min(r, 1.0) ** (.45 + .65 * sst(.25, .75, rl))
    T = L[2] * t; zb = L[1] + (rl - .5) * .55 * L[2] - .38 * T; e = min(zb + T - z, (z - zb) * 1.3); h = min(max((z - zb) / max(T, 1.0), 0.0), 1.0)
    if e <= 0: return ve, T, h, .5
    sc = L[10]; amp = min(1.0, T / L[13]); qz = z * 1.5; p = 1 / (3600 * sc)
    nr = s3(Sh, x * p, y * p, qz * p, 0); ng = s3(Sh, x * p, y * p, qz * p, 1); nb = s3(Sh, x * p, y * p, qz * p, 2); gap = .5
    if fine > 1:
        na = s3(Sh, x * p, y * p, qz * p, 3); p = 1 / (9100 * sc)
        gap = .30 * ng + .25 * (nb * .6 + na * .4) + .45 * s3(Sh, (.7 * x - .7 * y) * p, (.7 * x + .7 * y) * p, qz * p, 0)
    s = max(e - amp * sc * (190 * ng * (.5 + nr) + 70 * nb), .35 * (e - 60))
    if fine and 0 < s < 260:
        p = 1 / (1150 * sc); X0 = (.8 * x + .6 * y) * p; Y0 = (-.6 * x + .8 * y) * p; Z0 = qz * p; edge = 1 - s / 260
        bg = s3(Sh, X0, Y0, Z0, 1); bb = s3(Sh, X0, Y0, Z0, 2); ba = s3(Sh, X0, Y0, Z0, 3); s -= edge * amp * L[9] * sc * (75 * bg + 45 * bb + 22 * ba)
        if fine > 1:
            a = (x * L[11] + y * L[12]) * .40; qx = x - L[11] * a; qy = y - L[12] * a; br = s3(Sh, X0, Y0, Z0, 0); p = 1 / (560 * sc)
            xx = (qx + (br - .5) * 100) * p; yy = (qy + (bg - .5) * 100) * p; zz = (qz + (bb - .5) * 100) * p; da = s3(De, xx, yy, zz, 3); dr = s3(De, xx, yy, zz, 0); dg = s3(De, xx, yy, zz, 1)
            s -= edge * (.25 + .75 * amp) * L[9] * sc * (95 * da + 26 * dr + 14 * dg) * min(max(1.6 - dist / 30000, 0.0), 1.0)
            if dist < 16000:
                p = 1 / 185.; xx = (qx + (dr - .5) * 60) * p; yy = (qy + (dg - .5) * 60) * p; zz = qz * p
                s -= edge * edge * L[9] * (52 * s3(De, xx, yy, zz, 3) + 26 * s3(De, xx, yy, zz, 0)) * min(max(2.0 - dist / 8000, 0.0), 1.0)
    if X[0] > 0 and fine > 1 and L[10] > .8 and s < 60:      # 連片雲（A）看得到的輪廓是細部侵蝕挖出來的，不是 Cover 門檻；所以薄紗接在「侵蝕後還差多少才有雲」外面
        k = 1 - X[9] * (1 - sst(.38, .60, nr)); W = X[1] * k
        if s > -W:
            q = sst(-W, 20.0, s); m = sst(0.0, 1.0, (shred(De, X, L, x, y, z, z - zb, nr, ng, nb, dist) - X[5] - X[8] * (1 - q)) / X[6]); ve = X[0] * L[8] * m * q * k * min(1.0, 9000 / max(dist, 1.0))
    if s <= 0: return ve, T, h, gap
    d = min(s / ((10 + (95 + X[10]) * sst(.30, .75, nr)) * sc + dist * .0012), 1.0)
    return max(ve, L[8] * d * (.25 + .75 * d) * (.10 + .90 * sst(30.0, 170.0, T + 90 * (nr - .5)))), T, h, gap


@njit(parallel=True, fastmath=True)
def grid(Rm, RL, Sh, De, Ls, X, S, G, n, nz, z0, z1):
    D = G[2] / n; dz = (z1 - z0) / nz; e = np.zeros((nz, n, n), np.float32); o = np.zeros((nz, n, n), np.float32)
    for j in prange(n):
        for i in range(n):
            for k in range(nz):
                for l in range(Ls.shape[0]): e[k, j, i] += ext(Rm, RL, Sh, De, Ls[l], X, G[0] + (i + .5) * D, G[1] + (j + .5) * D, z0 + (k + .5) * dz, 0, 8000.0)[0]
    for j in prange(n):
        for i in range(n):
            for k in range(nz):
                od = 0.0; st = 50.0; t = 25.0
                while t < 40000.0:
                    zz = k + .5 + S[2] * t / dz
                    if zz >= nz: break
                    a = int(i + S[0] * t / D + .5); b = int(j + S[1] * t / D + .5)
                    if a < 0 or b < 0 or a >= n or b >= n: break
                    od += st * e[int(zz), b, a]; t += st; st = min(st * 1.15, 300.0)
                o[k, j, i] = od
    return o


BEST = np.zeros(64); BEST[[0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]] = [.085, 44, 2200, 1.7, .36, .42, 25, .35, .6, 20, .035, .1, .2, .75]      # 這次選的
NC = 10      # 每點輸出：直射、天光（cool*open）、海面反光、不透明度、空氣、第 2 次散射、第 3 次散射、7~9＝新明暗相對原樣的增減（已上色 RGB）


# ---- 新的明暗與顏色 ----（X[0]＝總開關 0～1，其餘見 PARAM）
PARAM = ["Tone", "WarmG", "WarmB", "BellySun", "Belly0", "Belly1", "BellySky", "TintR", "TintB", "ThinSky", "ThinT", "MassAmt", "MassLo", "MassHi", "MassOff", "TintG", "SkyA", "BellyR", "SunGain"]
COOL = np.array([.80, 1.00, 1.32])


@njit(fastmath=True)
def mod(X, T, h, gap, big):
    """回傳：直射乘數 RGB、天光（cool×open 的替代）RGB"""
    over = T * (1 - h); op0 = (.42 + .58 * np.exp(-over / 320)) * (1.22 - .52 * sst(.25, .75, gap)); op = (.42 + .58 * np.exp(-over / 320)) * (1.22 - .52 * sst(.25, .75, gap))
    if X[0] <= 0: return 1.0, 1.0, 1.0, op0, op0, op0, op0
    m = sst(X[12], X[13], big); c = sst(X[4], X[5], over); b = c * (1 - X[11] + X[11] * m); k = X[0]; c = sst(X[4] - 60, X[5] - 45, over)      # b＝多暗（局部高低×大塊）、c＝冷暖（只看局部高低，小團的雲腹也要藍）
    w = 1 - c; sun = (1 + X[18] * w) * (1 - b * (1 - X[3])); sky = op * (1 - b * (1 - X[6])); g = X[9] * (.25 + .75 * np.exp(-over / X[10])) * (1 - m) * w      # 雲腹的直射不再偏暖，才是乾淨藍灰
    a0 = sun * (1 - c * (1 - X[17])); w = w * w; a1 = sun * (1 - .3 * c * (1 - X[17])) * (1 - (1 - X[1]) * w); a2 = sun * (1 - (1 - X[2]) * w)
    e0 = sky * (1 - c * (1 - X[7])) + g * 1.35; e1 = sky * (1 + c * (X[15] - 1)) + g; e2 = sky * (1 + c * (X[8] - 1)) + g * .45      # g＝薄的地方透光：奶油色
    return 1 + k * (a0 - 1), 1 + k * (a1 - 1), 1 + k * (a2 - 1), op0 + k * (e0 - op0), op0 + k * (e1 - op0), op0 + k * (e2 - op0), op0


@njit(fastmath=True)
def addc(X, C, q, out):
    """q＝一個取樣點：k*fg, p, p5, p6, T, h, gap, big。out[7..9] 加上（新－舊）"""
    a0, a1, a2, e0, e1, e2, op0 = mod(X, q[4], q[5], q[6], q[7])
    for c in range(3):
        a = a0 if c == 0 else a1 if c == 1 else a2; e = e0 if c == 0 else e1 if c == 1 else e2; sky = X[16] * COOL[c]
        tot = C[c, 0] * q[1] + C[c, 1] * q[2] + C[c, 2] * q[3] + C[c, 3] * op0; d = max(tot - sky * op0, 0.0)      # 原本併在一起的光，拆出一份天光，剩下算直射
        out[7 + c] += q[0] * (d * (a - 1) + (tot - d) / op0 * (e - op0))


@njit(parallel=True, fastmath=True)
def retone(o, Q, N, X, C):
    r = o.copy()
    for j in prange(o.shape[0]):
        for i in range(o.shape[1]):
            r[j, i, 7:10] = 0
            for n in range(N[j, i]): addc(X[32:], C, Q[j, i, n], r[j, i])
    return r


NQ = 72      # 每個像素最多存幾個取樣點（反覆調色用）


@njit(fastmath=True)
def ray(Rm, RL, Sh, De, Ls, X, O, G, z0, z1, cam, dx, dy, dz, S, jit, out, RB, C, Q, N):
    Tr = 1.0; mu = dx * S[0] + dy * S[1] + dz * S[2]
    for l in range(Ls.shape[0]):
        L = Ls[l] if dz > 0 else Ls[Ls.shape[0] - 1 - l]; ta = (L[1] - .7 * L[2] - cam[2]) / dz; tb = (L[1] + 1.25 * L[2] - cam[2]) / dz
        t = max(min(ta, tb), 0.0); t1 = min(max(ta, tb), 90000.0); t += jit * (40 + t * .003); inside = False
        while t < t1 and Tr > .01:
            st = (22 + t * .0014) if inside else (45 + t * .003); x = cam[0] + dx * t; y = cam[1] + dy * t; z = cam[2] + dz * t
            e, T, h, gap = ext(Rm, RL, Sh, De, L, X, x, y, z, 2, t)
            if e > 1e-5:
                if not inside: inside = True; t -= st * .6 * jit; st = 22 + t * .0014
                od = 0.0; q = 0.0
                for ds in (25.0, 55.0, 110.0):
                    m = q + ds / 2; od += ds * ext(Rm, RL, Sh, De, L, X, x + S[0] * m, y + S[1] * m, z + S[2] * m, 1, t)[0]; q += ds
                if z + S[2] * q < z1: od += gs(O, G, x + S[0] * q, y + S[1] * q, z + S[2] * q, z0, z1)
                p = np.exp(-od); p5 = np.exp(-.35 * od); p6 = np.exp(-.10 * od)
                A = 1 - np.exp(-e * st); k = Tr * A; op = (.42 + .58 * np.exp(-T * (1 - h) / 320)) * (1.22 - .52 * sst(.25, .75, gap)); fg = np.exp(-t / 60000.)
                out[0] += k * p * fg; out[1] += k * op * fg; out[2] += k * (1 - h) * fg; out[3] += k; out[4] += k * (1 - fg); out[5] += k * p5 * fg; out[6] += k * p6 * fg; Tr *= 1 - A
                if L[2] > 500 and (X[32] > 0 or N[0] >= 0):      # 只動 id==1 那一層
                    off = X[46] / max(np.sqrt(S[0] * S[0] + S[1] * S[1]), 1e-3); xx = x + S[0] * off - L[6]; yy = y + S[1] * off - L[7]; big = s2(RB, (xx * L[4] + yy * L[5]) / L[3] + .5, (xx * L[5] - yy * L[4]) / L[3] + .5)
                    if X[47] > 100: big = s3(Sh, (.8 * x + .6 * y) / X[47], (-.6 * x + .8 * y) / X[47], 0.0, 1)
                    q = (k * fg, p, p5, p6, T, h, gap, big)
                    if N[0] >= 0:
                        if N[0] < Q.shape[0] and k > .002:
                            for c in range(8): Q[N[0], c] = q[c]
                            N[0] += 1
                    else: addc(X[32:], C, q, out)
            else: inside = False
            t += st


@njit(parallel=True, fastmath=True)
def march(Rm, RL, Sh, De, Ls, X, O, G, z0, z1, cam, F, R, U, w, h, f, S, J, RB, C, Q, N):
    out = np.zeros((h, w, NC), np.float32)
    for j in prange(h):
        for i in range(w):
            a = (i + .5 - w / 2) / f; b = (h / 2 - j - .5) / f; r = np.sqrt(1 + a * a + b * b); dz = (F[2] + b * U[2]) / r
            if abs(dz) < .004: continue
            ray(Rm, RL, Sh, De, Ls, X, O, G, z0, z1, cam, (F[0] + a * R[0] + b * U[0]) / r, (F[1] + a * R[1] + b * U[1]) / r, dz, S, J[j % 64, i % 64], out[j, i], RB, C, Q[j % Q.shape[0], i % Q.shape[1]], N[j % N.shape[0], i % N.shape[1]:i % N.shape[1] + 1])
    return out


_tex = None
def tex():
    global _tex
    if _tex is None:
        f = TMP + "azr_day_tex.npz"
        if not os.path.exists(f): a, b = sp.textures(); np.savez(f, a=a, b=b)
        q = np.load(f); _tex = q["a"], q["b"]
    return _tex


def comp(M, kit=None, X=None, pos=None, pitch=None, yaw=None, w=640, h=360, gn=512, V="day", prep=None, stash=False, lod=7):
    """分布圖 → 各項光的分量圖"""
    v = dict(sp.VIEWS[V]); v.update({k: q for k, q in (("cam", pos), ("pitch", pitch), ("yaw", yaw)) if q is not None}); K = dict(v["kit"], **R18, **{}) ; K.update(kit or {}); Rm, RL = prep or sp.prep(M); Sh, De = tex(); r = np.radians
    F, R, U = sp.axes(v); f = h / 2 / np.tan(r(v["vfov"] / 2)); cam = np.array(v["cam"], np.float64); az, el = r(v["sun_az"]), r(v["sun_el"]); S = np.array([np.sin(az) * np.cos(el), np.cos(az) * np.cos(el), np.sin(el)])
    Ls = sp.layers(K); z0 = (Ls[:, 1] - .7 * Ls[:, 2]).min(); z1 = (Ls[:, 1] + 1.25 * Ls[:, 2]).max(); W = 90000.; c = cam[:2] + F[:2] * 33000; G = np.array([c[0] - W / 2, c[1] - W / 2, W]);
    X = np.zeros(64) if X is None else np.array(X, np.float64); X[11] *= cam[2] < K["ABaseM"]; u = min(max((cam[2] - K["ABaseM"] - .5 * K["AThickM"]) / 1500., 0), 1); X[[0, 10, 32]] *= 1 - u * u * (3 - 2 * u)      # 鏡頭升到雲層以上就慢慢收掉
    O = grid(Rm, RL, Sh, De, Ls, X, S, G, gn, int((z1 - z0) / 75) + 1, z0, z1)
    J = np.random.default_rng(1).random((64, 64)); RB = sp.mips(M.astype(np.float32))[lod].astype(np.float32); C = np.array(json.load(open(HERE + "cal.json"))["C"])[:, [0, 1, 2, 3]]
    Q = np.zeros((h, w, NQ, 8), np.float32) if stash else np.zeros((1, 1, 1, 8), np.float32); N = np.zeros((h, w), np.int64) if stash else np.full((1, 1), -1, np.int64)
    o = march(Rm, RL, Sh, De, Ls, X, O, G, z0, z1, cam, F, R, U, w, h, f, S, J, RB, C, Q, N); return (o, Q, N, C) if stash else o


def lin(a): return (np.asarray(a, np.float64) / 255) ** 2.2
def base(w, h): return np.asarray(Image.open(BASE).convert("RGB").resize((w, h), Image.LANCZOS))
def film(c): return -np.log(np.clip(1 - c, .004, 1))      # 近似的反色調：亮部壓縮


def feats(o): return o[..., [0, 5, 6, 1, 2, 4]]


def fit(o):      # 用實拍配色；天空用沒有雲的地方逐列內插
    h, w = o.shape[:2]; B = film(lin(base(w, h))); a = o[..., 3]; hor = int(h * .80); sky = np.zeros((h, 3))
    for j in range(hor):
        m = a[max(0, j - 6):j + 7] < .02; q = B[max(0, j - 6):j + 7][m]; sky[j] = np.median(q, 0) if len(q) > 40 else np.nan
    for c in range(3): g = ~np.isnan(sky[:hor, c]); sky[:hor, c] = np.interp(np.arange(hor), np.flatnonzero(g), sky[:hor, c][g])
    from scipy.optimize import nnls
    from scipy.ndimage import uniform_filter as uf
    m = np.zeros((h, w), bool); m[:hor] = a[:hor] > .6; Fk = feats(o); Fk = np.stack([uf(Fk[..., i], 9) for i in range(6)], -1)[m]; Bk = np.stack([uf(B[..., i] - (1 - a) * sky[:, i:i + 1], 9) for i in range(3)], -1)[m]
    C = np.stack([nnls(Fk, Bk[:, i])[0] for i in range(3)], 0); json.dump(dict(C=C.tolist(), sky=sky[:hor:4].tolist(), hor=hor / h), open(HERE + "cal.json", "w")); return C


def shade(o, C=None, sea=True, tint=None):
    q = json.load(open(HERE + "cal.json")); C = np.array(q["C"]) if C is None else C; h, w = o.shape[:2]; hor = int(h * q["hor"]); s = np.array(q["sky"]); sky = np.stack([np.interp(np.linspace(0, 1, hor), np.linspace(0, 1, len(s)), s[:, i]) for i in range(3)], -1)[:, None]
    im = np.zeros((h, w, 3)); L = feats(o)[:hor] @ C.T + o[:hor, :, 7:10]; L = L if tint is None else tint(L, o[:hor]); im[:hor] = L + (1 - o[:hor, :, 3:4]) * sky
    im = np.uint8(np.clip(1 - np.exp(-im), 0, 1) ** (1 / 2.2) * 255); im[hor:] = base(w, h)[hor:]; return im


def three(new, path, w=640):      # 認可版｜新版｜參考 05
    h = new.shape[0]; r = Image.open("/mnt/project-files/ue_cloud_refs/導演_1224/05_大片斜向層積雲.jpg").convert("RGB"); r = r.resize((int(r.width * h / r.height), h), Image.LANCZOS); g = np.zeros((h, 6, 3), np.uint8)
    Image.fromarray(np.hstack([base(new.shape[1], h), g, new, g, np.asarray(r)])).save(path)



def par(**k):
    X = np.zeros(64); D = dict(Tone=1, WarmG=.95, WarmB=.62, BellySun=0., Belly0=280, Belly1=385, BellySky=.72, TintR=.85, TintG=1.0, TintB=1.12, BellyR=.82, ThinSky=5, ThinT=400, MassAmt=.6, MassLo=.62, MassHi=.88, MassOff=900, SkyA=.3, SunGain=.10); D.update(k)
    for i, n in enumerate(PARAM): X[i + 32] = D[n]
    return X


def chosen(tone=1., veil=1.):
    """著色器裡 DayTone、DayVeil 用的那一組數值"""
    X = par(Tone=tone, WarmB=.52, WarmG=.945, SunGain=.16, BellySun=.12, Belly0=250, Belly1=430); X[:32] = BEST[:32]; X[0] = .075 * veil; X[1] = 40; X[10] *= veil; X[11] = 0; return X


if __name__ == "__main__":      # python sc_day.py <現用 R 4096 .npy> <輸出.png>：認可版｜新版｜參考 05
    three(shade(comp(np.load(sys.argv[1]), X=chosen(), w=960, h=540)), sys.argv[2])
