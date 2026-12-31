"""WeatherLab 地圖：把三個舊的預設材質清空，打包時才不會被地圖帶進去（導演 01-01 01:00「舊的檔案如果是不行的就不要包進去」）。

  UnrealEditor-Cmd <uproject> -run=pythonscript -script=<這個檔> -unattended
只動三格：VolumetricCloud 的 Material、海面演員的 OceanMaterial、島演員的 TerrainMaterial。玩的時候用哪一份由程式決定。
跑之前備份 Maps/WeatherLab.umap。最後一行要是「完成，失敗 0 項」。
"""
import unreal

MAP = "/Game/AzrWeather/Maps/WeatherLab"
OLD = {"M_AzrCloud", "M_AzrOcean", "M_AzrIslandTerrain"}
les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
bad = 0 if les.load_level(MAP) else 1


def clear(o, prop):
    global bad
    was = o.get_editor_property(prop); name = was.get_name() if was else "空"
    if was and name not in OLD:
        bad += 1; unreal.log_error("%s.%s 填的是 %s，不是舊的，沒有動" % (o.get_name(), prop, name)); return
    o.set_editor_property(prop, None)
    if o.get_editor_property(prop): bad += 1
    unreal.log("%s.%s：%s → 空" % (o.get_name(), prop, name))


n = {"雲": 0, "海": 0, "島": 0}
for a in unreal.get_editor_subsystem(unreal.EditorActorSubsystem).get_all_level_actors() if not bad else []:
    c = a.get_class().get_name()
    if isinstance(a, unreal.VolumetricCloud): clear(a.get_component_by_class(unreal.VolumetricCloudComponent), "material"); n["雲"] += 1
    elif c == "AzrOceanActor": clear(a, "ocean_material"); n["海"] += 1
    elif c == "AzrIslandActor": clear(a, "terrain_material"); n["島"] += 1
if not bad and min(n.values()) < 1: bad += 1; unreal.log_error("地圖裡少了演員：%s" % n)
if not bad and not les.save_current_level(): bad += 1
if not bad:
    left = [str(d) for d in unreal.AssetRegistryHelpers.get_asset_registry().get_dependencies(MAP, unreal.AssetRegistryDependencyOptions()) or [] if str(d).split("/")[-1] in OLD]
    if left: unreal.log_warning("引用清單還看得到 %s（同一次執行可能還沒更新，重開再查）" % left)
unreal.log("%s，失敗 %d 項" % ("完成" if not bad else "沒存檔", bad))
