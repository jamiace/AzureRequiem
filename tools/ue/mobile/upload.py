# -*- coding: utf-8 -*-
"""把手機版放上 R2（azure-requiem/mobile/…）。用法：python -I upload.py <素材資料夾> <apk 或 -> <版本> [--go]
沒加 --go 只列出要做的事。順序：帶雜湊的新檔 → 逐檔讀回來比對大小與 SHA-256 → 最後才換安裝頁和清單，線上不會新舊混合。
憑證：環境變數 CLOUDFLARE_API_TOKEN（不要寫進任何檔案）；在已接好 Cloudflare 的雲端環境不用給。APK 上限 300 MB（API 限制），更大改用 wrangler／S3 介面。"""
import hashlib, json, os, sys, time, urllib.request, urllib.error
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "pc")); import r2_room
ROOT = "https://api.cloudflare.com/client/v4/accounts"      # 帳號從憑證查，不寫死
API = ""
HERE = os.path.dirname(os.path.abspath(__file__))
sha = lambda b: hashlib.sha256(b).hexdigest()

def call(method, key, data=None, head=None):
    h = dict(head or {}); t = os.environ.get("CLOUDFLARE_API_TOKEN")
    if t: h["Authorization"] = "Bearer " + t
    for i in range(4):
        try: return urllib.request.urlopen(urllib.request.Request(API + key, data=data, headers=h, method=method), timeout=600).read()
        except urllib.error.HTTPError as e:
            if method == "GET" and e.code == 404: return None
            if e.code < 500 or i == 3: raise
        except urllib.error.URLError:
            if i == 3: raise
        time.sleep(2 << i)

def main():
    global API
    a = [x for x in sys.argv[1:] if x != "--go"]; go = "--go" in sys.argv; src, apk, ver = a
    man = json.load(open(os.path.join(src, "manifest.json"), encoding="utf-8")); man["version"] = ver; todo = []; last = []
    for f in (p for q in man["files"] for p in q.get("parts") or [q]):
        b = open(os.path.join(src, f["url"]), "rb").read(); assert len(b) == f["bytes"] and sha(b) == f["sha256"], f["url"] + " 和清單不合"
        todo.append(("assets/" + f["url"], b, "application/octet-stream", "public, max-age=31536000, immutable"))
    if apk != "-":
        b = open(apk, "rb").read(); name = "AzureRequiem-%s-%s.apk" % (ver, sha(b)[:8]); assert b[:2] == b"PK", "不是 APK"
        assert len(b) <= 300_000_000, "APK 超過 300 MB，這支腳本傳不上去"
        todo.append((name, b, "application/vnd.android.package-archive", "public, max-age=31536000, immutable"))
        page = open(HERE + "/install.html", encoding="utf-8").read().replace("{{APK}}", name).replace("{{APK_MB}}", "%.0f" % (len(b) / 1e6)).replace("{{ASSET_MB}}", "%.0f" % (sum(f["bytes"] for f in man["files"]) / 1e6)).replace("{{VER}}", ver)
        last.append(("index.html", page.encode(), "text/html; charset=utf-8", "no-cache"))
    last.append(("manifest.json", json.dumps(man, ensure_ascii=False, indent=1).encode(), "application/json", "no-cache"))
    if go: API = ROOT; API = "%s/%s/r2/buckets/azure-requiem/objects/mobile/" % (ROOT, json.loads(call("GET", ""))["result"][0]["id"])
    room = r2_room.Room() if go else None
    if go: room.need([("azure-requiem/mobile/" + k, len(b)) for k, b, _, _ in todo + last])      # 整個 R2 放不下 10 GB 就一個都不傳
    for part in (todo, last):
        for key, b, ct, cc in part:
            print("%-52s %9.1f KB" % (key, len(b) / 1e3), "" if go else "（只列出，沒上傳）")
            if go:
                old = call("GET", key)
                if old is None or sha(old) != sha(b): room.put("azure-requiem/mobile/" + key, b, ct, cc)
                got = call("GET", key)
                if got is None or sha(got) != sha(b): sys.exit("讀回來不一樣，停在這裡（清單還沒換）：" + key)
    print("全部傳完、逐檔比對過" if go else "加 --go 才會真的上傳")

if __name__ == "__main__": main()
