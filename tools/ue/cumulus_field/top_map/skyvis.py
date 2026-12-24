"""雲海雲堆的遮蔽圖（第二張圖的 A）：每一點往四周看，天空被旁邊的雲擋掉多少。溝裡、雲堆腳下、雲堆之間暗，團頂亮。
用法：python skyvis.py <G.npy> <輸出.npy>。值 0.03～1，1＝完全沒被擋（不能是 0：Unreal 匯入 PNG 時會改掉透明度 0 的顏色）"""
import sys
import numpy as np
from numba import njit, prange
C, TH = 15.625, 5000.


@njit(parallel=True, fastmath=True)
def vis(h, D, R):
    n = h.shape[0]; o = np.zeros_like(h)
    for j in prange(n):
        for i in range(n):
            a = 0.; z = h[j, i]
            for d in range(D.shape[0]):
                m = 0.
                for k in range(R.shape[0]):
                    x = (i + int(round(D[d, 0] * R[k]))) % n; y = (j + int(round(D[d, 1] * R[k]))) % n; t = (h[y, x] - z) / (R[k] * C); m = max(m, t)
                a += 1. / (1. + m * m)      # 地平線被抬到仰角 e：看得到的天空約 cos²e
            o[j, i] = a / D.shape[0]
    return o


if __name__ == '__main__':
    a = np.load(sys.argv[1]).astype('f4') / 65535; T = (a ** .85 + .12 * (1 - np.exp(-25 * a)) * np.exp(-8 * a)) * TH; t = np.arange(12) * np.pi / 6 + .2
    v = vis(T.astype('f4'), np.stack([np.cos(t), np.sin(t)], 1), np.array([2., 4., 7., 12., 20., 34., 58., 100.])); q = np.quantile(v, [.02, .5, .98]); print('遮蔽 2%/50%/98%', q.round(3))
    np.save(sys.argv[2], np.round(np.clip(v, .03, 1) * 65535).astype(np.uint16))
