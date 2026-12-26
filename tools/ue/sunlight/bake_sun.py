"""陽光在雲裡散開之後的樣子，每個時刻預先算一份：<雲>/Sun_<時×100>.u8（512×512×32 RGBA8：rgb 方向、a 亮度，遊戲讀法見 AzrCloudVolSun.ush 的 AzrVolSun_Baked）。
用法：python3 bake_sun.py <放 S.u8、V.u8、D.u8、shape.u8 的資料夾> [時刻 時刻 …]
太陽位置照固定日期（同 light.when）。雲形、濃度（AzrVol_Ext）改了就要刪掉 E.f32 重算；只改顏色、曝光不用。4 核心每份約 2 分鐘。"""
import os, sys, time, numpy as np
import light as L

N = int(os.environ.get("AZR_BAKE_N", 30))      # 每一格平均放幾顆光子出發
SOLVE = int(os.environ.get("AZR_SOLVE", 0))      # 60＝不追光子，改用遊戲每格現算的式子（AzrSunScatter.ush）跑 60 輪


ELS = (-2.4, -.9, .5, 2., 4., 6.5, 9.5, 13.)      # 太陽低的時候影子變得快，前後各 8 份；白天其餘 16 份平均分【提案】


def hours():      # 32 份。引擎裡疊成一張 512×512×1024，順序就是這個順序
    t = np.arange(4.5, 12, 1 / 120); el = np.array([L.when(h)[1] for h in t]); am = np.interp(ELS, el, t); t = np.arange(12, 19.5, 1 / 120); el = np.array([L.when(h)[1] for h in t]); pm = np.interp(ELS[::-1], el[::-1], t[::-1])
    return [round(float(h), 2) for h in (*am, *np.linspace(am[-1], pm[0], 18)[1:-1], *pm)]


def table():      # C++ 用的方位表：AzrSunVolTable.inc
    return "// 由 tools/ue/sunlight/bake_sun.py table 產生：每一份的太陽方位（度）\nconstexpr double kSunVolAz[32] = {%s};\n" % ", ".join("%.3f" % L.when(h)[0] for h in hours())


def one(vol, h):
    az, el = L.when(h)[:2]; j = "%s/Sun_%04d" % (vol, round(h * 100)); np.append(L.vec(az, el), 0).astype("f4").tofile(j + ".j"); t = time.time()
    L.run(vol, "%s.j %s.u8 s %d\n" % (j, j, SOLVE) if SOLVE else "%s.j %s.u8 b %d\n" % (j, j, N * (3 if el < 6 else 1))); os.remove(j + ".j"); print("%05.2f 時 方位 %.1f 仰角 %.1f：%.0f 秒" % (h, az, el, time.time() - t), flush=True)


if __name__ == "__main__":
    if sys.argv[1] == "table": print(table(), end=""); sys.exit()
    for h in map(float, sys.argv[2:]) if len(sys.argv) > 2 else hours(): one(sys.argv[1], h)
