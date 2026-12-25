# -*- coding: utf-8 -*-
"""同一片雲、同一組設定，只改時刻。
用法：python3 run_day.py sheet|fly|check <雲 .u8> <輸出> [方位 高度m 俯仰]；check＝自動檢查"""
import sys, subprocess, numpy as np, light as L
HRS = (16.2, 17.0, 17.5, 17.8, 17.95, 18.05, 18.15, 18.3, 18.5, 18.8, 19.5, 21.0)


def tag(h, p): return "%02d:%02d  sun %.1f deg" % (int(h), round(h % 1 * 60) % 60, p["sel"])


def pool(vol, jobs):      # 大氣部分只用一核，所以好幾格一起算；[(時刻, 參數)]
    from concurrent.futures import ThreadPoolExecutor as X
    L.when(12.)
    with X(4) as x: yield from x.map(lambda j: L.frame(vol, float(j[0]), **j[1]), jobs)


def main():
    k, vol, out = sys.argv[1:4]; yaw, z, pit = map(float, sys.argv[4:7]) if len(sys.argv) > 6 else (265., 122., 8.); kw = dict(cam=(0, 0, z), yaw=yaw, pitch=pit, parts=True)
    if k == "sheet":
        R = list(pool(vol, [(h, dict(w=480, h=270, **kw)) for h in HRS])); L.sheet([a for a, _ in R], [tag(h, p) for h, (_, p) in zip(HRS, R)], out)
    if k == "fly":      # 同一段路線（400 ft 爬到 10,000 ft、轉過太陽再轉開），時刻同時從 16:12 走到 20:30，不剪接
        W, H, S = 960, 540, 40; n = 24 * S; f = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", "24", "-i", "-", "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", out], stdin=subprocess.PIPE); q = []; x = y = 0.
        for i in range(n):
            a = i / (n - 1); s = lambda u: u * u * (3 - 2 * u); yw = 285 - 70 * s(a); up = s(min(a / .8, 1)); hr = np.interp(a, [0, .2, .38, .8, 1], [16.2, 17.5, 17.85, 18.6, 20.5]); q.append((hr, dict(cam=(0, 0, 122 + 2926 * up), yaw=yw, pitch=7 - 15 * up, w=W, h=H, P=dict(at=(x, y))))); v = L.vec(yw, 0) * 230 / 24; x += v[0]; y += v[1]
        for a in pool(vol, q): f.stdin.write((np.clip(a, 0, 1) * 255 + .5).astype("u1").tobytes())
        f.stdin.close(); f.wait()
    if k == "check":
        q = dict(w=160, h=90, **kw); ok = lambda n, b, t="": print(("通過 " if b else "不通過 ") + n, t)
        _, a = L.frame(vol, 17.8, sun=False, sky=0., **q); ok("關掉太陽和天空，雲全黑（雲自己沒有發光）", np.abs(a["c"][..., [0, 1, 2, 4, 5, 6]]).max() == 0)
        _, a = L.frame(vol, 17.8, sun=False, **q); ok("只關太陽，日光項全黑", np.abs(a["c"][..., :3]).max() == 0)
        H = np.arange(16.2, 21.01, 2 / 60); R = list(pool(vol, [(h, q) for h in H])); I = np.array([r[0] for r in R]); T = np.array([r[1]["c"][..., 3] for r in R]); ok("全程同一片雲（遮蔽一模一樣）", (T == T[0]).all())
        d = np.abs(np.diff(I, axis=0)); m = d.mean((1, 2, 3)); k = m.argmax(); say = "最大 %.1f 階（%02d:%02d）" % (m.max() * 255, int(H[k]), round(H[k] % 1 * 60)); ok("每 2 分鐘整張平均變化不超過 6 階（日落那幾分鐘本來就快，只供參考）", m.max() * 255 < 6, say)
        hh = np.linspace(H[k], H[k + 1], 9); J = np.array([r[0] for r in pool(vol, [(h, q) for h in hh])]); s = np.abs(np.diff(J, axis=0)).mean((1, 2, 3)); ok("變最快的那 2 分鐘切成 8 段：每段都差不多，是連續變化不是跳一下", s.max() < 2 * s.mean() and s.max() * 255 < 3, "各段 " + " ".join("%.1f" % (x * 255) for x in s))
        b = I.mean((1, 2, 3)); u = np.diff(b)[(H[1:] > 17.9) & (H[1:] < 19)].max() * 255; ok("日落後只變暗、不忽明忽暗", u < .5, "最多回亮 %.1f 階；" % u + "畫面平均亮度 " + " ".join("%.2f" % b[abs(H - h).argmin()] for h in HRS))


if __name__ == "__main__": main()
