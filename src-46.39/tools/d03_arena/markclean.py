#!/usr/bin/env python3
"""46.03（使用者：台 64 匯流處的標線亂成一團、像文字）：roadmark.png（高精緻度範圍，8 m 一格）裡，相鄰兩格屬於不同的路
  （中心線帶號距離差 > 9 m，或路寬／單向的代碼不同）＝ 好幾條路的路面疊在一起，著色器內插出來的中心線距離是錯的：這些格子和周圍 1 格不畫標線。
用法：markclean.py IN.png OUT.png"""
import sys, numpy as np, scipy.ndimage as nd
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
a = np.asarray(Image.open(sys.argv[1]).convert('RGB')).copy()
R = (a[..., 0].astype(np.float32) - 128) / 4; B = a[..., 2]; has = B > 0
bad = np.zeros(has.shape, bool)
for ax in (0, 1):
    for sh in (1,):
        r0 = np.take(R, range(0, R.shape[ax] - sh), axis=ax); r1 = np.take(R, range(sh, R.shape[ax]), axis=ax)
        b0 = np.take(B, range(0, R.shape[ax] - sh), axis=ax); b1 = np.take(B, range(sh, R.shape[ax]), axis=ax)
        h2 = (b0 > 0) & (b1 > 0)
        j = h2 & ((np.abs(r0 - r1) > 9) | (b0 != b1))
        if ax == 0: bad[:-sh] |= j; bad[sh:] |= j
        else: bad[:, :-sh] |= j; bad[:, sh:] |= j
bad = nd.binary_dilation(bad, iterations=1) & has
print('mark cells', int(has.sum()), 'cleared', int(bad.sum()))
a[..., 2][bad] = 0
Image.fromarray(a, 'RGB').save(sys.argv[2], optimize=True)
