# -*- coding: utf-8 -*-
"""併之前的畫面關：改到雲、天空、海、光、後製，就用導演認可的機位拍一次，和上一版相減；多了他沒叫改的差別就不准推上整合分支。
起因：導演 2026-12-31 11:31「你總是能把做好的東西再改爛，然後再重來」（遠雲 12-28 被我們自己弄掉，三天後他自己圈出來）。
  python3 -I tools/ue/look_gate.py run                在雲端拍兩批（約 25 分鐘），和認可的底圖比，過了就寫進 ue/docs/look_gate.json，要跟著 commit
      --ok 機位=訊息編號:他叫改什麼                     這個機位的差別是導演叫改、看過點頭的（可以寫多次）：過關以後換成新底圖，原話編號一起記。沒有訊息編號就不准寫
      --base 機位,機位                                 還沒有認可底圖的機位，用這次拍的當底，標「暫用，未認可」；已經認可的不准用這個換
底圖不會跟著每一版往前移：一直跟他點頭的那張比，才不會每次差一點點、最後整個不見。
  python3 -I tools/ue/look_gate.py compare <舊> <新>   只比兩個資料夾
  python3 -I tools/ue/look_gate.py check [commit [遠端現在的 commit]] 這個 commit 的雲、天空、海、光拍過、比過了沒（推整合分支時 gate.py 會自己跑）
  python3 -I tools/ue/look_gate.py test                故意弄錯，確認擋得住
結束碼 0＝過、2＝擋。拍圖要先把這一版抄進雲端 Unreal 專案編好；專案和 repo 不一樣會擋。
"""
import hashlib, json, math, os, re, subprocess, sys, time
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
REC, STORE = "ue/docs/look_gate.json", "/mnt/project-files/Azure_Requiem/畫面關"
BASE = STORE + "/底圖"      # 每個機位一張 png，來歷寫在 底圖.json
PROJ, SHOOT, OUT = os.environ.get("AZR_PROJ", "/opt/azr/proj"), os.environ.get("AZR_SHOOT", "/opt/azr/shoot.sh"), "/opt/azr/out/look"
OKDIR = "/mnt/project-files/Azure_Requiem/"
MODE = "ue/Source/AzrWeather/Private/AzrWeatherGameMode.cpp"
# 會動到雲、天空、海、光、後製的檔。沒列在「不算」裡的著色器一律算，新加的檔才不會漏
LOOK = re.compile(r"^ue/(Shaders/.*\.us[fh]|Source/AzrWeatherShaders/.*\.(cpp|h)|Source/AzrWeather/(Private|Public)/(Core/)?[^/]*\.(cpp|h)|Scripts/(build_ground_content|build_sky_set|build_cloud_vol|build_cloud_vol_sun|build_weather_content|build_real_cloud|azr_cloud_fx)\.py|Config/DefaultEngine\.ini)$")
NOT = re.compile(r"/(Azr(Aircraft|AircraftCloud|AircraftFx|Anzu|BoomFx|Canopy|CloakFx|Hastur|Mobile|NightCity|PlaneShade|PlaneLight|PlaneTone|Stage3\w*|Wake|Boom|F14|F14Fx|Planes|HasturFx|Arms|DronePawn|DroneCore|MemList|Prewarm|PsoPlan|WarmCompute|ShotRunner|ShotPerf|ShotList|JsonLite|FxCore|PlaneFx|Takeoff|TakeoffFile|WeatherHUD)|SAzr\w+)\.\w+$")
AT = {"pos_ft": [-98425, 32808, 400], "preset": "clear", "cloud_time": 0, "ocean_time": 0, "exposure": "fixed", "vfov": 50, "date": [2026, 3, 20], "check": ["approved"]}
def cam(name, ft, yaw, pitch, hour, say, pic="", at=None, **cv): return dict(AT, name=name, label=name, pos_ft=(at or AT["pos_ft"][:2]) + [ft], yaw=yaw, pitch=pitch, time=hour, cvars={"azr.CloudVol": 1, "azr.CloudPass": 1, "azr.CloudHigh": 1, **cv}), say, pic
# 第一格是 -AzrSkySet，第二格是縮小版陽光圖第一份的編號。白天用認可的晴天，日落用雲海，和遊戲選的一樣
# 前後兩張至少要離 6 公里，或太陽差 1 度以上，不然海平線那圈遠雲還是上一張位置畫的（12-31：10,000 呎接著拍 20,000 呎，遠雲被拉成一排尖刺，差點當成遊戲壞掉）
SETS = [(1, 18, [cam("day_400", 400, 335, 17, 16.2, "平常白天 16:12，400 呎", "ROG_1228_晴天_a86cfc50/認可機位_1612.png"),
                 cam("day_10k", 10000, 335, -3, 16.35, "白天 16:21，10,000 呎平視，看遠雲")]),
        # 核爆要排最後：第一張就拍核爆，畫面上不會有蘑菇雲（12-31 拍到過）
        (0, 27, [cam("dusk_10k", 10000, 265, -3, 17.75, "日落 17:45，10,000 呎，看雲山和海平線"),
                 cam("nuke_20k", 19685, 265, -4, 17.75, "日落核爆 40 秒，20,000 呎", **{"azr.Nuke.HoldSec": 40})]),
        # 導演 12-31 選的那片日落（第 4 份天空），遊戲裡 17:20～18:15 起飛用
        (4, 27, [cam("dusk_400", 400, 281, 14, 17.8333, "日落 17:50，400 呎", "ue_基準圖_導演認可/基準_日落09_1750_0400ft_r18.png", [-40250, 10790])])]
# 雲端專案要裝這幾份雲圖才准拍（sha256 前 12 碼）：12-31 高空雲圖裝成舊的，白天少一片碎雲，差點被當成底圖。要換素材先改這裡
PACK = {"Skies/1/VT_AzrVolS": "fff13b804ad7", "Skies/1/VT_AzrVolSun": "4c580b049f5a", "Skies/1/T_AzrVolHi": "49f8534712d6", "Textures/CloudsReal/VT_AzrVolS": "ee68ebbe2f90", "Textures/CloudsReal/VT_AzrVolSun": "b15520132a84", "Textures/CloudsReal/T_AzrVolHi": "b72739c08f4e"}
CAMS = {c[0]["name"]: c for s in SETS for c in s[2]}
# 差多少算有差（0～255，8×8 點一塊的平均；海平線上下各 6% 高另外用 4×4 看細）。同一版重拍的雜訊：整張平均 .06～.21、單點最多 29【我們訂的】
#   a86cfc50 對 5a1d00c0（遠雲不見那次）沒壞的地方只差 .3～.6，壞的那一帶差 9.2，中間空得很開
BLOCK, BAND, FEW, LESS = 3.0, 3.0, .002, .75

def git(*a): return subprocess.run(["git", "-c", "core.quotepath=off", *a], cwd=ROOT, capture_output=True, check=True, timeout=60).stdout.decode("utf-8", "replace")
def files(rev): return {l.split("\t")[1]: l.split()[2] for l in git("ls-tree", "-r", rev, "ue/").splitlines() if LOOK.match(l.split("\t")[1]) and not NOT.search(l.split("\t")[1])}
def key(rev): return hashlib.sha1("\n".join("%s %s" % x for x in sorted(files(rev).items())).encode()).hexdigest()[:12]
def record(rev=None):
    try: return json.loads(git("show", rev + ":" + REC) if rev else open(os.path.join(ROOT, REC), encoding="utf-8").read())
    except (subprocess.CalledProcessError, OSError): return {}
def check(rev="HEAD", was=None):
    """回空字串＝拍過、比過。was＝遠端現在那個 commit：雲、天空、海、光的檔一個都沒動，就不用拍"""
    k, r = key(rev), record(rev)
    if was and k == key(was): return ""
    if r.get("key") == k: return ""
    return "雲、天空、海、光的檔和上一次比過的不一樣（現在 %s，比過的 %s）" % (k, r.get("key", "沒有"))

def horizon(name, h): c = CAMS[name][0]; return h * (.5 + .5 * math.tan(math.radians(c["pitch"])) / math.tan(math.radians(c["vfov"] / 2)))
def blocks(d, n): h, w = d.shape[0] // n * n, d.shape[1] // n * n; return abs(d[:h, :w].reshape(h // n, n, w // n, n, 3).mean((1, 3))).max(2)
def fluff(x):
    """每一格（40×40 點）有多少雲的細節：和周圍 13 點平均差多少。雲不見了就會掉下來，和整張亮一點暗一點無關"""
    import numpy as np
    g = x.astype(float).mean(2); c = np.cumsum(np.cumsum(np.pad(np.pad(g, 6, "edge"), ((1, 0), (1, 0))), 0), 1); m = (c[13:, 13:] - c[:-13, 13:] - c[13:, :-13] + c[:-13, :-13]) / 169; d = abs(g - m); h, w = d.shape[0] // 40 * 40, d.shape[1] // 40 * 40
    return d[:h, :w].reshape(h // 40, 40, w // 40, 40).mean((1, 3))
def measure(a, b, name):
    d = b.astype(float) - a.astype(float); h = a.shape[0]; y = min(max(horizon(name, h), 0), h); lo, hi = int(max(y - .06 * h, 0)) // 4 * 4, int(min(y + .06 * h, h)) // 4 * 4
    whole, band = blocks(d, 8), blocks(d[lo:hi], 4)
    r = {"整張平均差": round(float(abs(d).mean()), 2), "整張有差的塊": round(float((whole > BLOCK).mean()), 4), "海平線最多差": round(float(band.max()), 1), "海平線有差的塊": round(float((band > BAND).mean()), 4)}
    p, q = fluff(a), fluff(b); r["雲變少的格"] = int(((p > 1.5) & (q < p * LESS)).sum())
    r["過"] = r["整張有差的塊"] <= FEW and r["海平線有差的塊"] <= FEW and not r["雲變少的格"]; return r, (lo, hi)
def compare(old, new, ok={}, sheet=True):
    import numpy as np; from PIL import Image
    out, good = {}, True
    for n in CAMS:
        try: a, b = [Image.open(os.path.join(d, n + ".png")).convert("RGB") for d in (old, new)]
        except OSError as e: print("✗ %s：少圖（%s）" % (n, e)); good = False; continue
        A, B = np.asarray(a), np.asarray(b)
        if A.shape != B.shape: print("✗ %s：大小不一樣" % n); good = False; continue
        r, (lo, hi) = measure(A, B, n); out[n] = r
        if not r["過"] and n in ok: r["導演叫改"] = ok[n]
        fine = r["過"] or n in ok; good &= fine; print("%s %s（%s）：%s" % ("○" if fine else "✗", n, CAMS[n][1], "、".join("%s %s" % x for x in r.items() if x[0] != "過")))
        if sheet:      # 上排：舊、新；下排：差別放大 8 倍、他認可的圖（ROG 拍的，只給人看方向，不算分）
            w, h = a.size; s = Image.new("RGB", (w * 2, h * 2)); s.paste(a, (0, 0)); s.paste(b, (w, 0)); s.paste(Image.fromarray(np.clip(abs(B.astype(int) - A) * 8, 0, 255).astype("uint8")), (0, h)); p = OKDIR + CAMS[n][2]
            if CAMS[n][2] and os.path.exists(p): s.paste(Image.open(p).convert("RGB").resize((w, h)), (w, h))
            s = s.resize((1920, 1080)); s.save(os.path.join(new, n + "_舊_新_差別.jpg"), quality=88)
    return out, good

def shoot(out):
    look = re.search(r'FlightLook = TEXT\("([^"]+)"', open(os.path.join(ROOT, MODE), encoding="utf-8").read()).group(1); par = {k: float(v) for k, v in (x.split("=") for x in look.split(","))}      # 雲的參數直接抄遊戲現在用的
    subprocess.run(["rm", "-rf", OUT]); os.makedirs(OUT); subprocess.run(["chmod", "777", OUT])
    # -AzrAlign：固定在同一格按下拍照。以前看著色器編多久，每次差 1～3 格，同一版拍兩次就差 0.3～0.5 階，常被擋；固定以後 0.61.0 和 0.61.1 同一格一個點都不差（01-01，1280×720）。
    # 29：畫面抖動每 11 格一輪，掃 8～49 格，底圖 day_400 是在 18、29、40 那一格拍的；拍在別格，連 0.61.0 自己都過不了自己的底圖
    for sky, first, cams in SETS:
        j = "%s/%d.json" % (OUT, sky); json.dump({"settle_frames": 30, "settle_seconds": 0, "max_wait_seconds": 900, "res": [1280, 720], "exposure": "fixed", "shots": [dict(c[0], params={k: int(v) if v == int(v) else v for k, v in par.items()}) for c in cams]}, open(j, "w")); t = time.time()
        subprocess.run(["su", "ue", "-c", "timeout -s KILL 3000 %s %s/ue/AzureRequiem.uproject %s %s -AzrAlign=8 -AzrAlignHold=29 -AzrSkySet=%d '-ini:Engine:[ConsoleVariables]:azr.CloudPass.SunFirst=%d,[ConsoleVariables]:azr.Isles=0,[ConsoleVariables]:azr.IsleTrees=0' -ResX=1280 -ResY=720 > %s/%d.log 2>&1" % (SHOOT, PROJ, j, OUT, sky, first, OUT, sky)])
        log = open("%s/%d.log" % (OUT, sky), encoding="utf-8", errors="replace").read(); print("第 %d 份天空拍了 %d 分鐘" % (sky, (time.time() - t) / 60), flush=True)
        for l in log.splitlines():
            if "錄影檢查沒過" in l or re.search(r"Azr\w+\.us[fh].*error", l): print("  " + l[:300])
    os.makedirs(out, exist_ok=True)
    for n in CAMS:
        if os.path.exists("%s/%s.png" % (OUT, n)): subprocess.run(["cp", "%s/%s.png" % (OUT, n), out])
    lost = [n for n in CAMS if not os.path.exists(os.path.join(out, n + ".png"))]
    if lost: raise SystemExit("沒拍到：" + "、".join(lost) + "。看 %s 的記錄檔" % OUT)

def run(a):
    ok = {}
    for x in [a[i + 1] for i, v in enumerate(a) if v == "--ok"]:
        m = re.match(r"(\w+)=(cmsg_\w{20,}):(.+)$", x)
        if not m or m.group(1) not in CAMS: print("--ok 要寫成 機位=導演的訊息編號:他叫改什麼"); return 2
        ok[m.group(1)] = m.group(2) + " " + m.group(3)
    if git("status", "--porcelain", "--", "ue/Source", "ue/Shaders", "ue/Scripts", "ue/Config").strip(): print("先 commit 再拍，不然記的不是這一版"); return 2
    bad = [f for f in files("HEAD") if f != "ue/Config/DefaultEngine.ini" and (not os.path.exists(PROJ + "/" + f) or open(PROJ + "/" + f, "rb").read() != open(os.path.join(ROOT, f), "rb").read())]
    if bad: print("Unreal 專案裡不是這一版：" + "、".join(bad[:5])); return 2
    so = PROJ + "/ue/Binaries/Linux/libUnrealEditor-AzrWeatherShaders.so"; late = [f for f in files("HEAD") if "/AzrWeatherShaders/" in f and os.path.getmtime(PROJ + "/" + f) > os.path.getmtime(so)]
    if late: print("抄過去還沒編：" + "、".join(late[:5])); return 2
    def sha(f): return hashlib.sha256(open(f, "rb").read()).hexdigest()[:12] if os.path.exists(f) else "沒有這個檔"
    wrong = [f for f, h in PACK.items() if sha("%s/ue/Content/AzrWeather/%s.uasset" % (PROJ, f)) != h]
    if wrong: print("雲端專案裝錯雲圖，照 解壓順序.md 重裝再拍：" + "、".join(wrong)); return 2
    os.makedirs(BASE, exist_ok=True); from_ = json.load(open(BASE + "/底圖.json", encoding="utf-8")) if os.path.exists(BASE + "/底圖.json") else {}
    k = key("HEAD"); c = git("rev-parse", "--short", "HEAD").strip(); out = "%s/%s" % (STORE, k); first = a[a.index("--base") + 1].split(",") if "--base" in a else []
    if [n for n in first if n not in CAMS or not from_.get(n, {"why": "暫用"})["why"].startswith("暫用")]: print("--base 只給還沒有認可底圖的機位；換底圖要用 --ok 加導演的訊息編號"); return 2
    if [n for n in CAMS if n not in first and not os.path.exists("%s/%s.png" % (BASE, n))]: print("有機位還沒有底圖，寫 --base 機位"); return 2
    if "--again" not in a: shoot(out)      # --again：圖拍好了，只重比
    def adopt(n, why): subprocess.run(["cp", "%s/%s.png" % (out, n), BASE], check=True); from_[n] = {"commit": c, "why": why}; json.dump(from_, open(BASE + "/底圖.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    for n in first: adopt(n, "暫用，未認可")
    res, good = compare(BASE, out, ok)
    if not good: print("擋下：有導演沒叫改的差別，不准併。並排圖在 " + out); return 2
    for n in ok: adopt(n, "導演 " + ok[n])
    new = {"key": k, "commit": c, "pictures": out, "base": {n: from_[n] for n in CAMS if n in from_}, "result": res}
    open(os.path.join(ROOT, REC), "w", encoding="utf-8").write(json.dumps(new, ensure_ascii=False, indent=1) + "\n"); print("過。把 %s 一起 commit" % REC); return 0

def test():
    import numpy as np
    g = np.random.default_rng(1); a = (g.random((720, 1280, 3)) * 40 + 100).astype(int); n = "dusk_10k"; y = int(horizon(n, 720)); lost = []
    def expect(say, b, want): r, _ = measure(a, b, n); print("  %s：%s" % ("放行" if r["過"] else "擋住", say)); r["過"] == want or lost.append(say)
    expect("同一版重拍的雜訊", np.clip(a + g.integers(-3, 4, a.shape), 0, 255), True)
    b = a.copy(); b[y - 20:y, 400:660] += 12; expect("海平線多一小排雲", b, False)
    b = a.copy(); b[y - 1:y + 1] += 14; expect("海平線一條兩點高的橫線", b, False)
    expect("整張亮 4 階", a + 4, False); b = a.copy(); b[40:160, 800:1040] -= 9; expect("天上少一塊雲", b, False)
    far = OKDIR + "第一關晴天對照_1231/原圖/%s_1612_400ft.png"      # 真的弄壞過的那次：12-28 弄丟的遠雲，三天後導演自己圈出來。底圖就是照 a86cfc50 那張組的
    if os.path.exists(far % "5a1d00c0") and os.path.exists(BASE + "/day_400.png"):
        from PIL import Image
        p, q = [np.asarray(Image.open(x).convert("RGB")).astype(int) for x in (BASE + "/day_400.png", far % "5a1d00c0")]; r, _ = measure(p, q, "day_400"); r["過"] and lost.append("弄丟遠雲那次")
        print("  %s：弄丟遠雲那次（a86cfc50 對 5a1d00c0）%s" % ("放行" if r["過"] else "擋住", {k: v for k, v in r.items() if k != "過"}))
        r, _ = measure(q, q, "day_400"); r["過"] or lost.append("自己比自己")
    else: print("  （沒有共用資料夾，弄丟遠雲那次這裡測不到）")
    for f, want in (("ue/Shaders/AzrCloudPass.usf", 1), ("ue/Shaders/AzrNew.ush", 1), ("ue/Source/AzrWeather/Private/AzrWeatherDirector.cpp", 1), ("ue/Source/AzrWeatherShaders/Private/AzrLocalExposure.cpp", 1), ("ue/Shaders/AzrNightCity.ush", 0), ("ue/Source/AzrWeather/Ground/AzrStage3Detail.cpp", 0), ("ue/Source/AzureRequiem/Hud/SAzrFlightHud.cpp", 0)):
        if bool(LOOK.match(f) and not NOT.search(f)) != bool(want): lost.append(f)
    print("自我測試：" + ("全部正確" if not lost else "不對的：" + "、".join(lost))); return 2 if lost else 0

def main(a):
    if a[:1] == ["run"]: return run(a[1:])
    if a[:1] == ["compare"] and len(a) == 3: return 0 if compare(a[1], a[2])[1] else 2
    if a[:1] == ["check"]: w = check(*a[1:3]); print(w or "畫面關：這一版拍過、比過了"); return 2 if w else 0
    if a == ["test"]: return test()
    print(__doc__); return 2
if __name__ == "__main__":
    for s in (sys.stdout, sys.stderr): s.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main(sys.argv[1:]))
