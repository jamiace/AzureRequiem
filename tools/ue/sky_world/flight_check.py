#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""連續飛行檢查：用真的飛一趟的畫面，證明天上的雲是同一片、固定在世界裡，沒有隨高度換成另一片，也沒有突然跳動。

用法：
  python3 flight_check.py <畫面資料夾> [--csv fly_frames.csv] [--fly 400,10000,60,-5,90,150,0,0] --out <輸出資料夾>
  python3 flight_check.py --selftest [--keep <資料夾>]

輸入：fly_00000.jpg／.png …（檔名數字＝csv 的 frame），fly_frames.csv。
  csv 有 x_m,y_m,z_m,yaw,pitch（可再加 vfov,roll,cloud_dx_m,cloud_dy_m）就照它；沒有就用 --fly（語法同 -AzrFly）重建。
  軸：X 北、Y 東、Z 上，公尺；yaw 0＝北、90＝東；pitch 往上為正；vfov 是垂直視角；roll 右翼往下為正。
  cloud_dx_m／cloud_dy_m＝風把雲吹走的累積位移（遊戲的 WindOffsetXM／WindOffsetYM）。

三種檢查：
  1a 立體矛盾：某些畫面看過去是乾淨天空或海，那些視線經過的空間就確定沒有雲（把它挖空）。別段的畫面卻在「整條視線
     都已經被挖空」的地方看到雲＝那裡憑空多了雲。只靠幾何，不受「從下面看雲底、從上面看雲頂」影響；同一片雲時應該是 0。
  1b 高低對照：把低空那幾段和高 2,500 ft 以上的幾段各自投到水平面（試幾個高度取最合的，扣掉「越斜看雲越多」的趨勢），
     比相關與翻轉面積。雲是立體的，低空對高空的相關天生就低：同一片雲也只有 0.45 上下（純視差基準實算），0.8 不可能達到，
     所以不用固定門檻，改用「純視差基準」：同一條航線、同樣雲量，用 12 片隨機的假雲各算一次，得到「同一片雲應該多少」
     和「換了一片應該多少」，再看實際畫面離哪一邊幾個標準差。
     兩邊都說得通時（例如低空幾乎沒看到雲、只換了一部分）就說無法判定，不硬判。
  2  跳動：前一張照鏡頭移動重新投影到這一張，剩下的差突然比前後 1 秒的中位數大很多，而且是尖峰＝跳動。
  3  同一朵雲的長條圖：strip.png，給人看。

結束碼：0 通過；1 不通過（換雲或跳動）；2 資料不足、無法判定（不算通過）；3 用法或輸入錯誤。
"""
import argparse, csv, json, math, os, re, sys, tempfile, time
from multiprocessing import Pool

for _k in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_k, "1")      # 機器和別人共用：只用 --jobs 個行程，不讓函式庫另開執行緒
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

FT = 0.3048
# 門檻。數字怎麼來的見 selftest（正常／換雲／跳動三種的實際數字）；換了場景要重看 report.json 的數字，不要照抄
TH = dict(
    contra_fail=0.05,        # 立體矛盾：高過這個＝換雲
    contra_min_rays=250,     # 一段至少要有這麼多條可以判的視線
    far_out=2.5,             # 高低對照：比「同一片」的基準低這麼多個標準差＝換雲
    far_in=2.0,              # 要比「換一片」的基準高這麼多個標準差，才算看得出是同一片
    pop_ratio=4.0,           # 跳動：超過前後 1 秒中位數幾倍
    pop_spike=2.0,           # 跳動：還要超過前後鄰格幾倍（穿進雲裡是漸漸變大，不是尖峰）
    pop_floor_mean=0.8,      # 全畫面平均差的絕對下限（0–255）
    pop_floor_block=7.0,     # 變最多的那 1% 區塊的絕對下限（0–255）
    pop_floor_luma=1.5,      # 整體亮度跳動的絕對下限（0–255）
    pop_max_dt=0.07,         # 兩張隔超過這麼久就不判跳動（分不出是跳還是飛過去）
    pop_cover=0.8,           # 至少這麼多比例的畫面判過跳動，才能說通過
)


# ───────────────────────── 鏡頭與姿勢 ─────────────────────────
def basis(yaw, pitch, roll=0.0):
    """回傳 3×3：列＝前、右、上（世界 X 北 Y 東 Z 上）"""
    y, p, r = np.radians([yaw, pitch, roll])
    f = np.array([math.cos(p) * math.cos(y), math.cos(p) * math.sin(y), math.sin(p)])
    rt = np.array([-math.sin(y), math.cos(y), 0.0])
    up = np.array([-math.sin(p) * math.cos(y), -math.sin(p) * math.sin(y), math.cos(p)])
    return np.stack([f, rt * math.cos(r) - up * math.sin(r), up * math.cos(r) + rt * math.sin(r)]).astype(np.float64)


class Pose:
    __slots__ = ("frame", "t", "c", "B", "vfov", "yaw", "pitch", "drift", "path", "roll")

    def __init__(s, frame, t, x, y, z, yaw, pitch, vfov, roll=0.0, dx=0.0, dy=0.0, path=None):
        s.frame, s.t, s.yaw, s.pitch, s.vfov, s.roll, s.path = int(frame), t, yaw, pitch, vfov, roll, path
        # 一律換成「跟著雲走」的座標：扣掉風的累積位移，雲就固定不動
        s.c = np.array([x - dx, y - dy, z], float)
        s.drift = (dx, dy)
        s.B = basis(yaw, pitch, roll)

    def focal(s, h):
        return 0.5 * h / math.tan(math.radians(s.vfov) / 2)

    def rays(s, w, h, u=None, v=None):
        """像素的世界方向（單位向量，(...,3)）；不給 u v＝整張"""
        if u is None:
            u, v = np.meshgrid(np.arange(w), np.arange(h))
        f = s.focal(h)
        a, b = (u + 0.5 - w / 2) / f, -(v + 0.5 - h / 2) / f
        d = s.B[0] + a[..., None] * s.B[1] + b[..., None] * s.B[2]
        return d / np.linalg.norm(d, axis=-1, keepdims=True)

    def project(s, d, w, h):
        """相對鏡頭的向量 → 像素座標（小數）、前方距離"""
        q = d @ s.B.T
        z = q[..., 0]
        f = s.focal(h)
        with np.errstate(divide="ignore", invalid="ignore"):
            return q[..., 1] / z * f + w / 2 - 0.5, -q[..., 2] / z * f + h / 2 - 0.5, z


def fly_pose(args, t, cycles=0.0, orbit=None):
    """照 AzrShotRunner::PlaceFly 重建位置：回傳 x,y,z,yaw,pitch"""
    a = list(args) + [0.0] * (8 - len(args))
    k0 = min(max(t / a[2], 0.0), 1.0)
    k = 0.5 - 0.5 * math.cos(2 * math.pi * cycles * k0) if cycles > 0 else k0
    z = (a[0] + (a[1] - a[0]) * k) * FT
    if orbit:
        ang = math.radians(orbit[3] + orbit[4] * k0)
        return orbit[0] * FT + math.cos(ang) * orbit[2], orbit[1] * FT + math.sin(ang) * orbit[2], z, \
            math.degrees(ang) + 180.0, a[3]
    yaw, dist = math.radians(a[4]), a[5] * k0 * a[2]
    return a[6] * FT + math.cos(yaw) * dist, a[7] * FT + math.sin(yaw) * dist, z, a[4], a[3]


def load_poses(folder, csv_path, opt):
    files = {}
    for n in os.listdir(folder):
        m = re.fullmatch(r"fly_(\d+)\.(png|jpg|jpeg)", n, re.I)
        if m:
            files[int(m.group(1))] = os.path.join(folder, n)
    if not files:
        raise ValueError(f"{folder} 裡沒有 fly_00000.png／.jpg")
    if not os.path.exists(csv_path):
        raise ValueError(f"找不到 {csv_path}")
    with open(csv_path, newline="", encoding="utf-8-sig") as fh:
        rows = list(csv.DictReader(fh))
    if not rows or "frame" not in rows[0]:
        raise ValueError(f"{csv_path} 沒有 frame 欄")
    has = {"x_m", "y_m", "z_m", "yaw", "pitch"} <= set(rows[0])
    if not has and not opt.fly:
        raise ValueError("csv 沒有 x_m,y_m,z_m,yaw,pitch 欄，請加 --fly（語法同 -AzrFly）")
    by = {int(r["frame"]): r for r in rows}
    poses, wind = [], [float(v) for v in opt.wind.split(",")]
    for i in sorted(files):
        r = by.get(i - opt.lag)      # --lag：畫面比姿勢晚幾格
        if r is None:
            continue
        t = float(r["sim_s"])
        if has:
            x, y, z, yaw, pit = (float(r[k]) for k in ("x_m", "y_m", "z_m", "yaw", "pitch"))
        else:
            x, y, z, yaw, pit = fly_pose(opt.fly, t, opt.cycles, opt.orbit)
            if abs(z / FT - float(r["alt_ft"])) > 5:
                raise ValueError(f"第 {i} 格：--fly 算出 {z / FT:.0f} ft，csv 寫 {float(r['alt_ft']):.0f} ft，參數不對")
        num = lambda k, d: float(r[k]) if r.get(k) not in (None, "") else d
        poses.append(Pose(i, t, x, y, z, yaw, pit, num("vfov", opt.vfov), num("roll", 0.0),
                          num("cloud_dx_m", wind[0] * t), num("cloud_dy_m", wind[1] * t), files[i]))
    return poses, len(files), ("csv" if has else "--fly 重建")


# ───────────────────────── 讀圖與雲遮罩 ─────────────────────────
def load_rgb(path, w):
    im = Image.open(path)
    if im.format == "JPEG":
        im.draft("RGB", (w, 1))
    im = im.convert("RGB")
    h = max(1, round(w * im.height / im.width))
    return np.asarray(im.resize((w, h), Image.BOX) if im.width != w else im, np.float32)


def luma(a):
    return a @ np.array([0.2126, 0.7152, 0.0722], np.float32)


def sat(a):
    mx = a.max(-1)
    return (mx - a.min(-1)) / np.maximum(mx, 8.0)


def otsu(x):
    """回傳門檻與兩群分得多開（0–1）"""
    hist, e = np.histogram(x, 128, (0, 1))
    p = hist / max(1, hist.sum())
    c = (e[1:] + e[:-1]) / 2
    w0 = np.cumsum(p)
    m0 = np.cumsum(p * c)
    mt = m0[-1]
    with np.errstate(divide="ignore", invalid="ignore"):
        sb = np.nan_to_num((mt * w0 - m0) ** 2 / (w0 * (1 - w0)))
    i = int(sb.argmax())
    return float(e[i + 1]), float(sb[i] / max(1e-9, (p * (c - mt) ** 2).sum()))


def classify(rgb, lo, hi, dark):
    """1＝確定是雲、0＝確定沒有雲、-1＝說不準（薄邊、霧）"""
    s, y = sat(rgb), luma(rgb)
    out = np.full(s.shape, -1, np.int8)
    out[(s <= lo) & (y >= dark * 1.3)] = 1
    out[(s >= hi) | (y <= dark)] = 0
    return out


def glint_ok(d, sun):
    """--sun 高度角,方位：太陽附近與海面反光的方向不拿來判"""
    if sun is None:
        return np.ones(d.shape[:-1], bool)
    e, a = map(math.radians, sun)
    s = np.array([math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e)])
    r = s * [1, 1, -1]
    return (d @ s < math.cos(math.radians(8))) & (d @ r < math.cos(math.radians(22)))


# ───────────────────────── 1 世界一致 ─────────────────────────
def pick_keys(poses, alt_step, yaw_step, sec):
    keys = [0]
    for i in range(1, len(poses)):
        a, b = poses[keys[-1]], poses[i]
        dy = abs((b.yaw - a.yaw + 180) % 360 - 180)
        if abs(b.c[2] - a.c[2]) >= alt_step or dy >= yaw_step or b.t - a.t >= sec:
            keys.append(i)
    return keys


def make_groups(poses, keys, alt_m, max_n):
    """關鍵格照時間分段：同一段高度變化不超過 alt_m"""
    g, cur = [], [keys[0]]
    for k in keys[1:]:
        z = [poses[i].c[2] for i in cur + [k]]
        if max(z) - min(z) > alt_m or len(cur) >= max_n:
            g.append(cur)
            cur = [k]
        else:
            cur.append(k)
    g.append(cur)
    return g


class Volume:
    """挖空用的格子（跟著雲走的座標）"""

    def __init__(s, poses, base, top, reach, vox, dz):
        xy = np.array([p.c[:2] for p in poses])
        s.lo = np.array([*(xy.min(0) - reach), base])
        n = np.ceil((np.array([*(xy.max(0) + reach), top]) - s.lo) / [vox, vox, dz]).astype(int)
        while n[0] * n[1] > 700 * 700:      # 飛很遠時格子放大，記憶體不爆
            vox *= 1.25
            n[:2] = np.ceil(n[:2] / 1.25)
        s.n, s.step, s.reach = n, np.array([vox, vox, dz], float), reach
        ax = [s.lo[i] + (np.arange(n[i]) + 0.5) * s.step[i] for i in range(3)]
        s.ax = [a.astype(np.float32) for a in ax]
        s.rad = 0.5 * math.sqrt(2 * vox * vox + dz * dz) * 0.8

    def carve(s, pose, cls, sun):
        """回傳 (看過, 確定沒有雲)"""
        h, w = cls.shape
        near = s.reach
        ix = np.where(np.abs(s.ax[0] - pose.c[0]) < near)[0]
        iy = np.where(np.abs(s.ax[1] - pose.c[1]) < near)[0]
        see = np.zeros(s.n, bool)
        emp = np.zeros(s.n, bool)
        X, Y, Z = np.meshgrid(s.ax[0][ix] - pose.c[0], s.ax[1][iy] - pose.c[1], s.ax[2] - pose.c[2], indexing="ij")
        d = np.stack([X, Y, Z], -1).astype(np.float32)
        u, v, z = pose.project(d, w, h)
        dist = np.sqrt((d * d).sum(-1))
        ok = (z > 1) & (u >= 0) & (u < w - 1) & (v >= 0) & (v < h - 1) & (dist < near)
        ok[ok] &= glint_ok(d[ok] / dist[ok][:, None], sun)
        free = ndi.distance_transform_edt(np.pad(cls == 0, 1, constant_values=False))[1:-1, 1:-1]
        ui, vi = np.rint(u[ok]).astype(int), np.rint(v[ok]).astype(int)
        e = np.zeros(ok.shape, bool)
        # 整格都落在乾淨的像素裡才算挖空
        e[ok] = free[vi, ui] > 1.0 + s.rad * pose.focal(h) / dist[ok]
        sl = np.ix_(ix, iy, np.arange(s.n[2]))
        see[sl], emp[sl] = ok, e
        return see, emp

    def cloud_rays(s, pose, cls, sun, stride=4):
        """看到雲（往內縮 2 像素）且在範圍內走完整個雲層的視線：回傳 [(取樣點格子編號 n×m), 是否往下]"""
        h, w = cls.shape
        deep = ndi.distance_transform_edt(np.pad(cls == 1, 1, constant_values=True))[1:-1, 1:-1] > 2.5
        v, u = np.nonzero(deep[stride // 2::stride, stride // 2::stride])
        u, v = u * stride + stride // 2, v * stride + stride // 2
        d = pose.rays(w, h, u, v)
        top = s.lo[2] + s.n[2] * s.step[2]
        dz = np.where(np.abs(d[:, 2]) < 1e-4, 1e-4, d[:, 2])
        t0, t1 = (s.lo[2] - pose.c[2]) / dz, (top - pose.c[2]) / dz
        a, b = np.maximum(np.minimum(t0, t1), 0), np.maximum(t0, t1)
        ok = (b < s.reach) & (b > a + 100) & glint_ok(d, sun)
        a, b, d = a[ok], b[ok], d[ok]
        m = 64
        T = a[:, None] + (b - a)[:, None] * (np.arange(m) + 0.5) / m
        P = (pose.c + T[..., None] * d[:, None, :] - s.lo) / s.step
        I = np.floor(P).astype(np.int32)
        inside = ((I >= 0) & (I < s.n)).all(-1)
        I = np.clip(I, 0, s.n - 1)
        return np.where(inside, np.ravel_multi_index((I[..., 0], I[..., 1], I[..., 2]), s.n), -1), d[:, 2] < 0


class Plane:
    """某張畫面投到水平面：先算好哪些格子對到哪個像素，實際畫面和假雲共用"""

    def __init__(s, pose, aspect, hp, ax, ay, rng, sun, min_el=3.0):
        dz = hp - pose.c[2]
        r = min(rng, abs(dz) / math.tan(math.radians(min_el)))
        i, j = np.where(np.abs(ax - pose.c[0]) < r)[0], np.where(np.abs(ay - pose.c[1]) < r)[0]
        X, Y = np.meshgrid(ax[i] - pose.c[0], ay[j] - pose.c[1], indexing="ij")
        d = np.stack([X, Y, np.full_like(X, dz)], -1)
        u, v, z = pose.project(d, aspect, 1.0)      # 高＝1 的正規化畫面
        el = np.degrees(np.arctan2(abs(dz), np.hypot(X, Y)))
        ok = (z > 1) & (u > -0.5) & (u < aspect - 0.5) & (v > -0.5) & (v < 0.5) & (X * X + Y * Y < r * r)
        ok[ok] &= glint_ok(d[ok] / np.linalg.norm(d[ok], axis=-1, keepdims=True), sun)
        a, b = np.nonzero(ok)
        s.cell = (i[a] * len(ay) + j[b]).astype(np.int32) if len(a) else np.zeros(0, np.int32)
        s.bin = np.clip(np.log2(np.maximum(el[ok], 1.0) / 2) * 3, 0, 15).astype(np.int8)      # 仰俯角分箱
        s.u, s.v = (u[ok] + 0.5).astype(np.float32), (v[ok] + 0.5).astype(np.float32)

    def look(s, cls):
        """回傳 (格子, 1 雲 0 沒雲, 仰俯角分箱)，說不準的不算"""
        h, w = cls.shape
        c = cls[np.minimum((s.v * h).astype(int), h - 1), np.minimum((s.u * h).astype(int), w - 1)]
        k = c >= 0
        return s.cell[k], c[k].astype(np.float32), s.bin[k]


def lump_field(seed, n, cell):
    """純視差基準用的假積雲：每格的雲頂高低（標準化），雲塊大小約 1–3 km"""
    r = np.random.default_rng(seed)
    g = lambda m: (lambda a: a / a.std())(ndi.gaussian_filter(r.standard_normal((n, n)).astype(np.float32), m / cell, mode="wrap"))
    a = 0.8 * g(700) + 0.5 * g(300) + 0.2 * g(120)
    return a / a.std()


def lump_mask(pose, fld, cell, q, base, top, w, h, reach=25000.0):
    """假積雲從這個機位看到的遮罩（只有有雲／沒雲）"""
    d = pose.rays(w, h).astype(np.float32)
    dz = np.where(np.abs(d[..., 2]) < 1e-3, 1e-3, d[..., 2])
    t0, t1 = (base - pose.c[2]) / dz, (top - pose.c[2]) / dz
    a, b = np.maximum(np.minimum(t0, t1), 0), np.minimum(np.maximum(t0, t1), reach)
    out = np.zeros((h, w), np.int8)
    hit = b > a
    M = 56
    T = a[hit][:, None] + (b - a)[hit][:, None] * (((np.arange(M) + 0.5) / M) ** 1.5).astype(np.float32)
    n = len(fld)
    ix = np.floor((pose.c[0] + T * d[hit][:, :1]) / cell).astype(np.int64) % n
    iy = np.floor((pose.c[1] + T * d[hit][:, 1:2]) / cell).astype(np.int64) % n
    z = (pose.c[2] + T * d[hit][:, 2:] - base) / (top - base)
    out[hit] = ((fld[ix, iy] - q) * 0.45 > z).any(1)
    return out


def far_check(poses, groups, info, cls, opt):
    """高低對照＋純視差基準。回傳摘要；高度差不夠時回傳 None"""
    alts = np.array([g["alt_ft"] for g in info])
    span = float(alts.max() - alts.min())
    low = [i for i in range(len(info)) if alts[i] < alts.min() + max(1000.0, 0.3 * span)]
    high = [i for i in range(len(info)) if alts[i] >= alts[low].max() + 2500]
    if not high:
        return None
    parts = {"全部高處": high}
    top = [i for i in high if alts[i] >= alts.max() - 0.2 * span]
    if len(top) < len(high):
        parts["最高處"] = top      # 換雲發生得晚時，合在一起會被還沒換的蓋過
    sets = {"low": low, **parts}
    sets = {n: [k for i in g for k in groups[i]] for n, g in sets.items()}
    used = sorted({k for v in sets.values() for k in v})
    xy, rng = np.array([poses[k].c[:2] for k in used]), opt.range_km * 1000
    lo, hi = xy.min(0) - rng, xy.max(0) + rng
    cell = max(100.0, float((hi - lo).max()) / 700)
    ax, ay = np.arange(lo[0], hi[0], cell), np.arange(lo[1], hi[1], cell)
    size = len(ax) * len(ay)
    H, W = cls[used[0]].shape
    planes = [opt.base_m + q for q in (150, 400, 700, 1000) if opt.base_m + q < opt.top_m]
    proj = {(k, p): Plane(poses[k], W / H, hp, ax, ay, rng, opt.sun) for k in used for p, hp in enumerate(planes)}
    need = 1500 * (100.0 / cell) ** 2

    def maps(masks):
        """每組、每個平面一張圖：(扣掉趨勢的雲量, 雲的比例, 看過)"""
        out = {}
        for n, ks in sets.items():
            for p in range(len(planes)):
                L = [proj[k, p].look(masks[k]) for k in ks]
                c, v, b = (np.concatenate([q[i] for q in L]) for i in range(3))
                mu = np.bincount(b, v, 16) / np.maximum(np.bincount(b, minlength=16), 1)      # 越斜看雲越多：每個角度扣掉平均
                cnt = np.bincount(c, minlength=size)
                d = np.maximum(cnt, 1)
                out[n, p] = np.bincount(c, v - mu[b], size) / d, np.bincount(c, v, size) / d, cnt > 0
        return out

    def compare(ml, mh, n):
        """低空對高空：各平面取相關最高的，回傳 (相關, 格數, 翻轉比例, 平面)"""
        best = None
        for p in range(len(planes)):
            (a, ra, sa), (b, rb, sb) = ml["low", p], mh[n, p]
            ok = sa & sb
            m = int(ok.sum())
            if m < need or a[ok].std() < 0.03 or b[ok].std() < 0.03:
                continue
            r = float(np.corrcoef(a[ok], b[ok])[0, 1])
            if best is None or r > best[0]:
                best = r, m, float(((ra[ok] > 0.5) != (rb[ok] > 0.5)).mean()), p
        return best

    real = maps(cls)
    # 假雲：雲量調到和實際一樣多（用平面圖上的雲佔比，不用畫面佔比：畫面會被頭頂一朵近的雲蓋掉），機位完全一樣
    w, h, fc, N_ = 160, round(160 * H / W), 100.0, 12
    F = [lump_field(1000 + q, 512, fc) for q in range(N_)]

    def share_of(masks, ks):
        q = [proj[k, p].look(masks[k])[1] for k in ks for p in range(min(2, len(planes)))]
        return float(np.concatenate(q).mean())
    fit = used[::max(1, len(used) // 10)]
    share, a, b = share_of(cls, fit), -1.5, 3.0
    for i in range(8):
        q = (a + b) / 2
        f = float(np.mean([share_of({k: lump_mask(poses[k], g, fc, q, opt.base_m, opt.top_m, w, h) for k in fit}, fit) for g in F[:4]]))
        a, b = (q, b) if f > share else (a, q)
    fm = [maps({k: lump_mask(poses[k], f, fc, q, opt.base_m, opt.top_m, w, h) for k in used}) for f in F]
    rows = []
    for n, g in parts.items():
        r = compare(real, real, n)
        row = dict(part=n, groups=g, corr=None, verdict="無法判")
        rows.append(row)
        R = {(i, j): compare(fm[i], fm[j], n) for i in range(N_) for j in range(N_)}
        S, D = ([v[0] for (i, j), v in R.items() if v and (i == j) == same] for same in (True, False))
        if not r or len(S) < 9 or len(D) < 60:
            continue
        s, d = float(np.mean(S)), float(np.mean(D))
        zs, zd = (r[0] - s) / max(0.03, float(np.std(S, ddof=1))), (r[0] - d) / max(0.03, float(np.std(D, ddof=1)))
        v = "換雲" if zs < -TH["far_out"] and zd < TH["far_in"] else "同一片" if zd > TH["far_in"] and zs > -TH["far_in"] else "說不準"
        row.update(verdict=v, corr=round(r[0], 3), cells=r[1], flipped=round(r[2], 3), plane_m=round(planes[r[3]]),
                   if_same=round(s, 3), if_same_range=[round(min(S), 3), round(max(S), 3)],
                   if_swapped=round(d, 3), if_swapped_range=[round(min(D), 3), round(max(D), 3)],
                   flipped_if_same=round(float(np.mean([v[2] for (i, j), v in R.items() if v and i == j])), 3),
                   z_same=round(zs, 2), z_swapped=round(zd, 2))
    return dict(low_groups=low, usable=any(r["verdict"] in ("同一片", "換雲") for r in rows), cloud_share=round(share, 3), parts=rows)


def world_check(poses, opt, thr, log):
    keys = pick_keys(poses, 200 * FT, 12.0, 2.0)
    groups = make_groups(poses, keys, 1000 * FT, 10)
    log(f"世界一致：關鍵格 {len(keys)} 張，分 {len(groups)} 段")
    vol = Volume(poses, opt.base_m, opt.top_m, opt.carve_km * 1000, opt.voxel_m, 100.0)
    cls = {k: classify(load_rgb(poses[k].path, opt.width), *thr) for k in keys}
    ng = len(groups)
    # 每格被幾張畫面看過、被幾張確定是空的；各段自己的份另外記，比的時候扣掉
    nsee, nemp = np.zeros(vol.n, np.uint16), np.zeros(vol.n, np.uint16)
    own, info = [], []
    for g, ks in enumerate(groups):
        s1, e1, rs = np.zeros(vol.n, np.uint8), np.zeros(vol.n, np.uint8), []
        for k in ks:
            s, e = vol.carve(poses[k], cls[k], opt.sun)
            s1 += s
            e1 += e
            rs.append(vol.cloud_rays(poses[k], cls[k], opt.sun))
        nsee += s1
        nemp += e1
        own.append((s1, e1, np.concatenate([r[0] for r in rs]), np.concatenate([r[1] for r in rs])))
        info.append(dict(id=g, frames=[poses[k].frame for k in ks], sec=[round(poses[ks[0]].t, 2), round(poses[ks[-1]].t, 2)],
                         alt_ft=round(float(np.mean([poses[k].c[2] for k in ks])) / FT), yaw=round(poses[ks[0]].yaw % 360)))
    for g, (s1, e1, idx, down) in zip(info, own):
        use = down if opt.high_cloud else np.ones(len(down), bool)
        idx = idx[use]
        if len(idx):
            so, eo = (nsee - s1).reshape(-1), (nemp - e1).reshape(-1)
            ok = idx >= 0
            ob = ((so[idx] > 0) & ok).mean(1) >= 0.9             # 整條視線別段幾乎都看過
            bad = ob & (((eo[idx] >= 2) & ok).mean(1) >= 0.97)   # 整條都被別段至少兩張畫面確定是空的
            g["rays"], g["contra"] = int(ob.sum()), (round(float(bad.sum() / ob.sum()), 4) if ob.any() else None)
        else:
            g["rays"], g["contra"] = 0, None
    alts = [g["alt_ft"] for g in info]
    far = far_check(poses, groups, info, cls, opt)
    return dict(groups=info, far=far, span_ft=round(max(alts) - min(alts)), voxel_m=round(float(vol.step[0]))), vol, nsee, nemp, keys, cls


def judge_world(w):
    """換雲判定：回傳 (不通過的理由, 提醒, 證據夠不夠)"""
    fails, warns = [], []
    G = w["groups"]
    seen = [g for g in G if g["contra"] is not None and g["rays"] >= TH["contra_min_rays"]]
    for g in seen:
        if g["contra"] > TH["contra_fail"]:
            fails.append(f"{g['alt_ft']:,} ft（{g['sec'][0]}–{g['sec'][1]} 秒）：{g['contra']:.0%} 的雲，出現在其他時間的畫面確定沒有雲的地方")
    far, unsure = w["far"], False
    for p in (far or {}).get("parts", []):
        if p["corr"] is None:
            continue
        txt = (f"低空和{p['part']}（{len(p['groups'])} 段）對照：遮罩相關 {p['corr']}；純視差基準 同一片 {p['if_same']}（{p['z_same']:+.1f} 個標準差）、"
               f"換一片 {p['if_swapped']}（{p['z_swapped']:+.1f} 個標準差）；翻轉面積 {p['flipped']:.0%}（基準同一片 {p['flipped_if_same']:.0%}）")
        if p["verdict"] == "換雲":
            fails.append(txt)
        elif p["verdict"] == "說不準":
            unsure = True
            warns.append(txt + "：說不準是不是同一片，請人看 strip.png")
    miss = [g for g in G if g not in seen]
    w["groups_judged"] = len(seen)
    if miss:
        warns.append("這幾段可以判的視線太少（整段在雲裡、或別段沒看過那裡）：" +
                     "、".join(f"{g['alt_ft']:,} ft（{g['sec'][0]}–{g['sec'][1]} 秒）" for g in miss))
    ok_far = bool(far and far["usable"])
    enough = len(seen) >= max(2, 0.66 * len(G)) and (ok_far or w["span_ft"] < 3500) and not unsure
    if w["span_ft"] < 3500:
        warns.append(f"整趟高度只差 {w['span_ft']:,} ft，沒有做高低對照：不能證明換高度時雲不變")
    if w["span_ft"] >= 3500 and not ok_far:
        warns.append("低空和高空看到同一塊雲的地方太少，連假雲都分不出是不是同一片，高低對照做不了：鏡頭要讓低空也看得到上方的雲")
    return fails, warns, enough


# ───────────────────────── 2 跳動 ─────────────────────────
_CTX = {}


def _init(ctx):
    _CTX.update(ctx)


def _img(i):
    c = _CTX.setdefault("cache", {})
    if i not in c:
        for k in [k for k in c if k < i - _CTX["maxlag"] - 1]:
            del c[k]
        rgb = load_rgb(_CTX["poses"][i].path, _CTX["w"])
        c[i] = (luma(rgb), classify(rgb, *_CTX["thr"]))
    return c[i]


def _step(i, j):
    """第 i 張照鏡頭移動投影到第 j 張，回傳 (全畫面剩餘差, 最大 1% 區塊差, 亮度變化的中位數)"""
    A, B = _CTX["poses"][i], _CTX["poses"][j]
    a, _ = _img(i)
    b, cb = _img(j)
    h, w = b.shape
    d = B.rays(w, h)
    hp = _CTX["plane"]
    # 每個像素假設一個距離：往雲層方向＝雲層平面、看到海＝海面、其他＝很遠
    tz = np.full((h, w), 1e6)
    dz = d[..., 2]
    with np.errstate(divide="ignore", invalid="ignore"):
        tc, ts = (hp - B.c[2]) / dz, -B.c[2] / dz
    tc = np.where(tc > 0, np.maximum(tc, 800.0), tc)      # 鏡頭和雲同高時平面會貼到臉上，至少當作 800 m
    tz = np.where((tc > 0) & (tc < 4e4) & ((cb != 0) | (dz > 0)), tc, np.where((ts > 0) & (ts < 1e6), ts, tz))
    P = B.c + d * tz[..., None] - A.c
    u, v, z = A.project(P, w, h)
    ok = (z > 0) & (u >= 2) & (u <= w - 3) & (v >= 2) & (v <= h - 3)
    if ok.mean() < 0.15:
        return np.nan, np.nan, np.nan
    wa = ndi.map_coordinates(a, [v, u], order=1, mode="nearest")
    m = ok.astype(np.float32)
    k = 9
    nrm = ndi.uniform_filter(m, k)
    best = None
    # 雲是立體的，平面假設會差一兩個像素：每一塊各自取最合的小位移
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            s = wa if not (dx or dy) else ndi.shift(wa, (dy, dx), order=0, mode="nearest")
            r = ndi.uniform_filter(np.abs(b - s) * m, k)
            best = r if best is None else np.minimum(best, r)
    q = (best / np.maximum(nrm, 1e-3))[nrm > 0.8]
    if q.size < 100:
        return np.nan, np.nan, np.nan
    return float(q.mean()), float(np.percentile(q, 99)), float(np.median(b[ok] - wa[ok]))


def _chunk(job):
    lag, a, b = job
    return [(lag, j, *_step(j - lag, j)) for j in range(a, b)]


def pop_check(poses, opt, thr, log):
    """回傳 (跳動事件, 每格數字, 摘要, 判過的比例)"""
    # 切成間隔一致、取樣夠密的連續段；缺圖或取樣太疏的地方不判
    segs, a = [], 0
    for i in range(1, len(poses) + 1):
        if i == len(poses) or (i - a >= 2 and poses[i].frame - poses[i - 1].frame != poses[a + 1].frame - poses[a].frame) \
                or poses[i].t - poses[i - 1].t > TH["pop_max_dt"]:
            if i - a >= 8 and poses[i - 1].t - poses[a].t >= 0.8:
                segs.append((a, i))
            a = i
    log(f"跳動：{len(segs)} 段連續畫面，{sum(b - a for a, b in segs)}／{len(poses)} 張")
    if not segs:
        return [], {}, {}, 0.0
    meta, jobs = [], []
    for a, b in segs:
        dt = float(np.median(np.diff([p.t for p in poses[a:b]])))
        # 兩種間隔：相鄰一張（硬切），約 0.25 秒（很快的淡換，一張一張看不出來）
        lags = (1, max(2, round(0.25 / dt)))
        meta.append((a, b, dt, lags))
        jobs += [(L, k, min(k + 60, b)) for L in lags for k in range(a + L, b, 60)]
    ctx = dict(poses=poses, w=min(opt.width, 480), thr=thr, plane=opt.base_m + 0.3 * (opt.top_m - opt.base_m), maxlag=max(m[3][1] for m in meta))
    if opt.jobs > 1:
        with Pool(min(opt.jobs, 2), _init, (ctx,)) as pool:
            res = pool.map(_chunk, jobs, chunksize=1)
    else:
        _init(ctx)
        res = [_chunk(j) for j in jobs]
        _CTX.clear()
    raw = {(q[0], q[1]): q[2:] for r in res for q in r}
    rows, pops = {}, []
    names = ("mean", "block", "luma")
    for s0, s1, dt, lags in meta:
        n, half = s1 - s0, max(4, round(1.0 / dt))
        for which, L in zip(("next", "quarter"), lags):
            D = np.array([raw.get((L, s0 + i), (np.nan,) * 3) for i in range(n)])
            for c, nm in enumerate(names):
                if nm == "luma" and L > 1:      # 隔久了雲的面積本來就會變，中位數會跟著換邊，只看相鄰
                    continue
                x = D[:, c]
                if nm == "luma":      # 慢慢變亮變暗不算，扣掉附近的趨勢
                    x = np.array([abs(x[i] - np.nanmedian(x[max(0, i - half):i + half + 1])) if np.isfinite(x[i]) else np.nan for i in range(n)])
                e = L + (0 if L == 1 else L // 2) + 1      # 鄰格：避開同一次事件會碰到的格（間隔 L 的比對會連續碰到 L 格）
                for i in range(L, n):
                    win = np.r_[x[max(0, i - half):max(0, i - L)], x[i + L + 1:i + half + 1]]
                    win = win[np.isfinite(win)]
                    if not np.isfinite(x[i]) or win.size < 4:
                        continue
                    med = float(np.median(win))
                    v, ratio = float(x[i]), float(x[i] / max(med, 0.05))
                    rows.setdefault(s0 + i, {})[f"{nm}_{which}"] = (v, med, ratio)
                    nb = [x[k] for k in (i - e, i + e) if 0 <= k < n and np.isfinite(x[k])]
                    if v > TH["pop_floor_" + nm] and ratio > TH["pop_ratio"] and nb and v > TH["pop_spike"] * max(nb):
                        p = poses[s0 + i]
                        pops.append(dict(frame=p.frame, sec=round(p.t, 3), alt_ft=round(p.c[2] / FT), signal=nm,
                                         compare="前一張" if L == 1 else f"前 {L} 張", value=round(v, 2), local_median=round(med, 3), ratio=round(ratio, 1)))
    # 同一次事件只留最明顯的一筆
    ev = []
    for p in sorted(pops, key=lambda p: -p["ratio"]):
        if all(abs(p["sec"] - q["sec"]) > 0.3 for q in ev):
            ev.append(p)
    ev.sort(key=lambda p: p["sec"])
    head = {}
    for k in sorted({k for r in rows.values() for k in r}):
        q = np.array([r[k] for r in rows.values() if k in r])
        head[k] = dict(median=round(float(np.median(q[:, 0])), 3), max=round(float(q[:, 0].max()), 3), max_ratio=round(float(q[:, 2].max()), 2))
    return ev, rows, head, len(rows) / max(1, len(poses) - 1)


# ───────────────────────── 3 長條圖 ─────────────────────────
def auto_track(vol, nsee, nemp, poses, keys):
    """挑一朵周圍是空的、從頭到尾看得到的雲"""
    s, e = nsee.astype(np.float32), nemp.astype(np.float32)
    k = min(vol.n[2] - 1, int(400 / vol.step[2]))
    s, e = s[:, :, k], e[:, :, k]
    f = e / np.maximum(s, 1)
    r = max(1, int(1500 / vol.step[0]))
    ring = ndi.uniform_filter(f, 2 * r + 1)
    core = ndi.uniform_filter(f, 3)
    score = np.minimum(s, np.percentile(s, 99)) * (1 - np.minimum(core * 4, 1)) * (0.1 + ring)
    i, j = np.unravel_index(score.argmax(), score.shape)
    return float(vol.ax[0][i]), float(vol.ax[1][j]), float(vol.ax[2][k])


def make_strip(poses, keys, pt, km, path, n=14):
    """同一個世界點（跟著雲走的座標）從低到高的裁切，固定實際大小"""
    pt = np.array(pt, float)
    seen = []
    for k in keys:
        p = poses[k]
        u, v, z = p.project((pt - p.c)[None], 1600, 900)
        dist = float(np.linalg.norm(pt - p.c))
        if z[0] > 1 and 0 < u[0] < 1600 and 0 < v[0] < 900 and 600 < dist < 25000:
            seen.append((k, dist))
    if len(seen) > n:
        seen = [seen[i] for i in np.unique(np.linspace(0, len(seen) - 1, n).round().astype(int))]
    if not seen:
        return []
    S = 260
    sheet = Image.new("RGB", (S * min(7, len(seen)), (S + 34) * math.ceil(len(seen) / 7)), (20, 20, 20))
    dr = ImageDraw.Draw(sheet)
    rec = []
    for q, (k, dist) in enumerate(seen):
        p = poses[k]
        im = Image.open(p.path).convert("RGB")
        W, H = im.size
        u, v, z = p.project((pt - p.c)[None], W, H)
        half = max(6.0, 0.5 * km * 1000 * p.focal(H) / dist)
        x0, y0 = float(u[0]) + 0.5, float(v[0]) + 0.5
        c = im.crop([round(x0 - half), round(y0 - half), round(x0 + half), round(y0 + half)]).resize((S, S), Image.BICUBIC)
        ox, oy = (q % 7) * S, (q // 7) * (S + 34)
        sheet.paste(c, (ox, oy + 34))
        cx, cy = ox + S // 2, oy + 34 + S // 2
        for a, b in (((cx - 9, cy), (cx - 4, cy)), ((cx + 4, cy), (cx + 9, cy)), ((cx, cy - 9), (cx, cy - 4)), ((cx, cy + 4), (cx, cy + 9))):
            dr.line([a, b], fill=(255, 60, 40), width=1)
        alt = p.c[2] / FT
        dr.text((ox + 4, oy + 3), f"#{p.frame} {p.t:.1f}s  {alt:,.0f} ft", fill=(255, 255, 255))
        dr.text((ox + 4, oy + 17), f"dist {dist / FT:,.0f} ft ({dist / 1000:.1f} km)", fill=(190, 190, 190))
        rec.append(dict(frame=p.frame, alt_ft=round(alt), dist_m=round(dist)))
    sheet.save(path)
    return rec


def mask_sheet(poses, keys, cls, path):
    """遮罩抽查圖：左原圖、右遮罩（白＝雲、黑＝沒有雲、紅＝說不準）"""
    ks = [keys[i] for i in np.unique(np.linspace(0, len(keys) - 1, 8).round().astype(int))]
    tiles = []
    for k in ks:
        c = cls[k]
        a = load_rgb(poses[k].path, c.shape[1]).astype(np.uint8)
        m = np.zeros_like(a)
        m[c == 1] = 255
        m[c == -1] = (200, 40, 30)
        t = Image.fromarray(np.hstack([a, m]))
        t = t.resize((640, round(640 * t.height / t.width)))
        ImageDraw.Draw(t).text((4, 4), f"#{poses[k].frame} {poses[k].c[2] / FT:,.0f} ft", fill=(255, 0, 0))
        tiles.append(t)
    h = tiles[0].height
    s = Image.new("RGB", (1280, h * math.ceil(len(tiles) / 2)))
    for i, t in enumerate(tiles):
        s.paste(t, ((i % 2) * 640, (i // 2) * h))
    s.save(path)


# ───────────────────────── 主流程 ─────────────────────────
def run(folder, opt, quiet=False):
    log = (lambda *_: None) if quiet else (lambda s: print(s, flush=True))
    csv_path = opt.csv or os.path.join(folder, "fly_frames.csv")
    poses, nfile, src = load_poses(folder, csv_path, opt)
    if len(poses) < 12:
        raise ValueError(f"對得上姿勢的畫面只有 {len(poses)} 張，太少")
    out = opt.out or os.path.join(folder, "flight_check")
    os.makedirs(out, exist_ok=True)
    warns = []
    if len(poses) < nfile:
        warns.append(f"{nfile - len(poses)} 張畫面在 csv 裡沒有對應的列，沒有檢查")
    fr = sorted(set(np.diff([p.frame for p in poses]).tolist()))
    if len(fr) > 1:
        warns.append(f"畫面編號不連續（間隔有 {fr[:6]}），斷開的地方不判跳動")
    # 遮罩門檻：整趟抽樣自動分兩群
    smp = [load_rgb(poses[i].path, 160) for i in np.unique(np.linspace(0, len(poses) - 1, 40).astype(int))]
    S = np.concatenate([sat(a).ravel() for a in smp])
    Y = np.concatenate([luma(a).ravel() for a in smp])
    dark = opt.dark
    mid, eta = otsu(S[Y > dark])
    a, b = S[(Y > dark) & (S < mid)], S[(Y > dark) & (S >= mid)]
    lo = opt.mask_lo if opt.mask_lo is not None else mid - 0.15 * (mid - float(np.median(a)))
    hi = opt.mask_hi if opt.mask_hi is not None else mid + 0.15 * (float(np.median(b)) - mid)
    thr = (lo, hi, dark)
    log(f"畫面 {len(poses)} 張，姿勢來源：{src}；雲遮罩：飽和度 ≤{lo:.3f} 是雲、≥{hi:.3f} 沒有雲（兩群分開程度 {eta:.2f}）")
    if eta < 0.6:
        warns.append(f"雲和天空的顏色分不太開（{eta:.2f}＜0.6），遮罩不可靠：看 masks.png，用 --mask-lo／--mask-hi 指定")
    w, vol, nsee, nemp, keys, cls = world_check(poses, opt, thr, log)
    fails, wn, enough = judge_world(w)
    warns += wn
    ev, rows, head, cover = pop_check(poses, opt, thr, log)
    if cover < TH["pop_cover"]:
        warns.append(f"只有 {cover:.0%} 的畫面能判跳動（取樣要密到每 {TH['pop_max_dt'] * 1000:.0f} ms 以內一張，最好每格都存）")
    mask_sheet(poses, keys, cls, os.path.join(out, "masks.png"))
    pt = tuple(opt.track) if opt.track else auto_track(vol, nsee, nemp, poses, keys)
    strip = make_strip(poses, keys, pt, opt.strip_km, os.path.join(out, "strip.png"))
    swap, pop = bool(fails), bool(ev)
    if eta < 0.6 or not enough:
        warns.append("世界一致的證據不足，不能說通過")
    code = 1 if swap or pop else (0 if enough and cover >= opt.pop_cover and eta >= 0.6 else 2)
    res = dict(result={0: "通過", 1: "不通過", 2: "無法判定"}[code], exit_code=code, swap=swap, pop=pop, swap_reasons=fails,
               pops=ev, warnings=warns, frames=len(poses), pose_source=src, mask=dict(lo=lo, hi=hi, separation=eta), thresholds=TH,
               pop_summary=head, pop_coverage=round(cover, 3), world=w, track_point_m=[round(v) for v in pt], strip=strip)
    with open(os.path.join(out, "report.json"), "w", encoding="utf-8") as fh:
        json.dump(res, fh, ensure_ascii=False, indent=1)
    cols = sorted({c for r in rows.values() for c in r})
    with open(os.path.join(out, "frames.csv"), "w", newline="", encoding="utf-8-sig") as fh:
        c = csv.writer(fh)
        c.writerow(["frame", "sim_s", "alt_ft", "yaw"] + [q for k in cols for q in (k, k + "_median")])
        for i in sorted(rows):
            c.writerow([poses[i].frame, f"{poses[i].t:.4f}", round(poses[i].c[2] / FT), round(poses[i].yaw, 2)] +
                       [f"{z:.3f}" if z is not None else "" for k in cols for z in rows[i].get(k, (None, None))[:2]])
    pk = ["id", "alt_ft", "yaw", "sec", "rays", "contra"]
    with open(os.path.join(out, "groups.csv"), "w", newline="", encoding="utf-8-sig") as fh:
        c = csv.DictWriter(fh, pk, extrasaction="ignore")
        c.writeheader()
        c.writerows(w["groups"])
    for s in fails[:8]:
        log("換雲：" + s)
    if len(fails) > 8:
        log(f"  …另外 {len(fails) - 8} 筆見 report.json")
    for p in ev[:12]:
        log(f"跳動：第 {p['frame']} 張（{p['sec']} 秒，{p['alt_ft']:,} ft）和{p['compare']}比，{p['signal']} 差 {p['value']}，是附近中位數的 {p['ratio']} 倍")
    for s in warns:
        log("注意：" + s)
    log(f"結果：{res['result']}；輸出在 {out}（strip.png 要人看過）")
    return res


# ───────────────────────── 自我測試：假的立體雲 ─────────────────────────
N, NZ, VX, DZ = 256, 16, 100.0, 100.0      # 25.6 km 見方、1,300–2,900 m
SW, SH = 256, 144
Z0 = 1300.0
DENSE = ((3.6, 5.6), (7.3, 9.0), (16.8, 18.4))


def make_field(seed, vary=0.0):
    """積雲場：小丘狀的雲頂、平雲底，加細節。vary＞0＝和原本只差一點的另一片"""
    r = np.random.default_rng(seed)
    g = lambda s, q=r: (lambda a: a / a.std())(ndi.gaussian_filter(q.standard_normal((N, N)).astype(np.float32), s, mode="wrap"))
    base = 0.85 * g(7) + 0.5 * g(3.2)
    det = (lambda a: a / a.std())(ndi.gaussian_filter(r.standard_normal((N, N, NZ)).astype(np.float32), (1.3, 1.3, 1.0), mode=("wrap", "wrap", "nearest")))
    if vary:
        q = np.random.default_rng(seed + 999)
        base = base + vary * g(4, q)
    z = (np.arange(NZ) + 0.5) / NZ
    top = np.clip((base - 0.45) * 0.62, 0, 1)[..., None]
    return np.clip((top - z) * 9 + det * 0.45 * (top > 0), 0, 1).astype(np.float32) * (top > 0.02)


def self_path():
    """400→10,000 ft 爬升（14 秒，穿過雲層）→ 轉 360°（6 秒，帶坡度）→ 俯衝回雲層裡（5 秒）。
    為了省時間，只有 DENSE 這幾段每 1/30 秒一張（判跳動用），其他每 0.25 秒一張。飛得比遊戲快，比真的情況難。"""
    P, x, y = [], 0.0, 0.0
    for fr in range(25 * 60):
        t = fr / 60
        if t < 14:
            z, yaw, pit, v, roll = 400 + 9600 * t / 14, 40.0, 2 - 12 * t / 14, 190, 0.0
        elif t < 20:
            s = (t - 14) / 6
            z, yaw, pit, v, roll = 10000, 40 + 360 * (s * s * (3 - 2 * s)), -10, 190, 20 * math.sin(math.pi * s)
        else:
            s = (t - 20) / 5
            z, yaw, pit, v, roll = 10000 - 4500 * s, 40.0, -10 - 12 * min(1, 2 * s), 230, 0.0
        x += v / 60 * math.cos(math.radians(yaw))
        y += v / 60 * math.sin(math.radians(yaw))
        if fr % (2 if any(a <= t < b for a, b in DENSE) else 15) == 0:
            P.append((fr, t, x, y, z * FT, yaw, pit, roll))
    return P


def render(job):
    """粗略光線步進，存成 JPG（和真的截圖一樣 95）"""
    path, row, wb, which = job
    fr, t, x, y, z, yaw, pit, roll = row
    F = _CTX["fields"]
    p = Pose(fr, t, x, y, z, yaw, pit, 60.0, roll)
    d = p.rays(SW, SH).astype(np.float32)
    dz = np.where(np.abs(d[..., 2]) < 1e-3, 1e-3, d[..., 2])
    t0, t1 = (Z0 - z) / dz, (Z0 + NZ * DZ - z) / dz
    a, b = np.maximum(np.minimum(t0, t1), 0), np.minimum(np.maximum(t0, t1), 22000)
    hit = b > a
    dh, a, b = d[hit], a[hit], b[hit]
    M = 48
    s = ((np.arange(M) + 0.5) / M) ** 1.6      # 近的地方取樣密一點
    ds = np.diff(np.r_[0, (np.arange(1, M + 1) / M) ** 1.6]).astype(np.float32)
    T = (a[:, None] + (b - a)[:, None] * s).astype(np.float32)
    C = [((c0 + T * dh[:, i:i + 1]) - o) / e - 0.5 for i, (c0, o, e) in enumerate(((x, 0, VX), (y, 0, VX), (z, Z0, DZ)))]
    zz = C[2]
    look = lambda f: ndi.map_coordinates(_CTX["pad"][f], [C[0] % N, C[1] % N, zz + 1], order=1, mode="nearest", prefilter=False)
    den = look(which) if wb <= 0 else (look("B") if wb >= 1 else (1 - wb) * look(which) + wb * look("B"))
    tau = np.cumsum(den * ds * ((b - a)[:, None]) * 0.012, 1)
    Tr = np.exp(-tau)
    wgt = np.diff(np.c_[np.ones(len(Tr), np.float32), Tr], axis=1) * -1
    al = wgt.sum(1)
    # 雲底偏灰藍、雲頂亮；遠的蒙上霧色
    shade = np.clip(0.62 + 0.38 * np.clip(zz / NZ * 1.8, 0, 1), 0, 1)
    lit = (wgt * shade).sum(1) / np.maximum(al, 1e-4)
    far = (wgt * T).sum(1) / np.maximum(al, 1e-4)
    el = d[..., 2]
    sky = np.array([95, 145, 215], np.float32) * (1 - 0.35 * np.clip(el, 0, 1))[..., None]
    hz = np.array([165, 195, 228], np.float32)
    k = np.exp(-np.abs(el) * 14)[..., None]
    img = np.where(el[..., None] > 0, sky, np.array([28, 62, 105], np.float32)) * (1 - k) + hz * k
    fog = (1 - np.exp(-far / 45000))[:, None]
    col = (lit[:, None] * np.array([250, 250, 250], np.float32) + (1 - lit[:, None]) * np.array([120, 140, 165], np.float32)) * (1 - fog) + hz * fog
    img[hit] = img[hit] * (1 - al[:, None]) + col * al[:, None]
    img += np.random.default_rng(fr).normal(0, 1.2, img.shape)
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(path, quality=95)


def _init_render(fields):
    _CTX["fields"] = fields
    _CTX["pad"] = {k: np.pad(np.concatenate([v, v[:1]], 0)[:, list(range(N)) + [0]], ((0, 0), (0, 0), (1, 1))) for k, v in fields.items()}


def _case(job):
    folder, out, d = job
    return run(folder, argparse.Namespace(**{**d, "out": out, "jobs": 1}), quiet=True)


def selftest(opt):
    t0 = time.time()
    root = opt.keep or tempfile.mkdtemp(prefix="azr_flight_selftest_")
    os.makedirs(root, exist_ok=True)
    A = make_field(11)
    fields = dict(A=A, B=make_field(77), C=make_field(11, 0.35))
    print(f"假雲：雲量 {np.mean(A.max(-1) > 0.3):.0%}；「差一點」的那片和原本的密度相關 "
          f"{np.corrcoef(A.ravel(), fields['C'].ravel())[0, 1]:.2f}；另一片 {np.corrcoef(A.ravel(), fields['B'].ravel())[0, 1]:.2f}", flush=True)
    path = self_path()
    cut = next(i for i, r in enumerate(path) if r[4] > 3500 * FT)
    flash = next(i for i, r in enumerate(path) if r[1] >= 17.6)
    cases = {"a": "雲固定不變", "b": "5,000–8,000 ft 換成另一片", "c": "3,500 ft 一格之內切成稍微不同的一片", "d": "轉彎中只有一格閃成稍微不同的一片",
             "e": "雲不變，轉彎中整張突然亮 4%"}
    clip = dict(c=(3.6, 5.6), d=DENSE[2], e=DENSE[2])      # 跳動那兩種只要前後一小段
    jobs, src = [], {}
    for i, r in enumerate(path):
        name = f"fly_{r[0]:05d}.jpg"
        s = min(max((r[4] / FT - 5000) / 3000, 0), 1)
        wb = s * s * (3 - 2 * s)
        want = {"a": (0.0, "A"), "b": (wb, "A"), "c": (0.0, "C" if i >= cut else "A"), "d": (0.0, "C" if i == flash else "A"), "e": (0.0, "A")}
        for c, key in want.items():
            if c in clip and not clip[c][0] <= r[1] < clip[c][1]:
                continue
            if key == (0.0, "A") and c != "a":      # 一樣的畫面不重算
                src[(c, name)] = "a"
            else:
                jobs.append((os.path.join(root, c, name), r, *key))
    for c in cases:
        os.makedirs(os.path.join(root, c), exist_ok=True)
        with open(os.path.join(root, c, "fly_frames.csv"), "w", newline="") as fh:
            w = csv.writer(fh)
            w.writerow("frame,sim_s,alt_ft,real_ms,x_m,y_m,z_m,yaw,pitch,vfov,roll".split(","))
            for r in path:
                w.writerow([r[0], f"{r[1]:.4f}", round(r[4] / FT), 16.7, *(f"{v:.4f}" for v in r[2:7]), 60, f"{r[7]:.4f}"])
    with Pool(min(opt.jobs, 2), _init_render, (fields,)) as pool:
        for _ in pool.imap_unordered(render, jobs, chunksize=4):
            pass
    lit_from = path[flash][0]
    for (c, name), s in src.items():
        d = os.path.join(root, c, name)
        if os.path.exists(d):
            os.remove(d)
        if c == "e" and int(name[4:9]) >= lit_from:
            Image.fromarray(np.clip(np.asarray(Image.open(os.path.join(root, s, name)), np.float32) * 1.04, 0, 255).astype(np.uint8)).save(d, quality=95)
            continue
        os.link(os.path.join(root, s, name), d)
    print(f"畫了 {len(jobs)} 張，{time.time() - t0:.0f} 秒", flush=True)
    opt.base_m, opt.top_m, opt.csv, opt.fly, opt.track, opt.sun = Z0, Z0 + NZ * DZ, None, None, None, None
    opt.pop_cover = 0.0      # 自我測試故意只有幾段是密的
    opt.wind, opt.lag, opt.high_cloud, opt.mask_lo, opt.mask_hi = "0,0", 0, False, None, None
    want = {"a": (False, False), "b": (True, None), "c": (None, True), "d": (None, True), "e": (None, True)}
    good = True
    with Pool(min(opt.jobs, 2)) as pool:
        results = dict(zip(cases, pool.map(_case, [(os.path.join(root, c), os.path.join(root, "out_" + c), vars(opt)) for c in cases], chunksize=1)))
    for c, zh in cases.items():
        r = results[c]
        W = r["world"]
        ok = all(w is None or w == g for w, g in zip(want[c], (r["swap"], r["pop"]))) and r["exit_code"] == (0 if c == "a" else 1)
        if c in "cde":      # 跳動要抓在對的那一格
            f0 = path[cut if c == "c" else flash][0]
            ok &= any(abs(p["frame"] - f0) <= 12 for p in r["pops"])
        good &= ok
        h = r["pop_summary"]
        cs = [g["contra"] for g in W["groups"] if g["contra"] is not None and g["rays"] >= TH["contra_min_rays"]]
        print(f"({c}) {zh}：{r['result']}（換雲 {r['swap']}、跳動 {r['pop']}）{'符合預期' if ok else '★不符預期'}")
        if c in "ab":
            print(f"    立體矛盾 最大 {max(cs, default=-1):.4f}（超過 {TH['contra_fail']} 不通過；{len(cs)}／{len(W['groups'])} 段判過）；"
                  + "高低對照 " + "、".join(f"{q['part']} {q['verdict']} 相關 {q['corr']}（基準 同一片 {q.get('if_same')} {q.get('if_same_range')}、換一片 "
                                           f"{q.get('if_swapped')} {q.get('if_swapped_range')}）翻轉 {q.get('flipped')}" for q in W["far"]["parts"]))
        print("    " + "；".join(f"{k} 最大 {v['max']}（{v['max_ratio']} 倍）" for k, v in h.items()))
        for p in r["pops"]:
            print(f"    跳動：第 {p['frame']} 張 {p['signal']} 和{p['compare']}比差 {p['value']}，{p['ratio']} 倍")
        for s in r["swap_reasons"][:3]:
            print("    " + s)
        for s in r["warnings"]:
            if c in "ab":
                print("    注意：" + s)
    print(f"自我測試{'全部符合預期' if good else '有不符預期的'}，共 {time.time() - t0:.0f} 秒")
    if opt.keep:
        print(f"畫面與輸出留在 {root}")
    else:
        import shutil
        shutil.rmtree(root, ignore_errors=True)
    return 0 if good else 1


def nums(n):
    def f(s):
        v = [float(q) for q in s.strip('"').split(",")]
        if len(v) not in n:
            raise argparse.ArgumentTypeError(f"要 {'或'.join(map(str, n))} 個數字")
        return v
    return f


def main():
    ap = argparse.ArgumentParser(description="連續飛行檢查：雲是不是同一片、有沒有跳動", allow_abbrev=False)
    A = ap.add_argument
    A("folder", nargs="?", help="fly_00000.jpg／.png 所在的資料夾")
    A("--csv", help="預設 <資料夾>/fly_frames.csv")
    A("--out", help="輸出資料夾，預設 <資料夾>/flight_check")
    A("--fly", type=nums((6, 8)), help="csv 沒有姿勢時用，同 -AzrFly：起始ft,結束ft,秒,俯仰,方位,水平m/s[,起點北ft,起點東ft]")
    A("--cycles", type=float, default=0.0, help="同 -AzrFlyCycles")
    A("--orbit", type=nums((5,)), help="同 -AzrOrbit")
    A("--vfov", type=float, default=60.0, help="垂直視角，csv 沒有 vfov 時用")
    A("--lag", type=int, default=0, help="畫面比 csv 的姿勢晚幾格")
    A("--wind", default="0,0", help="雲移動的速度 北,東（m/s），csv 沒有 cloud_dx_m 時用")
    A("--base-m", type=float, default=1300.0, help="雲層最低（m）；要比真的雲底略低")
    A("--top-m", type=float, default=3600.0, help="雲層最高（m）；要比最高的雲頂略高")
    A("--range-km", type=float, default=20.0, help="平面比對最遠距離，上限 25")
    A("--carve-km", type=float, default=12.0, help="立體矛盾最遠距離")
    A("--voxel-m", type=float, default=120.0)
    A("--high-cloud", action="store_true", help="上面還有另一層雲（卷雲、高積雲）：不用往上看的視線判矛盾")
    A("--sun", type=nums((2,)), help="太陽 高度角,方位（度）：避開太陽與海面反光")
    A("--mask-lo", type=float, help="飽和度低於這個＝雲")
    A("--mask-hi", type=float, help="飽和度高於這個＝沒有雲")
    A("--dark", type=float, default=60.0, help="亮度（0–255）低於這個＝不是雲")
    A("--track", type=nums((3,)), help="長條圖追的點 北m,東m,高m；預設自動挑")
    A("--strip-km", type=float, default=3.0, help="長條圖每格的實際寬度")
    A("--width", type=int, default=480, help="分析用的畫面寬")
    A("--jobs", type=int, default=2, help="行程數，最多 2")
    A("--selftest", action="store_true")
    A("--keep", help="自我測試的畫面留在這個資料夾")
    o = ap.parse_args()
    o.range_km = min(o.range_km, 25.0)
    o.pop_cover = TH["pop_cover"]
    if o.selftest:
        return selftest(o)
    if not o.folder:
        ap.error("要給畫面資料夾，或 --selftest")
    if o.top_m <= o.base_m:
        ap.error("--top-m 要比 --base-m 高")
    try:
        return run(o.folder, o)["exit_code"]
    except (ValueError, OSError, KeyError) as e:
        print(f"錯誤：{type(e).__name__} {e}", file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
