# 部署檢查：對建置輸出（dist）與素材資料夾裡的每個檔，到正式網址打 HEAD，比對狀態碼、Content-Type、大小；不是 200 的再查 r2.dev（也 404＝沒傳上 R2）。
# HTML 的大小用 Range: bytes=0-0 的 Content-Range 總長比對（Cloudflare 會在 HTML 插入 Web Analytics 指令碼、拿掉 Content-Length）。
# 圖片（png/jpg/webp）大小不同只列為「可能是 Cloudflare 加的 C2PA」，不算失敗。
# 用法：python -I tools\deploy-check.py <建置輸出資料夾，例如 D:\Azure_Unreal\_wt\<版本>\dist> [線上前綴=本機資料夾 ...]
#   例：python -I tools\deploy-check.py D:\Azure_Unreal\_wt\v4689\dist music=D:\Azure_Requiem\music voice=D:\Azure_Requiem\voice
#   （47.07 起：原本寫死 D:/GitHub/AzureRequiem，但那裡只放原始碼、沒有 index.html → 改成檢查建置輸出）
import os, sys, json, urllib.request, urllib.parse, urllib.error
from concurrent.futures import ThreadPoolExecutor
if len(sys.argv) < 2 or not os.path.isfile(os.path.join(sys.argv[1], 'index.html')):
    sys.exit('用法：python -I tools/deploy-check.py <建置輸出資料夾（裡面要有 index.html）> [線上前綴=本機資料夾 ...]')
NEW = 'https://acehighlander.com/azure_requiem/'
OLD = 'https://pub-299074418e844d7caaf7bb8fef78940c.r2.dev/'
CT = {'html': 'text/html; charset=utf-8', 'js': 'text/javascript', 'json': 'application/json', 'wasm': 'application/wasm', 'ktx2': 'image/ktx2', 'png': 'image/png', 'jpg': 'image/jpeg', 'webp': 'image/webp', 'glb': 'model/gltf-binary', 'mp3': 'audio/mpeg', 'ico': 'image/x-icon', 'md': 'text/markdown; charset=utf-8'}
IMG = ('png', 'jpg', 'jpeg', 'webp')
SKIP = {'sim-test.cjs'}      # dist 裡給 npm test 用的檔，不上線
roots = [('', sys.argv[1])] + [tuple(a.split('=', 1)) for a in sys.argv[2:]]
files = {}      # 線上相對路徑 → 本機檔
for pfx, root in roots:
    if os.path.isfile(root):
        files.setdefault(pfx, root); continue
    for dp, _, fs in os.walk(root):
        for f in fs:
            rel = os.path.relpath(os.path.join(dp, f), root).replace('\\', '/')
            key = (pfx.rstrip('/') + '/' + rel) if pfx else rel
            if key not in files and not (not pfx and rel in SKIP): files[key] = os.path.join(dp, f)      # 同一個線上路徑給了好幾個資料夾：前面的優先（和 desktop-manifest 一樣）

def head(base, rel):
    url = base + '/'.join(urllib.parse.quote(s) for s in rel.split('/'))
    req = urllib.request.Request(url, method='HEAD', headers={'User-Agent': 'azr-deploy-check'})
    for _ in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, r.headers.get('content-type'), r.headers.get('content-length'), r.headers.get('cache-control')
        except urllib.error.HTTPError as e:
            return e.code, None, None, None
        except Exception as e:
            err = str(e)
    return 'ERR', err, None, None

def rng(base, rel):
    url = base + '/'.join(urllib.parse.quote(s) for s in rel.split('/'))
    req = urllib.request.Request(url, headers={'User-Agent': 'azr-deploy-check', 'Range': 'bytes=0-0'})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            cr = r.headers.get('content-range'); r.read()
            return cr.split('/')[-1] if cr else None
    except Exception:
        return None

def check(rel):
    size = os.path.getsize(files[rel])
    n = head(NEW, rel)
    if rel.endswith('.html') and n[0] == 200:
        r = rng(NEW, rel)
        if r: n = (n[0], n[1], r, n[3])
    res = {'f': rel, 'new': n}
    ext = rel.rsplit('.', 1)[-1].lower() if '.' in rel else ''
    exp = CT.get(ext, 'application/octet-stream')
    if n[0] == 200:
        res['ok_ct'] = n[1] == exp
        res['ok_size'] = n[2] is not None and int(n[2]) == size
        res['exp_ct'] = exp
    else:
        res['old'] = head(OLD, rel)
    return res

with ThreadPoolExecutor(32) as ex:
    out = list(ex.map(check, files))
ok = [r for r in out if r['new'][0] == 200 and r['ok_ct'] and r['ok_size']]
bad_ct = [r for r in out if r['new'][0] == 200 and not r['ok_ct']]
bad_size = [r for r in out if r['new'][0] == 200 and not r['ok_size'] and r['f'].rsplit('.', 1)[-1].lower() not in IMG]
img_size = [r for r in out if r['new'][0] == 200 and not r['ok_size'] and r['f'].rsplit('.', 1)[-1].lower() in IMG]
non200 = [r for r in out if r['new'][0] != 200]
not_on_r2 = [r for r in non200 if r['old'][0] == 404]
print('files', len(files), 'all-ok', len(ok), 'ct-mismatch', len(bad_ct), 'size-mismatch', len(bad_size), 'image-size（可能是 C2PA，不算失敗）', len(img_size), 'non200', len(non200), '(of which also 404 on r2.dev)', len(not_on_r2))
from collections import Counter
print('non200 by dir', Counter(r['f'].split('/')[0] for r in non200))
print('non200 old status', Counter(str(r['old'][0]) for r in non200))
print('ct mismatch kinds', Counter((r['f'].rsplit('.', 1)[-1], r['new'][1], r['exp_ct']) for r in bad_ct).most_common(10))
for r in bad_size[:10]: print('SIZE', r)
for r in non200[:15]: print('NON200', r['f'], r['new'][0], r['old'][0])
fail = bad_ct or bad_size or non200
print('結果：' + ('失敗' if fail else '全部通過'))
sys.exit(1 if fail else 0)
