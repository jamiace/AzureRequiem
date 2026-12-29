# -*- coding: utf-8 -*-
"""不開 Unreal 就量一支運算著色器有多肥：用微軟的 dxc 編成 DXIL，數指令。編譯秒數、編譯時吃的記憶體都跟著這個數字走。
用法：python3 size.py <DISTURB 0|1|2> <CUBE 0|1> <RING 0|1> [--who]
  --who＝列出每個函式（含它叫的）佔幾道，和 AzrDis_One 被複製到哪幾處。HLSL 沒有真的函式呼叫，叫幾次就整段複製幾次。
要先有 dxc（Linux 版在 github.com/microsoft/DirectXShaderCompiler/releases），資料夾用環境變數 DXC 指定（裡面要有 bin/dxc、lib）。
stub/ 是引擎標頭的替身，只求編得過、大小差不多，不能拿來算圖。
12-29 量到（帶核彈推雲、主畫面那份）：改前 96,866 道、改後 29,591 道；導演電腦上改前單獨編 16～21 秒。"""
import collections, os, re, shutil, subprocess, sys, tempfile, time
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = HERE + "/../../../ue/Shaders"; X = os.environ.get("DXC", "/tmp/dxc/x")
who = "--who" in sys.argv; D, C, R = [a for a in sys.argv[1:] if a != "--who"][:3]; t = tempfile.mkdtemp()
for f in os.listdir(SRC):
    if f.endswith((".ush", ".usf")):
        s = open(SRC + "/" + f, encoding="utf-8").read(); s = re.sub(r'#include "/(Engine|Project/AzrWeather)/([^"]*)"', lambda k: '#include "%s/%s"' % (HERE + "/stub" if k[1] == "Engine" else t, k[2]), s); open(t + "/" + f, "w", encoding="utf-8").write(s)
t0 = time.time(); r = subprocess.run([X + "/bin/dxc", "-T", "cs_6_6", "-E", "CloudCS", "-HV", "2021", "-O3", "-Zpr", "-enable-16bit-types", "-Wno-everything", "-Vd"] + ["-Zi", "-Qembed_debug"] * who + sum((["-D", d] for d in ("COMPUTESHADER=1", "AZRP_CLOUD=1", "AZR_DISTURB=" + D, "AZRP_CUBE=" + C, "AZRP_RING=" + R, "AZR_FLOW=0", "AZRP_STATS=0")), []) + [t + "/AzrCloudPass.usf"], capture_output=True, text=True, env=dict(os.environ, LD_LIBRARY_PATH=X + "/lib")); shutil.rmtree(t)
if r.returncode: sys.exit(r.stderr[:2000])
s = r.stdout; ins = [l for b in re.split(r"\ndefine ", s)[1:] for l in map(str.strip, b.split("\n}")[0].split("\n")[1:]) if l and l[0] not in ";}" and "llvm.dbg" not in l]
print("推雲 %s 倒影 %s 圈 %s：%d 道指令、%d 次讀圖、%d 個分支，編 %.0f 秒" % (D, C, R, len(ins), sum("sampleLevel" in l or "textureLoad" in l for l in ins), sum(l.startswith("br ") for l in ins), time.time() - t0))
if who:
    md = dict(re.findall(r"^(!\d+) = (?:distinct )?(!DI\w+\(.*\))$", s, re.M)); memo = {}
    def g(x, k): m = re.search(k + r': (!?[\w"]+)', x); return m[1].strip('"') if m else None
    def fn(c):
        while c in md:
            if md[c].startswith("!DISubprogram"): return g(md[c], "name")
            c = g(md[c], "scope")
        return "?"
    def chain(l):
        if l in memo: return memo[l]
        c, k = [], l
        while k in md: c.append((fn(g(md[k], "scope")), g(md[k], "line"))); k = g(md[k], "inlinedAt")
        memo[l] = c; return c
    inc, at = collections.Counter(), collections.Counter()
    for l in ins:
        m = re.search(r"!dbg (!\d+)", l); c = chain(m[1]) if m else []; n = [a for a, _ in c]; inc.update(set(n))
        if "AzrDis_One" in n: at[" < ".join("%s:%s" % q for q in c[n.index("AzrDis_One") + 1:])] += 1
    print("每個函式（含它叫的）：", "、".join("%s %d" % q for q in inc.most_common(30))); print("AzrDis_One 被複製 %d 份：" % len(at)); [print("  %5d  %s" % (v, k)) for k, v in at.most_common()]
