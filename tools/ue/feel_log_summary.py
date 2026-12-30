"""讀 -AzrFeelLog 的紀錄：拉桿推到底那段轉了幾度、機身在畫面上最多抬幾度、每步幾毫秒。用法：python3 -I feel_log_summary.py <csv…>"""
import csv, math, sys
def rot(q, v):
    x, y, z, w = q; t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])]; return [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]]
for f in sys.argv[1:]:
    t = 0; R = []
    for r in csv.DictReader(open(f)):
        r = {k: float(v) for k, v in r.items()}; t += r['real']; r['t'] = t
        if t < 14: R.append(r)
    P = [r for r in R if r['ly'] > .9]; turn = lift = 0; last = None; seen = []
    for r in R:
        n = rot([r['qx'], r['qy'], r['qz'], r['qw']], [0, 0, -1])
        if last and P and P[0]['t'] <= r['t'] <= P[-1]['t'] + 1e-6: turn += math.degrees(math.acos(max(-1, min(1, sum(a * b for a, b in zip(n, last))))))
        last = n; l = rot([-r['cqx'], -r['cqy'], -r['cqz'], r['cqw']], [r['fx'], r['fy'], r['fz']]); lift = max(lift, math.degrees(math.atan2(l[1], -l[2])))
    zero = sum(1 for r in P if r['inPitch'] == 0); ms = [r.get('ms', 0) for r in R]; st = [r.get('steps', 0) for r in R]
    print(f"{f.split('/')[-1]}：{len(R) / R[-1]['t']:.0f} 張，拉到底 {len(P)} 格（其中收到 0：{zero}），機頭轉 {turn:.0f} 度，最大俯仰率 {max(math.degrees(r['pitchRate']) for r in R):.1f}，最大 G {max(r['g'] for r in R):.2f}，畫面上最多抬 {lift:.1f} 度；一格最多 {max(st):.0f} 步、{max(ms):.2f} 毫秒，每步 {sum(ms) / max(1, sum(st)):.3f} 毫秒")
