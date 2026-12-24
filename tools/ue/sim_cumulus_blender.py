# -*- coding: utf-8 -*-
"""用 Blender 的煙霧流體模擬（Mantaflow）長一朵積雲：地面幾塊熱氣往上衝，翻滾出圓頂。
  blender.exe -b --factory-startup -P sim_cumulus_blender.py -- <輸出資料夾> <解析度> <影格數> [a|b|c]"""
import bpy, sys, os, math, random, time
out, res, end = sys.argv[sys.argv.index('--') + 1:][:3]; res, end = int(res), int(end)
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; sc.frame_start, sc.frame_end = 1, end
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 3.0)); dom = bpy.context.object; dom.scale = (8.0, 6.4, 6.4); bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
m = dom.modifiers.new('F', 'FLUID'); m.fluid_type = 'DOMAIN'; d = m.domain_settings
d.domain_type = 'GAS'; d.resolution_max = res; d.cache_directory = out; d.cache_type = 'ALL'; d.cache_frame_start, d.cache_frame_end = 1, end
d.cache_data_format = 'OPENVDB'; d.use_adaptive_domain = False; d.vorticity = 0.20; d.alpha = 0.35; d.beta = 2.6; d.use_dissolve_smoke = False
d.use_collision_border_bottom = True; d.use_noise = False; d.time_scale = 1.0
random.seed(4)
LAY = {'a': [(-.1, 0, .85, 1.9), (.75, .25, .6, 1.35), (-.95, -.25, .6, 1.2), (1.65, -.1, .5, .8), (-1.85, .15, .5, .7), (.2, -.95, .5, .85), (-.2, 1.0, .5, .8), (2.45, .1, .4, .5), (-2.6, -.1, .4, .45)],      # 一座高塔、兩側低肩
       'b': [(-1.1, .1, .75, 1.55), (.35, -.2, .7, 1.7), (1.35, .3, .55, 1.0), (-2.1, -.2, .5, .8), (2.2, -.1, .45, .6), (-.4, .9, .5, .8), (.1, -1.1, .5, .75)],      # 兩座塔一高一矮
       'c': [(-1.6, 0, .6, 1.0), (-.6, .3, .6, 1.15), (.4, -.3, .65, 1.2), (1.4, .2, .55, .95), (2.3, -.1, .45, .7), (-2.5, .1, .45, .6), (.2, .9, .5, .8)],
       'd': [(-.35, .05, .80, 1.65), (.55, .15, .78, 1.55), (-1.15, -.15, .70, 1.25), (1.35, -.05, .66, 1.10), (.10, -.75, .62, 1.15), (.05, .85, .62, 1.05), (-1.85, .05, .52, .80), (2.0, .1, .48, .70)],      # 寬肩、幾座差不多高的塔擠在一起：沒有單獨一根細脖子；兩側不放太弱的熱氣，才不會拖出細尾巴      # 低而長的一排
       'e': [(-1.3, .1, .50, .62), (-.45, -.25, .55, .72), (.45, .25, .50, .66), (1.25, -.1, .45, .55), (-2.05, -.05, .40, .42), (2.0, .2, .38, .38)],      # 小而扁：一排矮丘，不長塔
       'f': [(-.35, 0, .62, .85), (.50, .15, .50, .62), (-1.05, -.2, .42, .48), (1.15, -.15, .40, .42)],      # 小朵：一個矮圓頂帶兩肩
       'g': [(-1.9, .2, .40, .45), (-1.1, -.3, .48, .58), (-.3, .35, .42, .50), (.55, -.2, .55, .74), (1.4, .25, .46, .56), (2.2, -.1, .36, .36), (.1, -.9, .38, .42)]}      # 扁而寬、高低不齊
var = (sys.argv[sys.argv.index('--') + 4:] + ['a'])[0]; random.seed({'a': 4, 'b': 11, 'c': 23, 'd': 31, 'e': 41, 'f': 53, 'g': 67}[var] + int(__import__('os').environ.get('SEED', '0')))
# 每座塔不是一大團熱氣，是幾股大小不一的、一陣一陣往上衝：大圓頂上才會長滿大小不一的小圓頂
n = 0
for X, Y, RR, TT in LAY[var]:
    for q in range(max(4, int(17 * RR * RR / .56))):
        a, b = random.uniform(0, 6.283), RR * math.sqrt(random.random()); r = random.uniform(.14, .40) * (.7 + .5 * RR); c = 1 - .45 * b / RR
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=r, location=(X + b * math.cos(a), Y + b * math.sin(a), .22)); o = bpy.context.object; o.scale.z = .45
        f = o.modifiers.new('F', 'FLUID'); f.fluid_type = 'FLOW'; s = f.flow_settings; s.flow_type = 'SMOKE'; s.flow_behavior = 'INFLOW'; s.density = 1.0; s.temperature = TT * .85 * c * random.uniform(.6, 1.35)
        k = 1 + random.randint(0, 5); stop = int(end * random.uniform(.5, .75) * (.7 + .3 * TT / 1.9)); s.use_inflow = k == 1; s.keyframe_insert('use_inflow', frame=1)
        while k < stop:
            s.use_inflow = True; s.keyframe_insert('use_inflow', frame=k); k += random.randint(4, 9); s.use_inflow = False; s.keyframe_insert('use_inflow', frame=k); k += random.randint(2, 7)
        n += 1
print('熱氣', n, '股', flush=True)
bpy.context.view_layer.objects.active = dom; dom.select_set(True); t0 = time.time()
print('BAKE', bpy.ops.fluid.bake_all(), 'sec', round(time.time() - t0, 1), flush=True)
import glob
fs = sorted(glob.glob(os.path.join(out, 'data', '*.vdb'))); print('VDB', len(fs), fs[-1:] , flush=True)
try:
    import openvdb as vdb
except ImportError:
    import pyopenvdb as vdb
import numpy as np
for k in (int(end * .6), int(end * .75), int(end * .9)):
    f = [q for q in fs if q.endswith('%04d.vdb' % k)][0]; gs = vdb.readAllGridMetadata(f); print([g.name for g in gs])
    g = vdb.read(f, 'density'); lo, hi = g.evalActiveVoxelBoundingBox(); a = np.zeros([hi[i] - lo[i] + 1 for i in range(3)], np.float32); g.copyToArray(a, ijk=lo)
    np.save(os.path.join(out, 'dens_%03d.npy' % k), a); print('NPY', k, a.shape, float(a.max()), flush=True)
