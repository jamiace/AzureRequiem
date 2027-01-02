# -*- coding: utf-8 -*-
"""上線前的兩份機器紀錄：這一包真的開過（R20）、核爆沒有整片死白（R21）。release.py first／nuke 會叫這支去做，r2_ue.py check --go 沒看到就不換上線。
  python -I first_run.py judge <紀錄.json> <manifest.json>     只判定：每一項過或沒過
  python -I first_run.py test                                  故意弄錯每一項，確認真的會擋（約 10 秒，不用 Windows）
紀錄認的是檔案內容（清單的 sha256），不是版本號：重包一次就要重跑一次。這是自己電腦上的關卡，存心要造假擋不住；它擋的是忘記、漏跑、拿別包的紀錄來用。
全新狀態：顯示卡的著色器快取認執行檔，所以用硬連結做一份分身，執行檔換一個從沒用過的名字（12-29 ROG 實測：新名字 86.7 秒、最高 21.2 GB，同名第二次 19.8 秒、9.2 GB）。不刪、不搬、也不用 -clearPSODriverCache：快取是整台電腦的遊戲共用的。"""
import datetime, hashlib, json, os, re, shutil, subprocess, sys, time, uuid
HERE = os.path.dirname(os.path.abspath(__file__))
# 上限。None＝還沒訂，一律擋，不會默默放行。改這裡要單獨一個 commit；放寬要先拿給協調者看（gate.py R31、R32 會擋）
LIMITS = {
    "shaders_most": None,       # 畫面上「還剩幾個」最多到幾個。等「修好遊戲編譯著色器時當掉」查完再訂
    "compile_sec": None,        # 從點下去到編完幾秒。同上
    # 「能不能玩」（導演 12-29「沒把它當成一個要給人玩的遊戲來做」，cmsg_01L9yBdXPVuB4Ayt25crsJ8rEpH9KkSxQmZCgphEb66g5e）。
    # 他沒給數字的，以 Blade15（32 GB 記憶體、顯示卡 8 GB）開得順為準，建議值給協調者看過才填；沒填一律擋
    "install_mb": 2950,          # 裝好多大。導演 12-31 21:42 在卡片選「准,三關放同一包」（…YYVvZEvzkbfPkQVc2W1wP1，卡片寫下載 2.5、裝好 2.7 GB）；實際 2,676 再加一成是我們訂的
    "download_mb": 2670,         # 下載多大。同上；實際 2,424 再加一成是我們訂的
    "first_sec": 120,           # 全新狀態，從點下去到在飛幾秒（目標 90）【我們訂的】協調者 12-29
    "second_sec": 25,          # 同一個執行檔第二次開，幾秒在飛【我們訂的】協調者 12-29
    "slowest_sec": None,        # 最慢的單一著色器幾秒
    # 導演 12-29 20:46「我不管你編譯怎樣，反正就是這個遊戲占用到的ＤＲＡＭ不能超過 20GB」（…VoxcfcMwVp14RuTwULzniu）、「顯存不能超過6GB」（…1VuykyAUBBukBgW3CdTn2A）
    # 取代他 20:32 說的編譯 4 GB。gate.py 的 VALUES 釘住。1 GB 算 1024 MB
    # 怎麼量【我們的算法】：整個程序要過的最高記憶體（commit，含編譯），和 Windows 記的專用顯示記憶體；起飛、空戰、核爆、換時刻全部取最高，2560×1600
    "peak_commit_mb": 20480,
    "vram_mb": 6144,
    "fps": 45,                 # 平飛一分鐘平均每秒至少幾張；60 才是目標【我們訂的】協調者 12-29
    "frame_p99_ms": None,       # 平飛最慢的 1%，一張幾毫秒（平均看不出一陣一陣掉）。照列給協調者看
    "first_p99_ms": 33.4,       # 上面那項超過這個就直接擋；沒超過照舊要協調者看過【我們訂的，不是導演說的】協調者 12-30
    "fly_sec": 60,              # 編完以後至少飛幾秒（協調者 12-29 訂的一分鐘）
    # 掉幀（R24）：平飛、空戰各 10 分鐘，只判最後 5 分鐘。Carmack 審查那組 12-30 定的【我們訂的】，理由在 Carmack審查_1227/掉到16張_結論與過關線_1230.md
    "heat_fly_sec": 600,
    "heat_last_sec": 300,
    "heat_p99_ms": 33.4,        # 最慢 1% 一張幾毫秒
    "heat_sec_fps": 59,         # 沒有任何一秒低於幾張。導演 2027-01-02 07:37「那你就要穩穩地完全在FPS 60」（…Kf6NB9Xk3vBjr4A7Hm7z7R）；鎖 60 時每秒讀到的會在 59 點多到 60 跳，所以線畫在 59【換算是我們訂的】
    "heat_under45": .01,        # 低於 45 張的秒數，最多佔幾成
    "heat_brakes": 2,           # 供電煞車，兩趟合計最多幾次
    "heat_temp": 83,            # 最後 5 分鐘平均溫度
    "lit_before": 2.0,          # 引爆前 1 秒的每張平均亮度（0～255）都要超過這麼多；黑幕是 0。還黑著就是檢查無效【我們訂的】
    "white_after_sec": 3.0,     # 引爆後幾秒內允許全白（閃光；程式自己 1.8 秒退完，12-29 白天的錄影到 3.1 秒才低於一成）【我們訂的】
    "white_most": .10,          # 之後每一張死白的面積不可以超過幾成（好的停格最多 .008）【我們訂的】
    "nuke_until_sec": 145,      # 要一路看到引爆後幾秒（火光約 136 秒退完）
    "nuke_gap_sec": .5,         # 相鄰兩張最多差幾秒，中間漏拍就不算連續
}
TIMES = {"noon": 12.0, "dusk": 17.75, "night": 22.0}; ZH = {"noon": "白天", "dusk": "日落", "night": "夜裡"}
NEAR = 14336      # 記憶體超過 14 GB 要寫出來給協調者看，不擋【我們訂的】：Blade15 只有 32 GB，0.60.5 吃 19～21 GB 就用光退出，接近 20 GB 不算安全
OPEN = ("shaders_most", "compile_sec", "slowest_sec", "frame_p99_ms")      # 上限還沒定的：照量照列、標未定，協調者看過（r2_ue.py --seen=）才放行。別的沒填一律擋
FPS_GOAL = 60
FLY = ["-AzrSkySet=1", "-AzrJetHour=12", "-AzrHoldTime"]      # 量張數固定同一片天、同一個時刻、同一個起點（程式預設的），平飛
VIEW, SCALE = "2560x1600", 67.5      # 照導演 12-30 自己玩 0.60.7 的樣子量（協調者 12-30 定的），1920×1080 不算數。67.5＝選單的縮放 100% 在 1600 高的螢幕真正畫的比例（AzrJetPawn.cpp FitResolution：1080／1600）
BACK = "導演回來用電腦了，已經收掉，等他說空了再重跑"
SHOW = ("compile_mem_mb", "frame_max_ms")      # 只列數字，不擋；沒量到還是擋。編譯多吃：導演 20:46 改成看總量。最慢那幾張：上限還沒訂
WORKED_OUT = ("compile_mem_mb",)      # 兩個實測相減推算出來的，不可以拿來過關，所以只能放在 SHOW
HOURS = (12, 17.75, 22); SCENE_SEC = 45      # 空戰＋核爆那一趟：三個時刻各幾秒，核彈第 15 秒引爆【我們訂的】
ROOM = 1.10      # 新的一包比上一包大或慢超過一成就擋，要說明原因（協調者 12-29 訂的）
STUCK, LONGEST = 300, 3600      # 遊戲幾秒沒寫紀錄算卡死、整段最多幾秒【我們訂的】

def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 22), b""): h.update(b)
    return h.hexdigest()
def man_sha(p): return hashlib.sha256(open(p, encoding="utf-8").read().encode()).hexdigest()      # 和 r2_ue.py 上線時算的同一種
def sky(tmp):
    """自動測試預設都用第 0 份天空，玩家不是：8～17 時是第 1 份，其他時刻第 0 份（AzrWeatherGameMode.cpp PickSky）。給一份天氣「自動」的起飛設定檔，遊戲就照玩家的規則選。
    檔要先放好：遊戲找不到檔會自己寫一份，連帶改到他的設定"""
    p = os.path.join(tmp, "takeoff.json"); open(p, "w", encoding="utf-8").write('{"時間": "15:48", "天氣": "自動"}'); return "-AzrTakeoff=" + p
def machine():
    """電腦型號，寫進紀錄。讀不到就空著，判定會擋"""
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\BIOS") as k: return " ".join(str(winreg.QueryValueEx(k, n)[0]) for n in ("SystemManufacturer", "SystemProductName"))
    except (ImportError, OSError): return ""
def now(): return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
def key(kind, pack): return "ue/%s/%s.json" % ({"first": "opened", "nuke": "nuke", "heat": "heat"}[kind], pack)

# ---------- 判定（ROG 和雲端用同一份，只看原始數字，不看紀錄自己寫的過不過） ----------
def num(d, k):
    v = d.get(k) if isinstance(d, dict) else None
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v else None
def numbers(rec):
    """能不能玩的數字，全部攤平；沒量到是 None"""
    g, s = (rec.get("game") or {}), (rec.get("second") or {}); mb = lambda k: num(rec.get("size"), k) and rec["size"][k] / 1e6
    all3 = [(rec, g), (s, s.get("game")), (rec.get("scene") or {}, (rec.get("scene") or {}).get("game"))]; top = lambda v: max(v) if all(x is not None and x >= 0 for x in v) else None      # 三趟缺一趟就是沒量到
    n = {"install_mb": mb("bytes"), "download_mb": mb("download"), "first_sec": num(rec, "to_fly_sec"), "second_sec": num(s, "to_fly_sec"), "slowest_sec": num(g, "slowest_sec"), "peak_commit_mb": top([num(x, "peak_commit_mb") for _, x in all3]), "vram_mb": top([None if num(x, "vram_mb") is None else max(x["vram_mb"], num(y, "vram_mb") or 0) for x, y in all3]), "fps": num(g, "fps"), "compile_mem_mb": num(g, "compile_mem_mb"), "shaders_most": num(g, "shaders_most"), "compile_sec": num(g, "compile_sec"), "frame_p99_ms": num(g, "frame_p99_ms"), "frame_max_ms": num(g, "frame_max_ms")}
    return {k: v if v is not None and v >= 0 else None for k, v in n.items()}
NAME = {"install_mb": ("裝好", "MB"), "download_mb": ("下載", "MB"), "first_sec": ("第一次開到能飛", "秒"), "second_sec": ("第二次開到能飛", "秒"), "slowest_sec": ("最慢的單一著色器", "秒"), "peak_commit_mb": ("整個遊戲記憶體最高", "MB"), "vram_mb": ("顯示記憶體最高", "MB"), "fps": ("平飛每秒幾張", "張"), "compile_mem_mb": ("編譯多吃的記憶體", "MB"), "shaders_most": ("要編幾個", "個"), "compile_sec": ("編多久", "秒"), "frame_p99_ms": ("平飛每一百張裡最慢那張", "毫秒"), "frame_max_ms": ("平飛最慢的一張", "毫秒")}
def near(rec):
    v = numbers(rec or {})["peak_commit_mb"]; return "提醒：記憶體最高 %.1f GB，超過 14 GB。Blade15 只有 32 GB，不算安全，要拿給協調者看" % (v / 1024) if v and v > NEAR else ""
def failed(path, kind, pack):
    """同一包之前跑、當掉或卡住的那幾次。偶爾才卡一次的，重跑過了也不可以當沒發生"""
    try: old = json.load(open(path, encoding="utf-8"))
    except FileNotFoundError: return []
    except (OSError, ValueError): return ["之前那份紀錄讀不到"]
    if old.get("kind") != kind or old.get("manifest_sha256") != pack: return []
    return list(old.get("failed_before") or []) + ([str(old["error"])[:200]] if old.get("error") and BACK not in old["error"] else [])
def bumps(rec): return ["同一包之前有 %d 次沒跑完：%s" % (len(b), "；".join(b))] if (b := (rec or {}).get("failed_before")) else []
def undecided(rec, lim=None):
    """上限還沒定的，列數字給協調者看"""
    lim = LIMITS if lim is None else lim; n = numbers(rec or {}); return bumps(rec) + ["%s：%s（上限未定）" % (NAME[k][0], "沒量到" if n[k] is None else "%.4g %s" % (n[k], NAME[k][1])) for k in OPEN if lim[k] is None]
def line(rec):
    """貼在下載連結旁邊的那一行。沒量到就寫沒量到"""
    n = numbers(rec or {}); g = lambda k: "沒量到" if n[k] is None else "%.1f GB" % (n[k] / (1000 if k in ("install_mb", "download_mb") else 1024)); s = lambda k, u: "沒量到" if n[k] is None else "%.0f %s" % (n[k], u)
    return "%s：裝好 %s，下載 %s。第一次開 %s能飛，第二次 %s，最慢的著色器 %s（只算讀取時的運算著色器，材質的量不到）。記憶體最高 %s（編譯多吃 %s，相減推算的），顯示記憶體 %s。平飛每秒 %s%s，最慢的一張 %s。在 %s 量的，2560×1600 主螢幕、縮放 100%%；沒在 Blade15 量過。沒註明的都是實測" % ((rec or {}).get("version", "?"), g("install_mb"), g("download_mb"), s("first_sec", "秒"), s("second_sec", "秒"), s("slowest_sec", "秒"), g("peak_commit_mb"), g("compile_mem_mb"), g("vram_mb"), s("fps", "張"), "" if n["fps"] is None else "（目標 %d，%s）" % (FPS_GOAL, "到了" if n["fps"] >= FPS_GOAL - .5 else "還差 %.0f" % (FPS_GOAL - n["fps"])), s("frame_max_ms", "毫秒"), (rec or {}).get("pc") or "（沒寫哪台電腦）")
# 真的紀錄過了以後，故意把它改壞，看擋不擋得住；一個沒擋到，這份紀錄就不算過
WRECK = {"first": [("記憶體 20 GB 多 1 MB", ("game", "peak_commit_mb"), lambda v: LIMITS["peak_commit_mb"] + 1), ("核爆時顯存多 1 MB", ("scene", "vram_mb"), lambda v: LIMITS["vram_mb"] + 1), ("每秒少到 44 張", ("game", "fps"), lambda v: LIMITS["fps"] - 1), ("只飛 59 秒", ("game", "fly_sec"), lambda v: 59), ("起飛後漏編一次", ("game", "late_shaders"), lambda v: 1), ("沒有正常離開", ("game", "clean_exit"), lambda v: False), ("裝好大 1 MB", ("size", "bytes"), lambda v: LIMITS["install_mb"] * 1e6 + 1e6), ("顯存沒量到", ("vram_mb",), lambda v: None), ("換成別包", ("manifest_sha256",), lambda v: "0" * 64)],
         "nuke": [("%s第 10 秒後一張全白" % ZH[t], ("runs", t, "frames"), lambda v: [[a, 1.0 if 10 <= a < 10.2 else w] for a, w in v]) for t in TIMES] + [("少拍夜裡", ("runs", "night"), lambda v: None), ("換成別包", ("manifest_sha256",), lambda v: "0" * 64)]}
def prove(rec, kind, pack):
    """回沒擋到的那幾種。紀錄本身沒過就不用試"""
    out = []
    for name, path, f in WRECK[kind]:
        r = json.loads(json.dumps(rec)); d = r
        for k in path[:-1]: d = d[k]
        d[path[-1]] = f(d.get(path[-1])); judge(r, kind, pack) or out.append(name)
    return out
def worse(new, old):
    """比上一包大或慢超過一成的，一項一句。old 沒有的項目不能比，另外列出來，不當作沒變"""
    a, b = numbers(new or {}), numbers(old or {}); out, blind = [], []
    for k, (name, unit) in NAME.items():
        if b[k] is None or a[k] is None: blind.append(name); continue
        if (a[k] < b[k] / ROOM) if k == "fps" else (a[k] > b[k] * ROOM): out.append("%s：上一包 %.4g，這一包 %.4g %s" % (name, b[k], a[k], unit))
    return out, blind
def judge(rec, kind, pack, lim=None):
    """回沒過的理由；空的＝過"""
    lim = LIMITS if lim is None else lim; who = "R20" if kind == "first" else "R21"; no = []; bad = lambda s: no.append("%s %s" % (who, s))
    if not isinstance(rec, dict) or rec.get("format") != "AzrGate1" or rec.get("kind") != kind: return ["%s 沒有紀錄，或不是這種紀錄。在 ROG 跑 release.py %s" % (who, kind)]
    if rec.get("manifest_sha256") != pack: bad("紀錄是別包的（清單雜湊不同）")
    if rec.get("same_files") is not True: bad("沒有核對過開的那份和要上線的是同一包")
    if rec.get("error"): bad("跑到一半停了：" + str(rec["error"])[:300])
    if kind == "first":
        g, f = rec.get("game") or {}, rec.get("fresh") or {}
        for k, v in numbers(rec).items():
            name, unit = NAME[k]
            if v is None: bad("沒有量到「%s」" % name)
            elif k in SHOW: continue
            elif lim[k] is None and k in OPEN: continue
            elif lim[k] is None: bad("「%s」這次 %.4g %s，但上限還沒訂，不能放行" % (name, v, unit))
            elif k == "fps" and v < lim[k]: bad("「%s」%.4g %s，不到 %g" % (name, v, unit, lim[k]))
            elif k != "fps" and v > lim[k]: bad("「%s」%.5g %s，超過 %g" % (name, v, unit, lim[k]))
        p99 = num(g, "frame_p99_ms")
        if p99 is not None and p99 > lim["first_p99_ms"]: bad("平飛最慢 1%% 一張 %g 毫秒，超過 %g" % (p99, lim["first_p99_ms"]))
        sc = rec.get("scene") or {}
        for what, x, sky in (("第一次開", g, 2), ("第二次開", (rec.get("second") or {}).get("game") or {}, 2), ("空戰和核爆", sc.get("game") or {}, 19)):      # sky：第 0 份＝1、第 1 份＝2、第 4 份＝16。17:45 是導演認可的日落（第 4 份），所以空戰和核爆那趟是三份都要飛到
            if x.get("skies") != sky: bad("%s飛的天空不對（%s，要 %d），不是玩家會看到的" % (what, x.get("skies"), sky))
            if x.get("view") != VIEW: bad("%s不是用 %s 量的（%s），記憶體和張數不算數" % (what, VIEW.replace("x", "×"), x.get("view")))
            if abs((num(x, "scale_pct") or 0) - SCALE) > .1: bad("%s真正畫的比例是 %s%%，要 %g%%（選單的縮放要在 100%%）" % (what, x.get("scale_pct"), SCALE))
            late = num(x, "late_shaders")
            if late is None or late < 0: bad("%s沒有數到起飛後漏編幾次" % what)
            elif late: bad("%s，起飛後還在編著色器，漏了 %d 次。第一次：%s" % (what, late, x.get("late_first") or "?"))
        miss = num(g, "list_missing")
        if miss is None or miss < 0: bad("沒有數到著色器名單少幾個")
        elif miss: bad("著色器名單上有 %d 個在這一包裡找不到，引擎設定改過，名單要重記" % miss)
        if not rec.get("pc"): bad("沒寫是哪台電腦量的")
        if sc.get("exit_code") != 0: bad("空戰和核爆那一趟沒有正常離開")
        if sc.get("hours") != list(HOURS): bad("空戰和核爆沒有三個時刻都跑完（%s）" % sc.get("hours"))
        if rec.get("others") != []: bad("量的時候開著別的（%s），張數不算數。等電腦空下來再量，導演自己開的不可以關" % ("、".join(rec["others"]) if isinstance(rec.get("others"), list) else "沒有查"))
        if (rec.get("second") or {}).get("exit_code") != 0: bad("第二次開沒有正常離開")
        if not num(f, "new_bytes") or f["new_bytes"] <= 0: bad("著色器快取沒有長出新檔，看不出是全新狀態")
        if f.get("new_name") is not True: bad("不是用沒開過的執行檔名稱開的，不算全新狀態")
        if not num(g, "shaders_most"): bad("編了 0 個著色器，不像全新狀態")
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
        if (num(r, "lit") or 0) <= lim["lit_before"]: bad("%s：引爆前畫面還是黑的（平均亮度 %s），這次檢查無效" % (name, r.get("lit")))
        if fr[0][0] > lim["nuke_gap_sec"]: bad("%s：引爆後 %.1f 秒才開始拍" % (name, fr[0][0]))
        if fr[-1][0] < lim["nuke_until_sec"]: bad("%s：只拍到引爆後 %.0f 秒，火光還沒退完" % (name, fr[-1][0]))
        gap = max([(b[0] - a[0], a[0]) for a, b in zip(fr, fr[1:])] or [(0, 0)])
        if gap[0] > lim["nuke_gap_sec"] + 1e-6: bad("%s：引爆後 %.1f 秒那裡漏拍 %.1f 秒，不算連續" % (name, gap[1], gap[0]))
        if not any(w > .5 for s, w in fr if 0 <= s <= lim["white_after_sec"]): bad(name + "：整段沒看到閃光，核彈可能沒引爆")
        late = [(w, s) for s, w in fr if s > lim["white_after_sec"] and w > lim["white_most"]]
        if late: bad("%s：引爆 %g 秒以後還有 %d 張死白超過 %.0f%%，最嚴重在 %.1f 秒（%.0f%%）" % (name, lim["white_after_sec"], len(late), 100 * lim["white_most"], max(late)[1], 100 * max(late)[0]))
    if rec.get("exit_code") != 0: bad("沒有正常離開（結束碼 %s）" % rec.get("exit_code"))
    return no

# ---------- 掉幀修好了沒（R24）：沒過不自己擋上線，要協調者看過；沒過就不准說「修好」 ----------
LEGS = {"level": "平飛", "battle": "空戰"}; ENGINE = {"max_fps": 60, "scale_pct": SCALE, "history_pct": 2 * SCALE}
def brakes(rows):
    """nvidia-smi 的累計一直往上加，連著加算同一次"""
    up = [b[2] > a[2] for a, b in zip(rows, rows[1:])]; return sum(x and not (i and up[i - 1]) for i, x in enumerate(up))
def cooled(leg, lim=None):
    """一趟最後 5 分鐘的數字；缺一樣就回 None"""
    lim = LIMITS if lim is None else lim; last = lim["heat_last_sec"]; g = (leg or {}).get("game") or {}; secs, rows, end = g.get("secs") or [], (leg or {}).get("smi") or [], num(leg, "smi_end")
    if (num(g, "fly_sec") or 0) < lim["heat_fly_sec"] or len(secs) < lim["heat_fly_sec"] - 10 or end is None or num(g, "frame_p99_ms") is None or abs((num(g, "warm_sec") or 0) - (lim["heat_fly_sec"] - last)) > 10: return None
    tail = [r for r in rows if end - last <= r[0] <= end]; cut = secs[-last:]
    if len(tail) < last * .8 or any(num({"x": v}, "x") is None for r in tail for v in r[:3]): return None
    return {"low": min(cut), "under": sum(v < 45 for v in cut) / len(cut), "below": sum(v < lim["heat_sec_fps"] for v in cut), "secs": len(cut), "worst": num(g, "frame_max_ms"), "fps": sum(cut) / len(cut), "p99": g["frame_p99_ms"], "brakes": brakes(tail), "temp": sum(r[1] for r in tail) / len(tail), "hot": max(r[1] for r in rows)}
def judge_heat(rec, pack, lim=None):
    lim = LIMITS if lim is None else lim; no = []; bad = lambda s: no.append("R24 " + s)
    if not isinstance(rec, dict) or rec.get("format") != "AzrGate1" or rec.get("kind") != "heat": return ["R24 沒有量過（ROG 跑 release.py heat）"]
    if rec.get("manifest_sha256") != pack or rec.get("same_files") is not True: bad("紀錄是別包的，或沒核對過")
    if rec.get("error"): bad("跑到一半停了：" + str(rec["error"])[:300])
    if rec.get("others") is None or rec["others"]: bad("量的時候還開著 %s，不算數" % ("沒查的程式" if rec.get("others") is None else "、".join(rec["others"])))
    all2 = []
    for k, zh in LEGS.items():
        leg = (rec.get("legs") or {}).get(k) or {}; g = leg.get("game") or {}; c = cooled(leg, lim); all2.append(c)
        wrong = ["%s=%s（要 %g）" % (n, g.get(n), v) for n, v in ENGINE.items() if num(g, n) is None or abs(g[n] - v) > .1] + ([] if g.get("view") == VIEW else ["畫面 %s（要 %s）" % (g.get("view"), VIEW)])
        if wrong: bad("%s設定不對，作廢：%s" % (zh, "、".join(wrong)))
        if leg.get("exit_code") != 0 or g.get("clean_exit") is not True: bad(zh + "沒有正常離開")
        if g.get("late_shaders") != 0: bad("%s起飛後漏編 %s 次" % (zh, g.get("late_shaders")))
        for n, l in (("peak_commit_mb", "記憶體"), ("vram_mb", "顯示記憶體")):
            v = num(g, n); v = None if v is None or v < 0 else max(v, num(leg, n) or 0)
            if v is None or v > lim[n]: bad("%s%s %s MB，上限 %g" % (zh, l, "沒量到" if v is None else "%.0f" % v, lim[n]))
        if not c: bad("%s沒有量滿 10 分鐘，或張數、溫度、煞車少一樣" % zh); continue
        if c["p99"] < 0 or c["p99"] > lim["heat_p99_ms"]: bad("%s最慢 1%% 一張 %g 毫秒，超過 %g" % (zh, c["p99"], lim["heat_p99_ms"]))
        if c["low"] < lim["heat_sec_fps"]: bad("%s有一秒只剩 %.0f 張，不可以低於 %g" % (zh, c["low"], lim["heat_sec_fps"]))
        if c["under"] >= lim["heat_under45"]: bad("%s低於 45 張的秒數佔 %.1f%%，要不到 %g%%" % (zh, 100 * c["under"], 100 * lim["heat_under45"]))
        if c["temp"] > lim["heat_temp"]: bad("%s最後 5 分鐘平均 %.1f 度，超過 %g" % (zh, c["temp"], lim["heat_temp"]))
    if all(all2) and sum(c["brakes"] for c in all2) > lim["heat_brakes"]: bad("供電煞車兩趟合計還剩 %d 次，最多 %g 次" % (sum(c["brakes"] for c in all2), lim["heat_brakes"]))
    return no
def heat_line(rec, pack):
    no = judge_heat(rec, pack); c = [cooled(((rec or {}).get("legs") or {}).get(k)) for k in LEGS]
    say = "；".join("%s掉到 60 張以下 %d 秒（共 %d 秒）、最低一秒 %.0f 張、最慢一格 %s、平均 %.0f 張、煞車 %d 次、%.0f 度（最熱 %.0f）" % (zh, x["below"], x["secs"], x["low"], "沒量到" if x["worst"] is None else "%.0f 毫秒" % x["worst"], x["fps"], x["brakes"], x["temp"], x["hot"]) for zh, x in zip(LEGS.values(), c) if x)
    return ("掉幀數字過了，還要沒寫程式的人看過連續片才可以說好" if not no else "掉幀沒修好" if say else "掉幀沒量到，不知道好了沒") + ("。最後 5 分鐘：" + say if say else "")
def warm_line(rec):
    """first 那一分鐘的溫度和煞車，只列不擋"""
    rows = [x for x in (rec or {}).get("smi") or [] if all(num({"v": v}, "v") is not None for v in x[:3])]
    return "第一次開那一趟：%s。只飛一分鐘，溫度還沒上來；沒跑 heat，不能說掉幀修好" % ("最高 %.0f 度，供電煞車 %d 次" % (max(x[1] for x in rows), brakes(rows)) if rows else "最高溫度和煞車次數沒量到")
def probe(open_game, root, tmp, watch, say=print, beat=1.0, stuck=STUCK, longest=300):
    """正式量之前先開一下，確認每樣東西都量得到。回量不到的；空的＝可以開始"""
    os.makedirs(tmp, exist_ok=True); w = watch()
    try: r = once(open_game, os.path.join(root, GAME_EXE), os.path.join(tmp, "probe.json"), "試量", 3, say, beat, stuck, longest)
    except (Exception, SystemExit) as e: return ["試量開不起來：%s: %s" % (type(e).__name__, e)]
    finally: w.close()
    g = r.get("game") or {}; no = [r["error"]] if r.get("error") else []
    if g.get("view") != VIEW: no.append("畫面是 %s，要 %s" % (g.get("view"), VIEW))
    no += ["%s=%s，要 %g" % (n, g.get(n), v) for n, v in ENGINE.items() if num(g, n) is None or abs(g[n] - v) > .1]
    if not w.rows or any(num({"v": v}, "v") is None for v in w.rows[-1][:3]): no.append("nvidia-smi 讀不到溫度或煞車累計：%s" % (w.rows[-1:] or "一列都沒有"))
    if not r.get("vram_mb"): no.append("Windows 計數器讀不到顯示記憶體")
    if (num(g, "vram_mb") or -1) <= 0: no.append("遊戲自己讀不到顯示記憶體")
    return no
DENY = re.compile(r"(?<!不能)(?<!不得)(?<!不可)(?<!不可以)(?<!不會)(?<!不是)(?<!並非)(?<!誰說)(?:不說|不能說|不可以說|不准說|不要寫)(?:這包|這次|空戰|平飛|飛行中?|長時間|的|掉幀|掉張數?|張數|卡頓|問題|已經?|都|[「『“\"]){0,6}$")      # 協調者 2027-01-02 准的只有這幾種否定句。中間只認這幾個詞，逗號以後不算，認不得的照擋
def claims(text):
    """這段話有沒有說掉幀修好了。每個「修好」分開看；「不能說沒修好」是反過來再反過來，算有說"""
    text = text or ""
    if not re.search(r"掉幀|掉張|張數|掉到|卡頓", text): return False
    for m in re.finditer("修好|解決了", text):
        before = text[:m.start()]; no = re.search("(?:沒有?|尚未)$", before); said = bool(DENY.search(before[:no.start()] if no else before))
        if bool(no) == said: return True
    return False
def heat(open_game, man_path, root, tmp, watch, say=print, others=lambda: None, beat=1.0, stuck=STUCK, longest=2400):
    """watch() 回一個有 rows、close() 的東西：每秒一列 [時刻, 溫度, 煞車累計, 瓦數]"""
    r = base("heat", man_path, root); r["legs"] = {}
    if r.get("error"): return r
    os.makedirs(tmp, exist_ok=True); total = LIMITS["heat_fly_sec"]; a = others()
    try:
        for k, zh in LEGS.items():
            w = watch()
            try: leg = once(open_game, os.path.join(root, GAME_EXE), os.path.join(tmp, "run.json"), zh, total + 5, say, beat, stuck, longest, ["-AzrRunWarm=%d" % (total - LIMITS["heat_last_sec"])] + (["-AzrBattle", "-AzrBattleAI", "-AzrGod", "-AzrSeed=5"] if k == "battle" else ["-AzrTestStraight"]) + FLY)
            finally: w.close()
            leg["smi"] = [x for x in w.rows if x[0] <= leg.get("closed", 0)]; leg["smi_end"] = leg.get("closed"); r["legs"][k] = leg
            if leg.get("error"): r["error"] = leg["error"]; break
    except (Exception, SystemExit) as e: r["error"] = "%s: %s" % (type(e).__name__, e)
    b = others(); r["others"] = None if a is None or b is None else sorted(set(a) | set(b)); r["ended"] = now(); return r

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

# ---------- 全新狀態：分身 ----------
def caches():
    l = os.environ.get("LOCALAPPDATA", ""); low = os.path.join(os.path.dirname(l), "LocalLow")
    return [os.path.join(l, "NVIDIA", "DXCache"), os.path.join(low, "NVIDIA", "PerDriverVersion", "DXCache"), os.path.join(l, "D3DSCache")] if l else []
def sizes(dirs):
    """只看有哪些檔、多大，不動它們"""
    r = {}
    for d in dirs:
        for a, _, b in os.walk(d):
            for x in b:
                try: r[os.path.join(a, x)] = os.path.getsize(os.path.join(a, x))
                except OSError: pass
    return r
GAME_EXE = os.path.join("AzureRequiem", "Binaries", "Win64", "AzureRequiem-Win64-Shipping.exe")
def twin(root, dst):
    """硬連結，不佔空間；只有執行檔是複製的。不帶存檔。回分身的執行檔。用完整個刪掉，原本那份不受影響"""
    shutil.rmtree(dst, ignore_errors=True); exe = os.path.join(dst, os.path.dirname(GAME_EXE), "Azr%s.exe" % uuid.uuid4().hex[:12])
    for a, ds, b in os.walk(root):
        if "Saved" in ds: ds.remove("Saved")
        t = os.path.normpath(os.path.join(dst, os.path.relpath(a, root))); os.makedirs(t, exist_ok=True)
        for x in b:
            if os.path.relpath(os.path.join(a, x), root) != GAME_EXE: os.link(os.path.join(a, x), os.path.join(t, x))
    shutil.copy2(os.path.join(root, GAME_EXE), exe)
    if sha(exe) != sha(os.path.join(root, GAME_EXE)): raise RuntimeError("分身的執行檔和原本的不同")
    return exe

# ---------- 真的跑 ----------
def base(kind, man_path, root):
    man = json.load(open(man_path, encoding="utf-8")); wrong = same(root, man); note = os.path.join(root, "版本.txt")
    r = {"format": "AzrGate1", "kind": kind, "manifest_sha256": man_sha(man_path), "version": man["version"], "pc": machine(), "size": {"bytes": man.get("bytes"), "download": man.get("download")}, "started": now(), "tool_sha256": sha(os.path.abspath(__file__)), "same_files": not wrong, "commit": (re.findall(r"\b[0-9a-f]{40}\b", open(note, encoding="utf-8-sig").read()) or [""])[0] if os.path.exists(note) else ""}
    if wrong: r["error"] = "開的那份和要上線的不是同一包：" + "、".join(wrong[:5])
    return r
def peek(p):
    try: return json.load(open(p, encoding="utf-8"))
    except (OSError, ValueError): return None
def once(open_game, exe, note, tag, secs, say, beat, stuck, longest, more=("-AzrTestStraight", *FLY)):
    """開一次、飛 secs 秒、正常關。回 {game, to_fly_sec, vram_mb, exit_code, error}"""
    if os.path.exists(note): os.remove(note)
    r = {"vram_mb": None}; t0 = seen = time.time(); g = open_game(exe, "-AzrUnfocused", "-AzrStickTest", *more, "-AzrRunRecord=" + note); was = told = None
    while True:
        time.sleep(beat); d = peek(note); t = time.time(); v = g.vram()
        if v: r["vram_mb"] = max(r["vram_mb"] or 0, v)
        if d and d != was: was, seen = d, t; r["game"] = d
        if d and d.get("stage") == "fly" and "to_fly_sec" not in r: r["to_fly_sec"] = round(t - t0, 1)
        if d and d.get("stage") != told: told = d.get("stage"); say("%s %4.0f 秒：%s" % (tag, t - t0, {"compile": "開始編著色器", "ready": "編完了，編了 %s 個、%s 秒，整個遊戲最高 %s MB" % (d.get("shaders_most"), d.get("compile_sec"), d.get("compile_peak_mb")), "fly": "在飛了"}.get(told, told)))
        if not g.alive(): r["error"] = "%s，遊戲自己不見了（停在 %s，還剩 %s 個著色器）" % (tag, (was or {}).get("stage", "還沒開始"), (was or {}).get("shaders_left", "?")); break
        if (num(d, "fly_sec") or 0) >= secs: r["closed"] = t; g.close(); break
        if g.back(): r["error"] = BACK; g.close(); break
        if t - seen > stuck: r["error"] = "%s，%d 秒沒有動靜，遊戲卡死了，沒有強關" % (tag, stuck); break
        if t - t0 > longest: r["error"] = "%s，超過 %d 秒還沒編完、飛滿" % (tag, longest); g.close(); break
    r["exit_code"] = g.code(); r["game"] = peek(note) or r.get("game"); return r
def scene(open_game, exe, note, tmp, say, beat, stuck, longest):
    """空戰、核爆、換時刻：量記憶體和顯示記憶體最高。電腦代飛，三個時刻各跑一段，自己離開"""
    if os.path.exists(note): os.remove(note)
    out = [os.path.join(tmp, "scene_%g" % h) for h in HOURS]; [shutil.rmtree(d, ignore_errors=True) for d in out]; [os.makedirs(d) for d in out]; cmd = os.path.join(tmp, "scene.txt"); r = {"vram_mb": None}
    with open(cmd, "w", encoding="utf-8") as f: f.write("\n".join(["run %g .5 %d %s" % (h, SCENE_SEC, d) for h, d in zip(HOURS, out)] + ["quit"]))
    t0 = seen = time.time(); was = None; g = open_game(exe, "-AzrUnfocused", "-AzrStickTest", "-AzrBattle", "-AzrBattleAI", "-AzrGod", "-AzrSeed=5", "-AzrTestNuke=15", sky(tmp), "-AzrTestCmd=" + cmd, "-AzrRunRecord=" + note)
    while g.alive():
        time.sleep(beat); d = peek(note); t = time.time(); v = g.vram()
        if v: r["vram_mb"] = max(r["vram_mb"] or 0, v)
        if d and d != was: was, seen = d, t
        if g.back(): r["error"] = BACK; g.close(); break
        if t - seen > stuck: r["error"] = "空戰和核爆，%d 秒沒有動靜，遊戲卡死了，沒有強關" % stuck; break
        if t - t0 > longest: r["error"] = "空戰和核爆，超過 %d 秒還沒跑完" % longest; g.close(); break
    r["exit_code"] = g.code(); r["game"] = peek(note); r["hours"] = [h for h, d in zip(HOURS, out) if len(os.listdir(d)) >= SCENE_SEC * .5 * .8]; say("空戰、核爆、換時刻跑完：%d 個時刻，顯示記憶體最高 %s MB" % (len(r["hours"]), r["vram_mb"] and round(r["vram_mb"])))
    for d in out: shutil.rmtree(d, ignore_errors=True)
    return r
def first(open_game, man_path, root, tmp, say=print, dirs=None, others=lambda: None, beat=1.0, stuck=STUCK, longest=900, watch=None):
    """open_game(執行檔, 參數…) 回一個有 alive()、close()、code()、vram() 的東西；others() 回還開著哪些會搶顯示卡的程式。不管成不成都回一份紀錄"""
    r = base("first", man_path, root)
    if r.get("error"): return r
    note = os.path.join(tmp, "run.json"); os.makedirs(tmp, exist_ok=True); dirs = caches() if dirs is None else dirs; copy = os.path.join(tmp, "fresh"); old = None
    try:
        exe = twin(root, copy); old = sizes(dirs); say("分身做好了，執行檔叫 %s，沒開過" % os.path.basename(exe)); a = others()
        w = watch() if watch else None
        try: r.update(once(open_game, exe, note, "第一次開", LIMITS["fly_sec"] + 5, say, beat, stuck, longest))
        finally: w and w.close()
        r["smi"] = w.rows if w else []; b = others(); r["others"] = None if a is None or b is None else sorted(set(a) | set(b))
        time.sleep(min(beat, 1)); r["fresh"] = {"new_name": True, "new_bytes": sum(max(0, s - old.get(p, 0)) for p, s in sizes(dirs).items())}
        if not r.get("error"):
            r["second"] = once(open_game, exe, note, "第二次開", 5, say, beat, stuck, longest)
            if r["second"].get("error"): r["error"] = r["second"]["error"]
        if not r.get("error"):
            r["scene"] = scene(open_game, exe, note, tmp, say, beat, stuck, longest)
            if r["scene"].get("error"): r["error"] = r["scene"]["error"]
    except (Exception, SystemExit) as e: r["error"] = "%s: %s" % (type(e).__name__, e)
    finally:
        shutil.rmtree(copy, ignore_errors=True)
        if os.path.exists(copy): say("分身還有刪不掉的檔（遊戲可能還開著），關掉以後刪 " + copy)
    r["ended"] = now(); return r

NUKE_AT = 8      # 第幾秒引爆。重飛後的黑幕要等海面反射換完才亮（87c2ceaf，至少 25 格，每秒 5 張就是 5 秒多）；以前第 1 秒就引爆，閃光全被黑幕蓋住，拍不到。只改什麼時候引爆，判定照舊
NUKE = ["-AzrUnfocused", "-AzrStickTest", "-AzrTestStraight", "-AzrBattle", "-AzrGod", "-AzrSeed=5", "-AzrTestAltM=6000", "-AzrTestNuke=%d" % NUKE_AT, "-AzrTestNukeKm=28", "-AzrTestNukeDeg=-8", "-AzrTestEye", "-AzrNoHud", "-AzrTestStep=0.5", "-AzrHoldTime", "-UseFixedTimeStep", "-FPS=5"]      # 鏡頭同核爆組的驗收機位（離爆心 28 公里、高 6,000 公尺）
FPS = 5
def white(folder, exe):
    """回（引爆後每張 [幾秒, 死白幾成]、引爆前 1 秒最暗那張的平均亮度；沒拍到就 None）"""
    out = subprocess.run([*exe, folder], capture_output=True, timeout=600, check=True).stdout.decode("utf-8", "replace"); fr, lit = [], []
    for l in out.splitlines():
        n, u, v = l.rsplit("\t", 2); m = re.search(r"jet_([\d.]+)\.png$", n)
        if not m: continue
        s = round(float(m.group(1)) - NUKE_AT, 2)
        if s >= 0: fr.append([s, float(v)])
        elif s >= -1.01: lit.append(float(u))
    return fr, min(lit) if lit else None
def nuke(open_game, man_path, root, tmp, exe, say=print, beat=2.0, stuck=STUCK, longest=LONGEST):
    r = base("nuke", man_path, root); r["runs"] = {}
    if r.get("error"): return r
    try:
        shutil.rmtree(tmp, ignore_errors=True); out = {t: os.path.join(tmp, t) for t in ("warm", *TIMES)}; [os.makedirs(d) for d in out.values()]; cmd = os.path.join(tmp, "go.txt"); secs = LIMITS["nuke_until_sec"] + NUKE_AT + 2
        open(cmd, "w", encoding="utf-8").write("\n".join(["run 12 %d %d %s eye" % (FPS, NUKE_AT + 2, out["warm"])] + ["run %g %d %d %s eye" % (h, FPS, secs, out[t]) for t, h in TIMES.items()] + ["quit"]))      # 第一顆會放錯地方，先放一顆不算的
        g = open_game(*NUKE, sky(tmp), "-AzrTestCmd=" + cmd, "-AzrTestShots=" + out["warm"], "-AzrTestShotFps=%d" % FPS, "-AzrTestSecs=1"); t0 = seen = time.time(); was = -1
        while g.alive():
            time.sleep(beat); n = sum(len(os.listdir(d)) for d in out.values()); t = time.time()
            if n != was: was, seen = n, t
            if t - seen > stuck: r["error"] = "%d 秒沒有新的圖，遊戲卡死了，沒有強關" % stuck; break
            if t - t0 > longest: r["error"] = "超過 %d 秒還沒拍完" % longest; g.close(); break
        r["exit_code"] = g.code()
        for t, h in TIMES.items(): fr, lit = white(out[t], exe); r["runs"][t] = {"hour": h, "frames": fr, "lit": lit}; say("%s：%d 張" % (ZH[t], len(r["runs"][t]["frames"])))
    except (Exception, SystemExit) as e: r["error"] = "%s: %s" % (type(e).__name__, e)
    r["ended"] = now(); return r

# ---------- 自我測試 ----------
FAKE = r'''
import json,os,sys,time
f=sys.argv[1]; how=sys.argv[2]; cache=sys.argv[3]; d={"format":"AzrRun1","stage":"compile","shaders_most":900,"shaders_left":900,"skies":2,"list_missing":0,"late_shaders":0,"compile_mem_mb":3900,"slowest_sec":4,"frame_p99_ms":20,"frame_max_ms":40,"peak_commit_mb":9000,"fps":60,"view":"2560x1600","scale_pct":67.5,"max_fps":60,"history_pct":135,"vram_mb":5000,"compile_sec":-1,"fly_sec":0,"clean_exit":False}
if "-AzrBattle" in sys.argv and how!="heat":
    t=[a for a in sys.argv if "TestCmd" in a][0].split("=",1)[1]
    for l in open(t,encoding="utf-8"):
        p=l.split()
        for i in range(23 if p[0]=="run" else 0): open(os.path.join(p[4],"%d.png"%i),"w")
    d.update(skies=19,stage="fly",clean_exit=True); time.sleep(.2); open(f,"w").write(json.dumps(d)); sys.exit(7 if how=="boom" else 0)
w=lambda **k:(d.update(k),open(f+".t","w").write(json.dumps(d)),os.replace(f+".t",f),time.sleep(.12))
w()
if how=="twice" and os.path.exists(os.path.join(cache,"new.nvph")): sys.exit(3)
if how!="cached": open(os.path.join(cache,"new.nvph"),"wb").write(b"x"*5000)
if how=="crash": sys.exit(3)
if how=="hang": time.sleep(6)
w(stage="ready",shaders_left=0,compile_sec=40)
for i in (20,606 if how=="heat" else 66):
    w(stage="fly",fly_sec=i)
    if how=="die": os._exit(1)
while not os.path.exists(f+".quit"): time.sleep(.03)
if how=="dirty": os._exit(5)
w(clean_exit=True)
'''
def test():
    import tempfile
    globals()["machine"] = lambda: "ROG"; lost, n = [], [0]; full = dict(LIMITS, shaders_most=1000, compile_sec=120, slowest_sec=5, frame_p99_ms=33.4)
    def expect(name, why, want):
        n[0] += 1; ok = (not why) if want is None else any(want in x for x in why); print("  %s：%s%s" % ("擋住" if why else "放行", name, "" if ok else "　←不對 %s" % why)); ok or lost.append(name)
    good = {"format": "AzrGate1", "kind": "first", "manifest_sha256": "a" * 64, "same_files": True, "exit_code": 0, "fresh": {"new_bytes": 9000, "new_name": True}, "pc": "ROG", "size": {"bytes": 1.5e9, "download": 1.3e9}, "to_fly_sec": 80, "vram_mb": 6000, "others": [], "second": {"to_fly_sec": 20, "exit_code": 0, "vram_mb": 6000, "game": {"skies": 2, "late_shaders": 0, "peak_commit_mb": 9000, "view": "2560x1600", "scale_pct": 67.5}}, "scene": {"vram_mb": 6100, "exit_code": 0, "hours": list(HOURS), "game": {"skies": 19, "late_shaders": 0, "peak_commit_mb": 12000, "view": "2560x1600", "scale_pct": 67.5}}, "version": "9", "game": {"skies": 2, "list_missing": 0, "late_shaders": 0, "frame_p99_ms": 20, "frame_max_ms": 40, "slowest_sec": 4, "peak_commit_mb": 9000, "fps": 60, "view": "2560x1600", "scale_pct": 67.5, "compile_mem_mb": 3900, "shaders_most": 900, "compile_sec": 80, "fly_sec": 66, "clean_exit": True}}
    def but(d, **k):
        d = json.loads(json.dumps(d))
        for a, v in k.items():
            t = d; *way, last = a.split("__")
            for w in way: t = t[w]
            t[last] = v
        return d
    J = lambda rec, kind="first", lim=full, man="a" * 64: judge(rec, kind, man, lim)
    expect("完整的開啟紀錄", J(good), None); expect("沒有紀錄", J(None), "沒有紀錄"); expect("拿別包的紀錄（版本號一樣、內容不同）", J(good, man="b" * 64), "別包"); expect("拿核爆紀錄充當", J(but(good, kind="nuke")), "沒有紀錄")
    expect("沒核對過是同一包", J(but(good, same_files=None)), "同一包"); expect("快取沒清（沒長出新檔）", J(but(good, fresh__new_bytes=0)), "全新狀態"); expect("用開過的執行檔", J(but(good, fresh__new_name=None)), "全新狀態"); expect("只飛 59 秒", J(but(good, game__fly_sec=59)), "只飛了"); expect("沒進到飛行", J(but(good, game__fly_sec=None)), "只飛了")
    expect("編到一半沒編完", J(but(good, game__compile_sec=-1)), "編多久"); expect("超過個數上限", J(but(good, game__shaders_most=4200)), "超過"); expect("超過時間上限", J(but(good, game__compile_sec=121)), "超過"); expect("編譯時整個遊戲吃到 21.2 GB（0.60.6 那種）", J(but(good, game__peak_commit_mb=21709)), "記憶體最高"); expect("編譯多吃 12 GB，但總量 19 GB", J(but(good, game__compile_mem_mb=12200, game__peak_commit_mb=19456)), None); [expect("沒量到" + NAME[k][0], J(but(good, **{w: None})), "沒有量到「" + NAME[k][0]) for k, w in (("install_mb", "size__bytes"), ("download_mb", "size__download"), ("first_sec", "to_fly_sec"), ("second_sec", "second__to_fly_sec"), ("slowest_sec", "game__slowest_sec"), ("peak_commit_mb", "game__peak_commit_mb"), ("vram_mb", "vram_mb"), ("vram_mb", "scene__vram_mb"), ("fps", "game__fps"), ("frame_p99_ms", "game__frame_p99_ms"), ("frame_max_ms", "game__frame_max_ms"), ("compile_mem_mb", "game__compile_mem_mb"))]
    set(WORKED_OUT) <= set(SHOW) or lost.append("推算的數字拿來過關了")
    expect("平飛只有 40 張", J(but(good, game__fps=40)), "不到"); expect("飛行時顯示記憶體 6145 MB", J(but(good, vram_mb=6145)), "顯示記憶體最高"); expect("只有核爆時顯示記憶體超過", J(but(good, scene__vram_mb=6300)), "顯示記憶體最高"); expect("沒跑空戰和核爆", J(but(good, scene=None)), "空戰和核爆"); expect("只跑了白天", J(but(good, scene__hours=[12])), "三個時刻"); near(but(good, game__peak_commit_mb=15000)) and not near(good) or lost.append("14 GB 提醒寫錯"); expect("用小視窗量", J(but(good, game__view="960x540")), "2560×1600"); expect("用 1920×1080 量", J(but(good, game__view="1920x1080", game__scale_pct=100)), "2560×1600"); expect("只有核爆那趟用 1920×1080", J(but(good, scene__game__view="1920x1080")), "空戰和核爆不是用"); expect("縮放調低", J(but(good, game__scale_pct=50.0)), "真正畫的比例"); expect("沒記真正畫多少", J(but(good, game__scale_pct=None)), "真正畫的比例"); expect("最慢 1% 有線以後超過", J(but(good, game__frame_p99_ms=63.5), lim=dict(full, frame_p99_ms=33.4)), "最慢"); "1920" not in line(good) or lost.append("那一行還寫 1920"); expect("量的時候開著 Chrome", J(but(good, others=["chrome.exe"])), "chrome"); expect("沒查有沒有別的程式", J(but(good, others=None)), "沒有查"); expect("第二次開當掉", J(but(good, second__exit_code=3)), "第二次")
    expect("比上一包慢兩成", worse(but(good, to_fly_sec=96), good)[0], "第一次開"); expect("比上一包大一成二", worse(but(good, size__bytes=1.68e9), good)[0], "裝好"); expect("每秒少兩成", worse(but(good, game__fps=48), good)[0], "每秒"); expect("差半成", worse(but(good, to_fly_sec=84), good)[0], None)
    if "沒量到" in line(good) or "沒量到" not in line({}): lost.append("那一行寫錯")
    expect("張數上限沒填", judge(good, "first", "p", dict(full, fps=None)), "還沒訂"); len(undecided(good)) == 4 and not undecided(good, full) or lost.append("未定的沒列出來")
    expect("名單少 3 個", J(but(good, game__list_missing=3)), "名單"); expect("名單沒數到", J(but(good, game__list_missing=-1)), "沒有數到"); expect("飛行時漏編", J(but(good, game__late_shaders=2)), "起飛後還在編"); expect("核爆時才漏編", J(but(good, scene__game__late_shaders=1)), "起飛後還在編"); expect("漏編沒數到", J(but(good, game__late_shaders=None)), "漏編")
    expect("Windows 計數器說 6 GB，遊戲自己說 6.2 GB", J(but(good, game__vram_mb=6349)), "顯示記憶體最高")
    expect("換時刻沒換天空", J(but(good, scene__game__skies=1)), "天空不對"); expect("日落飛的還是舊雲海", J(but(good, scene__game__skies=3)), "天空不對")
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "first.json"); bad1 = dict(good, error="卡死了"); json.dump(bad1, open(p, "w")); a = failed(p, "first", "a" * 64); json.dump(dict(good, failed_before=a), open(p, "w")); b = failed(p, "first", "a" * 64)
        a == b == ["卡死了"] and "卡死了" in undecided(dict(good, failed_before=b), full)[0] and failed(p, "first", "q") == [] and failed(p + "x", "first", "p") == [] or lost.append("重跑過了，之前卡死的那次要留著")
    expect("44 張", J(but(good, game__fps=44)), "不到"); expect("裝好 3.0 GB", J(but(good, size__bytes=3.0e9)), "裝好"); expect("下載 2.7 GB", J(but(good, size__download=2.7e9)), "下載"); expect("沒寫是哪台電腦", J(but(good, pc=None)), "哪台電腦"); "還差 12" in line(but(good, game__fps=48)) and "2560×1600" in line(good) and "材質" in line(good) or lost.append("那一行少寫")
    expect("裝好上限沒填", J(good, lim=dict(full, install_mb=None)), "還沒訂")
    expect("結束碼不是 0", J(but(good, exit_code=3)), "正常離開"); expect("沒走到正常離開", J(but(good, game__clean_exit=False)), "正常離開"); expect("手寫一個 ok 就想過", J({"format": "AzrGate1", "kind": "first", "ok": True}), "別包"); expect("跑到一半逾時", J(but(good, error="超過 3600 秒")), "停了")
    film = [[i / 5, 1.0 if i < 8 else .005] for i in range(0, 741)]; nk = {"format": "AzrGate1", "kind": "nuke", "manifest_sha256": "a" * 64, "same_files": True, "exit_code": 0, "runs": {t: {"hour": h, "frames": film, "lit": 40.0} for t, h in TIMES.items()}}
    if [x for x in prove(good, "first", "a" * 64) + prove(nk, "nuke", "a" * 64)]: lost.append("改壞的紀錄沒擋住")
    real, globals()["judge"] = judge, lambda *a: []; dull = len(prove(good, "first", "a" * 64)); globals()["judge"] = real; dull == len(WRECK["first"]) or lost.append("判定壞掉時，改壞的紀錄要報出來")
    N = lambda rec: J(rec, "nuke"); expect("三個時刻都正常", N(nk), None)
    expect("夜裡引爆 12 秒後整片死白（0.60.4 那種）", N(but(nk, runs__night__frames=[[s, 1.0 if s > 12 else w] for s, w in film])), "夜裡：引爆"); expect("只有一格突然全白", N(but(nk, runs__noon__frames=[[s, .9 if abs(s - 19.6) < .01 else w] for s, w in film])), "白天：引爆"); expect("閃光退得太慢，4 秒還白", N(but(nk, runs__dusk__frames=[[s, 1.0 if s < 4 else w] for s, w in film])), "日落：引爆")
    expect("引爆前還是黑幕", N(but(nk, runs__night__lit=0.0)), "檢查無效"); expect("沒記引爆前亮不亮", N(but(nk, runs__night__lit=None)), "檢查無效")
    expect("少拍夜裡", N(but(nk, runs__night=None)), "夜裡：沒有拍"); expect("只交幾張停格", N(but(nk, runs__noon__frames=[[1, 1.0], [32, 0], [60, 0], [146, 0]])), "漏拍"); expect("只拍到 60 秒", N(but(nk, runs__noon__frames=film[:301])), "還沒退完"); expect("核彈沒爆", N(but(nk, runs__noon__frames=[[s, 0] for s, _ in film])), "沒看到閃光"); expect("夜裡其實拍的是白天", N(but(nk, runs__night__hour=12.0)), "夜裡：沒有拍"); expect("有圖壞掉", N(but(nk, runs__noon__frames=film + [[148.2, -1]])), "讀不到")
    expect("最慢 1% 33.5 毫秒，協調者的線還沒訂", judge(but(good, game__frame_p99_ms=33.5), "first", "a" * 64, dict(full, frame_p99_ms=None)), "最慢 1%"); expect("最慢 1% 33 毫秒", judge(but(good, game__frame_p99_ms=33), "first", "a" * 64, dict(full, frame_p99_ms=None)), None); any("最慢" in x for x in undecided(but(good, game__frame_p99_ms=33))) or lost.append("最慢 1% 沒超過也要列給協調者")
    "最高 81 度，供電煞車 1 次" in warm_line({"smi": [[1, 80, 5, 9], [2, 81, 9, 9]]}) and "不能說掉幀修好" in warm_line({}) and "沒量到" in warm_line({"smi": [[1, None, None, 9]]}) or lost.append("溫度那一行寫錯")
    # 掉幀（R24）
    leg = {"exit_code": 0, "vram_mb": 5000, "smi_end": 1000.0, "smi": [[float(i), 80, 7000, 120] for i in range(390, 1001)], "game": dict(ENGINE, view=VIEW, fly_sec=605, warm_sec=300.2, secs=[60.0] * 605, frame_p99_ms=18.0, late_shaders=0, peak_commit_mb=9000, vram_mb=5000, clean_exit=True)}; ht = {"format": "AzrGate1", "kind": "heat", "manifest_sha256": "a" * 64, "same_files": True, "others": [], "legs": {"level": leg, "battle": leg}}; H = lambda r: judge_heat(r, "a" * 64)
    slow = lambda n, v: [60.0] * (605 - n) + [v] * n; step = lambda at: [[float(i), 80, 7000 + 60 * sum(i >= x for x in at), 120] for i in range(390, 1001)]
    expect("掉幀：兩趟都好", H(ht), None); expect("掉幀：沒量", H(None), "沒有量過"); expect("掉幀：別包", H(but(ht, manifest_sha256="b")), "別包"); expect("掉幀：只飛空戰", H(but(ht, legs__level=None)), "平飛"); expect("掉幀：只飛 5 分鐘", H(but(ht, legs__battle__game__fly_sec=300)), "空戰沒有量滿")
    expect("掉幀：有一秒 57 張", H(but(ht, legs__battle__game__secs=slow(1, 57.0))), "有一秒"); expect("掉幀：有一秒 29 張", H(but(ht, legs__battle__game__secs=slow(1, 29.0))), "有一秒"); expect("掉幀：20 秒掉到 40 張，最慢 1% 照樣好看", H(but(ht, legs__battle__game__secs=slow(20, 40.0))), "低於 45"); expect("掉幀：暖機那 5 分鐘掉，不算", H(but(ht, legs__level__game__secs=[16.0] * 100 + [60.0] * 505)), None)
    expect("掉幀：最慢 1% 63.5 毫秒", H(but(ht, legs__level__game__frame_p99_ms=63.5)), "最慢 1%"); expect("掉幀：煞車兩趟 3 次", H(but(ht, legs__level__smi=step([800, 900]), legs__battle__smi=step([850]))), "3 次"); expect("掉幀：連著三秒煞車算一次", H(but(ht, legs__level__smi=step([800, 801, 802]))), None); expect("掉幀：平均 84 度", H(but(ht, legs__battle__smi=[[float(i), 84, 7000, 120] for i in range(390, 1001)])), "84.0 度"); expect("掉幀：煞車讀不到", H(but(ht, legs__level__smi=[[float(i), 80, None, 120] for i in range(390, 1001)])), "少一樣")
    expect("掉幀：沒鎖 60", H(but(ht, legs__level__game__max_fps=0)), "作廢"); expect("掉幀：放大歷史不對", H(but(ht, legs__battle__game__history_pct=200)), "作廢"); expect("掉幀：1920×1080", H(but(ht, legs__battle__game__view="1920x1080")), "作廢"); expect("掉幀：漏編", H(but(ht, legs__battle__game__late_shaders=1)), "漏編"); expect("掉幀：顯存超過", H(but(ht, legs__battle__vram_mb=6200)), "顯示記憶體"); expect("掉幀：開著 Chrome", H(but(ht, others=["chrome.exe"])), "chrome"); expect("掉幀：當掉", H(but(ht, legs__battle__exit_code=3)), "正常離開")
    worst = but(ht, legs__battle__smi=step([750, 800, 850])); "沒修好" in heat_line(worst, "a" * 64) and "煞車 3 次" in heat_line(worst, "a" * 64) and "沒量到" in heat_line(None, "x") and "沒修好" not in heat_line(ht, "a" * 64) or lost.append("掉幀那一行寫錯")
    claims("空戰掉幀修好了") and claims("掉到 16 張的問題修好") and not claims("掉幀沒修好，還剩 3 次") and not claims("掉幀還沒修好") and not claims("選單修好了") or lost.append("「修好」認錯")
    for s in ("長時間掉幀沒跑：准，寫『沒有跑』，不說掉幀修好", "掉幀不說修好", "掉幀不能說修好", "不能說掉幀修好了", "不可以說「修好」，掉幀還剩 3 次", "不要寫空戰掉幀已經修好", "掉幀不准說修好", "掉幀尚未修好"): expect("不是說修好：" + s, ["當成說修好"] if claims(s) else [], None)
    for s in ("掉幀修好了", "不再掉幀，修好了", "不能說掉幀還在，修好了", "不得不說掉幀修好了", "不能說掉幀沒修好", "選單不能說修好，掉幀修好了", "掉幀沒跑，不說了，修好了", "掉張數解決了", "掉幀別說修好", "掉幀未修好"): expect("說了修好：" + s, ["R24"] if claims(s) else [], "R24")
    with tempfile.TemporaryDirectory() as tmp:      # 整段真的跑：假的遊戲程式、真的搬快取
        root, cache = os.path.join(tmp, "Windows"), os.path.join(tmp, "DXCache"); real = os.path.join(root, GAME_EXE); os.makedirs(os.path.dirname(real)); os.makedirs(cache); open(real, "wb").write(b"game" * 1000); fake = os.path.join(tmp, "fake.py"); open(fake, "w").write(FAKE)
        man = os.path.join(tmp, "manifest.json"); json.dump({"version": "0", "bytes": 4000, "download": 4000, "files": [{"path": GAME_EXE.replace(os.sep, "/"), "parts": [{"bytes": 4000, "sha256": hashlib.sha256(b"game" * 1000).hexdigest()}]}]}, open(man, "w"))
        used = []
        class G:
            def __init__(s, how, exe, *a): assert open(exe, "rb").read() == b"game" * 1000; used.append(os.path.basename(exe)); s.f = next(x for x in a if x.startswith("-AzrRunRecord=")).split("=", 1)[1]; [os.path.exists(x) and os.remove(x) for x in (s.f + ".quit",)]; s.p = subprocess.Popen([sys.executable, "-I", fake, s.f, how, cache, *a])
            def alive(s): return s.p.poll() is None
            def close(s): open(s.f + ".quit", "w").close()
            def vram(s): return 5000
            def back(s): return how == "back"
            def code(s):
                try: return s.p.wait(3)
                except subprocess.TimeoutExpired: return None
        for how, want in (("ok", None), ("crash", "不見了"), ("die", "不見了"), ("hang", "卡死"), ("cached", "全新狀態"), ("dirty", "正常離開"), ("back", "導演回來用電腦"), ("twice", "第二次開，遊戲自己不見了"), ("boom", "空戰和核爆那一趟沒有正常離開")):
            open(os.path.join(cache, "old.nvph"), "w").write("別的遊戲的"); os.path.exists(os.path.join(cache, "new.nvph")) and os.remove(os.path.join(cache, "new.nvph"))
            r = first(lambda *a: G(how, *a), man, root, os.path.join(tmp, "t"), say=lambda s: 0, dirs=[cache], others=lambda: [], beat=.05, stuck=2 if how == "hang" else 30); expect("整段跑，遊戲 " + how, judge(r, "first", man_sha(man), full), want)
            if open(os.path.join(cache, "old.nvph")).read() != "別的遊戲的" or open(real, "rb").read() != b"game" * 1000 or os.path.exists(os.path.join(tmp, "t", "fresh")): lost.append("動到別的東西或沒收乾淨 " + how)
        if len(set(used)) != 9: lost.append("執行檔名稱重複用了 %d" % len(set(used)))
        class W:      # 假的溫度計
            rows = property(lambda s: [[time.time() + .2 * i - 60, 80, 0, 100] for i in range(300)])
            def close(s): pass
        r = heat(lambda *a: G("heat", *a), man, root, os.path.join(tmp, "t"), W, say=lambda s: 0, others=lambda: [], beat=.05, stuck=30); lk = r["legs"]; set(lk) == set(LEGS) and not r.get("error") and all(x.get("closed") and x["smi"] and x["exit_code"] == 0 for x in lk.values()) or lost.append("掉幀那兩趟整段跑不完：%s" % r.get("error"))
        tb = os.path.join(tmp, "t"); pr = lambda how, w: probe(lambda *a: G(how, *a), root, tb, w, say=lambda s: 0, beat=.05, stuck=30)
        class Blind(W): rows = property(lambda s: [[1, 60, None, 9]])
        expect("試量：都量得到", pr("heat", W), None); expect("試量：煞車讀不到", pr("heat", Blind), "nvidia-smi"); expect("試量：遊戲當掉", pr("crash", W), "不見了")
        rw = first(lambda *a: G("ok", *a), man, root, tb, say=lambda s: 0, dirs=[cache], others=lambda: [], beat=.05, watch=W); "最高 80 度" in warm_line(rw) or lost.append("first 沒記溫度")
        def cannot(*a): raise SystemExit("90 秒沒有出現遊戲視窗")
        expect("視窗開不起來", judge(first(cannot, man, root, os.path.join(tmp, "t"), say=lambda s: 0, dirs=[cache]), "first", man_sha(man), full), "停了")
        open(real, "ab").write(b"!"); expect("開的那份和要上線的差一個位元組", judge(first(cannot, man, root, os.path.join(tmp, "t"), say=lambda s: 0, dirs=[cache]), "first", man_sha(man), full), "同一包")
    # 真的入口：r2_ue.py check --go，雲端那頭換成假的。沒過就不可以寫到線上清單
    sys.path.insert(0, HERE); import contextlib, io, r2_ue
    made = lambda v: json.dumps({"version": v, "files": [{"path": "版本.txt", "parts": [{"url": "parts/x.bin", "size": 3}]}], "setup": {"url": "parts/s.bin", "size": 4}}); before = json.dumps({"version": "0", "bytes": 1.5e9, "download": 1.3e9}); A1, A2 = but(good, manifest_sha256="這一包", to_fly_sec=75), but(nk, manifest_sha256="這一包")
    head = r2_ue.seen.full("HEAD"); pic = os.path.join(tempfile.gettempdir(), "azr_seen_%d.png" % os.getpid()); open(pic, "wb").write(b"\x89PNG\r\n\x1a\n" + bytes(6000)); eye = {"what": "光束三圈", "message": "cmsg_" + "A" * 24, "shots": {pic: r2_ue.seen.sha(pic)}, "shot_commit": head, "commits": ["b85b14ad"], "shot_by": "Maker", "seen_by": "Eye", "verdict": "過", "note": "三圈分得開"}
    for name, a, b, want in (("兩份紀錄都過", A1, A2, True), ("沒有開過的紀錄", None, A2, False), ("沒有核爆紀錄", A1, None, False), ("開過的是別包", good, A2, False), ("著色器上限未定，沒給協調者看", A1, A2, False), ("著色器上限未定，協調者看過", A1, A2, True), ("比上一包慢兩成，沒說原因", but(A1, to_fly_sec=88), A2, False), ("比上一包慢兩成，說了原因", but(A1, to_fly_sec=88), A2, True), ("掉幀沒過，協調者看過", A1, A2, True), ("掉幀沒過，沒給協調者看", A1, A2, False), ("掉幀沒過，卻說修好", A1, A2, False), ("掉幀過了", A1, A2, True), ("R2 滿了", A1, A2, False), ("核爆夜裡死白", A1, but(A2, runs__night__frames=[[s, 1.0] for s, _ in film]), False), ("看圖：0.61.3 沒有看圖紀錄", A1, A2, False), ("看圖：0.61.3 有一項退回", A1, A2, False), ("看圖：0.61.3 都有別人看過", A1, A2, True)):
        text = made("0.61.3" if "看圖" in name else "0.61.2"); pack = hashlib.sha256(text.encode()).hexdigest(); a, b = [x and dict(x, manifest_sha256=pack if x["manifest_sha256"] == "這一包" else x["manifest_sha256"]) for x in (a, b)]
        r2_ue.seen.load = lambda v: {"version": v, "items": [] if "沒有看圖" in name else [eye, dict(eye, verdict="退回", note="裂口黑")] if "退回" in name else [eye]}
        shop = {"ue/parts/x.bin": ("版本\r\n程式 " + head).encode(), r2_ue.NEXT: json.dumps({"manifest": text, "parts": {"parts/x.bin": [3, "e"], "parts/s.bin": [4, "e"]}}).encode(), r2_ue.LIVE: before.encode()}; shop[key("first", hashlib.sha256(before.encode()).hexdigest())] = json.dumps(but(good, to_fly_sec=70)).encode(); shop.update({key(k, pack): json.dumps(v).encode() for k, v in (("first", a), ("nuke", b), ("heat", but(ht, manifest_sha256=pack, **({"legs__level__game__frame_p99_ms": 63.5} if "掉幀沒過" in name else {})))) if v})
        def call(path, data=None, method="GET", raw=False):
            k = r2_ue.urllib.parse.unquote(path.split("/objects/")[1]) if "/objects/" in path else ""
            if method == "PUT": shop[k] = data; return
            if k: return shop[k]
            return {"result": {"enabled": False, "domains": []}}
        class Room:      # 假的 R2 總量檢查：滿了就擋，沒滿就寫進假的 bucket
            def need(s, items):
                if "R2 滿了" in name: raise SystemExit("R2 會變成 43.70 GB，超過 10 GB，沒有傳")
                s.ok = dict(items)
            def put(s, full, d, ct, cc=""): assert s.ok[full] == len(d); shop[full.split("/", 1)[1]] = d
        r2_ue.r2_room.Room = Room; r2_ue.call, r2_ue.base, r2_ue.listing = call, lambda: "/b", lambda b: {"ue/parts/x.bin": (3, "e"), "ue/parts/s.bin": (4, "e")}; keep = dict(LIMITS); LIMITS.update(full); r2_ue.fr.LIMITS.update(dict(full, **({k: None for k in OPEN} if "未定" in name else {}))); out = io.StringIO(); stop = None
        with contextlib.redirect_stdout(out):
            try: r2_ue.check(True, "空戰掉幀修好了" if "卻說修好" in name else "多了敵機" if "說了原因" in name else "", "" if "沒給協調者看" in name else "可以")
            except SystemExit as e: stop = str(e)
        LIMITS.update(keep); live = shop[r2_ue.LIVE] == text.encode(); expect("check --go：" + name, [] if live and not stop else ["沒上線" if not live and stop else "寫了線上卻又報錯"], None if want else "沒上線")
        if "看圖" in name and not want and "R37" not in out.getvalue(): lost.append(name + "：不是因為看圖擋的")
    os.remove(pic); print("自我測試：%d 種，%s" % (n[0], "全部正確" if not lost else "不對的：" + "、".join(lost))); return 2 if lost else 0

def main(a):
    if a == ["test"]: return test()
    if a[:1] == ["judge"] and len(a) == 3:
        r = json.load(open(a[1], encoding="utf-8")); no = [] if r.get("kind") == "heat" else judge(r, r.get("kind") if r.get("kind") == "nuke" else "first", man_sha(a[2])); no += judge_heat(r, man_sha(a[2])) if r.get("kind") == "heat" else []; print("過" if not no else "沒過：\n  " + "\n  ".join(no)); return 2 if no else 0
    print(__doc__); return 2
if __name__ == "__main__":
    for s in (sys.stdout, sys.stderr): s.reconfigure(encoding="utf-8", errors="replace")
    try: sys.exit(main(sys.argv[1:]))
    except Exception as e: print("關卡自己壞了，當作沒過：%s: %s" % (type(e).__name__, e), file=sys.stderr); sys.exit(2)
