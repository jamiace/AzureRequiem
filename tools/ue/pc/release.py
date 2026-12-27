# -*- coding: utf-8 -*-
"""ROG 上出一版，一個指令做完一段，少用人盯。順序：pack → 雲端 r2_ue.py check --go → update。
  python -I release.py pack   <版本> <下載頁網址> <wrangler.js> [--wt=Unreal專案] [--repo=git工作樹]
      查導演沒在玩 → 裝一份線上舊版當更新起點 → 打包切片 → 開打包版拍畫面 → 上傳分片和畫面。不換上線
  python -I release.py update <版本> <下載頁網址>
      舊版更新到新版 → 和打包的逐檔比 → 別人的檔、設定還在 → 移除 → 收乾淨
下載頁網址裡有密碼，只從參數來，不寫進檔案、不印出來。測試的安裝都不建捷徑、不登記，不會動到導演自己那份。畫面傳到私人 bucket 的 ue/shots/<版本>/，雲端看。"""
import ctypes, glob, hashlib, json, os, shutil, subprocess, sys, time
sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
OUT, HERE = r"D:\azr_store\pc_jet_out", os.path.dirname(os.path.abspath(__file__))
A = [x for x in sys.argv[1:] if not x.startswith("--")]; O = dict(x[2:].split("=", 1) for x in sys.argv[1:] if x.startswith("--") and "=" in x)
STEP, VER, PAGE = A[0], A[1], A[2].rstrip("/") + "/"; TEST = O.get("test", r"D:\azr_store\installer_test_" + VER); OLD = os.path.join(TEST, "更新測試"); T0 = time.time()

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

class Game:
    """開打包好的遊戲、按鍵、拍畫面。按鍵和拍照前都先確認最前面是這個遊戲，不會按到、拍到別的視窗"""
    def __init__(self, root, *args):
        self.u = ctypes.windll.user32; self.u.SetProcessDPIAware(); idle(); self.root = os.path.abspath(root).lower(); self.pid = self.h = 0; self.t = time.time()
        subprocess.Popen([os.path.join(root, "AzureRequiem.exe"), "-NotInstalled", *args], cwd=root)
        while not self.h:
            if time.time() - self.t > 90: self.close(); raise SystemExit("90 秒沒有出現遊戲視窗")
            time.sleep(.5)
            for x in games():
                i, p = x.split("|", 1)
                if p.lower().startswith(self.root) and "shipping" in p.lower(): self.pid = int(i); self.h = self.find()
        say("%.1f 秒出現視窗" % (time.time() - self.t))
    def find(self):
        got = []; P = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
        def f(h, _):
            i = ctypes.c_ulong(); self.u.GetWindowThreadProcessId(ctypes.c_void_p(h), ctypes.byref(i))
            if i.value == self.pid and self.u.IsWindowVisible(ctypes.c_void_p(h)): got.append(h)
            return True
        self.u.EnumWindows(P(f), None); return got[0] if got else 0
    def front(self):
        self.u.GetForegroundWindow.restype = ctypes.c_void_p
        for _ in range(10):
            i = ctypes.c_ulong(); self.u.GetWindowThreadProcessId(ctypes.c_void_p(self.u.GetForegroundWindow()), ctypes.byref(i))
            if i.value == self.pid: return True
            self.u.keybd_event(0x12, 0, 0, 0); self.u.SetForegroundWindow(ctypes.c_void_p(self.h)); self.u.keybd_event(0x12, 0, 2, 0); time.sleep(.5)
        say("遊戲不在最前面，這次不按也不拍"); return False
    def key(self, vk, hold=.12):
        if self.front(): s = self.u.MapVirtualKeyW(vk, 0); self.u.keybd_event(vk, s, 0, 0); time.sleep(hold); self.u.keybd_event(vk, s, 2, 0)
    def shot(self, name):
        if not self.front(): return
        R = (ctypes.c_long * 4)(); self.u.GetWindowRect(ctypes.c_void_p(self.h), R); d = os.path.join(TEST, "畫面"); os.makedirs(d, exist_ok=True); p = os.path.join(d, name + ".jpg")
        ps = "Add-Type -AssemblyName System.Drawing; Add-Type 'using System.Runtime.InteropServices; public class D{[DllImport(\"user32.dll\")]public static extern bool SetProcessDPIAware();}'; [D]::SetProcessDPIAware()|Out-Null; $b=New-Object Drawing.Bitmap %d,%d; $g=[Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(%d,%d,0,0,$b.Size); $b.Save('%s',[Drawing.Imaging.ImageFormat]::Jpeg)" % (R[2] - R[0], R[3] - R[1], R[0], R[1], p)
        run(["powershell", "-NoProfile", "-Command", ps], "拍畫面"); say("拍了 " + name)
    def wait(self, s): time.sleep(max(0, self.t + s - time.time()))
    def close(self):      # 只關自己開的那一份
        for x in games():
            i, p = x.split("|", 1)
            if p.lower().startswith(self.root): subprocess.run(["taskkill", "/PID", i, "/F"], capture_output=True)
        time.sleep(3)

ENTER, P = 0x0D, 0x50
def pack():
    wr = A[3]; idle(); before = listed(); say("導演沒在玩。他自己的登記：%s" % (before,)); dst = os.path.join(OUT, VER)
    if shutil.disk_usage("D:\\").free < 25e9: say("D 槽不到 25 GB，先停"); sys.exit(1)
    if not os.path.exists(OLD):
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
    m = json.load(open(os.path.join(dst, "download", "manifest.json"), encoding="utf-8")); o = json.load(open(glob.glob(os.path.join(OLD, "state", "manifest*.json"))[0], encoding="utf-8")) if glob.glob(os.path.join(OLD, "state", "manifest*.json")) else None
    say("下載 %.0f MB，裝好 %.0f MB" % (m["download"] / 1e6, m["bytes"] / 1e6))
    if o: have = {p["url"] for f in o["files"] for p in f["parts"]}; new = {p["url"]: p["size"] for f in m["files"] for p in f["parts"] if p["url"] not in have}; say("更新要抓 %d 片，%.1f MB" % (len(new), sum(new.values()) / 1e6))
    look(os.path.join(dst, "Windows"))
    run([sys.executable, "-I", os.path.join(HERE, "r2_ue.py"), "send", os.path.join(dst, "download"), wr], "上傳"); say("分片傳完，還沒上線"); shots(wr)
    say("他的登記沒變：%s" % (listed() == before)); say("PACK 好了")

def look(root):
    """照玩家的開法（不加測試參數，開場說明才會照實出現），再用打靶場看飛彈和標靶"""
    g = Game(root)
    try:
        g.wait(25); g.shot("1_標題"); g.key(ENTER); time.sleep(3); g.shot("2_選單"); g.key(ENTER); time.sleep(4); g.shot("3_起飛後4秒"); time.sleep(4); g.shot("4_起飛後8秒"); time.sleep(6); g.shot("5_起飛後14秒"); g.key(P); time.sleep(2); g.shot("6_暫停選單")
    finally: g.close()
    g = Game(root, "-AzrRange")
    try: g.wait(30); g.shot("7_打靶場"); time.sleep(5); g.shot("8_打靶場")
    finally: g.close()

def shots(wr):
    for p in sorted(glob.glob(os.path.join(TEST, "畫面", "*.jpg"))): run(["node", wr, "r2", "object", "put", "azr-private/ue/shots/%s/%s.jpg" % (VER, os.path.basename(p)[0]), "--file", p, "--remote", "--content-type", "image/jpeg"], "傳畫面")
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
{"pack": pack, "update": update}[STEP]()
