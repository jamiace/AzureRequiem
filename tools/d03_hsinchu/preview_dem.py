"""46.40：地形＋水面預覽圖（檢查用）→ _review/hsinchu/terrain_water.png（16 m 一像素；藍＝看得到的水面）"""
import os, numpy as np, cfg
from PIL import Image
J = lambda f: os.path.join(cfg.GEO, f)
h = np.load(J('shaped.npy')).astype(np.float64); w = np.load(J('water.npy'))
gy, gx = np.gradient(h, 8.0)
sh = np.clip(0.55 + (-gx * 0.7 - gy * 0.7) * 1.2, 0, 1)
t = np.clip((h - h.min()) / (np.percentile(h, 99.5) - h.min()), 0, 1)
rgb = np.stack([0.35 + 0.5 * t, 0.5 + 0.3 * t, 0.3 + 0.2 * t], -1) * sh[..., None]
wm = w > -32768; wl = w / 4.0; vis = wm & (wl > h)
rgb[vis] = [0.15, 0.35, 0.75]
out = os.path.join(cfg.SRC, '..', '_review', 'hsinchu'); os.makedirs(out, exist_ok=True)
Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8)).save(os.path.join(out, 'terrain_water.png'))
print('visible water cells', int(vis.sum()))
