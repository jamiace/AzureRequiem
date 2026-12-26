# -*- coding: utf-8 -*-
"""檢查「遠處下彎」：畫面上所有東西都用同一條式子貼著海。結束碼 0＝全部通過。
  用法（repo 根目錄）：python3 tools/ue/far_bend_check.py        需要 g++、numpy；不需要 Unreal
  1. 公式：真的把海面著色器 AzrOceanV2.ush、AzrOcean.ush、AzrFarBend.ush 和 C++ 的 AzrFarBendCore.h 編譯起來，10～150 km、海平面～30,000 ft 逐點比對
  2. 海面網格：遠處一格好幾公里，用真的 BuildOcean 網格內插，看實際畫出來的海離物體底部多遠
  3. 雲：和海的高度差有界、最低的雲不會碰到海
  4. 名單：ue/Config/AzrFarBend.json。新材質沒登記、登記了卻沒接、材質直接用沒還原的世界座標，都會被抓到
"""
import ast, json, os, re, subprocess, sys, tempfile
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
FAILS = []


def check(ok, what):
    print("  %s：%s" % ("通過" if ok else "失敗", what))
    if not ok:
        FAILS.append(what)


def read(p):
    with open(os.path.join(ROOT, p), encoding="utf-8") as f:
        return f.read()


CPP = r'''
#include "ocean_v2_shim.h"
#include "AzrFarBend_cpu.h"
#include "AzrOcean_cpu.h"
#include "AzrOceanV2_cpu.h"
#include "AzrFarBendCore.h"
#include "AzrGroundCore.h"
#include <cstdio>
float g_ddx = 0, g_fw = 0;
int main() {
  Texture3D t3; Texture2D t2; SamplerState s; const float4 z(0, 0, 0, 0);
  auto Sea = [&](float3 P, float3 C) { return AzrOceanV2_WPO(t3, s, t3, s, t3, s, t3, s, t2, s, P, P - C, 0.f, z, z, z, z, z, 1584.f); };
  double eSea = 0, eOld = 0, eCpp = 0, eRest = 0, eCam = 0, near0 = 0;
  for (int a = 0; a < 24; a++) for (double h = 0; h <= 9144.01; h += 914.4) for (double km = 10; km <= 150.01; km += 0.5) {
    const double th = a * 0.2618 + 0.1; const float3 C(-3.0e6f, 1.0e6f, float(h * 100));
    const float3 P(float(C.x + km * 1e5 * std::cos(th)), float(C.y + km * 1e5 * std::sin(th)), 0.f);      // 海平面上的一點
    const float obj = AzrFarBend_WPO(P, AzrFarBend_Cam(float3(1e9f, 0, 0), float4(C.x, C.y, C.z, 1.f))).z;
    eSea = std::max(eSea, double(std::fabs(obj - Sea(P, C).z)));
    eOld = std::max(eOld, double(std::fabs(obj - AzrOcean_WPO(P, P - C, 0.f, 1.f, 263.f, 270.f, 0.6f, 1584.f).z)));
    const double d = std::hypot(double(P.x) - C.x, double(P.y) - C.y) * 0.01;
    eCpp = std::max(eCpp, std::fabs(obj + 100 * azr::farbend::DropM(d)));
    eCam = std::max(eCam, double(std::fabs(obj - AzrFarBend_WPO(P, C + float3(500.f, 0, 0)).z)));      // 鏡頭晚一格（300 m/s、60 fps）
    const float3 Q(P.x, P.y, 50000.f + obj); eRest = std::max(eRest, double(std::fabs(AzrFarBend_Rest(Q, C).z - 50000.f)));
    if (km <= 39.99) near0 = std::max(near0, double(std::fabs(obj)));
  }
  std::printf("%.9g %.9g %.9g %.9g %.9g %.9g\n", eSea, eOld, eCpp, eRest, eCam, near0);
  // 實際畫出來的海（網格內插）
  const azr::ground::OceanMesh M = azr::ground::BuildOcean(azr::ground::OceanGridParams());
  std::vector<double> ax(M.nx); for (int i = 0; i < M.nx; i++) ax[i] = M.pos[size_t(i) * 3] * 0.01;
  double worst = 0, worstDeg = 0;
  for (double km = 10; km <= 150.01; km += 0.5) for (int a = 0; a < 720; a++) {
    const double x = km * 1000 * std::cos(a * 0.0087266 + 0.001), y = km * 1000 * std::sin(a * 0.0087266 + 0.001);
    const int i = int(std::upper_bound(ax.begin(), ax.end(), x) - ax.begin()) - 1, j = int(std::upper_bound(ax.begin(), ax.end(), y) - ax.begin()) - 1;
    const double u = (x - ax[i]) / (ax[i + 1] - ax[i]), v = (y - ax[j]) / (ax[j + 1] - ax[j]);
    auto H = [&](int I, int J) { return -azr::farbend::DropM(std::hypot(ax[I], ax[J])); };
    const double A = H(i, j), B = H(i + 1, j), Cc = H(i, j + 1), D = H(i + 1, j + 1), sea = u >= v ? A + (B - A) * u + (D - B) * v : A + (Cc - A) * v + (D - Cc) * u;
    const double e = std::fabs(sea + azr::farbend::DropM(km * 1000)); worst = std::max(worst, e); worstDeg = std::max(worstDeg, e / (km * 1000) * 57.29578);
  }
  std::printf("%.6g %.6g\n", worst, worstDeg);
  double gap = 0; for (double d = 0; d <= 230000; d += 100) gap = std::max(gap, d * d / 12720000.0 - azr::farbend::DropM(d));
  std::printf("%.6g %.6g %.6g %.6g\n", gap, azr::farbend::DropM(azr::farbend::kMaxDistM), azr::farbend::kMaxWpoM, azr::farbend::kNearM);
}
'''


def numbers():
    print("== 遠處下彎 1～3：公式、海面網格、雲")
    with tempfile.TemporaryDirectory() as t:
        for n in ("AzrFarBend", "AzrOcean", "AzrOceanV2"):
            s = re.sub(r"^#include.*$", "", read("ue/Shaders/%s.ush" % n), flags=re.M)
            for a, b in ((r"\.xyz\b", ".xyz()"), (r"\.xy\b", ".xy()"), (r"\.rgb\b", ".xyz()"), (r"\.a\b", ".w"), (r"\.rg\b", ".xy()"), (r"\.r\b", ".x"), (r"\bout (float[234]?) ", r"\1& ")):      # 和 ground_run.sh 相同
                s = re.sub(a, b, s)
            with open(os.path.join(t, n + "_cpu.h"), "w", encoding="utf-8") as f:
                f.write(s)
        with open(os.path.join(t, "t.cpp"), "w", encoding="utf-8") as f:
            f.write(CPP)
        r = subprocess.run([os.environ.get("CXX", "g++"), "-std=c++17", "-O1", "-w", "-I" + t, "-I" + ROOT + "/tools/ue", "-I" + ROOT + "/ue/Source/AzrWeather/Public/Core", "-I" + ROOT + "/ue/Source/AzrWeather/Ground",
                            os.path.join(t, "t.cpp"), ROOT + "/ue/Source/AzrWeather/Ground/AzrGroundCore.cpp", "-o", os.path.join(t, "t")], capture_output=True, text=True)
        if r.returncode:
            check(False, "編譯不過：" + r.stderr[:1500]); return
        L = [[float(x) for x in l.split()] for l in subprocess.run([os.path.join(t, "t")], capture_output=True, text=True, check=True).stdout.split("\n") if l]
    (sea, old, cpp, rest, cam, near), (mesh, deg), (gap, dmax, wpo, nearm) = L
    check(sea == 0.0, "物體底部和新海面的高度差：10～150 km、0～30,000 ft 最大 %g cm" % sea)
    check(old == 0.0, "物體底部和舊海面（OceanV2＝0）的高度差最大 %g cm" % old)
    check(cpp < 1.0, "C++ 和著色器相差最多 %.3g cm" % cpp)
    check(near == 0.0, "40 km 內的位移是 0")
    check(rest < 10.0, "還原成平面座標的誤差最多 %.2g cm" % rest)
    check(cam < 20.0, "鏡頭晚一格（300 m/s）造成的差最多 %.2g cm" % cam)
    check(deg < 0.0045, "實際的海面網格和物體底部最多差 %.2f m（%.4f 度，1920 寬的畫面約 %.2f 像素）" % (mesh, deg, deg / (90 / 1920)))
    check(dmax <= wpo, "%.0f km 處下移 %.0f m，沒有超過材質上限 %.0f m" % (230, dmax, wpo))
    kit = read("ue/Shaders/AzrSkyKit.ush")
    check(all(re.search(p + r" = 12720000\.0;", kit) for p in ("AZR_KIT_2R", "AZR_KIT_HF2R")), "雲和海用同一個地球半徑")
    check(gap < 215.0, "雲和海的彎法在 40～100 km 之間最多差 %.0f m（雲底最低約 1,300 m，碰不到海）" % gap)
    core, py = read("ue/Source/AzrWeather/Public/Core/AzrFarBendCore.h"), read("ue/Scripts/azr_far_bend.py")
    check(abs(float(re.search(r"kMaxWpoM = ([\d.]+)", core)[1]) * 100 - float(re.search(r"MAX_WPO_CM = ([\d.]+)", py)[1])) < 0.5, "材質上限在 Python 和 C++ 相同")
    check("12720000" not in read("ue/Shaders/AzrOceanV2.ush") and "AzrFarBend_DropM" in read("ue/Shaders/AzrOceanV2.ush"), "海面用共用的函式，沒有自己另寫一份")


def registry():
    print("== 遠處下彎 4：名單")
    reg = json.loads(read("ue/Config/AzrFarBend.json"))
    known = set(reg["bend"]) | set(reg["sea"]) | set(reg["exempt"])
    prefix = {"M_xxx", "M_AzrRock", "M_AzrShadow", "M_Azr"}      # SM_AzrRock_、SM_AzrShadow_ 是網格、M_xxx 是說明文字，都不是材質
    found, engine = {}, []
    for base in ("ue/Scripts", "ue/Source"):
        for d, _, fs in os.walk(os.path.join(ROOT, base)):
            for f in fs:
                if not f.endswith((".py", ".cpp", ".h")):
                    continue
                p = os.path.relpath(os.path.join(d, f), ROOT); s = read(p)
                for m in re.finditer(r"(?<![A-Za-z])M_[A-Za-z0-9_]*[A-Za-z0-9]", s):
                    found.setdefault(m[0], p)
                # 名稱不照 M_ 開頭的也要看得到：每個建材質的地方，所在的函式都要出現登記過的材質名稱或收名稱當參數
                engine += [(p, m[0]) for m in re.finditer(r"/Engine/(?:EngineMaterials|BasicShapes)/[A-Za-z]*Material[A-Za-z]*", s)]
    miss = sorted("%s（%s）" % (k, v) for k, v in found.items() if k not in known and k not in prefix)
    check(not miss, "程式裡提到的材質都登記了" + ("；沒登記：" + "、".join(miss) if miss else "（%d 個）" % len(known)))
    check(not engine, "沒有直接用引擎內建材質畫東西" + ("：%s" % engine if engine else ""))
    dead = sorted(known - set(found))
    check(not dead, "名單上沒有已經刪掉的材質" + ("：" + "、".join(dead) if dead else ""))
    for name, where in reg["bend"].items():
        f, fn = where.split(":"); src = read("ue/Scripts/" + f)
        node = next((n for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name == fn), None)
        body = ast.get_source_segment(src, node) if node else ""
        check("far_bend.wire(" in body and name in src, "%s 有接（%s）" % (name, where))
        if f != "build_ground_content.py":
            check("MaterialExpressionWorldPosition" not in src, "%s 的像素都用還原過的世界座標" % f)
    for name, where in reg["sea"].items():
        f, fn = where.split(":"); s = read("ue/Shaders/" + f)
        check("AzrFarBend_DropM(" in s[s.index(" %s(" % fn):], "%s 用共用的函式（%s）" % (name, where))
    # 畫在世界裡的元件：建出來的那個檔要叫 AzrFarBend::Update（近處關掉、遠處放大剔除範圍）
    ok_files = {"ue/Source/AzrWeather/Mobile/AzrMobileGameMode.cpp": "手機版空拍機，自己一套場景", "ue/Source/AzrWeather/Ground/AzrOceanActor.cpp": "海面自己跟著鏡頭", "ue/Source/AzrWeather/Private/AzrWeatherDirector.cpp": "夜空球、遠景雲圖", "ue/Source/AzrWeather/Private/AzrF14Fx.cpp": "主角飛機的火焰和水氣", "ue/Source/AzrWeather/Private/AzrBoom.cpp": "爆炸、煙：每一顆的位置在 C++ 裡先用 VisualPos 換過", "ue/Source/AzrWeather/Private/AzrF14.cpp": "主角飛機，永遠離鏡頭 100 m 內"}
    bad = []
    for d, _, fs in os.walk(os.path.join(ROOT, "ue/Source")):
        for f in fs:
            p = os.path.relpath(os.path.join(d, f), ROOT)
            if f.endswith(".cpp") and p not in ok_files and re.search(r"(?:NewObject|CreateDefaultSubobject)<U\w*(?:Mesh|Niagara|Billboard|Particle)\w*Component>", read(p)) and "AzrFarBend::Update(" not in read(p):
                bad.append(p)
    check(not bad, "建出網格或特效元件的程式都有呼叫 AzrFarBend::Update" + ("；漏掉：" + "、".join(bad) if bad else ""))


numbers()
registry()
print("== 遠處下彎：%s" % ("全部通過" if not FAILS else "失敗 %d 項" % len(FAILS)))
sys.exit(1 if FAILS else 0)
