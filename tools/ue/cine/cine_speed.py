"""量登場鏡頭有多快：讀 cine_track 的輸出，列出每個鏡頭每秒轉幾度、背景和飛機每秒移動畫面寬的百分之幾。
用法：cine_speed.py <cine_track 的輸出> <切鏡秒數，用逗號隔開，不含 0 和結尾>，例：cine_speed.py intro.txt 5.8
切鏡前後 .03 秒不算（那是換畫面，不是轉動）；飛機只算中心在畫面裡的。"""
import json, math, sys
import numpy as np

A = 16 / 9
rows = [json.loads(l) for l in open(sys.argv[1]) if l.startswith('{')]
cuts = [float(x) for x in sys.argv[2].split(',')]
ends = [0.] + cuts + [rows[-1]['t']]
out = [[] for _ in range(len(cuts) + 1)]
prev = None
for r in rows:
    t, c = r['t'], r['cam']
    if min(abs(t - x) for x in cuts) < .03:
        prev = None
        continue
    x, y, z, w = c[3:7]
    m = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]])
    tan = math.tan(math.radians(c[7] / 2))
    seen = {}
    for i, u in enumerate(r['units']):
        q = m.T @ (np.array(u[1:4]) - np.array(c[:3]))
        if q[2] < -1:
            seen[i] = (q[0] / -q[2] / tan / A, q[1] / -q[2] / tan)
    if prev:
        dt = t - prev[0]
        turn = math.degrees(math.acos(max(-1., min(1., (np.trace(prev[1].T @ m) - 1) / 2)))) / dt
        wide = 2 * math.degrees(math.atan(tan * A))
        move = [math.hypot(seen[i][0] - p[0], (seen[i][1] - p[1]) / A) * 50 / dt for i, p in prev[2].items() if i in seen and max(abs(seen[i][0]), abs(seen[i][1])) < 1]
        out[sum(t > x for x in cuts)].append((turn, turn / wide * 100, max(move, default=0)))
    prev = (t, m, seen)
for k, o in enumerate(out):
    a = np.array(o)
    print('鏡頭%d %5.2f～%5.2f 秒：每秒轉 平均 %.1f、最快 %.1f 度；背景 最快 %.0f%% 畫面寬；飛機 最快 %.0f%% 畫面寬' % (k + 1, ends[k], ends[k + 1], a[:, 0].mean(), np.percentile(a[:, 0], 99), np.percentile(a[:, 1], 99), np.percentile(a[:, 2], 99)))
