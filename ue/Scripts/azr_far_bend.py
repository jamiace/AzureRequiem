# -*- coding: utf-8 -*-
"""遠處下彎：把 ue/Shaders/AzrFarBend.ush 接到材質。每個畫在世界裡的不透明／半透明材質都要接，名單在 ue/Config/AzrFarBend.json。說明見 ue/docs/far-bend.md
  自己用程式建的材質：wire(g, mat)；像素要用世界座標時改用 rest(g)
  匯入的材質（船、飛機、建築、特效）：wire_asset("/Game/…/M_xxx")；改完跑 audit()，漏接的會列為失敗
  單獨執行＝檢查：UnrealEditor-Cmd <uproject> -run=pythonscript -script=<這個檔> -unattended"""
import json
import os
import sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

USH = "/Project/AzrWeather/AzrFarBend.ush"
TAG = "遠處下彎"
CAM = "FarBendCamCm"
MAX_WPO_CM = 420000.0      # 和 AzrFarBendCore.h 的 kMaxWpoM 相同（tools/ue/far_bend_check.py 比對）
MEL = U.MaterialEditingLibrary
WPO = U.MaterialProperty.MP_WORLD_POSITION_OFFSET
F3 = U.CustomMaterialOutputType.CMOT_FLOAT3
REG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "Config", "AzrFarBend.json")


def _io(g):
    return [("W", g.node(U.MaterialExpressionWorldPosition, -2100)), ("Cam", g.node(U.MaterialExpressionCameraPositionWS, -2100)), ("Mpc", g.param(CAM))]


def rest(g):
    """平面的世界座標（下移之前的位置）：材質裡依高度、位置算顏色的都用這個"""
    if getattr(g, "_azr_rest", None) is None:
        g._azr_rest = g.custom(TAG + "：還原成平面座標", "return AzrFarBend_Rest(W, AzrFarBend_Cam(Cam, Mpc));", _io(g), F3, include=USH)
    return g._azr_rest


def wire(g, mat, old=None):
    """接到 World Position Offset。old＝材質原本的位移：(節點, 輸出名稱)，會加在一起"""
    code = "return AzrFarBend_WPO(W, AzrFarBend_Cam(Cam, Mpc))%s;" % (" + Old" if old else "")
    g.prop(g.custom(TAG, code, _io(g) + ([("Old", old)] if old else []), F3, include=USH), WPO)
    # 引擎用它放大 Nanite 每一小塊的剔除範圍，也把位移夾在這裡；0＝不放大，遠處的東西會被誤剔除
    mat.set_editor_property("max_world_position_offset_displacement", MAX_WPO_CM + (float(mat.get_editor_property("max_world_position_offset_displacement")) if old else 0.0))


def _root(mat):
    n = MEL.get_material_property_input_node(mat, WPO)
    return n, (isinstance(n, U.MaterialExpressionCustom) and str(n.get_editor_property("description")) == TAG)


def wire_asset(path):
    """匯入的材質（實例會找到它的母材質）。已經接過就不動"""
    import build_weather_content as bw
    m = U.EditorAssetLibrary.load_asset(path)
    if m is None:
        bw.fail("%s：找不到 %s" % (TAG, path)); return False
    mat = m.get_base_material()
    if mat.get_path_name().startswith("/Engine/"):
        bw.fail("%s：%s 的母材質是引擎內建的，不能改；換成自己的材質" % (TAG, path)); return False
    n, done = _root(mat)
    if done:
        return True
    old = (n, MEL.get_material_property_input_node_output_name(mat, WPO)) if n is not None else None
    wire(bw.Graph(mat, U.EditorAssetLibrary.load_asset(bw.MPC_PATH)), mat, old)
    for e in (MEL.recompile_material(mat) or []):
        bw.fail("%s：%s 編譯錯誤 %s" % (TAG, path, e))
    U.EditorAssetLibrary.save_loaded_asset(mat)
    return True


def audit(root="/Game"):
    """專案裡每一個會畫在世界裡的材質都要接好，不然列為失敗。傳回漏掉的清單"""
    with open(REG, encoding="utf-8") as f:
        reg = json.load(f)
    ok, bad = 0, []
    for p in U.EditorAssetLibrary.list_assets(root, recursive=True, include_folder=False):
        d = U.EditorAssetLibrary.find_asset_data(p)
        if str(d.asset_class_path.asset_name) != "Material":
            continue
        name = str(d.asset_name)
        if name in reg["sea"] or name in reg["exempt"]:
            continue
        mat = d.get_asset()
        if mat.get_editor_property("material_domain") != U.MaterialDomain.MD_SURFACE:
            continue
        if _root(mat)[1] and float(mat.get_editor_property("max_world_position_offset_displacement")) >= MAX_WPO_CM - 1.0:
            ok += 1
        else:
            bad.append(str(p))
    (U.log_error if bad else U.log)("[far_bend] 接好 %d 個，漏接 %d 個：%s" % (ok, len(bad), bad))
    return bad


if __name__ == "__main__":
    audit()
