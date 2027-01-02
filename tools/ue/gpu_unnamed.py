#!/usr/bin/env python3
# 顯示卡「沒有名字的」（逐格紀錄的 GPU/Unaccounted）花在哪：吃 ProfileGPU 印出來的文字，一格一格加總。
#   python3 -I tools/ue/gpu_unnamed.py 檔1.txt [檔2.txt …]
# 引擎的算法（GPUProfiler.cpp）：有掛 STAT 名字的步驟各算各的，剩下的和「等別的隊伍」都進 Unaccounted。所以這裡把有名字的整包跳過，剩下的照名字加。
# 名字後面寫「空檔」的：不是在算東西，是一包裡面、步驟和步驟之間的時間（換貼圖狀態、換指令表、別的程式插隊）。
import collections, re, sys
NAMED = '''M_Azr Azr Nanite::Readback Nanite::Streaming Nanite::EndAsync Nanite::VisBuffer Nanite::PrimeHZB NaniteBasePass GPUSceneUpdate PrePass RenderVelocities SkyAtmosphere CaptureConvolve
SingleLayerWater SLW:: BasePass RenderAnisotropyPass VirtualShadowMapMarkPages ShadowDepths ShadowProjection LightCompositionTasks RenderDeferredLighting Lights Translucency PostProcessing FXSystem HZB
BeginOcclusion ComputeLightGrid FRDGBuilder::SubmitBufferUploads SlateUI BuildRenderingCommands PostRenderOps ReflectionEnvironment Distortion LightFunctionAtlas RayTracingG VirtualTexture ScreenSpace Lumen'''.split()
OURS = ('AzrOceanWave', 'AzrEnvMix', 'AzrEnvChange', 'GenerateMips', 'CopyTexture(AzrF14')      # 01-03 以前的版本還沒掛名字
GAP = ('<root>', 'Frame', 'WorldTick', 'DrawCanvasToTarget', 'RenderGraphExecute', 'SceneRender', 'Scene', 'PostOpaqueExtensions', 'ViewFamilies')
def frames(path):
    rows = None
    for l in open(path, encoding='utf-8-sig', errors='replace'):
        if 'GPU Profile for Frame' in l or re.search(r'(Copy|Compute|Graphics) pipeline \d', l):
            if rows: yield rows
            rows = [] if 'Graphics pipeline' in l else None
        elif rows is not None and '┃' in l and ' ms' in l:
            ms = re.findall(r'([\d.]+) ms', l); c = l.rstrip().rstrip('┃').rsplit('┃', 1)
            if len(ms) >= 2: rows.append((float(ms[0]), float(ms[1]), c[-1].strip()))
    if rows: yield rows
def split(rows):
    u = collections.Counter(); named = 0.; i = 0
    while i < len(rows):
        own, all_, n = rows[i]; i += 1
        if n.startswith(tuple(NAMED)) and not n.startswith(OURS):
            named += all_; s = own; c = 1
            while i < len(rows) and s < all_ - .0006 * c ** .5 and s + rows[i][0] <= all_ + .002 + .0003 * c ** .5: s += rows[i][0]; c += 1; i += 1
            continue
        n = re.sub(r'(TextureRenderTarget2D)_\d+|^(Frame) \d+|(Slice|Index|Size)=?.*', lambda m: m[1] or m[2] or '', n); u[n[:60] + ('（空檔）' if n.startswith(GAP) else '')] += own
    return rows[0][1], named, u
R = [split(f) for p in sys.argv[1:] for f in frames(p) if f]
if not R: sys.exit('沒有讀到 Graphics pipeline 那一段')
k = len(R); T = collections.Counter()
for r in R: T.update(r[2])
tot = sum(T.values()) / k; gap = sum(v for n, v in T.items() if '空檔' in n) / k
print('%d 格：整條主隊伍 %.2f 毫秒，沒有名字的 %.2f（空檔 %.2f、真的在算的 %.2f）；有名字的加沒名字的和整條差 %.2f' % (k, sum(r[0] for r in R) / k, tot, gap, tot - gap, sum(r[0] - r[1] - sum(r[2].values()) for r in R) / k))
for n, v in T.most_common(28): print('%.3f  最小 %.3f 最大 %.3f  %s' % (v / k, min(r[2][n] for r in R), max(r[2][n] for r in R), n))
