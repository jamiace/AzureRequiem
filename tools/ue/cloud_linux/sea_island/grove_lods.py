# -*- coding: utf-8 -*-
"""雲端 SM5 沒有 Nanite：島上 26 萬叢樹改用手機版那三層遠看網格（tools/ue/mobile/make_grove_lods.py 的輸出，AZR_GROVE_LOD_DIR），不然每叢都畫滿，CPU 一格要近半分鐘。
只改這份專案複本的 Content。UnrealEditor-Cmd <uproject> -run=pythonscript -script=<這個檔>"""
import json, os
import unreal as U
D = os.environ["AZR_GROVE_LOD_DIR"]; TMP = "/Game/AzrWeather/Meshes/LodTmp"; EAL = U.EditorAssetLibrary; bad = []
SM = U.get_editor_subsystem(U.StaticMeshEditorSubsystem) or U.new_object(U.StaticMeshEditorSubsystem)      # commandlet 裡沒有現成的實例
with open(D + "/grove_lods.json") as f: want = json.load(f)
for k in "ABCDE":
    n = "SM_AzrGrove_" + k; a = EAL.load_asset("/Game/AzrWeather/Meshes/" + n)
    s = SM.get_nanite_settings(a); s.set_editor_property("enabled", False); SM.set_nanite_settings(a, s, True)
    for i in (1, 2, 3):
        t = U.AssetImportTask(); src = "%s_L%d" % (n, i)
        for p, v in (("filename", "%s/%s.obj" % (D, src)), ("destination_path", TMP), ("destination_name", src), ("automated", True), ("replace_existing", True), ("save", False)): t.set_editor_property(p, v)
        U.AssetToolsHelpers.get_asset_tools().import_asset_tasks([t]); m = EAL.load_asset(TMP + "/" + src)
        if not isinstance(m, U.StaticMesh) or SM.set_lod_from_static_mesh(a, i, m, 0, True) != i: bad.append("%s 第 %d 層放不進去" % (n, i)); break
    if not SM.set_lod_screen_sizes(a, [1.0, 0.12, 0.045, 0.015]): bad.append("%s 換層大小設不進去" % n)      # 和手機版同一組
    got = [a.get_num_triangles(i) for i in range(a.get_num_lods())]; U.log("[grove_lods] %s：%s" % (n, got))
    if got != want[k]: bad.append("%s 各層三角形 %s，應該是 %s" % (n, got, want[k]))
    EAL.save_loaded_asset(a, False)
for b in bad: U.log_error("[grove_lods]【失敗】" + b)
U.log("[grove_lods] 完成，失敗 %d 項" % len(bad))
