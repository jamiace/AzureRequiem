# -*- coding: utf-8 -*-
"""我們在導演電腦上只准寫 D:\\Azure_Unreal（原始碼在 D:\\GitHub\\AzureRequiem）。每次測試、打包都包在這支裡面跑：
  python -X utf8 -I only_here.py run [--keep=GB] <指令…>    先記一次、暫存改到 D:\\Azure_Unreal\\_work\\tmp、跑、再記一次。外面多了我們的東西，或自己多佔超過 GB（預設 1）就算沒做完
  python -X utf8 -I only_here.py size                       現在佔多少
  python -X utf8 -I only_here.py test                       自我測試
導演 2026-12-30 10:21：「你再在我指定的資料夾以外亂放東西，我真的會宰你」。這支只列出來，不刪任何東西。
結束碼：指令自己的；指令成功但有多出來的＝3。引擎和顯示卡自己寫的快取（EPIC）另外列大小，不算亂放。"""
import os, subprocess, sys, time
HOME = r"D:\Azure_Unreal"; WORK = HOME + r"\_work"
OURS = ("azr", "azure", "ue_", "sky_run", "sky_wt", "pkg", "_autolook", "playwright_chromium", "r2up")
EPIC = ("AppData\\Local\\UnrealEngine", "AppData\\Local\\NVIDIA\\DXCache", "AppData\\LocalLow\\NVIDIA\\PerDriverVersion\\DXCache", "AppData\\Local\\D3DSCache", "AppData\\Local\\CrashReportClient", "AppData\\Local\\npm-cache")
SAVES = "azurerequiem"      # AppData\Local\AzureRequiem：導演自己的存檔，遊戲會寫，不算
def size(p):
    n = 0; todo = [p]
    while todo:
        try:
            with os.scandir(todo.pop()) as it:
                for e in it:
                    try:
                        if e.is_junction() or e.is_symlink(): continue      # 連結不算，不然同一份算兩次
                        if e.is_dir(follow_symlinks=False): todo.append(e.path)
                        else: n += e.stat(follow_symlinks=False).st_size
                    except OSError: pass
        except OSError: pass
    return n
def places():
    u = os.environ.get("USERPROFILE", ""); l = os.path.join(u, "AppData", "Local")
    return ["C:\\", "D:\\", "D:\\GitHub", "D:\\Dropbox", u, u + "\\Desktop", u + "\\Documents", u + "\\Downloads", u + "\\Videos", u + "\\Pictures", l, l + "\\Temp", os.path.join(u, "AppData", "Roaming"), "C:\\ProgramData", "C:\\Windows\\Temp"]
def look(where):
    """{路徑: 名稱}：每個地方只看第一層，名稱看得出是我們的才算。別的程式放的東西不列"""
    out = {}
    for p in where:
        try: names = os.listdir(p)
        except OSError: continue
        for n in names:
            low = n.lower()
            if low.startswith(OURS) and not (low == SAVES and p.lower().endswith("local")): out[os.path.join(p, n)] = n
    return {k: v for k, v in out.items() if k.lower() not in (HOME.lower(), r"d:\azure_requiem", r"d:\github\azurerequiem")}
def judge(before, after, grew, keep):
    """回 [不對的地方]"""
    return ["外面多了：" + p for p in sorted(set(after) - set(before))] + (["自己多佔 %.1f GB，超過 %.1f GB：刪掉不用的再算做完" % (grew, keep)] if grew > keep else [])
gb = lambda n: n / 1e9
def caches(): u = os.environ.get("USERPROFILE", ""); return {p: size(os.path.join(u, p)) for p in EPIC}
def main(a):
    if a == ["test"]:
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            os.mkdir(d + "/local"); os.mkdir(d + "/local/AzureRequiem"); os.mkdir(d + "/other"); b = look([d, d + "/local"]); os.mkdir(d + "/azr_nuke_x"); open(d + "/azr_nuke_x/a", "wb").write(b"x" * 1000); os.mkdir(d + "/別人的"); c = look([d, d + "/local"])
            ok = b == {} and len(judge(b, c, 0, 1)) == 1 and judge(b, b, .5, 1) == [] and len(judge(b, b, 2, 1)) == 1 and size(d) == 1000
        print("自我測試：" + ("正確" if ok else "不對")); return 0 if ok else 2
    if a == ["size"]:
        print("D:\\Azure_Unreal %.1f GB" % gb(size(HOME))); [print("引擎、顯示卡的快取 %s %.1f GB" % (p, gb(n))) for p, n in caches().items()]; [print("放在外面、名稱像我們的（先查是誰的，不要直接刪）：" + p) for p in sorted(look(places()))]; return 0
    if a[:1] != ["run"] or len(a) < 2: print(__doc__); return 2
    a = a[1:]; keep = float(a.pop(0)[7:]) if a[0].startswith("--keep=") else 1.
    if not a: print(__doc__); return 2
    os.makedirs(WORK + r"\tmp", exist_ok=True); env = dict(os.environ, TEMP=WORK + r"\tmp", TMP=WORK + r"\tmp"); b, n, e = look(places()), size(HOME), caches(); code = subprocess.call(a, env=env)
    c, m, f = look(places()), size(HOME), caches(); bad = judge(b, c, gb(m - n), keep); s = "%s 前 %.2f GB、後 %.2f GB、結束碼 %d；引擎快取多 %.2f GB" % (time.strftime("%m-%d %H:%M"), gb(n), gb(m), code, gb(sum(f.values()) - sum(e.values())))
    print("\n".join(["佔用：" + s] + bad)); open(WORK + r"\佔用紀錄.txt", "a", encoding="utf-8").write("\n".join([s + "　" + " ".join(a[:4])] + bad) + "\n"); return code or (3 if bad else 0)
if __name__ == "__main__": sys.exit(main(sys.argv[1:]))
