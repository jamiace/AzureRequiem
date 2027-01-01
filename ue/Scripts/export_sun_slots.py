# 把每份天空的雲陽光圖 VT_AzrVolSun 切成 32 個檔（Content/AzrWeather/SunSlots/<天空>/NN.bin），azr.SunRing 1 讀。
# 重匯陽光圖（build_cloud_vol_sun.py、build_sky_set.py）以後要重跑；切檔和貼圖對不上時，編輯器裡會報錯、照舊讀整張
import unreal as U
U.SystemLibrary.execute_console_command(None, "azr.ExportSunSlots")
print("[export_sun_slots] 完成（每份天空的結果看上面「陽光切檔」那幾行）")
