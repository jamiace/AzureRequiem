"""離線試算 UE 的天空顏色（不需要顯示卡、不需要開 Unreal）。

做法照 UE SkyAtmosphere（Hillaire 2020）公開的模型：球面大氣、瑞利＋米氏＋臭氧帶、透射查表、等向多重散射查表，
曝光與色調映射照 UE 預設的後製（白平衡 → 擴色域 → 調色 → Film 曲線 → sRGB）。
是照公開論文與記得的引擎寫法重寫的，沒有拿引擎原始碼逐行對過；多重散射用 64 個方向（引擎預設較省）。
雲、海只有色塊等級的估算（見 cloud_swatches、sea_radiance 的說明）。單位：km、lux、cd/m²。
"""
import copy
import numpy as np
from numba import njit, prange

RB = 6360.0
PI = np.pi

# 元件層級的參數：名稱照 UE 屬性。沒寫到的都是 UE 預設值
DEFAULT = {
    "SunElevationDeg": 45.0,
    "DirectionalLight": {"Intensity": 120000.0, "LightColor": [1.0, 1.0, 1.0], "CloudScatteredLuminanceScale": [1.0, 1.0, 1.0]},
    "SkyAtmosphere": {
        "RayleighScattering": [0.175287, 0.409607, 1.0], "RayleighScatteringScale": 0.0331, "RayleighExponentialDistribution": 8.0,
        "MieScattering": [1.0, 1.0, 1.0], "MieScatteringScale": 0.003996, "MieAbsorption": [1.0, 1.0, 1.0], "MieAbsorptionScale": 0.000444,
        "MieAnisotropy": 0.8, "MieExponentialDistribution": 1.2,
        "OtherAbsorption": [0.345561, 1.0, 0.045189], "OtherAbsorptionScale": 0.001881, "OtherTentTipAltitude": 25.0, "OtherTentWidth": 15.0,
        "AtmosphereHeight": 60.0, "MultiScatteringFactor": 1.0, "GroundAlbedoLinear": 0.1,
        "SkyAndAerialPerspectiveLuminanceFactor": [1.0, 1.0, 1.0], "AerialPespectiveViewDistanceScale": 1.0},
    # 雲和海不是 UE 屬性，是本專案材質旋鈕的倍率：CloudAmbient＝CloudRealAmbient ÷ 現行值、OceanReflection＝同名參數（現行 0.4）
    "Material": {"CloudAmbient": 1.0, "CloudAmbientColor": [1.0, 1.0, 1.0], "OceanReflection": 0.4},
    "PostProcess": {
        "FixedEV100": 12.743, "AutoExposureBias": 0.0, "WhiteTemp": 6500.0,
        "ColorSaturation": 1.0, "ColorContrast": 1.0, "ColorGamma": 1.0, "ColorGain": [1.0, 1.0, 1.0],
        "ColorSaturationShadows": 1.0, "ColorSaturationHighlights": 1.0,
        "ColorGainShadows": [1.0, 1.0, 1.0], "ColorGainMidtones": [1.0, 1.0, 1.0], "ColorGainHighlights": [1.0, 1.0, 1.0],
        "ColorCorrectionShadowsMax": 0.09, "ColorCorrectionHighlightsMin": 0.5, "ColorCorrectionHighlightsMax": 1.0,
        "BlueCorrection": 0.6, "ExpandGamut": 1.0,
        "FilmSlope": 0.88, "FilmToe": 0.55, "FilmShoulder": 0.26, "FilmBlackClip": 0.0, "FilmWhiteClip": 0.04},
}


def merged(over):
    p = copy.deepcopy(DEFAULT)
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(p.get(k), dict):
            p[k].update(v)
        elif k in p:
            p[k] = v
    return p


# ---------------------------------------------------------------- 大氣
@njit(cache=True)
def _ext(h, A, sR, sM, ext):
    """A＝打包的大氣參數。填瑞利散射、米氏散射、總消光"""
    h = max(h, 0.0)
    dR = np.exp(-h / A[3]); dM = np.exp(-h / A[10])
    dO = max(0.0, 1.0 - abs(h - A[14]) / A[15])
    for c in range(3):
        sR[c] = A[c] * dR
        sM[c] = A[4 + c] * dM
        ext[c] = sR[c] + sM[c] + A[7 + c] * dM + A[11 + c] * dO


@njit(cache=True)
def _dtop(r, mu, RT):
    return max(0.0, -r * mu + np.sqrt(max(0.0, r * r * (mu * mu - 1.0) + RT * RT)))


@njit(cache=True)
def _dground(r, mu):
    d = r * r * (mu * mu - 1.0) + RB * RB
    if mu >= 0.0 or d < 0.0:
        return -1.0
    return -r * mu - np.sqrt(d)


@njit(cache=True, parallel=True)
def _trans_lut(A, NR=48, NM=192, n=60):
    RT = RB + A[16]
    H = np.sqrt(RT * RT - RB * RB)
    T = np.zeros((NR, NM, 3))
    for i in prange(NR):
        sR = np.zeros(3); sM = np.zeros(3); e = np.zeros(3)
        rho = H * i / (NR - 1)
        r = np.sqrt(rho * rho + RB * RB)
        dmin, dmax = RT - r, rho + H
        for j in range(NM):
            d = dmin + (dmax - dmin) * j / (NM - 1)
            mu = 1.0 if d == 0.0 else min(1.0, max(-1.0, (H * H - rho * rho - d * d) / (2 * r * d)))
            od = np.zeros(3); dt = d / n
            for k in range(n):
                t = (k + 0.5) * dt
                _ext(np.sqrt(r * r + t * t + 2 * r * mu * t) - RB, A, sR, sM, e)
                for c in range(3):
                    od[c] += e[c] * dt
            for c in range(3):
                T[i, j, c] = np.exp(-od[c])
    return T


@njit(cache=True)
def _T(T, r, mu, RT, out):
    NR, NM = T.shape[0], T.shape[1]
    H = np.sqrt(RT * RT - RB * RB)
    rho = np.sqrt(max(0.0, r * r - RB * RB))
    d = _dtop(r, mu, RT)
    dmin, dmax = RT - r, rho + H
    x = min(max(rho / H, 0.0), 1.0) * (NR - 1)
    y = min(max((d - dmin) / max(dmax - dmin, 1e-9), 0.0), 1.0) * (NM - 1)
    i = min(int(x), NR - 2); j = min(int(y), NM - 2); fx = x - i; fy = y - j
    for c in range(3):
        out[c] = (T[i, j, c] * (1 - fy) + T[i, j + 1, c] * fy) * (1 - fx) + (T[i + 1, j, c] * (1 - fy) + T[i + 1, j + 1, c] * fy) * fx


@njit(cache=True, parallel=True)
def _ms_lut(A, T, albedo, NMS=24, ND=8, n=20, even=False, NH=0):
    RT = RB + A[16]
    NH = NH if NH > 0 else NMS
    out = np.zeros((NH, NMS, 3))
    for ij in prange(NH * NMS):
        i = ij // NMS; j = ij % NMS
        r = RB + 0.01 + (A[16] - 0.02) * (i / (NMS - 1)) ** 1.5
        mus = -1.0 + 2.0 * j / (NMS - 1)
        # 太陽在地平線附近的格子要密
        mus = np.sign(mus) * abs(mus) ** 2.0
        if even:      # 引擎的格子：海拔、太陽高度都等距（r.SkyAtmosphere.MultiScatteringLUT.HighQuality 1 仍是這種格子，只是方向取得多）
            r = RB + A[16] * (i + 0.5) / NH; mus = -1.0 + 2.0 * (j + 0.5) / NMS      # 引擎算的是格子中心：預設 32 格、一格 1.9 km，最底下那格是 0.94 km 高，貼海的空氣讀到的就是那裡的值（12-27）。以前當成 0 m，低太陽貼海少了三成綠
        L2 = np.zeros(3); F = np.zeros(3); sR = np.zeros(3); sM = np.zeros(3); e = np.zeros(3); Ts = np.zeros(3)
        ss = np.sqrt(max(0.0, 1 - mus * mus))
        for a in range(ND):
            mv = -1.0 + 2.0 * (a + 0.5) / ND
            sv = np.sqrt(1 - mv * mv)
            for b in range(ND):
                ph = 2 * np.pi * (b + 0.5) / ND
                cosvs = mv * mus + sv * ss * np.cos(ph)
                dg = _dground(r, mv)
                d = dg if dg > 0 else _dtop(r, mv, RT)
                dt = d / n
                th = np.ones(3)
                for k in range(n):
                    t = (k + 0.3) * dt
                    r2 = np.sqrt(r * r + t * t + 2 * r * mv * t)
                    _ext(r2 - RB, A, sR, sM, e)
                    mu2 = (r * mus + t * cosvs) / r2
                    if _dground(r2, mu2) > 0:
                        Ts[:] = 0.0
                    else:
                        _T(T, r2, mu2, RT, Ts)
                    for c in range(3):
                        st = np.exp(-e[c] * dt); s = sR[c] + sM[c]
                        w = th[c] * (1 - st) / max(e[c], 1e-12)
                        L2[c] += w * s * Ts[c] / (4 * np.pi)
                        F[c] += w * s
                        th[c] *= st
                if dg > 0:
                    mu2 = (r * mus + d * cosvs) / RB
                    if mu2 > 0:
                        _T(T, RB, mu2, RT, Ts)
                        for c in range(3):
                            L2[c] += th[c] * Ts[c] * mu2 * albedo / np.pi
        for c in range(3):
            l = L2[c] / (ND * ND); f = F[c] / (ND * ND)
            out[i, j, c] = l / (1 - f)
    return out


@njit(cache=True, parallel=True)
def _ms_lut_ue(A, T, albedo):
    """引擎預設的多重散射表：32×32 格（太陽高度、海拔都等距）、只往正上和正下兩個方向各取 15 點。
    比 _ms_lut 粗很多：太陽貼著地平線時，貼海那一條會比較紅、比較藍，日落要用這一份才和實拍對得上（2026-12-25，5 張實拍）"""
    RT = RB + A[16]; N = 32; n = 15
    out = np.zeros((N, N, 3))
    for ij in prange(N * N):
        i = ij // N; j = ij % N
        r = RB + 0.001 + (A[16] - 0.002) * i / (N - 1); mus = -1.0 + 2.0 * j / (N - 1)
        L2 = np.zeros(3); F = np.zeros(3); sR = np.zeros(3); sM = np.zeros(3); e = np.zeros(3); Ts = np.zeros(3)
        for a in range(2):
            mv = 1.0 if a == 0 else -1.0
            d = RT - r if a == 0 else r - RB
            th = np.ones(3); t = 0.0
            for k in range(n):
                nt = d * (k + 0.3) / n; dt = nt - t; t = nt; r2 = r + mv * t
                _ext(r2 - RB, A, sR, sM, e)
                if _dground(r2, mus) > 0:
                    Ts[:] = 0.0
                else:
                    _T(T, r2, mus, RT, Ts)
                for c in range(3):
                    st = np.exp(-e[c] * dt); s = sR[c] + sM[c]; w = th[c] * (1 - st) / max(e[c], 1e-12)
                    L2[c] += w * s * Ts[c] / (4 * np.pi); F[c] += w * s; th[c] *= st
            if a == 1 and mus > 0:
                _T(T, RB, mus, RT, Ts)
                for c in range(3):
                    L2[c] += th[c] * Ts[c] * mus * albedo / np.pi
        for c in range(3):
            out[i, j, c] = L2[c] / 2 / (1 - F[c] / 2)
    return out


def _ms_resample(M, top, N=192, centre=False):
    """把引擎的等距表換成 _MS 讀的格子（中間直線內插）"""
    k = M.shape[0] - 1; q = np.arange(N) / (N - 1)
    if centre:      # 格子中心，不到第一格中心的都讀第一格
        kh, kw = M.shape[0], M.shape[1]; m = 2 * q - 1
        x = np.clip((0.01 + (top - 0.02) * q ** 1.5) / top * kh - 0.5, 0, kh - 1); y = np.clip((np.sign(m) * m * m + 1) / 2 * kw - 0.5, 0, kw - 1)
        i = np.minimum(x.astype(int), kh - 2); j = np.minimum(y.astype(int), kw - 2); fx = (x - i)[:, None, None]; fy = (y - j)[None, :, None]; g = lambda a, b: M[np.ix_(a, b)]
        return (g(i, j) * (1 - fy) + g(i, j + 1) * fy) * (1 - fx) + (g(i + 1, j) * (1 - fy) + g(i + 1, j + 1) * fy) * fx
    x = np.clip((0.01 + (top - 0.02) * q ** 1.5 - 0.001) / (top - 0.002), 0, 1) * k; m = 2 * q - 1; y = (np.sign(m) * m * m + 1) / 2 * k
    i = np.minimum(x.astype(int), k - 1); j = np.minimum(y.astype(int), k - 1); fx = (x - i)[:, None, None]; fy = (y - j)[None, :, None]; g = lambda a, b: M[np.ix_(a, b)]
    return (g(i, j) * (1 - fy) + g(i, j + 1) * fy) * (1 - fx) + (g(i + 1, j) * (1 - fy) + g(i + 1, j + 1) * fy) * fx


@njit(cache=True)
def _MS(M, h, mus, top, out):
    NMS = M.shape[0]
    x = min(max((h - 0.01) / (top - 0.02), 0.0), 1.0) ** (1 / 1.5) * (NMS - 1)
    y = (np.sign(mus) * np.sqrt(abs(mus)) + 1) * 0.5 * (NMS - 1)
    i = min(int(x), NMS - 2); j = min(max(int(y), 0), NMS - 2); fx = x - i; fy = y - j
    for c in range(3):
        out[c] = (M[i, j, c] * (1 - fy) + M[i, j + 1, c] * fy) * (1 - fx) + (M[i + 1, j, c] * (1 - fy) + M[i + 1, j + 1, c] * fy) * fx


@njit(cache=True, parallel=True)
def _scatter(dirs, dist, h0, sun, A, T, M, msf, g, apScale, n):
    """dirs (N,3) z 向上；dist>0＝只算到那個距離（大氣透視），<=0＝算到地面或大氣頂。回傳 (散射 L（日照 1）, 透射)"""
    N = dirs.shape[0]; RT = RB + A[16]
    L = np.zeros((N, 3)); TH = np.ones((N, 3))
    for q in prange(N):
        sR = np.zeros(3); sM = np.zeros(3); e = np.zeros(3); Ts = np.zeros(3); ms = np.zeros(3); th = np.ones(3)
        r = RB + h0; mv = dirs[q, 2]
        cosvs = dirs[q, 0] * sun[0] + dirs[q, 1] * sun[1] + dirs[q, 2] * sun[2]
        dg = _dground(r, mv)
        d = dg if dg > 0 else _dtop(r, mv, RT)
        k_ap = 1.0
        if dist[q] > 0:
            d = min(d, dist[q]); k_ap = apScale
        pR = 3.0 / (16 * np.pi) * (1 + cosvs * cosvs)
        pM = (1 - g * g) / (4 * np.pi * max(1e-6, 1 + g * g - 2 * g * cosvs) ** 1.5)
        prev = 0.0
        for k in range(n):
            t1 = d * ((k + 1) / n) ** 2; t = prev + (t1 - prev) * 0.5; dt = (t1 - prev); prev = t1
            r2 = np.sqrt(r * r + t * t + 2 * r * mv * t)
            _ext(r2 - RB, A, sR, sM, e)
            mu2 = (r * sun[2] + t * cosvs) / r2
            if _dground(r2, mu2) > 0:
                Ts[:] = 0.0
            else:
                _T(T, r2, mu2, RT, Ts)
            _MS(M, r2 - RB, mu2, A[16], ms)
            for c in range(3):
                S = Ts[c] * (sR[c] * pR + sM[c] * pM) + msf * ms[c] * (sR[c] + sM[c])
                st = np.exp(-e[c] * dt * k_ap)
                L[q, c] += th[c] * S * (1 - st) / max(e[c], 1e-12)
                th[c] *= st
        TH[q] = th
    return L, TH


class Sky:
    def __init__(self, over, fast=False, ue=False, ue_hq=0):      # ue_hq＝引擎表的邊長（r.SkyAtmosphere.MultiScatteringLUT.Width、.Height；HighQuality 1、SampleCount 30）
        """ue＝多重散射照引擎的粗表算（見 _ms_lut_ue）；fast＝查表用低解析度（找參數時用；和細的差多少見 README）"""
        self.p = p = merged(over)
        a = p["SkyAtmosphere"]
        v = np.array
        A = np.zeros(17)
        A[0:3] = v(a["RayleighScattering"]) * a["RayleighScatteringScale"]; A[3] = a["RayleighExponentialDistribution"]
        A[4:7] = v(a["MieScattering"]) * a["MieScatteringScale"]; A[7:10] = v(a["MieAbsorption"]) * a["MieAbsorptionScale"]
        A[10] = a["MieExponentialDistribution"]
        A[11:14] = v(a["OtherAbsorption"]) * a["OtherAbsorptionScale"]; A[14] = a["OtherTentTipAltitude"]; A[15] = a["OtherTentWidth"]
        A[16] = a["AtmosphereHeight"]
        self.A = A
        self.T = _trans_lut(A, 32, 96, 40) if fast else _trans_lut(A)
        g = float(a["GroundAlbedoLinear"])
        self.M = _ms_resample(_ms_lut(A, self.T, g, int(np.atleast_1d(ue_hq)[0]), 8, 30, True, int(np.atleast_1d(ue_hq)[-1])), A[16], centre=True) if ue_hq else _ms_resample(_ms_lut_ue(A, self.T, g), A[16]) if ue else _ms_lut(A, self.T, g, 16, 6, 14) if fast else _ms_lut(A, self.T, g)
        el = np.radians(p["SunElevationDeg"])
        self.sun = np.array([np.cos(el), 0.0, np.sin(el)])      # 太陽固定在方位 0
        L = p["DirectionalLight"]
        self.E = np.array(L["LightColor"]) * L["Intensity"]
        self.fac = np.array(a["SkyAndAerialPerspectiveLuminanceFactor"])

    def _run(self, dirs, dist, h, ap, n):
        a = self.p["SkyAtmosphere"]
        return _scatter(np.ascontiguousarray(dirs), dist, float(h), self.sun, self.A, self.T, self.M,
                        float(a["MultiScatteringFactor"]), float(a["MieAnisotropy"]), float(ap), n)

    def sky(self, az, el, h=0.3, n=48):
        """方位 az（0＝太陽方向）、仰角 el（度）的天空亮度 cd/m²"""
        d = dirs(az, el)
        sh = d.shape[:-1]
        L, _ = self._run(d.reshape(-1, 3), np.zeros(d.size // 3), h, 1.0, n)
        return (L * self.E * self.fac).reshape(sh + (3,))

    def aerial(self, az, el, dist, h=0.3, n=24):
        d = dirs(az, el); sh = d.shape[:-1]
        dist = np.broadcast_to(dist, sh).reshape(-1).astype(float)
        L, th = self._run(d.reshape(-1, 3), np.ascontiguousarray(dist), h, self.p["SkyAtmosphere"]["AerialPespectiveViewDistanceScale"], n)
        return (L * self.E * self.fac).reshape(sh + (3,)), th.reshape(sh + (3,))

    def sun_trans(self, h):
        """高度 h 收到的日光透射（被地球擋住＝0）"""
        out = np.zeros(3); r = RB + h
        if _dground(r, self.sun[2]) <= 0:
            _T(self.T, r, self.sun[2], RB + self.A[16], out)
        return out

    def irradiance(self, h=0.0):
        """朝上的天光照度（不含直射日光）lux"""
        el = np.degrees(np.arcsin((np.arange(8) + 0.5) / 8)); az = np.arange(16) * 22.5
        AZ, EL = np.meshgrid(az, el)
        L = self.sky(AZ, EL, h, 24)
        return (L * np.sin(np.radians(EL))[..., None]).mean((0, 1)) * 2 * PI

    def display(self, L):
        P = self.p["PostProcess"]
        return post(np.asarray(L, float) * 2.0 ** (P["AutoExposureBias"] - P["FixedEV100"]), P)


def dirs(az, el):
    az, el = np.broadcast_arrays(np.radians(np.asarray(az, float)), np.radians(np.asarray(el, float)))
    return np.stack([np.cos(el) * np.cos(az), np.cos(el) * np.sin(az), np.sin(el)], -1)


# ---------------------------------------------------------------- 後製（UE 預設的 Film 色調映射）
S2X = np.array([[0.4123908, 0.3575843, 0.1804808], [0.2126390, 0.7151687, 0.0721923], [0.0193308, 0.1191948, 0.9505322]])
D65D60 = np.array([[1.01303, 0.00610531, -0.014971], [0.00769823, 0.998165, -0.00503203], [-0.00284131, 0.00468516, 0.924507]])
X2AP1 = np.array([[1.6410233797, -0.3248032942, -0.2364246952], [-0.6636628587, 1.6153315917, 0.0167563477], [0.0117218943, -0.0082844420, 0.9883948585]])
AP02X = np.array([[0.9525523959, 0, 0.0000936786], [0.3439664498, 0.7281660966, -0.0721325464], [0, 0, 1.0088251844]])
S2AP1 = X2AP1 @ D65D60 @ S2X
AP12S = np.linalg.inv(S2AP1)
AP12AP0 = np.linalg.inv(AP02X) @ np.linalg.inv(X2AP1)
AP02AP1 = np.linalg.inv(AP12AP0)
Y1 = np.array([0.2722287168, 0.6740817658, 0.0536895174])
WIDE = np.array([[0.5441691, 0.2395926, 0.1666943], [0.2394656, 0.7021530, 0.0583814], [-0.0023439, 0.0361834, 1.0552183]])
EXPM = X2AP1 @ WIDE @ AP12S
BC = AP02AP1 @ np.array([[0.9404372683, -0.0183068787, 0.0778696104], [0.0083786969, 0.8286599939, 0.1629613092], [0.0005471261, -0.0008833746, 1.0003362486]]) @ AP12AP0
BCI = np.linalg.inv(BC)
BRAD = np.array([[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]])


def _white(temp):
    t = temp
    if t < 4000:
        u = (0.860117757 + 1.54118254e-4 * t + 1.28641212e-7 * t * t) / (1 + 8.42420235e-4 * t + 7.08145163e-7 * t * t)
        v = (0.317398726 + 4.22806245e-5 * t + 4.20481691e-8 * t * t) / (1 - 2.89741816e-5 * t + 1.61456053e-7 * t * t)
        x, y = 3 * u / (2 * u - 8 * v + 4), 2 * v / (2 * u - 8 * v + 4)
    else:
        t = t * 1.4388 / 1.438
        x = 0.244063 + (0.09911e3 + (2.9678e6 - 4.6070e9 / t) / t) / t if t <= 7000 else 0.237040 + (0.24748e3 + (1.9018e6 - 2.0064e9 / t) / t) / t
        y = -3 * x * x + 2.87 * x - 0.275
    return np.array([x / y, 1, (1 - x - y) / y])


def white_balance(temp):
    a = BRAD @ _white(temp); b = BRAD @ np.array([0.3127 / 0.3290, 1, 0.3583 / 0.3290])
    return np.linalg.inv(S2X) @ np.linalg.inv(BRAD) @ np.diag(b / a) @ BRAD @ S2X


def _ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _cc(c, sat, con, gam, gain):
    l = (c @ Y1)[..., None]
    c = np.maximum(0, l + (c - l) * np.asarray(sat))
    c = np.maximum(c / 0.18, 0) ** np.asarray(con) * 0.18
    return c ** (1 / np.asarray(gam)) * np.asarray(gain)


def _film(ap1, P):
    a = np.maximum(ap1 @ AP12AP0.T, 0)
    mx, mn = a.max(-1), a.min(-1)
    sat = (np.maximum(mx, 1e-10) - np.maximum(mn, 1e-10)) / np.maximum(mx, 1e-2)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    yc = (r + g + b + 1.75 * np.sqrt(np.maximum(b * (b - g) + g * (g - r) + r * (r - b), 0))) / 3
    x = (sat - 0.4) / 0.2; t = np.maximum(1 - abs(x / 2), 0)
    gg = 0.05 * 0.5 * (1 + np.sign(x) * (1 - t * t)); mid = 0.08
    glow = np.where(yc <= 2 / 3 * mid, gg, np.where(yc >= 2 * mid, 0, gg * (mid / np.maximum(yc, 1e-6) - 0.5)))
    a = a * (1 + glow)[..., None]
    hue = np.degrees(np.arctan2(np.sqrt(3.0) * (g - b), 2 * r - g - b))
    hw = _ss(0, 1, 1 - abs(2 * hue / 135)) ** 2
    a[..., 0] += hw * sat * (0.03 - a[..., 0]) * 0.18
    w = np.maximum(0, a @ AP02AP1.T)
    l = (w @ Y1)[..., None]; w = l + (w - l) * 0.96
    S, To, Sh, Bk, Wh = P["FilmSlope"], P["FilmToe"], P["FilmShoulder"], P["FilmBlackClip"], P["FilmWhiteClip"]
    ts, ss = 1 + Bk - To, 1 + Wh - Sh
    if To > 0.8:
        tm = (1 - To - 0.18) / S + np.log10(0.18)
    else:
        bt = (0.18 + Bk) / ts - 1
        tm = np.log10(0.18) - 0.5 * np.log((1 + bt) / (1 - bt)) * (ts / S)
    sm = (1 - To) / S - tm; shm = Sh / S - sm
    lg = np.log10(np.maximum(w, 1e-10)); st = S * (lg + sm)
    toe = np.where(lg < tm, -Bk + 2 * ts / (1 + np.exp(np.clip(-2 * S / ts * (lg - tm), -60, 60))), st)
    sho = np.where(lg > shm, 1 + Wh - 2 * ss / (1 + np.exp(np.clip(2 * S / ss * (lg - shm), -60, 60))), st)
    t = np.clip((lg - tm) / (shm - tm), 0, 1)
    if shm < tm:
        t = 1 - t
    t = (3 - 2 * t) * t * t
    o = toe + (sho - toe) * t
    l = (o @ Y1)[..., None]
    return np.maximum(0, l + (o - l) * 0.93)


def post(lin, P):
    """曝光後的線性 sRGB → 畫面 sRGB 0～1（沒有泛光、暗角、顆粒、局部曝光）"""
    c = lin
    if abs(P["WhiteTemp"] - 6500) > 1:
        c = c @ (white_balance(P["WhiteTemp"]) @ np.linalg.inv(white_balance(6500.0))).T
    c = c @ S2AP1.T
    l = np.maximum(c @ Y1, 1e-10)
    ch = ((c / l[..., None] - 1) ** 2).sum(-1)
    k = (1 - np.exp2(-4 * ch)) * (1 - np.exp2(-4 * P["ExpandGamut"] * l * l))
    c = c + (c @ EXPM.T - c) * k[..., None]
    l = c @ Y1
    g = np.asarray(P["ColorGain"], float)
    sat, con, gam = P["ColorSaturation"], P["ColorContrast"], P["ColorGamma"]
    sw = 1 - _ss(0, P["ColorCorrectionShadowsMax"], l); hw = _ss(P["ColorCorrectionHighlightsMin"], P["ColorCorrectionHighlightsMax"], l)
    c = (_cc(c, sat * P["ColorSaturationShadows"], con * P.get("ColorContrastShadows", 1), gam, g * np.asarray(P["ColorGainShadows"])) * sw[..., None]
         + _cc(c, sat, con, gam, g * np.asarray(P["ColorGainMidtones"])) * (1 - sw - hw)[..., None]
         + _cc(c, sat * P["ColorSaturationHighlights"], con, gam, g * np.asarray(P["ColorGainHighlights"])) * hw[..., None])
    c = c + (c @ BC.T - c) * P["BlueCorrection"]
    c = _film(c, P)
    c = c + (c @ BCI.T - c) * P["BlueCorrection"]
    c = np.clip(c @ AP12S.T, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


# ---------------------------------------------------------------- 雲、海的粗估
def cloud_swatches(s, h_cloud=2.0, az=40.0, el=12.0, dist=15.0, h_cam=0.3):
    """厚雲四種顏色（cd/m²）：亮邊（背光透亮）、受光面、過渡、暗面。係數是假設，不是算出來的：
    受光面＝日光 ×0.75/π×0.7、亮邊 ×1.6/π、過渡 ×0.15/π、暗面 ×0.01/π，各加天光 E_sky/π ×0.5／0.5／0.4／0.25。
    暗面係數用 r14 日落實拍的雲腹 (43,40,56) 對過一次，其他沒有對過"""
    L = s.p["DirectionalLight"]
    e = s.E * np.array(L["CloudScatteredLuminanceScale"]) * s.sun_trans(h_cloud) / PI
    a = s.irradiance(h_cloud) / PI * s.p["Material"]["CloudAmbient"] * np.array(s.p["Material"]["CloudAmbientColor"])
    raw = np.stack([e * 1.6 + a * 0.5, e * 0.52 + a * 0.5, e * 0.15 + a * 0.4, e * 0.01 + a * 0.25])
    ins, th = s.aerial(az, el, dist, h_cam)
    return raw * th + ins


def skydip(h):
    """大氣那顆球的海平線在平視線下幾度（h＝km）。只算天空顏色用；海、雲、島都是平的，海平線在 0 度"""
    return np.degrees(np.arctan(np.sqrt(h * (2 * RB + h)) / RB))


# 以下四個同 ue/Shaders/AzrFlatSky.ush，改了要一起改。sunel＝打光用的太陽仰角（度），h＝km
def flatk(sunel):
    """天空抬幾成：太陽 5 度以下 1，15 度以上 0"""
    x = np.clip((np.sin(np.radians(sunel)) - .0872) / (.2588 - .0872), 0, 1); return float(1 - x * x * (3 - 2 * x))


def flatalt(h, k):
    """算天空顏色時當作飛多高（km）"""
    return h / (1 + k * h / 8.860)


def lift(el, h, k):
    """畫面上的仰角 → 去大氣裡查的仰角"""
    e = np.maximum(el, 0.); f = np.clip(1 - np.radians(e) / .70, 0, 1)
    return e - k * (skydip(h) - np.degrees(.0009)) * f * f


def flatel(el, h, k, sun=False):
    """畫面上的仰角（或太陽、月亮的仰角）→ 重算的那張表裡的仰角（鏡頭在 flatalt(h, k)）。照海平線到天頂的比例對，同 AzrSkyView.usf 和 AzrCloudPass.cpp 的 FlatSkyLight"""
    q = lift(el, h, k) + (np.minimum(el, 0.) if sun else 0.); keep = k * max(skydip(min(h, .122)) - np.degrees(.0009), 0.) * np.clip(1 - np.radians(np.maximum(el, 0.)) / .70, 0, 1) ** 2 if sun else 0.      # 太陽少放低 400 ft 那 0.3 度，認可的日落 08、09 才不變
    return keep + 90 - (90 - q) * (90 + skydip(flatalt(h, k))) / (90 + skydip(h))


def sea_radiance(s, az, dep, h=0.3, rough=0.12):
    """外海（藍水）往下看 dep 度的亮度：粗糙海面反射天空＋水體散射＋空氣透視。沒有太陽倒影光帶、浪花"""
    az, dep = np.broadcast_arrays(np.asarray(az, float), np.asarray(dep, float))
    dist = np.minimum(h / np.maximum(np.sin(np.radians(dep)), 1e-6), 1600.)
    ci = np.maximum(np.sin(np.radians(dep)), rough)      # 掠射角被浪的坡度限制
    F = (0.02 + 0.98 * (1 - ci) ** 5) * s.p["Material"]["OceanReflection"]
    refl = sum(s.sky(az, np.clip(dep + k, 1.5, 88), 0.01, 20) for k in (4.0, 12.0, 24.0)) / 3
    down = s.E * s.sun_trans(0.0) * max(s.sun[2], 0) + s.irradiance(0.0)
    water = np.array([0.004, 0.044, 0.062]) * down / PI
    ins, th = s.aerial(az, -dep, np.maximum(dist, 0.01), h)
    return (refl * F[..., None] + water * 0.95) * th + ins
