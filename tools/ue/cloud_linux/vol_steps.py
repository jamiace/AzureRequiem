# build_cloud_vol.py 的分段版（雲端記憶體只有 15 GB）：AZR_STEP=S / V / G / H / N / T / M（G＝G0、G1，H＝上層雲，N＝預先算好的陽光 VolSun，T＝build_cloud_vol_sun.py 的材質），一段一個程式
import os, sys
sys.path.insert(0, os.environ["AZR_SCRIPTS"])
import build_weather_content as bw, build_real_cloud as rc, build_cloud_vol as cv
s = os.environ["AZR_STEP"]; bw.TEX_DIR = bw.ROOT + "/Textures/CloudsReal"; L = bw.EAL.load_asset
def vol(n): 
    v = L(bw.TEX_DIR + "/" + n)
    if v is None: raise RuntimeError("沒有 " + n)
    return v
if s == "R": cv.volume("T_AzrRealShape_Atlas.png", "VT_AzrRealShape", 128, False)
if s == "S": cv.volume("T_AzrVolS.png", "VT_AzrVolS", 2048, True)
if s == "V": cv.volume("T_AzrVolV.png", "VT_AzrVolV", 1024, False)
if s == "G": cv.volume("T_AzrVolG0.png", "VT_AzrVolG0", 512, False); cv.volume("T_AzrVolG1.png", "VT_AzrVolG1", 512, False)
if s in "HNT":
    import build_cloud_vol_sun as cs
    if s == "H": cs.high_map()
    if s == "N": cs.sun_volume()
    if s == "T": v = [vol("VT_AzrVol" + x) for x in ("S", "V", "G0", "G1", "Sun")]; sh = vol("VT_AzrRealShape"); cs.material(L(bw.MPC_PATH), cs.sun_mpc(), *v[:4], sh, [vol("T_AzrVolHi"), vol("T_AzrVolHi2")], v[4]); cs.sun_vis(L(bw.MPC_PATH), v[0], v[1], sh)
if s == "M":
    art = rc.art_mpc()
    cv.material(L(bw.MPC_PATH), art, vol("VT_AzrVolS"), vol("VT_AzrVolV"), vol("VT_AzrRealShape"))
if bw.FAILS: raise RuntimeError("失敗：%s" % bw.FAILS)
print("[vol_steps] %s 完成" % s)
