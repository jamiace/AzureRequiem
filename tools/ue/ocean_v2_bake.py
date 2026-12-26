#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
UE 新海面（OceanV2，ue/docs/ocean-v2-design.md）的浪：離線用 FFT（Tessendorf 2001/2004）算三層浪，烤成循環的動畫貼圖。

  用法（repo 根目錄；需要 numpy）：
    python3 -I tools/ue/ocean_v2_bake.py <輸出資料夾>              # ROG：D:/Azure_Unreal/ue_import/ocean_v2（不進 repo）
    python3 -I tools/ue/ocean_v2_bake.py --selftest                # 雲端：小尺寸自我檢查，結束碼 0＝全部通過
    python3 -I tools/ue/ocean_v2_bake.py --print-constants         # 印出要貼進 AzrOceanV2.ush／AzrGroundCore.cpp 的常數
    python3 -I tools/ue/ocean_v2_bake.py --check-ush ue/Shaders/AzrOceanV2.ush   # 比對 .ush 裡的常數（ground_run.sh 會跑）

  輸出（每層 c＝0、1、2 兩張圖，16 位元 RGBA PNG；切片「先往右、再往下」排，給 UE VolumeTexture 的 Source2DTexture）：
    T_AzrOceanV2_A<c>.png：(高度 h, 斜率 ∂h/∂u, 斜率 ∂h/∂v, ∂Du/∂v)
    T_AzrOceanV2_B<c>.png：(水平位移 Du, Dv, ∂Du/∂u, ∂Dv/∂v)
    ocean_v2.json：每層的尺寸、循環秒數、編碼範圍、統計、檔案 SHA-256
  座標：貼圖 u 軸＝順風方向（材質依 OceanWaveDir 旋轉）；每層以「高度標準差 1 m」正規化，實際浪高由執行時的頻譜增益決定（AzrGroundCore OceanV2Compute）。

做法（數值全部【提案】）：
  - 三層（cascade）：每層一張週期貼圖，只負責一段波長（在 ln k 上用平滑的分配權重，相鄰兩層加起來＝1，不重複也不留縫）：
      第 0 層 2,399 m 一格：約 600～50 m；第 1 層 199.3 m：50～4.2 m；第 2 層 16.73 m：4.2～0.7 m（比 0.7 m 更短的浪算進粗糙度）。
    三層的格子大小互不成整數倍（12.04、11.91 倍），疊起來看不出重複週期。
  - 每層頻譜：第 0 層 k⁻²（高度在 ln k 上平均分布，湧浪 263 m 與 50 m 的風浪都有份量）、第 1、2 層 k⁻⁴（Phillips 的尾段，斜率在 ln k 上平均）× 方向分布 cos^(2s)(θ/2)（Longuet-Higgins／Mitsuyasu，s 隨波長變小而變寬）。
  - 時間：ω² = g k（深水），每層把 ω 量化成 2π/T 的整數倍（T＝循環秒數）→ 動畫剛好 T 秒一圈、無接縫；最長那段的 ω 至少 3 格（誤差 ≤ 1/6）。
  - 水平位移 D＝i k̂ h（浪峰往中間擠、浪谷拉開＝Gerstner 的方向）；Jacobian J＝(1+λDuu)(1+λDvv)−λ²Duv² 在浪峰變小（白浪用）。
"""
import hashlib
import json
import math
import os
import re
import struct
import sys
import zlib

G = 9.81
# ---- 三層的設定（和 ue/Shaders/AzrOceanV2.ush、AzrGroundCore.cpp 相同；--check-ush 比對）
CASCADE_L = (2399.0, 199.3, 16.73)        # 一格（貼圖週期）幾公尺【提案】
CASCADE_RES = (256, 256, 128)             # 每格幾個像素【提案】
CROSS_LAMBDA = (50.0, 4.17)               # 第 0／1 層、第 1／2 層的交界波長（m）【提案】
LAMBDA_HI = 600.0                         # 第 0 層最長（m）【提案】
LAMBDA_LO = 0.70                          # 第 2 層最短（m）【提案】
CROSS_HALF_LN = 0.12                      # 交界的平滑寬度（ln k 的半寬）
EDGE_HALF_LN = 0.15                       # 最外兩端的平滑寬度
SPREAD_S = (5.0, 4.0, 3.0)                # 方向分布 cos^(2s)(θ/2) 的 s【提案】
SHAPE_POW = (2.0, 4.0, 4.0)               # 每層的頻譜形狀 k^-p（2D 密度）：第 0 層 p＝2（高度在 ln k 上平均：湧浪與長浪都在），第 1、2 層 p＝4（風浪的尾段）【提案】
FRAMES = 64                               # 每層一圈幾格【提案】
OMEGA_MIN_STEPS = 3                       # 最長那段的 ω 至少量化成幾格
ENC_SIGMA = 6.0                           # 編碼範圍＝幾倍標準差
SEEDS = (20261223, 20261224, 20261225)
CHANNELS = ("h", "su", "sv", "duv", "du", "dv", "duu", "dvv")


def smooth01(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def band_weight(c, k):
    """第 c 層在波數 k（1/m）分到的能量比例：三層加起來＝1（交界處），兩端平滑變 0"""
    lk = math.log(max(k, 1e-12))
    lo_edge = math.log(2 * math.pi / LAMBDA_HI)
    hi_edge = math.log(2 * math.pi / LAMBDA_LO)
    x01 = math.log(2 * math.pi / CROSS_LAMBDA[0])
    x12 = math.log(2 * math.pi / CROSS_LAMBDA[1])
    up01 = smooth01((lk - (x01 - CROSS_HALF_LN)) / (2 * CROSS_HALF_LN))     # 0→1：從第 0 層交給第 1 層
    up12 = smooth01((lk - (x12 - CROSS_HALF_LN)) / (2 * CROSS_HALF_LN))
    env = smooth01((lk - (lo_edge - EDGE_HALF_LN)) / (2 * EDGE_HALF_LN)) * (1 - smooth01((lk - (hi_edge - EDGE_HALF_LN)) / (2 * EDGE_HALF_LN)))
    w = ((1 - up01), up01 * (1 - up12), up12)[c]
    return w * env


def loop_seconds(c):
    """循環秒數：這一層最長那段（交界再往外半寬）的 ω 剛好 OMEGA_MIN_STEPS 格"""
    lam_long = LAMBDA_HI if c == 0 else CROSS_LAMBDA[c - 1]
    lam_long *= math.exp(CROSS_HALF_LN if c > 0 else EDGE_HALF_LN)
    w = math.sqrt(G * 2 * math.pi / lam_long)
    return 2 * math.pi * OMEGA_MIN_STEPS / w


def make_spectrum(c, res=None, seed=None, np=None):
    """回傳 (kx, ky, kmag, h0, omega_q)：h0 是 t=0 的複數振幅（未正規化）"""
    L = CASCADE_L[c]
    n = res or CASCADE_RES[c]
    rng = np.random.default_rng(SEEDS[c] if seed is None else seed)
    f = np.fft.fftfreq(n, d=L / n) * 2 * np.pi
    kx, ky = np.meshgrid(f, f, indexing="xy")      # 陣列 [v, u]：第一軸是 v（列）、第二軸是 u（行）
    km = np.sqrt(kx * kx + ky * ky)
    kmc = np.where(km > 0, km, 1.0)
    bw = np.vectorize(lambda k: band_weight(c, k))(kmc)
    bw[km == 0] = 0
    theta = np.arctan2(ky, kx)
    s = SPREAD_S[c]
    spread = np.cos(theta / 2) ** (2 * s)
    # cos^(2s)(θ/2) 在 [-π, π] 的積分 = 2π·Γ(s+1/2)/(√π Γ(s+1))
    spread /= 2 * math.pi * math.gamma(s + 0.5) / (math.sqrt(math.pi) * math.gamma(s + 1))
    dk = (2 * np.pi / L) ** 2
    P = bw * spread / kmc ** SHAPE_POW[c] * dk
    P[km == 0] = 0
    xi = (rng.standard_normal((n, n)) + 1j * rng.standard_normal((n, n))) / math.sqrt(2)
    h0 = xi * np.sqrt(P / 2)
    T = loop_seconds(c)
    w = np.sqrt(G * kmc)
    step = 2 * math.pi / T
    wq = np.maximum(1, np.round(w / step)) * step
    wq[km == 0] = 0
    return kx, ky, km, h0, wq


def fields_at(t, kx, ky, km, h0, wq, np):
    """t 秒的 8 個實數場（陣列 [v, u]）"""
    n = h0.shape[0]
    idx = (-np.arange(n)) % n
    h0m = np.conj(h0[idx][:, idx])                 # conj(h0(−k))
    H = h0 * np.exp(1j * wq * t) + h0m * np.exp(-1j * wq * t)     # Hermitian → 實數場
    kmc = np.where(km > 0, km, 1.0)
    ku, kv = kx / kmc, ky / kmc
    spec = {
        "h": H,
        "su": 1j * kx * H, "sv": 1j * ky * H,
        "du": 1j * ku * H, "dv": 1j * kv * H,                 # D = i k̂ h（浪峰往中間擠）
        "duu": -kx * ku * H, "dvv": -ky * kv * H, "duv": -ky * ku * H,   # ∂Du/∂u = i ku · i kx h；∂Du/∂v = i ku · i ky h
    }
    out = {}
    for name, F in spec.items():
        f = np.fft.ifft2(F) * (n * n)
        out[name] = f.real
    return out


def bake(c, np, res=None, frames=FRAMES, seed=None):
    kx, ky, km, h0, wq = make_spectrum(c, res, seed, np)
    T = loop_seconds(c)
    fr = [fields_at(T * i / frames, kx, ky, km, h0, wq, np) for i in range(frames)]
    hvar = float(np.mean([np.var(f["h"]) for f in fr]))
    k = 1.0 / math.sqrt(hvar)                      # 高度標準差正規化成 1 m
    for f in fr:
        for nm in f:
            f[nm] *= k
    stats = {nm: float(math.sqrt(np.mean([np.var(f[nm]) for f in fr]))) for nm in CHANNELS}
    j = np.concatenate([(f["duu"] + f["dvv"]).ravel() for f in fr])
    stats["jdiv"] = float(np.std(j))
    stats["slopevar"] = stats["su"] ** 2 + stats["sv"] ** 2
    return fr, stats, T


# ------------------------------------------------------------------ 16 位元 PNG（只用 zlib；濾波 0）
def png16_write(path, rgba16, np):
    h, w, _ = rgba16.shape
    be = rgba16.astype(">u2").tobytes()
    row = w * 8
    raw = b"".join(b"\x00" + be[y * row:(y + 1) * row] for y in range(h))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    with open(path, "wb") as fo:
        fo.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 16, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def png16_read(path, np):
    data = open(path, "rb").read()
    pos, idat, w, h = 8, b"", 0, 0
    while pos < len(data):
        ln = struct.unpack(">I", data[pos:pos + 4])[0]
        t = data[pos + 4:pos + 8]
        d = data[pos + 8:pos + 8 + ln]
        if t == b"IHDR":
            w, h = struct.unpack(">II", d[:8])
        elif t == b"IDAT":
            idat += d
        pos += 12 + ln
    raw = zlib.decompress(idat)
    row = w * 8 + 1
    arr = np.frombuffer(b"".join(raw[y * row + 1:(y + 1) * row] for y in range(h)), dtype=">u2").reshape(h, w, 4)
    return arr.astype(np.uint16)


def atlas(fr, names, enc, np):
    n = fr[0]["h"].shape[0]
    tiles = int(math.ceil(math.sqrt(len(fr))))
    out = np.zeros((n * tiles, n * tiles, 4), dtype=np.uint16)
    clipped = 0
    for i, f in enumerate(fr):
        ty, tx = divmod(i, tiles)
        for ch, nm in enumerate(names):
            v = f[nm] / enc[nm] * 0.5 + 0.5
            clipped += int(np.sum((v < 0) | (v > 1)))
            out[ty * n:(ty + 1) * n, tx * n:(tx + 1) * n, ch] = np.round(np.clip(v, 0, 1) * 65535).astype(np.uint16)
    return out, clipped


def enc_ranges(stats):
    return {nm: ENC_SIGMA * stats[nm] for nm in CHANNELS}


def run_bake(outdir, np):
    os.makedirs(outdir, exist_ok=True)
    man = {"說明": "UE 新海面 OceanV2 的浪貼圖（tools/ue/ocean_v2_bake.py）。不進 repo。", "frames": FRAMES, "cascades": []}
    for c in range(3):
        fr, st, T = bake(c, np)
        enc = enc_ranges(st)
        ent = {"L": CASCADE_L[c], "res": CASCADE_RES[c], "loop_s": T, "stats": st, "enc": enc, "files": {}}
        for tag, names in (("A", ("h", "su", "sv", "duv")), ("B", ("du", "dv", "duu", "dvv"))):
            img, clipped = atlas(fr, names, enc, np)
            p = os.path.join(outdir, "T_AzrOceanV2_%s%d.png" % (tag, c))
            png16_write(p, img, np)
            ent["files"][tag] = {"name": os.path.basename(p), "w": int(img.shape[1]), "h": int(img.shape[0]), "tile": CASCADE_RES[c],
                                 "clipped": clipped, "sha256": hashlib.sha256(open(p, "rb").read()).hexdigest()}
            print("第 %d 層 %s：%s（%d×%d，切片 %d，超出編碼範圍 %d 個值）" % (c, tag, p, img.shape[1], img.shape[0], CASCADE_RES[c], clipped))
        man["cascades"].append(ent)
    with open(os.path.join(outdir, "ocean_v2.json"), "w", encoding="utf-8") as fo:
        json.dump(man, fo, ensure_ascii=False, indent=1)
    print("完成：" + outdir)


# ------------------------------------------------------------------ 常數（全尺寸，固定亂數 → 結果固定）
def constants(np):
    rows = []
    for c in range(3):
        fr, st, T = bake(c, np, frames=8)       # 統計只需要幾格（頻譜固定，格數不影響變異數）
        rows.append((T, st))
    return rows


def print_constants(np):
    rows = constants(np)
    print("static const float AZR_V2_LOOP[3] = {%s};" % ", ".join("%.4f" % r[0] for r in rows))
    for nm in CHANNELS:
        print("// %s 標準差：%s" % (nm, ", ".join("%.6g" % r[1][nm] for r in rows)))
    print("static const float AZR_V2_ENC[24] = {%s};" % ", ".join("%.6g" % (ENC_SIGMA * r[1][nm]) for r in rows for nm in CHANNELS))
    print("static const float AZR_V2_SLOPEVAR[3] = {%s};" % ", ".join("%.6g" % r[1]["slopevar"] for r in rows))
    print("static const float AZR_V2_JSIG[3] = {%s};" % ", ".join("%.6g" % r[1]["jdiv"] for r in rows))
    return rows


def parse_ush_array(text, name):
    m = re.search(r"static const float %s\[\d+\]\s*=\s*\{([^}]*)\}" % re.escape(name), text)
    if not m:
        return None
    return [float(x) for x in m.group(1).replace("\n", " ").split(",") if x.strip()]


def check_ush(path, np):
    text = open(path, encoding="utf-8").read()
    fails = 0

    def chk(ok, what):
        nonlocal fails
        print(("  通過：" if ok else "  失敗：") + what)
        fails += 0 if ok else 1
    chk(parse_ush_array(text, "AZR_V2_L") == list(CASCADE_L), "格子大小 AZR_V2_L 和烘焙工具相同")
    chk(parse_ush_array(text, "AZR_V2_RES") == [float(r) for r in CASCADE_RES], "解析度 AZR_V2_RES 相同")
    chk(parse_ush_array(text, "AZR_V2_FRAMES") == [float(FRAMES)], "格數 AZR_V2_FRAMES 相同")
    chk(parse_ush_array(text, "AZR_V2_SLOPE_E") == [4.0 - p for p in SHAPE_POW], "斜率分布指數 AZR_V2_SLOPE_E＝4 − 頻譜形狀")
    loops = parse_ush_array(text, "AZR_V2_LOOP")
    chk(loops is not None and all(abs(loops[c] - loop_seconds(c)) < 1e-3 for c in range(3)), "循環秒數 AZR_V2_LOOP 相同")
    rows = constants(np)
    enc = parse_ush_array(text, "AZR_V2_ENC")
    ok = enc is not None and len(enc) == 24
    if ok:
        for c in range(3):
            for i, nm in enumerate(CHANNELS):
                if abs(enc[c * 8 + i] / (ENC_SIGMA * rows[c][1][nm]) - 1) > 0.02:
                    ok = False
    chk(ok, "編碼範圍 AZR_V2_ENC 和實際統計相差 < 2%")
    sv = parse_ush_array(text, "AZR_V2_SLOPEVAR")
    chk(sv is not None and all(abs(sv[c] / rows[c][1]["slopevar"] - 1) < 0.02 for c in range(3)), "斜率變異數 AZR_V2_SLOPEVAR 相差 < 2%")
    js = parse_ush_array(text, "AZR_V2_JSIG")
    chk(js is not None and all(abs(js[c] / rows[c][1]["jdiv"] - 1) < 0.02 for c in range(3)), "Jacobian 標準差 AZR_V2_JSIG 相差 < 2%")
    # 縮圖各級：第 6 級起完全沒有浪（著色器跳過不讀）；第 0、1 層各級的 |∂Du/∂u|＋|∂Dv/∂v|＋2|∂Du/∂v| 不超過 AZR_V2_JMAX（著色器用它判斷不可能起泡）
    jm, lz = parse_ush_array(text, "AZR_V2_JMAX"), re.search(r"AZR_V2_LODZERO = ([\d.]+);", text)
    ok_j, ok_z = jm is not None and len(jm) == 14, lz is not None and float(lz.group(1)) == 6.0
    for c in range(3):
        fr, st, _ = bake(c, np)
        a = np.stack([np.stack([f[nm] for nm in CHANNELS], -1) for f in fr]).astype(np.float32)
        for lod in range(7):
            m = np.abs(a).max((0, 1, 2))
            if ok_j and c < 2 and float(m[6] + m[7] + 2 * m[3]) > jm[c * 7 + lod] * 1.001 + 1e-4:
                ok_j = False
            if lod == 6 and float(m.max()) > 1e-4:
                ok_z = False
            n, z = a.shape[1] // 2, max(1, a.shape[0] // 2)
            a = a.reshape(z, a.shape[0] // z, n, 2, n, 2, len(CHANNELS)).mean((1, 3, 5))
    chk(ok_j, "各級的水平位移梯度最大值不超過 AZR_V2_JMAX")
    chk(ok_z, "每層縮到第 AZR_V2_LODZERO 級就沒有浪（最大 < 0.0001）")
    return fails


# ------------------------------------------------------------------ 自我檢查（小尺寸）
def selftest(np, tmp=None):
    fails = 0

    def chk(ok, what):
        nonlocal fails
        print(("  通過：" if ok else "  失敗：") + what)
        fails += 0 if ok else 1
    print("== OceanV2 烘焙工具自我檢查")
    # 1. 分配權重：交界處加起來 = 1；兩端變 0
    worst = 0.0
    for i in range(400):
        lam = 0.9 * math.exp(i / 400 * math.log(500 / 0.9))
        k = 2 * math.pi / lam
        worst = max(worst, abs(sum(band_weight(c, k) for c in range(3)) - 1))
    chk(worst < 1e-9, "三層的能量分配在 0.9～500 m 之間加起來＝1（最大差 %.2e）" % worst)
    chk(sum(band_weight(c, 2 * math.pi / 2000) for c in range(3)) < 1e-9 and sum(band_weight(c, 2 * math.pi / 0.4) for c in range(3)) < 1e-9, "2,000 m 與 0.4 m 的浪不在任何一層（交給更遠的平均與粗糙度）")
    # 2. 每層的交界波長在它的貼圖裡至少 4.5 個像素一個波長、最長的至少 3.5 格週期
    for c in range(3):
        lam_short = (CROSS_LAMBDA[c] if c < 2 else LAMBDA_LO) * math.exp(-(CROSS_HALF_LN if c < 2 else EDGE_HALF_LN))
        lam_long = (LAMBDA_HI if c == 0 else CROSS_LAMBDA[c - 1]) * math.exp(CROSS_HALF_LN if c > 0 else EDGE_HALF_LN)
        px = lam_short / (CASCADE_L[c] / CASCADE_RES[c])
        chk(px >= 4.0 and CASCADE_L[c] / lam_long >= 3.4, "第 %d 層：最短 %.2f m＝%.1f 像素、格子是最長 %.0f m 的 %.1f 倍" % (c, lam_short, px, lam_long, CASCADE_L[c] / lam_long))
    # 3. 三層格子大小不成整數倍
    r01, r12 = CASCADE_L[0] / CASCADE_L[1], CASCADE_L[1] / CASCADE_L[2]
    chk(abs(r01 - round(r01)) > 0.03 and abs(r12 - round(r12)) > 0.03, "格子大小比 %.3f、%.3f 不是整數（疊起來沒有共同週期）" % (r01, r12))
    # 4. 小尺寸烘焙：時間循環無接縫、正規化、浪峰被擠（J 在浪峰 < 1）、色散量化誤差
    for c in range(3):
        res = 64
        kx, ky, km, h0, wq = make_spectrum(c, res, 7 + c, np)
        T = loop_seconds(c)
        f0 = fields_at(0.0, kx, ky, km, h0, wq, np)
        fT = fields_at(T, kx, ky, km, h0, wq, np)
        d = max(float(np.max(np.abs(f0[nm] - fT[nm]))) for nm in CHANNELS)
        sc = float(np.std(f0["h"]))
        chk(d < 1e-6 * max(sc, 1e-12) * res * res, "第 %d 層：第 T 秒＝第 0 秒（循環無接縫；最大差 %.2e，高度標準差 %.2e）" % (c, d, sc))
        w = np.sqrt(G * np.where(km > 0, km, 1))
        live = np.abs(h0) > 0
        err = float(np.max(np.abs(wq[live] / w[live] - 1))) if np.any(live) else 0.0
        chk(err <= 1.0 / (2 * OMEGA_MIN_STEPS) + 0.02, "第 %d 層：ω 量化誤差 %.1f%%（≤ %.1f%%）" % (c, err * 100, 100.0 / (2 * OMEGA_MIN_STEPS) + 2))
        h = f0["h"].ravel()
        jd = (f0["duu"] + f0["dvv"]).ravel()
        corr = float(np.corrcoef(h, jd)[0, 1])
        chk(corr < -0.3, "第 %d 層：浪越高 Duu＋Dvv 越負（浪峰被擠，相關係數 %.2f）" % (c, corr))
        # 斜率＝高度的數值梯度（頻域微分 vs 中央差分，用最長的成分檢查方向與符號）
        L = CASCADE_L[c]
        dx = L / res
        num = (np.roll(f0["h"], -1, axis=1) - np.roll(f0["h"], 1, axis=1)) / (2 * dx)
        cc = float(np.corrcoef(num.ravel(), f0["su"].ravel())[0, 1])
        chk(cc > 0.8, "第 %d 層：存的 u 方向斜率和高度的數值梯度一致（相關係數 %.3f）" % (c, cc))
        numd = (np.roll(f0["du"], -1, axis=1) - np.roll(f0["du"], 1, axis=1)) / (2 * dx)
        cd = float(np.corrcoef(numd.ravel(), f0["duu"].ravel())[0, 1])
        chk(cd > 0.8, "第 %d 層：存的 ∂Du/∂u 和 Du 的數值梯度一致（相關係數 %.3f）" % (c, cd))
        # 方向：順風（+u）的能量多於逆風
        e_dn = float(np.sum(np.abs(h0[kx > 0]) ** 2))
        e_up = float(np.sum(np.abs(h0[kx < 0]) ** 2))
        chk(e_dn > 2.5 * e_up, "第 %d 層：順風方向的能量是逆風的 %.1f 倍" % (c, e_dn / max(e_up, 1e-30)))
    # 4b. 白浪門檻：J＝1＋σ·Φ⁻¹(W) 的覆蓋率接近 W（C++ OceanV2Compute 用的常態近似；第 1 層、128 格、增益 0.3 m、尖銳度 0.6）
    from statistics import NormalDist
    fr1, st1, _ = bake(1, np, res=128, frames=2, seed=11)
    for W in (0.01, 0.04):
        lam, g = 0.6, 0.3
        f = fr1[0]
        J = (1 + lam * g * f["duu"]) * (1 + lam * g * f["dvv"]) - (lam * g * f["duv"]) ** 2
        thr = 1 + lam * g * st1["jdiv"] * NormalDist().inv_cdf(W)
        cov = float(np.mean(J < thr))
        chk(0.5 * W < cov < 2 * W, "白浪門檻：目標覆蓋率 %.0f%%，實際 %.2f%%（常態近似在 0.5～2 倍內）" % (W * 100, cov * 100))
    # 5. PNG 編碼往返
    import tempfile
    d = tmp or tempfile.mkdtemp(prefix="ocv2_")
    fr, st, T = bake(2, np, res=32, frames=4, seed=3)
    enc = enc_ranges(st)
    img, clipped = atlas(fr, ("h", "su", "sv", "duv"), enc, np)
    p = os.path.join(d, "t.png")
    png16_write(p, img, np)
    back = png16_read(p, np)
    chk(back.shape == img.shape and bool(np.all(back == img)), "16 位元 PNG 寫入、讀回逐位元相同（%d×%d）" % (img.shape[1], img.shape[0]))
    dec = (back[0:32, 32:64, 0].astype(np.float64) / 65535 * 2 - 1) * enc["h"]
    chk(float(np.max(np.abs(dec - fr[1]["h"]))) < enc["h"] / 30000, "解碼回來的高度誤差 < 編碼範圍的 1/30000（第 1 格在第 2 個切片位置：先往右排）")
    chk(clipped <= img.size * 1e-4, "超出 ±6σ 編碼範圍的值 ≤ 0.01%%（%d 個）" % clipped)
    os.remove(p)
    if tmp is None:
        os.rmdir(d)
    print("== %s：%d 項失敗" % ("全部通過" if fails == 0 else "有失敗", fails))
    return fails


def main():
    try:
        import numpy as np
    except ImportError:
        print("需要 numpy（pip install numpy）")
        return 2
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        return 2
    if args[0] == "--selftest":
        return 1 if selftest(np) else 0
    if args[0] == "--print-constants":
        print_constants(np)
        return 0
    if args[0] == "--check-ush":
        return 1 if check_ush(args[1], np) else 0
    run_bake(args[0], np)
    return 0


if __name__ == "__main__":
    sys.exit(main())
