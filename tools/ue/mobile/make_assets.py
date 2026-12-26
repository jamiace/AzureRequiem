# -*- coding: utf-8 -*-
"""手機版要下載的素材：從已有的分布圖縮成手機吃得下的大小。全部是程式自己算的，沒有外部素材。
用法：python make_assets.py <T_AzrSkyKitBU.png> <T_AzrHigh.png> <islands.bin 或 -> <輸出資料夾> <版本>
輸出：<名稱>-<sha256 前 12 碼>.<副檔名> 和 manifest.json。
  azrm_map.raw    2048×2048 RGBA8（R 連片雲（已聚成大塊）、G 雲海高低、B 小積雲、A 卷雲），由大到小接著放所有縮小層
  azrm_noise.raw  64³ RGBA8（R 大團、G 小團、B／A 海浪用的兩張獨立起伏）＋縮小層
  islands.bin     網頁版同一份島嶼高度圖"""
import hashlib, json, os, sys
import cv2, numpy as np

def pyramid(a, dims):
    out = []
    while True:
        out.append(np.round(np.clip(a, 0, 1) * 255).astype(np.uint8).tobytes())
        if a.shape[0] == 1: return b"".join(out)
        s = a.shape; n = s[0] // 2
        a = a.reshape(n, 2, n, 2, 4).mean((1, 3)) if dims == 2 else a.reshape(n, 2, n, 2, n, 2, 4).mean((1, 3, 5))

def box(a, l):      # 週期性地糊成 2^l 格寬（等於讀第 l 層縮小圖）
    f = lambda k: cv2.resize(a.reshape(a.shape[0] >> k, 1 << k, -1, 1 << k).mean((1, 3)), a.shape, interpolation=cv2.INTER_CUBIC); i = int(l)
    return f(i) * (1 - l + i) + f(i + 1) * (l - i)

def worley(n, f, rng):
    p = rng.random((f, f, f, 3)); g = (np.arange(n) + .5) / n * f; c = np.floor(g).astype(int); r = np.full((n, n, n), 9., np.float32)
    for dz in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                q = p[np.ix_((c + dz) % f, (c + dy) % f, (c + dx) % f)]
                d = (c[:, None, None] + dz + q[..., 0] - g[:, None, None]) ** 2 + (c[None, :, None] + dy + q[..., 1] - g[None, :, None]) ** 2 + (c[None, None, :] + dx + q[..., 2] - g[None, None, :]) ** 2
                r = np.minimum(r, d)
    return 1 - np.clip(np.sqrt(r), 0, 1)

def band(n, lo, hi, rng, slope=1.8):      # 週期性的起伏：只留 lo～hi 圈的頻率
    f = np.fft.fftfreq(n) * n; k = np.sqrt(f[:, None, None] ** 2 + f[None, :, None] ** 2 + f[None, None, :] ** 2); k[0, 0, 0] = 1
    a = np.fft.ifftn(np.fft.fftn(rng.normal(size=(n, n, n))) * k ** -slope * ((k >= lo) & (k <= hi))).real
    return a / a.std()

def main():
    bu, hi, isl, out, ver = sys.argv[1:6]; os.makedirs(out, exist_ok=True); N = 2048
    a = cv2.imread(bu, cv2.IMREAD_UNCHANGED).astype(np.float32)[..., [2, 1, 0]] / 65535; h = cv2.imread(hi, cv2.IMREAD_UNCHANGED).astype(np.float32)[..., 2] / 65535
    # 先有幾大片、再有邊緣的碎形（AzrSkyKit.ush 的 AzrKit_Mass），先算好省手機讀圖
    mass = a[..., 0] * .38 + .62 * np.clip(.5 + (box(a[..., 0], 8.3) - .5) * 1.7 + (box(a[..., 0], 6.6) - .5) * .9, 0, 1)
    m = np.dstack([mass, np.clip(a[..., 1] * 1.8, 0, 1), np.clip(a[..., 2] * 1.8, 0, 1), np.clip(h, 0, 1)]); s = m.shape[0] // N
    m = m.reshape(N, s, N, s, 4).mean((1, 3))
    rng = np.random.default_rng(20261225); n = 64
    big = .55 * worley(n, 4, rng) + .28 * worley(n, 8, rng) + .17 * worley(n, 16, rng); small = .6 * worley(n, 6, rng) + .4 * worley(n, 14, rng)
    nz = lambda x, k=.2: np.clip((x - x.mean()) / x.std() * k + .5, 0, 1)
    v = np.stack([nz(big + .10 * band(n, 2, 12, rng)), nz(small), nz(band(n, 2, 24, rng, 2.2), .17), nz(band(n, 2, 24, rng, 2.2), .17)], -1)
    files = {"azrm_map.raw": pyramid(m, 2), "azrm_noise.raw": pyramid(v, 3)}
    if isl != "-": files["islands.bin"] = open(isl, "rb").read()
    man = {"format": "AzrMobileAssets", "version": ver, "files": []}
    for name, d in files.items():
        x = hashlib.sha256(d).hexdigest(); b, e = name.rsplit(".", 1); url = f"{b}-{x[:12]}.{e}"
        open(os.path.join(out, url), "wb").write(d); man["files"].append({"name": name, "url": url, "bytes": len(d), "sha256": x})
    json.dump(man, open(os.path.join(out, "manifest.json"), "w"), ensure_ascii=False, indent=1)
    print("共 %.1f MB" % (sum(f["bytes"] for f in man["files"]) / 1e6), [f["url"] for f in man["files"]])

if __name__ == "__main__": main()
