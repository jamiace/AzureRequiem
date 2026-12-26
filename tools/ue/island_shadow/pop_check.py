# -*- coding: utf-8 -*-
"""鏡頭不動的錄影裡，影子有沒有哪一格整塊跳。用法：python pop_check.py <fly_*.jpg 的資料夾>
每格和前一格相減，切 16×16 像素一塊取平均（壓掉雜訊），找變化遠大於前後幾格的塊。印最大的幾格；沒有就 0"""
import glob, os, sys
import numpy as np
from PIL import Image

fs = sorted(glob.glob(os.path.join(sys.argv[1], "fly_*.jpg")))
def load(f):
    a = np.asarray(Image.open(f).convert("L"), np.float32)
    h, w = a.shape[0] // 16 * 16, a.shape[1] // 16 * 16
    return a[:h, :w].reshape(h // 16, 16, w // 16, 16).mean((1, 3))
B = np.stack([load(f) for f in fs]); D = np.diff(B, axis=0)
near = np.stack([np.median(np.abs(D[max(0, k - 4):k + 5]), axis=0) for k in range(len(D))])
J = np.abs(D) - 3 * near
n = 0
for k in np.argsort(-J.max((1, 2)))[:5]:
    y, x = np.unravel_index(J[k].argmax(), J[k].shape)
    print("%s 塊(%d,%d) 這一格變 %.2f、平常每格 %.2f" % (os.path.basename(fs[k + 1]), x * 16, y * 16, D[k, y, x], near[k, y, x]))
n = int(((J > 2.0).sum((1, 2)) > 0).sum())
print("%d 格，整塊跳的格數：%d；整段最大的單格變化 %.2f（滿分 255）" % (len(fs), n, np.abs(D).max()))
