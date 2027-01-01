# -*- coding: utf-8 -*-
"""5 號雷雨（第 3 份天空）的雲頂換成導演認可的雲形：雲底留 5 號，上面用雲海試作13（12-27 15:01「新的雲感覺可以了」）。不造新的雲。
起因：導演 12-31 09:52「雲的形狀很糟糕，你根本沒有把之前我們花那麼多心血在unreal裡面調整的各種雲層形狀好好融入去製作」。
用法：python3 storm_tops.py <雲海的匯入圖資料夾> <5 號的資料夾（S、D、A、K、G1）；shape.u8 要另外放進輸出資料夾> <輸出資料夾>
接法：5 號只留低層（壓到 1,250 m 上下），再往上的雲塔拿掉。雲海自己有兩成的地方是空的（平常看得到海），只蓋 5 號的低層會變成一大片平的（12-31 實拍），所以用同一份雲海挪開半圈多（挪多少是試 4,900 種裡，飛行路線不撞進雲、空檔填得滿、路線附近又不會整片落在大雲影子裡的）、壓低 288 m 填進去。取「離雲面多遠」最大的那個。1,170～1,260 m 以下的濃淡照 5 號。
第二步（12-31 傍晚加）：python3 storm_tops.py big <雲海的匯入圖資料夾> <輸出>。導演 18:09「雲海還是有明顯的重複綿球狀」：空檔還剩一成七是平板，畫面上的圓球全是著色器的細節在平板上刻的。把同一份雲海橫向放大 1.8 倍（公里級的大雲群）、壓低 432 m 填進去，交接圓順。
之後：relight_v → bake_g → kit_g1（本程式最後一步：python3 storm_tops.py g1 <5 號> <輸出>）→ bake_sun（AZR_ASIS=1）→ pack。"""
import glob, os, shutil, sys, numpy as np
from PIL import Image
from scipy import ndimage as nd
Image.MAX_IMAGE_PIXELS = None
if sys.argv[1] == "g1":      # 雲底的陽光反照率（G1 的 b）照 5 號
    a, b = [np.fromfile(d + "/G1.u8", "u1").reshape(-1, 4) for d in sys.argv[2:4]]; b[:, 2] = a[:, 2]; b.tofile(sys.argv[3] + "/G1.u8"); sys.exit()
if sys.argv[1] == "big":
    from concurrent.futures import ThreadPoolExecutor
    sea, out = sys.argv[2:4]; N, F, LOW, OU, OV, ROT = 2048, 1.8, 6, 1438, 1528, 2      # 放大幾倍、壓低幾格、取雲海哪一塊、轉幾個 90 度：試 9,000 種，挑飛行路線至少離雲 380 m、前方有隆起有低谷、又不高過原本雲塔的【提案】
    un = lambda a, r, c, n: a.reshape(r, n, c, n).swapaxes(1, 2).reshape(r * c, n, n); Z = 700 + (np.arange(64) + .5) * 72; dec = lambda q: q.astype("f4") * (640 / 255) - 384
    S0 = un(np.asarray(Image.open(sea + "/T_AzrVolS.png")), 8, 8, N); D0 = un(np.asarray(Image.open(sea + "/T_AzrVolV.png"))[..., 2], 4, 8, N // 2); S = np.memmap(out + "/S.u8", "u1", "r+", shape=(64, N, N)); D = np.memmap(out + "/D.u8", "u1", "r+", shape=(32, N // 2, N // 2))
    def grid(n):
        r = (np.arange(n, dtype="f4") + .5) * N / n - N / 2; y, x = np.meshgrid(r / F, r / F, indexing="ij")
        for _ in range(ROT): x, y = -y, x
        e = N / 2 - np.abs(r); t = np.clip(1 - np.minimum(e[:, None], e[None]) / 70, 0, 1); return [((y + OV) % N) * n / N - .5, ((x + OU) % N) * n / N - .5], (t * t * 500).astype("f4")      # 放大後四邊接不起來，靠邊 3 公里慢慢沉下去
    (g, pen), (g2, _) = grid(N), grid(N // 2); used = np.zeros((64, N // 2, N // 2), "f4")
    r = (np.arange(N) + .5) / N * 87100; dv, du = np.meshgrid(r - .8 * 87100, r - .5 * 87100, indexing="ij"); wrap = lambda q: (q + 43550) % 87100 - 43550; P = [(-15200, 3000), (-13900, 2350), (-12500, 1950), (-11000, 1750)]      # 主島露出雲海的稜線（東、北，公尺；照高度圖 1,300 m 以上）：旁邊的雲壓低，整條稜線都露出來，不然放大的雲群把島蓋掉、或切成一截一截。第二關的島最高 804 m，本來就在雲底下，不受影響
    P = [(-.907044 * (e - 30000) + .421036 * (n - 14000), .421036 * (e - 30000) + .907044 * (n - 14000)) for e, n in P]; q = np.full((N, N), 1e9)
    for (a0, b0), (a1, b1) in zip(P, P[1:]): x, y, dx, dy = wrap(du - a0), wrap(dv - b0), a1 - a0, b1 - b0; t = np.clip((x * dx + y * dy) / (dx * dx + dy * dy), 0, 1); q = np.minimum(q, np.hypot(x - t * dx, y - t * dy))
    ss = lambda t: 1 - np.clip(t, 0, 1) ** 2 * (3 - 2 * np.clip(t, 0, 1)); pen += (330 * ss((q - 1100) / 1650) + 62 * ss((q - 2800) / 1500)).astype("f4")
    def one(z):
        if Z[z] < 1150: return
        a = dec(S[z]); b = np.minimum(dec(nd.map_coordinates(S0[min(z + LOW, 63)].astype("f4"), g, order=1, mode="grid-wrap")) - pen, Z[z] - 1150); h = np.clip(.5 + (b - a) / 120, 0, 1)
        S[z] = np.clip(np.round((a + (b - a) * h + 60 * h * (1 - h) * min((Z[z] - 1150) / 150, 1) + 384) * 255 / 640), 0, 255); used[z] = h.reshape(N // 2, 2, N // 2, 2).mean((1, 3))
    with ThreadPoolExecutor(4) as p: list(p.map(one, range(64)))
    # 暗谷正中央一根孤零零的小雲尖（東 −16,580、北 −800）壓平，不然像飛碟浮在坑裡（12-31 查證退件）
    a0, b0 = -.907044 * (-16580 - 30000) + .421036 * (-800 - 14000), .421036 * (-16580 - 30000) + .907044 * (-800 - 14000); tip = ss((np.hypot(wrap(du - a0), wrap(dv - b0)) - 230) / 200)
    for z in range(6, 14): c = np.minimum(np.asarray(S[z]).astype("f4"), np.clip((1258 - Z[z] + 384) / 640 * 255, 0, 255)); S[z] = np.round(S[z] + (c - S[z]) * tip)
    for z in range(32):
        w = min(max((700 + (z + .5) * 144 - 1170) / 90, 0), 1) * (used[2 * z] + used[2 * z + 1]) / 2
        if w.any(): d = nd.map_coordinates(D0[min(z + LOW // 2, 31)].astype("f4"), g2, order=1, mode="grid-wrap"); D[z] = np.round(D[z] + (np.maximum(d, 0) - D[z]) * w).astype("u1")
    [os.remove(p) for p in glob.glob(out + "/E.f32") + glob.glob(out + "/Sun_*.u8")]; print("填了幾成", used.max(0).mean().round(3)); sys.exit()
sea, old, out = sys.argv[1:4]; os.makedirs(out, exist_ok=True); Z = 700 + (np.arange(64) + .5) * 72
un = lambda a, r, c, n: a.reshape((r, n, c, n) + a.shape[2:]).swapaxes(1, 2).reshape((r * c, n, n) + a.shape[2:])
S0 = un(np.asarray(Image.open(sea + "/T_AzrVolS.png")), 8, 8, 2048); S3 = np.memmap(old + "/S.u8", "u1", "r", shape=(64, 2048, 2048)); D0 = un(np.asarray(Image.open(sea + "/T_AzrVolV.png")), 4, 8, 1024)[..., 2]; D3 = np.memmap(old + "/D.u8", "u1", "r", shape=(32, 1024, 1024))
m = np.asarray(S3) > 153; top = 700 + (64 - m[::-1].argmax(0)) * 72.; del m      # 5 號每一處最高到哪
lid = nd.gaussian_filter(1230 + 40 * np.tanh(np.maximum(top - 1240, 0) / 150), 4, mode="wrap").astype("f4"); print("低層雲頂 m", np.percentile(lid, [1, 25, 50, 75, 99]).round())
LOW, SH = 4, (1024, 2032)      # 填空檔的那份：壓低幾格（一格 72 m）、挪多少格（一格 42.5 m，都要偶數，濃度圖一格是兩倍大）
S = np.empty((64, 2048, 2048), "u1"); used = np.empty(S.shape, bool)
for z in range(64):
    cut = np.clip((lid - Z[z] + 384) / 640 * 255, 0, 255); a = np.minimum(S3[z], cut); b = np.minimum(np.maximum(S0[z], np.roll(S0[z + LOW], SH, (0, 1)) if z + LOW < 64 else 0), np.clip((Z[z] - 1150 + 384) / 640 * 255, 0, 255)).astype("f4");      # 雲海的雲底比 5 號低，1,150 m 以下一律不准冒出來，雲底才會跟 5 號一樣
    h = np.clip(.5 + (b - a) / 24, 0, 1); S[z] = np.round(a + (b - a) * h + 6 * h * (1 - h)); used[z] = b > a      # 交接處圓一點（約 30 m）
S.tofile(out + "/S.u8"); [os.remove(p) for p in glob.glob(out + "/E.f32") + glob.glob(out + "/Sun_*.u8")]      # 陽光的中間檔是照舊雲形算的，不刪的話雲影會對不上（12-31 踩過）
u = used.reshape(32, 2, 1024, 2, 1024, 2).mean((1, 3, 5)); zz = 700 + (np.arange(32) + .5) * 144; w = np.clip((zz - 1170) / 90, 0, 1)[:, None, None]; k = u * w
f = np.zeros_like(D0); f[:-(LOW // 2)] = np.roll(D0[LOW // 2:], (SH[0] // 2, SH[1] // 2), (1, 2)); g = np.zeros((32, 1024, 1024), bool)
for z in range(32): a = S0[2 * z, ::2, ::2]; j = min(2 * z + LOW, 63); g[z] = np.roll(S0[j], SH, (0, 1))[::2, ::2] > a
D0 = np.where(g, f, D0); np.round(D3 + (D0.astype("f4") - D3) * k).astype("u1").tofile(out + "/D.u8")
for f in ("A.u8", "K.u8"): shutil.copy(old + "/" + f, out)
print("每層雲量", (S > 153).mean((1, 2)).round(3)[:40:3], "看得到低層雲頂的地方", round(float((~used[9:30].any(0)).mean()), 3), "低層雲頂的濃度", np.percentile(D3[4], [5, 50, 95]), "雲海的濃度", np.percentile(D0[6][D0[6] > 0], [5, 50, 95]))
