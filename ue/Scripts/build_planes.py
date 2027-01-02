# -*- coding: utf-8 -*-
"""敵機、僚機的網格、塗裝圖、機身材質（/Game/AzrWeather/Planes）。先跑 tools/ue/planes/export-planes.ts、make_planes.py，再：
  UnrealEditor-Cmd <repo>/ue/AzureRequiem.uproject -run=pythonscript -script=<repo>/ue/Scripts/build_planes.py      （環境變數 AZR_PLANES_DIR＝make_planes.py 的輸出；AZR_F14 的材質要先做好；AZR_PLANES_STEP=mat 只做材質；AZR_PLANES_ONLY=hastur 只匯這一架）"""
import glob, os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_f14, build_weather_content as bw

SRC = os.environ.get("AZR_PLANES_DIR", "D:/Azure_Unreal/ue_import/planes_ue"); DIR = bw.ROOT + "/Planes"
if os.environ.get("AZR_PLANES_STEP") != "mat":
    bins = sorted(glob.glob(SRC + "/*.bin")); bw.TEX_DIR = DIR
    if only := os.environ.get("AZR_PLANES_ONLY"): bins = [b for b in bins if os.path.basename(b) == only + ".bin"]
    if len(bins) < (1 if only else 6): raise RuntimeError("模型沒有齊：%s 只有 %d 個" % (SRC, len(bins)))
    for b in bins:
        k = os.path.splitext(os.path.basename(b))[0]; n = U.AzrF14.save_meshes(b, "%s/SM_%s_" % (DIR, k)); print("[build_planes] %s：網格 %d 個" % (k, n))
        if n < (1 if k in ("uav", "sf37", "hastur") else 7): raise RuntimeError("%s 的網格沒有存齊：%d" % (k, n))      # 無人機和 SF 37 沒有可動部位，整架一個
        t = bw.import_texture(SRC, "T_Plane_%s.png" % k, "T_Plane_" + k); bw.setp(t, "srgb", True); bw.setp(t, "never_stream", True); bw.EAL.save_loaded_asset(t)
build_f14.skin(bw.EAL.load_asset(bw.MPC_PATH), DIR + "/M_AzrPlane", U.MaterialShadingModel.MSM_DEFAULT_LIT)
if bw.FAILS: raise RuntimeError("失敗 %d 項：%s" % (len(bw.FAILS), bw.FAILS))
print("[build_planes] 完成")
