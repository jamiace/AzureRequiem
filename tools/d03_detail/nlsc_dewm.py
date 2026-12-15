"""46.16：去掉國土測繪中心圖磚上的「NLSC 2024」半透明浮水印（遊戲裡低空看得到一排排字）。
  做法：浮水印是規則格子（約 310.3 × 224.6 像素）上的同一段半透明白字。先用一個乾淨水面上的字當樣板找出所有位置、擬合格子，
  再用許多平坦處的字估計每個像素的不透明度 a（I' = I(1−a) + 255a），最後每一處反解 I = (I' − 255a) / (1 − a)。
  （來源標示保留在 CREDITS 與遊戲內的資料來源頁；政府資料開放授權條款允許修改。）
用法：python3 nlsc_dewm.py in.jpg out.jpg tpl.npy [縮放：z17＝0.5]
"""
import sys, site
sys.path.append(site.getusersitepackages())      # ⑦：python -I 也找得到使用者層的 numpy／scipy／scikit-image
import numpy as np
from PIL import Image
from skimage.feature import match_template, peak_local_max
from scipy.ndimage import gaussian_filter, median_filter
Image.MAX_IMAGE_PIXELS = None

def main():
    src, dst = sys.argv[1], sys.argv[2]
    rgb = np.asarray(Image.open(src).convert('RGB')).astype(np.float32)
    g = rgb.mean(2); hp = g - gaussian_filter(g, 4)
    H, W = g.shape
    # 樣板：先在整張找最像字的地方（高通後的亮細節），用預存的字形大小 100×20
    tpl = np.load(sys.argv[3]) if len(sys.argv) > 3 else None
    if tpl is None:
        raise SystemExit('need template npy')
    # 46.24：z17 的字是 z18 的一半大、格子也是一半（第 5 個參數＝縮放，預設 1）
    sc = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
    if sc != 1.0:
        from skimage.transform import rescale
        tpl = rescale(tpl, sc, anti_aliasing=True)
    r = match_template(hp, tpl)
    pk = peak_local_max(r, min_distance=100, threshold_abs=0.35)
    # 擬合格子：x = ox + i·px，y = oy + j·py
    def fit(v, guess):
        p = guess
        for _ in range(3):
            k = np.round((v - v.min()) / p); A = np.vstack([np.ones_like(k), k]).T
            sol, *_ = np.linalg.lstsq(A, v - v.min(), rcond=None); p = sol[1]
        return p
    import os
    if len(pk) < 3:      # 46.39：外圈整片海、森林的拼圖可能找不到字 → 原圖照抄
        if os.environ.get('DEWM_P'):
            Image.fromarray(rgb.astype(np.uint8)).save(dst, quality=95); print('no peaks, copied ->', dst); return
    if os.environ.get('DEWM_P'): px = py = 1.0; ox = oy = 0.0
    else:
        px = fit(pk[:, 1].astype(float), 310.3 * sc); py = fit(pk[:, 0].astype(float), 224.6 * sc)
        ox = np.median((pk[:, 1] - np.round(pk[:, 1] / px) * px)); oy = np.median((pk[:, 0] - np.round(pk[:, 0] / py) * py))
    # 46.37：森林/海面多的拼圖會擬合出錯的週期（假峰太多）→ 環境變數 DEWM_P="px,py" 固定週期（z17＝155.125,112.25，全台同一套格子），
    #   偏移用「峰值取餘數」的環狀眾數（1 像素直方圖、±2 平滑），不受假峰影響
    import os
    if os.environ.get('DEWM_P'):
        px, py = (float(v) for v in os.environ['DEWM_P'].split(','))
        def cmode(v, p):
            if len(v) == 0: return 0.0
            h = np.bincount(np.floor(np.mod(v, p)).astype(int), minlength=int(p) + 1)[:int(np.ceil(p))].astype(float)
            hs = sum(np.roll(h, k) for k in range(-2, 3))
            m = int(np.argmax(hs)); w = np.mod(v - m + p / 2, p) - p / 2
            return m + float(np.median(w[np.abs(w) < 4]))
        ox = cmode(pk[:, 1].astype(float), px); oy = cmode(pk[:, 0].astype(float), py)
    print('peaks', len(pk), 'period', round(px, 3), round(py, 3), 'offset', round(ox, 2), round(oy, 2))
    th, tw = tpl.shape
    pos = []
    if os.environ.get('DEWM_P'):
        # 46.37：同一張拼圖裡可能有好幾套浮水印格子（不同航拍片接在一起，相位不同）→ 每 1024² 區塊各自用峰值決定相位；
        #   峰值太少的區塊沿用鄰近區塊，但只在樣板相關 > 0.25 的位置去字（避免套錯格子反而加上暗字）
        BS = 1024
        nby, nbx = (H + BS - 1) // BS, (W + BS - 1) // BS
        ph = {}
        strong = pk[r[pk[:, 0], pk[:, 1]] > 0.45]
        for by in range(nby):
            for bx in range(nbx):
                m = (strong[:, 0] // BS == by) & (strong[:, 1] // BS == bx)
                if m.sum() >= 4: ph[(bx, by)] = (cmode(strong[m, 1].astype(float), px), cmode(strong[m, 0].astype(float), py))
        print('blocks', nbx * nby, 'with own phase', len(ph), 'phases', sorted({(round(a), round(b)) for a, b in ph.values()}))
        for by in range(nby):
            for bx in range(nbx):
                own = (bx, by) in ph
                if own: oxb, oyb = ph[(bx, by)]
                else:
                    cand = sorted(ph, key=lambda k: (k[0] - bx) ** 2 + (k[1] - by) ** 2)
                    if not cand: continue
                    oxb, oyb = ph[cand[0]]
                for j in range(int(np.floor((by * BS - oyb) / py)), int(np.ceil(((by + 1) * BS - oyb) / py))):
                    for i in range(int(np.floor((bx * BS - oxb) / px)), int(np.ceil(((bx + 1) * BS - oxb) / px))):
                        x, y = int(round(oxb + i * px)), int(round(oyb + j * py))
                        if not (bx * BS <= x < (bx + 1) * BS and by * BS <= y < (by + 1) * BS): continue
                        best, bxx, byy = -1, x, y
                        for dy in range(-3, 4):
                            for dx in range(-7, 8):      # 字距不完全等距（相鄰 151／159 px 交錯），x 要找寬一點
                                yy, xx = y + dy, x + dx
                                if 0 <= yy < r.shape[0] and 0 <= xx < r.shape[1] and r[yy, xx] > best: best, bxx, byy = r[yy, xx], xx, yy
                        if best < (0.12 if own else 0.25): continue
                        pos.append((bxx, byy, best))
    else:
      for j in range(int(np.floor(-oy / py)) - 1, int((H - oy) / py) + 2):
        for i in range(int(np.floor(-ox / px)) - 1, int((W - ox) / px) + 2):
            x, y = int(round(ox + i * px)), int(round(oy + j * py))
            # 局部 ±2 像素修正
            best, bx, by = -1, x, y
            for dy in range(-2, 3):
                for dx in range(-2, 3):
                    yy, xx = y + dy, x + dx
                    if 0 <= yy < r.shape[0] and 0 <= xx < r.shape[1] and r[yy, xx] > best: best, bx, by = r[yy, xx], xx, yy
            pos.append((bx, by, best))
    # 不透明度：在平坦處（局部變化小）的字估計
    PAD = 6
    num = np.zeros((th + 2 * PAD, tw + 2 * PAD)); den = np.zeros_like(num)
    for x, y, s in pos:
        x0, y0 = x - PAD, y - PAD
        if x0 < 0 or y0 < 0 or x0 + tw + 2 * PAD > W or y0 + th + 2 * PAD > H or s < 0.3: continue
        P = g[y0:y0 + th + 2 * PAD, x0:x0 + tw + 2 * PAD]
        B = median_filter(P, size=9)
        flat = float(np.std(B))
        if flat > 6 or B.mean() > 200: continue
        a = (P - B) / np.maximum(255 - B, 1)
        num += a; den += 1
    a = np.clip(num / np.maximum(den, 1), 0, 0.9)
    a[a < 0.015] = 0
    print('alpha samples', int(den.max()), 'alpha max', round(float(a.max()), 3))
    out = rgb.copy()
    n = 0
    for x, y, s in pos:
        x0, y0 = x - PAD, y - PAD
        ax0, ay0 = max(0, -x0), max(0, -y0)
        x1, y1 = min(W, x0 + a.shape[1]), min(H, y0 + a.shape[0])
        if x1 <= max(0, x0) or y1 <= max(0, y0): continue
        A = a[ay0:ay0 + (y1 - max(0, y0)), ax0:ax0 + (x1 - max(0, x0))][..., None]
        R = out[max(0, y0):y1, max(0, x0):x1]
        out[max(0, y0):y1, max(0, x0):x1] = (R - 255 * A) / (1 - A)
        n += 1
    # 46.27（ROG：翡翠細部區航照調亮後，反解剩下的淡字又看得到）：第 5 參數 clean＝字的筆畫（不透明度 > 0.02，外擴 1 像素）再換成 7×7 中位數
    if len(sys.argv) > 5 and sys.argv[5] == 'clean':
        from scipy.ndimage import binary_dilation
        K = binary_dilation(a > 0.03, iterations=1).astype(np.float32)
        for x, y, s in pos:
            x0, y0 = x - PAD - 4, y - PAD - 4
            if x0 < 0 or y0 < 0 or x0 + a.shape[1] + 8 > W or y0 + a.shape[0] + 8 > H: continue
            R = out[y0:y0 + a.shape[0] + 8, x0:x0 + a.shape[1] + 8]
            M = np.stack([median_filter(R[..., c], size=11) for c in range(3)], -1)
            # 樣板漏掉的筆畫：字框內比 11×11 中位數亮 9 以上的像素也換掉
            k2 = binary_dilation((R.mean(2) - M.mean(2)) > 9, iterations=1)
            k = np.maximum(np.pad(K, 4), k2 * 1.0)[..., None]
            out[y0:y0 + a.shape[0] + 8, x0:x0 + a.shape[1] + 8] = R * (1 - k) + M * k
    out = np.clip(out, 0, 255).astype(np.uint8)
    Image.fromarray(out).save(dst, quality=95)
    print('removed', n, '->', dst)

if __name__ == '__main__':
    main()
