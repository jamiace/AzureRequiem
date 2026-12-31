# -*- coding: utf-8 -*-
"""5 號雷雨（第 3 份天空）的雲頂換成導演認可的雲形：雲底留 5 號，上面用雲海試作13（12-27 15:01「新的雲感覺可以了」）。不造新的雲。
起因：導演 12-31 09:52「雲的形狀很糟糕，你根本沒有把之前我們花那麼多心血在unreal裡面調整的各種雲層形狀好好融入去製作」。
用法：python3 storm_tops.py <雲海的匯入圖資料夾> <5 號的資料夾（S、D、A、K、G1）；shape.u8 要另外放進輸出資料夾> <輸出資料夾>
接法：5 號只留低層（壓到 1,250 m 上下），再往上的雲塔拿掉。雲海自己有兩成的地方是空的（平常看得到海），只蓋 5 號的低層會變成一大片平的（12-31 實拍），所以用同一份雲海挪開半圈多（挪多少是試 4,900 種裡，飛行路線不撞進雲、空檔填得滿、路線附近又不會整片落在大雲影子裡的）、壓低 288 m 填進去。取「離雲面多遠」最大的那個。1,170～1,260 m 以下的濃淡照 5 號。
之後：relight_v → bake_g → kit_g1（本程式第二步：python3 storm_tops.py g1 <5 號> <輸出>）→ bake_sun（AZR_ASIS=1）→ pack。"""
import glob, os, shutil, sys, numpy as np
from PIL import Image
from scipy import ndimage as nd
Image.MAX_IMAGE_PIXELS = None
if sys.argv[1] == "g1":      # 雲底的陽光反照率（G1 的 b）照 5 號
    a, b = [np.fromfile(d + "/G1.u8", "u1").reshape(-1, 4) for d in sys.argv[2:4]]; b[:, 2] = a[:, 2]; b.tofile(sys.argv[3] + "/G1.u8"); sys.exit()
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
