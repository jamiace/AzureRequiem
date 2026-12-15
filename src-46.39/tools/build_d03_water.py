"""45.78：第三關「水在哪裡」的 CPU 查表（assets/terrain/lazy/d03_water.bin）。
來源就是畫面用的海岸距離場 assets/terrain/d03/coast_sdf.png 的 R 通道（20 m 一格，128 + 到岸距離 m，陸地為正），
所以 CPU 判斷的水面和著色器畫出來的水面一致。6480² 切成 40×40 格的方塊：離岸都在 40 m 以外的方塊只存一個保守值，
靠岸的方塊才存每格原值。用法見 src/world/d03Water.ts。"""
import struct, numpy as np
from PIL import Image
T, TH = 40, 40
r = np.array(Image.open('assets/terrain/d03/coast_sdf.png'))[..., 0]
W = r.shape[0]; assert W % T == 0; nt = W // T
v = r.astype(np.int16) - 128
t = v.reshape(nt, T, nt, T).swapaxes(1, 2)
mn, mx = t.min((2, 3)), t.max((2, 3))
mixed = (mn < TH) & (mx > -TH)
val = np.where(mn >= TH, mn, np.where(mx <= -TH, mx, 0)).astype(np.int8)
idx = np.full((nt, nt), -1, np.int32); k = 0; blobs = []
for j in range(nt):
    for i in range(nt):
        if mixed[j, i]:
            idx[j, i] = k; k += 1; blobs.append(r[j * T:(j + 1) * T, i * T:(i + 1) * T].tobytes())
with open('assets/terrain/lazy/d03_water.bin', 'wb') as f:
    f.write(struct.pack('<4i', W, T, nt, k)); f.write(idx.tobytes()); f.write(val.tobytes()); f.write(b''.join(blobs))
print('tiles', nt * nt, 'mixed', k, 'bytes', 16 + nt * nt * 5 + k * T * T)
