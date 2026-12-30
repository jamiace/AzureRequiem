"""手感紀錄（Saved/azr_feel_0.bin、_1.bin）→ csv。用法：python3 -I feel_log_to_csv.py <不含 _0.bin 的路徑> <輸出.csv>
玩家電腦上的位置：%LOCALAPPDATA%\\AzureRequiem\\Saved\\azr_feel"""
import os, struct, sys
rows, cols, info = [], None, ''
for i in (0, 1):
    p = f'{sys.argv[1]}_{i}.bin'
    if not os.path.exists(p): continue
    b = open(p, 'rb').read(); a = b.index(b'\n') + 1; c = b.index(b'\n', a) + 1; d = b.index(b'\n', c) + 1
    if b[:a] != b'AZRFEEL1\n': sys.exit(f'{p} 不是手感紀錄')
    cols = b[a:c - 1].decode().split(','); info = b[c:d - 1].decode(); n = len(cols); k = (len(b) - d) // (4 * n)      # 最後半筆不要
    rows += [struct.unpack_from(f'<{n}f', b, d + 4 * n * r) for r in range(k)]
if not cols: sys.exit('找不到手感紀錄')
rows.sort(key=lambda r: r[0])
with open(sys.argv[2], 'w') as f: f.write(','.join(cols) + '\n' + ''.join(','.join(f'{v:.9g}' for v in r) + '\n' for r in rows))
print(info); s = sum(r[1] for r in rows); print(f'{len(rows)} 格、{s:.0f} 秒、平均 {len(rows) / max(s, 1e-9):.1f} 張，低於 20 張的格數 {100 * sum(r[1] > .05 for r in rows) / len(rows):.1f}%')
