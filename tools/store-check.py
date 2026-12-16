"""47.01（導演：GitHub 只放原始碼、Dropbox 不放大檔）：上線前的存放位置檢查。不通過就不准上線。

檢查：
  1. D:\\GitHub\\AzureRequiem 只有原始碼 repo：沒有素材／二進位副檔名、沒有 dist／assets／deploy／node_modules 等資料夾、沒有 >1 MB 的檔
     （.git 內部不看）。
  2. 要推的 commit（本機分支比 origin 多出的部分）沒有上述檔案。
  3. D:\\Dropbox 底下沒有素材／二進位副檔名或 >50 MB 的檔（只查 Azure_Requiem_handover，導演自己的資料夾不碰）。
違規項目用 --fix 時搬到 D:\\azr_store\\quarantine\\<日期>\\（保持原本的路徑結構，搬，不刪）。
用法：python -I tools/store-check.py [--fix]
"""
import os, sys, re, shutil, subprocess, datetime

REPO = r'D:\GitHub\AzureRequiem'
DROP = r'D:\Dropbox\Azure_Requiem_handover'
STORE = r'D:\azr_store'
EXT = re.compile(r'\.(ktx|ktx2|glb|gltf|bin|zip|7z|rar|exe|msi|npy|tif|tiff|mp4|webm|mov|wav|blend|fbx|psd)$', re.I)
DIRS = {'dist', 'deploy', 'assets', 'assets_local', 'release', 'node_modules', 'photo_tiers', 'photo17o', '_from_dropbox'}
fix = '--fix' in sys.argv
bad = []

def allow():
    p = os.path.join(REPO, 'tools', 'hooks', 'allow.txt')
    return set(l.strip() for l in open(p, encoding='utf-8')) if os.path.exists(p) else set()

AL = allow()
for root, ds, fs in os.walk(REPO):
    rel_root = os.path.relpath(root, REPO)
    if rel_root == '.git' or rel_root.startswith('.git' + os.sep): ds[:] = []; continue
    for d in list(ds):
        if d == '.git': ds.remove(d); continue
        if d in DIRS: bad.append(('資料夾', os.path.join(root, d))); ds.remove(d)
    for f in fs:
        p = os.path.join(root, f); rel = os.path.relpath(p, REPO).replace('\\', '/')
        if rel in AL: continue
        if EXT.search(f): bad.append(('素材／二進位', p))
        elif os.path.getsize(p) > 1 << 20: bad.append(('>1 MB', p))

# 要推的 commit
try:
    out = subprocess.run(['git', '-C', REPO, '-c', 'core.quotepath=off', 'log', '--branches', '--not', '--remotes', '--name-only', '--format='],
                         capture_output=True, text=True, encoding='utf-8').stdout
    for rel in sorted(set(l.strip() for l in out.splitlines() if l.strip())):
        if rel in AL: continue
        if EXT.search(rel) or any(seg in DIRS for seg in rel.split('/')[:-1]): bad.append(('未推送的 commit', rel))
except Exception as e:
    bad.append(('git 檢查失敗', str(e)))

if os.path.isdir(DROP):
    for root, ds, fs in os.walk(DROP):
        for f in fs:
            p = os.path.join(root, f)
            if EXT.search(f) or os.path.getsize(p) > 50 << 20: bad.append(('Dropbox 大檔', p))

if not bad:
    print('store-check OK：GitHub 資料夾只有原始碼，要推的 commit 與 Dropbox 都沒有素材或大檔'); sys.exit(0)
print('store-check 不通過：')
for k, p in bad: print(f'  [{k}] {p}')
if fix:
    q = os.path.join(STORE, 'quarantine', datetime.datetime.now().strftime('%Y%m%d_%H%M%S'))
    for k, p in bad:
        if not os.path.exists(p) or k in ('未推送的 commit', 'git 檢查失敗'): continue
        dst = os.path.join(q, os.path.splitdrive(p)[1].lstrip('\\/'))
        os.makedirs(os.path.dirname(dst), exist_ok=True); shutil.move(p, dst); print('  搬到', dst)
    print('已搬到', q, '；未推送 commit 裡的檔要另外用 commit 移除')
sys.exit(1)
