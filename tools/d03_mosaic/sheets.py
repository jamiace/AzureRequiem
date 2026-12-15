#!/usr/bin/env python3
"""46.88：人工確認用的總覽表：把 .tmp/mosaic_report/before/*.jpg（每區一張）拼成 5×4 一張、每格標 id 序號，
寫 .tmp/mosaic_report/sheets/sheet_NN.jpg 和 sheets/index.txt（序號 → 區 id）。
用法：python -I tools/d03_mosaic/sheets.py [before|after]"""
import os, sys, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
import numpy as np, cv2

def main():
    kind = sys.argv[1] if len(sys.argv) > 1 else 'before'
    R = json.load(open(os.path.join(C.REPORT, 'regions.json'), encoding='utf-8'))['regions']
    R.sort(key=lambda g: (-g['area_m2_real']))
    od = os.path.join(C.REPORT, 'sheets'); os.makedirs(od, exist_ok=True)
    idx = []; cell = 300; cols, rows = 5, 4
    for s in range(0, len(R), cols * rows):
        sheet = np.full((rows * (cell + 18), cols * cell, 3), 30, np.uint8)
        for k, g in enumerate(R[s:s + cols * rows]):
            f = os.path.join(C.REPORT, 'before', g['id'].replace('#', '_r') + '.jpg')
            im = cv2.imread(f)
            if im is None: continue
            sc = cell / max(im.shape[:2]); im = cv2.resize(im, (int(im.shape[1] * sc), int(im.shape[0] * sc)))
            y, x = (k // cols) * (cell + 18), (k % cols) * cell
            sheet[y + 18:y + 18 + im.shape[0], x:x + im.shape[1]] = im
            n = s + k
            cv2.putText(sheet, f"{n} {g['layer']} {g['tile']} {g['area_m2_real'] // 1000}k", (x + 3, y + 14), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1)
            idx.append(f"{n}\t{g['id']}\t{g['area_m2_real']}\t{g['lon']},{g['lat']}\tairport={g['airport']}")
        cv2.imwrite(os.path.join(od, f'sheet_{s // (cols * rows):02d}.jpg'), sheet, [cv2.IMWRITE_JPEG_QUALITY, 85])
    open(os.path.join(od, 'index.txt'), 'w', encoding='utf-8').write('\n'.join(idx) + '\n')
    print('sheets', (len(R) + cols * rows - 1) // (cols * rows), 'regions', len(R))
if __name__ == '__main__':
    main()
