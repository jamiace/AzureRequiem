#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
第八輪（2026-12-24）：「UE 地平線上 2° 的天空偏黃、網頁偏藍」（ROG 第七輪 1,000 ft 關雲：網頁 (231,244,253)、UE (255,255,244)）的數值重現。

  用法（repo 根目錄，需要 numpy）：python3 -I tools/ue/sky_horizon_check.py [--quiet]
        python3 -I tools/ue/sky_horizon_check.py --export   重寫 ue/Source/AzrWeather/Private/Core/AzrWebSkyHazeTable.inc（SkyHazeSkySource 1 用的表）
  結束碼 0＝內建的檢查全部通過（含：AzrWebSkyHazeTable.inc 和這裡重算的一致）。

兩邊各自照實際的算法算同一個方向的天空：
  - 網頁：three-atmosphere 的預先查表（node_modules/@takram/three-atmosphere/assets/*.bin，RGBA half float），
    照 runtime.glsl GetSkyRadiance（球面、鏡頭高度、shadow_length 0）查表，× SKY_SPECTRAL_RADIANCE_TO_LUMINANCE（相對值）。
    網頁執行時查表是 PrecomputedTexturesGenerator 用預設參數在顯示卡上重算（VolumetricSky.ts:623，沒有傳選項 → combinedScattering 預設 true，
    PrecomputedTexturesGenerator.ts:385）→ 天空的米氏單次散射**不是讀 single_mie 表**，是從 scattering.a 外插（runtime.glsl
    GetExtrapolatedSingleMieScattering：mie_c ＝ a × scat_c/scat_r × βR_r/βR_c）。assets 的 scattering.bin 的 a 就是 mie.r（兩張表的最大值相同 0.4387），
    所以兩種讀法都能用同一份檔重現。
  - UE（Sky Atmosphere，Hillaire 2020；UE 5.9 SkyAtmosphere.usf 同一套）：同一份大氣（瑞利、米氏、臭氧、地面反照率 0.1、6,360／6,420 km），
    單次散射沿視線積分＋多重散射查表 Ψms（每點 64 個方向的二次散射、1/(1−f_ms) 等比級數、地面反照率），米氏相位 Henyey–Greenstein g 0.8，
    × 平行光（顏色＝網頁日光色）× SkyAndAerialPerspectiveLuminanceFactor（SkySpectralFix 開＝sky2lum/sun2lum）。
  兩邊都正規化成「大氣頂日光亮度 1.7505」（網頁的相對亮度單位），最後照網頁的顯示（×曝光 10、PBR Neutral、sRGB、白天的電影調色）。
  拆開的差異（CANDIDATES）一次只換一項，看哪一項把顏色往哪邊推。

限制（照實寫）：UE 的實際算式是憑 UE 5.x 公開原始碼的記憶與 Hillaire 2020 論文重寫（雲端沒有 UE 原始碼）；查表解析度、步數和引擎不同，
  絕對亮度可能差幾 %。結論只取「方向」與量級，ROG 要用 SkyMiePhaseFix／SkyMieColor 的 A/B 實拍確認。
"""
import math
import os
import sys

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ASSETS = os.path.join(ROOT, "node_modules", "@takram", "three-atmosphere", "assets")

R_BOT, R_TOP = 6360.0, 6420.0
RAY = np.array([5.802e-3, 13.558e-3, 33.1e-3])
RAY_H = 8.0
MIE_S, MIE_E, MIE_H, MIE_G = 3.996e-3, 4.44e-3, 1.2, 0.8
OZ = np.array([0.65e-3, 1.881e-3, 0.085e-3])
SOLAR = np.array([1.474, 1.8504, 1.91198])
SUN2LUM = np.array([98242.786222, 69954.398112, 66475.012354])
SKY2LUM = np.array([114974.916437, 71305.954816, 65310.548555])
LUM = np.array([0.2126, 0.7152, 0.0722])
MU_S_MIN = math.cos(math.radians(120.0))
GROUND_ALBEDO = 0.1
FT = 0.3048

_K = 1.0 / float(LUM @ SUN2LUM)
SUN2REL, SKY2REL = SUN2LUM * _K, SKY2LUM * _K
SUN_TOP = SOLAR * SUN2REL                      # 大氣頂日光（相對亮度單位）
SUN_TOP_LUM = float(LUM @ SUN_TOP)             # 1.7505
SPECTRAL = SKY2LUM / SUN2LUM                   # SkySpectralFix

# 查表尺寸（constants.ts）
T_W, T_H = 256, 64
S_R, S_MU, S_MUS, S_NU = 32, 128, 32, 8


def load(name, shape):
    raw = open(os.path.join(ASSETS, name), "rb").read()
    return np.frombuffer(raw, dtype="<f2").astype(np.float64).reshape(shape)


TRANS = load("transmittance.bin", (T_H, T_W, 4))
SCAT = load("scattering.bin", (S_R, S_MU, S_NU * S_MUS, 4))
SMIE = load("single_mie_scattering.bin", (S_R, S_MU, S_NU * S_MUS, 4))
HIGH = load("higher_order_scattering.bin", (S_R, S_MU, S_NU * S_MUS, 4))


def tc(x, n): return 0.5 / n + x * (1.0 - 1.0 / n)


def sample2d(T, u, v):
    H, W = T.shape[:2]
    x, y = min(max(u * W - 0.5, 0.0), W - 1.0), min(max(v * H - 0.5, 0.0), H - 1.0)
    x0, y0 = int(math.floor(x)), int(math.floor(y))
    x1, y1 = min(x0 + 1, W - 1), min(y0 + 1, H - 1)
    fx, fy = x - x0, y - y0
    return (T[y0, x0] * (1 - fx) + T[y0, x1] * fx) * (1 - fy) + (T[y1, x0] * (1 - fx) + T[y1, x1] * fx) * fy


def sample3d(T, u, v, w):
    D = T.shape[0]
    z = min(max(w * D - 0.5, 0.0), D - 1.0)
    z0 = int(math.floor(z))
    z1, fz = min(z0 + 1, D - 1), z - z0
    return sample2d(T[z0], u, v) * (1 - fz) + sample2d(T[z1], u, v) * fz


def web_scatter_uvwz(r, mu, mu_s, nu):
    H = math.sqrt(R_TOP ** 2 - R_BOT ** 2)
    rho = math.sqrt(max(r * r - R_BOT ** 2, 0.0))
    u_r = tc(rho / H, S_R)
    rmu = r * mu
    disc = rmu * rmu - r * r + R_BOT ** 2
    d = -rmu + math.sqrt(max(disc + H * H, 0.0))
    d_min, d_max = R_TOP - r, rho + H
    u_mu = 0.5 + 0.5 * tc((d - d_min) / (d_max - d_min), S_MU // 2)
    d = -R_BOT * mu_s + math.sqrt(max(R_BOT ** 2 * (mu_s ** 2 - 1.0) + R_TOP ** 2, 0.0))
    dmn, dmx = R_TOP - R_BOT, H
    a = (d - dmn) / (dmx - dmn)
    D = -R_BOT * MU_S_MIN + math.sqrt(max(R_BOT ** 2 * (MU_S_MIN ** 2 - 1.0) + R_TOP ** 2, 0.0))
    A = (D - dmn) / (dmx - dmn)
    u_mu_s = tc(max(1.0 - a / A, 0.0) / (1.0 + a), S_MUS)
    return (nu + 1.0) / 2.0, u_mu_s, u_mu, u_r


def web_lookup(T, r, mu, mu_s, nu):
    un, ums, umu, ur = web_scatter_uvwz(r, mu, mu_s, nu)
    x = un * (S_NU - 1)
    tx = math.floor(x)
    lerp = x - tx
    a = sample3d(T, (tx + ums) / S_NU, umu, ur)
    b = sample3d(T, (tx + 1.0 + ums) / S_NU, umu, ur)
    return a * (1 - lerp) + b * lerp


def phase_ray(c): return 3.0 / (16.0 * math.pi) * (1.0 + c * c)
def phase_cs(g, c): return 3.0 / (8.0 * math.pi) * (1.0 - g * g) / (2.0 + g * g) * (1.0 + c * c) / (1.0 + g * g - 2.0 * g * c) ** 1.5
def phase_hg(g, c): return (1.0 - g * g) / (4.0 * math.pi * (1.0 + g * g - 2.0 * g * c) ** 1.5)


def web_sky(h, v, s, combined=True, mie_phase="cs"):
    """網頁天空（相對亮度）。回傳 (總和, 瑞利＋多次, 米氏單次)"""
    r = R_BOT + h
    mu, mu_s, nu = v[2], s[2], float(np.dot(v, s))
    sc = web_lookup(SCAT, r, mu, mu_s, nu)
    if combined:
        mie = (sc[:3] * sc[3] / sc[0] * (RAY[0] / RAY)) if sc[0] > 0 else np.zeros(3)
    else:
        mie = web_lookup(SMIE, r, mu, mu_s, nu)[:3]
    pm = phase_cs(MIE_G, nu) if mie_phase == "cs" else phase_hg(MIE_G, nu)
    ray = sc[:3] * phase_ray(nu) * SKY2REL
    m = mie * pm * SKY2REL
    return ray + m, ray, m


def web_transmittance_top(r, mu):
    H = math.sqrt(R_TOP ** 2 - R_BOT ** 2)
    rho = math.sqrt(max(r * r - R_BOT ** 2, 0.0))
    d = -r * mu + math.sqrt(max(r * r * (mu * mu - 1.0) + R_TOP ** 2, 0.0))
    d_min, d_max = R_TOP - r, rho + H
    return sample2d(TRANS, tc((d - d_min) / (d_max - d_min), T_W), tc(rho / H, T_H))[:3]


# ---------------------------------------------------------------- UE（Hillaire 2020）
def ext_coeffs(h):
    """h：任意形狀的高度陣列（km）。回傳 (瑞利散射 [...,3], 米氏散射 [...], 消光 [...,3])"""
    h = np.maximum(h, 0.0)
    dr = np.exp(-h / RAY_H)[..., None]
    dm = np.exp(-h / MIE_H)
    oz = np.clip(np.where(h < 25.0, h / 15.0 - 2.0 / 3.0, 8.0 / 3.0 - h / 15.0), 0.0, 1.0)[..., None]
    sr = RAY * dr
    sm = MIE_S * dm
    ext = sr + (MIE_E * dm)[..., None] + OZ * oz
    return sr, sm, ext


def ray_sphere(r, mu, R):
    """從半徑 r、天頂角餘弦 mu 到球 R 的距離（碰不到回傳 −1；取正的最近那個）"""
    disc = r * r * (mu * mu - 1.0) + R * R
    out = np.full(np.shape(mu), -1.0)
    ok = disc >= 0
    sq = np.sqrt(np.where(ok, disc, 0.0))
    t0, t1 = -r * mu - sq, -r * mu + sq
    t = np.where(t0 > 0, t0, t1)
    return np.where(ok & (t > 0), t, out)


def ue_trans_to_sun(h, mu_s, n=40):
    """h、mu_s 同形陣列 → 到大氣頂的透射 [...,3]（碰地面＝0）"""
    h = np.asarray(h, float)
    mu_s = np.asarray(mu_s, float)
    r = R_BOT + np.maximum(h, 0.0)
    ground = ray_sphere(r, mu_s, R_BOT)
    d = ray_sphere(r, mu_s, R_TOP)
    t = (np.arange(n) + 0.5) / n
    tt = d[..., None] * t
    hh = np.sqrt(r[..., None] ** 2 + tt ** 2 + 2.0 * r[..., None] * mu_s[..., None] * tt) - R_BOT
    _, _, e = ext_coeffs(hh)
    od = e.sum(axis=-2) * (d / n)[..., None]
    T = np.exp(-od)
    return np.where((ground > 0)[..., None], 0.0, T)


_MS = None
MS_H = np.linspace(0.0, 60.0, 32)
MS_MU = np.linspace(-1.0, 1.0, 32)


def ue_ms_lut():
    """Ψms(h, mu_s)：Hillaire 2020 的多重散射查表（地面反照率、64 方向、每方向 20 步）"""
    global _MS
    if _MS is not None:
        return _MS
    n8 = 8
    i, j = np.meshgrid(np.arange(n8), np.arange(n8), indexing="ij")
    uu, vv = (i.ravel() + 0.5) / n8, (j.ravel() + 0.5) / n8
    theta = 2.0 * math.pi * uu
    phi = np.arccos(1.0 - 2.0 * vv)
    dirs = np.stack([np.cos(theta) * np.sin(phi), np.sin(theta) * np.sin(phi), np.cos(phi)], -1)    # (64,3)
    out = np.zeros((len(MS_H), len(MS_MU), 3))
    N = 20
    for a, h in enumerate(MS_H):
        r = R_BOT + max(h, 1e-3)
        for b, mus in enumerate(MS_MU):
            s = np.array([math.sqrt(max(0.0, 1 - mus * mus)), 0.0, mus])
            mu = dirs[:, 2]
            tg = ray_sphere(r, mu, R_BOT)
            tt = ray_sphere(r, mu, R_TOP)
            hit = tg > 0
            tmax = np.where(hit, tg, tt)
            ts = (np.arange(N) + 0.5) / N
            dt = tmax / N
            P = np.array([0.0, 0.0, r])[None, None, :] + dirs[:, None, :] * (tmax[:, None] * ts)[..., None]
            rr = np.linalg.norm(P, axis=-1)
            hh = rr - R_BOT
            sr, sm, e = ext_coeffs(hh)
            sigs = sr + sm[..., None]
            mu_sp = (P @ s) / rr
            Tsun = ue_trans_to_sun(hh, mu_sp, n=24)
            od = np.cumsum(e * dt[:, None, None], axis=1) - 0.5 * e * dt[:, None, None]
            Tv = np.exp(-od)
            L = (Tv * sigs * Tsun / (4.0 * math.pi) * dt[:, None, None]).sum(1)
            f = (Tv * sigs * dt[:, None, None]).sum(1)
            # 地面：反照率／π × cos × 到地面的透射 × 地面的日光透射
            Tend = np.exp(-(e * dt[:, None, None]).sum(1))
            Pg = np.array([0.0, 0.0, r]) + dirs * tmax[:, None]
            ng = Pg / np.linalg.norm(Pg, axis=-1, keepdims=True)
            cg = np.clip(ng @ s, 0.0, 1.0)
            Tg = ue_trans_to_sun(np.zeros(len(dirs)), ng @ s, n=24)
            L = L + np.where(hit[:, None], Tend * Tg * cg[:, None] * GROUND_ALBEDO / math.pi, 0.0)
            L2 = L.mean(0)
            # Hillaire：MultiScatAs1＝Σ f × 4π/N × 等向相位 1/4π＝f 的平均
            r_ms = f.mean(0)
            out[a, b] = L2 / (1.0 - r_ms)
    _MS = out
    return out


def ue_ms(h, mu_s):
    lut = ue_ms_lut()
    fh = np.clip(np.asarray(h) / 60.0 * 31.0, 0, 31)
    fm = np.clip((np.asarray(mu_s) + 1.0) / 2.0 * 31.0, 0, 31)
    h0, m0 = np.floor(fh).astype(int), np.floor(fm).astype(int)
    h1, m1 = np.minimum(h0 + 1, 31), np.minimum(m0 + 1, 31)
    ah, am = (fh - h0)[..., None], (fm - m0)[..., None]
    return ((lut[h0, m0] * (1 - am) + lut[h0, m1] * am) * (1 - ah) + (lut[h1, m0] * (1 - am) + lut[h1, m1] * am) * ah)


def ue_sky(h, v, s, mie_phase="hg", spectral=True, ms_factor=1.0, mie_scale=1.0, mie_color=(1.0, 1.0, 1.0), n=256):
    """UE 天空（相對亮度，大氣頂日光亮度 1.7505）。回傳 (總和, 瑞利單次, 米氏單次, 多重散射)"""
    r = R_BOT + h
    mu = v[2]
    tmax = float(ray_sphere(np.array(r), np.array(mu), R_TOP))
    tg = float(ray_sphere(np.array(r), np.array(mu), R_BOT))
    if tg > 0:
        tmax = tg
    # 近密遠疏（UE 的 SkyView 也是非均勻步）
    u = (np.arange(n + 1) / n) ** 2
    t_edges = u * tmax
    tm = 0.5 * (t_edges[1:] + t_edges[:-1])
    dt = np.diff(t_edges)
    P = np.array([0.0, 0.0, r]) + np.outer(tm, v)
    rr = np.linalg.norm(P, axis=-1)
    hh = rr - R_BOT
    sr, sm, e = ext_coeffs(hh)
    # 米氏倍率（散射＋吸收一起乘）與散射顏色（只乘散射）：UE MieScatteringScale × MieScattering 顏色、MieAbsorptionScale
    mc = np.array(mie_color)
    dm = np.exp(-np.maximum(hh, 0.0) / MIE_H)[:, None]
    sm3 = MIE_S * mie_scale * mc * dm
    e = e - MIE_E * dm + (MIE_S * mie_scale * mc + (MIE_E - MIE_S) * mie_scale) * dm
    mu_sp = (P @ s) / rr
    Tsun = ue_trans_to_sun(hh, mu_sp)
    nu = float(np.dot(v, s))
    pm = phase_hg(MIE_G, nu) if mie_phase == "hg" else phase_cs(MIE_G, nu)
    pr = phase_ray(nu)
    od = np.cumsum(e * dt[:, None], 0) - 0.5 * e * dt[:, None]
    Tv = np.exp(-od)
    ms = ue_ms(hh, mu_sp) * ms_factor
    w = Tv * dt[:, None]
    Lr = (w * sr * pr * Tsun).sum(0)
    Lm = (w * sm3 * pm * Tsun).sum(0)
    Lms = (w * (sr + sm3) * ms).sum(0)
    light = SUN_TOP * (SPECTRAL if spectral else 1.0)        # 平行光顏色＝網頁日光色、亮度＝大氣頂 1.7505；× SkyAndAerialPerspectiveLuminanceFactor
    return (Lr + Lm + Lms) * light, Lr * light, Lm * light, Lms * light


# ---------------------------------------------------------------- 顯示（和 sea_colour_check.py 相同）
def pbr_neutral(c):
    c = np.array(c, float)
    x = c.min()
    off = x - 6.25 * x * x if x < 0.08 else 0.04
    c = c - off
    peak = c.max()
    if peak < 0.76:
        return c
    d = 0.24
    np_ = 1.0 - d * d / (peak + d - 0.76)
    c = c * np_ / peak
    g = 1.0 - 1.0 / (0.15 * (peak - np_) + 1.0)
    return c + (np_ - c) * g


def srgb(c): return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(np.maximum(c, 0), 1 / 2.4) - 0.055)


def web_look(col):
    S, H = (0.96, 1.0, 1.05, 1.14), (1.05, 1.01, 0.94, 1.16)
    cL = float(col @ LUM)
    cg = cL + (col - cL) * H[3]
    t = min(max((cL - 0.02) / (0.6 - 0.02), 0.0), 1.0)
    t = t * t * (3 - 2 * t)
    cg = cg * (np.array(S[:3]) + (np.array(H[:3]) - np.array(S[:3])) * t)
    cg = np.maximum((cg - 0.42) * S[3] + 0.42, 0.0)
    return np.clip(cg, 0, 1)


def display(lin, exposure=10.0):
    c = np.clip(pbr_neutral(np.maximum(lin, 0) * exposure), 0, 1)
    return web_look(srgb(c))


def to255(c): return tuple(int(round(float(x) * 255)) for x in c)


def chroma(c):
    """藍黃比 B/R（線性）：>1 偏藍、<1 偏黃"""
    return float(c[2] / max(c[0], 1e-12))


def sun_vec(el_deg):
    e = math.radians(el_deg)
    return np.array([math.cos(e), 0.0, math.sin(e)])


def view_vec(el_deg, rel_az_deg):
    e, a = math.radians(el_deg), math.radians(rel_az_deg)
    return np.array([math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e)])


# ---------------------------------------------------------------- SkyHazeSkySource 1 的表（網頁 DIST_HAZE 的 hzC）
# 網頁：hzDh＝normalize(normalize(水平視線＋上×1e-4)＋上×0.035) → 地平線上 atan(0.035)＝2.0045°；hzC＝FlatSkyRadiance(gFlatCamH, hzDh)
#   ＝GetSkyRadiance（球面、鏡頭高度；uAzLimb、uAzFlatSS 預設 0）× SKY_SPECTRAL_RADIANCE_TO_LUMINANCE（相對亮度，大氣頂日光 1.7505）
HZ_TABLE_REL = os.path.join("ue", "Source", "AzrWeather", "Private", "Core", "AzrWebSkyHazeTable.inc")
HZ_H = [0.0, 0.25, 0.5, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 12.0, 14.0, 16.0]
HZ_EL0, HZ_ELSTEP, HZ_NEL = -30.0, 2.0, 61
HZ_NAZ = 9          # 相對太陽的方位 0、22.5、…、180°（左右對稱）
HZ_EL_VIEW = math.degrees(math.atan(0.035))


def hz_table():
    out = np.zeros((len(HZ_H), HZ_NEL, HZ_NAZ, 3))
    for i, h in enumerate(HZ_H):
        for j in range(HZ_NEL):
            s = sun_vec(HZ_EL0 + HZ_ELSTEP * j)
            for k in range(HZ_NAZ):
                out[i, j, k] = web_sky(h, view_vec(HZ_EL_VIEW, 180.0 * k / (HZ_NAZ - 1)), s, combined=True)[0]
    return out


def hz_table_text():
    t = hz_table()
    lines = [
        "// 由 tools/ue/sky_horizon_check.py --export 從 @takram/three-atmosphere assets/*.bin 產生，不要手改。",
        "//   網頁 DIST_HAZE 的天空色 hzC（地平線上 2.0045°，GetSkyRadiance 球面查表、米氏外插，× SKY_SPECTRAL_RADIANCE_TO_LUMINANCE 相對亮度）",
        "//   kWebHazeSky[鏡頭高度格（kWebHazeSkyHKm）][太陽仰角格（%g° 起每 %g°，%d 格）][相對太陽方位格（0～180°，每 22.5°）][RGB]" % (HZ_EL0, HZ_ELSTEP, HZ_NEL),
        "static const double kWebHazeSkyHKm[%d] = {%s};" % (len(HZ_H), ", ".join("%g" % h for h in HZ_H)),
        "static const float kWebHazeSky[%d][%d][%d][3] = {" % (len(HZ_H), HZ_NEL, HZ_NAZ),
    ]
    for i in range(len(HZ_H)):
        lines.append("  {")
        for j in range(HZ_NEL):
            lines.append("    {" + ", ".join("{%s}" % ", ".join(("%.5g" % v) + "f" if v != 0 else "0.f" for v in t[i, j, k]) for k in range(HZ_NAZ)) + "},")
        lines.append("  },")
    lines.append("};")
    return "\n".join(lines) + "\n"


def main():
    quiet = "--quiet" in sys.argv
    fails = 0
    if "--export" in sys.argv:
        path = os.path.join(ROOT, HZ_TABLE_REL)
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write(hz_table_text())
        print("寫入 " + path)
        return 0

    def check(ok, msg):
        nonlocal fails
        if not ok:
            fails += 1
            print("FAIL", msg)
        elif not quiet:
            print("  ok", msg)

    sun_el = 61.6       # 網頁 13:00、24°N 春分約 61.9°；UE 星曆 25.03°N 約 61.3°；取中間
    s = sun_vec(sun_el)
    h = 1000 * FT / 1000.0
    azs = (0, 45, 90, 135, 180, 225, 270, 315)

    # ---- 0. 查表讀法自我檢查：網頁的透射查表 vs 直接積分（同一份大氣）
    for mu in (1.0, 0.2, 0.035):
        tw = web_transmittance_top(R_BOT + h, mu)
        tu = ue_trans_to_sun(np.array([h]), np.array([mu]), n=400)[0]
        check(np.max(np.abs(tw - tu) / np.maximum(tu, 1e-6)) < 0.03, "透射查表讀法（mu %.3f）：查表 %s 積分 %s" % (mu, np.round(tw, 4), np.round(tu, 4)))
    # 瑞利單次散射：網頁查表的 (scattering − higher_order) vs UE 積分的瑞利單次（同相位、同日光）——兩邊大氣一樣時應相同
    v = view_vec(2.0, 90)
    r = R_BOT + h
    sc = web_lookup(SCAT, r, v[2], s[2], float(v @ s))[:3]
    ho = web_lookup(HIGH, r, v[2], s[2], float(v @ s))[:3]
    web_ss = (sc - ho) * phase_ray(float(v @ s)) * SKY2REL
    _, ue_ss, _, _ = ue_sky(h, v, s)
    ratio = ue_ss / web_ss
    if not quiet:
        print("  瑞利單次（2°、側光）：網頁查表 %s｜UE 積分 %s｜比 %s" % (np.round(web_ss, 4), np.round(ue_ss, 4), np.round(ratio, 3)))
    check(np.all(np.abs(ratio - 1.0) < 0.06), "瑞利單次散射兩邊相同（±6%）＝查表讀法與光譜換算對")
    smie_tab = web_lookup(SMIE, r, v[2], s[2], float(v @ s))[:3] * phase_cs(MIE_G, float(v @ s)) * SKY2REL
    _, _, ue_m_cs, _ = ue_sky(h, v, s, mie_phase="cs")
    mr = ue_m_cs / smie_tab
    if not quiet:
        print("  米氏單次（同上、相位都用 Cornette–Shanks）：網頁 single_mie 表 %s｜UE 積分 %s｜比 %s" % (np.round(smie_tab, 4), np.round(ue_m_cs, 4), np.round(mr, 3)))
    check(np.all(np.abs(mr - 1.0) < 0.06), "米氏單次散射（讀 single_mie 表、同相位）兩邊相同（±6%）")

    print("\n== 1,000 ft、太陽仰角 %.1f°、地平線上 2°：8 個方位（相對太陽 0＝朝太陽）的顯示值（sRGB 0～255）與藍黃比 B/R（線性）" % sun_el)
    print("   ROG 第七輪實拍（關雲、整列平均）：網頁 (231,244,253)、UE (255,255,244)")
    rows = {}
    variants = [
        ("web", "網頁（外插米氏＝實際執行）", lambda vv: web_sky(h, vv, s, combined=True)[0]),
        ("web_true", "網頁讀 single_mie 表（不外插）", lambda vv: web_sky(h, vv, s, combined=False)[0]),
        ("ue", "UE 現況（HG、光譜補正開）", lambda vv: ue_sky(h, vv, s)[0]),
        ("ue_cs", "UE 但米氏相位改 Cornette–Shanks", lambda vv: ue_sky(h, vv, s, mie_phase="cs")[0]),
        ("ue_nospec", "UE 光譜補正關（第五輪）", lambda vv: ue_sky(h, vv, s, spectral=False)[0]),
    ]
    for key, label, fn in variants:
        vals = [fn(view_vec(2.0, a)) for a in azs]
        rows[key] = vals
        mean = np.mean(vals, axis=0)
        line = "   %-28s 平均 %s B/R %.3f｜" % (label, to255(display(mean)), chroma(mean))
        line += " ".join("%d°%s" % (a, to255(display(c))) for a, c in zip(azs, vals))
        print(line)

    def mean_of(k): return np.mean(rows[k], axis=0)

    web, web_true, ue, ue_cs = mean_of("web"), mean_of("web_true"), mean_of("ue"), mean_of("ue_cs")
    print("\n== 拆解（8 方位平均的線性值；B/R 越大越藍）")
    print("   網頁實際 %s B/R %.3f；網頁讀真米氏 %s B/R %.3f → 米氏外插讓網頁 B/R ×%.3f、亮度 ×%.3f" % (
        np.round(web, 4), chroma(web), np.round(web_true, 4), chroma(web_true), chroma(web) / chroma(web_true), float(web @ LUM) / float(web_true @ LUM)))
    print("   UE HG %s B/R %.3f；UE CS %s B/R %.3f → HG 比 CS 亮 ×%.3f、B/R ×%.3f" % (
        np.round(ue, 4), chroma(ue), np.round(ue_cs, 4), chroma(ue_cs), float(ue @ LUM) / float(ue_cs @ LUM), chroma(ue) / chroma(ue_cs)))
    print("   UE CS vs 網頁真米氏（剩下＝多重散射近似）：亮度 ×%.3f、B/R ×%.3f" % (float(ue_cs @ LUM) / float(web_true @ LUM), chroma(ue_cs) / chroma(web_true)))
    print("   合計 UE ÷ 網頁實際：亮度 ×%.3f、B/R ×%.3f" % (float(ue @ LUM) / float(web @ LUM), chroma(ue) / chroma(web)))

    # 各成分（側光 90°）
    v = view_vec(2.0, 90)
    tot, wr, wm = web_sky(h, v, s, combined=True)
    _, wr2, wm2 = web_sky(h, v, s, combined=False)
    ut, ur_, um_, ums_ = ue_sky(h, v, s)
    print("\n== 側光 90° 的成分（線性）")
    print("   網頁：瑞利＋多次 %s｜米氏（外插）%s｜米氏（真）%s" % (np.round(wr, 4), np.round(wm, 4), np.round(wm2, 4)))
    print("   UE  ：瑞利單次 %s｜米氏單次（HG）%s｜多重散射 %s" % (np.round(ur_, 4), np.round(um_, 4), np.round(ums_, 4)))
    print("   米氏外插的顏色（÷亮度）%s；真米氏 %s" % (np.round(wm / float(wm @ LUM), 3), np.round(wm2 / float(wm2 @ LUM), 3)))

    # 天頂、11° 的對照（ROG：越往上越接近）
    print("\n== 往上幾個角度（8 方位平均）：網頁 vs UE 顯示值")
    for el in (2.0, 5.0, 11.0, 30.0, 60.0):
        wv = np.mean([web_sky(h, view_vec(el, a), s)[0] for a in azs], 0)
        uv = np.mean([ue_sky(h, view_vec(el, a), s)[0] for a in azs], 0)
        uc = np.mean([ue_sky(h, view_vec(el, a), s, mie_phase="cs")[0] for a in azs], 0)
        print("   %4.0f°：網頁 %s B/R %.3f｜UE %s B/R %.3f（亮 ×%.2f）｜UE 改 CS %s B/R %.3f（亮 ×%.2f）" % (
            el, to255(display(wv)), chroma(wv), to255(display(uv)), chroma(uv), float(uv @ LUM) / float(wv @ LUM),
            to255(display(uc)), chroma(uc), float(uc @ LUM) / float(wv @ LUM)))

    # 能用 UE 參數補的部分：米氏散射倍率與顏色（SkyMiePhaseFix）
    nu_list = [float(view_vec(2.0, a) @ s) for a in azs]
    ratio_cs_hg = [phase_cs(MIE_G, c) / phase_hg(MIE_G, c) for c in nu_list]
    print("\n== Cornette–Shanks ÷ HG（地平線上 2° 這 8 個方位）：%s；平均 %.3f" % (" ".join("%.3f" % x for x in ratio_cs_hg), sum(ratio_cs_hg) / len(ratio_cs_hg)))

    # 檢查：第八輪的結論（數字見上面）。ROG 實拍 UE (255,255,244) vs 網頁 (231,244,253)：UE 偏黃「而且」偏亮。
    #   這裡的模擬只重現「偏黃一點」（B/R ×0.96），亮度反而暗 5%，米氏外插與相位的影響都 < 1%
    #   → 兩邊大氣的設定差不是主因（排除），實拍的偏黃偏亮要從模擬以外的地方找（UE 高度霧蓋到天空、曝光、實機才有的項目）
    lum_r, br_r = float(ue @ LUM) / float(web @ LUM), chroma(ue) / chroma(web)
    check(chroma(ue) < chroma(web), "UE 地平線上 2° 比網頁偏黃（B/R 小）：方向和 ROG 實拍相同")
    check(0.90 < lum_r < 1.0 and 0.93 < br_r < 1.0,
          "大氣設定差只讓 UE 暗 ≤10%、B/R 少 ≤7%（排除大氣參數是主因：實拍 UE 比網頁亮、黃得多）")
    check(abs(chroma(web) / chroma(web_true) - 1.0) < 0.01, "網頁的米氏外插對地平線上 2° 的顏色影響 < 1%（排除）")
    check(float(ue @ LUM) > float(ue_cs @ LUM), "UE 的 HG 米氏在側光比 Cornette–Shanks 亮")
    # SkyHazeSkySource 1 的表和這裡算的一致
    cur = open(os.path.join(ROOT, HZ_TABLE_REL), encoding="utf-8").read() if os.path.isfile(os.path.join(ROOT, HZ_TABLE_REL)) else ""
    check(cur == hz_table_text(), "AzrWebSkyHazeTable.inc 和查表重算的一致（不一致：python3 -I tools/ue/sky_horizon_check.py --export）")
    # 參考值給 C++ 測試（weather_params_test 的 WebHazeSkyRel）：1,000 ft、太陽 61.6°、相對方位 90°
    ref = web_sky(h, view_vec(HZ_EL_VIEW, 90.0), s, combined=True)[0]
    if not quiet:
        print("  C++ 測試參考值 hzC(0.3048 km, 61.6°, 90°) ＝ (%.6g, %.6g, %.6g)" % tuple(ref))
    print("\n== %s：%d 項失敗" % ("全部通過" if fails == 0 else "有失敗", fails))
    return 0 if fails == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
