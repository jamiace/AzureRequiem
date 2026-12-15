import json, numpy as np, scipy.ndimage as nd
from PIL import Image
ORDER = ['island_tree_01', 'island_tree_02', 'tree_small_02', 'jacaranda_tree', 'betel_palm', 'bamboo', 'fir_tree_01']
F2 = 192; AZ = 8; EL = 3
meta = json.load(open('meta_all.json'))
cols, nors = [], []
for m in ORDER:
    c = np.asarray(Image.open(f'out_{m}_col.png').convert('RGBA')).astype(np.float32) / 255
    n = np.asarray(Image.open(f'out_{m}_nor.png').convert('RGBA')).astype(np.float32) / 255
    a = c[..., 3:4]
    H, W = c.shape[0] // 2, c.shape[1] // 2
    def down(x):   # 2×2 平均
        return x.reshape(H, 2, W, 2, -1).mean((1, 3))
    a2 = down(a)
    cp = down(c[..., :3] * a) / np.maximum(a2, 1e-4)          # 依透明度加權（邊緣不會混到背景的黑色）
    np_ = down(n[..., :3] * a) / np.maximum(a2, 1e-4)
    # 樹冠覆蓋率加強（縮小後細碎的葉子變得半透明，看起來很稀疏）
    alpha = np.clip(a2 * 1.7, 0, 1)
    # 顏色往透明區延伸（mip 縮小時邊緣不會發黑）
    mask = (a2[..., 0] > 0.02)
    idx = nd.distance_transform_edt(~mask, return_distances=False, return_indices=True)
    cp = cp[idx[0], idx[1]]; np_ = np_[idx[0], idx[1]]
    cols.append(np.clip(cp, 0, 1)); nors.append(np.concatenate([np.clip(np_, 0, 1), alpha], -1))
    print(m, cp.shape, 'coverage', float(alpha.mean()))
C = np.concatenate(cols, 0); N = np.concatenate(nors, 0)
Image.fromarray((C * 255 + 0.5).astype(np.uint8)).save('/home/claude/w95/ace-dogfight/assets/trees/impostor_col.jpg', quality=90)
Image.fromarray((N[..., :3] * 255 + 0.5).astype(np.uint8)).save('/home/claude/w95/ace-dogfight/assets/trees/impostor_nor.jpg', quality=88)
Image.fromarray((N[..., 3] * 255 + 0.5).astype(np.uint8), 'L').save('/home/claude/w95/ace-dogfight/assets/trees/impostor_alpha.png', optimize=True)
info = [{'name': m, 'H': meta[m]['H'], 'R': meta[m]['R'], 'half': meta[m]['half']} for m in ORDER]
open('/home/claude/w95/ace-dogfight/src/render/treeImpostorData.ts', 'w', encoding='utf8').write(
    '/** 由 tools/bake_trees（沙盒裡的烘焙頁）產生（第 45.25 版）：樹的替身貼圖（8 方位 × 3 仰角，每格 192 px）。模型：Poly Haven（CC0）；檳榔、竹叢是烘焙頁程序產生的。不要手動修改。\n'
    ' *  H = 模型高度、R = 樹冠半徑、half = 每一格畫面涵蓋的半寬（模型原始單位：公尺） */\n'
    f'export const IMPOSTOR = {{ frame: {F2}, az: {AZ}, el: [0, 35, 70], species: {json.dumps(info)} }};\n')
