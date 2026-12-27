"""顯示卡溫度和「整張卡突然變慢」的關係。
用法：python -I perf_heat.py <nvidia-smi 紀錄.csv> [更多紀錄…]
紀錄的欄位要有 timestamp、temperature.gpu、power.draw，間隔 .25～.5 秒。
變慢＝功耗掉到前 5 秒中位數的 78% 以下，而且 1～3 秒內又回到 120 瓦以上（換場景、載入不算）。
輸出：每個溫度（前 3 秒的最高溫）跑了幾秒、變慢幾次、每分鐘幾次。
"""
import collections
import csv
import statistics
import sys
from datetime import datetime


def read(path):
    with open(path, encoding="utf-8-sig") as f:
        it = csv.reader(f)
        head = [h.strip().split(" [")[0] for h in next(it)]
        cols = [head.index(n) for n in ("timestamp", "temperature.gpu", "power.draw")]
        rows = []
        for r in it:
            try:
                t, temp, watt = (r[c].strip() for c in cols)
                rows.append((datetime.strptime(t, "%Y/%m/%d %H:%M:%S.%f").timestamp(),
                             int(float(temp)), float(watt.split()[0])))
            except (ValueError, IndexError):
                continue
    return rows


def scan(rows, out):
    if len(rows) < 40:
        return
    dt = statistics.median(b[0] - a[0] for a, b in zip(rows, rows[1:]))
    n = lambda sec: max(1, round(sec / dt))
    last = -n(9)
    for i in range(n(5), len(rows) - n(3)):
        before = statistics.median(r[2] for r in rows[i - n(5):i])
        after = statistics.median(r[2] for r in rows[i + n(1):i + n(3)])
        if before <= 125:
            continue
        slow = rows[i][2] < .78 * before and after > 120
        if slow and i - last <= n(.75):
            last = i
            continue
        if not slow and i - last < n(3.5):
            continue
        temp = max(r[1] for r in rows[i - n(3):i])
        out[temp][1] += dt
        if slow:
            out[temp][0] += 1
            last = i


def main():
    out = collections.defaultdict(lambda: [0, 0.0])
    for path in sys.argv[1:]:
        scan(read(path), out)
    print("| 溫度 | 滿載秒數 | 變慢次數 | 每分鐘 |\n|---|---|---|---|")
    for temp, (count, sec) in sorted(out.items()):
        print(f"| {temp} | {sec:.0f} | {count} | {count / sec * 60:.1f} |")


if __name__ == "__main__":
    main()
