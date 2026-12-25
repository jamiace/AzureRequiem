# 雲端 SM5 沒有 Nanite：立體島改成完整三角形的替代網格
import os, unreal as U
m=U.load_asset("/Game/AzrWeather/Ground/Rock/SM_AzrRock_00")
n=m.get_editor_property("nanite_settings")
n.set_editor_property("fallback_target",U.NaniteFallbackTarget.PERCENT_TRIANGLES); n.set_editor_property("fallback_percent_triangles",float(os.environ.get("AZR_ROCK_FB","1.0"))); n.set_editor_property("fallback_relative_error",0.0)
m.set_editor_property("nanite_settings",n); U.EditorAssetLibrary.save_loaded_asset(m,False)
U.log("[rockfb] 三角形 %d"%m.get_num_triangles(0))
