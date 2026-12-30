# -*- coding: utf-8 -*-
"""把立體島存成 Nanite 資產（/Game/AzrWeather/Ground/Rock）和高度檔（Content/AzrWeather/Ground）：打包版不能當場建。地形資料改了要重跑。
UnrealEditor-Cmd <uproject> -run=pythonscript -script=<這個檔> -AllowCommandletRendering -unattended
環境變數：AZR_ROCK_DIR＝island_rock.py 的輸出資料夾（第一關主島）。其他的島加 AZR_ROCK_LIST=D01:1,D01:2,D02:0…，這時讀 AZR_ROCK_DIR 底下的 D01_1、D01_2、D02_0…
  AZR_ROCK_PLAIN=1：存成不帶 Nanite 的完整網格，只給沒有 Nanite 的雲端拍圖用，不可拿去打包
  三角形很多，記憶體 16 GB 的機器一次只跑一座"""
import os
import unreal
unreal.EditorLoadingAndSavingUtils.new_blank_map(False)      # 空白關卡：不動、也不存 WeatherLab
cls = unreal.load_class(None, "/Script/AzrWeather.AzrIslandActor")
a = unreal.get_editor_subsystem(unreal.EditorActorSubsystem).spawn_actor_from_class(cls, unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
root = os.environ.get('AZR_ROCK_DIR', 'D:/Azure_Unreal/ue_import/island_rock')      # 換一份地形資料時設環境變數
todo = [t for t in os.environ.get('AZR_ROCK_LIST', '').split(',') if t]
for t in todo or ['D01:0']:
    m, k = t.split(':')
    a.set_editor_property('island_map', int(m[1:])); a.set_editor_property('island_index', int(k))
    n = a.save_rock_tiles(os.path.join(root, '%s_%s' % (m, k)) if todo else root)
    (unreal.log if n > 0 else unreal.log_error)("[save_rock_tiles] %s 存了 %d 塊" % (t, n))
