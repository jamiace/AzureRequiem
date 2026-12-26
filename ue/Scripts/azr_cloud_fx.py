# -*- coding: utf-8 -*-
"""半透明特效被自己的雲（azr.CloudPass 1）擋掉多少：材質腳本 import 這個檔，o = azr_cloud_fx.keep(g) 拿到 0～1 的節點，乘到不透明度。
g＝build_weather_content.Graph。不要同時把 apply_cloud_fogging 關掉：引擎雲（azr.CloudPass 0）還要靠它。只能接在半透明材質的像素階段。算法見 ue/Shaders/AzrCloudFx.ush"""
import unreal as U
import build_weather_content as bw

USH = "/Project/AzrWeather/AzrCloudFx.ush"
RTS = (("RT_AzrCloudCover", U.TextureRenderTargetFormat.RTF_RGBA16F, U.LinearColor(0.0, 0.0, 0.0, 1.0)), ("RT_AzrCloudDist", U.TextureRenderTargetFormat.RTF_R32F, U.LinearColor(1.0e9, 0.0, 0.0, 0.0)),
       ("RT_AzrCloudHide", U.TextureRenderTargetFormat.RTF_R16F, U.LinearColor(0.0, 0.0, 0.0, 0.0)))      # 最後一張給海的材質：1＝海被雲完全擋住（azr.CloudPass.HideSea）


def targets():
    """遊戲執行時由導演程式改成畫面大小、每格由 AzrCloudPass.cpp 填。清成「沒有雲」"""
    out = []
    for name, fmt, clear in RTS:
        path = bw.ROOT + "/Textures/" + name
        rt = bw.EAL.load_asset(path) if bw.EAL.does_asset_exist(path) else U.AssetToolsHelpers.get_asset_tools().create_asset(name, bw.ROOT + "/Textures", U.TextureRenderTarget2D, U.TextureRenderTargetFactoryNew())
        if rt is None: raise RuntimeError("建不出 " + path)
        for k, v in (("render_target_format", fmt), ("size_x", 4), ("size_y", 4), ("clear_color", clear), ("auto_generate_mips", False)): bw.setp(rt, k, v)
        bw.EAL.save_loaded_asset(rt); out.append(rt)
    return out


def keep(g):
    ins = []
    for n, rt in zip(("Cover", "Dist"), targets()):
        e = g.node(U.MaterialExpressionTextureObject, -1900); bw.setp(e, "texture", rt); bw.setp(e, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR); ins.append((n, e))
    code = "return AzrCloudFx_Keep(GetViewportUV(Parameters), ResolvedView.ViewSizeAndInvSize.xy, length(GetTranslatedWorldPosition(Parameters) - ResolvedView.TranslatedWorldCameraOrigin) * 0.01, Cover, Dist);"
    return g.custom("雲擋掉之後剩幾成（AzrCloudFx.ush）", code, ins, U.CustomMaterialOutputType.CMOT_FLOAT1, include=USH)


if __name__ == "__main__":
    targets()
