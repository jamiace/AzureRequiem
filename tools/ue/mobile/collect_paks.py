# -*- coding: utf-8 -*-
"""把打包出來的 chunk 1 內容包（pak／ucas／utoc）和島的資料檔整理成手機版的下載清單。
用法：python -I collect_paks.py <Paks 資料夾，或 -＝只放島的資料檔（電腦上預覽用）> <islands.bin 或削緩版> <rock_height.bin 或 -> <輸出資料夾> <版本>
三個內容包檔共用同一個雜湊當檔名（引擎用同名找另外兩個）；每 32 MB 切一片，斷線可以接著下載。輸出資料夾要是空的或不存在。"""
import glob, hashlib, json, os, sys
PART = 32 << 20

def main():
    paks, isl, rock, out, ver = sys.argv[1:6]; os.makedirs(out, exist_ok=True); assert not os.listdir(out), "輸出資料夾不是空的：" + out
    src = [] if paks == "-" else sorted(p for p in glob.glob(os.path.join(paks, "pakchunk1*")) if p.endswith((".pak", ".ucas", ".utoc"))); names = [os.path.basename(p) for p in src]
    assert paks == "-" or sum(n.endswith(".pak") for n in names) == 1, "應該剛好一個 chunk 1 的 pak：%s" % names
    man = {"format": "AzrMobileAssets", "version": ver, "files": []}
    def digest(p, h):
        with open(p, "rb") as f:
            for b in iter(lambda: f.read(PART), b""): h.update(b)
        return h
    group = hashlib.sha256()
    for p in src: digest(p, group)
    todo = [(n, "%s-%s%s" % (os.path.splitext(n)[0], group.hexdigest()[:12], os.path.splitext(n)[1]), p) for n, p in zip(names, src)]
    for n, p in (("islands.bin", isl), ("rock_height.bin", rock)):
        if p != "-": b, e = n.split("."); todo.append((n, "%s-%s.%s" % (b, digest(p, hashlib.sha256()).hexdigest()[:12], e), p))
    for name, url, p in todo:
        whole, parts = hashlib.sha256(), []
        with open(p, "rb") as f:
            for i, b in enumerate(iter(lambda: f.read(PART), b"")):
                u = "%s.%03d" % (url, i); whole.update(b); open(os.path.join(out, u), "wb").write(b); parts.append({"url": u, "bytes": len(b), "sha256": hashlib.sha256(b).hexdigest()})
        if paks == "-":      # 預覽不下載，程式直接找整個檔
            with open(p, "rb") as f: open(os.path.join(out, url), "wb").write(f.read())
        man["files"].append({"name": name, "url": url, "bytes": sum(q["bytes"] for q in parts), "sha256": whole.hexdigest(), "parts": parts})
    json.dump(man, open(os.path.join(out, "manifest.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("共 %.1f MB、%d 片" % (sum(f["bytes"] for f in man["files"]) / 1e6, sum(len(f["parts"]) for f in man["files"])))

if __name__ == "__main__": main()
