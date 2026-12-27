# -*- coding: utf-8 -*-
"""安裝程式從頭到尾測一遍：安裝、斷線續傳、更新只抓有變的、壞檔重抓、沒網路照玩、換到一半接著換、移除不刪別人的檔。
雲端（mono）和 Windows 都能跑，只用暫存資料夾，不碰登錄檔、桌面。用法：python -I test_setup.py <Setup.exe> <Make.exe>（Make.cs 編的）"""
import hashlib, http.server, json, os, random, shutil, subprocess, sys, tempfile, threading, time
sys.stdout.reconfigure(encoding="utf-8"); SETUP, MAKE = map(os.path.abspath, sys.argv[1:3]); MONO = [] if os.name == "nt" else ["mono"]; TOP = tempfile.mkdtemp(prefix="azr_setup_"); D = os.path.join(TOP, "裝 這裡"); ENV = dict(os.environ, no_proxy="127.0.0.1")
S = {"root": None, "cut": 0, "bad": set(), "slow": 0, "bytes": 0, "off": False}; LOCK = threading.Lock()

class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        p = os.path.join(S["root"], self.path[3:])
        if S["off"]: self.connection.close(); return
        if not self.path.startswith("/T/") or not os.path.isfile(p): self.send_error(404); return
        d = open(p, "rb").read()
        with LOCK:
            cut = S["cut"] > 0 and "parts" in p
            if cut: S["cut"] -= 1
            if os.path.basename(p) in S["bad"]: S["bad"].discard(os.path.basename(p)); d = b"\0" * len(d)
        self.send_response(200); self.send_header("Content-Length", str(len(d))); self.end_headers()
        try:
            for i in range(0, len(d) // 2 if cut else len(d), 1 << 16):
                self.wfile.write(d[i:i + (1 << 16)]); S["bytes"] += min(1 << 16, len(d) - i)
                if S["slow"]: time.sleep(S["slow"])
        except OSError: pass
        if cut: self.close_connection = True

def run(*a, exe=SETUP): r = subprocess.run(MONO + [exe, "--quiet", "--dir=" + D] + list(a), capture_output=True, env=ENV, timeout=300); return r.returncode, r.stdout.decode("utf-8", "replace").strip()
def make(src, ver): o = os.path.join(TOP, "out" + ver); r = subprocess.run(MONO + [MAKE, src, o, ver, SETUP], capture_output=True); assert r.returncode == 0, r.stdout + r.stderr; return o
def tree(d): return {os.path.relpath(os.path.join(a, f), d).replace(os.sep, "/"): hashlib.sha256(open(os.path.join(a, f), "rb").read()).hexdigest() for a, _, n in os.walk(d) for f in n if "Saved" not in a}
def put(p, d): os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "wb").write(d)
def ok(c, what, more=""): print(("過　" if c else "沒過　") + what + "　" + str(more), flush=True); FAIL.append(what) if not c else None

FAIL = []; rnd = random.Random(7); G1, G2 = os.path.join(TOP, "g1"), os.path.join(TOP, "g2"); big = rnd.randbytes(60 << 20)
put(G1 + "/AzureRequiem.exe", b"MZ" + rnd.randbytes(200000)); put(G1 + "/AzureRequiem/Content/Paks/a.ucas", big); put(G1 + "/AzureRequiem/Content/舊的.bin", rnd.randbytes(3 << 20)); put(G1 + "/Engine/字.txt", b"abc" * 90000); put(G1 + "/Engine/empty.txt", b"")
shutil.copytree(G1, G2); os.remove(G2 + "/AzureRequiem/Content/舊的.bin"); put(G2 + "/AzureRequiem/Content/Paks/a.ucas", big[:20 << 20] + rnd.randbytes(700001) + big[20 << 20:]); put(G2 + "/新/n.bin", rnd.randbytes(2 << 20))
O1, O2 = make(G1, "1.0"), make(G2, "1.1"); srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start(); U = "--url=http://127.0.0.1:%d/T/manifest.json" % srv.server_port; Q = [U, "--no-run", "--no-shortcut"]; game = os.path.join(D, "game"); S["root"] = O1
full = json.load(open(O1 + "/manifest.json", encoding="utf-8"))["download"]
# 下載到一半整個關掉（像當機、關機），再開接著下載
S["slow"] = .02; p = subprocess.Popen(MONO + [SETUP, "--quiet", "--dir=" + D] + Q, env=ENV, stdout=subprocess.DEVNULL); t = time.time()
while S["bytes"] < full * .75 and time.time() - t < 120: time.sleep(.05)
p.kill(); p.wait(); time.sleep(.5); half = S["bytes"]; S.update(slow=0, bytes=0); ok(not os.path.exists(game + "/AzureRequiem.exe"), "下載到一半關掉，遊戲資料夾裡沒有半套檔")
S["cut"] = 5; m = json.load(open(O1 + "/manifest.json", encoding="utf-8")); S["bad"] = {f["parts"][0]["url"][6:] for f in m["files"] if f["parts"]}
c, o = run(*Q); ok(c == 0 and tree(game) == tree(G1), "接著下載、途中斷線 5 次、收到壞內容，最後和原檔一樣", o); n = int(o.split("reused=")[1].split()[0]) if "reused=" in o else 0; ok(n > full * .15, "續傳沒有從頭抓（關掉那一刻正在抓的 8 片會重抓）", "關掉前收到 %.0f MB，沿用 %.0f MB，全部 %.0f MB" % (half / 1e6, n / 1e6, full / 1e6))
S["bytes"] = 0; c, o = run(*Q); ok(c == 0 and S["bytes"] < 20000, "沒有新版時再開，只讀清單", "%d bytes" % S["bytes"])
S["off"] = True; c, o = run(*Q); ok(c == 0 and "offline" in o, "沒網路，用電腦裡的版本", o); S["off"] = False
# 更新
put(game + "/AzureRequiem/Saved/azr_settings.json", b"mine"); put(game + "/朋友的檔.txt", b"friend"); S.update(root=O2, bytes=0, slow=.02); p = subprocess.Popen(MONO + [SETUP, "--quiet", "--dir=" + D] + Q, env=ENV, stdout=subprocess.DEVNULL); t = time.time()
while S["bytes"] < 2e6 and time.time() - t < 60: time.sleep(.02)
p.kill(); p.wait(); S["slow"] = 0; time.sleep(.3); a = tree(game); a.pop("朋友的檔.txt"); ok(a == tree(G1), "更新到一半關掉，舊版還是完整的"); S["off"] = True; c, o = run(*Q); ok(c == 0 and "1.0 " in o, "這時沒網路也能玩舊版", o); S["off"] = False
before = S["bytes"]; c, o = run(*Q); a = tree(game); friend = a.pop("朋友的檔.txt", None); ok(c == 0 and a == tree(G2) and friend, "更新後和新版一樣，舊版多的檔刪掉，別人的檔還在", o); ok(S["bytes"] < 20e6, "檔案中間插了一段，只抓有變的", "抓 %.1f MB，整套 %.1f MB" % (S["bytes"] / 1e6, full / 1e6))
# 換到一半停電：swap.json 還在，一個檔已經換掉、一個還在 state/new
st = os.path.join(D, "state"); old = open(st + "/manifest.json", "rb").read(); put(st + "/swap.json", old); os.remove(st + "/installed.json"); S["bytes"] = 0; c, o = run(*Q); a = tree(game); a.pop("朋友的檔.txt"); ok(c == 0 and a == tree(G2) and not os.path.exists(st + "/swap.json") and S["bytes"] < 30000, "換到一半停掉，下次接著換完，不重抓", o)
# 壞檔
u = game + "/AzureRequiem/Content/Paks/a.ucas"; f = open(u, "r+b"); f.seek(30 << 20); f.write(b"X" * 100); f.close(); os.remove(game + "/Engine/字.txt"); S["bytes"] = 0; c, o = run(*Q); a = tree(game); a.pop("朋友的檔.txt"); ok(c == 0 and a == tree(G2) and S["bytes"] < 14e6, "改壞一個檔、刪掉一個檔，開的時候只重抓那幾片", "%.1f MB" % (S["bytes"] / 1e6))
i = os.stat(u); f = open(u, "r+b"); f.seek(5 << 20); f.write(b"Y" * 100); f.close(); os.utime(u, ns=(i.st_atime_ns, i.st_mtime_ns)); c, o = run(*Q, "--verify"); a = tree(game); a.pop("朋友的檔.txt"); ok(c == 0 and a == tree(G2), "日期大小都沒變的壞檔，按修復找得到", o)
# 清單有怪路徑
e = os.path.join(TOP, "evil"); shutil.copytree(O2, e); m = json.load(open(e + "/manifest.json", encoding="utf-8")); m["files"][0]["path"] = "../../x.exe"; json.dump(m, open(e + "/manifest.json", "w", encoding="utf-8")); S["root"] = e; c, o = run(*Q); ok(c == 1 and "路徑" in o and not os.path.exists(os.path.join(TOP, "x.exe")), "清單想寫到安裝資料夾外面，會擋下", o); S["root"] = O2
# 移除
c, o = run("--uninstall", U); left = sorted(os.path.relpath(os.path.join(a, f), D).replace(os.sep, "/") for a, _, n in os.walk(D) for f in n); ok(c == 0 and left == ["game/AzureRequiem/Saved/azr_settings.json", "game/朋友的檔.txt"], "移除後只剩設定和別人的檔", left)
# 裝到有別的東西的資料夾、網頁版的資料夾
D = os.path.join(TOP, "照片"); put(D + "/a.jpg", b"j"); c, o = run(*Q); ok(c == 0 and os.path.isfile(D + "/AzureRequiem_Unreal/game/AzureRequiem.exe"), "選到有東西的資料夾，自動放進子資料夾"); D = os.path.join(TOP, "web"); put(D + "/Azure Requiem.exe", b"w"); c, o = run(*Q); ok(c == 1 and os.listdir(D) == ["Azure Requiem.exe"], "不裝進網頁版的資料夾", o)
srv.shutdown(); shutil.rmtree(TOP, ignore_errors=True); print("全部通過" if not FAIL else "沒過：" + "、".join(FAIL)); sys.exit(bool(FAIL))
