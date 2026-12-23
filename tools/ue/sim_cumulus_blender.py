# -*- coding: utf-8 -*-
"""用 Blender 的煙霧流體模擬（Mantaflow）長一朵積雲：地面幾塊熱氣往上衝，翻滾出圓頂。
  blender.exe -b --factory-startup -P sim_cumulus_blender.py -- <輸出資料夾> <解析度> <影格數> [a|b|c]"""
import bpy, sys, os, math, random, time
out, res, end = sys.argv[sys.argv.index('--') + 1:][:3]; res, end = int(res), int(end)
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; sc.frame_start, sc.frame_end = 1, end
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 3.0)); dom = bpy.context.object; dom.scale = (8.0, 6.4, 6.4); bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
m = dom.modifiers.new('F', 'FLUID'); m.fluid_type = 'DOMAIN'; d = m.domain_settings
d.domain_type = 'GAS'; d.resolution_max = res; d.cache_directory = out; d.cache_type = 'ALL'; d.cache_frame_start, d.cache_frame_end = 1, end
d.cache_data_format = 'OPENVDB'; d.use_adaptive_domain = False; d.vorticity = 0.12; d.alpha = 0.35; d.beta = 2.6; d.use_dissolve_smoke = False
d.use_collision_border_bottom = True; d.use_noise = False; d.time_scale = 1.0
random.seed(4)
LAY = {'a': [(-.1, 0, .85, 1.9), (.75, .25, .6, 1.35), (-.95, -.25, .6, 1.2), (1.65, -.1, .5, .8), (-1.85, .15, .5, .7), (.2, -.95, .5, .85), (-.2, 1.0, .5, .8), (2.45, .1, .4, .5), (-2.6, -.1, .4, .45)],      # 一座高塔、兩側低肩
       'b': [(-1.1, .1, .75, 1.55), (.35, -.2, .7, 1.7), (1.35, .3, .55, 1.0), (-2.1, -.2, .5, .8), (2.2, -.1, .45, .6), (-.4, .9, .5, .8), (.1, -1.1, .5, .75)],      # 兩座塔一高一矮
       'c': [(-1.6, 0, .6, 1.0), (-.6, .3, .6, 1.15), (.4, -.3, .65, 1.2), (1.4, .2, .55, .95), (2.3, -.1, .45, .7), (-2.5, .1, .45, .6), (.2, .9, .5, .8)]}      # 低而長的一排
var = (sys.argv[sys.argv.index('--') + 4:] + ['a'])[0]; random.seed({'a': 4, 'b': 11, 'c': 23}[var])
for i, (x, y, r, t) in enumerate(LAY[var]):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=r, location=(x, y, .25)); o = bpy.context.object; o.scale.z = .3
    tx = bpy.data.textures.new('n%d' % i, 'CLOUDS'); tx.noise_scale = .35; dm = o.modifiers.new('D', 'DISPLACE'); dm.texture = tx; dm.strength = .3
    f = o.modifiers.new('F', 'FLUID'); f.fluid_type = 'FLOW'; s = f.flow_settings; s.flow_type = 'SMOKE'; s.flow_behavior = 'INFLOW'; s.density = 1.0; s.temperature = t
    s.use_inflow = True; s.keyframe_insert('use_inflow', frame=1); s.use_inflow = False; s.keyframe_insert('use_inflow', frame=int(end * (.75 if i == 0 else .6 if i < 3 else .5)))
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
