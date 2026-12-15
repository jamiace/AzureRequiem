#!/usr/bin/env python3
"""第 41.28 版：把一個資料夾裡的檔案打包成一個檔（格式同語音包，'ARVOICE1'）。
用法：python tools/make-pack.py <資料夾> <輸出檔>     例如：python tools/make-pack.py sound sound/sound_pack.bin
資料夾裡的 manifest.json 與所有音效檔（mp3/wav/ogg）都會放進去；子資料夾與打包檔本身不包含"""
import json, os, struct, sys
src, out = sys.argv[1], sys.argv[2]
names = sorted(f for f in os.listdir(src) if os.path.isfile(os.path.join(src, f)) and not f.endswith('.bin') and f.lower().endswith(('.mp3', '.wav', '.ogg', '.json')))
files, data, off = [], [], 0
for f in names:
    b = open(os.path.join(src, f), 'rb').read(); files.append([f, off, len(b)]); data.append(b); off += len(b)
idx = json.dumps({'files': files}, ensure_ascii=False).encode('utf-8')
with open(out, 'wb') as fo:
    fo.write(b'ARVOICE1'); fo.write(struct.pack('<I', len(idx))); fo.write(idx)
    for b in data: fo.write(b)
print(out, len(files), 'files', off + 12 + len(idx), 'bytes')
