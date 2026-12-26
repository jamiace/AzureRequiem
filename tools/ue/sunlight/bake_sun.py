"""陽光在雲裡散開之後的樣子，每個時刻預先算一份：<雲>/Sun_<時×100>.u8（512×512×32 RGBA8，遊戲讀法見 AzrCloudVolSun.ush 的 AzrVolSun_Baked）。
用法：python3 bake_sun.py <放 S.u8、V.u8、D.u8、shape.u8 的資料夾> [時刻 時刻 …]
太陽位置照固定日期（同 light.when）。雲形、濃度（AzrVol_Ext）改了就要刪掉 E.f32 重算；只改顏色、曝光不用。4 核心每份約 2 分鐘。"""
import os, sys, time, numpy as np
import light as L

N = 30      # 每一格平均放幾顆光子出發


def hours():      # 白天每 30 分鐘一份；太陽 10 度以下影子變得快，每 8 分鐘；沉下去前後每 4 分鐘【提案】
    o, h = [], 0.
    while h < 24:
        el = L.when(h)[1]
        if el > -3.5: o.append(round(h, 2))
        h += .5 if el > 14 else 8 / 60 if el > 2.5 else 4 / 60
    return o


def one(vol, h):
    az, el = L.when(h)[:2]; j = "%s/Sun_%04d" % (vol, round(h * 100)); np.append(L.vec(az, el), 0).astype("f4").tofile(j + ".j"); t = time.time()
    L.run(vol, "%s.j %s.u8 b %d\n" % (j, j, N * (3 if el < 6 else 1))); os.remove(j + ".j"); print("%05.2f 時 方位 %.1f 仰角 %.1f：%.0f 秒" % (h, az, el, time.time() - t), flush=True)


if __name__ == "__main__":
    for h in map(float, sys.argv[2:]) if len(sys.argv) > 2 else hours(): one(sys.argv[1], h)
