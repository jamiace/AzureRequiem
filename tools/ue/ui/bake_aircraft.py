# 出擊準備的機體預覽圖：照網頁版 src/ui/ModelPreview.ts 的鏡頭、姿勢、燈光、天空反射、ACES 色調，離線算成去背圖。
#   網頁版那個 3D 預覽本來就是不動的（機頭朝左前方 45°），所以用圖，遊戲不必多畫一個場景
#   python3 bake_aircraft.py <放 f14.glb、f22.glb、f35.glb、fa18.glb 的資料夾> <輸出資料夾>    需要 pip install bpy numpy
import json, struct, sys, math, os, re, tempfile
import bpy, numpy as np
from mathutils import Vector
SRC, OUT = sys.argv[1:3]
W, H = 1122, 789      # 網頁 1920×1080 時預覽框的大小；另出一份兩倍給 4K
lin = lambda h: np.array([((c / 255 + .055) / 1.055) ** 2.4 if c > 10 else c / 255 / 12.92 for c in ((h >> 16) & 255, (h >> 8) & 255, h & 255)])

def strip(path):      # 模型裡的動作只是展示，拿掉後就是收輪、舵面回正的樣子
    b = open(path, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); d = bytearray(b[28 + n:]); j.pop('animations', None)
    # Blender 讀不了 KTX2，會拿旁邊 512 的備用小圖，蒙皮就糊掉（F-14，1/2）：先跑 tools/ue/planes/ktx_to_png.mjs，這裡換成解出來的 PNG；沒解就停
    for t in j['textures']:
        k = (t.get('extensions') or {}).pop('KHR_texture_basisu', None)
        if not k: continue
        q = f"{path[:-4]}_{k['source']}.png"
        if not os.path.exists(q): raise SystemExit(f'少了 {q}：先跑 node tools/ue/planes/ktx_to_png.mjs <模型資料夾> <機種>')
        g = open(q, 'rb').read(); d += bytes(-len(d) % 4); j['bufferViews'].append({'buffer': 0, 'byteOffset': len(d), 'byteLength': len(g)}); d += g; j['images'].append({'mimeType': 'image/png', 'bufferView': len(j['bufferViews']) - 1}); t['source'] = len(j['images']) - 1
    for w in ('extensionsUsed', 'extensionsRequired'):
        if 'KHR_texture_basisu' in j.get(w, []): j[w].remove('KHR_texture_basisu')
    d += bytes(-len(d) % 4); j['buffers'][0]['byteLength'] = len(d); t = json.dumps(j).encode(); t += b' ' * (-len(t) % 4)
    out = tempfile.mktemp('.glb'); open(out, 'wb').write(b[:8] + struct.pack('<I', 28 + len(t) + len(d)) + struct.pack('<I', len(t)) + b'JSON' + t + struct.pack('<I', len(d)) + b'BIN\0' + d); return out

def sky():      # src/render/WorldView.ts buildSkyEnvironment
    w, h = 512, 256; top, hor, sun, bot = lin(0x2a66c8), lin(0xb9d6ee), lin(0xfff4e0), lin(0x1d5682) * .7; sd = np.array([.4, .75, .5]); sd = sd / np.linalg.norm(sd)
    lon = (.5 - (np.arange(w) + .5) / w) * 2 * math.pi; lat = ((np.arange(h) + .5) / h - .5) * math.pi; lo, la = np.meshgrid(lon, lat)      # Blender：中間是 -Y… 方向用 (x,y,z)＝(-cos·sin? ) 直接反解
    bx, by, bz = np.cos(la) * np.cos(lo - math.pi), np.cos(la) * np.sin(lo - math.pi), np.sin(la)      # Blender 的世界座標；three 的 (x,y,z)＝(bx, bz, -by)
    dx, dy, dz = bx, bz, -by; k = np.sqrt(np.maximum(dy, 0))[..., None]; c = hor * (1 - k) + top * k; q = np.clip((.02 - dy) / .14, 0, 1)[..., None]; c = c * (1 - q) + bot * q
    s = np.maximum(0, dx * sd[0] + dy * sd[1] + dz * sd[2]); return c + sun * (s ** 600 * 60 + s ** 24 * .5)[..., None]

def aces(c, e=1.05):      # three.js 的 ACESFilmicToneMapping
    I = np.array([[.59719, .35458, .04823], [.07600, .90834, .01566], [.02840, .13383, .83777]]); O = np.array([[1.60475, -.53108, -.07367], [-.10208, 1.10813, -.00605], [-.00327, -.07276, 1.07602]])
    c = (c * e / .6) @ I.T; c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .4329510) + .238081); return np.clip(c @ O.T, 0, 1)
srgb = lambda c: np.where(c < .0031308, c * 12.92, 1.055 * np.maximum(c, 1e-9) ** (1 / 2.4) - .055)

def one(key):
    bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; f = strip(f'{SRC}/{key}.glb'); bpy.ops.import_scene.gltf(filepath=f); os.remove(f)
    for m in bpy.data.materials:
        b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if m.node_tree else None
        if not b: continue
        glass = bool(re.search('glass|canopy', m.name, re.I)); own = lambda n: b.inputs[n].is_linked
        if glass:
            for n, v in (('Metallic', .85), ('Roughness', .08)):
                for l in list(b.inputs[n].links): m.node_tree.links.remove(l)
                b.inputs[n].default_value = v
        else:      # COMMON.skinRough / skinMetal / skinReflect / skinAniso
            if not own('Roughness'): b.inputs['Roughness'].default_value = .42
            if not own('Metallic'): b.inputs['Metallic'].default_value = .75
            b.inputs['Coat Weight'].default_value = .85 * .95; b.inputs['Coat Roughness'].default_value = .07; b.inputs['Anisotropic'].default_value = .35
            for l in list(b.inputs['Alpha'].links): m.node_tree.links.remove(l)
            b.inputs['Alpha'].default_value = 1
    piv = bpy.data.objects.new('pivot', None); sc.collection.objects.link(piv)
    for o in list(sc.objects):
        if o is not piv and o.parent is None: o.parent = piv
    piv.rotation_euler = (0, 0, math.pi * .75)
    cam = bpy.data.cameras.new('c'); co = bpy.data.objects.new('c', cam); sc.collection.objects.link(co); sc.camera = co; cam.sensor_fit = 'VERTICAL'; cam.angle = math.radians(32)
    co.location = (0, -28.7, 4.5); co.rotation_euler = (Vector((0, 0, -.2)) - co.location).to_track_quat('-Z', 'Y').to_euler()
    su = bpy.data.lights.new('s', 'SUN'); su.energy = 1.6 * math.pi; su.angle = .01; so = bpy.data.objects.new('s', su); sc.collection.objects.link(so); so.rotation_euler = Vector((-30, 40, -60)).to_track_quat('-Z', 'Y').to_euler()
    wd = bpy.data.worlds.new('w'); sc.world = wd; wd.use_nodes = True; nt = wd.node_tree; nt.nodes.clear(); s = sky(); im = bpy.data.images.new('sky', s.shape[1], s.shape[0], float_buffer=True); im.colorspace_settings.name = 'Linear Rec.709'
    im.pixels.foreach_set(np.concatenate([s, np.ones(s.shape[:2] + (1,))], 2).astype(np.float32).ravel()); im.pack()
    env = nt.nodes.new('ShaderNodeTexEnvironment'); env.image = im; bg = nt.nodes.new('ShaderNodeBackground'); nt.links.new(env.outputs[0], bg.inputs[0])
    # 半球光：只照漫反射，上面 dde8ff、下面 25303c，強度 .7π
    geo = nt.nodes.new('ShaderNodeNewGeometry'); sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(geo.outputs['Incoming'], sep.inputs[0]); mp = nt.nodes.new('ShaderNodeMapRange'); mp.inputs[1].default_value = 1; mp.inputs[2].default_value = -1; nt.links.new(sep.outputs[2], mp.inputs[0])
    mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; nt.links.new(mp.outputs[0], mix.inputs[0]); mix.inputs[6].default_value = (*lin(0x25303c), 1); mix.inputs[7].default_value = (*lin(0xdde8ff), 1)
    hb = nt.nodes.new('ShaderNodeBackground'); nt.links.new(mix.outputs[2], hb.inputs[0]); lp = nt.nodes.new('ShaderNodeLightPath'); mu = nt.nodes.new('ShaderNodeMath'); mu.operation = 'MULTIPLY'; mu.inputs[1].default_value = .7; nt.links.new(lp.outputs['Is Diffuse Ray'], mu.inputs[0]); nt.links.new(mu.outputs[0], hb.inputs[1])
    ad = nt.nodes.new('ShaderNodeAddShader'); nt.links.new(bg.outputs[0], ad.inputs[0]); nt.links.new(hb.outputs[0], ad.inputs[1]); ou = nt.nodes.new('ShaderNodeOutputWorld'); nt.links.new(ad.outputs[0], ou.inputs[0])
    r = sc.render; r.engine = 'CYCLES'; sc.cycles.samples = 96; sc.cycles.use_denoising = True; sc.cycles.max_bounces = 3; r.film_transparent = True; r.resolution_x, r.resolution_y, r.resolution_percentage = 2 * W, 2 * H, 100
    r.image_settings.file_format = 'OPEN_EXR'; r.image_settings.color_mode = 'RGBA'; r.filepath = tempfile.mktemp('.exr'); bpy.ops.render.render(write_still=True)
    e = bpy.data.images.load(r.filepath); p = np.empty(2 * W * 2 * H * 4, np.float32); e.pixels.foreach_get(p); os.remove(r.filepath); p = p.reshape(2 * H, 2 * W, 4)[::-1].astype(np.float64)
    from PIL import Image
    def save(q, n): a = q[..., 3:]; c = srgb(aces(np.where(a > 1e-4, q[..., :3] / np.maximum(a, 1e-4), 0))); Image.fromarray((np.clip(np.concatenate([c, a], 2), 0, 1) * 255 + .5).astype(np.uint8)).save(f'{OUT}/{n}.png', optimize=True)
    save(p, f'plane_{key}_4k'); save(p.reshape(H, 2, W, 2, 4).mean((1, 3)), f'plane_{key}')
for k in (sys.argv[3:] or ['fa18', 'f22', 'f35', 'f14']): one(k)
