# -*- coding: utf-8 -*-
"""把電腦版放上 R2（azure-requiem/pc/…）。用法：python -I upload.py <make_package.py 的輸出> <啟動程式.exe> [--wrangler <wrangler.js>] [--go]
沒加 --go 只列出要做的事。順序：先傳所有片（檔名是內容雜湊，不會蓋掉舊版）→ 從正式網址逐片讀回來比對 → 最後才換啟動程式、下載頁、清單，線上不會新舊混合。
給 --wrangler＝在 ROG 上用已登入的 wrangler 傳；沒給＝用 Cloudflare API（雲端環境已接好憑證，或環境變數 CLOUDFLARE_API_TOKEN，不要寫進檔案）。舊版的片等新版確認後再清。"""
import concurrent.futures as cf, hashlib, json, os, subprocess, sys, time, urllib.error, urllib.request
SITE = "https://acehighlander.com/azure_requiem/pc/"; API = "https://api.cloudflare.com/client/v4/accounts"
HERE = os.path.dirname(os.path.abspath(__file__)); CACHE = "public, max-age=31536000, immutable"
sha = lambda b: hashlib.sha256(b).hexdigest()

def web(key):
    for i in range(5):
        try: return urllib.request.urlopen(urllib.request.Request(SITE + key, headers={"User-Agent": "AzrPcLauncher/1.0", "Cache-Control": "no-cache"}), timeout=300).read()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            if i == 4: raise
        except (urllib.error.URLError, OSError):
            if i == 4: raise
        time.sleep(2 << i)

def main():
    a = sys.argv[1:]; go = "--go" in a; a = [x for x in a if x != "--go"]; wr = None
    if "--wrangler" in a: i = a.index("--wrangler"); wr = a[i + 1]; del a[i:i + 2]
    src, exe = a; man = json.load(open(os.path.join(src, "manifest.json"), encoding="utf-8")); ver = man["version"]; tmp = os.path.join(src, "_page"); os.makedirs(tmp, exist_ok=True)
    parts = {p["url"]: p for f in man["files"] for p in f["parts"]}
    for u, p in parts.items(): assert os.path.getsize(os.path.join(src, u)) == p["size"], u + " 和清單不合"
    b = open(exe, "rb").read(); assert b[:2] == b"MZ", "不是 exe"; name = "AzureRequiem-Drone-%s.exe" % sha(b)[:8]
    ps = [p for f in man["files"] for p in f["parts"]]; put = lambda n, t: open(os.path.join(tmp, n), "w", encoding="utf-8", newline="\n").write(t) and os.path.join(tmp, n)
    html = open(HERE + "/install.html", encoding="utf-8").read().replace("{{EXE}}", name).replace("{{VER}}", ver).replace("{{DOWN_GB}}", "%.1f" % (sum(p["size"] for p in parts.values()) / 1e9)).replace("{{DISK_GB}}", "%.1f" % (sum(p["bytes"] for p in ps) / 1e9))
    first = [(u, os.path.join(src, u), "application/octet-stream", CACHE) for u in sorted(parts)] + [(name, exe, "application/octet-stream", CACHE)]
    last = [("manifest.json", os.path.join(src, "manifest.json"), "application/json", "no-cache"), ("index.html", put("index.html", html), "text/html; charset=utf-8", "no-cache")]
    api = None
    if go and not wr:
        h = {"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"]} if os.environ.get("CLOUDFLARE_API_TOKEN") else {}
        api = "%s/%s/r2/buckets/azure-requiem/objects/pc/" % (API, json.load(urllib.request.urlopen(urllib.request.Request(API, headers=h), timeout=60))["result"][0]["id"])
    def send(job, always=False):
        key, path, ct, cc = job; d = open(path, "rb").read()
        if not always and (lambda o: o is not None and sha(o) == sha(d))(web(key)): return key, len(d), "已經在線上"
        for i in range(4):
            if wr: r = subprocess.run(["node", wr, "r2", "object", "put", "azure-requiem/pc/" + key, "--file", path, "--remote", "--content-type", ct, "--cache-control", cc], capture_output=True, text=True, encoding="utf-8", errors="replace"); ok = r.returncode == 0; why = r.stderr[-300:]
            else:
                try: urllib.request.urlopen(urllib.request.Request(api + key, data=d, headers=dict(h, **{"Content-Type": ct, "Cache-Control": cc}), method="PUT"), timeout=600).read(); ok = True
                except urllib.error.URLError as e: ok, why = False, str(e)
            if ok: break
            time.sleep(2 << i)
        if not ok: raise SystemExit("傳不上去：%s %s" % (key, why))
        for i in range(6):      # 剛換好的檔，網站可能短暫回舊的（0.44.1 的 index.html 遇過），多讀幾次才算不合
            o = web(key)
            if o is not None and sha(o) == sha(d): break
            time.sleep(5)
        if o is None or sha(o) != sha(d): raise SystemExit("讀回來不一樣，停在這裡（清單還沒換）：" + key)
        return key, len(d), "傳好、比對過"
    print("版本 %s：%d 片、%.1f MB" % (ver, len(parts), sum(p["size"] for p in parts.values()) / 1e6))
    if not go:
        for j in first[-1:] + last: print("  最後換：" + j[0])
        print("加 --go 才會真的上傳"); return
    with cf.ThreadPoolExecutor(4) as ex:
        for i, (k, n, s) in enumerate(ex.map(send, first)): print("%d/%d %s %.1f MB %s" % (i + 1, len(first), k, n / 1e6, s), flush=True)
    for j in last: print("%s %s" % (send(j, True)[0], "換好"))
    print("完成：" + SITE)

if __name__ == "__main__": main()
