# -*- coding: utf-8 -*-
"""從 run_les.py 的雲塊切出一座座完整的雲塔，做成塔庫給 bake_towers.cpp 的 les 選項。
用法：python3 cut_towers.py <輸出 towers.bin> <預覽.png> <雲塊.npz…>
每座存「離雲面多遠」（m，正＝裡面，int8 ×4），水平 42.53 m、垂直 32 m 一格，第 0 層是雲底。形狀比例照模擬，沒有壓扁。
檔案：int32 座數；每座 int32 nx ny nz、float32 半徑 高（m）、int8[nz][ny][nx]。數值【提案】"""
import sys
import numpy as np
from concurrent.futures import ThreadPoolExecutor
from scipy.ndimage import label, find_objects, distance_transform_edt as edt, binary_dilation, gaussian_filter
from PIL import Image

DX, DZ, PAD = 42.53, 32.0, 10


def cut(f):
    n = np.load(f); e = n["e"].astype("f4"); dz = float(n["dz"]) if "dz" in n.files else 40.0; out = []
    z = (640 + DZ * np.arange(90)) / dz - .5; z = z[z < len(e) - 1.001]; k = z.astype(int); w = (z - k)[:, None, None].astype("f4"); e = e[k] * (1 - w) + e[k + 1] * w
    e = np.tile(e, (1, 2, 2))[:, :400, :400] - .1 - .5 * np.clip((np.arange(len(e)) * DZ - 350) / 200, 0, 1)[:, None, None]      # 高處攤開的薄板不要；重複鋪一點，跨邊的塔才切得到完整的
    c = e > 0; top = np.where(c.any(0), (len(c) - c[::-1].argmax(0)) * DZ, 0); lab, m = label(binary_dilation(top > 480, iterations=2))
    for i, s in enumerate(find_objects(lab)):
        y0, y1, x0, x1 = s[0].start - PAD, s[0].stop + PAD, s[1].start - PAD, s[1].stop + PAD
        if y0 < 0 or x0 < 0 or y1 > 400 or x1 > 400 or (y0 + y1) / 2 >= 256 + PAD * 3 or (x0 + x1) / 2 >= 256 + PAD * 3: continue
        g = lab[y0:y1, x0:x1] == i + 1; b = e[:, y0:y1, x0:x1] - 4 * np.clip((edt(~g) - 1) / 5, 0, 1); q, _ = label(b > 0); v = np.bincount(q.ravel()); v[0] = 0
        if v.max() < 200: continue
        q = q == v.argmax(); b = np.where(q | binary_dilation(q), b, np.minimum(b, -.5)); nzt = q.any((1, 2)); lo, hi = np.flatnonzero(nzt)[[0, -1]]; H = (hi + 1) * DZ; area = q.any(0).sum(); R = np.sqrt(area / np.pi) * DX
        foot = q[2:9].any(0).sum() / area; fill = q.sum() / (area * (hi + 1))      # 底有沒有站穩、是不是實心
        R0 = np.sqrt(q.any(0).sum() / np.pi) * DX; ar = q.sum((1, 2)); m = max(int((hi + 1) * .45), 3); over = ar[m:].max() / max(ar[:m].max(), 1)      # 上半比下半寬＝像屋簷、像香菇，不收
        if over > (1.1 if R0 < 600 else .9): continue
        if lo > 5 or H < 550 or not 230 < R < 1300 or foot < .45 or fill < (.30 if R < 600 else .38) or H / R > 2.7: continue
        h = hi + 6; b = b[:h] if h <= len(b) else np.pad(b, ((0, h - len(b)), (0, 0), (0, 0)), constant_values=-3)
        gz, gy, gx = np.gradient(b, DZ, DX, DX); near = b / np.maximum(np.sqrt(gz ** 2 + gy ** 2 + gx ** 2), 2e-3); pad = np.pad(b > 0, ((4, 0), (0, 0), (0, 0)), mode="edge"); far = (edt(pad, (DZ, DX, DX)) - edt(~pad, (DZ, DX, DX)))[4:]
        s_ = np.where(np.abs(far) < 60, np.clip(near, far - 40, far + 40), far)
        for k in range(len(s_) - 2, -1, -1): s_[k] = np.maximum(s_[k], s_[k + 1] - 15)      # 往外伸的部分由下面漸縮的雲撐住，不留屋簷、香菇、拱洞（硬要一層比一層寬會變石頭錐，盲評輸）
        # 細黑縫補起來（先脹 70 m 再縮回），塔根加寬、往上漸收
        P = 5; w = np.pad(s_, ((0, P), (P, P), (P, P)), constant_values=-200) > -70; w = np.pad(w, ((4, 0), (0, 0), (0, 0)), mode="edge"); s_ = np.maximum(s_, (edt(w, (DZ, DX, DX)) - 70)[4:4 + len(s_), P:-P, P:-P] * (edt(w, (DZ, DX, DX)) > 0)[4:4 + len(s_), P:-P, P:-P] + np.where(w[4:4 + len(s_), P:-P, P:-P], 0, -200))
        t = np.arange(len(s_)) * DZ / H; s_ = s_ + (.34 * R * np.clip(1 - t / .55, 0, 1) ** 1.3)[:, None, None]; ar = (s_ > 0).sum((1, 2)); n4 = max(int(.25 * (hi + 1)), 1)
        if ar[2 * n4:].max() > .72 * ar[n4] or ar[3 * n4:].max() > .55 * ar[n4]: continue      # 頭大身小的不收
        a = np.sqrt(ar[ar > 0] / ar.max()); h = len(a)
        if max((a[k:].max() / a[k] for k in range(h // 4, h - 2)), default=1) >= 1.025 or a[int(h * .75)] >= .56: continue      # 往上又變粗＝頂著一顆球
        out.append((R, H, foot * fill * min(H / R, 1.6), np.clip(np.round(s_ / 4), -127, 127).astype("i1")))
    return out


out, pv, files = sys.argv[1], sys.argv[2], sys.argv[3:]
with ThreadPoolExecutor(2) as ex: L = [t + (f,) for f, r in zip(files, ex.map(cut, files)) for t in r]
print("切出", len(L)); 
# 小、中、大各留最好的，大小都有得挑
K = []; print('\n'.join('%5.0f %5.0f %.2f %s' % (t[0], t[1], t[2], t[4].split('/')[-2:]) for t in sorted(L, key=lambda t: -t[0])[:12]))
for a, b, n in ((230, 420, 24), (420, 650, 30), (650, 1000, 26), (1000, 1300, 6)): g = sorted((t for t in L if a <= t[0] < b), key=lambda t: -t[2])[:n]; K += g; print("%d～%d m 半徑：%d 座" % (a, b, len(g)))
with open(out, "wb") as fo:
    np.int32(len(K)).tofile(fo)
    for R, H, _, a, _ in K: np.array(a.shape[::-1], "i4").tofile(fo); np.array([R, H], "f4").tofile(fo); a.tofile(fo)
# 預覽：側面剪影上打一點光
W = 160; S = np.full((-(-len(K) // 10) * W, 10 * W), 60, "u1")
for i, (R, H, _, a, _) in enumerate(K):
    c = a > 0; d = np.where(c.any(1), c.argmax(1), 0); n = np.gradient(gaussian_filter(d.astype("f4"), .7)); g = np.where(c.any(1), np.clip(150 + 60 * n[0] - 45 * n[1], 30, 255), 60)[::-1].astype("u1"); im = Image.fromarray(g).resize((min(int(g.shape[1] * 2.1), W), min(int(g.shape[0] * 1.6), W))); S[(i // 10 + 1) * W - im.size[1]:(i // 10 + 1) * W, i % 10 * W:i % 10 * W + im.size[0]] = np.asarray(im)
Image.fromarray(S).save(pv)
