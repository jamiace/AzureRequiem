#!/usr/bin/env python3
"""F-14 穿雲基準（ue/docs/f14-cloud-baseline.md，導演 12-26 認可）：路線、鏡頭、遮擋數值、著色器那幾段有沒有被改過。
用法：在 repo 根目錄 python3 -I tools/ue/f14/cloud_entry_check.py。結束碼 0＝沒改。只查程式，畫面還是要並排。"""
import hashlib, re, sys

def text(f): return open(f, encoding="utf8").read()
def norm(s): return re.sub(r"\s+", "", re.sub(r"//[^\n]*", "", s))      # 註解、空白不算
def func(f, name):
    s = text(f); i = re.search(r"^float\d? " + name + r"\(", s, re.M)
    if not i: return ""
    j = s.index("{", i.start()); d = 0
    for k in range(j, len(s)):
        d += {"{": 1, "}": -1}.get(s[k], 0)
        if d == 0: return norm(s[i.start():k + 1]).replace("AzrVol_Cut(u,m,1.0,g,", "AzrVol_Cut(u,m.z,g,")      # 新雲海換了邊緣去留的參數，濃淡沒變
    return ""
WANT_F = {"AzrVol_Haze": "38717588af27fc64", "AzrVol_NearFadeD": "09b2442ee74015f1", "AzrVol_RealStep": "0797d77751ce4789"}
# 12-26 夜 Haze 的數值更新：只拿掉西側清空雲的那兩行（導演否決的做法），F-14 路線在雲區中間，那兩行本來就不作用；算式其餘沒動
WANT_T = {"tools/ue/f14/f14_hero.csv": "04277a376de9eed5", "tools/ue/f14/f14_hero_cam.txt": "f6242d1b748d99a4"}
h = lambda s: hashlib.sha256(s.encode()).hexdigest()[:16]
VOL, bad = "ue/Shaders/AzrCloudVol.ush", 0
def ck(ok, what):
    global bad; bad += not ok; print("  沒變：" if ok else "  改過：", what, sep="")
for n, want in WANT_F.items(): ck(h(func(VOL, n)) == want, VOL + " 的 " + n)
for f, want in WANT_T.items(): ck(h(text(f)) == want, f)
ck('TEXT("azr.F14CloudNear"), 24.f' in text("ue/Source/AzrWeather/Private/AzrShotRunner.cpp"), "錄影：鏡頭前 24 m 內的雲變淡")
ck("VolNearFadeM = 24.f" in text("ue/Source/AzureRequiem/Game/AzrJetPawn.cpp"), "自己開：鏡頭前 24 m 內的雲變淡")
ck(re.search(r'SampleAtmosphericLightShadowmap"\), 0', text("ue/Source/AzrWeather/Private/AzrWeatherDirector.cpp")) is not None, "雲不讀飛機的陰影圖")
P = text("ue/Shaders/AzrCloudPass.usf"); ck("AzrVol_Haze(" in P and "AzrVol_NearFadeD(" in P, "快速雲也有接大塊霧和近處變淡")
print("都沒變。畫面還是要和基準並排" if not bad else "%d 項改過：先和基準並排，沒退步才更新這支檢查的數值" % bad); sys.exit(bad > 0)
