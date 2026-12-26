# -*- coding: utf-8 -*-
"""雲慢慢變形的離線動態，用真的太陽光那套打光（sunlight/light.py）。鏡頭不動，會動的只有雲。
用法：python3 film.py <雲形資料夾> <evo> <bake_g> <輸出.mp4> <機位 down|top|low|under|edge> <開始 s> <每格幾秒> <幾格> [每秒格數 24] [寬 480 高 270]
兩個時刻之間的雲由前後兩份內插（KEY 秒一份），和遊戲裡打算用的方法一樣。同時存 <輸出>.npy（逐格原圖）給 flicker.py 查。
為了算得動：每步 14 m、往太陽 20 點、比正式的粗；雲形和正式的一樣。"""
import os, shutil, subprocess, sys, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE + "/../sunlight"); import light as L
KEY = float(os.environ.get("KEY", 10)); WIND = 7.2      # 整片往東的平均風（m/s），同遊戲
CAM = dict(down=((10000, -30000, 3658), 0, -25, 15.), top=((10000, -30000, 3658), 0, -20, 15.), low=((10000, -30000, 900), 335, 12, 16.2), under=((10000, -30000, 400), 335, 20, 15.), edge=((9000, -28500, 2300), 20, -8, 15.))


def main():
    base, evo, bg, out, cam = sys.argv[1:6]; t0, dt = map(float, sys.argv[6:8]); n = int(sys.argv[8]); fps = int(sys.argv[9]) if len(sys.argv) > 9 else 24; W, H = map(int, sys.argv[10:12]) if len(sys.argv) > 11 else (480, 270)
    L.when(12.); L.SHN = 20; (x, y, z), yaw, pit, hr = CAM[cam]; T = t0 + dt * np.arange(n); tmp = out + ".keys"; key = lambda k: "%g" % (k * KEY); F = np.lib.format.open_memmap(out + ".npy", "w+", "u1", (n, H, W, 3)); have = set(); K = np.floor(T / KEY).astype(int)
    at = L.when(hr)
    for k in sorted(set(K)):
        want = [j for q in sorted(set(K)) if q >= k for j in (q, q + 1)][:16] if not {key(k), key(k + 1)} <= have else []; new = sorted({key(j) for j in want} - have, key=float)      # 一次算好幾個時刻，分朵只做一次
        if new: subprocess.check_call([HERE + "/build_keys.sh", base, tmp, evo, bg, *new], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); have |= set(new)
        vol = f"{tmp}/{key(k)}|{tmp}/{key(k + 1)}"
        for i in np.nonzero(K == k)[0]:
            a = L.frame(vol, hr, at=at, cam=(0, 0, z), yaw=yaw, pitch=pit, w=W, h=H, P=dict(at=(x - WIND * T[i], y), step=14., mix=float(T[i] / KEY - k), far=80.)); F[i] = (np.clip(a, 0, 1) * 255 + .5).astype("u1")
        p = L._run.pop(vol); p.stdin.close(); p.wait()
        for j in list(have):
            if float(j) <= k * KEY: shutil.rmtree(f"{tmp}/{j}"); have.discard(j)
        print("%d/%d" % (np.nonzero(K == k)[0][-1] + 1, n), flush=True)
    shutil.rmtree(tmp); F.flush(); f = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(fps), "-i", "-", "-c:v", "libx264", "-crf", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], stdin=subprocess.PIPE); f.stdin.write(F.tobytes()); f.stdin.close(); f.wait()


if __name__ == "__main__": main()
