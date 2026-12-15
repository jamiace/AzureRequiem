#!/usr/bin/env python3
"""46.88：patch.py 的 PNG → KTX2（ETC1S＋全部 mipmap，tools/d03_tiers/enc.mjs，品質 160／compressionLevel 2／isPerceptual，同 46.57 分級管線），
寫到 .tmp/patched/<rel>（鏡像遊戲資料夾的相對路徑；絕不寫 D:/GitHub/AzureRequiem），並寫 manifest。
  photo_tiers/q_*：photo17o 同名檔的複本 → 複製補好的 photo17o KTX2。
  photo_tiers/r_*：photo17o 同名 q_ 去掉 mip 0（ktx2_strip.cjs，無損）→ 從補好的 photo17o KTX2 產生。
  本體 r_*（1024²）：直接把補好的 1024² PNG 壓（原檔是 q_ 去 mip 0，q_ 原檔已不在本機）。
用法：ENC=<有 node_modules/ktx2-encoder、sharp 的資料夾> python -I tools/d03_mosaic/encode.py [--np 8]
沒有 ENC（本機目前沒有 ktx2-encoder）時只寫 manifest（status＝pending_encode），不壓。"""
import os, sys, json, subprocess, shutil
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

def main():
    NP = int(sys.argv[sys.argv.index('--np') + 1]) if '--np' in sys.argv else 8
    rec = json.load(open(os.path.join(C.WORK, 'patched.json'), encoding='utf-8'))
    files = {k: v for k, v in rec.items() if not k.startswith('_')}
    enc = os.environ.get('ENC'); ok = bool(enc) and os.path.exists(os.path.join(enc or '', 'node_modules/ktx2-encoder/dist/node/index.js'))
    inv = C.inventory(); by = {e['rel']: e for e in inv}
    # photo_tiers 衍生檔
    derived = []
    for e in inv:
        if e['set'] != 'tiers' or e['layer'] not in ('q', 'r'): continue
        mom = 'assets_local/photo17o/q_' + e['rel'].split('/')[-1][2:]
        if mom in files: derived.append((e['rel'], mom, e['layer']))
    man = {'note': '46.88 航照遮蔽補圖；檔案鏡像遊戲資料夾（D:/GitHub/AzureRequiem）的相對路徑。部署時把 .tmp/patched/ 底下的檔案覆蓋到同一路徑。',
           'encoder': 'tools/d03_tiers/enc.mjs（ktx2-encoder ETC1S, qualityLevel 160, compressionLevel 2, generateMipmap, isPerceptual）', 'files': []}
    jobs = []
    for rel, v in files.items():
        out = os.path.join(C.PATCHED, rel); os.makedirs(os.path.dirname(out), exist_ok=True)
        jobs.append(f"{v['png']}\t{out}\t160")
    if ok:
        for k in range(NP):
            part = jobs[k::NP]
            if not part: continue
            lf = os.path.join(C.WORK, f'enc_{k}.txt'); open(lf, 'w', encoding='utf-8', newline='\n').write('\n'.join(part) + '\n')
        ps = [subprocess.Popen(['node', os.path.join(C.WT, 'tools/d03_tiers/enc.mjs'), os.path.join(C.WORK, f'enc_{k}.txt')], env=dict(os.environ, ENC=enc), stdout=subprocess.DEVNULL) for k in range(NP) if jobs[k::NP]]
        for p in ps: p.wait()
        for rel, mom, L in derived:
            o = os.path.join(C.PATCHED, rel); os.makedirs(os.path.dirname(o), exist_ok=True)
            if L == 'q': shutil.copyfile(os.path.join(C.PATCHED, mom), o)
            else: subprocess.run(['node', os.path.join(C.WT, 'tools/d03_tiers/ktx2_strip.cjs'), '1', os.path.join(C.PATCHED, mom), o], check=True)
    for rel in list(files) + [d[0] for d in derived]:
        src = os.path.join(C.ROOT, rel); o = os.path.join(C.PATCHED, rel)
        d = next((x for x in derived if x[0] == rel), None)
        man['files'].append({'rel': rel, 'old_size': os.path.getsize(src) if os.path.exists(src) else None,
                             'new_size': os.path.getsize(o) if os.path.exists(o) else None,
                             'status': 'ok' if os.path.exists(o) else 'pending_encode',
                             'png': files[rel]['png'] if rel in files else None,
                             'derived_from': d[1] if d else None, 'how': 'copy' if d and d[2] == 'q' else ('strip mip0' if d else 'fill'),
                             'canvases': files[rel].get('canvases') if rel in files else None})
    man['count'] = len(man['files']); man['encoded'] = sum(1 for f in man['files'] if f['status'] == 'ok')
    json.dump(man, open(os.path.join(C.PATCHED, 'manifest.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('manifest', man['count'], 'encoded', man['encoded'], 'encoder', 'ok' if ok else 'MISSING (set ENC)')
if __name__ == '__main__':
    main()
