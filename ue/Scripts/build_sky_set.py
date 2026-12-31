# -*- coding: utf-8 -*-
"""再裝一種天空：AZR_SKY_SET=1 AZR_VOL_DIR=<資料夾>，編輯器用 -ExecutePythonScript= 跑這個檔。遊戲裡 -AzrSkySet=1 就是它；自己玩時每次起飛隨機選一種，飛行途中不換。
資料夾要有同一次算出來的六張（格式同第 0 份）：T_AzrVolS.png、T_AzrVolV.png、T_AzrVolG0.png、T_AzrVolG1.png、T_AzrVolHi.png、T_AzrVolSun.png。
還要有 sky_up.txt（低雲移高幾公尺，沒移高就是 0），用 python3 tools/ue/cloud_vol/raise_sky.py mark <資料夾> <公尺> 產生；匯入 S 時寫進 VT_AzrVolS，遊戲自己讀。
材質不用重建，也不會動到第 0 份。第一次用之前要先重跑 build_cloud_vol_sun.py 和 build_ground_content.py（AZR_GROUND_ONLY=ocean_v2），材質才有可以換的參數。
失敗會丟出例外，結束碼不是 0。"""
import hashlib, os, struct, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw
import build_cloud_vol as cv
import build_cloud_vol_sun as cs

def png_sha(path):
    """只算圖的內容（IDAT），共用資料夾會在 PNG 裡多塞一段來源標記。raise_sky.py 有同一段"""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        f.seek(8)
        while True:
            head = f.read(8)
            if len(head) < 8: return h.hexdigest()
            n, kind = struct.unpack(">I4s", head)
            if kind == b"IDAT": h.update(f.read(n)); f.seek(4, 1)
            else: f.seek(n + 4, 1)
def low_up(src):
    p = os.path.join(src, "sky_up.txt")
    if not os.path.isfile(p): raise RuntimeError("少了 sky_up.txt（低雲移高幾公尺），海平線那圈雲會對不上。先跑 python3 tools/ue/cloud_vol/raise_sky.py mark %s <公尺，沒移高就是 0>" % src)
    up, sha = open(p, encoding="utf-8").read().split()[:2]
    if sha != png_sha(os.path.join(src, "T_AzrVolS.png")): raise RuntimeError("sky_up.txt 和 T_AzrVolS.png 不是同一份，重跑 raise_sky.py mark")
    return float(up)
def set_low_up(tex, up):
    info = U.new_object(U.AzrSkyInfo, tex); info.set_editor_property("low_up_m", up); tex.set_editor_property("asset_user_data", [info]); bw.EAL.save_loaded_asset(tex, False)
    got = tex.get_asset_user_data_of_class(U.AzrSkyInfo)
    if not got or got.get_editor_property("low_up_m") != up: raise RuntimeError("移高的公尺數沒寫進 VT_AzrVolS")
    print("[build_sky_set] 低雲移高 %g m，寫進 %s" % (up, tex.get_path_name()))

if __name__ == "__main__":
    n = int(os.environ["AZR_SKY_SET"]); src = os.environ["AZR_VOL_DIR"]
    if not 1 <= n <= 15: raise RuntimeError("AZR_SKY_SET 要 1～15；0 是原本那份，用 build_cloud_vol_sun.py")
    need = ["T_AzrVol%s.png" % k for k in ("S", "V", "G0", "G1", "Hi", "Sun")]; miss = [f for f in need if not os.path.isfile(os.path.join(src, f))]
    if miss: raise RuntimeError("這份天空缺 %s：六張一定要同一次算的，不能拿別份補" % "、".join(miss))
    dst, tmp = bw.ROOT + "/Skies/%d" % n, bw.ROOT + "/Textures/SkySrc/%d" % n; build = bw.build_volume
    def src_dim(tex):
        d = U.EditorAssetLibrary.find_asset_data(tex.get_path_name())
        return str(d.get_tag_value("Dimensions") or "")
    def to_dst(*a, **k):      # 來源大圖放 SkySrc（不進安裝檔），立體圖放 Skies
        bw.TEX_DIR = dst
        try: return build(*a, **k)
        finally: bw.TEX_DIR = tmp
    bw.build_volume = to_dst; bw.TEX_DIR = tmp; bw.EAL.make_directory(dst)
    part = os.environ.get("AZR_SKY_PART", "SVGHN")      # 記憶體小的機器一次建一樣：S、V、G、H（上層雲）、N（陽光），H 放最後，會檢查全部
    if "S" in part: up = low_up(src); set_low_up(cv.volume("T_AzrVolS.png", "VT_AzrVolS", 2048, True), up)
    if "V" in part: cv.volume("T_AzrVolV.png", "VT_AzrVolV", 1024, False)
    if "G" in part:
        for g in ("G0", "G1"): cv.volume("T_AzrVol%s.png" % g, "VT_AzrVol" + g, 512, False)
    if "N" in part: cs.sun_volume()
    if "H" in part: bw.TEX_DIR = dst; hi = cs.high_map(both=False)[0]      # 中層雲的分布圖 T_AzrVolHi2 全部天空共用第 0 份
    if "H" in part and n >= OLD: bw.setp(hi, "max_texture_size", 4096); bw.EAL.save_loaded_asset(hi, False)      # 舊陰雨天的雲底圖原圖 8192，多吃約 256 MB 顯存；縮成跟別份一樣大，17、22 秒和雲底下同機位比過，平均差半階、細節一樣（12-31）
    if bw.FAILS: raise RuntimeError("失敗 %d 項：%s" % (len(bw.FAILS), bw.FAILS))
    if "H" not in part: print("[build_sky_set] 第 %d 份：%s 建好" % (n, part)); sys.exit(0)
    # 大小要和第 0 份一樣，不然雲、影子讀的位置會錯
    for name in ("VT_AzrVolS", "VT_AzrVolV", "VT_AzrVolG0", "VT_AzrVolG1") + (() if n >= OLD else ("VT_AzrVolSun",)):
        a, b = (bw.EAL.load_asset(d + "/" + name) for d in (dst, bw.ROOT + "/Textures/CloudsReal"))
        if not a or not b: raise RuntimeError("缺 %s" % name)
        # 來源圖大小看資產登錄：沒有畫面時 blueprint_get_size 會讀到 32×32 的替代圖（ROG 12-27）
        sa, sb = ([t.get_editor_property(k) for k in ("source2d_tile_size_x", "source2d_tile_size_y")] + [src_dim(t.get_editor_property("source2d_texture"))] for t in (a, b))
        if not sa[2] or not sb[2]: raise RuntimeError("%s 讀不到來源圖大小" % name)
        if sa != sb: raise RuntimeError("%s 大小和第 0 份不同：%s／%s" % (name, sa, sb))
    print("[build_sky_set] 第 %d 份天空完成：%s" % (n, dst))
