# -*- coding: utf-8 -*-
"""Unreal 安裝版放上私人 bucket（azr-private/ue/…），分兩段，線上不會新舊混合：
  python -I r2_ue.py send <Make.exe 的輸出> <wrangler.js>   ROG：用已登入的 wrangler 傳分片，最後傳「等著上線」的清單。中途停掉再跑一次會接著傳
  python -I r2_ue.py check [--go]                          雲端：逐片核對大小和 MD5，全對、而且這一包有 release.py first 和 nuke 的過關紀錄，才換 ue/manifest.json。沒加 --go 只核對
  python -I r2_ue.py clean [--go]                          雲端：新版確認能玩以後，刪掉現在這版用不到的分片
雲端用 Cloudflare API（環境已接好憑證，或環境變數 CLOUDFLARE_API_TOKEN，不寫進檔案）。裡面有導演的 F-14 模型，所以 check 會先確認 bucket 沒有公開網址。"""
import concurrent.futures as cf, hashlib, json, os, sys, urllib.error, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import first_run as fr, r2_room      # -I 不會自己找隔壁的檔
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

def proofs(b, pack, got):
    """這一包（認清單的 sha256）真的開過、核爆沒有整片死白的紀錄。讀不到就是沒有，沒有就是沒過"""
    no = []
    for kind in ("first", "nuke"):
        try: rec = json.loads(call(b + key(fr.key(kind, pack)), raw=True))
        except Exception as e: rec = None; print("讀不到 %s：%s" % (fr.key(kind, pack), e))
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

def check(go, why="", seen=""):
    b = base(); assert not call(b + "/domains/managed")["result"]["enabled"] and not call(b + "/domains/custom")["result"]["domains"], "這個 bucket 有公開網址，不可以放（有 F-14 模型）"
    have = listing(b); n = json.loads(call(b + key(NEXT), raw=True)); man = json.loads(n["manifest"]); want = {p["url"]: p["size"] for f in man["files"] for p in f["parts"]}; want[man["setup"]["url"]] = man["setup"]["size"]
    bad = [u for u, s in want.items() if u not in n["parts"] or have.get("ue/" + u) != (s, n["parts"][u][1])]; print("版本 %s：%d 片，%d 片不對%s" % (man["version"], len(want), len(bad), "：" + "、".join(bad[:5]) if bad else ""))
    if bad: raise SystemExit("沒有換清單，線上還是舊的")
    pack, got = hashlib.sha256(n["manifest"].encode()).hexdigest(), {}; no = proofs(b, pack, got); old = before(b, man, pack)
    print("貼在下載連結旁：" + fr.line(got["first"] or {"version": man["version"], "size": {"bytes": man.get("bytes"), "download": man.get("download")}}))
    ask = fr.undecided(got["first"]) + ["核爆：" + x for x in fr.bumps(got["nuke"])] + [x for x in (fr.near(got["first"]),) if x]
    try: hot = json.loads(call(b + key(fr.key("heat", pack)), raw=True))
    except Exception as e: hot = None; print("讀不到掉幀紀錄：%s" % e)
    slow = fr.judge_heat(hot, pack); word = fr.heat_line(hot, pack); print("一起貼：" + word); print(fr.warm_line(got["first"]))
    if slow: ask += [word] + slow + ["掉幀：" + x for x in fr.bumps(hot)]      # 沒過不自己擋，要不要先上線由協調者決定
    if slow and fr.claims(why + "。" + seen): no.append("R24 掉幀沒過，不可以說「修好」。照實寫還剩幾次")
    if ask: print("要協調者看過才放行：\n  " + "\n  ".join(ask) + ("\n  協調者：" + seen if seen else ""))
    if ask and not seen: no.append("R22 上面幾項要先拿給協調者看，他回了再加 --seen=他的原話 重跑")
    if old:
        bad, blind = fr.worse(got["first"], old)
        if blind: print("跟上一包 %s 比不了的（其中一包沒量）：%s" % (old["version"], "、".join(blind)))
        if bad: print("比上一包 %s 大或慢超過一成：\n  %s" % (old["version"], "\n  ".join(bad)) + ("\n  說明：" + why if why else ""))
        if bad and not why: no.append("R22 比上一包大或慢超過一成，沒有說明。知道原因就加 --why=原因 重跑，不知道就先查；說明要一起貼給導演")
    print("開過、核爆的紀錄：" + ("都過" if not no else "沒過\n  " + "\n  ".join(no)))
    if no and go: raise SystemExit("沒有換清單，線上還是舊的。照上面補跑或修好，不要改關卡繞過")
    if go: d = n["manifest"].encode(); room = r2_room.Room(); room.need([(BUCKET + "/" + LIVE, len(d))]); room.put(BUCKET + "/" + LIVE, d, "application/json"); assert call(b + key(LIVE), raw=True) == d, "清單讀回來不一樣"; print("上線了")

def clean(go):
    b = base(); have = listing(b); man = json.loads(call(b + key(LIVE), raw=True)); keep = {"ue/" + p["url"] for f in man["files"] for p in f["parts"]} | {"ue/" + man["setup"]["url"], LIVE}
    if NEXT in have:
        n = json.loads(json.loads(call(b + key(NEXT), raw=True))["manifest"])
        if n["version"] != man["version"]: raise SystemExit("有 %s 等著上線，先不清" % n["version"])
    old = sorted(k for k in have if k not in keep and (k.startswith("ue/parts/") or k == NEXT)); print("%s 用不到的：%d 個，%.1f MB" % (man["version"], len(old), sum(have[k][0] for k in old) / 1e6))
    for k in old if go else []: call(b + key(k), method="DELETE")

if __name__ == "__main__":
    a = [x for x in sys.argv[1:] if x != "--go" and not x.startswith(("--why=", "--seen="))]; go = "--go" in sys.argv; why = "".join(x[6:].strip() for x in sys.argv if x.startswith("--why=")); seen = "".join(x[7:].strip() for x in sys.argv if x.startswith("--seen="))
    if a[:1] == ["send"] and len(a) == 3: send(a[1], a[2])
    elif a == ["check"]: check(go, why, seen)
    elif a == ["clean"]: clean(go)
    else: raise SystemExit(__doc__)
