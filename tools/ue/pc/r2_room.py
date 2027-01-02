# -*- coding: utf-8 -*-
"""往 R2 傳檔一律走這裡：傳之前逐檔數整個 Cloudflare 帳號（每個 bucket）的總量，加上這次要傳的會超過 10 GB 就不傳。別的腳本不准自己傳（gate.py R34）。
  python -I r2_room.py stamp                      雲端：重數一次，印各 bucket 佔多少、有沒有繞過這裡傳上去的檔；把結果寫給 ROG 用。超過 9 GB 或有繞過的，結束碼 2
  python -I r2_room.py put <wrangler.js 或 -> <清單.json> [--go]   清單是 [["bucket/路徑", "檔案", "類型", "cache-control 或空字串"], …]。沒加 --go 只算放不放得下。- ＝用雲端 API 傳
雲端用 Cloudflare API 逐檔數（環境已接好憑證，或環境變數 CLOUDFLARE_API_TOKEN，不寫進檔案）；不看 Cloudflare 的用量數字，那個會慢（12-30 它說 28.6 GB，實際 43.7）。
ROG 只有 wrangler，不能列檔，所以讀雲端 6 小時內數好的那份（azr-private/ue/room.json），沒有或太舊就不傳。"""
import json, os, re, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request
if os.name == "nt": os.environ["TEMP"] = os.environ["TMP"] = tempfile.tempdir = r"D:\Azure_Unreal\_work\tmp"; os.makedirs(tempfile.tempdir, exist_ok=True)      # 只准寫這裡（R33）
LIMIT_GB = 10      # 導演 12-30「私人 R2 只有 10GB你以為無限空間嗎?」；照整個帳號算、1 GB 算 10 億位元組是我們訂的（免費額度是整個帳號共用）
FRESH = 6 * 3600; NOTE = "azr-private/ue/room.json"; OURS = ("azr-private", "azure-requiem"); API = "https://api.cloudflare.com/client/v4/accounts"

NOT_HERE = re.compile(r"(?i)(^|/)(backup|video|shots)/|^azr-private/.*\.(png|jpe?g|webp|bmp)$|\.(mp4|mov|mkv|avi|zip|7z|rar|tar|t?gz|zst|\d{2,3})$")      # 導演 12-30「R2只放遊戲安裝檔」；哪些副檔名算是我們訂的。備份放他的硬碟、影片放 Drive

def http(path, data=None, method="GET", head=None, raw=False):
    h = dict(head or {}); t = os.environ.get("CLOUDFLARE_API_TOKEN")
    if t: h["Authorization"] = "Bearer " + t
    for i in range(4):
        try: d = urllib.request.urlopen(urllib.request.Request(API + path, data=data, headers=h, method=method), timeout=600).read(); return d if raw else json.loads(d)
        except urllib.error.HTTPError as e:
            if e.code < 500 or i == 3: raise
        except (urllib.error.URLError, OSError):
            if i == 3: raise
        time.sleep(2 << i)

class Cloud:
    """用 API：真的逐檔數"""
    def __init__(self): self.acc = "/%s/r2" % http("")["result"][0]["id"]
    def url(self, full): b, k = full.split("/", 1); return "%s/buckets/%s/objects/%s" % (self.acc, b, urllib.parse.quote(k, safe=""))
    def files(self):
        out = {}
        for b in http(self.acc + "/buckets?per_page=1000")["result"]["buckets"]:
            cur, out[b["name"]] = None, {}
            while True:
                r = http("%s/buckets/%s/objects?%s" % (self.acc, b["name"], urllib.parse.urlencode(dict({"per_page": 1000}, **({"cursor": cur} if cur else {}))))); i = r.get("result_info") or {}; cur = i.get("cursor")
                out[b["name"]].update({o["key"]: (o["size"], o.get("last_modified") or "") for o in r["result"]})
                if not i.get("is_truncated"): break
                if not cur: raise SystemExit("R2 清單沒列完，數不出總量，不傳")
        return out
    def half(self):
        """傳到一半的分段也佔空間；這個數字只有 Cloudflare 的用量看得到"""
        r = http(self.acc + "/metrics")["result"]; return sum((r[c]["uploaded"][k] or 0) for c in r for k in ("payloadSize", "metadataSize"))
    def note(self):
        try: return json.loads(http(self.url(NOTE), raw=True))
        except urllib.error.HTTPError as e:
            if e.code == 404: return {}
            raise
    def raw(self, full, data, ct, cc): http(self.url(full), data if isinstance(data, bytes) else open(data, "rb").read(), "PUT", dict({"Content-Type": ct}, **({"Cache-Control": cc} if cc else {})), raw=True)
class Rog:
    """用已登入的 wrangler：讀雲端數好的那份"""
    def __init__(self, wr): self.wr = wr
    def run(self, *a): return subprocess.run(["node", self.wr, "r2", "object", *a, "--remote"], capture_output=True, text=True, encoding="utf-8", errors="replace")
    def temp(self, data=None):
        f, p = tempfile.mkstemp(suffix=".r2"); os.write(f, data or b""); os.close(f); return p
    def note(self):
        p = self.temp()
        try: return json.load(open(p, encoding="utf-8")) if self.run("get", NOTE, "--file", p).returncode == 0 else {}
        finally: os.remove(p)
    def raw(self, full, data, ct, cc):
        p = self.temp(data) if isinstance(data, bytes) else data
        try:
            for i in range(5):
                r = self.run("put", full, "--file", p, "--content-type", ct, *(["--cache-control", cc] if cc else []))
                if r.returncode == 0: return
                time.sleep(2 << i)
            raise SystemExit("傳不上去，再跑一次：%s %s" % (full, r.stderr[-300:]))
        finally: isinstance(data, bytes) and os.remove(p)

def show(used): return "；".join("%s %.2f GB" % (b, n / 1e9) for b, n in sorted(used.items(), key=lambda x: -x[1]) if n >= 5e6 or not b.startswith("nous")) + "；其他 %.2f GB" % (sum(n for b, n in used.items() if n < 5e6 and b.startswith("nous")) / 1e9)
class Room:
    """r = Room(wrangler 或 None)；r.need([(“bucket/路徑”, 位元組), …]) 過了，才准 r.put()"""
    def __init__(self, wr=None, back=None): self.b = back or (Rog(wr) if wr else Cloud()); self.ok = {}
    def look(self):
        """回 {used: 各 bucket 位元組, keys: 我們的檔多大, when, since, log, stray}"""
        n = self.b.note()
        if not getattr(self.b, "files", None):      # ROG
            if not n.get("when") or not 0 <= time.time() - n["when"] <= FRESH: raise SystemExit("沒有 6 小時內數好的 R2 總量，不傳。先在雲端跑 python3 -I tools/ue/pc/r2_room.py stamp，再重跑（會接著傳）")
            return n
        f = self.b.files(); used = {b: sum(s for s, _ in v.values()) for b, v in f.items()}; used["傳到一半的"] = self.b.half(); now = time.time(); since, log = n.get("since") or now, n.get("log") or {}
        day = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(since)); stray = sorted((t, "%s/%s" % (b, k), s) for b in OURS for k, (s, t) in f.get(b, {}).items() if t[:19] > day and "%s/%s" % (b, k) not in log and "%s/%s" % (b, k) != NOTE)
        return {"when": now, "since": since, "used": used, "keys": {"%s/%s" % (b, k): s for b in OURS for k, (s, _) in f.get(b, {}).items()}, "log": {k: v for k, v in log.items() if k.split("/", 1)[1] in f.get(k.split("/", 1)[0], {}) or now - v < 86400}, "stray": stray}
    def save(self, n): self.b.raw(NOTE, json.dumps({k: v for k, v in n.items() if k != "stray"}, ensure_ascii=False).encode(), "application/json", "")
    def need(self, items):
        no = [k for k, _ in items if NOT_HERE.search(k)]
        if no: raise SystemExit("R2 只放遊戲安裝檔，備份、影片、截圖、壓縮檔不傳：%s。備份放 D:\\Azure_Unreal\\_backup，影片放 Drive" % "、".join(no[:3]))
        n = self.look(); new = {}
        for full, size in items: new[full] = size
        add = sum(max(0, s - n["keys"].get(k, 0)) for k, s in new.items()); total = sum(n["used"].values()); print("R2 整個帳號現在 %.2f GB（%s），這次多 %.3f GB" % (total / 1e9, show(n["used"]), add / 1e9), flush=True)
        if total + add > LIMIT_GB * 1e9: raise SystemExit("R2 會變成 %.2f GB，超過 %g GB，沒有傳。先刪用不到的（要刪什麼先問），不要換別的方法傳" % ((total + add) / 1e9, LIMIT_GB))
        for k, s in new.items(): b = k.split("/", 1)[0]; n["used"][b] = n["used"].get(b, 0) + max(0, s - n["keys"].get(k, 0)); n["keys"][k] = max(s, n["keys"].get(k, 0)); n["log"][k] = time.time()
        self.save(n); self.ok.update(new)      # 先記再傳：下一次算的時候這些已經算進去
    def put(self, full, data, ct, cc=""):
        size = len(data) if isinstance(data, bytes) else os.path.getsize(data)
        if self.ok.get(full, -1) < size: raise SystemExit("%s 沒有先算過放不放得下，不傳" % full)
        self.b.raw(full, data, ct, cc)

WARN_GB = 9      # 每天那次：超過 9 GB 就先講【我們訂的】協調者 12-30
def stamp(room):
    n = room.look(); room.save(n); total = sum(n["used"].values()) / 1e9; over = total > LIMIT_GB
    print("R2 整個帳號 %.2f GB，上限 %g GB，%s\n  %s" % (total, LIMIT_GB, "超過了" if over else "還有 %.2f GB" % (LIMIT_GB - total), show(n["used"])))
    if n["stray"]: print("沒有經過檢查就傳上去的，%d 個、%.2f GB：\n  " % (len(n["stray"]), sum(x[2] for x in n["stray"]) / 1e9) + "\n  ".join("%s　%s　%.1f MB" % (t[:19], k, s / 1e6) for t, k, s in n["stray"][-20:]))
    return 2 if over or total > WARN_GB or n["stray"] else 0

def test():
    lost, n = [], [0]
    def expect(name, f, want):
        n[0] += 1; why = ""
        try: f()
        except SystemExit as e: why = str(e)
        ok = want in why if want else not why; print("  %s：%s%s" % ("擋住" if why else "放行", name, "" if ok else "　←不對 " + why)); ok or lost.append(name)
    class Fake:
        """假的帳號：真的走同一套 need、put、stamp"""
        def __init__(s, **gb): s.f = {b.replace("_", "-"): {"old": (int(g * 1e9), "2026-01-01T00:00:00Z")} for b, g in gb.items()}; s.f.setdefault("azr-private", {}); s.n = {}; s.sent = []; s.h = 0
        def files(s): return s.f
        def half(s): return s.h
        def note(s): return json.loads(json.dumps(s.n))
        def raw(s, full, data, ct, cc):
            b, k = full.split("/", 1); s.sent.append(full)
            if full == NOTE: s.n = json.loads(data)
            else: s.f.setdefault(b, {})[k] = (len(data), time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 5)))
    class Blind(Fake):
        def __init__(s, hours): super().__init__(); s.n = {} if hours is None else {"when": time.time() - hours * 3600, "since": 1, "used": {"azr-private": int(9e9)}, "keys": {}, "log": {}}
        files = None      # ROG：不能列檔
    G = 1e9; put = lambda b, size: Room(back=b).need([("azr-private/ue/a", int(size))])
    expect("9 GB 再傳 0.9", lambda: put(Fake(azr_private=9), .9 * G), ""); a = Fake(azr_private=9); expect("9 GB 再傳 1.1", lambda: put(a, 1.1 * G), "超過 10 GB"); a.sent and lost.append("擋下時還是寫了東西")
    expect("分散在別的 bucket 也要算", lambda: put(Fake(azr_private=4, azure_requiem=4, nous_seedvault=2.5), 1), "超過 10 GB"); a = Fake(azr_private=9); a.h = int(1.5 * G); expect("傳到一半的也要算", lambda: put(a, 1), "超過 10 GB"); expect("現在這樣 43.7 GB，傳 1 個位元組", lambda: put(Fake(azr_private=43.7), 1), "超過 10 GB")
    a = Fake(azr_private=1); a.f["azr-private"]["ue/a"] = (int(8.5 * G), "2026-01-01T00:00:00Z"); expect("蓋掉同名的檔，只算多出來的", lambda: put(a, 8.9 * G), "")
    for k in ("azr-private/backup/a.bin", "azr-private/ue/video/a.mp4", "azr-private/x.tar.gz.00", "azr-private/ue/shots/9/1.jpg"): expect("備份、影片 " + k, lambda: Room(back=Fake()).need([(k, 1)]), "只放遊戲安裝檔")
    r = Room(back=Fake()); expect("沒算過就傳", lambda: r.put("azr-private/ue/x", b"1", "x"), "沒有先算過"); r.need([("azr-private/ue/x", 1)]); expect("算過才傳", lambda: r.put("azr-private/ue/x", b"1", "x"), ""); expect("算的時候說小、傳的時候變大", lambda: r.put("azr-private/ue/x", b"123", "x"), "沒有先算過")
    expect("ROG：雲端沒數過", lambda: put(Blind(None), 1), "6 小時內"); expect("ROG：7 小時前數的", lambda: put(Blind(7), 1), "6 小時內"); b = Blind(1); expect("ROG：剛數過，放得下", lambda: put(b, .5 * G), ""); expect("ROG：連傳兩次，第二次要算進第一次", lambda: Room(back=b).need([("azr-private/ue/b", int(.6 * G))]), "超過 10 GB")
    c = Fake(azr_private=1); q = Room(back=c); import contextlib, io
    with contextlib.redirect_stdout(io.StringIO()) as o:
        first = stamp(q); c.n["since"] -= 60; q.need([("azr-private/ue/ok", 3)]); q.put("azr-private/ue/ok", b"123", "x"); clean = stamp(q); c.raw("azr-private/backup/sneak", b"12", "x", ""); caught = stamp(q)
    n[0] += 1; (first, clean, caught) == (0, 0, 2) and "backup/sneak" in o.getvalue() and "ue/ok" not in o.getvalue().split("沒有經過檢查")[1] or lost.append("繞過檢查直接傳的沒抓到 %s" % ((first, clean, caught),))
    print("自我測試：%d 種，%s" % (n[0], "全部正確" if not lost else "不對的：" + "、".join(lost))); return 2 if lost else 0

def main(a):
    go = "--go" in a; a = [x for x in a if x != "--go"]
    if a == ["test"]: return test()
    if a == ["stamp"]: return stamp(Room())
    if a[:1] == ["put"] and len(a) == 3:
        jobs = json.load(open(a[2], encoding="utf-8")); r = Room(None if a[1] == "-" else a[1]); print("%d 個檔" % len(jobs))
        if not go: r.save = lambda n: None
        r.need([(k, os.path.getsize(p)) for k, p, *_ in jobs])
        for k, p, ct, cc in jobs if go else []: r.put(k, p, ct, cc); print("傳好 " + k, flush=True)
        go or print("放得下。加 --go 才會真的傳"); return 0
    print(__doc__); return 2
if __name__ == "__main__":
    for s in (sys.stdout, sys.stderr): s.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main(sys.argv[1:]))
