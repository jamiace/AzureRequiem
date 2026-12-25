# 用聰明且真正有效的方式去工作。海和島要的貼圖（設定照 build_real_cloud.py），不建雲的材質；接著原封不動跑 build_ground_content.py
import sys; sys.path.insert(0,"/opt/azr/proj/ue/Scripts")
import build_weather_content as bw, build_real_cloud as rc
bw.TEX_DIR = bw.ROOT + "/Textures/CloudsReal"
for n in ("T_AzrRealMap","T_AzrOceanSlope","T_AzrShore"):
    t = bw.import_texture(rc.SRC, n+".png", n); bw.set_texture_settings(t, gray=False, mips=True); bw.EAL.save_loaded_asset(t); print("TEX", n, t)
import build_ground_content
print("GROUND DONE", bw.FAILS)
