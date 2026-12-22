#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把網頁版體積雲的噪聲貼圖（takram three-clouds 0.7.6 的 assets）轉成 UE 可以匯入的檔案。

  用法（在 repo 根目錄，雲端或 ROG 都可以；需要 numpy、Pillow）：
    python -I tools/ue/convert_cloud_textures.py <輸出資料夾> [<takram assets 資料夾>]
      ROG：python -I tools/ue/convert_cloud_textures.py D:/Azure_Unreal/ue_import/clouds
      takram assets 資料夾預設 node_modules/@takram/three-clouds/assets

  輸入（格式由 takram 原始碼查出）：
    shape.bin         128×128×128、每格 1 byte（R8），網頁版 Data3DTexture(bin, 128, 128, 128)：
                      第 (x, y, z) 格在 x + y×128 + z×128×128（WebGL texImage3D 的排列；src/render/VolumetricSky.ts tex3d）
    shape_detail.bin  32×32×32、R8，排列同上
    local_weather.png 512×512 RGBA（天氣圖，四個通道各自用）
    turbulence.png    128×128 RGBA（亂流位移，用 RGB）

  輸出：
    T_AzrCloudShape_Atlas.png        2048×1024 灰階：128 張 128×128 切片，排成 16 欄 × 8 列（第 z 張在第 z%16 欄、第 z//16 列）
    T_AzrCloudShapeDetail_Atlas.png  256×128 灰階：32 張 32×32 切片，8 欄 × 4 列
    T_AzrCloudWeather.tga            512×512 RGBA，未壓縮 TGA（不用 PNG：UE 匯入 PNG 時可能把 alpha＝0 的像素 RGB 換成填色，
                                     這張圖有 836 個 alpha＝0 的像素，RGB 照樣有用）
    T_AzrCloudTurbulence.tga         128×128 RGBA
    cloud_textures.json              每個檔的尺寸、切片排法、原始檔 SHA-256（build_weather_content.py 讀這份建 VolumeTexture）

  UE 的 VolumeTexture 從 2D 圖建立時，切片依「先往右、再往下」排（Source2DTexture＋Source2DTileSizeX／Y）。
  這個排法是依 UE 原始碼的行為寫的【未實測：要在 ROG 匯入後對照一張切片】。
"""
import hashlib
import json
import os
import shutil
import sys

import numpy as np
from PIL import Image

VOLUMES = [
    # 檔名, 邊長, 每列幾張, 輸出名
    ("shape.bin", 128, 16, "T_AzrCloudShape_Atlas.png"),
    ("shape_detail.bin", 32, 8, "T_AzrCloudShapeDetail_Atlas.png"),
]
IMAGES = [
    ("local_weather.png", "T_AzrCloudWeather.tga"),
    ("turbulence.png", "T_AzrCloudTurbulence.tga"),
]


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        h.update(f.read())
    return h.hexdigest()


def volume_to_atlas(vol, cols):
    """vol[z, y, x] → 2D 圖（列 = tileY×n + y，欄 = tileX×n + x）"""
    n = vol.shape[0]
    rows = (n + cols - 1) // cols
    atlas = np.zeros((rows * n, cols * n), np.uint8)
    for z in range(n):
        tx, ty = z % cols, z // cols
        atlas[ty * n:(ty + 1) * n, tx * n:(tx + 1) * n] = vol[z]
    return atlas


def atlas_to_volume(atlas, n, cols):
    """反向（UE 的 UpdateSourceFromSourceTexture 做的事）：給比對用"""
    vol = np.zeros((n, n, n), np.uint8)
    for z in range(n):
        tx, ty = z % cols, z // cols
        vol[z] = atlas[ty * n:(ty + 1) * n, tx * n:(tx + 1) * n]
    return vol


def main(argv):
    if len(argv) < 2:
        print("用法：python -I tools/ue/convert_cloud_textures.py <輸出資料夾> [<takram assets 資料夾>]")
        return 2
    out = argv[1]
    src = argv[2] if len(argv) > 2 else os.path.join("node_modules", "@takram", "three-clouds", "assets")
    os.makedirs(out, exist_ok=True)
    meta = {"source": os.path.abspath(src), "volumes": [], "images": []}
    for name, n, cols, outName in VOLUMES:
        p = os.path.join(src, name)
        raw = np.fromfile(p, np.uint8)
        if raw.size != n * n * n:
            print("錯誤 / error：%s 大小 %d，應為 %d" % (name, raw.size, n ** 3))
            return 1
        vol = raw.reshape(n, n, n)      # [z][y][x]
        atlas = volume_to_atlas(vol, cols)
        if not np.array_equal(atlas_to_volume(atlas, n, cols), vol):
            print("錯誤 / error：%s 切片排回去不一致" % name)
            return 1
        Image.fromarray(atlas, "L").save(os.path.join(out, outName), optimize=True)
        meta["volumes"].append({"file": outName, "from": name, "sha256": sha256(p), "size": n,
                                "tileSizeX": n, "tileSizeY": n, "tilesX": cols, "tilesY": (n + cols - 1) // cols,
                                "atlasWidth": atlas.shape[1], "atlasHeight": atlas.shape[0], "format": "L8"})
        print("體積 / volume  %-18s → %s（%d×%d，%d×%d 張）" % (name, outName, atlas.shape[1], atlas.shape[0], cols, (n + cols - 1) // cols))
    for name, outName in IMAGES:
        p = os.path.join(src, name)
        im = Image.open(p).convert("RGBA")
        a = np.asarray(im)
        Image.fromarray(a, "RGBA").save(os.path.join(out, outName), compression=None)
        back = np.asarray(Image.open(os.path.join(out, outName)).convert("RGBA"))
        if not np.array_equal(back, a):
            print("錯誤 / error：%s 存成 TGA 後讀回不一致" % outName)
            return 1
        meta["images"].append({"file": outName, "from": name, "sha256": sha256(p), "width": a.shape[1], "height": a.shape[0],
                               "format": "RGBA8", "zeroAlphaPixels": int((a[..., 3] == 0).sum())})
        print("平面 / 2D      %-18s → %s（%d×%d）" % (name, outName, a.shape[1], a.shape[0]))
    with open(os.path.join(out, "cloud_textures.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    print("完成 / done：%s" % os.path.abspath(out))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
