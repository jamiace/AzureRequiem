"""
Measure jet-nozzle exit radii of the game's aircraft models (assets/models/*.glb).
Run:  blender -b --factory-startup --python tools/blender/afterburner/measure_nozzles.py -- <worktree root>
Prints, for each engine anchor in models.json, the nozzle rim radius found near the anchor.
Game axes: +X right, +Y up, nose -Z.  glTF import maps game (x, y, z) -> Blender (x, -z, y).
"""
import bpy, sys, json, os, math
import numpy as np

root = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.getcwd()
meta = json.load(open(os.path.join(root, 'assets/models/models.json'), encoding='utf-8'))
extra = {'uav': [[-1.4, 0.2, 3.3], [1.4, 0.2, 3.3]], 'sf37': [[0, 0.3, 7.6]]}
keys = list(meta.keys()) + list(extra.keys())
out = {}
for key in keys:
    path = os.path.join(root, 'assets/models', key + '.glb')
    if not os.path.exists(path):
        continue
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    pts = []
    dg = bpy.context.evaluated_depsgraph_get()
    for ob in bpy.context.scene.objects:
        if ob.type != 'MESH' or not ob.visible_get():
            continue
        if any(s in (m.name.lower() if m else '') for m in ob.data.materials for s in ('plume', 'flame', 'exhaust', 'afterburn')):
            continue
        me = ob.evaluated_get(dg).to_mesh()
        co = np.empty(len(me.vertices) * 3, dtype=np.float64); me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3)
        M = np.array(ob.matrix_world)
        w = co @ M[:3, :3].T + M[:3, 3]
        pts.append(w)
        ob.evaluated_get(dg).to_mesh_clear()
    P = np.concatenate(pts)
    G = np.stack([P[:, 0], P[:, 2], -P[:, 1]], 1)          # Blender -> game coords
    span = G[:, 0].max() - G[:, 0].min(); length = G[:, 2].max() - G[:, 2].min()
    engines = meta[key]['engines'] if key in meta else extra[key]
    res = []
    for e in engines:
        e = np.array(e, dtype=np.float64)
        d = G - e
        rad = np.hypot(d[:, 0], d[:, 1])
        # 只看這具引擎這一側的點（雙發：不要量到另一具）
        mask = (np.abs(d[:, 2]) < 0.45) & (rad < 1.1)
        if len(engines) > 1:
            mask &= np.sign(G[:, 0]) == np.sign(e[0])
        sel = rad[mask]
        zz = d[mask, 2]
        # 噴口最後端的那一圈：取 z 最大的 25% 頂點
        if len(sel) == 0:
            res.append({'anchor': e.tolist(), 'n': 0}); continue
        zcut = np.quantile(zz, 0.75)
        rim = sel[zz >= zcut]
        res.append({'anchor': e.tolist(), 'n': int(mask.sum()), 'zmax': float(zz.max()),
                    'r50': float(np.median(rim)), 'r90': float(np.quantile(rim, 0.9)), 'rmax': float(rim.max()),
                    'hist': np.histogram(sel, bins=11, range=(0, 1.1))[0].tolist()})
    out[key] = {'span': float(span), 'length': float(length), 'engines': res}
    print('NOZ', key, json.dumps(out[key]))
json.dump(out, open(os.path.join(root, 'tools/blender/afterburner/nozzle_measure.json'), 'w'), indent=1)
