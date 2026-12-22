#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""網頁的銀河照片（assets/sky/milky-way-eso.webp，4096×2048 等距圓柱投影）轉成 UE 匯入用的 PNG（第七輪，網頁夜空）。

  用法（需要 Pillow）：
    python -I tools/ue/convert_night_texture.py <milky-way-eso.webp> D:/Azure_Unreal/ue_import/sky
  輸出 <資料夾>/milky-way-eso.png（ue/Scripts/build_weather_content.py 預設讀這個檔；別的位置設環境變數 AZR_NIGHT_TEX）。

  不翻轉、不改色：網頁載入時 flipY（NightSky.ts loadNightGalaxy），v＝1 是照片的最上面一列；UE 貼圖 v＝0 是最上面一列，
  材質裡取 1 − v（ue/Shaders/AzrNight.ush AzrNight_UE_Sky），所以照片原樣存。色彩空間 sRGB（UE 匯入時勾 sRGB，和網頁 srgb: true 相同）。
"""
import os
import sys

from PIL import Image


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    src, out_dir = argv[1], argv[2]
    if not os.path.isfile(src):
        print("找不到 %s" % src)
        return 1
    im = Image.open(src)
    im.load()
    if im.mode != "RGB":
        im = im.convert("RGB")
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, "milky-way-eso.png")
    im.save(out, optimize=False)
    print("%s（%d×%d）→ %s" % (src, im.width, im.height, out))
    if im.width != 2 * im.height:
        print("【注意】不是 2:1 的等距圓柱投影（網頁是 4096×2048）")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
