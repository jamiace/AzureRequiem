# 地面霧高度掃描的量測（tools/fog-sweep.mjs 的輸出；導演 2026-12-20 17:51 地面霧分層、穿越高度時突然出現／消失）。
# 用法：python -I tools/fog-sweep-measure.py <fog-sweep 輸出資料夾> [--top 20]
# 產出（同資料夾）：
#   rows.png    橫軸＝時間（每格一直行，上方刻度標高度 ft），縱軸＝畫面的列；顏色＝那一列的平均亮度（拉開對比）。
#               霧隨高度平順變化 → 平滑的漸層；某高度突然跳 → 一條垂直的斷線；畫面上有分層 → 水平的帶子。
#   jumps.png   同樣的座標，顏色＝和前一格的差（放大）：只有突然跳的那幾格會亮。
#   jumps.md    每一格與前一格的差（列平均的絕對差，只算畫面下 2/3）排名前 N 名，附當時高度、爬升或下降；以及每 250 ft 的平均亮度。
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw


def main():
    args = sys.argv[1:]
    top = 20
    if '--top' in args:
        i = args.index('--top'); top = int(args[i + 1]); del args[i:i + 2]
    if not args:
        print('用法：python -I tools/fog-sweep-measure.py <輸出資料夾> [--top 20]'); sys.exit(2)
    d = args[0]
    frames = json.load(open(os.path.join(d, 'frames.json'), encoding='utf-8'))
    frames = [f for f in frames if f.get('phase') in ('up', 'down')]
    if len(frames) < 3:
        print('格數太少'); sys.exit(1)
    rows = []
    for f in frames:
        im = Image.open(os.path.join(d, 'frames', f['f'])).convert('L')
        a = np.asarray(im, dtype=np.uint8)
        rows.append(a.mean(axis=1, dtype=np.float32))
    R = np.stack(rows, axis=1)      # 列 × 格
    H, N = R.shape
    lo, hi = np.percentile(R, 1), np.percentile(R, 99)
    img = np.clip((R - lo) / max(hi - lo, 1e-3) * 255, 0, 255).astype(np.uint8)
    D = np.zeros_like(R); D[:, 1:] = np.abs(np.diff(R, axis=1))
    dimg = np.clip(D * 40, 0, 255).astype(np.uint8)      # 差 1 灰階 = 40
    alt = np.array([f['ft'] for f in frames])
    for name, a in (('rows.png', img), ('jumps.png', dimg)):
        out = Image.new('L', (N, H + 16), 0); out.paste(Image.fromarray(a), (0, 16))
        dr = ImageDraw.Draw(out)
        last = None
        for i, ft in enumerate(alt):
            b = int(ft // 500)
            if last is not None and b != last:
                dr.line([(i, 0), (i, 12)], fill=255); dr.text((i + 2, 0), str(max(b, last) * 500), fill=255)
            last = b
        out.save(os.path.join(d, name))
    y0 = H // 3      # 只算畫面下 2/3（地面），天空的雲本來就會動
    j = D[y0:, :].mean(axis=0)
    base = float(np.median(j[1:]))
    order = np.argsort(-j)[:top]
    L = ['# 地面霧高度掃描', '', f'來源 {d}；{N} 格（只算爬升與下降段）；每格差的中位數 {base:.3f} 灰階', '',
         '## 和前一格差最大的格（畫面下 2/3 的列平均絕對差）', '', '| 格 | 高度 ft | 段 | 差（灰階） | 中位數的幾倍 | 差最大的列 |', '|---|---|---|---|---|---|']
    for i in order:
        if i == 0: continue
        rr = int(np.argmax(D[y0:, i])) + y0
        L.append(f"| {frames[i]['f']} | {alt[i]} | {'爬升' if frames[i]['phase'] == 'up' else '下降'} | {j[i]:.3f} | {j[i] / max(base, 1e-6):.1f} | {rr} |")
    L += ['', '## 每 250 ft 的平均亮度（畫面下 2/3）', '', '| 高度 ft | 爬升 | 下降 |', '|---|---|---|']
    g = R[y0:, :].mean(axis=0)
    ph = np.array([f['phase'] for f in frames])
    for b in range(int(alt.min() // 250) * 250, int(alt.max()) + 250, 250):
        m = (alt >= b) & (alt < b + 250)
        u = g[m & (ph == 'up')]; w = g[m & (ph == 'down')]
        L.append(f"| {b} | {u.mean():.2f} | {w.mean():.2f} |" if len(u) and len(w) else f"| {b} | {u.mean() if len(u) else float('nan'):.2f} | {w.mean() if len(w) else float('nan'):.2f} |")
    open(os.path.join(d, 'jumps.md'), 'w', encoding='utf-8').write('\n'.join(L) + '\n')
    print('\n'.join(L[:14 + top]))


if __name__ == '__main__':
    main()
