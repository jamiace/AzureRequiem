# -*- coding: utf-8 -*-
"""看圖紀錄（R37）：導演點名的每一項，要有沒參與的人看過這一包程式拍的停格、說「過」，r2_ue.py check --go 才換上線。0.61.3 起。
起因：2027-01-01 的光束，做的人自己寫「過」，沒人看整張畫面就交給導演。導演：「到底要怎樣才能把寫下來的東西好好的去進行」
  python3 -I tools/ue/pc/seen.py ask  <版號> <導演的訊息編號> "<點名的那件事>"          誰都可以加，一件一項
  python3 -I tools/ue/pc/seen.py shot <版號> <第幾項> <拍的時候的程式版本> <這項的提交,提交> <停格…>   交圖。重交一次，之前的結論就作廢
  python3 -I tools/ue/pc/seen.py see  <版號> <第幾項> 過|退回 "<整張看到什麼>"          沒參與的人看完整張才寫
  python3 -I tools/ue/pc/seen.py list <版號> [包的程式版本]                              看還缺什麼
  python3 -I tools/ue/pc/seen.py test                                                   故意弄錯，確認擋得住
誰交圖、誰看，程式自己記工作階段編號，不用手填；誰做的看提交訊息的 Claude-Session。圖放共用資料夾，紀錄在那裡的 看圖紀錄/<版號>.json。
擋不了的：存心改紀錄檔的人；一開始就沒寫進去的項目（check 會把清單印給協調者對）。"""
import hashlib, json, os, re, subprocess, sys, time
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
STORE, FROM = "/mnt/project-files/Azure_Requiem/看圖紀錄", (0, 61, 3)
CODE = ("ue/Source", "ue/Shaders", "ue/Config", "ue/Scripts", "ue/AzureRequiem.uproject")      # 這幾處一樣，畫面就是同一版；只改文件、工具不用重拍

def need(ver):
    """0.61.3 起才要。版號看不懂就當作要"""
    m = re.match(r"(\d+)\.(\d+)\.(\d+)$", ver); return not m or tuple(map(int, m.groups())) >= FROM
def path(ver, store=None): return os.path.join(store or STORE, re.sub(r"[^\w.]", "_", ver) + ".json")
def load(ver, store=None):
    try: return json.load(open(path(ver, store), encoding="utf-8"))
    except FileNotFoundError: return {"version": ver, "items": []}
def save(r, store=None):
    p = path(r["version"], store); os.makedirs(os.path.dirname(p), exist_ok=True); open(p + ".tmp", "w", encoding="utf-8").write(json.dumps(r, ensure_ascii=False, indent=1) + "\n"); os.replace(p + ".tmp", p)
def me():
    s = os.environ.get("CLAUDE_CODE_REMOTE_SESSION_ID", "").split("_")[-1]
    if not s: raise SystemExit("認不出是哪個工作階段，不能寫紀錄。請在專案的雲端 thread 裡跑")
    return s
def git(*a, repo=ROOT): return subprocess.run(["git", "-c", "core.quotepath=off", *a], cwd=repo, capture_output=True, check=True, timeout=120).stdout.decode("utf-8", "replace").strip()
def full(c, repo=ROOT):
    """完整的提交編號；這裡沒有就先 fetch 一次，還是沒有就回空的"""
    for again in (0, 1):
        try: return git("rev-parse", "-q", "--verify", c + "^{commit}", repo=repo)
        except subprocess.CalledProcessError: again or subprocess.run(["git", "fetch", "-q", "origin"], cwd=repo, capture_output=True, timeout=300)
    return ""
def code(c, repo): return git("ls-tree", "-r", c, "--", *CODE, repo=repo)
def sha(p): return hashlib.sha256(open(p, "rb").read()).hexdigest()
def picture(p):
    """真的是圖，不是空檔或改名的"""
    with open(p, "rb") as f: h = f.read(12)
    return os.path.getsize(p) > 5000 and (h[:8] == b"\x89PNG\r\n\x1a\n" or h[:3] == b"\xff\xd8\xff" or h[:4] == b"RIFF" and h[8:] == b"WEBP")

def judge(r, pack, repo=ROOT):
    """r：紀錄；pack：這一包的程式版本（讀包裡的 版本.txt）。回還缺什麼，空的才能上線"""
    if not r.get("items"): return ["沒有看圖紀錄：導演這一包點名的項目一項都沒寫"]
    top = full(pack, repo) if pack else ""
    if not top: return ["不知道這一包是哪個程式版本（%s），不能核對停格" % (pack or "包裡沒有 版本.txt")]
    no, same = [], {}
    for i, x in enumerate(r["items"], 1):
        bad = lambda s: no.append("第 %d 項「%s」：%s" % (i, x.get("what", ""), s)); pics = x.get("shots") or {}; who = {x.get("shot_by")}
        if not str(x.get("what", "")).strip() or not re.match(r"cmsg_\w{20,}$", str(x.get("message", ""))): bad("沒寫清楚是什麼，或沒附導演的訊息編號")
        if not pics: bad("沒有停格")
        for p, h in pics.items():
            n = os.path.basename(p)
            if not os.path.isfile(p): bad("停格不見了：" + n)
            elif not picture(p): bad("不是圖檔：" + n)
            elif sha(p) != h: bad("交圖以後被換過，要重交重看：" + n)
        c = full(str(x.get("shot_commit") or "沒寫"), repo) if pics else ""
        if pics and c not in same: same[c] = bool(c) and code(c, repo) == code(top, repo)
        if pics and not same[c]: bad("停格是 %s 拍的，和這一包 %s 的程式不一樣" % (x.get("shot_commit"), top[:8]))
        if not x.get("commits"): bad("沒寫是哪幾個提交做的，不知道誰做的")
        for k in x.get("commits") or []:
            f = full(k, repo)
            if not f or subprocess.run(["git", "merge-base", "--is-ancestor", f, top], cwd=repo, capture_output=True, timeout=60).returncode: bad("提交 %s 不在這一包裡" % k); continue
            s = re.findall(r"^Claude-Session:\s*\S*session_(\w+)", git("log", "-1", "--format=%B", f, repo=repo), re.M); who.update(s); s or bad("提交 %s 沒寫是哪個 thread 做的" % k)
        v = x.get("verdict")
        if not v: bad("還沒有人看")
        elif not x.get("seen_by") or x["seen_by"] in who: bad("看的人就是做的人（或交圖的人），要換沒參與的人看")
        elif v != "過": bad("退回：" + str(x.get("note", "")))
        elif not str(x.get("note", "")).strip(): bad("沒寫看到什麼")
    return no
def names(r): return "點名的 %d 項，有沒有漏：%s" % (len(r["items"]), "；".join("%s（…%s）" % (x.get("what"), str(x.get("message"))[-6:]) for x in r["items"]))

def item(r, n):
    if not n.isdigit() or not 0 < int(n) <= len(r["items"]): raise SystemExit("沒有第 %s 項，先用 list 看" % n)
    return r["items"][int(n) - 1]
def write(a, store=None):
    r, now = load(a[1], store), time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    if a[0] == "ask" and len(a) == 4:
        if not re.match(r"cmsg_\w{20,}$", a[2]) or not a[3].strip(): raise SystemExit("要附導演的訊息編號（cmsg_…）和點名的那件事")
        r["items"].append({"what": a[3].strip(), "message": a[2], "asked_by": me()}); print("第 %d 項" % len(r["items"]))
    elif a[0] == "shot" and len(a) > 5:
        x = item(r, a[2]); lost = [p for p in a[5:] if not os.path.isfile(p) or not picture(p)]
        if lost: raise SystemExit("找不到，或不是圖檔：" + "、".join(lost))
        for k in ("verdict", "note", "seen_by", "seen_at"): x.pop(k, None)
        x.update(shot_commit=a[3], commits=[c for c in a[4].split(",") if c], shots={os.path.abspath(p): sha(p) for p in a[5:]}, shot_by=me(), shot_at=now)
    elif a[0] == "see" and len(a) == 5 and a[3] in ("過", "退回") and a[4].strip():
        x = item(r, a[2])
        if not x.get("shots"): raise SystemExit("這一項還沒有停格")
        if x.get("shot_by") == me(): raise SystemExit("圖是你交的，要換沒參與的人看")
        x.update(verdict=a[3], note=a[4].strip(), seen_by=me(), seen_at=now)
    else: raise SystemExit(__doc__)
    save(r, store)

def test():
    import copy, tempfile
    n, lost = [0], []
    def expect(name, no, want):
        n[0] += 1; ok = not no if want is None else any(want in x for x in no); print("  %s：%s%s" % ("擋住" if no else "放行", name, "（%s）" % no[0] if no else "") + ("" if ok else "　←不對")); ok or lost.append(name)
    with tempfile.TemporaryDirectory() as d:
        repo, store = d + "/repo", d + "/store"; os.makedirs(repo + "/ue/Source"); git("init", "-q", repo=repo); was = os.environ.get("CLAUDE_CODE_REMOTE_SESSION_ID")
        def commit(f, text, who):
            open(os.path.join(repo, f), "w").write(text); git("add", "-A", repo=repo); git("-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "x" + ("\n\nClaude-Session: https://claude.ai/code/session_" + who if who else ""), repo=repo); return git("rev-parse", "HEAD", repo=repo)
        def act(who, *a): os.environ["CLAUDE_CODE_REMOTE_SESSION_ID"] = "cse_" + who; write(a, store)
        def refuse(name, who, *a):
            try: act(who, *a); expect(name, [], "")
            except SystemExit as e: expect(name, [str(e)], "")
        old = commit("ue/Source/a.cpp", "1", "Maker"); mine = commit("ue/Source/a.cpp", "2", "Maker"); other = commit("ue/Source/b.cpp", "1", "Other"); anon = commit("ue/Source/c.cpp", "1", ""); pack = commit("readme.md", "1", "Other")
        git("checkout", "-q", "-b", "side", old, repo=repo); out = commit("ue/Source/d.cpp", "1", "Maker"); msg = "cmsg_" + "A" * 24; pic = [d + "/%d.png" % i for i in range(2)]
        for p in pic: open(p, "wb").write(b"\x89PNG\r\n\x1a\n" + os.urandom(6000))
        act("Boss", "ask", "0.61.3", msg, "光束三圈"); act("Boss", "ask", "0.61.3", msg, "尾流高度")
        act("Maker", "shot", "0.61.3", "1", anon, mine, pic[0]); act("Pack", "shot", "0.61.3", "2", pack, other, pic[1]); act("Eye", "see", "0.61.3", "1", "過", "三圈分得開"); act("Eye", "see", "0.61.3", "2", "過", "跟翼尖同高")
        good = load("0.61.3", store); J = lambda r, c=pack: judge(r, c, repo)
        def but(**k): r = copy.deepcopy(good); r["items"][0].update(k); return r
        expect("兩項都有別人看過（之後只改過文件）", J(good), None); expect("沒有紀錄", J(load("0.61.9", store)), "一項都沒寫")
        r = copy.deepcopy(good); r["items"].append({"what": "裂口黑", "message": msg}); expect("少一項：點名了，沒拍沒看", J(r), "沒有停格")
        expect("停格檔不在", J(but(shots={d + "/沒有.png": "0"})), "不見了"); expect("一張停格都沒有", J(but(shots={})), "沒有停格"); expect("做的人自己看", J(but(seen_by="Maker")), "看的人就是做的人")
        expect("別人交圖，做的人自己看", J(but(shot_by="Pack", seen_by="Maker")), "看的人就是做的人"); expect("交圖的人自己看", J(but(shot_by="Eye")), "看的人就是做的人"); expect("沒寫誰看的", J(but(seen_by="")), "看的人就是做的人")
        expect("退回", J(but(verdict="退回", note="裂口還是黑的")), "退回"); expect("還沒看", J(but(verdict="")), "還沒有人看"); expect("沒寫看到什麼", J(but(note=" ")), "沒寫看到什麼"); expect("沒附訊息編號", J(but(message="")), "訊息編號")
        expect("舊版拍的停格", J(but(shot_commit=old)), "不一樣"); expect("停格沒寫版本", J(but(shot_commit="")), "不一樣"); expect("做的那筆沒進這一包", J(but(commits=[out])), "不在這一包"); expect("看不出誰做的", J(but(commits=[anon])), "沒寫是哪個 thread"); expect("沒寫是哪筆做的", J(but(commits=[])), "不知道誰做的")
        expect("不知道包是哪一版", J(good, ""), "哪個程式版本"); refuse("交圖的人用指令自己看", "Maker", "see", "0.61.3", "1", "過", "很好"); refuse("交不存在的圖", "Maker", "shot", "0.61.3", "1", pack, mine, d + "/沒有.png")
        act("Maker", "shot", "0.61.3", "1", pack, mine, pic[0]); expect("看過以後重交圖，舊結論作廢", J(load("0.61.3", store)), "還沒有人看")
        open(pic[1], "ab").write(b"!"); expect("看過以後圖被換掉", J(good), "被換過"); open(pic[1], "wb").write(b"x" * 9000); expect("假圖檔", J(good), "不是圖檔")
        for v, w in (("0.61.2", False), ("0.60.9", False), ("0.61.3", True), ("0.62.0", True), ("1.0.0", True), ("怪版號", True)): n[0] += 1; need(v) == w or lost.append("版號 " + v)
        os.environ.pop("CLAUDE_CODE_REMOTE_SESSION_ID", None); was and os.environ.update(CLAUDE_CODE_REMOTE_SESSION_ID=was)
    print("看圖紀錄自我測試：%d 種，%s" % (n[0], "全部正確" if not lost else "不對的：" + "、".join(lost))); return 2 if lost else 0

def main(a):
    if a == ["test"]: return test()
    if a[:1] == ["list"] and len(a) in (2, 3):
        r = load(a[1]); [print("%d. %s　停格 %d 張　%s" % (i, x["what"], len(x.get("shots") or {}), x.get("verdict") or "還沒看")) for i, x in enumerate(r["items"], 1)]; no = judge(r, a[2] if len(a) > 2 else "HEAD"); print("\n".join(no) or "都過"); return 2 if no else 0
    if len(a) > 2: write(a); print("記好了：" + path(a[1])); return 0
    print(__doc__); return 2
if __name__ == "__main__":
    for s in (sys.stdout, sys.stderr): s.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main(sys.argv[1:]))
