# 45.98：8192 的衛星底色切成 2×2 塊（每塊 4096，含 16 像素重疊邊），讓 KTX2 編碼器吃得下、執行時組成貼圖陣列
import numpy as np, scipy.ndimage as nd
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
HALF, N, T, G = 64800.0, 8192, 4096, 16
img = np.asarray(Image.open('/home/user/geo/sat8k.jpg'), np.float32)
core = T - 2 * G; px = HALF / core          # 一塊的核心 = 半張地圖
print('tile px m', px)
for j in range(2):
    for i in range(2):
        x0 = -HALF + i * HALF - G * px; z0 = -HALF + j * HALF - G * px
        tx = x0 + (np.arange(T) + 0.5) * px; tz = z0 + (np.arange(T) + 0.5) * px
        cx = (tx + HALF) / (2 * HALF) * N - 0.5; cz = (tz + HALF) / (2 * HALF) * N - 0.5
        Z, X = np.meshgrid(cz, cx, indexing='ij')
        out = np.stack([nd.map_coordinates(img[..., k], [Z, X], order=1, mode='nearest') for k in range(3)], -1)
        Image.fromarray(np.clip(np.round(out), 0, 255).astype(np.uint8)).save(f'/home/user/geo/sat_t{i}{j}.jpg', quality=92)
        print('tile', i, j, flush=True)
