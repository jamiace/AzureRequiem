# -*- coding: utf-8 -*-
"""上線前的兩份機器紀錄：這一包真的開過（R20）、核爆沒有整片死白（R21）。release.py first／nuke 會叫這支去做，r2_ue.py check --go 沒看到就不換上線。
  python -I first_run.py judge <紀錄.json> <manifest.json>     只判定：每一項過或沒過
  python -I first_run.py test                                  故意弄錯每一項，確認真的會擋（約 10 秒，不用 Windows）
  python -I first_run.py restore                               把搬開的著色器快取放回（測到一半斷電才需要，平常自己會放）
紀錄認的是檔案內容（清單的 sha256），不是版本號：重包一次就要重跑一次。這是自己電腦上的關卡，存心要造假擋不住；它擋的是忘記、漏跑、拿別包的紀錄來用。
清著色器快取：不刪，也不用 Unreal 的 -clearPSODriverCache。快取是整台電腦的遊戲共用的，所以先搬到旁邊，測完一個一個放回。"""
import datetime, glob, hashlib, json, os, re, shutil, subprocess, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
# 上限。None＝還沒訂，一律擋，不會默默放行。改這裡要單獨一個 commit；放寬要先拿給協調者看（gate.py R31、R32 會擋）
LIMITS = {
    "shaders_most": None,       # 畫面上「還剩幾個」最多到幾個。等「修好遊戲編譯著色器時當掉」查完再訂
    "compile_sec": None,        # 從點下去到編完幾秒。同上
    # 導演 12-29 20:32「你他媽編譯最多只能吃4GB」（cmsg_01L9yBdXPVuB4Ayt25crsJ8rT7qPVJW7ZsTGs8TFgqfG2h）。不可放寬，gate.py 的 VALUES 釘住
    # 怎麼量【我們的算法】：編完以前整個遊戲要過的最高記憶體（commit）減掉飛行那一分鐘的最低值＝編譯多吃的。整個遊戲的最高值另外印出來
    "compile_mem_mb": 4096,
    "fly_sec": 60,              # 編完以後至少飛幾秒（協調者 12-29 訂的一分鐘）
    "white_after_sec": 3.0,     # 引爆後幾秒內允許全白（閃光；程式自己 1.8 秒退完，12-29 白天的錄影到 3.1 秒才低於一成）【我們訂的】
    "white_most": .10,          # 之後每一張死白的面積不可以超過幾成（好的停格最多 .008）【我們訂的】
    "nuke_until_sec": 145,      # 要一路看到引爆後幾秒（火光約 136 秒退完）
    "nuke_gap_sec": .5,         # 相鄰兩張最多差幾秒，中間漏拍就不算連續
}
TIMES = {"noon": 12.0, "dusk": 17.75, "night": 22.0}; ZH = {"noon": "白天", "dusk": "日落", "night": "夜裡"}
STUCK, LONGEST = 300, 3600      # 遊戲幾秒沒寫紀錄算卡死、整段最多幾秒【我們訂的】

def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 22), b""): h.update(b)
    return h.hexdigest()
def man_sha(p): return hashlib.sha256(open(p, encoding="utf-8").read().encode()).hexdigest()      # 和 r2_ue.py 上線時算的同一種
def now(): return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
def key(kind, pack): return "ue/%s/%s.json" % ({"first": "opened", "nuke": "nuke"}[kind], pack)

# ---------- 判定（ROG 和雲端用同一份，只看原始數字，不看紀錄自己寫的過不過） ----------
def num(d, k):
    v = d.get(k) if isinstance(d, dict) else None
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v else None
def judge(rec, kind, pack, lim=None):
    """回沒過的理由；空的＝過"""
    lim = LIMITS if lim is None else lim; who = "R20" if kind == "first" else "R21"; no = []; bad = lambda s: no.append("%s %s" % (who, s))
    if not isinstance(rec, dict) or rec.get("format") != "AzrGate1" or rec.get("kind") != kind: return ["%s 沒有紀錄，或不是這種紀錄。在 ROG 跑 release.py %s" % (who, kind)]
    if rec.get("manifest_sha256") != pack: bad("紀錄是別包的（清單雜湊不同）")
    if rec.get("same_files") is not True: bad("沒有核對過開的那份和要上線的是同一包")
    if rec.get("error"): bad("跑到一半停了：" + str(rec["error"])[:300])
    if kind == "first":
        g, f = rec.get("game") or {}, rec.get("fresh") or {}
        def cap(k, name, unit):
            v = num(g, k)
            if v is None or v < 0: bad("沒有量到「%s」" % name)
            elif lim[k] is None: bad("「%s」這次 %g %s，但上限還沒訂，不能放行" % (name, v, unit))
            elif v > lim[k]: bad("「%s」%g %s，超過 %g" % (name, v, unit, lim[k]))
        if not num(f, "new_bytes") or f["new_bytes"] <= 0: bad("著色器快取沒有長出新檔，看不出是全新狀態")
        if f.get("restored") is not True: bad("搬開的著色器快取沒有全部放回")
        if not num(g, "shaders_most"): bad("編了 0 個著色器，不像全新狀態")
        cap("shaders_most", "要編幾個", "個"); cap("compile_sec", "編多久", "秒"); cap("compile_mem_mb", "編譯吃的記憶體", "MB")
        if (num(g, "fly_sec") or 0) < lim["fly_sec"]: bad("只飛了 %g 秒，要 %g 秒" % (num(g, "fly_sec") or 0, lim["fly_sec"]))
        if g.get("clean_exit") is not True or rec.get("exit_code") != 0: bad("沒有正常離開（結束碼 %s）" % rec.get("exit_code"))
        return no
    runs = rec.get("runs") if isinstance(rec.get("runs"), dict) else {}
    for t, hour in TIMES.items():
        r = runs.get(t) or {}; fr = r.get("frames") if isinstance(r.get("frames"), list) else []; name = ZH[t]
        try: fr = sorted((float(a), float(b)) for a, b in fr)      # (引爆後幾秒, 死白幾成)
        except (TypeError, ValueError): fr = []
        if r.get("hour") != hour or not fr: bad(name + "：沒有拍"); continue
        if any(w < 0 for _, w in fr): bad(name + "：有圖讀不到")
        if fr[0][0] > lim["nuke_gap_sec"]: bad("%s：引爆後 %.1f 秒才開始拍" % (name, fr[0][0]))
        if fr[-1][0] < lim["nuke_until_sec"]: bad("%s：只拍到引爆後 %.0f 秒，火光還沒退完" % (name, fr[-1][0]))
        gap = max([(b[0] - a[0], a[0]) for a, b in zip(fr, fr[1:])] or [(0, 0)])
        if gap[0] > lim["nuke_gap_sec"] + 1e-6: bad("%s：引爆後 %.1f 秒那裡漏拍 %.1f 秒，不算連續" % (name, gap[1], gap[0]))
        if not any(w > .5 for s, w in fr if 0 <= s <= lim["white_after_sec"]): bad(name + "：整段沒看到閃光，核彈可能沒引爆")
        late = [(w, s) for s, w in fr if s > lim["white_after_sec"] and w > lim["white_most"]]
        if late: bad("%s：引爆 %g 秒以後還有 %d 張死白超過 %.0f%%，最嚴重在 %.1f 秒（%.0f%%）" % (name, lim["white_after_sec"], len(late), 100 * lim["white_most"], max(late)[1], 100 * max(late)[0]))
    if rec.get("exit_code") != 0: bad("沒有正常離開（結束碼 %s）" % rec.get("exit_code"))
    return no

# ---------- 開的那份和要上線的是不是同一包 ----------
def same(root, man):
    """逐檔逐片比內容；多檔、少檔、不同都算不是同一包。跳過的檔和 Make.cs 一樣"""
    want = {f["path"]: f["parts"] for f in man["files"]}; wrong = []
    have = {os.path.relpath(os.path.join(a, x), root).replace(os.sep, "/") for a, _, b in os.walk(root) for x in b}; have = {p for p in have if not (p.lower().endswith(".pdb") or p.startswith("Manifest_") or "/Saved/" in p)}
    for p in sorted(have ^ set(want)): wrong.append(p + ("（清單沒有）" if p in have else "（少了）"))
    for p in sorted(have & set(want)):
        with open(os.path.join(root, p), "rb") as f:
            if any(hashlib.sha256(f.read(x["bytes"])).hexdigest() != x["sha256"] for x in want[p]) or f.read(1): wrong.append(p + "（內容不同）")
    return wrong

# ---------- 著色器快取：搬開、放回 ----------
def caches(root):
    l = os.environ.get("LOCALAPPDATA", ""); low = l + "Low"
    return [d for d in (os.path.join(l, "NVIDIA", "DXCache"), os.path.join(l, "NVIDIA", "GLCache"), os.path.join(low, "NVIDIA", "PerDriverVersion", "DXCache"), os.path.join(l, "D3DSCache"), os.path.join(root, "AzureRequiem", "Saved") if root else "") if d and os.path.isdir(d)] if l else []
def stash_dir(): return os.path.join(os.environ.get("LOCALAPPDATA", ""), "AzrShaderCacheStash")
def files(d): return [os.path.join(a, x) for a, _, b in os.walk(d) for x in b]
class Stash:
    """搬開的每個檔先記在 moved.jsonl 再搬，斷電也放得回來"""
    def __init__(self, dirs, at=None):
        self.at = at or stash_dir(); self.dirs = dirs; self.locked = []; self.moved = self.bytes = 0
        if os.path.exists(os.path.join(self.at, "moved.jsonl")) and not Stash.back(self.at)[0]: raise RuntimeError("上次搬開的著色器快取還沒全部放回，先跑 first_run.py restore")
        os.makedirs(self.at, exist_ok=True)
        with open(os.path.join(self.at, "moved.jsonl"), "w", encoding="utf-8") as log:
            for d in dirs:
                for p in files(d):
                    n = os.path.join(self.at, "%06d" % self.moved); size = os.path.getsize(p); log.write(json.dumps([n, p]) + "\n"); log.flush()
                    try: os.rename(p, n); self.moved += 1; self.bytes += size
                    except OSError: self.locked.append(p)      # 別的程式正在用的那幾個搬不動，留在原地
        self.left = {p for d in dirs for p in files(d)}
    def fresh(self):
        """開完遊戲以後長出多少新檔"""
        new = [p for d in self.dirs for p in files(d) if p not in self.left and os.sep + "Saved" + os.sep not in p]
        return {"moved_files": self.moved, "moved_bytes": self.bytes, "locked_files": len(self.locked), "new_files": len(new), "new_bytes": sum(os.path.getsize(p) for p in new)}
    @staticmethod
    def back(at=None):
        """放回去：同名的新檔換回舊檔。回（有沒有全部放回, 放回幾個）"""
        at = at or stash_dir(); log = os.path.join(at, "moved.jsonl"); n = 0; left = []
        if not os.path.exists(log): return True, 0
        for l in open(log, encoding="utf-8"):
            a, b = json.loads(l)
            if not os.path.exists(a): continue
            try: os.makedirs(os.path.dirname(b), exist_ok=True); os.replace(a, b); n += 1
            except OSError: left.append(l)
        if left: open(log, "w", encoding="utf-8").writelines(left); return False, n
        os.remove(log)
        try: os.rmdir(at)
        except OSError: pass
        return True, n

# ---------- 真的跑 ----------
def base(kind, man_path, root):
    man = json.load(open(man_path, encoding="utf-8")); wrong = same(root, man); note = os.path.join(root, "版本.txt")
    r = {"format": "AzrGate1", "kind": kind, "manifest_sha256": man_sha(man_path), "version": man["version"], "started": now(), "tool_sha256": sha(os.path.abspath(__file__)), "same_files": not wrong, "commit": (re.findall(r"\b[0-9a-f]{40}\b", open(note, encoding="utf-8-sig").read()) or [""])[0] if os.path.exists(note) else ""}
    if wrong: r["error"] = "開的那份和要上線的不是同一包：" + "、".join(wrong[:5])
    return r
def peek(p):
    try: return json.load(open(p, encoding="utf-8"))
    except (OSError, ValueError): return None
def first(open_game, man_path, root, tmp, say=print, dirs=None, at=None, beat=1.0, stuck=STUCK, longest=LONGEST):
    """open_game(參數…) 回一個有 alive()、close()、code() 的東西。不管成不成都回一份紀錄，快取一定放回"""
    r = base("first", man_path, root)
    if r.get("error"): return r
    note = os.path.join(tmp, "run.json"); os.makedirs(tmp, exist_ok=True)
    if os.path.exists(note): os.remove(note)
    st = None
    try:
        st = Stash(caches(root) if dirs is None else dirs, at); say("著色器快取先搬開 %d 個（%.0f MB），%d 個別的程式在用、沒動" % (st.moved, st.bytes / 1e6, len(st.locked)))
        g = open_game("-AzrUnfocused", "-AzrStickTest", "-AzrTestStraight", "-AzrRunRecord=" + note); t0 = seen = time.time(); was = told = None
        while True:
            time.sleep(beat); d = peek(note); t = time.time()
            if d and d != was: was, seen = d, t; r["game"] = d
            if d and d.get("stage") != told: told = d.get("stage"); say("%4.0f 秒：%s" % (t - t0, {"compile": "開始編著色器", "ready": "編完了，編了 %s 個、%s 秒，整個遊戲最高 %s MB" % (d.get("shaders_most"), d.get("compile_sec"), d.get("compile_peak_mb")), "fly": "在飛了"}.get(told, told)))
            if not g.alive(): r["error"] = "遊戲自己不見了（停在 %s，還剩 %s 個著色器）" % ((was or {}).get("stage", "還沒開始"), (was or {}).get("shaders_left", "?")); break
            if (num(d, "fly_sec") or 0) >= LIMITS["fly_sec"] + 5: g.close(); break
            if t - seen > stuck: r["error"] = "%d 秒沒有動靜，遊戲卡死了，沒有強關" % stuck; break
            if t - t0 > longest: r["error"] = "超過 %d 秒還沒編完、飛滿" % longest; g.close(); break
        r["exit_code"] = g.code(); r["game"] = peek(note) or r.get("game")
    except (Exception, SystemExit) as e: r["error"] = "%s: %s" % (type(e).__name__, e)
    finally:
        if st:
            time.sleep(min(beat, 1)); r["fresh"] = st.fresh(); r["fresh"]["restored"], n = Stash.back(st.at); say("著色器快取放回 %d 個%s" % (n, "" if r["fresh"]["restored"] else "，還有放不回去的，等遊戲關掉再跑 first_run.py restore"))
    r["ended"] = now(); return r

NUKE = ["-AzrUnfocused", "-AzrStickTest", "-AzrTestStraight", "-AzrBattle", "-AzrGod", "-AzrSeed=5", "-AzrTestAltM=6000", "-AzrTestNuke=1", "-AzrTestNukeKm=28", "-AzrTestNukeDeg=-8", "-AzrTestEye", "-AzrNoHud", "-AzrTestStep=0.5", "-AzrHoldTime", "-AzrSkySet=1", "-UseFixedTimeStep", "-FPS=5"]      # 鏡頭同核爆組的驗收機位（離爆心 28 公里、高 6,000 公尺）
FPS = 5
def white(folder, exe):
    out = subprocess.run([*exe, folder], capture_output=True, timeout=600, check=True).stdout.decode("utf-8", "replace"); fr = []
    for l in out.splitlines():
        n, v = l.rsplit("\t", 1); m = re.search(r"jet_([\d.]+)\.png$", n)
        if m and float(m.group(1)) >= 1: fr.append([round(float(m.group(1)) - 1, 2), float(v)])      # 第 1 秒引爆
    return fr
def nuke(open_game, man_path, root, tmp, exe, say=print, beat=2.0, stuck=STUCK, longest=LONGEST):
    r = base("nuke", man_path, root); r["runs"] = {}
    if r.get("error"): return r
    try:
        shutil.rmtree(tmp, ignore_errors=True); out = {t: os.path.join(tmp, t) for t in ("warm", *TIMES)}; [os.makedirs(d) for d in out.values()]; cmd = os.path.join(tmp, "go.txt"); secs = LIMITS["nuke_until_sec"] + 3
        open(cmd, "w", encoding="utf-8").write("\n".join(["run 12 %d 3 %s eye" % (FPS, out["warm"])] + ["run %g %d %d %s eye" % (h, FPS, secs, out[t]) for t, h in TIMES.items()] + ["quit"]))      # 第一顆會放錯地方，先放一顆不算的
        g = open_game(*NUKE, "-AzrTestCmd=" + cmd, "-AzrTestShots=" + out["warm"], "-AzrTestShotFps=%d" % FPS, "-AzrTestSecs=1"); t0 = seen = time.time(); was = -1
        while g.alive():
            time.sleep(beat); n = sum(len(os.listdir(d)) for d in out.values()); t = time.time()
            if n != was: was, seen = n, t
            if t - seen > stuck: r["error"] = "%d 秒沒有新的圖，遊戲卡死了，沒有強關" % stuck; break
            if t - t0 > longest: r["error"] = "超過 %d 秒還沒拍完" % longest; g.close(); break
        r["exit_code"] = g.code()
        for t, h in TIMES.items(): r["runs"][t] = {"hour": h, "frames": white(out[t], exe)}; say("%s：%d 張" % (ZH[t], len(r["runs"][t]["frames"])))
    except (Exception, SystemExit) as e: r["error"] = "%s: %s" % (type(e).__name__, e)
    r["ended"] = now(); return r

# ---------- 自我測試 ----------
FAKE = r'''
import json,os,sys,time
f=sys.argv[1]; how=sys.argv[2]; cache=sys.argv[3]; d={"format":"AzrRun1","stage":"compile","shaders_most":900,"shaders_left":900,"compile_mem_mb":3900,"compile_sec":-1,"fly_sec":0,"clean_exit":False}
w=lambda **k:(d.update(k),open(f+".t","w").write(json.dumps(d)),os.replace(f+".t",f),time.sleep(.12))
w()
if how!="cached": open(os.path.join(cache,"new.nvph"),"wb").write(b"x"*5000)
if how=="crash": sys.exit(3)
if how=="hang": time.sleep(6)
w(stage="ready",shaders_left=0,compile_sec=40)
for i in (20,66):
    w(stage="fly",fly_sec=i)
    if how=="die": os._exit(1)
while not os.path.exists(f+".quit"): time.sleep(.03)
if how=="dirty": os._exit(5)
w(clean_exit=True)
'''
def test():
    import tempfile
    lost, n = [], [0]; full = dict(LIMITS, shaders_most=1000, compile_sec=120)
    def expect(name, why, want):
        n[0] += 1; ok = (not why) if want is None else any(want in x for x in why); print("  %s：%s%s" % ("擋住" if why else "放行", name, "" if ok else "　←不對 %s" % why)); ok or lost.append(name)
    good = {"format": "AzrGate1", "kind": "first", "manifest_sha256": "a" * 64, "same_files": True, "exit_code": 0, "fresh": {"new_bytes": 9000, "restored": True}, "game": {"compile_mem_mb": 3900, "shaders_most": 900, "compile_sec": 80, "fly_sec": 66, "clean_exit": True}}
    def but(d, **k):
        d = json.loads(json.dumps(d))
        for a, v in k.items():
            t = d; *way, last = a.split("__")
            for w in way: t = t[w]
            t[last] = v
        return d
    J = lambda rec, kind="first", lim=full, man="a" * 64: judge(rec, kind, man, lim)
    expect("完整的開啟紀錄", J(good), None); expect("沒有紀錄", J(None), "沒有紀錄"); expect("拿別包的紀錄（版本號一樣、內容不同）", J(good, man="b" * 64), "別包"); expect("拿核爆紀錄充當", J(but(good, kind="nuke")), "沒有紀錄")
    expect("沒核對過是同一包", J(but(good, same_files=None)), "同一包"); expect("快取沒清（沒長出新檔）", J(but(good, fresh__new_bytes=0)), "全新狀態"); expect("快取沒放回", J(but(good, fresh__restored=False)), "放回"); expect("只飛 59 秒", J(but(good, game__fly_sec=59)), "只飛了"); expect("沒進到飛行", J(but(good, game__fly_sec=None)), "只飛了")
    expect("編到一半沒編完", J(but(good, game__compile_sec=-1)), "編多久"); expect("超過個數上限", J(but(good, game__shaders_most=4200)), "超過"); expect("超過時間上限", J(but(good, game__compile_sec=121)), "超過"); expect("ROG 開得起來，但編譯多吃 12 GB（0.60.6 那種）", J(but(good, game__compile_mem_mb=12200)), "超過"); expect("編譯吃 4097 MB", J(but(good, game__compile_mem_mb=4097)), "超過"); expect("沒量到編譯吃多少", J(but(good, game__compile_mem_mb=-1)), "沒有量到"); expect("上限還沒訂", J(good, lim=dict(full, shaders_most=None)), "還沒訂")
    expect("結束碼不是 0", J(but(good, exit_code=3)), "正常離開"); expect("沒走到正常離開", J(but(good, game__clean_exit=False)), "正常離開"); expect("手寫一個 ok 就想過", J({"format": "AzrGate1", "kind": "first", "ok": True}), "別包"); expect("跑到一半逾時", J(but(good, error="超過 3600 秒")), "停了")
    film = [[i / 5, 1.0 if i < 8 else .005] for i in range(0, 741)]; nk = {"format": "AzrGate1", "kind": "nuke", "manifest_sha256": "a" * 64, "same_files": True, "exit_code": 0, "runs": {t: {"hour": h, "frames": film} for t, h in TIMES.items()}}
    N = lambda rec: J(rec, "nuke"); expect("三個時刻都正常", N(nk), None)
    expect("夜裡引爆 12 秒後整片死白（0.60.4 那種）", N(but(nk, runs__night__frames=[[s, 1.0 if s > 12 else w] for s, w in film])), "夜裡：引爆"); expect("只有一格突然全白", N(but(nk, runs__noon__frames=[[s, .9 if abs(s - 19.6) < .01 else w] for s, w in film])), "白天：引爆"); expect("閃光退得太慢，4 秒還白", N(but(nk, runs__dusk__frames=[[s, 1.0 if s < 4 else w] for s, w in film])), "日落：引爆")
    expect("少拍夜裡", N(but(nk, runs__night=None)), "夜裡：沒有拍"); expect("只交幾張停格", N(but(nk, runs__noon__frames=[[1, 1.0], [32, 0], [60, 0], [146, 0]])), "漏拍"); expect("只拍到 60 秒", N(but(nk, runs__noon__frames=film[:301])), "還沒退完"); expect("核彈沒爆", N(but(nk, runs__noon__frames=[[s, 0] for s, _ in film])), "沒看到閃光"); expect("夜裡其實拍的是白天", N(but(nk, runs__night__hour=12.0)), "夜裡：沒有拍"); expect("有圖壞掉", N(but(nk, runs__noon__frames=film + [[148.2, -1]])), "讀不到")
    with tempfile.TemporaryDirectory() as tmp:      # 整段真的跑：假的遊戲程式、真的搬快取
        root, cache = os.path.join(tmp, "Windows"), os.path.join(tmp, "DXCache"); os.makedirs(root); os.makedirs(cache); open(os.path.join(root, "AzureRequiem.exe"), "wb").write(b"game" * 1000); fake = os.path.join(tmp, "fake.py"); open(fake, "w").write(FAKE)
        man = os.path.join(tmp, "manifest.json"); json.dump({"version": "0", "files": [{"path": "AzureRequiem.exe", "parts": [{"bytes": 4000, "sha256": hashlib.sha256(b"game" * 1000).hexdigest()}]}]}, open(man, "w"))
        class G:
            def __init__(s, how, *a): s.f = next(x for x in a if x.startswith("-AzrRunRecord=")).split("=", 1)[1]; [os.path.exists(x) and os.remove(x) for x in (s.f + ".quit",)]; s.p = subprocess.Popen([sys.executable, "-I", fake, s.f, how, cache])
            def alive(s): return s.p.poll() is None
            def close(s): open(s.f + ".quit", "w").close()
            def code(s):
                try: return s.p.wait(3)
                except subprocess.TimeoutExpired: return None
        for how, want in (("ok", None), ("crash", "不見了"), ("die", "不見了"), ("hang", "卡死"), ("cached", "全新狀態"), ("dirty", "正常離開")):
            for p in files(cache): os.remove(p)
            for i in range(3): open(os.path.join(cache, "old%d.nvph" % i), "w").write("舊的%d" % i)
            r = first(lambda *a: G(how, *a), man, root, os.path.join(tmp, "t"), say=lambda s: 0, dirs=[cache], at=os.path.join(tmp, "stash"), beat=.05, stuck=2 if how == "hang" else 30); expect("整段跑，遊戲 " + how, judge(r, "first", man_sha(man), full), want)
            if [open(os.path.join(cache, "old%d.nvph" % i)).read() for i in range(3)] != ["舊的%d" % i for i in range(3)]: lost.append("快取沒有原樣放回 " + how)
        def cannot(*a): raise SystemExit("90 秒沒有出現遊戲視窗")
        expect("視窗開不起來", judge(first(cannot, man, root, os.path.join(tmp, "t"), say=lambda s: 0, dirs=[cache], at=os.path.join(tmp, "stash")), "first", man_sha(man), full), "停了")
        open(os.path.join(root, "AzureRequiem.exe"), "ab").write(b"!"); expect("開的那份和要上線的差一個位元組", judge(first(cannot, man, root, os.path.join(tmp, "t"), say=lambda s: 0, dirs=[cache]), "first", man_sha(man), full), "同一包")
    # 真的入口：r2_ue.py check --go，雲端那頭換成假的。沒過就不可以寫到線上清單
    sys.path.insert(0, HERE); import contextlib, io, r2_ue
    text = json.dumps({"version": "1", "files": [{"path": "a", "parts": [{"url": "parts/x.bin", "size": 3}]}], "setup": {"url": "parts/s.bin", "size": 4}}); pack = hashlib.sha256(text.encode()).hexdigest(); ok1, ok2 = but(good, manifest_sha256=pack), but(nk, manifest_sha256=pack)
    for name, a, b, want in (("兩份紀錄都過", ok1, ok2, True), ("沒有開過的紀錄", None, ok2, False), ("沒有核爆紀錄", ok1, None, False), ("開過的是別包", good, ok2, False), ("核爆夜裡死白", ok1, but(ok2, runs__night__frames=[[s, 1.0] for s, _ in film]), False)):
        shop = {r2_ue.NEXT: json.dumps({"manifest": text, "parts": {"parts/x.bin": [3, "e"], "parts/s.bin": [4, "e"]}}).encode(), r2_ue.LIVE: b"old"}; shop.update({key(k, pack): json.dumps(v).encode() for k, v in (("first", a), ("nuke", b)) if v})
        def call(path, data=None, method="GET", raw=False):
            k = r2_ue.urllib.parse.unquote(path.split("/objects/")[1]) if "/objects/" in path else ""
            if method == "PUT": shop[k] = data; return
            if k: return shop[k]
            return {"result": {"enabled": False, "domains": []}}
        r2_ue.call, r2_ue.base, r2_ue.listing = call, lambda: "/b", lambda b: {"ue/parts/x.bin": (3, "e"), "ue/parts/s.bin": (4, "e")}; keep = dict(LIMITS); LIMITS.update(full); r2_ue.fr.LIMITS.update(full); out = io.StringIO(); stop = None
        with contextlib.redirect_stdout(out):
            try: r2_ue.check(True)
            except SystemExit as e: stop = str(e)
        LIMITS.update(keep); live = shop[r2_ue.LIVE] == text.encode(); expect("check --go：" + name, [] if live and not stop else ["沒上線" if not live and stop else "寫了線上卻又報錯"], None if want else "沒上線")
    print("自我測試：%d 種，%s" % (n[0], "全部正確" if not lost else "不對的：" + "、".join(lost))); return 2 if lost else 0

def main(a):
    if a == ["test"]: return test()
    if a == ["restore"]: ok, n = Stash.back(); print("放回 %d 個%s" % (n, "" if ok else "，還有放不回去的（有程式在用），等一下再跑")); return 0 if ok else 2
    if a[:1] == ["judge"] and len(a) == 3:
        r = json.load(open(a[1], encoding="utf-8")); no = judge(r, r.get("kind") if r.get("kind") in ("first", "nuke") else "first", man_sha(a[2])); print("過" if not no else "沒過：\n  " + "\n  ".join(no)); return 2 if no else 0
    print(__doc__); return 2
if __name__ == "__main__":
    for s in (sys.stdout, sys.stderr): s.reconfigure(encoding="utf-8", errors="replace")
    try: sys.exit(main(sys.argv[1:]))
    except Exception as e: print("關卡自己壞了，當作沒過：%s: %s" % (type(e).__name__, e), file=sys.stderr); sys.exit(2)
