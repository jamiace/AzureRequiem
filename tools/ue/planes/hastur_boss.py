# -*- coding: utf-8 -*-
"""Hastur 的機身：拿無人機（uav.bin）去改，加四片前掠刀翼、背脊、機首三叉和核心、深色裝甲（導演 2027-01-01：「Hastur你可以拿無人機那個版本去修改，讓他比較有boss感」）。造型是【我們訂的】。
  python3 -I tools/ue/planes/hastur_boss.py <放 uav.bin、T_Plane_uav.png 的資料夾> <輸出資料夾> [ue/Source/AzrWeather/Private/AzrPlaneRig.inc]      要 numpy、pillow
輸出：hastur.bin（整架）、T_Plane_hastur.png、hastur_lamp.bin（會發光的零件）、AzrHasturBody.inc、報告.txt，和預覽用的 tri.bin。接 build_planes.py（AZR_PLANES_ONLY=hastur）、build_hastur.py。
加上去的零件每一件都是自己封閉的實體，根部插進機身裡，不靠接邊，所以不會有縫。座標：網頁的軸（機頭 −z、上 +y、右 +x），放大 2.1 倍以前"""
import struct, sys
import numpy as np
from PIL import Image, ImageFilter

SRC, OUT = sys.argv[1:3]; SCALE, HIT, CUT = 2.1, 9.0, .75      # CUT：塗裝圖上面四分之三是原本的機身，下面四分之一給新零件
b = open(SRC + "/uav.bin", "rb").read(); nm, nn = struct.unpack_from("<2i", b, 4); assert (nm, nn) == (1, 1); HEAD = 12 + 140 + 64 + 16 * 4      # AZF1：一種材質、一個節點
nv, nt, ns = struct.unpack_from("<3i", b, HEAD); at = HEAD + 12 + 12 * ns; V = np.frombuffer(b, "<f4", nv * 12, at).reshape(nv, 12).copy(); T = np.frombuffer(b, "<u4", nt * 3, at + nv * 48).reshape(nt, 3); P0 = V[:, :3].astype(float); V[:, 7] = (V[:, 7] % 1.0) * CUT
UP = np.array([0., 1, 0]); FWD = np.array([0., 0, -1]); unit = lambda a: a / np.linalg.norm(a)
body, lamp, lines, rear = [], [], {}, {}


def solid(rings, tip0, tip1, to, uvw=.35, strip=None):
    """一圈一圈接起來的封閉實體，兩頭收到一點。面各自有法線（硬邊的裝甲板）"""
    R = [np.asarray(r, float) for r in rings]; n = len(R[0]); tri = [(tip0, R[0][(k + 1) % n], R[0][k]) for k in range(n)] + [(tip1, R[-1][k], R[-1][(k + 1) % n]) for k in range(n)]
    for A, B in zip(R, R[1:]):
        for k in range(n): q = (k + 1) % n; tri += [(A[k], A[q], B[q]), (A[k], B[q], B[k])]
    code = [((0., .5), (0., (k + 1) / n), (0., k / n)) for k in range(n)] + [((1., .5), (1., k / n), (1., (k + 1) / n)) for k in range(n)] + [c for i in range(len(R) - 1) for k in range(n) for a, b, k1 in ((i / (len(R) - 1), (i + 1) / (len(R) - 1), k + 1),) for c in (((a, k / n), (a, k1 / n), (b, k1 / n)), ((a, k / n), (b, k1 / n), (b, k / n)))]
    tri = np.array(tri); code = np.array(code); vol = np.einsum("ij,ij->i", tri[:, 0], np.cross(tri[:, 1], tri[:, 2])).sum(); tri, code = (tri[:, ::-1], code[:, ::-1]) if vol < 0 else (tri, code)
    N = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]); l = np.linalg.norm(N, axis=1); keep = l > 1e-9; tri, code, N = tri[keep], code[keep], N[keep] / l[keep][:, None]
    v = np.zeros((len(tri), 3, 12), "f4"); v[..., :3] = tri; v[..., 3:6] = N[:, None]; ax = np.abs(N).argmax(1)
    for i in range(3): m = ax == i; a = tri[m][..., [j for j in (2, 0, 1) if j != i]]; v[m, :, 6] = a[..., 0] * uvw % 64; v[m, :, 7] = a[..., 1] * uvw
    u = v[..., 6:8]; u -= np.floor(u.min(1, keepdims=True)); u[..., 0] = np.clip(u[..., 0] * .5, .004, .996); u[..., 1] = CUT + .004 + np.clip(u[..., 1] * .5, 0, 1) * (1 - CUT - .008); v[..., 11] = 1
    if strip is not None:      # 亮件：U＝沿刀翼 0～1；V＝種類＋橫過亮帶 0～1（輪廓點的順序：上面 0～1、下面 1～0）
        q = code[..., 1] * n; v[..., 6] = code[..., 0]; v[..., 7] = strip + .02 + .96 * np.where(q <= n / 2 - 1, q, n - 1 - q).clip(0, n / 2 - 1) / (n / 2 - 1)
    to.append(v.reshape(-1, 12))


def blade(path, chord, thick, side, name=None, groove=.46, wide=.075, kind=0.):
    """一片刀翼：前後兩片裝甲夾一道會亮的溝，後緣再一道。path：前緣的點；side：刀面的法線"""
    n = len(path)
    for a, c, t, to in ((0., groove, 1., body), (groove - .01, groove + wide + .01, 1.03, lamp), (groove + wide, .93, .9, body), (.92, 1., .9, lamp)):      # 最後那一道：後緣的亮線，從正後方看得到
        rings = []
        for i in range(n):
            x = np.linspace(a, c, 4); h = np.interp(x, [0, .3, .62, 1], [.02, 1, .85, .16]) * thick[i] * t; o = path[i] + np.outer(x * chord[i], -FWD); rings.append(np.vstack([o + np.outer(h, side), (o - np.outer(h, side))[::-1]]))
        solid(rings, rings[0].mean(0), rings[-1].mean(0), to, strip=None if to is body else kind if a < .9 or kind else 2.)
    if name: lines[name] = [path[i] - FWD * chord[i] * .06 for i in range(1, n)]; rear[name] = [path[i] - FWD * chord[i] for i in range(1, n)]


s = np.array([0, .16, .3, .32, .5, .68, .7, .85, 1.]); kink = lambda u, y: np.interp(u, [0, .31, .69, 1], y)      # 三段直線、兩個折角：像裝甲板，不像蟲腳
for sx in (-1, 1):
    for tag, ang, reach, z0, back, c0, t0 in (("上", 33, 4.75, 1.55, 3.7, 2.1, .17), ("下", -36, 3.75, 1.65, 2.6, 1.7, .14)):
        d = np.array([sx * np.cos(np.radians(ang)), np.sin(np.radians(ang)), 0]); bow = np.array([-sx * np.sin(np.radians(ang)), np.cos(np.radians(ang)), 0]) * np.sign(ang)      # 往前掠、末端往內勾，像爪子
        path = [np.array([sx * .35, .02, 0]) + d * (.35 + reach * u) + bow * kink(u, [0, .30, .26, -.30]) + np.array([0, 0, z0 - back * kink(u, [0, .14, .52, 1])]) for u in s]
        ch = c0 * kink(s, [1, .84, .50, .07]); path[0], ch[0] = (np.array([sx * .5, -.08, 1.2]), 1.3) if ang > 0 else (np.array([sx * .55, -.04, 1.3]), 1.15)      # 根部埋進機身裡（機身在 x .5 這裡只有 y −.2～.1、z 到 2.5），不然會浮在外面
        blade(path, ch, t0 * kink(s, [1.7, 1.35, .9, .2]), bow, tag + ("左" if sx < 0 else "右"))
top = lambda z: P0[(np.abs(P0[:, 2] - z) < .3) & (np.abs(P0[:, 0]) < .3), 1].max()
for i, (z, h) in enumerate(((-1.55, .42), (-.75, .66), (.1, .95), (1.0, 1.3), (1.95, 1.0))):      # 背脊：一排往後倒的背鰭，中間最高
    k = np.linspace(0, 1, 5); path = [np.array([0, top(z + .35) - .16 + h * u, z + .85 * h * u ** .8]) for u in k]; blade(path, (.72 + .22 * h) * (1 - .86 * k), .085 * (1 - .8 * k), np.array([1., 0, 0]), "背%d" % i, kind=6.)
CORE = np.array([0, -.02, -4.0])
for i, a in enumerate((90, 212, 328)):      # 機首三叉：從機身往前伸，尖端往內收，圍住核心
    d = np.array([np.cos(np.radians(a)), np.sin(np.radians(a)), 0]); w = np.cross(d, FWD); rings = []; k = np.array([0, .3, .32, .62, .64, 1])
    for u in k: c = np.array([0, -.02, 0]) + d * np.interp(u, [0, .31, .63, 1], [.22, .60, .62, .22]) + np.array([0, 0, -1.6 - 3.7 * u]); r = np.interp(u, [0, .31, .63, 1], [.24, .27, .20, .02]); rings.append([c + d * r * .9, c + w * r * .95 + d * r * .2, c + w * r * .5 - d * r * .7, c - w * r * .5 - d * r * .7, c - w * r * .95 + d * r * .2])
    solid(rings, np.array(rings[0]).mean(0), np.array(rings[-1]).mean(0) + FWD * .1, body)
phi = np.linspace(0, np.pi, 8)[1:-1]; th = np.linspace(0, 2 * np.pi, 12, endpoint=False); solid([[CORE + .24 * np.array([np.sin(p) * np.cos(t), np.sin(p) * np.sin(t), -1.7 * np.cos(p)]) for t in th] for p in phi], CORE + [0, 0, -.42], CORE + [0, 0, .42], lamp, strip=4.)
for sx in (-1, 1):      # 肩甲：蓋住刀翼根部，把發動機艙包起來
    for z, L, r in ((.35, 1.5, .50), (1.35, 1.45, .46)):
        c = np.array([sx * 1.42, .13, z]); sec = lambda zz, r: [c + np.array([sx * x * r, y * r * .72, zz]) for x, y in ((-1, .1), (-.55, .85), (.35, .9), (1.15, .25), (1.0, -.5), (0, -.9), (-.9, -.6))]
        solid([sec(0, r * .55), sec(.28 * L, r), sec(.86 * L, r * 1.04), sec(L, r * .8)], c + [0, 0, 0], c + [0, 0, L], body)

s64 = lambda t: t.encode()[:63].ljust(64, b"\0")
def save(f, mat, tex, v, t): open(OUT + "/" + f, "wb").write(b"AZF1" + struct.pack("<2i", 1, 1) + s64(mat) + s64(tex) + struct.pack("<i2f", 0, .42, 1) + s64("body") + b[12 + 140 + 64:HEAD] + struct.pack("<6i", len(v), len(t), 1, 0, 0, len(t)) + v.astype("<f4").tobytes() + t.astype("<u4").tobytes())
new = np.vstack(body); A = np.vstack([V, new]); I = np.vstack([T, np.arange(len(new)).reshape(-1, 3) + nv]); save("hastur.bin", "skin", "T_Plane_hastur", A, I); LV = np.vstack(lamp); LI = np.arange(len(LV)).reshape(-1, 3); save("hastur_lamp.bin", "lamp", "", LV, LI)
q = np.vstack([np.c_[(v[t][:, :, :3] @ np.array([[0, 1, 0], [0, 0, 1], [-1, 0, 0]]) * SCALE).reshape(-1, 9), np.full(len(t), k)] for v, t, k in ((A, I, 0), (LV, LI, 1))]).astype("<f4"); open(OUT + "/tri.bin", "wb").write(q.tobytes())      # 給 hastur_preview.cpp
# ---- 塗裝：原本的白、藍綠、橘全部換成深色裝甲，留下面板的明暗；新零件用同一種深色，畫面板線
im = Image.open(SRC + "/T_Plane_uav.png").convert("RGB"); W, H = im.size; g = np.asarray(im.resize((W, int(H * CUT)), Image.LANCZOS).convert("L")).astype("f4") / 255; soft = np.asarray(Image.fromarray(np.uint8(g * 255)).filter(ImageFilter.GaussianBlur(14))).astype("f4") / 255
v = np.clip(.11 + .09 * g + .30 * (g - soft), .04, .34); rng = np.random.default_rng(7); q = np.full((H - v.shape[0], W), .165, "f4")
for y in range(0, q.shape[0], 64):
    x = 0
    while x < W: w = int(rng.integers(70, 220)); q[y:y + 64, x:x + w] += rng.uniform(-.045, .035); q[y:y + 64, x:x + 3] = .06; x += w
    q[y:y + 3] = .06
v = np.vstack([v, q]) + rng.normal(0, .006, (H, W)); Image.fromarray(np.uint8(np.clip(v[..., None] * np.array([.80, .93, 1.20]), 0, 1) * 255)).save(OUT + "/T_Plane_hastur.png")
# ---- 給程式的數字：發光的線（前、右、上，放大後公尺）、報告
ue = lambda p: (-p[2] * SCALE, p[0] * SCALE, p[1] * SCALE); f3 = lambda p: "float3(%.2f, %.2f, %.2f)" % ue(p)
print("核心", f3(CORE)); [print("後緣", k, " ".join(f3(l[i]) for i in (0, 2, 5, 7))) for k, l in rear.items() if k[0] != "背"]; [print(k, " ".join(f3(l[i]) for i in ((0, 3, 5, 7) if k[0] != "背" else (0, 3)))) for k, l in lines.items()]
far = np.linalg.norm(A[:, :3], axis=1) * SCALE; S = np.ptp(np.vstack([A, LV])[:, :3], 0) * SCALE; ft = lambda m: "%.1f ft（%.1f 公尺）" % (m / .3048, m)
r = "翼展 %s、高 %s、長 %s\n三角形 機身 %d、發光 %d\n規則的碰撞球半徑 %s 不變；機身最遠點離中心 %s（原本的無人機 %s），%.0f%% 的面在球外\n" % (ft(S[0]), ft(S[1]), ft(S[2]), len(I), len(LI), ft(HIT), ft(far.max()), ft(np.linalg.norm(P0, axis=1).max() * SCALE), 100 * (far[I].min(1) > HIT).mean()); print(r); open(OUT + "/報告.txt", "w").write(r)
open(OUT + "/AzrHasturBody.inc", "w").write("// 由 tools/ue/planes/hastur_boss.py 產生，不要手改。放大倍率、噴口半徑（放大前，公尺）、雷射起點（模型裡，前、右、上，公尺，還沒放大）\nconstexpr double BodyScale = %.5f, NozR = .5; const FVector LaserAt(%.4f, %.4f, %.4f);\n" % (SCALE, -CORE[2] + .41, CORE[0], CORE[1]))
# ---- 關節表：和無人機同一列（沒有可動部位、噴口不變），只換名稱、檔名、翼尖
if len(sys.argv) > 3:
    rows = [l for l in open(sys.argv[3], encoding="utf8") if not l.startswith('{"UFO-NULL"')]; i = next(k for k, l in enumerate(rows) if l.startswith('{"UAV"')); row = rows[i].replace('{"UAV", "uav"', '{"UFO-NULL", "hastur"'); a = row.index("}}, {{0, {"); e = row.index("}}, {{{", a); tips = [LV[k, :3] for k in (LV[:, 0].argmin(), LV[:, 0].argmax())]
    rows.insert(i + 1, row[:a] + "}}, {" + ", ".join("{0, {%.4gf, %.4gf, %.4gf}}" % (-t[2], t[0], t[1]) for t in tips) + row[e + 1:]); open(sys.argv[3], "w", encoding="utf8").writelines(rows)
