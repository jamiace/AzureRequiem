# -*- coding: utf-8 -*-
"""第三關樓頂警示燈的材質 /Game/AzrWeather/Ground/M_S3Beacon。環境變數：AZR_S3_MESH（同 build_stage3.py，只借它的函式）"""
import os, sys
import unreal as U
os.environ["AZR_S3_STEP"] = ""
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_stage3 as s3
from build_stage3 import bw, MP, F1, F3
s3.MAT = bw.ROOT + "/Ground"; s3.ONLY = []


def beacon(g):      # 三分之二慢慢明滅（B 型，一分鐘約 30 次，每座快慢、先後不同），其他一直亮（C 型）
    r = g.node(U.MaterialExpressionPerInstanceRandom, -1900)
    e = g.custom("警示燈", "float t = frac(ResolvedView.GameTime * lerp(0.42, 0.56, frac(R * 7.3)) + R * 13.7), k = R < 0.66 ? lerp(0.06, 1.0, smoothstep(0.0, 0.18, t) * (1.0 - smoothstep(0.42, 0.72, t))) : 0.55; return float3(1.0, 0.045, 0.02) * 3.2 * k * ResolvedView.OneOverPreExposure;", [("R", r)], F3)
    g.prop(e, MP.MP_EMISSIVE_COLOR)


s3.material("M_S3Beacon", beacon, used_with_nanite=False, used_with_instanced_static_meshes=True, two_sided=True, shading_model=U.MaterialShadingModel.MSM_UNLIT)
bw.log("警示燈材質完成，失敗：%s" % getattr(bw, "FAILS", []))
