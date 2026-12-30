"""手感紀錄（Saved/azr_feel_<開始時間>_<第幾段>.bin）→ csv。
用法：python3 -I feel_log_to_csv.py <資料夾或檔名開頭> [輸出.csv] [第幾新，1＝最近一趟]
不給輸出就只列出有哪幾趟。玩家電腦上的位置：%LOCALAPPDATA%\\AzureRequiem\\Saved"""
import glob, os, re, struct, sys
def read(p):
    b = open(p, 'rb').read(); a = b.index(b'\n') + 1; c = b.index(b'\n', a) + 1; d = b.index(b'\n', c) + 1
    if b[:a] != b'AZRFEEL1\n': sys.exit(f'{p} 不是手感紀錄')
    cols = b[a:c - 1].decode().split(','); n = len(cols)
    return cols, b[c:d - 1].decode(), [struct.unpack_from(f'<{n}f', b, d + 4 * n * r) for r in range((len(b) - d) // (4 * n))]      # 最後半筆不要
base = os.path.join(sys.argv[1], 'azr_feel') if os.path.isdir(sys.argv[1]) else sys.argv[1]
trips = {}
for p in sorted(glob.glob(glob.escape(base) + '_*.bin')):
    m = re.search(r'_(\d{8}-\d{6})_\d+\.bin$', p)
    if m: trips.setdefault(m[1], []).append(p)
if not trips: sys.exit('找不到手感紀錄')
names = sorted(trips, reverse=True); want = int(sys.argv[3]) if len(sys.argv) > 3 else 1
for i, k in enumerate(names, 1):
    if len(sys.argv) > 2 and i != want: continue
    parts = [read(p) for p in trips[k]]; cols, info = parts[0][0], parts[0][1]; rows = [r for q in parts for r in q[2]]; s = sum(r[1] for r in rows)
    print(f'第 {i} 新 {k}：{len(trips[k])} 段、{len(rows)} 格、{s:.0f} 秒、平均 {len(rows) / max(s, 1e-9):.1f} 張，低於 20 張的格數 {100 * sum(r[1] > .05 for r in rows) / max(len(rows), 1):.1f}%\n  {info}')
    if len(sys.argv) > 2:
        with open(sys.argv[2], 'w') as f: f.write(','.join(cols) + '\n' + ''.join(','.join(f'{v:.9g}' for v in r) + '\n' for r in rows))
