"""動態閃爍量測（配 tools/flicker-shoot.mjs；導演 2026-12-18 線上 47.11：地平線遠方海面、陸地、連山會不停小閃動）。
用法：python -I tools/flicker-measure.py <錄影資料夾> [<錄影資料夾> ...]
每個資料夾讀 frames/*.jpg，逐格找地平線（天空→地面亮度落差最大的那一列），量下列區域的「閃爍像素比例」：
  連續三格 a、b、c，同一像素 b-a 與 c-b 變化都超過門檻 T 而且方向相反（亮→暗→亮，或反過來）＝閃一下。
  鏡頭慢慢飛、慢慢轉時，正常的移動是同方向漸變，不會來回跳，所以這個比例量的是來回閃，不是移動。
區域（以地平線列 h 為準）：
  hz_band   地平線帶：h-3 ~ h+12（遠方海面＋地平線那一條），全寬
  far_land  遠方陸地／遠山：h+12 ~ h+60，全寬
  near      近處地面（對照組）：畫面下方 1/4
  sky       天空與雲（對照組）：畫面上方 1/3
輸出：<資料夾>/flicker.json 與表格（每區平均、最大、每格序列）。"""
import sys, os, json, glob
import numpy as np
from PIL import Image

T = 10  # 灰階 0~255 的門檻


def horizon_row(g):
    m = g.mean(1)
    d = m[:-6] - m[6:]  # 上亮下暗的落差
    lo, hi = int(len(m) * 0.3), int(len(m) * 0.75)
    return lo + int(np.argmax(d[lo:hi])) + 3


def measure(folder):
    fs = sorted(glob.glob(os.path.join(folder, 'frames', '*.jpg')))
    if len(fs) < 3:
        return None
    G = [np.asarray(Image.open(f).convert('L'), dtype=np.int16) for f in fs]
    H, W = G[0].shape
    hs = [horizon_row(g) for g in G]
    h = int(np.median(hs))
    R = {'hz_band': (h - 3, h + 12), 'far_land': (h + 12, h + 60), 'near': (int(H * 0.75), H), 'sky': (0, int(H / 3))}
    seq = {k: [] for k in R}
    for i in range(1, len(G) - 1):
        a, b, c = G[i - 1], G[i], G[i + 1]
        d1, d2 = b - a, c - b
        fl = ((d1 > T) & (d2 < -T)) | ((d1 < -T) & (d2 > T))
        for k, (y0, y1) in R.items():
            seq[k].append(float(fl[max(0, y0):min(H, y1)].mean() * 100))
    meta = json.load(open(os.path.join(folder, 'meta.json'), encoding='utf-8')) if os.path.exists(os.path.join(folder, 'meta.json')) else {}
    out = {'folder': folder, 'version': meta.get('version'), 'q': meta.get('q'), 'frames': len(fs), 'size': [W, H], 'horizon_row': h,
           'horizon_row_range': [int(min(hs)), int(max(hs))], 'renderFps': meta.get('renderFps'), 'captureFps': meta.get('captureFps'),
           'threshold': T, 'regions': {k: list(v) for k, v in R.items()},
           'mean_pct': {k: round(float(np.mean(v)), 4) for k, v in seq.items()},
           'max_pct': {k: round(float(np.max(v)), 4) for k, v in seq.items()}, 'seq_pct': {k: [round(x, 4) for x in v] for k, v in seq.items()}}
    json.dump(out, open(os.path.join(folder, 'flicker.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    return out


rows = []
for f in sys.argv[1:]:
    r = measure(f)
    if not r:
        print(f, '沒有足夠的格'); continue
    rows.append(r)
print('| 錄影 | 版號 | 參數 | 格數 | 畫面fps | 擷取fps | 地平線帶 平均/最大 % | 遠方陸地 平均/最大 % | 近處地面 平均 % | 天空雲 平均 % |')
print('|---|---|---|---|---|---|---|---|---|---|')
for r in rows:
    m, x = r['mean_pct'], r['max_pct']
    print(f"| {os.path.basename(r['folder'].rstrip('/'))} | {r['version']} | {r['q'] or ''} | {r['frames']} | {r['renderFps']} | {r['captureFps']} | {m['hz_band']:.3f} / {x['hz_band']:.3f} | {m['far_land']:.3f} / {x['far_land']:.3f} | {m['near']:.3f} | {m['sky']:.3f} |")
