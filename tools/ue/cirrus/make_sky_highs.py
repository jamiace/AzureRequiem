# -*- coding: utf-8 -*-
"""每種天空自己的高空雲：跑完七支產生程式，拼成 T_AzrKitHigh.png（4096²、16 位元 RGBA，每個通道 2×2 格、一格 2048²）。
用法：python make_sky_highs.py <輸出資料夾> [只重做的類型…]      約 3～6 分鐘；中間的單張存在 <輸出資料夾>/tiles/<類型>.npy，有就不重算（要重算就在後面寫類型編號）
類型 n（4～19）：通道＝(n-4)//4，格子＝(n-4)%4（0 左上、1 右上、2 左下、3 右下）。和 AzrSkyKit.ush 的 AzrKit_HiTile 同一套，要改一起改。沒列的格子是空的。"""
import os, struct, subprocess, sys, zlib
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
JOBS = [("make_sky08_veil.py", [4, 5], []), ("make_dusk_streaks.py", [6, 7], []), ("make_afterglow_veil.py", [8, 9], []), ("make_day_cirrus.py", [10], []), ("make_moon_veil.py", [12, 13], []), ("make_day05_highs.py", [14, 15], []), ("make_dawn_fire.py", [11, 16], []), ("make_fibre_cirrus.py", [17, 18, 19], [])]


def png16(a, path):
    h, w = a.shape[:2]; r = np.empty((h, 1 + w * 8), "u1"); r[:, 0] = 0; r[:, 1:] = a.astype(">u2").view("u1").reshape(h, -1); c = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    open(path, "wb").write(b"\x89PNG\r\n\x1a\n" + c(b"IHDR", struct.pack(">IIBBBBB", w, h, 16, 6, 0, 0, 0)) + c(b"IDAT", zlib.compress(r.tobytes(), 3)) + c(b"IEND", b""))


if __name__ == "__main__":
    out = sys.argv[1]; redo = {int(x) for x in sys.argv[2:]}; os.makedirs(out + "/tiles", exist_ok=True); f = lambda k: f"{out}/tiles/{k}.npy"; K = np.zeros((4096, 4096, 4), "u2")
    for prog, kinds, extra in JOBS:
        if redo & set(kinds) or not all(os.path.exists(f(k)) for k in kinds): print(prog, kinds, flush=True); subprocess.check_call([sys.executable, f"{HERE}/{prog}", *map(f, kinds), *extra])
        for k in kinds: n = k - 4; y, x = n % 4 // 2 * 2048, n % 2 * 2048; K[y:y + 2048, x:x + 2048, n // 4] = np.round(np.clip(np.load(f(k)), 0, 1) * 65535)
    png16(K, out + "/T_AzrKitHigh.png"); print("完成", out + "/T_AzrKitHigh.png")
