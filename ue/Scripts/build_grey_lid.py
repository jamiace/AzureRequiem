# -*- coding: utf-8 -*-
"""匯入雷雨（第 3 份天空）頭上那片灰雲的厚薄圖 T_AzrGreyLid（tools/ue/cloud_vol/make_grey_lid.py）。AZR_VOL_DIR＝放圖的資料夾。約 6 MB 顯存，只有那份天空會載。放在 Skies/3：Textures 不會整個進安裝檔，程式用路徑讀的要放在會帶的資料夾。"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw

if __name__ == "__main__":
    bw.TEX_DIR = bw.ROOT + "/Skies/3"; t = bw.import_texture(os.environ["AZR_VOL_DIR"], "T_AzrGreyLid.png", "T_AzrGreyLid"); bw.set_texture_settings(t, gray=True, mips=True); bw.EAL.save_loaded_asset(t, False)
    if bw.FAILS: raise RuntimeError("失敗：%s" % bw.FAILS)
    print("[build_grey_lid] 完成 %dx%d" % (t.blueprint_get_size_x(), t.blueprint_get_size_y()))
