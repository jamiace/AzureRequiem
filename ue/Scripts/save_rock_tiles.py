# -*- coding: utf-8 -*-
"""把投影子的地形存成資產（/Game/AzrWeather/Ground/Shadow）：打包版不能當場建 Nanite。地形資料改了要重跑。
UnrealEditor-Cmd <uproject> -run=pythonscript -script=<這個檔> -AllowCommandletRendering -unattended"""
import os
import unreal
unreal.EditorLoadingAndSavingUtils.new_blank_map(False)      # 空白關卡：不動、也不存 WeatherLab
cls = unreal.load_class(None, "/Script/AzrWeather.AzrIslandActor")
a = unreal.get_editor_subsystem(unreal.EditorActorSubsystem).spawn_actor_from_class(cls, unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
n = a.save_rock_tiles(os.environ.get('AZR_ROCK_DIR', 'D:/Azure_Unreal/ue_import/island_rock'))      # 換一份地形資料時設環境變數
(unreal.log if n > 0 else unreal.log_error)("[save_rock_tiles] 存了 %d 塊" % n)
