"""第三關地表材質（第 45.25 版）：ambientCG 的 CC0 材質（1K JPG）縮成 512，排成一長條（貼圖陣列的每一層），
輸出 assets/terrain/d03/albedo.jpg、normal.jpg（OpenGL 法線），以及每一層的平均色（src/world/d03Layers.ts，著色器用來把貼圖的亮度和頂點色對齊）。
材質來源：https://ambientcg.com （CC0 1.0）。快取在 .tmp/ambientcg/。
"""
import io, json, os, urllib.request, zipfile
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, '.tmp', 'ambientcg')
SIZE = 512
# 層的順序（著色器與頂點權重都照這個）
LAYERS = [
    ('grass', 'Grass004'),          # 0 草地
    ('field', 'Ground037'),         # 1 田野的草地（帶裸土）
    ('forest', 'Ground068'),        # 2 林地（苔蘚與落葉）
    ('mossrock', 'Rock063'),        # 3 長青苔的岩石（潮濕的山坡）
    ('cliff', 'Rock051'),           # 4 裸岩壁
    ('sand', 'Ground080'),          # 5 海灘沙
    ('mud', 'Ground109'),           # 6 河灘泥地
    ('asphalt', 'Asphalt031'),      # 7 市區柏油
    ('concrete', 'Concrete034'),    # 8 港區水泥
    ('paddy', 'Grass005'),          # 9 水田秧苗
    ('tilled', 'Ground106'),        # 10 翻耕的旱田
    ('gravel', 'Gravel043'),        # 11 礫石（河床、工地）
]


def fetch(aid):
    os.makedirs(CACHE, exist_ok=True)
    zp = os.path.join(CACHE, aid + '.zip')
    if not os.path.exists(zp):
        urllib.request.urlretrieve(f'https://ambientcg.com/get?file={aid}_1K-JPG.zip', zp)
    z = zipfile.ZipFile(zp)
    col = next(n for n in z.namelist() if n.endswith('_Color.jpg'))
    nor = next(n for n in z.namelist() if n.endswith('_NormalGL.jpg'))
    return Image.open(io.BytesIO(z.read(col))).convert('RGB'), Image.open(io.BytesIO(z.read(nor))).convert('RGB')


def main():
    out = os.path.join(ROOT, 'assets', 'terrain', 'd03')
    os.makedirs(out, exist_ok=True)
    A = Image.new('RGB', (SIZE, SIZE * len(LAYERS))); N = Image.new('RGB', (SIZE, SIZE * len(LAYERS)))
    means = []
    for i, (name, aid) in enumerate(LAYERS):
        c, n = fetch(aid)
        c = c.resize((SIZE, SIZE), Image.LANCZOS); n = n.resize((SIZE, SIZE), Image.LANCZOS)
        A.paste(c, (0, i * SIZE)); N.paste(n, (0, i * SIZE))
        a = np.asarray(c).astype(np.float64) / 255.0
        lin = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)      # 平均色用線性色彩（著色器裡的貼圖是線性的）
        means.append([round(float(x), 4) for x in lin.reshape(-1, 3).mean(0)])
        print(name, aid, means[-1])
    A.save(os.path.join(out, 'albedo.jpg'), quality=88); N.save(os.path.join(out, 'normal.jpg'), quality=92)
    ts = ['/** 由 tools/build_d03_textures.py 產生（第 45.25 版）：第三關地表材質陣列的層與各層的平均色（線性）。不要手動修改。材質：ambientCG（CC0） */',
          'export const D03_LAYER_NAMES = ' + json.dumps([n for n, _ in LAYERS]) + ';',
          'export const D03_LAYER_SRC = ' + json.dumps([a for _, a in LAYERS]) + ';',
          'export const D03_LAYER_MEAN: number[][] = ' + json.dumps(means) + ';',
          f'export const D03_LAYER_SIZE = {SIZE};', '']
    open(os.path.join(ROOT, 'src', 'world', 'd03Layers.ts'), 'w', encoding='utf8').write('\n'.join(ts))


if __name__ == '__main__':
    main()
