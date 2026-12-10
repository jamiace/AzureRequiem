"""46.16：國土測繪中心正射影像（PHOTO2，z18 ≈ 真實 0.54 m）→ 第三關地面高解析底色。

用法：python3 nlsc_photo.py <輸出資料夾> <名稱>:<mosaic.jpg>:<col0>:<row0> [...]
  mosaic.jpg = 在 ROG 上把 z18 圖磚拼好的整張（col0,row0 = 左上角圖磚）
輸出：
  <輸出資料夾>/p_<k>.jpg：2048² 一層（遊戲座標 1 m 一像素＝真實 0.5 m，四邊各 16 像素重疊邊），
  src/world/d03PhotoMeta.ts：每層左上角（遊戲 x, z）、每區範圍與色彩增益（對齊原本 Sentinel-2 底色的平均亮度）
資料來源：內政部國土測繪中心（政府資料開放授權條款第 1 版），使用者 2026-12-09 授權用於遊戲。
"""
import sys, os, math, json
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

Image.MAX_IMAGE_PIXELS = None
LAT0, LON0, S = 25.178, 121.410, 2.0
COS0 = math.cos(math.radians(LAT0))
Z = 18
T = 2048; G = 16; IN = T - 2 * G      # 每層內部 2016 m
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
D03_HALF = 64800

def g2ll(x, z):
    return LON0 + x / S / (111320 * COS0), LAT0 - z / S / 111320

def ll2px(lon, lat):
    n = 256 * 2 ** Z
    px = (lon + 180) / 360 * n
    py = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n
    return px, py

def srgb2lin(a):
    a = a / 255.0
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)

def main():
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    sat = np.asarray(Image.open(os.path.join(SRC, 'assets/terrain/d03/sat.jpg')).convert('RGB')).astype(np.float32)
    SH = sat.shape[0]
    layers, areas = [], []
    for spec in sys.argv[2:]:
        name, path, c0, r0 = spec.split(':'); c0 = int(c0); r0 = int(r0)
        im = np.asarray(Image.open(path).convert('RGB'))
        H, W = im.shape[:2]
        # 影像範圍（遊戲座標），內縮 8 m 避開邊
        lon0 = c0 * 256 / (256 * 2 ** Z) * 360 - 180; lon1 = (c0 * 256 + W) / (256 * 2 ** Z) * 360 - 180
        def py2lat(py): n = 256 * 2 ** Z; return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * py / n))))
        lat0 = py2lat(r0 * 256); lat1 = py2lat(r0 * 256 + H)
        x0 = (lon0 - LON0) * 111320 * COS0 * S + 8; x1 = (lon1 - LON0) * 111320 * COS0 * S - 8
        z0 = -(lat0 - LAT0) * 111320 * S + 8; z1 = -(lat1 - LAT0) * 111320 * S - 8
        # 黑色（缺圖磚）比例過高的邊緣不算進範圍：這裡只做整區
        # 色彩增益：同範圍 Sentinel 底色的線性平均亮度 ÷ 航照的線性平均亮度，夾在 0.3～2.5
        sx0 = int((x0 + D03_HALF) / (2 * D03_HALF) * SH); sx1 = int((x1 + D03_HALF) / (2 * D03_HALF) * SH)
        sz0 = int((z0 + D03_HALF) / (2 * D03_HALF) * SH); sz1 = int((z1 + D03_HALF) / (2 * D03_HALF) * SH)
        # 46.16b（ROG：永和整片比旁邊亮）：只拿陸地（海岸距離場 > 30 m）比，用中位數；原本連新店溪一起平均，暗的河水把增益拉高
        sdf = np.asarray(Image.open(os.path.join(SRC, 'assets/terrain/d03/coast_sdf.png')))[..., 0].astype(np.float32) - 128
        CH = sdf.shape[0]
        def land_at(x, z): return sdf[np.clip(((z + D03_HALF) / (2 * D03_HALF) * CH).astype(int), 0, CH - 1), np.clip(((x + D03_HALF) / (2 * D03_HALF) * CH).astype(int), 0, CH - 1)] > 30
        ys, xs = np.mgrid[sz0:sz1, sx0:sx1]
        lm = land_at((xs + 0.5) / SH * 2 * D03_HALF - D03_HALF, (ys + 0.5) / SH * 2 * D03_HALF - D03_HALF)
        sm = np.median(srgb2lin(sat[sz0:sz1, sx0:sx1][lm].reshape(-1, 3)), 0)
        sub = im[::8, ::8].astype(np.float32)
        hh, ww = sub.shape[:2]
        ppx = c0 * 256 + np.arange(ww) * 8 + 4; ppy = r0 * 256 + np.arange(hh) * 8 + 4
        nn = 256 * 2 ** Z
        plon = ppx / nn * 360 - 180; plat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * ppy / nn))))
        PX_, PZ_ = np.meshgrid((plon - LON0) * 111320 * COS0 * S, -(plat - LAT0) * 111320 * S)
        pl = land_at(PX_, PZ_) & (sub.sum(2) > 6)
        pm = np.median(srgb2lin(sub[pl].reshape(-1, 3)), 0)
        # 只對齊亮度（保留航照本身的真實色彩；Sentinel 底色偏米黃）
        lw = np.array([0.2126, 0.7152, 0.0722])
        gain = np.repeat(np.clip(float(sm @ lw) / max(float(pm @ lw), 1e-4), 0.3, 2.5), 3)
        # 46.16b：遊戲裡周圍的市區地面是程序鋪面（比 Sentinel 原色暗、灰），照 Sentinel 對齊反而偏亮（ROG 46.16a：永和 1.9 明顯偏亮、五股 1.63 接近）。改用固定 1.6
        gain = np.repeat({'yonghe': 1.2, 'wugu': 1.45}.get(name, 1.3), 3)      # 46.16c：永和 1.6 時 ROG 截圖仍比周圍亮約 15～25（0～255）；五股 1.63 時接近（降飽和後略降）
        print(name, 'box', [round(v) for v in (x0, z0, x1, z1)], 'sat', sm.round(4), 'photo', pm.round(4), 'gain', gain.round(3), 'land px', int(pl.sum()))
        i0, i1, j0, j1 = math.floor(x0 / IN), math.floor(x1 / IN), math.floor(z0 / IN), math.floor(z1 / IN)
        areas.append(dict(name=name, box=[x0, z0, x1, z1], gain=[float(g) for g in gain], base=len(layers), grid=[i0, j0, i1 - i0 + 1]))
        # 層：整區切成 2016 m 的格子（對齊 2016 的倍數），範圍內的格子全部輸出（著色器用 列 × 欄數 + 欄 直接算層號）
        for j in range(j0, j1 + 1):
            for i in range(i0, i1 + 1):
                ox, oz = i * IN - G, j * IN - G      # 層左上角（含重疊邊）
                gx = ox + np.arange(T) + 0.5; gz = oz + np.arange(T) + 0.5
                lon, _ = g2ll(gx, 0); _, lat = g2ll(0, gz)
                px, _ = ll2px(lon, LAT0); _, py = ll2px(LON0, lat)
                px = px - c0 * 256 - 0.5; py = py - r0 * 256 - 0.5
                PY, PX = np.meshgrid(py, px, indexing='ij')
                inside = (PX >= -1) & (PX <= W) & (PY >= -1) & (PY <= H)
                o = np.zeros((T, T, 3), np.uint8)
                for c in range(3):
                    o[..., c] = np.clip(map_coordinates(im[..., c], [PY, PX], order=1, mode='nearest'), 0, 255).astype(np.uint8)
                # 46.16c（ROG：陰影變深藍、整體太飽和）：在線性空間降飽和（暗的地方線性值比例差很大，sRGB 空間降不夠）：
                #   整體 30%，越暗越往灰色拉（線性亮度 0.03 以下幾乎全灰）
                lin = srgb2lin(o.astype(np.float32)); lu = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
                k = 0.3 + 0.6 * np.clip((0.06 - lu) / 0.05, 0, 1)
                lin = lin + (lu[..., None] - lin) * k[..., None]
                o = np.clip(np.where(lin <= 0.0031308, lin * 12.92, 1.055 * np.power(np.maximum(lin, 0), 1 / 2.4) - 0.055) * 255 + 0.5, 0, 255).astype(np.uint8)
                o[~inside] = 0
                k = len(layers)
                Image.fromarray(o).save(os.path.join(out, f'p_{k:02d}.jpg'), quality=93)
                layers.append(dict(ox=ox, oz=oz, area=len(areas) - 1))
                print(' layer', k, ox, oz, round(inside.mean(), 3))
    meta = os.path.join(SRC, 'src/world/d03PhotoMeta.ts')
    with open(meta, 'w', encoding='utf-8') as f:
        f.write('// 自動產生：tools/d03_detail/nlsc_photo.py（國土測繪中心正射影像，政府資料開放授權條款第 1 版）\n')
        f.write(f'export const PHOTO_T = {T}, PHOTO_G = {G};\n')
        f.write('/** 每層左上角（含重疊邊，遊戲座標）、所屬區 */\n')
        f.write('export const PHOTO_LAYERS: [number, number, number][] = ' + json.dumps([[l['ox'], l['oz'], l['area']] for l in layers]) + ';\n')
        f.write('/** 每區：範圍 [x0, z0, x1, z1]（遊戲座標）、色彩增益（對齊 Sentinel-2 底色）、第一層、格子 [i0, j0, 欄數]（層左上角 = (i × 2016 − 16, j × 2016 − 16)） */\n')
        f.write('export const PHOTO_AREAS: { name: string; box: number[]; gain: number[]; base: number; grid: number[] }[] = ' + json.dumps([dict(name=a['name'], box=[round(v, 1) for v in a['box']], gain=[round(g, 4) for g in a['gain']], base=a['base'], grid=a['grid']) for a in areas], ensure_ascii=False) + ';\n')
    print('layers', len(layers), '->', meta)

if __name__ == '__main__':
    main()
