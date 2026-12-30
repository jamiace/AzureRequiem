# -*- coding: utf-8 -*-
"""在 ROG 用「全新著色器快取」開打包版，每 0.25 秒記一次記憶體，查編著色器時記憶體為什麼吃光（12-29 導演的 Blade15 開 0.60.5 三次都記憶體不足）。
  python -X utf8 -I mem_watch.py <打包的 Windows 資料夾> <輸出資料夾> <名稱> [--limit=GB] [--again] [--stop=秒] [--fly=秒] [節|變數=值 ...]
  例：python -X utf8 -I mem_watch.py D:\\Azure_Unreal\\_work\\pc_jet_out\\0.60.6\\Windows D:\\Azure_Unreal\\_work\\mem_1229 keep0 --limit=24 r.PSOPrecache.KeepInMemoryForActiveMaterials=0
全新快取的做法：遊戲檔用硬連結做一份（不佔空間），執行檔換一個沒用過的檔名，不動、不刪這台電腦的著色器快取。
  這招有沒有效要看結果：同一個名稱加 --again 再開一次，應該明顯快很多；沒有差很多就是快取沒有真的清空，數字作廢
--limit：這個遊戲最多能要多少記憶體（commit）。超過時 Windows 會拒絕，和 Blade15 用光時一樣。一定會設，預設 26，保護這台電腦
--stop：開幾秒後從外面結束自己開的這個（模擬編到一半退出，試下次接不接著編）
變數寫進這一份自己的 Saved/Config/Windows/Engine.ini，不動原本的包
守 ROG 的規矩：遊戲開著就不跑、小視窗放第二畫面、不搶焦點、不送按鍵"""
import csv, ctypes as C, ctypes.wintypes as W, glob, json, os, re, shutil, subprocess, sys, time
sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
A = [x for x in sys.argv[1:] if not x.startswith("--")]; O = dict((x[2:].split("=", 1) + ["1"])[:2] for x in sys.argv[1:] if x.startswith("--"))
SRC, OUT, NAME, SETS = os.path.abspath(A[0]), os.path.abspath(A[1]), A[2], A[3:]
LIMIT, STOP, FLY = float(O.get("limit", 26)), float(O.get("stop", 0)), float(O.get("fly", 60)); GB = 1 << 30
ROOT = os.path.join(OUT, "run_" + NAME); LOG = os.path.join(OUT, NAME + ("_第二次" if "again" in O else "")); EXE = "Azr%s.exe" % re.sub(r"\W", "", NAME)
if os.path.splitdrive(SRC)[0].lower() != os.path.splitdrive(OUT)[0].lower(): sys.exit("輸出要和遊戲在同一個磁碟，才能用硬連結")
if any(x in subprocess.run(["tasklist"], capture_output=True, text=True, errors="replace").stdout for x in ("AzureRequiem", "UnrealEditor")): sys.exit("遊戲或 Unreal 開著，不跑")

k = C.WinDLL("kernel32", use_last_error=True); u = C.windll.user32; ps = C.windll.psapi; pdh = C.windll.pdh; u.SetProcessDPIAware()
k.CreateJobObjectW.restype = C.c_void_p; u.GetForegroundWindow.restype = C.c_void_p
class Basic(C.Structure): _fields_ = [("a", C.c_int64), ("b", C.c_int64), ("flags", W.DWORD), ("mn", C.c_size_t), ("mx", C.c_size_t), ("n", W.DWORD), ("aff", C.c_size_t), ("pri", W.DWORD), ("sch", W.DWORD)]
class Ext(C.Structure): _fields_ = [("basic", Basic), ("io", C.c_uint64 * 6), ("proc", C.c_size_t), ("job", C.c_size_t), ("peakProc", C.c_size_t), ("peakJob", C.c_size_t)]
class Mem(C.Structure): _fields_ = [("cb", W.DWORD), ("faults", W.DWORD)] + [(x, C.c_size_t) for x in ("peakWs", "ws", "a", "b", "c", "d", "page", "peakPage", "private")]
class Perf(C.Structure): _fields_ = [("cb", W.DWORD)] + [(x, C.c_size_t) for x in ("total", "limit", "peak", "physTotal", "physFree", "cache", "kt", "kp", "kn", "pageSize")] + [("h", W.DWORD), ("p", W.DWORD), ("t", W.DWORD)]
class Val(C.Structure): _fields_ = [("status", W.DWORD), ("big", C.c_int64)]
class Item(C.Structure): _fields_ = [("name", C.c_wchar_p), ("v", Val)]

def link():
    shutil.rmtree(ROOT, ignore_errors=True)
    for d, _, fs in os.walk(SRC):
        r = os.path.relpath(d, SRC); t = os.path.normpath(os.path.join(ROOT, r))
        if "Saved" in r.split(os.sep): continue
        os.makedirs(t, exist_ok=True)
        for f in fs: (shutil.copy2 if f.lower().endswith(".exe") else os.link)(os.path.join(d, f), os.path.join(t, f))
    b = os.path.join(ROOT, "AzureRequiem", "Binaries", "Win64"); os.rename(os.path.join(b, "AzureRequiem-Win64-Shipping.exe"), os.path.join(b, EXE))
    ini = {}
    for s in SETS:
        sec, kv = s.split("|", 1) if "|" in s else ("ConsoleVariables", s); ini.setdefault(sec, []).append(kv)
    if "ConsoleVariables" in ini: ini["SystemSettings"] = ini.get("SystemSettings", []) + ini["ConsoleVariables"]
    c = os.path.join(ROOT, "AzureRequiem", "Saved", "Config", "Windows"); os.makedirs(c)
    open(os.path.join(c, "Engine.ini"), "w", encoding="utf-8").write("\n".join("[%s]\n%s\n" % (s, "\n".join(v)) for s, v in ini.items()))

def caches():
    r = {}
    for n, p in (("DXCache", r"%LOCALAPPDATA%\NVIDIA\DXCache"), ("DXCache_LocalLow", r"%USERPROFILE%\AppData\LocalLow\NVIDIA\PerDriverVersion\DXCache"), ("D3DSCache", r"%LOCALAPPDATA%\D3DSCache")):
        t = 0
        for d, _, fs in os.walk(os.path.expandvars(p)):
            for f in fs:
                try: t += os.path.getsize(os.path.join(d, f))
                except OSError: pass
        r[n] = round(t / 1e6)
    return r

def second():
    class M(C.Structure): _fields_ = [("size", W.DWORD), ("all", C.c_long * 4), ("work", C.c_long * 4), ("flags", W.DWORD)]
    got = []; F = C.WINFUNCTYPE(C.c_bool, C.c_void_p, C.c_void_p, C.c_void_p, C.c_void_p)
    def f(h, *_):
        m = M(); m.size = C.sizeof(M); u.GetMonitorInfoW(C.c_void_p(h), C.byref(m)); got.append((m.flags & 1, tuple(m.work))); return True
    u.EnumDisplayMonitors(None, None, F(f), None); return sorted(got)[0]      # 有第二畫面就用第二畫面

def window(pid):
    got = []; F = C.WINFUNCTYPE(C.c_bool, C.c_void_p, C.c_void_p)
    def f(h, _):
        i = W.DWORD(); u.GetWindowThreadProcessId(C.c_void_p(h), C.byref(i))
        if i.value == pid and u.IsWindowVisible(C.c_void_p(h)): got.append(h)
        return True
    u.EnumWindows(F(f), None); return got[0] if got else 0

SHOT = "using System;using System.Drawing;using System.Runtime.InteropServices;public class S{[DllImport(\"user32.dll\")]static extern bool PrintWindow(IntPtr h,IntPtr d,uint f);[DllImport(\"user32.dll\")]static extern bool GetWindowRect(IntPtr h,int[] r);[DllImport(\"user32.dll\")]static extern bool SetProcessDPIAware();public static void Go(long w,string p){SetProcessDPIAware();var h=new IntPtr(w);var r=new int[4];GetWindowRect(h,r);using(var b=new Bitmap(r[2]-r[0],r[3]-r[1])){using(var g=Graphics.FromImage(b)){var d=g.GetHdc();PrintWindow(h,d,2);g.ReleaseHdc(d);}b.Save(p,System.Drawing.Imaging.ImageFormat.Jpeg);}}}"
def shot(h, p): subprocess.Popen(["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", "Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition '%s'; [S]::Go(%d,'%s')" % (SHOT, h, p)], creationflags=0x08000000)

class Gpu:
    """這個程式自己用的顯示記憶體（專用、共用），英文計數器名稱，中文 Windows 也能讀"""
    def __init__(self, pid):
        self.pid = "pid_%d_" % pid; self.q = C.c_void_p(); pdh.PdhOpenQueryW(None, None, C.byref(self.q)); self.c = []
        for n in ("Dedicated Usage", "Shared Usage"): h = C.c_void_p(); pdh.PdhAddEnglishCounterW(self.q, "\\GPU Process Memory(*)\\" + n, None, C.byref(h)); self.c.append(h)
    def read(self):
        pdh.PdhCollectQueryData(self.q); out = []
        for h in self.c:
            n, m = W.DWORD(0), W.DWORD(0); pdh.PdhGetFormattedCounterArrayW(h, 0x400, C.byref(n), C.byref(m), None)
            if not n.value: out.append(0); continue
            b = C.create_string_buffer(n.value)
            if pdh.PdhGetFormattedCounterArrayW(h, 0x400, C.byref(n), C.byref(m), b): out.append(0); continue
            out.append(sum(i.v.big for i in C.cast(b, C.POINTER(Item))[:m.value] if i.name.startswith(self.pid)))
        return out

os.makedirs(OUT, exist_ok=True)
if "again" not in O: link()
elif not os.path.exists(ROOT): sys.exit("沒有第一次的資料夾，--again 不能用")
fly = LOG + "_飛行"; shutil.rmtree(fly, ignore_errors=True); os.makedirs(fly); before = caches()
sys_ = Perf(); sys_.cb = C.sizeof(Perf); ps.GetPerformanceInfo(C.byref(sys_), sys_.cb); base = sys_.total * sys_.pageSize / GB
prim, r = second(); w = min(960, r[2] - r[0]); h = w * 9 // 16; was = u.GetForegroundWindow()
job = k.CreateJobObjectW(None, None); e = Ext(); e.basic.flags = 0x2100; e.proc = int(LIMIT * GB)
if not k.SetInformationJobObject(C.c_void_p(job), 9, C.byref(e), C.sizeof(e)): sys.exit("記憶體上限設不上去，不跑")
si = subprocess.STARTUPINFO(); si.dwFlags = subprocess.STARTF_USESHOWWINDOW; si.wShowWindow = 4
b = os.path.join(ROOT, "AzureRequiem", "Binaries", "Win64")
p = subprocess.Popen([os.path.join(b, EXE), "-NotInstalled", "-nosound", "-windowed", "-ResX=%d" % w, "-ResY=%d" % h, "-WinX=%d" % r[0], "-WinY=%d" % max(r[1], r[3] - h - 60), "-AzrUnfocused", "-AzrStickTest", "-AzrTestShots=" + fly], cwd=b, startupinfo=si, creationflags=4)
if not k.AssignProcessToJobObject(C.c_void_p(job), C.c_void_p(int(p._handle))): p.kill(); sys.exit("放不進記憶體上限，不跑")
C.windll.ntdll.NtResumeProcess(C.c_void_p(int(p._handle))); t0 = time.time(); g = Gpu(p.pid); rows = []; hw = 0; nextShot = 5; first = 0; asked = 0
print("開了 %s（程序 %d），上限 %.0f GB，開之前全機已用 %.1f GB%s" % (EXE, p.pid, LIMIT, base, "，沒有第二畫面，放在主畫面" if prim else ""))
while p.poll() is None:
    t = time.time() - t0; m = Mem(); m.cb = C.sizeof(m); ps.GetProcessMemoryInfo(C.c_void_p(int(p._handle)), C.byref(m), m.cb); ps.GetPerformanceInfo(C.byref(sys_), sys_.cb); d, s = g.read()
    ct = [W.FILETIME() for _ in range(4)]; k.GetProcessTimes(C.c_void_p(int(p._handle)), *[C.byref(x) for x in ct]); cpu = sum((x.dwHighDateTime << 32 | x.dwLowDateTime) / 1e7 for x in ct[2:])
    rows.append([round(t, 2), round(m.private / GB, 3), round(m.ws / GB, 3), round(d / GB, 3), round(s / GB, 3), round(sys_.total * sys_.pageSize / GB, 2), round(cpu, 1)])
    if not hw:
        hw = window(p.pid)
        if hw and u.GetForegroundWindow() == hw and was: u.SetForegroundWindow(C.c_void_p(was))
    if hw and t > nextShot: shot(hw, LOG + "_%03d秒.jpg" % t); nextShot += 10
    if not first and glob.glob(os.path.join(fly, "*.png")): first = t; print("%.0f 秒開始飛" % t)
    if STOP and t > STOP: print("%.0f 秒：從外面結束自己開的程序 %d" % (t, p.pid)); p.kill(); p.wait(); break
    if not asked and ((first and t > first + FLY) or t > 900): asked = t; u.PostMessageW(C.c_void_p(hw), 0x10, None, None); print("%.0f 秒：請遊戲正常關閉" % t)
    if asked and t > asked + 60: print("60 秒還沒關，結束自己開的程序 %d" % p.pid); p.kill(); p.wait(); break
    time.sleep(.25)
end = time.time() - t0; q = Ext(); k.QueryInformationJobObject(C.c_void_p(job), 9, C.byref(q), C.sizeof(q), None)
with open(LOG + ".csv", "w", newline="", encoding="utf-8-sig") as f: csv.writer(f).writerows([["秒", "commit_GB", "實體_GB", "顯示記憶體_GB", "共用顯存_GB", "全機commit_GB", "處理器秒"]] + rows)
top = max(rows, key=lambda x: x[1]) if rows else [0] * 7; after = caches()
res = {"名稱": NAME, "第二次": "again" in O, "改的變數": SETS, "上限_GB": LIMIT, "結束碼": p.returncode, "幾秒開始飛": round(first, 1), "總秒數": round(end, 1), "自己崩掉": bool(not asked and not STOP), "commit最高_GB": round(q.peakProc / GB, 2), "最高在第幾秒": top[0], "實體最高_GB": max([x[2] for x in rows] or [0]), "顯示記憶體最高_GB": max([x[3] for x in rows] or [0]), "共用顯存最高_GB": max([x[4] for x in rows] or [0]), "飛行中commit_GB": rows[-8][1] if first and len(rows) > 8 else None, "飛行截圖": len(glob.glob(os.path.join(fly, "*.png"))), "開之前全機_GB": round(base, 1), "全機上限_GB": round(sys_.limit * sys_.pageSize / GB, 1), "執行緒數": os.cpu_count(), "快取MB_前": before, "快取MB_後": after}
json.dump(res, open(LOG + ".json", "w", encoding="utf-8"), ensure_ascii=False, indent=1); print(json.dumps(res, ensure_ascii=False, indent=1))
step = max(1, len(rows) // 40); print("秒,commit,實體,顯存,共用顯存,處理器秒\n" + "\n".join("%.0f,%.1f,%.1f,%.1f,%.1f,%.0f" % (x[0], x[1], x[2], x[3], x[4], x[6]) for x in rows[::step]))
