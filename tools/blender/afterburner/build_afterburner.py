"""
Azure Requiem 後燃器尾焰素材（Blender 5.3，背景模式）

  "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe" -b --factory-startup \
      --python tools/blender/afterburner/build_afterburner.py -- <worktree 根目錄> [--no-preview] [--no-maps]

做法（選 (b)：網格＋程序化雜訊烘成貼圖）：
  尾焰在 Blender 裡是一團「只發光、不吸光」的體積（Cycles 體積著色器，物件座標上的程序化欄位）：
    核心（藍白、細長的錐）、外焰（橘黃、先是一圈環狀的混合層，往後填滿並擴散）、一格激波鑽石（菱形＋馬赫盤）、
    沿軸可無縫重複的亂流雜訊。
  從側面、正後方用正交鏡頭把每個欄位單獨算一次＝體積沿視線的積分（遊戲裡的看板看到的就是這個積分），
  再把各欄位放進貼圖的 R、G、B 通道，遊戲的著色器自己上色、捲動雜訊、依推力與高度排激波鑽石。
  不用 Mantaflow：後燃器是一道高速、軸對稱、有激波結構的噴流，不是一團翻滾的火；
  流體模擬烘出的逐格動畫在小解析度下是一坨一坨的煙火，激波鑽石也無法隨推力、高度連續變化。

輸出
  assets/fx/afterburner_side.webp   512×128  R=核心 G=外焰 B=0（側視積分，u=沿軸 0→1、v=橫向 -2.5R→+2.5R）
  assets/fx/afterburner_noise.webp  256×128  R、G=兩組沿軸可無縫重複的亂流 B=一格激波鑽石（u 可重複）
  assets/fx/afterburner_rear.webp   128×128  R=核心 G=外焰 B=雜訊（從正後方看的積分，範圍 ±2.5R）
  src/render/afterburnerMesh.ts     看板網格（沿軸的長條＋正後方的圓盤＋機尾光暈＋正後方的多層圓盤），含 UV 與 part 屬性
  tools/blender/afterburner/afterburner.blend   原始檔（體積、材質、鏡頭、網格）
  tools/blender/afterburner/preview/*.png       素材預覽（側面、正後方、後方斜角 × 兩種推力）
長度單位：噴口半徑 R = 1；尾焰長 L = 20（遊戲裡依推力伸縮）。
"""
import bpy, sys, os, math, subprocess
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
ROOT = argv[0] if argv and not argv[0].startswith('--') else os.getcwd()
DO_PREVIEW = '--no-preview' not in argv
DO_MAPS = '--no-maps' not in argv
MESH_ONLY = '--mesh-only' in argv          # 46.87：只重新匯出看板網格（不烘貼圖、不做預覽、不覆寫 .blend）
if MESH_ONLY: DO_PREVIEW = DO_MAPS = False
HERE = os.path.join(ROOT, 'tools', 'blender', 'afterburner')
TMP = os.path.join(HERE, '_tmp')
os.makedirs(TMP, exist_ok=True)
os.makedirs(os.path.join(HERE, 'preview'), exist_ok=True)

L = 20.0      # 尾焰長度（噴口半徑 = 1）
W = 2.5       # 貼圖橫向範圍 ±W

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 0
scene.cycles.volume_bounces = 0
scene.cycles.volume_step_rate = 0.25
scene.cycles.volume_max_steps = 2048
scene.render.film_transparent = False
world = bpy.data.worlds.new('World'); scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0, 0, 0, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.0


# ---------------------------------------------------------------- 節點運算式小工具
class Ex:
    """包一個節點輸出（或常數），用 Python 運算子組節點樹"""
    def __init__(self, nt, sock): self.nt, self.s = nt, sock
    def _m(self, op, a, b=None, c=None):
        n = self.nt.nodes.new('ShaderNodeMath'); n.operation = op
        for i, v in enumerate((a, b, c)):
            if v is None: continue
            if isinstance(v, Ex): self.nt.links.new(v.s, n.inputs[i])
            else: n.inputs[i].default_value = float(v)
        return Ex(self.nt, n.outputs[0])
    def __add__(s, o): return s._m('ADD', s, o)
    __radd__ = __add__
    def __sub__(s, o): return s._m('SUBTRACT', s, o)
    def __rsub__(s, o): return s._m('SUBTRACT', o, s)
    def __mul__(s, o): return s._m('MULTIPLY', s, o)
    __rmul__ = __mul__
    def __truediv__(s, o): return s._m('DIVIDE', s, o)
    def __neg__(s): return s._m('MULTIPLY', s, -1.0)
    def __pow__(s, o): return s._m('POWER', s, o)
    def exp(s): return s._m('EXPONENT', s)
    def abs(s): return s._m('ABSOLUTE', s)
    def sqrt(s): return s._m('SQRT', s)
    def cos(s): return s._m('COSINE', s)
    def sin(s): return s._m('SINE', s)
    def max(s, o): return s._m('MAXIMUM', s, o)
    def min(s, o): return s._m('MINIMUM', s, o)
    def clamp(s, lo=0.0, hi=1.0): return s.max(lo).min(hi)
    def smooth(s, e0, e1):
        x = ((s - e0) / (e1 - e0)).clamp()
        return x * x * (3.0 - x * 2.0)


def new_volume_material(name):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes): nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(tc.outputs['Object'], sep.inputs[0])
    x, y, z = (Ex(nt, sep.outputs[i]) for i in range(3))
    return m, nt, out, x, y, z


def emit_volume(nt, out, strength, color=(1, 1, 1)):
    em = nt.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (*color, 1)
    if isinstance(strength, Ex): nt.links.new(strength.s, em.inputs['Strength'])
    else: em.inputs['Strength'].default_value = strength
    nt.links.new(em.outputs[0], out.inputs['Volume'])
    return em


def noise4(nt, vec_xyz, w, scale, detail=4.0, rough=0.55, seed_w=0.0):
    """4D 雜訊（Blender Noise Texture），vec_xyz = 三個 Ex"""
    comb = nt.nodes.new('ShaderNodeCombineXYZ')
    for i, e in enumerate(vec_xyz): nt.links.new(e.s, comb.inputs[i])
    n = nt.nodes.new('ShaderNodeTexNoise'); n.noise_dimensions = '4D'
    nt.links.new(comb.outputs[0], n.inputs['Vector'])
    nt.links.new((w + seed_w).s, n.inputs['W'])
    n.inputs['Scale'].default_value = scale; n.inputs['Detail'].default_value = detail; n.inputs['Roughness'].default_value = rough
    return Ex(nt, n.outputs['Fac'])


# ---------------------------------------------------------------- 欄位（物件座標：x = 沿軸 0→L，r = 離軸距離）
def field_core(x, y, z):
    t = x / L
    r = (y * y + z * z).sqrt()
    rc = (0.62 - t * 1.05).max(0.06)                                   # 核心：噴口處約 0.6R，往後收細成針
    ax = (1.0 - t.smooth(0.0, 0.46)) * t.smooth(-0.02, 0.012)          # 長約 0.45L
    return ((r / rc) ** 2.0 * -2.2).exp() * ax * 1.6


def field_mantle(x, y, z):
    t = x / L
    r = (y * y + z * z).sqrt()
    rm = (t.max(0.0) ** 0.62) * 0.95 + 0.92                            # 外焰半徑：噴口 0.92R → 尾端約 1.9R
    ring = (((r - rm * 0.74) / (rm * 0.3)) ** 2.0 * -1.0).exp()         # 剛出噴口：環狀的混合層（中心是核心）
    fill = ((r / rm) ** 2.0 * -1.7).exp()                              # 往後混合層填滿成一團
    k = t.smooth(0.05, 0.42)
    prof = ring * (1.0 - k) + fill * k
    ax = t.smooth(-0.01, 0.03) * ((1.0 - t).clamp() ** 1.35) * (1.0 - t.smooth(0.82, 1.0))
    return prof * ax


def field_diamond(x, y, z):
    """一格激波鑽石，x 0→L 代表一格（遊戲裡依推力、高度排間距）"""
    c = x / L
    r = (y * y + z * z).sqrt()
    d = (c - 0.5).abs() / 0.42 + r / 0.88                              # 菱形（兩個相對的錐）
    rh = (1.0 - d).clamp() ** 0.55
    disk = (((c - 0.5) / 0.09) ** 2.0 * -1.0).exp() * ((r / 0.62) ** 2.0 * -1.0).exp()   # 馬赫盤：中央一片亮盤
    return rh * 1.0 + disk * 0.7


def field_noise(x, y, z, seed, k_axial, scale):
    """沿軸可無縫重複的亂流：沿軸座標包成圓（cos、sin），橫向用 y、z。k_axial 小 → 沿軸拉長的條紋"""
    a = x / L * (2 * math.pi)
    return noise4(y.nt, (a.cos() * k_axial, a.sin() * k_axial, y * 1.0), z * 1.0, scale, 5.0, 0.6, seed)


# ---------------------------------------------------------------- 體積物件與鏡頭
def make_domain(name, x0, x1, w):
    bpy.ops.mesh.primitive_cube_add(size=1)
    ob = bpy.context.active_object; ob.name = name
    me = ob.data
    for v in me.vertices:
        v.co.x = x0 if v.co.x < 0 else x1
        v.co.y = -w if v.co.y < 0 else w
        v.co.z = -w if v.co.z < 0 else w
    return ob


def ortho_cam(name, loc, rot, scale, res):
    cd = bpy.data.cameras.new(name); cd.type = 'ORTHO'; cd.ortho_scale = scale; cd.clip_start = 0.01; cd.clip_end = 500
    ob = bpy.data.objects.new(name, cd); scene.collection.objects.link(ob)
    ob.location = loc; ob.rotation_euler = rot
    return ob


def render_to(cam, res, path, samples):
    scene.camera = cam
    scene.render.resolution_x, scene.render.resolution_y = res
    # 寬 256 的圖也要涵蓋同樣的 L × 2W（像素是 2:1 的長方形），和 512 寬的側視圖縱向對齊
    scene.render.pixel_aspect_x = (L / res[0]) / (2 * W / res[1]) if cam.name.startswith('cam_side') else 1.0
    scene.render.pixel_aspect_y = 1.0
    scene.render.resolution_percentage = 100
    scene.cycles.samples = samples
    scene.render.image_settings.file_format = 'OPEN_EXR'
    scene.render.image_settings.color_depth = '32'
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    a = np.array(img.pixels[:], dtype=np.float32).reshape(res[1], res[0], 4)
    bpy.data.images.remove(img)
    return a[::-1, :, 0]            # 上下翻成影像順序，取 R（白色發光）


def to8(a, gamma=1.0):
    a = np.clip(a, 0, None)
    hi = np.quantile(a, 0.999)
    a = np.clip(a / max(hi, 1e-6), 0, 1) ** gamma
    return np.round(a * 255).astype(np.uint8)


def save_rgb(path, r, g, b):
    """用 Blender 先存 PNG，再用系統的 Python（PIL）轉成無損 webp（通道裝的是資料，不能有色度抽樣）"""
    h, w = r.shape
    rgba = np.stack([r, g, b, np.full_like(r, 255)], -1).astype(np.float32) / 255.0
    img = bpy.data.images.new('pack', w, h, alpha=False)
    img.colorspace_settings.name = 'Non-Color'
    img.pixels[:] = rgba[::-1].ravel()
    png = os.path.join(TMP, os.path.basename(path).replace('.webp', '.png'))
    img.filepath_raw = png; img.file_format = 'PNG'; img.save()
    bpy.data.images.remove(img)
    subprocess.run(['python', '-I', '-c',
                    'import sys;from PIL import Image;Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2],"WEBP",lossless=True,quality=100,method=6)',
                    png, path], check=True)
    print('WROTE', path, os.path.getsize(path))


fields = {}
coll_maps = bpy.data.collections.new('maps'); scene.collection.children.link(coll_maps)


def field_object(name, fn, x0=0.0, x1=L, w=W):
    m, nt, out, x, y, z = new_volume_material('vol_' + name)
    emit_volume(nt, out, fn(x, y, z))
    ob = make_domain('dom_' + name, x0, x1, w)
    ob.data.materials.append(m)
    for c in ob.users_collection: c.objects.unlink(ob)
    coll_maps.objects.link(ob)
    ob.hide_render = True
    fields[name] = ob
    return ob


field_object('core', field_core)
field_object('mantle', field_mantle)
field_object('diamond', field_diamond)


def noise_plane(name, seed, k_axial, f_cross, rear=False):
    """沿軸可無縫重複的亂流（平面上的程序化雜訊，直接烘成貼圖，沒有體積積分的顆粒）。
       側視：u 包成圓（cos、sin）＝ 左右可無縫接；k_axial 小、f_cross 大 → 沿軸拉長的條紋。
       正後方：角度包成圓、半徑方向當第三軸 → 從噴口往外放射的條紋"""
    m = bpy.data.materials.new('noise_' + name); m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes): nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(tc.outputs['Object'], sep.inputs[0])
    x, y, z = (Ex(nt, sep.outputs[i]) for i in range(3))
    if rear:
        a = y._m('ARCTAN2', y, x); r = (x * x + y * y).sqrt()      # 平面自己的座標（平面轉到 YZ 面上，物件座標仍是 x、y）
        val = noise4(nt, (a.cos() * k_axial, a.sin() * k_axial, r * f_cross), Ex(nt, sep.outputs[0]) * 0.0, 1.0, 6.0, 0.6, seed)
    else:
        a = x / L * (2 * math.pi)
        val = noise4(nt, (a.cos() * k_axial, a.sin() * k_axial, y * f_cross), z * 0.0, 1.0, 6.0, 0.6, seed)
    em = nt.nodes.new('ShaderNodeEmission'); nt.links.new(val.s, em.inputs['Strength'])
    nt.links.new(em.outputs[0], out.inputs['Surface'])
    if rear:
        bpy.ops.mesh.primitive_plane_add(size=2 * W * 1.02, location=(L + 5, 0, 0), rotation=(0, math.pi / 2, 0))
    else:
        bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, 0))
        ob = bpy.context.active_object
        for v in ob.data.vertices:
            v.co.x = -1.0 if v.co.x < 0 else L + 1.0      # 比畫面寬一點：邊上的像素不會混到背景（雜訊本身沿軸是週期的）
            v.co.y = -W * 1.1 if v.co.y < 0 else W * 1.1
    ob = bpy.context.active_object; ob.name = 'plane_' + name
    ob.data.materials.append(m)
    for c in ob.users_collection: c.objects.unlink(ob)
    coll_maps.objects.link(ob)
    ob.hide_render = True
    fields[name] = ob


noise_plane('noise1', 0.0, 0.7, 2.0)
noise_plane('noise2', 7.3, 1.4, 3.5)
noise_plane('noiseR', 3.1, 2.4, 1.1, rear=True)

# 側視：鏡頭在 +Z 往下看，畫面橫向 = x（沿軸），縱向 = y
cam_side = ortho_cam('cam_side', (L / 2, 0, 40), (0, 0, 0), L, (512, 128))
# 一格激波鑽石、雜訊：256 寬
cam_side256 = ortho_cam('cam_side256', (L / 2, 0, 40), (0, 0, 0), L, (256, 128))
# 正後方：鏡頭在 x 很遠處往 -x 看
cam_rear = ortho_cam('cam_rear', (L + 30, 0, 0), (math.pi / 2, 0, math.pi / 2), 2 * W, (128, 128))


def render_field(name, cam, res, samples=24):
    for k, ob in fields.items(): ob.hide_render = (k != name)
    return render_to(cam, res, os.path.join(TMP, f'{name}_{cam.name}.exr'), samples)


if DO_MAPS:
    core = render_field('core', cam_side, (512, 128), 256)
    mant = render_field('mantle', cam_side, (512, 128), 256)
    # 核心和外焰一起正規化（保留彼此的強弱），再各自做一點 gamma
    c8 = to8(core, 0.85); m8 = to8(mant, 0.9)      # 各自正規化：強弱比例由遊戲的著色器依推力決定
    # 邊緣保證為 0（看板的四邊不會露出直線）：橫向兩邊、尾端
    for a in (c8, m8):
        a[:2, :] = 0; a[-2:, :] = 0; a[:, -2:] = 0
    save_rgb(os.path.join(ROOT, 'assets/fx/afterburner_side.webp'), c8, m8, np.zeros_like(c8))

    n1 = render_field('noise1', cam_side256, (256, 128), 16)
    n2 = render_field('noise2', cam_side256, (256, 128), 16)
    dia = render_field('diamond', cam_side256, (256, 128), 256)

    def norm_noise(a):      # 積分後對比變低：拉回 0～1（中位數 0.5）
        a = a - np.median(a); s = np.quantile(np.abs(a), 0.98)
        return np.round(np.clip(0.5 + 0.5 * a / max(s, 1e-6), 0, 1) * 255).astype(np.uint8)
    d8 = to8(dia, 0.9); d8[:2, :] = 0; d8[-2:, :] = 0
    save_rgb(os.path.join(ROOT, 'assets/fx/afterburner_noise.webp'), norm_noise(n1), norm_noise(n2), d8)

    rc = render_field('core', cam_rear, (128, 128), 256)
    rm = render_field('mantle', cam_rear, (128, 128), 256)
    rn = render_field('noiseR', cam_rear, (128, 128), 16)
    rc8 = to8(rc, 0.8); rm8 = to8(rm, 0.9)
    yy, xx = np.mgrid[0:128, 0:128]; rr = np.hypot(xx - 63.5, yy - 63.5) / 63.5
    edge = np.clip((1.0 - rr) / 0.08, 0, 1)                    # 圓盤外緣淡到 0
    rc8 = (rc8 * edge).astype(np.uint8); rm8 = (rm8 * edge).astype(np.uint8)
    save_rgb(os.path.join(ROOT, 'assets/fx/afterburner_rear.webp'), rc8, rm8, norm_noise(rn))


# ---------------------------------------------------------------- 看板網格（匯出給遊戲）
REAR_RINGS = 5      # 【提案】正後方的激波鑽石環層數（全後燃器、海平面約 5 格鑽石；更多格已淡到看不見）


def build_billboard_mesh():
    """part 0：沿軸的長條（x = 橫向 -1→1、z = 沿軸 0→1），在頂點著色器裡繞著軸轉向鏡頭
       part 1：正後方的圓盤（四邊形，著色器裡面向鏡頭）；part 2：機尾光暈（四邊形）"""
    SEG = 16
    verts, uvs, parts, faces = [], [], [], []
    for i in range(SEG + 1):
        t = i / SEG
        t = t ** 1.35                                   # 靠近噴口的分段比較密（激波鑽石在前段）
        for s in (-1.0, 1.0):
            verts.append((s, 0.0, t)); uvs.append((t, (s + 1) / 2)); parts.append(0)
    for i in range(SEG):
        a = i * 2; faces.append((a, a + 1, a + 3, a + 2))
    for p in (1, 2):
        b = len(verts)
        for (qx, qy) in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            verts.append((qx, qy, 0.0)); uvs.append(((qx + 1) / 2, (qy + 1) / 2)); parts.append(p)
        faces.append((b, b + 1, b + 2, b + 3))
    # 46.87：正後方的多層圓盤（part 1，z = 層號；接在最後面，原本的長條、圓盤、光暈頂點編號不變）
    #   層 1 = 噴口內部（火焰穩定器、渦輪輪廓）；層 2～2+REAR_RINGS-1 = 激波鑽石環（第 0、1、2… 格的馬赫盤）。
    #   位置、半徑、朝向都在遊戲的頂點著色器裡依推力、高度排（Afterburner.ts）。
    for lay in range(1, 2 + REAR_RINGS):
        b = len(verts)
        for (qx, qy) in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            verts.append((qx, qy, float(lay))); uvs.append(((qx + 1) / 2, (qy + 1) / 2)); parts.append(1)
        faces.append((b, b + 1, b + 2, b + 3))
    me = bpy.data.meshes.new('afterburner_billboard')
    me.from_pydata(verts, [], faces)
    uvl = me.uv_layers.new(name='UVMap')
    for poly in me.polygons:
        for li in poly.loop_indices:
            uvl.data[li].uv = uvs[me.loops[li].vertex_index]
    at = me.attributes.new('part', 'FLOAT', 'POINT')
    at.data.foreach_set('value', [float(p) for p in parts])
    ob = bpy.data.objects.new('afterburner_billboard', me); scene.collection.objects.link(ob)
    ob.hide_render = True
    return ob


bb = build_billboard_mesh()


def export_mesh_ts(ob, path):
    me = ob.data
    me.calc_loop_triangles()
    pos, uv, part = [], [], []
    vuv = {}
    for poly in me.polygons:
        for li in poly.loop_indices:
            vuv[me.loops[li].vertex_index] = tuple(me.uv_layers['UVMap'].data[li].uv)
    pa = me.attributes['part'].data
    for v in me.vertices:
        pos += [round(c, 5) for c in v.co]; uv += [round(c, 5) for c in vuv[v.index]]; part.append(int(pa[v.index].value))
    idx = []
    for tri in me.loop_triangles: idx += list(tri.vertices)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write('// 自動產生：tools/blender/afterburner/build_afterburner.py（Blender 的 afterburner_billboard 網格）。不要手改。\n')
        f.write('// part 0 = 沿軸長條（x 橫向 -1→1、z 沿軸 0→1）；1 = 正後方圓盤（z = 層號：0 烘焙圓盤、1 噴口內部、2 起激波鑽石環）；2 = 機尾光暈。\n')
        f.write(f'export const AB_POS = new Float32Array({pos});\n')
        f.write(f'export const AB_UV = new Float32Array({uv});\n')
        f.write(f'export const AB_PART = new Float32Array({part});\n')
        f.write(f'export const AB_INDEX = new Uint16Array({idx});\n')
    print('WROTE', path)


export_mesh_ts(bb, os.path.join(ROOT, 'src/render/afterburnerMesh.ts'))
if MESH_ONLY:
    print('DONE (mesh only)'); sys.exit(0)


# ---------------------------------------------------------------- 預覽（素材本身的樣子，不是遊戲截圖）
def preview_material(name, ab, dia_spacing, dia_count, length_k):
    """和遊戲著色器同樣的組法：核心藍白、外焰橘黃往外淡出、激波鑽石、沿軸的亂流"""
    m, nt, out, x, y, z = new_volume_material(name)
    xs = x / length_k                       # 推力小 → 焰體短：沿軸座標拉伸
    core = field_core(xs, y, z)
    mant = field_mantle(xs, y, z)
    # 激波鑽石：一格長 dia_spacing（噴口半徑單位），漸弱
    c = x / dia_spacing
    cf = c._m('FRACT', c)
    fl = c._m('FLOOR', c)
    dia = field_diamond(cf * L, y, z) * ((fl * (-1.0 / dia_count)).exp()) * (1.0 - (c / (dia_count + 1.5)).clamp())
    turb = field_noise(x, y, z, 1.7, 0.3, 1.3)
    turb = ((turb - 0.5) * 4.0 + 1.0).max(0.0)
    t = xs / L
    # 顏色：核心藍白；外焰沿軸由黃轉橘再轉暗紅；鑽石白中帶黃
    col_core = (0.38, 0.58, 1.0); col_dia = (1.0, 0.92, 0.75)
    e_core = emit_volume(nt, out, core * (0.9 * ab + 0.08) * 3.2, col_core)
    # 外焰的顏色沿軸漸變：用 ColorRamp
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    nt.links.new(t.clamp().s, ramp.inputs['Fac'])
    els = ramp.color_ramp.elements
    els[0].position = 0.0; els[0].color = (1.0, 0.7, 0.25, 1)
    els[1].position = 1.0; els[1].color = (0.55, 0.08, 0.02, 1)
    e2 = els.new(0.3); e2.color = (1.0, 0.4, 0.08, 1)
    em_m = nt.nodes.new('ShaderNodeEmission'); nt.links.new(ramp.outputs['Color'], em_m.inputs['Color'])
    nt.links.new((mant * turb * (ab * 2.2 + 0.05) * 0.4).s, em_m.inputs['Strength'])
    em_d = nt.nodes.new('ShaderNodeEmission'); em_d.inputs['Color'].default_value = (*col_dia, 1)
    nt.links.new((dia * ab * 3.5).s, em_d.inputs['Strength'])
    a1 = nt.nodes.new('ShaderNodeAddShader'); nt.links.new(e_core.outputs[0], a1.inputs[0]); nt.links.new(em_m.outputs[0], a1.inputs[1])
    a2 = nt.nodes.new('ShaderNodeAddShader'); nt.links.new(a1.outputs[0], a2.inputs[0]); nt.links.new(em_d.outputs[0], a2.inputs[1])
    nt.links.new(a2.outputs[0], out.inputs['Volume'])
    return m


if DO_PREVIEW:
    coll_prev = bpy.data.collections.new('preview'); scene.collection.children.link(coll_prev)
    for ob in fields.values(): ob.hide_render = True
    # 噴嘴（參考用）：深色管子＋內壁微亮
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=1.08, depth=2.2, location=(-1.1, 0, 0), rotation=(0, math.pi / 2, 0))
    noz = bpy.context.active_object; noz.name = 'nozzle_ref'
    mod = noz.modifiers.new('solid', 'SOLIDIFY'); mod.thickness = 0.1
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='DESELECT'); bpy.ops.object.mode_set(mode='OBJECT')
    for p in noz.data.polygons:
        if abs(p.normal.x) > 0.9: p.select = True
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.delete(type='FACE'); bpy.ops.object.mode_set(mode='OBJECT')
    nm = bpy.data.materials.new('nozzle'); nm.use_nodes = True
    bsdf = nm.node_tree.nodes['Principled BSDF']; bsdf.inputs['Base Color'].default_value = (0.05, 0.05, 0.055, 1)
    bsdf.inputs['Metallic'].default_value = 0.8; bsdf.inputs['Roughness'].default_value = 0.45
    noz.data.materials.append(nm)
    sun = bpy.data.lights.new('sun', 'SUN'); sun.energy = 1.2; so = bpy.data.objects.new('sun', sun); so.rotation_euler = (0.9, 0.2, 0.6); coll_prev.objects.link(so)
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.012, 0.02, 0.04, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 1.0
    for c in noz.users_collection: c.objects.unlink(noz)
    coll_prev.objects.link(noz)

    levels = {
        'lowab': dict(ab=0.35, dia_spacing=1.9, dia_count=2.5, length_k=0.62),      # 剛點燃後燃器、低空
        'maxab': dict(ab=1.0, dia_spacing=2.5, dia_count=4.5, length_k=1.0),        # 全後燃器
    }
    plume = make_domain('plume_preview', -0.2, L, W * 1.5)
    for c in plume.users_collection: c.objects.unlink(plume)
    coll_prev.objects.link(plume)
    cams = {
        'side': ((L * 0.42, -26, 0.0), (math.pi / 2, 0, 0), 32),
        'rear': ((L + 26, 0, 0), (math.pi / 2, 0, math.pi / 2), 32),
        'rear34': ((L * 0.95, -15, 6.5), None, 32),
    }
    scene.cycles.volume_step_rate = 0.35
    for lv, prm in levels.items():
        mat = preview_material('preview_' + lv, **prm)
        plume.data.materials.clear(); plume.data.materials.append(mat)
        for cn, (loc, rot, lens) in cams.items():
            cd = bpy.data.cameras.new('pcam_' + cn); cd.lens = lens; cd.clip_end = 400
            co = bpy.data.objects.new('pcam_' + cn, cd); coll_prev.objects.link(co); co.location = loc
            if rot: co.rotation_euler = rot
            else:
                tr = co.constraints.new('TRACK_TO'); tg = bpy.data.objects.new('tgt_' + cn, None); coll_prev.objects.link(tg)
                tg.location = (L * 0.3, 0, 0); tr.target = tg; tr.track_axis = 'TRACK_NEGATIVE_Z'; tr.up_axis = 'UP_Y'
            scene.camera = co
            scene.render.resolution_x, scene.render.resolution_y = 640, 320
            scene.cycles.samples = 32
            scene.render.image_settings.file_format = 'PNG'; scene.render.image_settings.color_depth = '8'
            scene.view_settings.view_transform = 'AgX'
            scene.render.filepath = os.path.join(HERE, 'preview', f'ab_{cn}_{lv}.png')
            bpy.ops.render.render(write_still=True)
            print('WROTE', scene.render.filepath)

bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, 'afterburner.blend'), compress=True)
print('DONE')
