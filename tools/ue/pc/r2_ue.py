# -*- coding: utf-8 -*-
"""Unreal 安裝版放上私人 bucket（azr-private/ue/…），分兩段，線上不會新舊混合：
  python -I r2_ue.py send <Make.exe 的輸出> <wrangler.js>   ROG：用已登入的 wrangler 傳分片，最後傳「等著上線」的清單。中途停掉再跑一次會接著傳
  python -I r2_ue.py check [--go]                          雲端：逐片核對大小和 MD5，全對、而且這一包有 release.py first 和 nuke 的過關紀錄，才換 ue/manifest.json。沒加 --go 只核對
      0.61.3 起還要看圖紀錄（seen.py）：導演點名的每一項，沒參與的人看過這一包的停格、說「過」
      --untested=導演原話＋訊息編號   只給 UNTESTED 裡的版號：那兩份「沒有跑」時照實記成免測。有跑但沒過、別的版號，照擋
  python -I r2_ue.py test                                  自我測試免測那段擋不擋得住
  python -I r2_ue.py clean [--go]                          雲端：新版確認能玩以後，刪掉現在這版用不到的分片
雲端用 Cloudflare API（環境已接好憑證，或環境變數 CLOUDFLARE_API_TOKEN，不寫進檔案）。裡面有導演的 F-14 模型，所以 check 會先確認 bucket 沒有公開網址。"""
import concurrent.futures as cf, gzip, hashlib, json, os, sys, urllib.error, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import first_run as fr, r2_room, seen      # -I 不會自己找隔壁的檔
sys.stdout.reconfigure(encoding="utf-8"); BUCKET, API = "azr-private", "https://api.cloudflare.com/client/v4/accounts"; NEXT, LIVE = "ue/next.json", "ue/manifest.json"

def send(src, wr):
    man = json.load(open(os.path.join(src, "manifest.json"), encoding="utf-8")); memo = os.path.join(src, "sent.json"); sent = json.load(open(memo)) if os.path.exists(memo) else {}
    urls = sorted({p["url"] for f in man["files"] for p in f["parts"]} | {man["setup"]["url"]})
    room = r2_room.Room(wr); room.need([(BUCKET + "/ue/" + u, os.path.getsize(os.path.join(src, u))) for u in urls if u not in sent] + [(BUCKET + "/" + NEXT, os.path.getsize(os.path.join(src, "manifest.json")) * 2 + 200 * len(urls))])      # 放不下 10 GB 就一片都不傳
    def put(key, path, ct): room.put(BUCKET + "/" + key, path, ct)
    def one(u):
        p = os.path.join(src, u); d = open(p, "rb").read(); assert hashlib.sha256(d).hexdigest()[:32] == u[6:38], "檔案壞了 " + u
        if u not in sent: put("ue/" + u, p, "application/octet-stream")
        return u, [len(d), hashlib.md5(d).hexdigest()]
    with cf.ThreadPoolExecutor(6) as ex:
        for i, (u, v) in enumerate(ex.map(one, urls)):
            sent[u] = v
            if i % 10 == 9 or i + 1 == len(urls): json.dump(sent, open(memo, "w")); print("%d/%d" % (i + 1, len(urls)), flush=True)
    n = os.path.join(src, "next.json"); json.dump({"manifest": open(os.path.join(src, "manifest.json"), encoding="utf-8").read(), "parts": {u: sent[u] for u in urls}}, open(n, "w", encoding="utf-8"), ensure_ascii=False); put(NEXT, n, "application/json")
    print("版本 %s 傳完 %d 片。還沒上線，雲端跑 check --go 才會換" % (man["version"], len(urls)))

def call(path, data=None, method="GET", raw=False):
    h = {"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"]} if os.environ.get("CLOUDFLARE_API_TOKEN") else {}
    if data is not None: h["Content-Type"] = "application/json"
    d = urllib.request.urlopen(urllib.request.Request(API + path, data=data, headers=h, method=method), timeout=120).read(); return d if raw else json.loads(d)

def base(): return "/%s/r2/buckets/%s" % (call("")["result"][0]["id"], BUCKET)
def listing(b):
    out, cur = {}, None
    while True:
        r = call(b + "/objects?" + urllib.parse.urlencode(dict({"prefix": "ue/", "per_page": 1000}, **({"cursor": cur} if cur else {})))); out.update({o["key"]: (o["size"], o["etag"].strip('"')) for o in r["result"]}); i = r.get("result_info") or {}; cur = i.get("cursor")
        if not i.get("is_truncated") or not cur: return out
key = lambda k: "/objects/" + urllib.parse.quote(k, safe="")

def proofs(b, pack, got, state):
    """這一包（認清單的 sha256）真的開過、核爆沒有整片死白的紀錄。讀不到就是沒有，沒有就是沒過"""
    no = []
    for kind in ("first", "nuke"):
        try: rec = json.loads(call(b + key(fr.key(kind, pack)), raw=True)); state[kind] = "have"
        except Exception as e: rec = None; state[kind] = "none" if getattr(e, "code", 0) == 404 else "error"; print("讀不到 %s：%s" % (fr.key(kind, pack), e))
        got[kind] = rec; no += fr.judge(rec, kind, pack)
    return no

def before(b, man, pack):
    """線上那一包的數字，拿來比。大小看清單，其他看它自己的紀錄；沒有紀錄就只比得了大小"""
    try: raw = call(b + key(LIVE), raw=True)
    except urllib.error.HTTPError as e:
        if e.code == 404: return None      # 線上還沒有任何一包
        raise
    live, sha = json.loads(raw), hashlib.sha256(raw).hexdigest()
    if sha == pack: return None
    try: rec = json.loads(call(b + key(fr.key("first", sha)), raw=True))
    except (urllib.error.HTTPError, KeyError): rec = {}
    return dict(rec, version=live["version"], size={"bytes": live.get("bytes"), "download": live.get("download")})

def eyes(b, man):
    """看圖紀錄（R37）。回（缺什麼，要給協調者對的清單）。包的程式版本從包裡的 版本.txt 讀，不聽別人講"""
    if not seen.need(man["version"]): return [], []
    d = b"".join(gzip.decompress(x) if p.get("gz") else x for f in man["files"] if f["path"] == "版本.txt" for p in f["parts"] for x in [call(b + key("ue/" + p["url"]), raw=True)]); m = seen.re.search(r"\b[0-9a-f]{40}\b", d.decode("utf-8", "replace")); r = seen.load(man["version"])
    return ["R37 看圖：" + x for x in seen.judge(r, m.group(0) if m else "")], [seen.names(r)] if r["items"] else []

def check(go, why="", told="", said=""):
    b = base(); assert not call(b + "/domains/managed")["result"]["enabled"] and not call(b + "/domains/custom")["result"]["domains"], "這個 bucket 有公開網址，不可以放（有 F-14 模型）"
    have = listing(b); n = json.loads(call(b + key(NEXT), raw=True)); man = json.loads(n["manifest"]); want = {p["url"]: p["size"] for f in man["files"] for p in f["parts"]}; want[man["setup"]["url"]] = man["setup"]["size"]
    bad = [u for u, s in want.items() if u not in n["parts"] or have.get("ue/" + u) != (s, n["parts"][u][1])]; print("版本 %s：%d 片，%d 片不對%s" % (man["version"], len(want), len(bad), "：" + "、".join(bad[:5]) if bad else ""))
    if bad: raise SystemExit("沒有換清單，線上還是舊的")
    pack, got, state = hashlib.sha256(n["manifest"].encode()).hexdigest(), {}, {}; no = proofs(b, pack, got, state); old = before(b, man, pack)
    free, stop = waive(man["version"], said, state, man); no = [] if free else no + stop
    if free: got["first"] = {"version": man["version"], "size": {"bytes": man.get("bytes"), "download": man.get("download")}}; print("免測（沒有跑，不是跑過）：%s 沒跑全新開啟和核爆那兩份檢查，第一次編著色器會不會當掉、檢查要的記憶體和張數都沒有紀錄。依據：%s" % (man["version"], said))
    print("貼在下載連結旁：" + fr.line(got["first"] or {"version": man["version"], "size": {"bytes": man.get("bytes"), "download": man.get("download")}}))
    ask = fr.undecided(got["first"]) + ["核爆：" + x for x in fr.bumps(got["nuke"])] + [x for x in (fr.near(got["first"]),) if x]
    dim, items = eyes(b, man); no += dim; ask += items; print("看圖紀錄：" + ("%d 項，缺 %d 處" % (len(seen.load(man["version"])["items"]), len(dim)) if seen.need(man["version"]) else "0.61.3 起才要，這一包不看"))
    try: hot = json.loads(call(b + key(fr.key("heat", pack)), raw=True))
    except Exception as e: hot = None; print("讀不到掉幀紀錄：%s" % e)
    slow = fr.judge_heat(hot, pack); word = fr.heat_line(hot, pack); print("一起貼：" + word); print(fr.warm_line(got["first"]))
    if slow: ask += [word] + slow + ["掉幀：" + x for x in fr.bumps(hot)]      # 沒過不自己擋，要不要先上線由協調者決定
    if slow and fr.claims(why + "。" + told): no.append("R24 掉幀沒過，不可以說「修好」。照實寫還剩幾次")
    if ask: print("要協調者看過才放行：\n  " + "\n  ".join(ask) + ("\n  協調者：" + told if told else ""))
    if ask and not told: no.append("R22 上面幾項要先拿給協調者看，他回了再加 --seen=他的原話 重跑")
    if old:
        bad, blind = fr.worse(got["first"], old)
        if blind: print("跟上一包 %s 比不了的（其中一包沒量）：%s" % (old["version"], "、".join(blind)))
        if bad: print("比上一包 %s 大或慢超過一成：\n  %s" % (old["version"], "\n  ".join(bad)) + ("\n  說明：" + why if why else ""))
        if bad and not why: no.append("R22 比上一包大或慢超過一成，沒有說明。知道原因就加 --why=原因 重跑，不知道就先查；說明要一起貼給導演")
    print("上線要的紀錄：" + (("這包免測，沒有跑" if free else "都過") if not no else "沒過\n  " + "\n  ".join(no)))
    if no and go: raise SystemExit("沒有換清單，線上還是舊的。照上面補跑或修好，不要改關卡繞過")
    if go and free:      # 另外放，不放 opened、nuke：以後不會被當成過關紀錄
        d = json.dumps({"format": "AzrUntested1", "version": man["version"], "manifest_sha256": pack, "ran": {"first": False, "nuke": False, "heat": hot is not None}, "said": said, "by": "協調者准，依據導演這則", "seen": told}, ensure_ascii=False, indent=1).encode(); k = "ue/untested/%s.json" % pack
        room = r2_room.Room(); room.need([(BUCKET + "/" + k, len(d))]); room.put(BUCKET + "/" + k, d, "application/json"); assert call(b + key(k), raw=True) == d, "免測紀錄讀回來不一樣"
    if go: d = n["manifest"].encode(); room = r2_room.Room(); room.need([(BUCKET + "/" + LIVE, len(d))]); room.put(BUCKET + "/" + LIVE, d, "application/json"); assert call(b + key(LIVE), raw=True) == d, "清單讀回來不一樣"; print("上線了")

# 免測：協調者 2027-01-01 准，依據導演這則「改好，不用測試不用錄影，包遊戲給我」。只有這一版，下一包照舊要兩份紀錄
UNTESTED = {"0.61.2": ("cmsg_01L9yBdXPVuB4Ayt25crsJ8rHx7EzZd3aYBWzeCGWFHejB", "不用測試")}
def waive(version, said, state, man):
    """回（免不免，擋的理由）。state：first、nuke 各是 none（R2 回 404，真的沒有）、have（有紀錄）、error（讀不到，不知道有沒有）"""
    if not said: return False, []
    want = UNTESTED.get(version)
    if not want: return False, ["R20 %s 不准免測" % version]
    if not all(w in said for w in want): return False, ["R20 免測要附導演的原話和訊息編號"]
    if set(state.values()) != {"none"} or set(state) != {"first", "nuke"}: return False, ["R20 不是兩份都沒跑（%s），照紀錄判，不能免" % state]
    big = ["R22 「%s」%s MB，超過 %g，免測也不能免" % (fr.NAME[k][0], v, fr.LIMITS[k]) for k, v in (("install_mb", (man.get("bytes") or 1e99) / 1e6), ("download_mb", (man.get("download") or 1e99) / 1e6)) if v > fr.LIMITS[k]]
    return not big, big

def clean(go):
    b = base(); have = listing(b); man = json.loads(call(b + key(LIVE), raw=True)); keep = {"ue/" + p["url"] for f in man["files"] for p in f["parts"]} | {"ue/" + man["setup"]["url"], LIVE}
    if NEXT in have:
        n = json.loads(json.loads(call(b + key(NEXT), raw=True))["manifest"])
        if n["version"] != man["version"]: raise SystemExit("有 %s 等著上線，先不清" % n["version"])
    old = sorted(k for k in have if k not in keep and (k.startswith("ue/parts/") or k == NEXT)); print("%s 用不到的：%d 個，%.1f MB" % (man["version"], len(old), sum(have[k][0] for k in old) / 1e6))
    for k in old if go else []: call(b + key(k), method="DELETE")

def test():
    v, ok = "0.61.2", "導演「改好，不用測試不用錄影，包遊戲給我」 " + UNTESTED["0.61.2"][0]; none = {"first": "none", "nuke": "none"}; m = {"bytes": 2.75e9, "download": 2.5e9}
    rows = [("該免", v, ok, none, m, True), ("沒說免", v, "", none, m, False), ("下一包", "0.61.3", ok, none, m, False), ("上一包", "0.61.1", ok, none, m, False), ("沒附編號", v, "不用測試", none, m, False), ("沒附原話", v, UNTESTED[v][0], none, m, False),
            ("有核爆紀錄", v, ok, {"first": "none", "nuke": "have"}, m, False), ("有開過的紀錄", v, ok, {"first": "have", "nuke": "none"}, m, False), ("網路壞了", v, ok, {"first": "error", "nuke": "none"}, m, False), ("少查一份", v, ok, {"first": "none"}, m, False),
            ("裝好太大", v, ok, none, dict(m, bytes=fr.LIMITS["install_mb"] * 1e6 + 1e6), False), ("下載太大", v, ok, none, dict(m, download=fr.LIMITS["download_mb"] * 1e6 + 1e6), False), ("沒寫大小", v, ok, none, {}, False)]
    bad = [n for n, ver, s, st, mm, want in rows if waive(ver, s, st, mm)[0] != want or (not want and s and not waive(ver, s, st, mm)[1])]; print("免測自我測試 %d 項，%s" % (len(rows), "不對：" + "、".join(bad) if bad else "都對")); sys.exit(1 if bad else 0)

if __name__ == "__main__":
    a = [x for x in sys.argv[1:] if x != "--go" and not x.startswith(("--why=", "--seen=", "--untested="))]; go = "--go" in sys.argv; why = "".join(x[6:].strip() for x in sys.argv if x.startswith("--why=")); told = "".join(x[7:].strip() for x in sys.argv if x.startswith("--seen=")); said = "".join(x[11:].strip() for x in sys.argv if x.startswith("--untested="))
    if a[:1] == ["send"] and len(a) == 3: send(a[1], a[2])
    elif a == ["check"]: check(go, why, told, said)
    elif a == ["test"]: test()
    elif a == ["clean"]: clean(go)
    else: raise SystemExit(__doc__)
