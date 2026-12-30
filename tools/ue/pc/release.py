# -*- coding: utf-8 -*-
"""ROG 上出一版，一個指令做完一段，少用人盯。順序：pack → first → nuke → 雲端 r2_ue.py check --go → update。
  python -I release.py pack   <版本> <下載頁網址> <wrangler.js> [--wt=Unreal專案] [--repo=git工作樹] [--no-test]
      --no-test：導演說不用試時用。不裝舊版、不開遊戲，只查檔案有沒有帶齊就上傳；回報要寫明沒試過
      查導演沒在玩 → 裝一份線上舊版當更新起點 → 打包切片 → 開打包版拍畫面 → 上傳分片和畫面。不換上線
  python -I release.py first  <版本> <下載頁網址> <wrangler.js>
      上線一定要有：用沒開過的執行檔名稱（硬連結分身，快取對不到）像第一次玩那樣開這一包，編完、飛滿一分鐘、正常離開，寫紀錄上傳。--no-test 也不能省這步
  python -I release.py nuke   <版本> <下載頁網址> <wrangler.js>
      上線一定要有：同一包在白天、日落、夜裡各引爆一次，連續存圖到火光退完，量有沒有整片死白，寫紀錄上傳
  python -I release.py heat   <版本> <下載頁網址> <wrangler.js> --pc-free=導演說電腦空著的原話
      掉幀修好了沒：平飛、空戰各 10 分鐘蓋滿主螢幕，判最後 5 分鐘的張數、溫度、供電煞車。約 22 分鐘，寫紀錄上傳。沒過不可以說修好
  python -I release.py update <版本> <下載頁網址>
      舊版更新到新版 → 和打包的逐檔比 → 別人的檔、設定還在 → 移除 → 收乾淨
守 ROG 的規矩：視窗在第二畫面、不搶焦點、不送按鍵、正常退出、不強關
下載頁網址裡有密碼，只從參數來，不寫進檔案、不印出來。測試的安裝都不建捷徑、不登記，不會動到導演自己那份。畫面傳到私人 bucket 的 ue/shots/<版本>/，雲端看。"""
import ctypes, glob, hashlib, json, os, shutil, subprocess, sys, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import first_run as fr, r2_room      # -I 不會自己找隔壁的檔
sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
if os.name == "nt": os.environ["TEMP"] = os.environ["TMP"] = r"D:\Azure_Unreal\_work\tmp"; os.makedirs(os.environ["TEMP"], exist_ok=True)      # 暫存也只准放指定的資料夾（gate.py R33）
OUT, HERE = r"D:\Azure_Unreal\_work\pc_jet_out", os.path.dirname(os.path.abspath(__file__))
A = [x for x in sys.argv[1:] if not x.startswith("--")]; O = dict(x[2:].split("=", 1) for x in sys.argv[1:] if x.startswith("--") and "=" in x)
STEP, VER, PAGE = A[0], A[1], A[2].rstrip("/") + "/"; TEST = O.get("test", r"D:\Azure_Unreal\_work\installer_test_" + VER); OLD = os.path.join(TEST, "更新測試"); T0 = time.time()

def say(s): print("[%4d 秒] %s" % (time.time() - T0, s.replace(PAGE, "<下載頁>/")))
def run(a, what):
    r = subprocess.run(a, stdout=subprocess.PIPE, stderr=subprocess.STDOUT); t = r.stdout.decode("utf-8", "replace")
    if r.returncode: say(what + " 失敗 %d\n" % r.returncode + t[-3000:]); sys.exit(1)
    return t
def games():
    t = subprocess.run(["powershell", "-NoProfile", "-Command", "Get-Process AzureRequiem* -ErrorAction SilentlyContinue | % { \"$($_.Id)|$($_.Path)\" }"], capture_output=True, text=True).stdout
    return [x.strip() for x in (t or "").splitlines() if "|" in x]
def idle():
    g = games()
    if g: say("遊戲開著，不動它：" + "　".join(g)); sys.exit(3)
def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 22), b""): h.update(b)
    return h.hexdigest()
def tree(d): return {os.path.relpath(p, d).replace("\\", "/"): p for p in glob.glob(os.path.join(glob.escape(d), "**"), recursive=True) if os.path.isfile(p)}
def listed():
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall\AzureRequiemUnreal") as k: return tuple(winreg.QueryValueEx(k, n)[0] for n in ("InstallLocation", "DisplayVersion"))
    except OSError: return None

class Smi:
    """每秒讀一次顯示卡：[時刻, 溫度, 供電煞車累計（微秒）, 瓦數]。讀不到的欄位是 None，判定會擋"""
    def __init__(self):
        self.rows = []; self.p = subprocess.Popen(["nvidia-smi", "--query-gpu=temperature.gpu,clocks_event_reasons_counters.hw_power_brake_slowdown,power.draw", "--format=csv,noheader,nounits", "-l", "1"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace", creationflags=0x08000000); threading.Thread(target=self.read, daemon=True).start()
    def read(self):
        def n(s):
            try: return float(s)
            except ValueError: return None
        for l in self.p.stdout:
            v = [n(x.strip()) for x in l.split(",")]
            if len(v) == 3: self.rows.append([round(time.time(), 1), *v])
            else: say("nvidia-smi：" + l.strip()[:200])
    def close(self): self.p.terminate(); self.p.wait(10)      # 自己開的，自己收
def quiet_sec(u):
    """滑鼠鍵盤多久沒動了"""
    class L(ctypes.Structure): _fields_ = [("size", ctypes.c_uint), ("tick", ctypes.c_uint)]
    l = L(ctypes.sizeof(L), 0); u.GetLastInputInfo(ctypes.byref(l)); return ((ctypes.windll.kernel32.GetTickCount() - l.tick) & 0xFFFFFFFF) / 1000
def free(u):
    """first 照玩家的開法蓋滿主螢幕 2560×1600（第二螢幕是直的，放不下）。只在導演說電腦空著時跑：--pc-free=他的原話；另外機器自己看滑鼠鍵盤是不是真的 5 分鐘沒動"""
    if not O.get("pc-free", "").strip(): raise SystemExit("會蓋滿主螢幕，要導演說電腦空著才能跑：加 --pc-free=他的原話")
    size = "%dx%d" % (u.GetSystemMetrics(0), u.GetSystemMetrics(1))
    if size != fr.VIEW: raise SystemExit("主螢幕是 %s，不是 %s，量了也不算數" % (size, fr.VIEW))
    if quiet_sec(u) < 300: raise SystemExit(fr.BACK)
class Game:
    """開打包好的遊戲：小視窗放第二畫面下半部，不搶焦點、不送按鍵，用傳關閉訊息的方式正常退出。等不到就回報，不強關"""
    def __init__(self, root, *args, quiet=True, wide=1280, exe=None, full=False):
        self.u = u = ctypes.windll.user32; u.SetProcessDPIAware(); u.GetForegroundWindow.restype = ctypes.c_void_p; idle(); self.root = os.path.abspath(root).lower(); self.pid = self.h = 0; r = second(u) or full and (0, 0, 0, 0)
        if not r: raise NoScreen()
        if full: free(u)      # 蓋滿主螢幕，要他說電腦空著
        self.full = full
        w = min(wide, r[2] - r[0]); h = w * 9 // 16; x, y = r[0], max(r[1], r[3] - h - 60); was = u.GetForegroundWindow(); self.t = time.time()
        si = subprocess.STARTUPINFO(); si.dwFlags = subprocess.STARTF_USESHOWWINDOW; self.exe = exe; si.wShowWindow = 4      # 4＝顯示但不啟用
        self.p = subprocess.Popen([exe or os.path.join(root, "AzureRequiem.exe"), "-NotInstalled", *(["-nosound"] if quiet else []), *([] if full else ["-windowed", "-ResX=%d" % w, "-ResY=%d" % h, "-WinX=%d" % x, "-WinY=%d" % y]), *args], cwd=os.path.dirname(exe) if exe else root, startupinfo=si)
        while not self.h:
            if self.p.poll() is not None and (exe or not self.pid): raise SystemExit("遊戲一開就不見了，結束碼 %s" % self.p.returncode)
            if time.time() - self.t > 90: raise SystemExit("90 秒沒有出現遊戲視窗，請看一下，我沒有強關")
            time.sleep(.3)
            if exe: self.pid = self.p.pid; self.h = self.find(); continue      # 分身換了名字，games() 找不到，直接認自己開的
            for g in games():
                i, q = g.split("|", 1)
                if q.lower().startswith(self.root) and "shipping" in q.lower(): self.pid = int(i); self.h = self.find()
        time.sleep(1); now = u.GetForegroundWindow(); took = now == self.h
        if took and was and not full: u.SetForegroundWindow(ctypes.c_void_p(was))
        say("%.1f 秒出現視窗%s" % (time.time() - self.t, "，它自己跳到最前面，已經把原本的視窗還回去：%s" % (u.GetForegroundWindow() == was) if took else "，沒有搶焦點"))
    def find(self):
        got = []; F = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
        def f(h, _):
            i = ctypes.c_ulong(); self.u.GetWindowThreadProcessId(ctypes.c_void_p(h), ctypes.byref(i))
            if i.value == self.pid and self.u.IsWindowVisible(ctypes.c_void_p(h)): got.append(h)
            return True
        self.u.EnumWindows(F(f), None); return got[0] if got else 0
    def shot(self, name):
        """只畫自己這個視窗的內容，被別的視窗蓋住也行，拍不到導演的桌面"""
        p = os.path.join(TEST, "畫面", name + ".jpg"); os.makedirs(os.path.dirname(p), exist_ok=True)
        cs = "using System;using System.Drawing;using System.Runtime.InteropServices;public class S{[DllImport(\"user32.dll\")]static extern bool PrintWindow(IntPtr h,IntPtr d,uint f);[DllImport(\"user32.dll\")]static extern bool GetWindowRect(IntPtr h,int[] r);[DllImport(\"user32.dll\")]static extern bool SetProcessDPIAware();public static void Go(long w,string p){SetProcessDPIAware();var h=new IntPtr(w);var r=new int[4];GetWindowRect(h,r);using(var b=new Bitmap(r[2]-r[0],r[3]-r[1])){using(var g=Graphics.FromImage(b)){var d=g.GetHdc();PrintWindow(h,d,2);g.ReleaseHdc(d);}b.Save(p,System.Drawing.Imaging.ImageFormat.Jpeg);}}}"
        run(["powershell", "-NoProfile", "-Command", "Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition '%s'; [S]::Go(%d,'%s')" % (cs, self.h, p)], "拍畫面"); say("拍了 " + name)
    def heard(self, what):
        """聽 8 秒：有沒有聲音要當場知道，沒聲音就不上傳"""
        exe = os.path.join(TEST, "Hear.exe"); csc = os.path.expandvars(r"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe")
        if not os.path.exists(exe): run([csc, "/nologo", "/codepage:65001", "/out:" + exe, os.path.join(HERE, "Hear.cs")], "編聽聲音的小程式")
        v = float(run([exe, str(self.pid), "8"], "聽聲音").strip()); say("%s最大音量 %.4f：%s" % (what, v, "有聲音" if v > .001 else "沒有聲音")); return v > .001
    def back(self): return self.full and quiet_sec(self.u) < 5 and time.time() - self.t > 20      # 他動了滑鼠或鍵盤；遊戲測試自己不送按鍵
    def vram(self):
        """這個程序現在用多少顯示記憶體（專用，MB）。讀 Windows 的計數器，英文名稱，中文 Windows 也能讀；讀不到回 None"""
        if not hasattr(self, "q"):
            self.pdh = ctypes.windll.pdh; self.q, self.c = ctypes.c_void_p(), ctypes.c_void_p(); self.pdh.PdhOpenQueryW(None, None, ctypes.byref(self.q)); self.pdh.PdhAddEnglishCounterW(self.q, "\\GPU Process Memory(*)\\Dedicated Usage", None, ctypes.byref(self.c))
        class Val(ctypes.Structure): _fields_ = [("status", ctypes.c_ulong), ("big", ctypes.c_int64)]
        class Item(ctypes.Structure): _fields_ = [("name", ctypes.c_wchar_p), ("v", Val)]
        n, m = ctypes.c_ulong(0), ctypes.c_ulong(0); self.pdh.PdhCollectQueryData(self.q); self.pdh.PdhGetFormattedCounterArrayW(self.c, 0x400, ctypes.byref(n), ctypes.byref(m), None)
        if not n.value: return None
        b = ctypes.create_string_buffer(n.value)
        if self.pdh.PdhGetFormattedCounterArrayW(self.c, 0x400, ctypes.byref(n), ctypes.byref(m), b): return None
        v = sum(i.v.big for i in ctypes.cast(b, ctypes.POINTER(Item))[:m.value] if i.name.startswith("pid_%d_" % self.pid)); return v / 1048576 if v else None
    def alive(self): return self.p.poll() is None or any(g.split("|", 1)[1].lower().startswith(self.root) for g in games())
    def code(self):
        """結束碼：外面那支 AzureRequiem.exe 會等遊戲本體關掉，再把它的結束碼交回來。還開著就回 None"""
        try: return self.p.wait(30)
        except subprocess.TimeoutExpired: return None
    def wait(self, s): time.sleep(max(0, self.t + s - time.time()))
    def close(self):
        self.u.PostMessageW(ctypes.c_void_p(self.h), 0x10, None, None)      # WM_CLOSE，跟按視窗的 X 一樣
        for _ in range(60):
            if not self.alive(): say("遊戲關掉了"); return
            time.sleep(.5)
        say("30 秒還沒退出，沒有強關，請看一下（程序 %d）" % self.pid); sys.exit(4)

class NoScreen(Exception): pass
def busy():
    """會一起搶顯示卡的：任何 Chrome、Unreal、別的遊戲視窗。只看，不關"""
    t = subprocess.run(["tasklist", "/fo", "csv", "/nh"], capture_output=True, text=True, errors="replace")
    if t.returncode or not t.stdout: return None
    return sorted({n for n in (l.split('","')[0].strip('"') for l in t.stdout.splitlines()) if n.lower() in ("chrome.exe", "unrealeditor.exe", "unrealeditor-cmd.exe") or n.lower().startswith("azurerequiem")})
def gate(kind):
    """first、nuke：跑一次、寫紀錄、傳上去給雲端的 check 看。沒過也傳，照實寫"""
    wr = A[3]; idle(); dst = os.path.join(OUT, VER); root, man, tmp = os.path.join(dst, "Windows"), os.path.join(dst, "download", "manifest.json"), os.path.join(TEST, kind); os.makedirs(tmp, exist_ok=True)
    p = os.path.join(dst, kind + ".json"); pack = fr.man_sha(man); was = fr.failed(p, kind, pack)
    with open(p, "w", encoding="utf-8") as f: json.dump({"kind": kind, "manifest_sha256": pack, "error": "跑到一半，檢查程式自己被停掉", "failed_before": was}, f, ensure_ascii=False)      # 先寫，中途被停掉也留得下
    if kind != "nuke":      # 先花一兩分鐘確認都量得到，不要跑完半小時才發現。過了才開始
        u = ctypes.windll.user32; q0, t0 = quiet_sec(u), time.time(); time.sleep(3); q1 = quiet_sec(u); no = [] if abs(q1 - q0 - (time.time() - t0)) < 1 else ["滑鼠鍵盤多久沒動算不出來（%.1f 秒變 %.1f 秒），或他剛好回來" % (q0, q1)]
        no = no or fr.probe(lambda exe, *a: Game(root, *a, exe=exe, full=True), root, tmp, Smi, say)
        if no: json.dump({"kind": kind, "manifest_sha256": pack, "error": "試量沒過，沒有開始：" + "；".join(no), "failed_before": was}, open(p, "w", encoding="utf-8"), ensure_ascii=False); say("試量沒過，沒有開始正式量：\n  " + "\n  ".join(no)); sys.exit(2)
        say("試量過了：畫面大小、比例、溫度、煞車、顯示記憶體都讀得到")
    if kind == "first": rec = fr.first(lambda exe, *a: Game(root, *a, exe=exe, full=True), man, root, tmp, say, others=busy, watch=Smi); rec["pc_free"] = O.get("pc-free", ""); say(fr.warm_line(rec)); say("貼在下載連結旁：" + fr.line(rec)); fr.near(rec) and say(fr.near(rec)); say("上限還沒定，要拿給協調者看：" + "；".join(fr.undecided(rec)))
    elif kind == "heat":
        rec = fr.heat(lambda exe, *a: Game(root, *a, exe=exe, full=True), man, root, tmp, Smi, say, others=busy); rec["pc_free"] = O.get("pc-free", ""); say(fr.heat_line(rec, pack))
    else:
        exe = os.path.join(TEST, "White.exe"); run([os.path.expandvars(r"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"), "/nologo", "/codepage:65001", "/r:System.Drawing.dll", "/out:" + exe, os.path.join(HERE, "White.cs")], "編量死白的小程式")
        rec = fr.nuke(lambda *a: Game(root, *a, wide=640), man, root, tmp, [exe], say); keep = os.path.join(TEST, "畫面"); os.makedirs(keep, exist_ok=True)
        for t, r in rec["runs"].items():      # 每個時刻留最白的一張和爆後 32 秒，其他是自己拍的，刪掉
            late = [x for x in r["frames"] if x[0] > fr.LIMITS["white_after_sec"]]
            for n, s in (("最白", max(late, key=lambda x: x[1])[0]), ("32秒", 32.0)) if late else ():
                q = os.path.join(tmp, t, "jet_%05.2f.png" % (s + 1)); os.path.exists(q) and shutil.copy(q, os.path.join(keep, "核爆_%s_%s.png" % (fr.ZH[t], n)))
        for t in ("warm", *fr.TIMES): shutil.rmtree(os.path.join(tmp, t), ignore_errors=True)
    rec["failed_before"] = was; json.dump(rec, open(p, "w", encoding="utf-8"), ensure_ascii=False); no = fr.judge_heat(rec, pack) if kind == "heat" else fr.judge(rec, kind, fr.man_sha(man)); soft = [] if no or kind == "heat" else fr.prove(rec, kind, fr.man_sha(man)); no += ["故意改壞的紀錄沒擋住：" + x for x in soft]; no or kind == "heat" or say("故意把這份紀錄改壞 %d 種，全部擋住" % len(fr.WRECK[kind])); say("%s：%s" % (kind, "過" if not no else "沒過\n  " + "\n  ".join(no)))
    up(wr, [("azr-private/" + fr.key(kind, fr.man_sha(man)), p, "application/json")]); say("紀錄傳好了"); sys.exit(2 if no else 0)

def second(u):
    """第二畫面能用的範圍；沒有就回 None"""
    class M(ctypes.Structure): _fields_ = [("size", ctypes.c_ulong), ("all", ctypes.c_long * 4), ("work", ctypes.c_long * 4), ("flags", ctypes.c_ulong)]
    got = []; F = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)
    def f(h, *_):
        m = M(); m.size = ctypes.sizeof(M); u.GetMonitorInfoW(ctypes.c_void_p(h), ctypes.byref(m))
        if not m.flags & 1: got.append(tuple(m.work))
        return True
    u.EnumDisplayMonitors(None, None, F(f), None); return got[0] if got else None

def pack():
    wr = A[3]; idle(); before = listed(); say("導演沒在玩。他自己的登記：%s" % (before,)); dst = os.path.join(OUT, VER)
    need = 9 if "--no-test" in sys.argv else 15      # 0.60.4 實測：不試裝時包一次約掉 4.5 GB
    if shutil.disk_usage("D:\\").free < need * 1e9: say("D 槽不到 %d GB，先停" % need); sys.exit(1)
    test = "--no-test" not in sys.argv
    if test and not os.path.exists(OLD):
        os.makedirs(TEST, exist_ok=True); s = os.path.join(TEST, "Setup.exe"); run(["curl.exe", "-sSf", "-o", s, PAGE + "AzureRequiem-Setup.exe"], "下載安裝程式")
        say("舊版：" + run([s, "--quiet", "--no-run", "--no-shortcut", "--dir=" + OLD], "裝舊版").strip()); open(os.path.join(OLD, "別人的檔.txt"), "w", encoding="utf-8").write("不要刪"); d = os.path.join(OLD, "game", "AzureRequiem", "Saved"); os.makedirs(d, exist_ok=True); open(os.path.join(d, "azr_settings.json"), "w").write("{}")
    a = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", os.path.join(HERE, "package_jet.ps1"), "-Ver", VER]
    if "wt" in O: a += ["-Wt", O["wt"]]
    if "repo" in O: a += ["-Repo", O["repo"]]
    if not os.path.exists(os.path.join(dst, "download", "manifest.json")):
        log = os.path.join(OUT, VER + "_log.txt"); os.makedirs(OUT, exist_ok=True)
        with open(log, "wb") as f: r = subprocess.run(a, stdout=f, stderr=subprocess.STDOUT)
        t = open(log, encoding="utf-8", errors="replace").read(); bad = sorted({x.strip()[:200] for x in t.splitlines() if "Failed to compile" in x or ": Error:" in x or "Missing cached shader" in x}); say("打包結束碼 %d，紀錄 %s\n" % (r.returncode, log) + "\n".join(bad[:20]))
        if r.returncode: say(t[-2000:]); sys.exit(1)
        lost = sorted({x.strip()[:200] for x in t.splitlines() if "Unable to find directory" in x and "AzrWeather" in x})
        if lost: say("要帶的資料夾沒帶到，不上傳：\n" + "\n".join(lost)); sys.exit(1)
    say(run([sys.executable, "-X", "utf8", "-I", os.path.join(HERE, "..", "gate.py"), "log", os.path.join(OUT, VER + "_log.txt")], "打包紀錄的檢查").strip())      # 有材質編不過就不上傳；重跑時也會再查
    m = json.load(open(os.path.join(dst, "download", "manifest.json"), encoding="utf-8")); o = json.load(open(glob.glob(os.path.join(OLD, "state", "manifest*.json"))[0], encoding="utf-8")) if glob.glob(os.path.join(OLD, "state", "manifest*.json")) else None
    say("下載 %.0f MB，裝好 %.0f MB" % (m["download"] / 1e6, m["bytes"] / 1e6))
    if o: have = {p["url"] for f in o["files"] for p in f["parts"]}; new = {p["url"]: p["size"] for f in m["files"] for p in f["parts"] if p["url"] not in have}; say("更新要抓 %d 片，%.1f MB" % (len(new), sum(new.values()) / 1e6))
    if test: look(os.path.join(dst, "Windows"))
    else: say("照導演說的不試裝、不開遊戲，畫面和聲音都沒確認")
    run([sys.executable, "-I", os.path.join(HERE, "r2_ue.py"), "send", os.path.join(dst, "download"), wr], "上傳"); say("分片傳完，還沒上線"); test and shots(wr)
    say("他的登記沒變：%s" % (listed() == before)); say("PACK 好了。接著要跑 first 和 nuke，沒有這兩份紀錄雲端不會換上線")

def look(root):
    """標題照玩家的開法；飛行、打靶場用測試參數自己飛、自己存圖（含抬頭顯示），不用按鍵"""
    d = os.path.join(TEST, "畫面")
    try:
        g = Game(root, quiet=False); g.wait(35); ok = g.heard("標題曲"); g.shot("1_標題"); g.close()
        for name, more in (("2_飛行", []), ("3_打靶場", ["-AzrRange", "-AzrGunTest=pad"])):
            t = os.path.join(TEST, "原圖", name); os.makedirs(t, exist_ok=True); g = Game(root, "-AzrUnfocused", "-AzrStickTest", "-AzrTestShots=" + t, *more, quiet=False); g.wait(35); ok = g.heard(name[2:] + "的聲音") and ok; g.wait(50); g.close(); f = sorted(glob.glob(os.path.join(t, "*.png"))); say("%s 存了 %d 張" % (name, len(f)))
            for k, x in enumerate(f[i * (len(f) - 1) // 3] for i in range(4 if len(f) > 3 else 0)): shutil.copy(x, os.path.join(d, "%s_%d.png" % (name, k)))
    except NoScreen: say("沒有接第二畫面，不開遊戲視窗，打包版的畫面和聲音都還沒確認"); return
    if not ok and "--no-sound-ok" not in sys.argv: say("有一段沒有聲音，不上傳。確定不是電腦靜音或沒接喇叭，才加 --no-sound-ok 重跑"); sys.exit(1)

def up(wr, jobs):
    """先算整個 R2 放不放得下再傳（r2_room.py），超過 10 GB 就停，檔案還在本機"""
    room = r2_room.Room(wr); room.need([(k, os.path.getsize(p)) for k, p, _ in jobs])
    for k, p, ct in jobs: room.put(k, p, ct)
def shots(wr):
    jobs = []
    for p in sorted(glob.glob(os.path.join(TEST, "畫面", "*.*"))):
        n = os.path.basename(p); k = n[0] + "_" + n[-5] + n[-4:] if n.endswith(".png") else n[0] + n[-4:]; jobs.append(("azr-private/ue/shots/%s/%s" % (VER, k), p, "image/png" if n.endswith(".png") else "image/jpeg"))
    if jobs: up(wr, jobs)
    say("畫面傳好了")

def update():
    win = os.name == "nt"; before = win and listed(); win and idle(); exe = os.path.join(OLD, "蒼藍鎮魂曲.exe"); keep = os.path.join(OLD, "game", "AzureRequiem", "Saved", "azr_settings.json"); old = open(keep, "rb").read() if os.path.exists(keep) else None; mono = [] if win else ["mono"]
    t = time.time(); r = run(mono + [exe, "--quiet", "--no-run", "--no-shortcut", "--dir=" + OLD] + (["--url=" + O["url"]] if "url" in O else []), "更新").strip(); say("更新 %.1f 秒：%s" % (time.time() - t, r))
    if "OK " + VER not in r: say("沒過：更新後不是 " + VER); sys.exit(1)
    src = tree(O.get("game", os.path.join(OUT, VER, "Windows"))); got = tree(os.path.join(OLD, "game")); m = {f["path"] for f in json.load(open(O.get("manifest", os.path.join(OUT, VER, "download", "manifest.json")), encoding="utf-8"))["files"]}
    bad = [p for p in sorted(m) if p not in got or sha(got[p]) != sha(src[p])]; say("逐檔比 %d 個，不同 %d 個 %s" % (len(m), len(bad), bad[:5])); say("設定還在：%s" % (old is None and "沒有設定檔可比" or open(keep, "rb").read() == old))
    r = run(mono + [exe, "--uninstall", "--quiet", "--dir=" + OLD], "移除").strip(); time.sleep(5); left = sorted(tree(OLD)); say("移除：%s，剩下 %s" % (r, left)); ok = not bad and "別人的檔.txt" in left and not any(x.endswith((".pak", ".ucas", ".exe")) for x in left)
    say("他的登記沒變：%s" % (listed() == before if win else "只有 Windows 查")); say("UPDATE " + ("過" if ok else "沒過"))
    if ok: shutil.rmtree(OLD); s = os.path.join(TEST, "Setup.exe"); os.path.exists(s) and os.remove(s); say("測試安裝收掉了，畫面留在 " + TEST)
    sys.exit(0 if ok else 1)
{"pack": pack, "first": lambda: gate("first"), "nuke": lambda: gate("nuke"), "heat": lambda: gate("heat"), "update": update}[STEP]()
