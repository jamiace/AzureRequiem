import numpy as np
from scipy import ndimage as nd
def top(ql, dz, thr=.02):
    """每柱由上往下累積雲水到門檻的高度（m），線性內插；沒雲＝0"""
    q = ql.astype(np.float32)[::-1]; c = np.cumsum(q, 0) * dz / 100.; nz = len(q); k = (c >= thr).argmax(0); has = c[-1] >= thr
    g = lambda i: np.take_along_axis(c, i[None], 0)[0]
    a = np.where(k > 0, g(np.maximum(k - 1, 0)), 0.); b = g(k); f = (thr - a) / np.maximum(b - a, 1e-9)
    return np.where(has, (nz - k - f) * dz, 0.)
