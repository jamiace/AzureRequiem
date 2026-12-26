# -*- coding: utf-8 -*-
"""島的離線小樣（只看地面與峭壁，不是 Unreal 的畫面）。要 g++、numpy、Pillow。
python tools/ue/island_preview/run.py <網格資料夾> <T_AzrRealMap.png> <輸出.png> 北m 東m 高m yaw pitch vfov 太陽方位 太陽仰角 [寬 高 模式]
環境變數 AZR_USH＝改用別份 AzrIslandReal.ush、AZR_ACTOR＝改用別份 AzrIslandActor.cpp（比改前改後用）、AZR_FILL＝SkyIslandFill（背光坡補光的近似，天光用小樣自己的）、AZR_FAST＝坡度圖資料夾（用少讀圖的版本）、AZR_AMB＝天光遮蔽圖（azr.IsleAmbient 的近似）、AZR_TMP＝暫存資料夾。"""
import os, re, subprocess, sys, tempfile, hashlib
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(HERE + "/../../..")
USH, ACT = os.environ.get("AZR_USH", ROOT + "/ue/Shaders/AzrIslandReal.ush"), os.environ.get("AZR_ACTOR", ROOT + "/ue/Source/AzrWeather/Ground/AzrIslandActor.cpp")
TMP = os.environ.get("AZR_TMP", tempfile.gettempdir() + "/azr_island_preview")


def build():
    s = open(USH, encoding="utf-8").read().split("// ---- 逆光剪影")[0].replace("#pragma once", ""); a = open(ACT, encoding="utf-8").read()
    for p, q in ((r"\.xy\b", ".xy()"), (r"\.rgb\b", ".xyz()"), (r"\.rg\b", ".xy()"), (r"\.gb\b", ".gb()"), (r"\.g\b", ".y"), (r"\.b\b", ".z"), (r"\.r\b", ".x"), (r"\.a\b", ".w"), (r"\bout (float[234]?) ", r"\1& "), (r"\bTexture2D (\w+)(?=[,)])", r"const Texture2D& \1")): s = re.sub(p, q, s)
    s = re.sub(r"(?<![\w.])(\d+\.\d+)(?![\w.])", r"\1f", s)
    forest = "".join(re.findall(r"\tconstexpr (?:float|double) (?:IslandValleyTrees|IslandValleyR) = .*?\n|\tfloat (?:Scar|Valley|Forest)Amount\(.*?\n\t}\n", a, re.S)); loop = re.search(r"\t\t\tconst double X = C0\.X.*?(?=\t\t\tRows\[Kind\]\[J\]\.Emplace)", a, re.S).group(0); emit = re.search(r"Rows\[Kind\]\[J\]\.Emplace\(.*?\n", a).group(0)
    fl = open(USH, encoding="utf-8").read(); s += "".join("\nstatic const float %s = %sf;" % x for x in re.findall(r"static const float (AZR_FILL_(?:GAIN|LIT)) = ([\d.]+);", fl))      # 背光坡補光（環境變數 AZR_FILL＝SkyIslandFill）
    s = re.sub(r"(float3? AzrIsland_Hash3?\([^)]*\)\s*\{)", r"\1 if (t_pass == 2) t_hash++;", s)      # 數每像素算幾次亂數
    os.makedirs(TMP, exist_ok=True)
    # 種樹那一段直接用 C++ 演員的原文，改寫成這裡的型別；才不會兩邊各寫一份
    scale = re.search(r"\* 100\.0, FVector\((.*)\)\);", emit).group(1)
    t = "namespace FMath { using std::floor; template<class T> T Lerp(T a, T b, float t) { return a + (b - a) * t; } inline float SmoothStep(float a, float b, float x) { return smoothstep(a, b, x); } template<class T> T Max(T a, T b) { return std::max(a, b); } inline float FloorToFloat(float x) { return std::floor(x); } inline float Clamp(float a, float b, float c) { return clamp(a, b, c); } }\nstatic double Noise01(double x, double y) { return AzrIsland_Noise(float2(float(x), float(y))); }\nstatic float Hash01(int a, int b) { return AzrIsland_Hash(int2(a, b)); }\n" + forest
    loop = re.sub(r"\t\t\tauto H = .*?\n", "\t\t\tauto H = [](double A, double B) { return RockH(A, B); };\n", loop); loop = re.sub(r"const FVector Nrm = FVector\((.*?)\)\.GetSafeNormal\(\);", r"const NV Nrm(\1);", loop); loop = re.sub(r"\t\t\tconst FQuat .*?\n", "", loop); loop = re.sub(r"\t\t\tconst FVector (?!Nrm).*?\n", "", loop); loop = loop.replace("C0.X", "CX").replace("C0.Y", "CY").replace("int32", "int")
    p = """const double IslandHalfM = 16625, Step = %s; const int N = int(std::ceil(2 * IslandHalfM / Step)); std::vector<std::vector<Ball>> R(N); std::vector<size_t> cnt(N); std::vector<std::vector<Inst>> NIr(N);
struct NV { double X, Y, Z; NV(double a, double b, double c) { double l = std::sqrt(a * a + b * b + c * c); X = a / l; Y = b / l; Z = c / l; } };
Par(N, [&](int J) { for (int I = 0; I < N; I++) {
%s
const float Sc = %s; cnt[J]++; const float ds = length(float3(float(X), float(Y), Z) - c.o); const int nb = ds < 2500 ? 26 : ds < 6000 ? 9 : 3; uint q = uint(I * 7919 + J * 104729) | 1; auto rn = [&] { q ^= q << 13; q ^= q >> 17; q ^= q << 5; return (q & 0xffffff) / 16777216.f; }; const bool pine = Kind == 2, low = Kind == 3; const int cnt5 = 5 + (Kind == 1);
if (GM.size() > size_t(Kind) && ds < NEAR_M) { const float3 nz(float(Nrm.X), float(Nrm.Y), float(Nrm.Z)); const float yw = Hash01(I, J) * 6.2831853f; const float3 ax = normalize(float3(nz.z, 0, -nz.x)), ay(nz.y * ax.z - nz.z * ax.y, nz.z * ax.x - nz.x * ax.z, nz.x * ax.y - nz.y * ax.x); NIr[J].push_back(Inst{float3(float(X), float(Y), Z), ax * cos(yw) + ay * sin(yw), ay * cos(yw) - ax * sin(yw), nz, Sc, Kind}); continue; }
for (int t = 0; t < cnt5; t++) { const float an = t * 2.4f + 6.2832f * rn(), rd = std::sqrt(t / float(cnt5 - 1)) * 9.5f, tH = (7.5f + 5 * rn()) * (pine ? 1.25f : low ? 0.3f : 1), tR = (3.4f + 1.6f * rn()) * (pine ? 0.62f : low ? 0.5f : 1), rnd = rn(); const float bx = float(X) + cos(an) * rd * Sc, by = float(Y) + sin(an) * rd * Sc, bz = Z - (float(Nrm.X) * cos(an) + float(Nrm.Y) * sin(an)) * rd * Sc / std::max(float(Nrm.Z), 0.4f);
for (int b = 0; b < nb; b++) { const float u = -0.55f + 1.55f * rn(), w = 6.2832f * rn(), s = std::sqrt(std::max(0.f, 1 - u * u)), hh = (b + 0.5f) / nb; float3 o; float br, v; if (pine) { o = float3(cos(w) * tR * (1 - hh) * 0.8f, sin(w) * tR * (1 - hh) * 0.8f, tH * (0.22f + 0.78f * hh)); br = 0.55f + (1 - hh); v = 0.35f + 0.65f * hh; } else { o = float3(cos(w) * s * tR * 0.75f, sin(w) * s * tR * 0.75f, tH * 0.62f + u * tR * 0.7f); br = tR * 0.42f; v = 0.45f + 0.55f * (u * 0.5f + 0.5f); } if (nb < 26) br *= nb == 9 ? 1.35f : 1.9f; R[J].push_back(Ball{float3(bx, by, bz) + o * Sc, br * Sc, rnd, v}); } }
} });
for (int J = 0; J < N; J++) { B.insert(B.end(), R[J].begin(), R[J].end()); groves += cnt[J]; NI.insert(NI.end(), NIr[J].begin(), NIr[J].end()); }
""" % (re.search(r"GroveSpacingM = ([\d.]+)", open(ROOT + "/ue/Source/AzrWeather/Ground/AzrIslandActor.h", encoding="utf-8").read()).group(1), loop, scale)
    src = open(HERE + "/island_preview.cpp", encoding="utf-8").read(); key = hashlib.md5((s + t + p + src).encode()).hexdigest()[:10]; d = TMP + "/" + key; exe = d + "/island_preview"
    if not os.path.exists(exe):
        os.makedirs(d, exist_ok=True); open(d + "/island_cpu.h", "w", encoding="utf-8").write(s + "\n" + t); open(d + "/island_plant.h", "w", encoding="utf-8").write(p)
        subprocess.check_call(["g++", "-std=c++17", "-O3", "-march=native", "-ffast-math", "-w", "-pthread", "-I" + d, "-I" + HERE, HERE + "/island_preview.cpp", "-o", exe])
    return exe


def groves(d):
    """obj → 二進位（公尺），給 AZR_GROVE_BIN"""
    o = tempfile.mkdtemp()
    for k in "ABCDE":
        f = "%s/SM_AzrGrove_%s.obj" % (d, k)
        if not os.path.exists(f): break
        L = open(f, encoding="utf-8").read().split("\n"); g = lambda t: np.array([x.split()[1:] for x in L if x.startswith(t)], "f4"); i = np.array([[c.split("/")[0] for c in x.split()[1:]] for x in L if x.startswith("f ")], "i4") - 1; v = g("v ") / 100
        with open("%s/%s.bin" % (o, k), "wb") as fo: fo.write(np.array([len(v), len(i)], "i4").tobytes() + v.tobytes() + g("vn").tobytes() + g("vt").tobytes() + i.tobytes())
    return o


if __name__ == "__main__":
    if os.environ.get("AZR_GROVE"): os.environ["AZR_GROVE_BIN"] = groves(os.environ["AZR_GROVE"])
    exe = build(); nd_ = os.environ.get("AZR_ISLE_NEAR_DIR", "D:/Azure_Unreal/ue_import/island_near")
    if os.path.exists(nd_ + "/T_AzrIsleNearGrass.png"):
        for k in ("Grass", "Rock"): np.asarray(Image.open("%s/T_AzrIsleNear%s.png" % (nd_, k)).convert("RGBA")).tofile(TMP + "/near%s.rgba" % k)
        os.environ["AZR_NEAR_RAW"] = TMP
    if os.environ.get("AZR_FAST"):      # 資料夾＝make_island_slope.py 的輸出
        for k in "GB": np.asarray(Image.open("%s/T_AzrIsleSlope%s.png" % (os.environ["AZR_FAST"], k)).convert("RGBA")).tofile(TMP + "/slope%s.rgba" % k)
        os.environ["AZR_FAST_DIR"] = TMP
    if os.environ.get("AZR_AMB"):      # make_island_ambient.py 的 T_AzrIsleAmb.png
        np.asarray(Image.open(os.environ["AZR_AMB"]).convert("RGBA")).tofile(TMP + "/amb.rgba"); os.environ["AZR_AMB_RAW"] = TMP + "/amb.rgba"
    raw = TMP + "/T_AzrRealMap.rgba"; np.asarray(Image.open(sys.argv[2]).convert("RGBA")).tofile(raw); a = sys.argv[4:]; a += ["1920", "1080", "0"][len(a) - 8:] if len(a) < 11 else []
    ppm = "%s/out_%d.ppm" % (TMP, os.getpid()); subprocess.check_call([exe, sys.argv[1], raw, ppm] + a); Image.open(ppm).save(sys.argv[3]); os.remove(ppm)
