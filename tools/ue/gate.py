# -*- coding: utf-8 -*-
"""老是再犯的錯，機器自動擋（導演 2026-12-29 18:57「把這東西做進你的腦子裏面」：反覆叮囑沒用，改成會報錯的檢查）。
  python3 -I tools/ue/gate.py source [repo 或專案的上一層]   程式：核爆時間、掀飛、視角、定案數值、地球曲率、著色器（約 3 秒）
  python3 -I tools/ue/gate.py staged                        同上，但看準備 commit 的那份，另查金鑰（pre-commit 會自己跑）
  python3 -I tools/ue/gate.py package <打包出來的 Windows>   安裝包：聲音、13 首配樂、敵機、武器都在，沒有夾帶設定檔
  python3 -I tools/ue/gate.py log <打包紀錄>                 有材質或著色器編不過就擋
  python3 -I tools/ue/gate.py hook                          Claude Code 的 PreToolUse 用（.claude/settings.json）：不准用 --no-verify 跳過檢查
  python3 -I tools/ue/gate.py test                          故意弄錯每一條，確認真的會擋（改這支檔以後要跑）
結束碼 0＝過、2＝擋（Claude Code 的 hook 只有 2 才擋得住，1 會照樣放行）。說明見 ue/docs/gate.md
導演改了主意：改下面的 VALUES，把他的新原話和訊息編號一起換掉。不准只改數字、不准加「先跳過」的開關。"""
import json, os, re, struct, subprocess, sys
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
MSG = "cmsg_01L9yBdXPVuB4Ayt25crsJ8r"      # 導演訊息編號的共同開頭
SIM, JET = "ue/Source/AzureRequiem/Sim/AzrSimNuke.cpp", "ue/Source/AzureRequiem/Game/AzrJetPawn.cpp"
COMBAT, DIST = "ue/Source/AzureRequiem/Game/AzrCombat.cpp", "ue/Source/AzrWeather/Public/Core/AzrCloudDisturb.h"
DIRECTOR, PASS = "ue/Source/AzrWeather/Private/AzrWeatherDirector.cpp", "ue/Source/AzrWeatherShaders/Private/AzrCloudPass.cpp"
NUKE = "ue/Source/AzrWeather/Private/AzrCloudNuke.cpp"
# 導演的話：(原話, 訊息編號, 我們的補充)。編號 None＝我們訂的。原話那格只准放他打的字
KEEP = ("發亮時間3倍，跟核爆持續時間無關，持續時間不變", "ApiVvZDqRT4Vs5vRxAWLVp", "150、300 秒是我們照這句訂的")
FOV = ("直向30度，橫向照著換算", "U8BxS1GPY79JKvbsZJmvKM")
KNOCK = ("衝擊波沒有把飛機掀飛，我只要你重做視覺效果，你不要連掀飛也拿掉好嗎", "PsaxPo1MuWhEreKpnvdiSU")
SOUND = ("武器聲音、配樂、網頁版已經提供，照用就好／敵機也要做好", "NEAuEje8Ha22B7GbdxUBji", "0.60.0～0.60.2 三包都沒有聲音，是素材沒進包")
OURS = lambda s: (s, None)
def cvar(name): return r'TEXT\("' + re.escape(name) + r'"\),\s*(-?[\d.]+)f?'
# 已經定案的數值：叫什麼、檔案、怎麼找、應該是多少、導演的話
VALUES = [
    ("核爆的煙幾秒散完", DIST, r"\bkNukeSmoke\s*=\s*([\d.]+)", 150, KEEP),
    ("被推開的雲幾秒合回來", DIST, r"\bkNukeBack\s*=\s*([\d.]+)", 300, KEEP),
    ("核爆橘光放慢幾成（.3＝約 3 倍久）", DIST, r"NukeGlowT\(double t\)[^\n]*\*\s*([\d.]+);", .3, ("爆炸時的橘黃、橘紅的光線要維持300%時間長度", "R1ZsCxo4Mzh1o3YgSwfYpw")),
    ("平飛的直向視角 azr.ViewFov", JET, cvar("azr.ViewFov"), 30, FOV),
    ("測試固定鏡頭的視角 AzrTestFov", JET, r"TestFov\s*=\s*\[\]\s*\{\s*float V\s*=\s*([\d.]+)", 30, FOV),
    ("海平線那圈假雲 azr.CloudRing", PASS, cvar("azr.CloudRing"), 1, ("無論啥高度，海平線都貼假雲", "KykEBL18vSrkUTQMWaGzzv")),
    ("假雲不透明幾成", "ue/Shaders/AzrCloudPass.usf", r"#define\s+AZRP_RINGSEE\s+([\d.]+)", .5, ("改成50%", "ESQsgDXevsSCZ5J2XBNuSy")),
    ("平常白天不用鮮藍那組 azr.VividDay", DIRECTOR, cvar("azr.VividDay"), 0, ("我比較喜歡右邊的色彩感／左邊也行，但那是在超級好天氣", "QEVvnAqmnG4yZr4YiTFaQ3")),
    ("平常白天的海調藍幾成 azr.SeaMid", DIRECTOR, cvar("azr.SeaMid"), .5, ("海改的太藍了，再退回接近我講的灰色那個版本一半", "26UjZqnN5U1VNF3Ur2TSXf")),
    ("拍照用的核爆快轉 azr.Nuke.Rate", NUKE, cvar("azr.Nuke.Rate"), 1, OURS("測試開關不可以留在開的狀態出包")),
    ("拍照用的核爆定格 azr.Nuke.HoldSec", NUKE, cvar("azr.Nuke.HoldSec"), -1, OURS("測試開關不可以留在開的狀態出包")),
]
CVARS = {m.group(0): v[3] for v in VALUES for m in [re.search(r"azr\.[A-Za-z.]+$", v[0])] if m}

class Bad(list):
    def add(self, where, what, said, fix):
        q = "導演「%s」（%s%s）" % (said[0], MSG, said[1]) if said[1] else "我們訂的：" + said[0]
        if len(said) > 2: q += "。" + said[2]
        self.append("✗ %s\n    哪裡：%s\n    依據：%s\n    怎麼改：%s" % (what, where, q, fix))

def strip(t):
    """拿掉註解（字串留著），換行保留才算得出第幾行"""
    return re.sub(r'"(?:\\.|[^"\\\n])*"|//[^\n]*|/\*.*?\*/', lambda m: m.group(0) if m.group(0)[0] == '"' else "\n" * m.group(0).count("\n"), t, flags=re.S)
def body(t, head):
    """從函式開頭到對應的右大括號，去掉空白"""
    i = t.find(head); j = t.find("{", i); n = 0
    for k in range(j, len(t)) if i >= 0 and j >= 0 else ():
        n += (t[k] == "{") - (t[k] == "}")
        if not n: return re.sub(r"\s+", "", t[j:k + 1])
    return ""

def values(read, bad):
    for name, path, pat, want, said in VALUES:
        t = strip(read(path)); m = list(re.finditer(pat, t)); fix = "改回 %g。導演真的改了主意，才改 tools/ue/gate.py 的 VALUES，並換上他的新原話和訊息編號" % want
        if len(m) != 1: bad.add(path, "%s：應該剛好一處，找到 %d 處" % (name, len(m)), said, "照原樣放回去；只是搬家或改名，就更新 tools/ue/gate.py 裡找它的寫法"); continue
        if abs(float(m[0].group(1)) - want) > 1e-6: bad.add("%s:%d" % (path, t.count("\n", 0, m[0].start()) + 1), "%s 現在是 %s，定案是 %g" % (name, m[0].group(1), want), said, fix)

def knock(read, bad):
    fix = "放回去，不准加開關、不准為了錄影關掉。對照 git 裡上一版的同一段"
    s, c, j = strip(read(SIM)), strip(read(COMBAT)), re.sub(r"\s+", "", strip(read(JET)))
    wave, hit, push = body(s, "void Sim::updateNukeWaves("), body(s, "void Sim::blastKnock("), body(c, "void FAzrCombat::Knock(")
    for ok, where, what in [
        ("if(!nukeFreeze(*ac))blastKnock(*ac,w.p,d);" in wave, SIM, "震波掃到飛機時沒有叫 blastKnock"),
        ("isPlayer" not in hit and "isPlayer" not in wave, SIM, "掀飛把玩家另外挑出來，玩家可能不會被掀"),
        ("ac.blastDrift.addScaledVector(n,3*dv);" in hit and "ac.tumble.addScaledVector(t,3);" in hit, SIM, "推走或翻滾的力道被改掉"),
        (push.startswith("{if(!Sim)return;") and push.count("return") == 1 and "Air.pos=azr::V3(Air.pos.x+V.x*Dt" in push and "Sim::Spin(S,Me.tumble,Dt)" in push, COMBAT, "FAzrCombat::Knock 沒有把推走、翻滾套到玩家的飛機"),
        ("Combat.Knock(Air,SimStep,false);" in j and "Combat.Knock(Air,SimStep,true);" in j, JET, "每一步飛行前後沒有各叫一次 Combat.Knock"),
    ]:
        if not ok: bad.add(where, "核爆震波不會把飛機掀飛：" + what, KNOCK, fix)

def overrides(files, read, bad):
    """設定檔、錄影和拍圖的腳本，不可以偷偷蓋掉定案的數值"""
    names = "|".join(re.escape(n) for n in sorted(CVARS, key=len, reverse=True) if n not in ("azr.Nuke.Rate", "azr.Nuke.HoldSec")); pat = re.compile(r"\b(%s)\s*[= ]\s*(-?[\d.]+)|-AzrTestFov=([\d.]+)" % names)
    for p in files:
        cfg = p.startswith("ue/Config/"); tool = p.startswith("tools/ue/") and p != "tools/ue/gate.py" and "/perf_sets/" not in p      # perf_sets 只拿來比時間，會故意一項一項關
        if not (cfg and p.endswith(".ini") or tool and p.endswith((".sh", ".ps1", ".py", ".json", ".txt"))): continue
        for i, l in enumerate(read(p).split("\n"), 1):
            if l.lstrip().startswith((";", "#")): continue
            for m in pat.finditer(l):
                n, v, want = m.group(1) or "-AzrTestFov", float((m.group(2) or m.group(3)).rstrip(".")), CVARS.get(m.group(1), 30)
                if v != want: said = next((x[4] for x in VALUES if x[0].endswith(n)), FOV); bad.add("%s:%d" % (p, i), "%s 被蓋成 %g，定案是 %g" % (n, v, want), said, "拿掉這一段，用遊戲預設的數值")

SECRET = re.compile(r"SecurityToken\s*=\s*\S{8,}|\bgh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|\bAKIA[A-Z0-9]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-ant-[\w-]{20,}")
def secrets(files, read, bad):
    for p in files:
        for i, l in enumerate(read(p).split("\n"), 1):
            if SECRET.search(l): bad.add("%s:%d" % (p, i), "有金鑰或權杖（內容不印出來）", OURS("repo 是公開的，金鑰不准 commit"), "拿掉那一行。DefaultEngine.ini 是 Unreal 自己加的：git checkout ue/Config/DefaultEngine.ini")

def index_of(pak):
    """只讀 .pak 結尾的目錄（檔名是明文），不用讀整包"""
    with open(pak, "rb") as f:
        size = f.seek(0, 2); f.seek(max(0, size - 400)); tail = f.read(); i = tail.rfind(struct.pack("<I", 0x5A6F12E1))
        if i < 0: return b""
        at, n = struct.unpack("<QQ", tail[i + 8:i + 24]); f.seek(at); return f.read(size - at)
def leaf(n): return struct.pack("<I", len(n)) + n.encode()      # 目錄裡的檔名：前面 4 個位元組是長度，後面沒有 0（照 0.60.3 真的包看的）
def package(d, bad):
    names = [os.path.relpath(os.path.join(a, x), d).replace(os.sep, "/") for a, _, b in os.walk(d) for x in b]; paks = [n for n in names if n.endswith(".pak")]; tocs = [n for n in names if n.endswith(".utoc")]
    pak = b"".join(index_of(os.path.join(d, p)) for p in paks); toc = b"".join(open(os.path.join(d, p), "rb").read() for p in tocs)
    if not pak or not toc: bad.add(d, "讀不到包裡的目錄（.pak %d 個、.utoc %d 個）" % (len(paks), len(tocs)), OURS("讀不到就不能說檢查過"), "確認給的是打包出來、裡面有 AzureRequiem.exe 的 Windows 資料夾"); return
    fix = "查 DefaultGame.ini 的 DirectoriesToAlwaysCook／StageAsUFS 和 Content\\AzrWeather\\%s 有沒有檔，補好重新打包"
    songs = [i for i in range(1, 14) if leaf("%02d.ogg" % i) not in pak]
    if songs or b"/AzrWeather/Music/\0" not in pak: bad.add(d, "包裡少了配樂：" + "、".join("%02d.ogg" % i for i in songs or range(1, 14)), SOUND, fix % "Music")
    if leaf("f14_snd.bin") not in pak: bad.add(d, "包裡沒有音效檔 f14_snd.bin，整個遊戲會沒聲音", SOUND, fix % "Sound")
    for n, what in (("Planes", "敵機"), ("Arms", "飛彈和標靶"), ("F14", "F-14")):
        if not re.search(rb"(?<![\w/])" + n.encode() + rb"\0", toc): bad.add(d, "包裡沒有 %s（%s 資料夾）" % (what, n), SOUND, fix % n)
    left = [n for n in names if re.search(r"azr_settings\.json$|(^|/)Saved/|(^|/)起飛設定\.json$|_autolook[^/]*\.json$", n)] + (["pak 裡的 azr_settings.json"] if leaf("azr_settings.json") in pak else [])
    if left: bad.add("、".join(left[:5]), "包裡夾帶了我們測試用的設定或存檔，玩家一開就是我們調過的樣子", OURS("安裝包要是乾淨的預設"), "從打包來源刪掉這些檔（ue\\Saved 不可以進包），重新打包")

BROKEN_OK = ("M_AzrIslandReal_NoNear",)      # 從 0.60.2 起就編不過、只有 azr.IsleGround 2 才用到（預設 4）
def log(path, bad):
    t = open(path, encoding="utf-8", errors="replace").read()
    if not t.strip(): bad.add(path, "打包紀錄是空的", OURS("沒有紀錄就不能說著色器編過"), "重新打包"); return
    for l in sorted({x.strip()[:300] for x in t.splitlines() if "Failed to compile" in x and not any(b in x for b in BROKEN_OK)})[:10]: bad.add(path, l, OURS("著色器真的編過才准交；編不過的材質在遊戲裡是灰格子"), "把同一段紀錄裡 error 那幾行修好，重新 cook、打包")

def git(*a, cwd=ROOT): return subprocess.run(["git", "-c", "core.quotepath=off", *a], cwd=cwd, capture_output=True, check=True).stdout
def disk(root):
    def read(p):
        try: return open(os.path.join(root, p), encoding="utf-8", errors="replace").read()
        except OSError: return ""
    return read
def index(p):
    r = subprocess.run(["git", "show", ":" + p], cwd=ROOT, capture_output=True); return r.stdout.decode("utf-8", "replace") if r.returncode == 0 else ""
def older(bad):
    """本來就有的兩支檢查，一起跑"""
    jobs = [(n, said, fix, subprocess.Popen([sys.executable, "-X", "utf8", "-I", os.path.join(ROOT, "tools/ue", n)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)) for n, said, fix in (
        ("shader_defuse_check.py", ("不用變淡!!!!!!!!", "USKyWfjbvV6Ar6bk1uezk5", "指近處雲變淡那幾個刪掉的函式不准回來；函式先定義再用是我們訂的"), "照上面列的檔名和行數改：先用後定義就把函式搬到前面，用到刪掉的函式就刪那一行"),
        ("flat_world_check.py", ("地球曲率也她媽給我拿掉　不要只改一項而沒改到相關，你做錯一萬次了", "UpBaVtKosgwbGczsfoSY9k"), "把往下彎的公式拿掉，遠處一律平的，見 ue/docs/flat-world.md"))]
    for n, said, fix, p in jobs:
        out = p.communicate()[0].decode("utf-8", "replace")
        if p.returncode: bad.add("tools/ue/" + n, "\n    ".join([n + " 沒過"] + [l for l in out.splitlines() if "通過：" not in l or "不通過" in l][-12:]), said, fix)

def source(root):
    bad = Bad(); read = disk(root); files = git("ls-files", "ue/Config", "tools/ue").decode().split("\n"); values(read, bad); knock(read, bad); overrides(files, read, bad)
    if os.path.samefile(root, ROOT): older(bad)
    return bad
def staged():
    bad = Bad(); files = [f for f in git("diff", "--cached", "--name-only", "--diff-filter=ACMR").decode().split("\n") if f]; gone = [f for f in git("diff", "--cached", "--name-only", "--diff-filter=D").decode().split("\n") if f]; secrets(files, index, bad)
    if any(f.startswith(("ue/", "tools/ue/")) for f in files + gone) and git("ls-files", "ue/Source"): values(index, bad); knock(index, bad); overrides(files, index, bad); older(bad)
    return bad

def skips(cmd):
    """這個指令是不是想跳過 commit 前的檢查。引號裡的字（commit 訊息）不算"""
    c = re.sub(r"<<-?\s*(['\"]?)(\w+)\1.*?^\s*\2\b|'[^']*'|\"(?:\\.|[^\"\\])*\"", " _ ", cmd, flags=re.S | re.M)
    return bool(re.search(r"\bgit\b[^;&|\n]*\s(?:commit|push|merge)\b[^;&|\n]*\s--no-verify\b|\bgit\b[^;&|\n]*\scommit\b[^;&|\n]*\s-[a-zA-Z]*n[a-zA-Z]*(?=\s|$)|core\.hooksPath(?!\s+tools/hooks\b)", c))
def hook():
    d = json.load(sys.stdin); cmd = (d.get("tool_input") or {}).get("command", ""); bad = Bad()
    if skips(cmd): bad.add("git 指令", "想跳過 commit 前的自動檢查", OURS("檢查被跳過就等於沒有檢查"), "拿掉 --no-verify（-n）或 core.hooksPath，照擋下來的訊息修好再 commit")
    return bad

def test():
    """每一條故意弄錯，抓不到就算失敗；原樣要過"""
    import tempfile
    real, n, lost = disk(ROOT), [0], []
    def swap(path, a, b):
        t = real(path); assert a in t, "自我測試的句子找不到了，更新 test()：%s %s" % (path, a); return lambda p: t.replace(a, b, 1) if p == path else real(p)
    def expect(name, run, want=True):
        b = Bad(); run(b); n[0] += 1; ok = bool(b) == want and (not want or all("怎麼改：" in x and "依據：" in x for x in b)); print("  %s：%s" % ("擋住" if b else "放行", name) + ("" if ok else "　←不對")); ok or lost.append(name)
    expect("原樣的程式", lambda b: (values(real, b), knock(real, b)), False)
    for name, path, pat, want, _ in VALUES:
        m = re.search(pat, real(path)); a = m.group(0); i = m.start(1) - m.start(); expect(name + " 改掉", lambda b: values(swap(path, a, a[:i] + "7" + a[i + len(m.group(1)):]), b))
    expect("定案的那一行只剩註解", lambda b: values(swap(DIST, "constexpr double kNukeBack", "// constexpr double kNukeBack"), b))
    for name, path, a, c in (("掀飛只掀別人", SIM, "if (!nukeFreeze(*ac)) blastKnock", "if (!nukeFreeze(*ac) && !ac->isPlayer) blastKnock"), ("掀飛的函式一進去就對玩家跳出", SIM, "  Vector3 n; n.subVectors(ac.pos(), c);", "  if (ac.isPlayer) return; Vector3 n; n.subVectors(ac.pos(), c);"),
                             ("掀飛加了關閉開關", COMBAT, "if (!Sim) return; const Aircraft& Me", "if (!Sim || CVarOff) return; const Aircraft& Me"), ("掀飛那一句被註解掉", JET, "Combat.Knock(Air, SimStep, true);", "// Combat.Knock(Air, SimStep, true);"), ("翻滾力道改 0", SIM, "ac.tumble.addScaledVector(t, 3);", "ac.tumble.addScaledVector(t, 0);")):
        expect(name, lambda b: knock(swap(path, a, c), b))
    one = lambda p, t: (lambda b: overrides([p], lambda _: t, b))
    expect("錄影腳本把視角改回 62", one("tools/ue/x.sh", "-ExecCmds=\"azr.ViewFov 62\"")); expect("設定檔關掉假雲", one("ue/Config/DefaultEngine.ini", "azr.CloudRing=0")); expect("錄影腳本用定案的 30", one("tools/ue/x.sh", "azr.ViewFov 30"), False)
    expect("夾帶權杖", lambda b: secrets(["a.ini"], lambda _: "SecurityToken=" + "A1" * 16, b)); expect("說明文字提到 SecurityToken", lambda b: secrets(["a.md"], lambda _: "+IniKeyDenylist=SecurityToken", b), False)
    songs = ["%02d.ogg" % i for i in range(1, 14)]
    def box(pk, tc, extra=()):
        def run(b):
            with tempfile.TemporaryDirectory() as d:
                os.makedirs(d + "/AzureRequiem/Content/Paks"); idx = b"".join(struct.pack("<I", len(x) + 1) + x.encode() + b"\0" if x[-1] == "/" else leaf(x) for x in pk); data = b"x" * 99
                open(d + "/AzureRequiem/Content/Paks/a.pak", "wb").write(data + idx + struct.pack("<IIQQ", 0x5A6F12E1, 12, len(data), len(idx)) + b"\0" * 180); open(d + "/AzureRequiem/Content/Paks/a.utoc", "wb").write(b"".join(b"\7\0\0\0" + x.encode() + b"\0" for x in tc))
                for e in extra: os.makedirs(os.path.dirname(d + "/" + e), exist_ok=True); open(d + "/" + e, "w").write("{}")
                package(d, b)
        return run
    good, toc = ["AzureRequiem/Content/AzrWeather/Music/", *songs, "f14_snd.bin"], ["Planes", "Arms", "F14"]
    expect("齊全的包", box(good, toc), False); expect("少一首配樂", box([x for x in good if x != "07.ogg"], toc)); expect("沒有音效檔", box(good[:-1], toc)); expect("沒有敵機", box(good, toc[1:])); expect("沒有飛彈", box(good, ["Planes", "F14"]))
    expect("夾帶 azr_settings.json", box(good, toc, ["AzureRequiem/Saved/azr_settings.json"])); expect("pak 裡夾帶設定", box(good + ["azr_settings.json"], toc)); expect("空的資料夾", lambda b: package(tempfile.gettempdir() + "/沒有這個資料夾", b))
    def text(t):
        def run(b):
            with tempfile.TemporaryDirectory() as d: open(d + "/l.txt", "w", encoding="utf-8").write(t); log(d + "/l.txt", b)
        return run
    expect("雲的材質編不過", text("LogMaterial: Error: Failed to compile Material /Game/AzrWeather/Materials/M_AzrOceanV2")); expect("空的打包紀錄", text("")); expect("只有本來就壞、用不到的那個", text("BUILD\n[AssetLog] M_AzrIslandReal_NoNear.uasset: Failed to compile Material for platform PCD3D_SM6"), False)
    for c, want in (("git commit --no-verify -m x", True), ("git add . && git commit -nm x", True), ("git -c core.hooksPath=/dev/null commit -m x", True), ("git push --no-verify", True), ("git commit -m '說明 --no-verify 不准用'", False), ("git config core.hooksPath tools/hooks", False), ("git push -u origin a && ls -n", False)): expect("指令 " + c, lambda b: skips(c) and b.add("", "", OURS(""), ""), want)
    print("自我測試：%d 種，%s" % (n[0], "全部正確" if not lost else "不對的：" + "、".join(lost))); return 2 if lost else 0

def main(a):
    if a == ["test"]: return test()
    if a[:1] == ["source"] and len(a) < 3: bad = source(a[1] if len(a) > 1 else ROOT)
    elif a == ["staged"]: bad = staged()
    elif a == ["hook"]: bad = hook()
    elif a[:1] == ["package"] and len(a) == 2: bad = Bad(); package(a[1], bad)
    elif a[:1] == ["log"] and len(a) == 2: bad = Bad(); log(a[1], bad)
    else: print(__doc__); return 2
    if os.name != "nt" and a[0] == "source" and not subprocess.run(["git", "config", "core.hooksPath"], cwd=ROOT, capture_output=True).stdout.strip(): git("config", "core.hooksPath", "tools/hooks"); print("這份 repo 還沒打開 commit 前的檢查，已經打開")
    if bad: print("\n".join(bad) + "\n擋下：%d 處。照「怎麼改」修好再跑一次，不要繞過。" % len(bad), file=sys.stderr); return 2
    if a != ["hook"]: print("自動檢查（%s）：過" % a[0])
    return 0
if __name__ == "__main__":
    for s in (sys.stdout, sys.stderr): s.reconfigure(encoding="utf-8", errors="replace")
    try: sys.exit(main(sys.argv[1:]))
    except Exception as e: print("自動檢查自己壞了，先當作沒過：%s: %s" % (type(e).__name__, e), file=sys.stderr); sys.exit(2)
