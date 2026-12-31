# -*- coding: utf-8 -*-
"""把五種樹叢（make_grove_meshes.py）拍成貼圖，島上的樹改用貼圖畫（導演 2026-12-27 02:32：不要真的用多邊形的樹，善用 bump 等貼圖效果）。
用法：python -I tools/ue/canopy_bake.py <SM_AzrGrove_A～E.obj 的資料夾> <輸出資料夾>      （要 numpy、numba、Pillow；約 1 分鐘）
由上往下拍（畫在島的地面上，AzrCanopy.ush）：2048×1024，每格 512＝40 m，順序 A B C D／E，其餘空著
  T_AzrCanopyA：R＝高度／18 m、G＝明暗、B＝這棵樹的亂數、A＝蓋住多少
  T_AzrCanopyN：R、G＝法線的水平分量、B＝四周有多開闊（遮蔽）、A＝投影子用的樹高／18 m（葉叢之間的縫補滿、邊緣放軟；AzrTree_Long 讀）
  T_AzrCanopyH：R、G、B、A＝往貼圖 +X、+Y、−X、−Y 看，擋住天空的仰角正弦。太陽比它低＝在影子裡（一次取樣就有樹冠自己的影子和落在草地上的影子）
斜著拍（貼近低飛才用的樹圖片，AzrGroveCard）：每種一組 2048×2048，每格 256＝32 m，橫 8 格 × 直 8 格＝16 個方位 × 4 個仰角（CARD_EL）
  T_AzrGroveCard_<種>：R、G＝鏡頭座標的法線（右、上）、B＝明暗、A＝透明度；T_AzrGroveCardT_<種>：R＝亂數、G＝前後深淺、B＝遮蔽（1＝開闊）
"""
import os, sys
import numpy as np
from numba import njit
from PIL import Image

KINDS, SIZE_M, RES, HMAX = "ABCDE", 40.0, 512, 18.0
CARD_M, CARD_RES, CARD_AZ, CARD_EL, CARD_Z = 32.0, 256, 16, (4.0, 24.0, 44.0, 64.0), 6.0
SS = 3      # 每邊多取幾倍再平均


def load(f):
    v, t, n, i = [], [], [], []
    for x in open(f, encoding="utf-8"):
        k = x[:2]
        if k == "v ": v.append(x.split()[1:])
        elif k == "vt": t.append(x.split()[1:])
        elif k == "vn": n.append(x.split()[1:])
        elif k == "f ": i.append([c.split("/")[0] for c in x.split()[1:]])
    return np.array(v, "f8") / 100, np.array(n, "f8"), np.array(t, "f8"), np.array(i, "i8") - 1


@njit(cache=True)
def raster(q, a, tri, W, H):
    """q＝(x, y, 深度；大的在前)，a＝每個頂點帶的值；回傳深度圖和內插後的值"""
    Z = np.full((H, W), -1e9); O = np.zeros((H, W, a.shape[1]))
    for t in range(len(tri)):
        i, j, k = tri[t]; ax, ay = q[i, 0], q[i, 1]; bx, by = q[j, 0], q[j, 1]; cx, cy = q[k, 0], q[k, 1]
        ar = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        if abs(ar) < 1e-12: continue
        for y in range(max(0, int(np.ceil(min(ay, by, cy) - .5))), min(H, int(np.floor(max(ay, by, cy) - .5)) + 1)):
            for x in range(max(0, int(np.ceil(min(ax, bx, cx) - .5))), min(W, int(np.floor(max(ax, bx, cx) - .5)) + 1)):
                X, Y = x + .5, y + .5
                w1 = ((X - ax) * (cy - ay) - (Y - ay) * (cx - ax)) / ar; w2 = ((bx - ax) * (Y - ay) - (by - ay) * (X - ax)) / ar; w0 = 1 - w1 - w2
                if w0 < 0 or w1 < 0 or w2 < 0: continue
                z = w0 * q[i, 2] + w1 * q[j, 2] + w2 * q[k, 2]
                if z > Z[y, x]:
                    Z[y, x] = z
                    for c in range(a.shape[1]): O[y, x, c] = w0 * a[i, c] + w1 * a[j, c] + w2 * a[k, c]
    return Z, O


def down(x, s=SS):
    h, w = x.shape[0] // s, x.shape[1] // s
    return x.reshape(h, s, w, s, -1).mean((1, 3))


def spread(rgb, a):
    """透明的地方填最近的顏色：縮小時樹的邊緣才不會混進黑色"""
    from scipy import ndimage as nd
    i = nd.distance_transform_edt(a <= .02, return_distances=False, return_indices=True)
    return rgb[i[0], i[1]]


def horizon(h, dx, dy, cell):
    """往 (dx, dy) 看出去的地平線仰角正弦；柔一點：附近幾個仰角的平均會在縮小時自然發生"""
    best = np.zeros_like(h); d = 1.0
    while d < 90:
        k = int(round(d)); s = np.zeros_like(h); y0, x0 = dy * k, dx * k; H, W = h.shape
        s[max(0, -y0):H - max(0, y0), max(0, -x0):W - max(0, x0)] = h[max(0, y0):H - max(0, -y0), max(0, x0):W - max(0, -x0)]
        e = (s - h) / (k * cell); best = np.maximum(best, e); d *= 1.22
        if d < k + 1: d = k + 1
    return best / np.sqrt(1 + best * best)


CLUMP_M = 1.9      # 樹冠裡一團葉叢多大（公尺）【提案】
# 團心原本排在整齊的立方格子上、只亂七成：從正北、正東看過去一團團排成直排橫排，樹冠像織布（12-30 查圖）。格子先歪著轉、再慢慢扭曲，團心在格子裡全亂
CLUMP_ROT = np.array([[.36, .48, -.80], [-.80, .60, .0], [.48, .64, .60]])


@njit(cache=True)
def clump(P, w):
    """葉叢：P＝每點在樹叢裡的位置。回傳 (往團心外的方向 xyz, 團邊的暗縫 0～1)。位置是樹叢自己的座標，換方位、仰角拍還是同一團"""
    H, W = w.shape; O = np.zeros((H, W, 4))
    for y in range(H):
        for x in range(W):
            if w[y, x] <= 0: continue
            p0, p1, p2 = P[y, x, 0] / CLUMP_M, P[y, x, 1] / CLUMP_M, P[y, x, 2] / CLUMP_M
            p0, p1, p2 = p0 + .18 * np.sin(1.13 * p1 + .71 * p2 + 1.), p1 + .18 * np.sin(1.31 * p2 - .83 * p0 + 2.), p2 + .18 * np.sin(1.07 * p0 + .59 * p1 + 3.)
            q = np.array([CLUMP_ROT[n, 0] * p0 + CLUMP_ROT[n, 1] * p1 + CLUMP_ROT[n, 2] * p2 for n in range(3)]); c = np.floor(q); b1 = b2 = 9.0; d = np.zeros(3)
            for i in range(-1, 2):
                for j in range(-1, 2):
                    for k in range(-1, 2):
                        a, b, e = c[0] + i, c[1] + j, c[2] + k; h = np.sin(a * 127.1 + b * 311.7 + e * 74.7) * 43758.5453; h -= np.floor(h); h2 = h * 57.31 - np.floor(h * 57.31); h3 = h * 911.7 - np.floor(h * 911.7)
                        dx, dy, dz = q[0] - a - h, q[1] - b - h2, q[2] - e - h3; l = np.sqrt(dx * dx + dy * dy + dz * dz)
                        if l < b1: b2 = b1; b1 = l; d[0], d[1], d[2] = dx, dy, dz
                        elif l < b2: b2 = l
            R = CLUMP_ROT      # 方向轉回樹叢自己的座標
            for n in range(3): O[y, x, n] = (R[0, n] * d[0] + R[1, n] * d[1] + R[2, n] * d[2]) / max(b1, .1)
            O[y, x, 3] = min(max(1 - (b2 - b1) / .45, 0.), 1.)
    return O


def u8(x): return np.uint8(np.clip(x, 0, 1) * 255 + .5)


def solid(h, m):
    """投影子用的樹高：竹子、針葉這種細長的樹冠，縮小讀會漏掉一塊塊，影子剩幾個尖三角；先補滿 1.6 m 以內的縫再放軟。m＝一格幾公尺"""
    from scipy import ndimage as nd
    disk = lambda r: np.hypot(*np.mgrid[-r:r + 1, -r:r + 1]) <= r
    x = h.reshape(h.shape[0] // 4, 4, -1, 4).max((1, 3)); x = nd.grey_closing(np.pad(x, 16), footprint=disk(round(1.6 / (4 * m))))[16:-16, 16:-16]; x = nd.gaussian_filter(nd.maximum_filter(x, footprint=disk(1)), 1.6)
    return np.kron(x, np.ones((4, 4)))


def main(src, out):
    from scipy import ndimage as nd
    os.makedirs(out, exist_ok=True); A, N, Hz = np.zeros((1024, 2048, 4), "u1"), np.zeros((1024, 2048, 4), "u1"), np.zeros((1024, 2048, 4), "u1"); N[..., :2] = 128; N[..., 2] = 255
    for ki, k in enumerate(KINDS):
        v, n, t, f = load(os.path.join(src, "SM_AzrGrove_%s.obj" % k)); vis = t[:, 1]; R = RES * SS; px = R / SIZE_M
        # 由上往下：貼圖 +x＝樹叢的 +X、+y＝樹叢的 +Y
        Z, O = raster(np.stack([(v[:, 0] + SIZE_M / 2) * px, (v[:, 1] + SIZE_M / 2) * px, v[:, 2]], 1), np.concatenate([n, vis[:, None], t[:, :1], v], 1), f, R, R)
        a = (Z > .05).astype("f8"); K = clump(O[..., 5:8], a); O[..., :3] = O[..., :3] * np.where(O[..., 2:3] < 0, -1, 1) + .8 * K[..., :3]; O[..., :3] /= np.maximum(np.linalg.norm(O[..., :3], axis=-1, keepdims=True), 1e-3); h = np.maximum(Z, 0) * a; w = down(a[..., None])[..., 0]; W = np.maximum(w, 1e-3)
        avg = lambda x: down((x * a)[..., None])[..., 0] / W
        nz = O[..., :3]; nx, ny, vv, tt, hh = avg(nz[..., 0]), avg(nz[..., 1]), avg(O[..., 3]), avg(O[..., 4]), down(h[..., None])[..., 0]
        # 樹冠的大形狀：一片片葉子的法線太碎，加上高度圖的坡度，一團團葉叢才看得出受光面和背光面
        hs = nd.gaussian_filter(hh, 2.2); gy, gx = np.gradient(hs, SIZE_M / RES); nl = 1 / np.sqrt(1 + .35 * (gx * gx + gy * gy)); nx = .45 * nx - .55 * np.sqrt(.35) * gx * nl; ny = .45 * ny - .55 * np.sqrt(.35) * gy * nl
        ao = np.zeros_like(hh)
        for s, m in ((4, .30), (10, .35), (24, .35)): ao += m * np.clip((nd.gaussian_filter(hh, s) - hh) / (s * SIZE_M / RES * 1.5) + .05, 0, 1)
        ao = 1 - (1 - ao) * (1 - .55 * avg(K[..., 3]))
        r, c = ki // 4 * RES, ki % 4 * RES; sl = (slice(r, r + RES), slice(c, c + RES))
        col = spread(np.stack([hh / HMAX, vv, tt], -1), w); A[sl] = u8(np.concatenate([np.concatenate([hh[..., None] / HMAX, col[..., 1:]], -1), w[..., None]], -1))
        nn = spread(np.stack([nx, ny], -1), w); N[sl] = u8(np.concatenate([nn * .5 + .5, (1 - ao)[..., None], solid(hh * (w > .35), SIZE_M / RES)[..., None] / HMAX], -1))
        hb = nd.gaussian_filter(hh, 1.6)      # 一片片葉子的影子太碎，只留葉叢和樹冠的
        Hz[sl] = u8(np.stack([horizon(hb, dx, dy, SIZE_M / RES) for dx, dy in ((1, 0), (0, 1), (-1, 0), (0, -1))], -1))
        # 斜著拍
        top = nd.gaussian_filter(hh, 3.) / np.maximum(nd.gaussian_filter(w, 3.), .05)
        C, T = np.zeros((2048, 2048, 4)), np.zeros((2048, 2048, 3)); C[..., :2] = .5; R2 = CARD_RES * 2; p2 = R2 / CARD_M
        for e, el in enumerate(CARD_EL):
            for z in range(CARD_AZ):
                az, er = 2 * np.pi * z / CARD_AZ, np.radians(el); to = np.array([np.cos(az) * np.cos(er), np.sin(az) * np.cos(er), np.sin(er)]); rt = np.array([-np.sin(az), np.cos(az), 0]); up = np.cross(to, rt)      # to＝往鏡頭、rt＝畫面右、up＝畫面上
                q = v - [0, 0, CARD_Z]; Z, O = raster(np.stack([R2 / 2 + q @ rt * p2, R2 / 2 - q @ up * p2, q @ to], 1), np.concatenate([n, vis[:, None], t[:, :1], v[:, 2:], v], 1), f, R2, R2)
                a = ((Z > -1e8) & (O[..., 5] > -.3)).astype("f8"); w = down(a[..., None], 2)[..., 0]; W = np.maximum(w, 1e-3); avg = lambda x: down((x * a)[..., None], 2)[..., 0] / W
                K = clump(O[..., 6:9], a); nn = O[..., :3]; nn = nn * np.where((nn @ to)[..., None] < 0, -1, 1) + .8 * K[..., :3]; nn /= np.maximum(np.linalg.norm(nn, axis=-1, keepdims=True), 1e-3); dz = avg(np.where(a > 0, Z, 0)); cz = CARD_M / CARD_RES
                # 法線一半看葉子、一半看葉叢的大形狀；遮蔽＝比四周凹進去多少、越低越暗（樹冠下面）
                full = np.where(w > .02, dz, -9.); big = nd.gaussian_filter(full, 1.6); gy, gx = np.gradient(big, cz); gn = 1 / np.sqrt(1 + .5 * (gx * gx + gy * gy)); ox = .5 * avg(nn @ rt) - .5 * np.sqrt(.5) * gx * gn; oy = .5 * avg(nn @ up) + .5 * np.sqrt(.5) * gy * gn
                # 圖外是天空、不擋光：填成最近那棵樹的深淺（填固定值，叢裡靠後的樹會整棵算成凹進去，上緣貼一圈黑）
                jy, jx = nd.distance_transform_edt(w < .5, return_distances=False, return_indices=True); fill = dz[jy, jx]
                oc = sum(m * np.clip((nd.gaussian_filter(fill - np.where(w < .5, 1., 0.), s) - fill) / 1.6 + .08, 0, 1) for s, m in ((3, .4), (8, .35), (18, .25)))
                # 比前面的樹遠，不等於照不到光：露在樹冠頂的地方收掉大半，往下 3 m 才算滿【提案】
                sky = np.clip((nd.map_coordinates(top, [(avg(O[..., 7]) + SIZE_M / 2) * RES / SIZE_M, (avg(O[..., 6]) + SIZE_M / 2) * RES / SIZE_M], order=1, mode="nearest") - avg(O[..., 8])) / 3., 0, 1)[jy, jx]
                hh = avg(O[..., 5]); oc = 1 - np.clip(oc, 0, 1) * .85 * (.3 + .7 * sky); oc *= (1 - .55 * avg(K[..., 3])) * (.55 + .45 * np.clip(hh / max(1., .75 * v[:, 2].max()), 0, 1))
                g = np.stack([ox * .5 + .5, oy * .5 + .5, avg(O[..., 3]), avg(O[..., 4]), avg(np.where(a > 0, Z, 0)) / CARD_M + .5], -1); g = spread(g, w)
                i = e * CARD_AZ + z; y, x = i // 8 * CARD_RES, i % 8 * CARD_RES; b = 3      # 每格留 3 像素空邊，縮小時才不會沾到隔壁
                w[:b] = w[-b:] = 0; w[:, :b] = w[:, -b:] = 0; s2 = (slice(y, y + CARD_RES), slice(x, x + CARD_RES)); C[s2] = np.concatenate([g[..., :3], w[..., None]], -1); T[s2] = np.stack([g[..., 3], g[..., 4], spread(oc, w)], -1)
        Image.fromarray(u8(C)).save(os.path.join(out, "T_AzrGroveCard_%s.png" % k)); Image.fromarray(u8(T)).save(os.path.join(out, "T_AzrGroveCardT_%s.png" % k))
        s = A[sl]; print(k, "蓋住 %.1f%%、最高 %.1f m" % (100 * (s[..., 3] / 255).mean(), hh.max()), flush=True)
    Image.fromarray(np.zeros((4, 4, 4), "u1")).save(os.path.join(out, "T_AzrCanopyNone.png"))      # 材質的預設圖：沒有樹
    # 樹圖片的四邊形：角落放在 32 m 方塊的對角，引擎算剔除範圍時才包得住（真正的位置由材質擺：AzrCard_WPO）
    with open(os.path.join(out, "SM_AzrGroveCard.obj"), "w", newline="\n") as o: o.write("o SM_AzrGroveCard\nv -1600 -1600 -1000\nv 1600 1600 -1000\nv 1600 1600 2200\nv -1600 -1600 2200\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nvn 0 0 1\nf 1/1/1 2/2/1 3/3/1\nf 1/1/1 3/3/1 4/4/1\n")
    for x, m in (("A", A), ("N", N), ("H", Hz)): Image.fromarray(m).save(os.path.join(out, "T_AzrCanopy%s.png" % x))


if __name__ == "__main__":
    main(*sys.argv[1:3])
