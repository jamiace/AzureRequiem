# -*- coding: utf-8 -*-
"""離線連續飛行錄影，並逐格檢查雲有沒有換掉。
用法：python3 film.py <資料夾> <路線> <輸出.mp4> [寬 高 每秒格數]
路線：tour（同一段不剪：400 爬到 10,000 ft、原地轉一圈、俯衝到 1,000 ft、往上穿過雲），climb、turn、dive、through 是其中一段，看單項用。
每 8 秒算一小段再接起來；中途停掉，重跑會從還沒算的小段接著算（改了雲或路線要先刪掉 <輸出>.parts）。"""
import subprocess, sys, os, numpy as np
D, R, OUT = sys.argv[1:4]; W, H, FPS = [int(x) for x in sys.argv[4:7]] if len(sys.argv) > 6 else (640, 360, 30)
FT = .3048; SUN = (257.6, 24.55); LEG = {"climb": 40, "turn": 20, "dive": 24, "through": 16}
s = lambda t: np.clip(t, 0, 1) ** 2 * (3 - 2 * np.clip(t, 0, 1))
def path():
    """每格：東 北 高（m） 方位 俯仰 視角 太陽方位 仰角。水平 150 m/s，轉圈時慢慢停下再加速；高度、俯仰、速度都連續"""
    t = np.arange(sum(LEG.values()) * FPS) / FPS; a, b, c, d = np.cumsum(list(LEG.values()))
    z = 400 + 9600 * s(t / a) - 9000 * s((t - b) / (c - b)) + 5500 * s((t - c) / (d - c)); yaw = 335 + 360 * s((t - a) / (b - a))
    p = 8 - 20 * s(t / a) - 12 * np.sin(np.pi * np.clip((t - b) / (c - b), 0, 1)) + 22 * s((t - b) / (c - b)) - 8 * s((t - c) / (d - c))
    v = 150 * (1 - s((t - a + 3) / 3) + s((t - b) / 3)); g = np.cumsum(v) / FPS; y = np.radians(335)
    return np.stack([10000 + g * np.sin(y), -30000 + g * np.cos(y), z * FT, yaw, p, 0 * t + 60, 0 * t + SUN[0], 0 * t + SUN[1]], 1), dict(zip(LEG, zip((0, a, b, c), (a, b, c, d))))
P, L = path(); i0 = 0
if R != "tour": i0 = L[R][0] * FPS; P = P[i0:L[R][1] * FPS]
T = OUT + ".parts"; os.makedirs(T, exist_ok=True); N = 8 * FPS; files = []; d = []; last = None
for k in range(0, len(P), N):
    f = f"{T}/{k // N:03d}"; files.append(f + ".mp4"); n = len(P[k:k + N])
    if not os.path.exists(f + ".npz"):
        np.savetxt(f + ".path", P[k:k + N], "%.3f"); subprocess.run([D + "/fly", D, f + ".path", f + ".rgb", str(W), str(H)], check=True, stderr=subprocess.DEVNULL)
        subprocess.run(f"ffmpeg -loglevel error -y -f rawvideo -pix_fmt rgb24 -s {W}x{H} -r {FPS} -i '{f}.rgb' -c:v libx264 -crf 16 -pix_fmt yuv420p '{f}.mp4'", shell=True, check=True)
        A = np.memmap(f + ".rgb", "u1", "r", shape=(n, H, W, 3)); np.savez(f + ".npz", d=[np.abs(A[i + 1].astype("i2") - A[i]).mean() for i in range(n - 1)], a=A[0], b=A[-1]); del A; os.remove(f + ".rgb")
    q = np.load(f + ".npz")
    if last is not None: d.append(np.abs(q["a"].astype("i2") - last).mean())
    d += list(q["d"]); last = q["b"]; print(f"{k + n}/{len(P)}", flush=True)
open(T + "/list", "w").write("".join(f"file '{os.path.abspath(f)}'\n" for f in files)); subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", T + "/list", "-c", "copy", "-movflags", "+faststart", OUT], check=True)
d = np.array(d); m = np.array([np.median(d[max(0, i - 7):i + 8]) for i in range(len(d))]); q = (d + .3) / (m + .3)
print(R, len(P), "格；相鄰格平均差 中位 %.2f 最大 %.2f；和前後半秒比最突出 %.2f 倍（第 %d 格）" % (np.median(d), d.max(), q.max(), q.argmax()))
