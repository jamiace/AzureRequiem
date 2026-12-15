"""46.88：航照遮蔽（國土測繪中心正射影像的馬賽克／模糊保密區）掃描與補圖共用：圖層清單、座標、KTX2 解碼。
執行環境：python -I（本機預設 python 沒有 numpy；用 Blender 附的 Python 3.13 + 使用者 site-packages 的 cv2、PIL，見 PY_SITE）。
只讀：D:/GitHub/AzureRequiem/assets_local、D:/GitHub/AzureRequiem/source/assets（不寫入）。"""
import os, sys, json, math, re, subprocess, tempfile, hashlib
PY_SITE = os.environ.get('AZR_PY_SITE', r'C:\Users\Jami\AppData\Roaming\Python\Python313\site-packages')
if os.path.isdir(PY_SITE) and PY_SITE not in sys.path: sys.path.append(PY_SITE)
import numpy as np
try: sys.stdout.reconfigure(encoding="utf-8", errors="replace"); sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception: pass

HERE = os.path.dirname(os.path.abspath(__file__)); WT = os.path.normpath(os.path.join(HERE, '..', '..'))
ROOT = os.environ.get('AZR_ROOT', 'D:/GitHub/AzureRequiem')           # 遊戲資料夾（只讀）
SRC_ASSETS = os.path.join(ROOT, 'source')                            # 本體航照：source/assets/terrain/...
LAT0, LON0 = 25.178, 121.410
KX = 111320.0 * math.cos(math.radians(LAT0)) * 2; KZ = 222640.0
WORK = os.path.join(WT, '.tmp', 'mosaic_work'); REPORT = os.path.join(WT, '.tmp', 'mosaic_report'); PATCHED = os.path.join(WT, '.tmp', 'patched')
DEC = os.path.join(WT, 'tools', 'd03_tiers', 'dec.cjs')

# 圖層：前綴 → (全解析度邊長, 遊戲 m／像素, 原點函式(i, j) → 左上角遊戲座標)
GEOM = {
    'q': (2048, 2.0, lambda i, j: (i * 4032 - 32, j * 4032 - 32)),      # z17 1.1 m（4,032 m 一格，四邊各 16 像素重疊）
    'r': (1024, 4.0, lambda i, j: (i * 4032 - 32, j * 4032 - 32)),      # z17 去 mip 0（2.2 m）
    'f': (2048, 8.0, lambda i, j: (i * 16128 - 128, j * 16128 - 128)),  # 遠景 4 m
    'p': (2048, 1.0, lambda i, j: (i * 2016 - 16, j * 2016 - 16)),      # z18 0.5 m
}
# 掃描用的層（約遊戲 2–8 m 一像素；馬賽克方格約 11–45 像素）
SCAN_LEVEL = {'q': 1, 'r': 0, 'f': 0, 'p': 1}

def parse(name):
    """'q_m3_12.ktx2' → ('q', -3, 12)"""
    m = re.match(r'^([qrfp])_(m?\d+)_(m?\d+)\.ktx2$', name)
    if not m: return None
    return m.group(1), int(m.group(2).replace('m', '-')), int(m.group(3).replace('m', '-'))

def g2ll(x, z): return LON0 + x / KX, LAT0 - z / KZ
def ll2g(lon, lat): return (lon - LON0) * KX, (LAT0 - lat) * KZ

def sha(p):
    h = hashlib.sha1()
    with open(p, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''): h.update(b)
    return h.hexdigest()

def inventory():
    """所有「執行端會用到」的航照檔：[{rel, path, layer, i, j, set}]。
    rel＝相對遊戲資料夾的路徑（輸出照這個鏡像）。photo17o 全部列入（外圈的母檔＋沒有 photo_tiers 時的退路）。"""
    out = []
    def add(d, rel, setname, keep=None):
        if not os.path.isdir(d): return
        for f in sorted(os.listdir(d)):
            t = parse(f)
            if not t or (keep is not None and f[:-5] not in keep): continue
            out.append({'rel': rel + '/' + f, 'path': os.path.join(d, f), 'layer': t[0], 'i': t[1], 'j': t[2], 'set': setname})
    ts = lambda p: open(os.path.join(WT, p), encoding='utf-8').read()
    body_q = set(re.findall(r"import ((?:q|r)_m?\d+_m?\d+) from", ts('src/render/d03Photo17Urls.ts')))
    body_f = set(re.findall(r"import (f_m?\d+_m?\d+) from", ts('src/render/d03PhotoFarUrls.ts')))
    body_p = set(re.findall(r"import (p_m?\d+_m?\d+) from", ts('src/render/d03PhotoUrls.ts')))
    lst = json.load(open(os.path.join(ROOT, 'assets_local/photo_tiers/list.json'), encoding='utf-8'))
    tiers = set(lst['q']) | set(lst['r']) | set(lst['f']) | set(lst['p'])
    add(os.path.join(SRC_ASSETS, 'assets/terrain/photo17'), 'source/assets/terrain/photo17', 'body', body_q)
    add(os.path.join(SRC_ASSETS, 'assets/terrain/photoF'), 'source/assets/terrain/photoF', 'body', body_f)
    add(os.path.join(SRC_ASSETS, 'assets/terrain/photo'), 'source/assets/terrain/photo', 'body', body_p)
    add(os.path.join(ROOT, 'assets_local/photo_tiers'), 'assets_local/photo_tiers', 'tiers', tiers)
    add(os.path.join(ROOT, 'assets_local/photo17o'), 'assets_local/photo17o', 'photo17o')
    return out

def decode(paths, level, outdir=None):
    """KTX2 某一層 → {path: HxWx3 uint8}（經 tools/d03_tiers/dec.cjs，three 的 Basis 轉碼器）"""
    own = outdir is None
    d = outdir or tempfile.mkdtemp(prefix='azr_mos_')
    res = {}
    try:
        for k in range(0, len(paths), 24):
            subprocess.run(['node', DEC, d, str(level)] + paths[k:k + 24], check=True, cwd=os.path.dirname(DEC))
        for p in paths:
            f = os.path.join(d, os.path.basename(p)[:-5] + f'_L{level}.rgba')
            a = np.fromfile(f, np.uint8); n = int(round((a.size // 4) ** 0.5))
            res[p] = a.reshape(n, n, 4)[..., :3].copy()
            if own: os.remove(f)
    finally:
        if own:
            try: os.rmdir(d)
            except OSError: pass
    return res

def px2g(layer, i, j, px, py, level=0):
    """像素（該層 level 的座標，左上角原點）→ 遊戲座標（像素中心）"""
    n, s, org = GEOM[layer]; s = s * (1 << level); ox, oz = org(i, j)
    return ox + (px + 0.5) * s, oz + (py + 0.5) * s
