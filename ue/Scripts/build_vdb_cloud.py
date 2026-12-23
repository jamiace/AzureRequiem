# -*- coding: utf-8 -*-
"""小樣 B：匯入 VDB → Sparse Volume Texture → 體積材質 M_AzrSvtCloud（Heterogeneous Volume 用）。
  VDB 來源：Blender 內附的 openvdb 跑 tools/ue/make_cumulus_vdb.py"""
import os, sys
import unreal
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw
U = unreal
SRC = os.environ.get("AZR_VDB", "D:/Azure_Unreal/ue_import/vdb/cumulus.vdb")
DST = bw.ROOT + "/Textures/CloudsReal"


def main():
    t = U.AssetImportTask()
    for k, v in (("filename", SRC), ("destination_path", DST), ("destination_name", "SVT_AzrCumulus"), ("automated", True), ("replace_existing", True), ("save", True), ("factory", U.SparseVolumeTextureFactory())):
        t.set_editor_property(k, v)
    U.AssetToolsHelpers.get_asset_tools().import_asset_tasks([t])
    svt = bw.EAL.load_asset(DST + "/SVT_AzrCumulus")
    bw.log("SVT = %s" % svt)
    if not svt:
        bw.fail("SVT 匯入失敗"); return
    mat = bw.load_or_create(bw.ROOT + "/Materials/M_AzrSvtCloud", U.Material, U.MaterialFactoryNew())
    M = bw.MEL
    M.delete_all_material_expressions(mat)
    for k, v in (("blend_mode", U.BlendMode.BLEND_ADDITIVE), ("material_domain", U.MaterialDomain.MD_VOLUME), ("used_with_heterogeneous_volumes", True)):
        bw.setp(mat, k, v)
    s = M.create_material_expression(mat, U.MaterialExpressionSparseVolumeTextureSampleParameter, -900, 0)
    s.set_editor_property("parameter_name", "SparseVolumeTexture")
    s.set_editor_property("sparse_volume_texture", svt)
    bw.log("SVT 輸出腳 %s" % [str(x) for x in M.get_material_expression_output_names(s)] if hasattr(M, "get_material_expression_output_names") else "")

    def scalar(n, v, y):
        e = M.create_material_expression(mat, U.MaterialExpressionScalarParameter, -900, y)
        e.set_editor_property("parameter_name", n); e.set_editor_property("default_value", v); return e

    def vec(n, v, y):
        e = M.create_material_expression(mat, U.MaterialExpressionVectorParameter, -900, y)
        e.set_editor_property("parameter_name", n); e.set_editor_property("default_value", U.LinearColor(*v)); return e
    c = M.create_material_expression(mat, U.MaterialExpressionCustom, -400, 0)
    c.set_editor_property("code", "return saturate(A.r) * K;")
    c.set_editor_property("output_type", U.CustomMaterialOutputType.CMOT_FLOAT1)
    ins = []
    for n in ("A", "K"):
        i = U.CustomInput(); i.set_editor_property("input_name", n); ins.append(i)
    c.set_editor_property("inputs", ins)
    for out in ("AttributesA", "Attributes A", ""):
        if M.connect_material_expressions(s, out, c, "A"):
            bw.log("SVT 接腳用 '%s'" % out); break
    M.connect_material_expressions(scalar("Extinction", 0.03, 250), "", c, "K")
    M.connect_material_property(c, "", U.MaterialProperty.MP_SUBSURFACE_COLOR)      # 體積材質的 Extinction
    M.connect_material_property(vec("Albedo", (0.98, 0.98, 0.98, 1), 400), "", U.MaterialProperty.MP_BASE_COLOR)
    m2 = M.create_material_expression(mat, U.MaterialExpressionMultiply, -200, 500)
    M.connect_material_expressions(c, "", m2, "A")
    M.connect_material_expressions(vec("Emissive", (0, 0, 0, 1), 600), "", m2, "B")
    M.connect_material_property(m2, "", U.MaterialProperty.MP_EMISSIVE_COLOR)
    M.recompile_material(mat)
    bw.EAL.save_loaded_asset(mat)
    bw.log("[vdb] 完成，失敗 %d 項: %s" % (len(bw.FAILS) if hasattr(bw, "FAILS") else -1, getattr(bw, "FAILS", "")))


main()
