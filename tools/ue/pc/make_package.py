# -*- coding: utf-8 -*-
"""把打包出來的 Windows 資料夾切成下載用的片，產生清單（給 Launcher.cs 讀）。
用法：python -I make_package.py <打包結果資料夾（裡面有 AzureRequiem.exe）> <輸出資料夾> <版本>
每 32 MB 一片，檔名＝內容的雜湊；壓得小的才壓。輸出資料夾要是空的或不存在。"""
import concurrent.futures as cf, gzip, hashlib, json, os, sys
PART = 32 << 20
SKIP = (".pdb", ".map")
BAN = ("f14", "f-14")      # 授權沒標示，不能放上去

def one(job):
    rel, at, n, src, out = job
    with open(src, "rb") as f: f.seek(at); raw = f.read(n)
    z = gzip.compress(raw, 6, mtime=0); gz = len(z) < 0.95 * len(raw); d = z if gz else raw; url = hashlib.sha256(d).hexdigest()[:32] + ".bin"; p = os.path.join(out, "parts", url)
    if not os.path.exists(p):
        t = "%s.%d.%d.tmp" % (p, os.getpid(), abs(hash(rel)) % 99991 + at); open(t, "wb").write(d); os.replace(t, p)
    return rel, at, {"url": "parts/" + url, "bytes": len(raw), "size": len(d), "sha256": hashlib.sha256(raw).hexdigest(), "gz": gz}

def main():
    src, out, ver = sys.argv[1:4]; assert not (os.path.isdir(out) and os.listdir(out)), "輸出資料夾不是空的：" + out
    assert os.path.isfile(os.path.join(src, "AzureRequiem.exe")), "沒有 AzureRequiem.exe：" + src
    os.makedirs(os.path.join(out, "parts")); files = {}; jobs = []
    for d, sub, names in os.walk(src):
        sub[:] = [s for s in sub if s != "Saved"]
        for n in sorted(names):
            p = os.path.join(d, n); rel = os.path.relpath(p, src).replace(os.sep, "/")
            if n.lower().endswith(SKIP) or rel.startswith("Manifest_"): continue
            assert not any(b in rel.lower() for b in BAN), "不能放上去的檔：" + rel
            size = os.path.getsize(p); files[rel] = {"path": rel, "bytes": size, "parts": []}
            jobs += [(rel, at, min(PART, size - at), p, out) for at in range(0, size, PART)]
    with cf.ThreadPoolExecutor(4) as ex:      # 雜湊、壓縮都會放開 GIL；只用 4 條，不吃滿 CPU
        for rel, at, part in ex.map(one, jobs): files[rel]["parts"].append(part)      # map 照順序回來
    man = {"format": "AzrPc", "version": ver, "exe": "AzureRequiem.exe", "files": [files[k] for k in sorted(files)]}
    json.dump(man, open(os.path.join(out, "manifest.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    ps = [p for f in man["files"] for p in f["parts"]]
    print("%d 個檔、裝好 %.1f MB、下載 %.1f MB、%d 片" % (len(files), sum(p["bytes"] for p in ps) / 1e6, sum(p["size"] for p in ps) / 1e6, len(ps)))

if __name__ == "__main__": main()
