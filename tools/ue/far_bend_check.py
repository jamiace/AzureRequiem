# -*- coding: utf-8 -*-
"""檢查「遠處下彎」：畫面上所有東西都用同一條式子貼著海。結束碼 0＝全部通過。
  用法（repo 根目錄）：python3 tools/ue/far_bend_check.py        需要 g++、numpy；不需要 Unreal
  1. 公式：真的把海面著色器 AzrOceanV2.ush、AzrOcean.ush、AzrFarBend.ush 和 C++ 的 AzrFarBendCore.h 編譯起來，10～150 km、海平面～30,000 ft 逐點比對
  2. 海面網格：遠處一格好幾公里，用真的 BuildOcean 網格內插，看實際畫出來的海離物體底部多遠
  3. 雲：和海的高度差有界、最低的雲不會碰到海
  4. 位移上限分級（島、樹）：照真正的飛行路線一格一格跑，不能被夾住（會浮起），上限也不能比需要的大太多（Nanite 剔不掉，小塊爆量，地面不見）
  5. 名單：ue/Config/AzrFarBend.json。新材質沒登記、登記了卻沒接、材質直接用沒還原的世界座標，都會被抓到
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
  }
  for (float d = 0; d < 6000; d += 10) near0 = std::max(near0, double(AzrFarBend_DropM(d)));
  std::printf("%.9g %.9g %.9g %.9g %.9g %.9g\n", eSea, eOld, eCpp, eRest, eCam, near0);
  // 實際畫出來的海（網格內插）
  const azr::ground::OceanMesh M = azr::ground::BuildOcean(azr::ground::OceanGridParams());
  double worst = 0, worstDeg = 0;
  for (size_t k = 0; k < M.idx.size(); k += 3) {      // 每個三角形裡取 45 點（含邊），平面內插的高度和真正的曲面比
    double x[3], y[3], z[3];
    for (int e = 0; e < 3; e++) { x[e] = M.pos[size_t(M.idx[k + e]) * 3] * 0.01; y[e] = M.pos[size_t(M.idx[k + e]) * 3 + 1] * 0.01; z[e] = -azr::farbend::DropM(std::hypot(x[e], y[e])); }
    for (int i = 0; i <= 8; i++) for (int j = 0; i + j <= 8; j++) {
      const double u = i / 8.0, v = j / 8.0, w = 1 - u - v, d = std::hypot(u * x[0] + v * x[1] + w * x[2], u * y[0] + v * y[1] + w * y[2]);
      if (d < 10000 || d > 150000) continue;
      const double e = std::fabs(u * z[0] + v * z[1] + w * z[2] + azr::farbend::DropM(d)); worst = std::max(worst, e); worstDeg = std::max(worstDeg, e / d * 57.29578);
    }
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
    check(near == 0.0, "6 km 內的位移是 0")
    check(rest < 10.0, "還原成平面座標的誤差最多 %.2g cm" % rest)
    check(cam < 20.0, "鏡頭晚一格（300 m/s）造成的差最多 %.2g cm" % cam)
    check(deg < 0.0045, "實際的海面網格和物體底部最多差 %.2f m（%.4f 度，1920 寬的畫面約 %.2f 像素）" % (mesh, deg, deg / (90 / 1920)))
    check(dmax <= wpo, "%.0f km 處下移 %.0f m，沒有超過材質上限 %.0f m" % (230, dmax, wpo))
    kit = read("ue/Shaders/AzrSkyKit.ush")
    check(all(re.search(p + r" = 12720000\.0;", kit) for p in ("AZR_KIT_2R", "AZR_KIT_HF2R")), "雲和海用同一個地球半徑")
    check(gap < 10.0, "雲和海彎成同一條弧：最多只差 %.1f m" % gap)
    core, py = read("ue/Source/AzrWeather/Public/Core/AzrFarBendCore.h"), read("ue/Scripts/azr_far_bend.py")
    check(abs(float(re.search(r"kMaxWpoM = ([\d.]+)", core)[1]) * 100 - float(re.search(r"MAX_WPO_CM = ([\d.]+)", py)[1])) < 0.5, "材質上限在 Python 和 C++ 相同")
    check("12720000" not in read("ue/Shaders/AzrOceanV2.ush") and "AzrFarBend_DropM" in read("ue/Shaders/AzrOceanV2.ush"), "海面用共用的函式，沒有自己另寫一份")


CAPS = r'''
#include "AzrFarBendCore.h"
#include <cstdio>
#include <vector>
using namespace azr::farbend;
struct Box { double x, y, r; int cur = -1; };
int main(int argc, char** argv) {
  for (int k = 0; k < kCaps; k++) std::printf("%.6g ", kTierM[k]);
  std::printf("\\n");
  const double Cx = 4000, Cy = -6000, Half = 16625;      // 島（AzrIslandActor：整張圖 ±16,625 m；樹 8×8 塊，每塊當成種滿）
  for (int route = 0; route < argc - 1 + 3; route++) {
    std::vector<Box> T; const double c = 2 * Half / 8;
    for (int i = 0; i < 8; i++) for (int j = 0; j < 8; j++) for (int s = 0; s < 5; s++) T.push_back({Cx - Half + (i + .5) * c, Cy - Half + (j + .5) * c, c * .70710678});
    T.push_back({Cx, Cy, 13500.0 * 1.0});      // 地面：整座島一塊
    std::vector<std::pair<double, double>> P;
    if (route < 3) { const double v[3] = {300, 700, 9000}; for (double d = 230000 - 14000; d > -60000; d -= v[route] / 30) P.push_back({Cx + d * .6, Cy + d * .8 + 900}); }      // 從 709,000 ft 外直飛過島：300、700 m/s；9,000 m/s 是故意太快
    else { FILE* f = std::fopen(argv[route - 2], "r"); char L[512]; double t, x, y; while (f && std::fgets(L, 512, f)) if (std::sscanf(L, "%lf,%lf,%lf", &t, &x, &y) == 3) P.push_back({x, y}); if (f) std::fclose(f); }
    double over = -1e9, wide = 0, near = 0; int most = 0, total = 0, mustMost = 0;
    for (size_t n = 0; n < P.size(); n++) {
      int budget = 4, sw = 0, must = 0;
      for (size_t q = 0; q < T.size(); q++) {
        Box& b = T[q]; const double d = std::hypot(b.x - P[n].first, b.y - P[n].second), far = d + b.r, dn = std::max(d - b.r, 0.0);
        const CapPick k = PickCap(far, b.cur);
        if (k.k != b.cur && (k.bMust || budget-- > 0)) { if (n) { sw++; must += k.bMust; } b.cur = k.k; }
        const size_t m = n ? n - 1 : 0; const double late = std::hypot(b.x - P[m].first, b.y - P[m].second) + b.r;      // 材質用的鏡頭可能晚一格
        over = std::max(over, DropM(std::min(std::max(far, late), kMaxDistM)) - kTierM[b.cur]);
        if (far > kNearM && q + 1 < T.size()) { wide = std::max(wide, kTierM[b.cur] / std::max(dn, 1.0)); }
        if (q + 1 == T.size() && dn == 0) near = std::max(near, kTierM[b.cur]);
      }
      most = std::max(most, sw); mustMost = std::max(mustMost, must); total += sw;
    }
    std::printf("%zu %.6g %.6g %.6g %d %d %d\\n", P.size(), over, wide, near, most, mustMost, total);
  }
}
'''


def caps():
    print("== 遠處下彎 4：位移上限分級（島、樹）")
    routes = ["tools/ue/f14/f14_hero.csv", "tools/ue/island_perf/island_near.csv", "tools/ue/island_perf/island_out.csv"]
    with tempfile.TemporaryDirectory() as t:
        with open(os.path.join(t, "c.cpp"), "w", encoding="utf-8") as f:
            f.write(CAPS.replace("\\\\n", "\\n"))
        r = subprocess.run([os.environ.get("CXX", "g++"), "-std=c++17", "-O1", "-w", "-I" + ROOT + "/ue/Source/AzrWeather/Public/Core", os.path.join(t, "c.cpp"), "-o", os.path.join(t, "c")], capture_output=True, text=True)
        if r.returncode:
            check(False, "編譯不過：" + r.stderr[:1500]); return
        L = subprocess.run([os.path.join(t, "c")] + [os.path.join(ROOT, x) for x in routes], capture_output=True, text=True, check=True).stdout.strip().split("\n")
    kc = [float(x) for x in L[0].split()]
    py = [float(x) / 100 for x in re.search(r"CAPS_CM = \(([^)]*)\)", read("ue/Scripts/azr_far_bend.py"))[1].split(",")]
    check(kc[:-1] == py, "每一級的上限在 Python 和 C++ 相同：%s m" % "、".join("%g" % x for x in kc))
    for name, l in zip(["300 m/s 從 216 km 外飛過島", "700 m/s 從 216 km 外飛過島", "9,000 m/s（故意太快）"] + [os.path.basename(x) for x in routes], L[1:]):
        n, over, wide, near, most, must, total = (float(x) for x in l.split())
        check(n > 100 and over <= 0, "%s：%d 格都沒有被上限夾住（最緊的一格還剩 %.2f m）" % (name, n, -over))
        if not name.startswith("9,000"):
            check(wide < 0.05 and near <= 160, "%s：樹的上限最多是離鏡頭距離的 %.2f%%；鏡頭在島上空時地面的上限最多 %g m；換級共 %d 次、一格最多 %d 次（一定要當格換的 %d）" % (name, wide * 100, near, total, most, must))


def registry():
    print("== 遠處下彎 5：名單")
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
    dead = sorted(k for k in known - set(found) if "匯入的本機模型" not in str(reg["exempt"].get(k, "")) and "同 M_F14_Skin" != reg["exempt"].get(k))      # 只在 ROG 本機的模型，repo 裡找不到名字
    check(not dead, "名單上沒有已經刪掉的材質" + ("：" + "、".join(dead) if dead else ""))
    for name, where in reg["bend"].items():
        f, fn = where.split(":"); src = read("ue/Scripts/" + f)
        node = next((n for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name == fn), None)
        body = ast.get_source_segment(src, node) if node else ""
        if f == "build_island_real.py":
            check("far_bend.tiers(mat)" in src, "%s 有建位移上限分級" % name)
        check("far_bend.wire(" in body and name in src, "%s 有接（%s）" % (name, where))
        if f != "build_ground_content.py":
            card = next((ast.get_source_segment(src, n) for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name == "card"), "")      # 樹的圖片登記在不用彎的名單
            check("MaterialExpressionWorldPosition" not in src.replace(card, "") if card else "MaterialExpressionWorldPosition" not in src, "%s 的像素都用還原過的世界座標" % f)
    for name, where in reg["sea"].items():
        f, fn = where.split(":"); s = read("ue/Shaders/" + f)
        check("AzrFarBend_DropM(" in s[s.index(" %s(" % fn):], "%s 用共用的函式（%s）" % (name, where))
    # 畫在世界裡的元件：建出來的那個檔要叫 AzrFarBend::Update（近處關掉、遠處放大剔除範圍）
    ok_files = {"ue/Source/AzrWeather/Mobile/AzrMobileGameMode.cpp": "手機版空拍機，自己一套場景", "ue/Source/AzrWeather/Ground/AzrOceanActor.cpp": "海面自己跟著鏡頭", "ue/Source/AzrWeather/Private/AzrWeatherDirector.cpp": "夜空球、遠景雲圖", "ue/Source/AzrWeather/Private/AzrF14Fx.cpp": "主角飛機的火焰和水氣", "ue/Source/AzrWeather/Private/AzrBoom.cpp": "爆炸、煙：每一顆的位置在 C++ 裡先用 VisualPos 換過", "ue/Source/AzrWeather/Private/AzrF14.cpp": "主角飛機，永遠離鏡頭 100 m 內"}
    bad = []
    for d, _, fs in os.walk(os.path.join(ROOT, "ue/Source")):
        for f in fs:
            p = os.path.relpath(os.path.join(d, f), ROOT)
            if f.endswith(".cpp") and p not in ok_files and re.search(r"(?:NewObject|CreateDefaultSubobject)<U\w*(?:Mesh|Niagara|Billboard|Particle)\w*Component>", read(p)) and not re.search(r"AzrFarBend::Update(?:Capped)?\(", read(p)):
                bad.append(p)
    check(not bad, "建出網格或特效元件的程式都有呼叫 AzrFarBend::Update" + ("；漏掉：" + "、".join(bad) if bad else ""))


numbers()
caps()
registry()
print("== 遠處下彎：%s" % ("全部通過" if not FAILS else "失敗 %d 項" % len(FAILS)))
sys.exit(1 if FAILS else 0)
