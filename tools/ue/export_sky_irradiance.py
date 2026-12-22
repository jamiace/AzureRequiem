#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把網頁版的天光照度表（@takram/three-atmosphere assets/irradiance.bin）轉成 C++ 表格
ue/Source/AzrWeather/Private/Core/AzrWebSkyIrradianceTable.inc（給 azrw::WebSkyIrradianceRel 用）。

  用法：python3 -I tools/ue/export_sky_irradiance.py [repo 根目錄]    （需要 numpy）
        python3 -I tools/ue/export_sky_irradiance.py --check [repo 根目錄]   只比對、不寫檔（不一致結束碼 1）

  irradiance.bin：64（mu_s）× 16（高度）× RGBA half float，Bruneton 2017 的「間接（天空）照度」，水平面、單位＝太陽大氣頂照度 solar_irradiance
  的同一套光譜單位。網頁執行時用 PrecomputedTexturesGenerator 以預設 AtmosphereParameters 在 GPU 上重算同一張表（VolumetricSky.ts）；
  irradiance.bin 是同一組預設參數預先算好的版本【兩者是否逐位元相同未驗證；參數相同（瑞利、米氏、臭氧、地面反照率 0.1、
  地球 6,360 km、大氣頂 6,420 km）】。
  網頁取值：GetIrradiance(r, mu_s) 用 GetTextureCoordFromUnitRange 對到格子中心、雙線性內插（LinearFilter）：
    高度方向 i＝(r − 6360 km)/60 km × 15（每格 4 km）、mu_s 方向 j＝(mu_s × 0.5 + 0.5) × 63。
"""
import os
import sys

import numpy as np

REL = os.path.join("node_modules", "@takram", "three-atmosphere", "assets", "irradiance.bin")
OUT = os.path.join("ue", "Source", "AzrWeather", "Private", "Core", "AzrWebSkyIrradianceTable.inc")
W, H = 64, 16


def build(root):
    raw = open(os.path.join(root, REL), "rb").read()
    a = np.frombuffer(raw, dtype="<f2").astype(np.float64).reshape(H, W, 4)
    lines = [
        "// 由 tools/ue/export_sky_irradiance.py 從 @takram/three-atmosphere assets/irradiance.bin 產生，不要手改。",
        "//   kWebSkyIrr[高度格 0～15（每格 4 km，0＝海平面）][mu_s 格 0～63（mu_s＝j/63×2−1）][RGB]，Bruneton 間接照度（水平面，光譜單位）",
        "static const float kWebSkyIrr[16][64][3] = {",
    ]
    for i in range(H):
        rows = []
        for j in range(W):
            rows.append("{%s}" % ", ".join(("%.6g" % v) + "f" if v != 0 else "0.f" for v in a[i, j, :3]))
        lines.append("  {" + ", ".join(rows) + "},")
    lines.append("};")
    return "\n".join(lines) + "\n"


def main():
    args = [x for x in sys.argv[1:] if x != "--check"]
    root = args[0] if args else os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    text = build(root)
    path = os.path.join(root, OUT)
    if "--check" in sys.argv:
        cur = open(path, encoding="utf-8").read() if os.path.isfile(path) else ""
        if cur != text:
            print("不一致：重新執行 python3 -I tools/ue/export_sky_irradiance.py")
            return 1
        print("一致")
        return 0
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print("寫入 " + path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
