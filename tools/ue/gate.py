# -*- coding: utf-8 -*-
"""老是再犯的錯，機器自動擋（導演 2026-12-29 18:57「把這東西做進你的腦子裏面」：反覆叮囑沒用，改成會報錯的檢查）。
  python3 -I tools/ue/gate.py source [repo 或專案的上一層]   程式：核爆時間、掀飛、視角、定案數值、地球曲率、著色器（約 3 秒）
  python3 -I tools/ue/gate.py staged                        同上，但看準備 commit 的那份，另查金鑰（pre-commit 會自己跑）
  python3 -I tools/ue/gate.py package <打包出來的 Windows>   安裝包：聲音、13 首配樂、敵機、武器都在，沒有夾帶設定檔
  python3 -I tools/ue/gate.py sky <Content/AzrWeather>       天空的雲圖和程式成對：移高過的雲圖，程式要會讀移高幾公尺
  python3 -I tools/ue/gate.py log <打包紀錄>                 有材質或著色器編不過就擋
  python3 -I tools/ue/gate.py message <commit 訊息檔>        改到檢查標準時，訊息要寫明收緊、不變還是放寬（commit-msg 會自己跑）
  python3 -I tools/ue/gate.py push                          要推上去的每個 commit 再查一次 R31、R32（pre-push 會自己跑）
  python3 -I tools/ue/gate.py rules                         列出每條規則：編號、出處、怎麼驗、在哪裡擋、狀態
  python3 -I tools/ue/gate.py hook                          Claude Code 的 PreToolUse 用（.claude/settings.json）：不准用 --no-verify 跳過檢查
  python3 -I tools/ue/gate.py test                          故意弄錯每一條，確認真的會擋（改這支檔以後要跑）
結束碼 0＝過、2＝擋（Claude Code 的 hook 只有 2 才擋得住，1 會照樣放行）。說明見 ue/docs/gate.md
導演改了主意：改下面的 VALUES，把他的新原話和訊息編號一起換掉。不准只改數字、不准加「先跳過」的開關。
改標準和改遊戲要分成兩個 commit：先改標準（這時不比數值），再改遊戲。放寬要先拿給協調者看。"""
import glob, json, os, re, struct, subprocess, sys
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
MSG = "cmsg_01L9yBdXPVuB4Ayt25crsJ8r"      # 導演訊息編號的共同開頭
SIM, JET = "ue/Source/AzureRequiem/Sim/AzrSimNuke.cpp", "ue/Source/AzureRequiem/Game/AzrJetPawn.cpp"
COMBAT, DIST = "ue/Source/AzureRequiem/Game/AzrCombat.cpp", "ue/Source/AzrWeather/Public/Core/AzrCloudDisturb.h"
DIRECTOR, PASS = "ue/Source/AzrWeather/Private/AzrWeatherDirector.cpp", "ue/Source/AzrWeatherShaders/Private/AzrCloudPass.cpp"
NUKE = "ue/Source/AzrWeather/Private/AzrCloudNuke.cpp"
# 導演的話：(原話, 訊息編號, 我們的補充)。編號 None＝我們訂的。原話那格只准放他打的字
KEEP = ("發亮時間3倍，跟核爆持續時間無關，持續時間不變", "ApiVvZDqRT4Vs5vRxAWLVp", "150 秒是我們照這句訂的")
NUKEBACK = ("既然你知道為啥還做成那樣", "S9qzemfxMgWTLfioS5ws9j", "協調者 01-03 04:16 提「洞撐到蘑菇開始散，再慢慢補，跟蘑菇一起在 150 秒結束」，這句是他的回答。取代網頁版的 63.8 秒")
FOV = ("改成一樣62度", "C4qRmQL7ruuHU89LamTGca")      # 導演 2027-01-02，取代 12-29「直向30度，橫向照著換算」（…U8BxS1GPY79JKvbsZJmvKM）
KNOCK = ("衝擊波沒有把飛機掀飛，我只要你重做視覺效果，你不要連掀飛也拿掉好嗎", "PsaxPo1MuWhEreKpnvdiSU")
SOUND = ("武器聲音、配樂、網頁版已經提供，照用就好／敵機也要做好", "NEAuEje8Ha22B7GbdxUBji", "0.60.0～0.60.2 三包都沒有聲音，是素材沒進包")
OURS = lambda s: (s, None)
WASTE = ("沒把它當成一個要給人玩的遊戲來做", "EpH9KkSxQmZCgphEb66g5e", "包裡有用不到的檔案就直接擋是協調者 12-29 訂的，名單是列帳那組查的")
def cvar(name): return r'TEXT\("' + re.escape(name) + r'"\),\s*(-?[\d.]+)f?'
# 已經定案的數值：叫什麼、檔案、怎麼找、應該是多少、導演的話
VALUES = [
    ("核爆的煙幾秒散完", DIST, r"\bkNukeSmoke\s*=\s*([\d.]+)", 150, KEEP),
    ("被推開的雲幾秒合回來", DIST, r"\bkNukeBack\s*=\s*([\d.]+)", 150, NUKEBACK),
    ("核爆橘光放慢幾成（.3＝約 3 倍久）", DIST, r"NukeGlowT\(double t\)[^\n]*\*\s*([\d.]+);", .3, ("爆炸時的橘黃、橘紅的光線要維持300%時間長度", "R1ZsCxo4Mzh1o3YgSwfYpw")),
    ("平飛的直向視角 azr.ViewFov", JET, cvar("azr.ViewFov"), 62, FOV),
    ("測試固定鏡頭的視角 AzrTestFov", JET, r"TestFov\s*=\s*\[\]\s*\{\s*float V\s*=\s*([\d.]+)", 62, FOV),
    ("海平線那圈假雲 azr.CloudRing", PASS, cvar("azr.CloudRing"), 1, ("無論啥高度，海平線都貼假雲", "KykEBL18vSrkUTQMWaGzzv")),
    ("假雲不透明幾成", "ue/Shaders/AzrCloudPass.usf", r"#define\s+AZRP_RINGSEE\s+([\d.]+)", .5, ("改成50%", "ESQsgDXevsSCZ5J2XBNuSy")),
    ("平常白天不用鮮藍那組 azr.VividDay", DIRECTOR, cvar("azr.VividDay"), 0, ("我比較喜歡右邊的色彩感／左邊也行，但那是在超級好天氣", "QEVvnAqmnG4yZr4YiTFaQ3")),
    ("平常白天的海調藍幾成 azr.SeaMid", DIRECTOR, cvar("azr.SeaMid"), .5, ("海改的太藍了，再退回接近我講的灰色那個版本一半", "26UjZqnN5U1VNF3Ur2TSXf")),
    ("拍照用的核爆快轉 azr.Nuke.Rate", NUKE, cvar("azr.Nuke.Rate"), 1, OURS("測試開關不可以留在開的狀態出包")),
    ("拍照用的核爆定格 azr.Nuke.HoldSec", NUKE, cvar("azr.Nuke.HoldSec"), -1, OURS("測試開關不可以留在開的狀態出包")),
    ("整個遊戲最多吃多少記憶體，含編譯（MB）", "tools/ue/pc/first_run.py", r'(?m)^    "peak_commit_mb":\s*([\d.]+)', 20480, ("我不管你編譯怎樣，反正就是這個遊戲占用到的ＤＲＡＭ不能超過 20GB", "VoxcfcMwVp14RuTwULzniu", "怎麼算是我們訂的，見 first_run.py")),
    ("顯示記憶體最多吃多少（MB）", "tools/ue/pc/first_run.py", r'(?m)^    "vram_mb":\s*([\d.]+)', 6144, ("顯存不能超過6GB", "1VuykyAUBBukBgW3CdTn2A", "怎麼算是我們訂的，見 first_run.py")),
    ("R2 整個帳號最多放多少（GB）", "tools/ue/pc/r2_room.py", r"(?m)^LIMIT_GB = ([\d.]+)", 10, ("私人 R2 只有 10GB你以為無限空間嗎?", "TnR3Fc6xpektZDSw1RakKG", "照整個帳號算是我們訂的")),
]
# 雲的省法。ON＝做好、量過有省、畫面看不出差：一定要開著。OFF＝做好但關著：每一項都要寫理由，打包時會列出來
TRUST = ("我不相信你有好好照著做", "6C1sZWSq1vTmJiC7tyWujf", "省法做好、量過，預設卻一直是 0，是協調者 2027-01-02 查程式才發現的")
SAVE_ON = {"azr.CloudPass.EnvPair": 1, "azr.CloudPass.NukeSplit": 1, "azr.CloudPass.LampOnly": 1, "azr.CloudPass.MidPts": 5, "azr.CloudPass.Sparse": 1, "azr.CloudPass.Stride": 2, "azr.CloudPass.Core": .02, "azr.CloudPass.StepK": 1.5,
           "azr.CloudPass.Regroup": 1, "azr.CloudPass.TauFirst": 1, "azr.CloudPass.HighTab": 1, "azr.CloudPass.MidTight": 1, "azr.CloudPass.MidShare": 1, "azr.CloudPass.MidCache": 1, "azr.CloudPass.MidMap": 1, "azr.CloudRing.Keep": 1500, "azr.CloudHiRing": 12, "azr.CloudPass.Async": 1}
SAVE_OFF = {
    "azr.CloudPass.SkyPart": "01-02 剛寫好，毫秒還沒在 ROG 量；雲最慢 1% 到 4 以下、平均省 .2 以上才開，沒到就刪",
    "azr.CloudPass.LampSee": "ROG 01-02 空戰 7 次，LampOnly 開著再加它看不出多省；鏡頭飛進燈的範圍裡時才可能有用，那種格還沒量",
    "azr.CloudPass.CiJump": "ROG 01-02 量過沒省：平飛 −.13±.18、空戰 −.08±.16 毫秒（負＝變慢）",
    "azr.CloudPass.MidThin": "ROG 01-02 量過沒省：平飛 .07±.25、空戰 −.50±.35 毫秒",
    "azr.CloudPass.CiLite": "ROG 01-02 量過反而變慢：平飛 −.32±.16、空戰 −.35±.44 毫秒",
    "azr.CloudPass.Rest": "遠的雲變 1/16，導演定的是 1/8，要他看過並排片才可以開；ROG 單獨量少約 3.4% 遠雲細節",
    "azr.CloudPass.FaceTab": "並排差 1.50，是重拍誤差的三倍，當沒過（cloud_pass/README.md）",
    "azr.CloudPass.AirTable": "日落太陽兩旁出現直條紋，只省 .4 毫秒（cloud_pass/README.md）",
    "azr.CloudPass.ThinLight": "並排沒過：小塊最大差 2.2（cloud_pass/README.md）",
    "azr.CloudPass.Thin": "並排沒過：薄雲一層拉太長，修過的還沒判（cloud_pass/README.md）",
    "azr.CloudPass.SkyCoarse": "海面倒影、天空光的雲變粗，還沒比過",
    "azr.CloudPass.LightSwap": "只影響太陽、月亮換手那一格，還沒在遊戲裡看過換手",
    "azr.CloudPass.HideSea": "海材質那一半在合併時不見了，只開開關沒有用；最多省 .2 毫秒",
    "azr.CloudFxDirect": "專家還沒看過同格並排和 10 秒飛行",
    "azr.CloudRing.Slow": "ROG 01-02 量 6 對 0：整格 .00±.08，沒省；拉長時間總份量一樣",
    "azr.CloudRing.Calm": "少重畫幾次，連續飛的新舊畫面還沒看完，ROG 毫秒還沒量",
    "azr.CloudRing.Yield": "遠雲圈讓機身反光先做，平均不省，只壓最慢的格；ROG 還沒量",
    "azr.CloudRing.Async": "ROG 01-02 鎖 60 空戰各一趟：高空雲 12＋CloudPass.Async 1 之上再開它，不到 60 的秒數 100→121，看不出好處",
}
# 雲以外的省法（2027-01-02 逐條查過）：檔案、開關、應該是多少。新加的開關分不出是不是省法，所以只管列在這裡的；加了新省法要自己補進來
A = "ue/Source/AzrWeather/"
REST_ON = [(A + "Ground/AzrOceanActor.cpp", {"azr.OceanMesh": 3, "azr.OceanSkip": 2, "azr.OceanIsleTab": 1, "azr.OceanIsleCol": 1, "azr.OceanNight": 1, "azr.OceanFilter": 1, "azr.OceanWave": 1, "azr.OceanSkyTab": 1}),
           (PASS, {"azr.OceanRate": 2}), ("ue/Source/AzrWeatherShaders/Private/AzrShadowHalf.cpp", {"azr.ShadowHalf": 1}), ("ue/Config/DefaultEngine.ini", {"r.Lumen.AsyncCompute": 0, "Slate.MaxFontAtlasPagesBeforeFlush": 8}), ("ue/Source/AzrWeatherShaders/Private/AzrPlaneTone.cpp", {"azr.F14Tight": 1}),
           (A + "Ground/AzrIslandActor.cpp", {"azr.IsleGround": 4, "azr.IsleTreePaint": 1, "azr.IsleTreeMesh": 0}), (A + "Private/AzrIslandShadowMap.cpp", {"azr.IsleShadowMap": 1}), (A + "Private/AzrIsleCloudMap.cpp", {"azr.IsleCloudMap": 1}),
           (A + "Private/AzrF14.cpp", {"azr.F14EnvFaces": 1, "azr.F14EnvSave": 7, "azr.F14Rate": 1, "azr.SmallDrawPace": 1, "azr.F14EnvSplit": 7}), (A + "Private/AzrCloudShadowMap.cpp", {"azr.CloudShadowSec": 3.2}),
           ("ue/Source/AzureRequiem/Game/AzrJetPawn.cpp", {"azr.NoLumen": 1, "azr.GcFly": 600})]
REST_OFF = [(A + "Private/AzrF14.cpp", "azr.F14EnvPace", 0, "01-01 各飛一趟，差 .5 毫秒和誤差差不多大，分不出來；等 ROG 用每 3 秒交替重量"),
            (A + "Private/AzrIslandShadowMap.cpp", "azr.SunShadowNear", 0, "同上，等 ROG 用每 3 秒交替重量"),
            (A + "Private/AzrIslandShadowMap.cpp", "azr.PlaneOwnShadow", 0, "01-03 查圖：翼縫的細影子淺了一半多。導演 01-03 02:18 罵省時間把畫面改壞，補到一樣深、或他看過說可以才開"),
            ("ue/Source/AzureRequiem/Game/AzrJetPawn.cpp", "azr.NaniteOnePass", 0, "01-02 新寫的，雲端沒有 Nanite，等 ROG 並排和毫秒"),
            (A + "Private/AzrIslandShadowMap.cpp", "azr.NightShadowSkip", 0, "夜晚還沒並排過"),
            (A + "Ground/AzrOceanActor.cpp", "azr.OceanNoise", 0, "只在日落、夜晚省約 .26 毫秒，還沒並排過"),
            (A + "Private/AzrWeatherDirector.cpp", "azr.LightRate", 1, "2＝環境光也隔點算，毫秒還沒量"),
            ("ue/Config/DefaultEngine.ini", "r.SkyAtmosphere.AerialPerspectiveLUT.SampleCountMaxPerSlice", 2, ".5 雲端比過白天、黃昏看不出差，等 ROG 量毫秒")]
# 預設 0 但不是省法：核對用、測速用、拍圖用，或是總開關
SAVE_NOT = {"azr.Sweep", "azr.CloudPass.ListLog", "azr.CloudBeam.Off", "azr.CloudPass", "azr.CloudPass.SunFirst", "azr.CloudPass.NukeTest", "azr.CloudPass.ShowSky", "azr.CloudPass.LightOnly", "azr.CloudPass.ExactLight", "azr.CloudPass.Stats", "azr.CloudRing.SeaHaze", "azr.CloudRing.Only"}
RULE = lambda name: "R03" if "視角" in name else "R01" if "幾秒" in name else "R04"
CVARS = {m.group(0): v[3] for v in VALUES for m in [re.search(r"azr\.[A-Za-z.]+$", v[0])] if m}
CVARS.update(SAVE_ON)
for _, d in REST_ON: CVARS.update(d)

# 每條規則：(名稱, 出處, 怎麼驗, 在哪裡擋, 故意弄錯的例子, 狀態)。狀態四種：
#   擋得住＝在真的入口故意弄錯，看過它擋；能跑＝檢查會跑、抓得到，但還沒在真的那台電腦、真的入口看它擋一次；要人看＝機器判斷不了；只有寫＝沒有檢查
C, P = "commit、合併", "打包前"
RULES = {
    "R01": ("核爆煙 150 秒、推開的雲跟煙一起 150 秒補完", KEEP, "讀程式裡的數字", C + "、" + P, "煙改成 290 秒", "擋得住"),
    "R02": ("震波會把飛機掀飛，玩家也一樣", KNOCK, "看函式有沒有接好、有沒有加開關", C + "、" + P, "掀飛前面加「玩家就跳出」", "擋得住"),
    "R03": ("直向視角 62 度，和網頁版一樣", FOV, "讀程式、設定檔、錄影腳本", C + "、" + P, "錄影腳本寫 azr.ViewFov 30", "擋得住"),
    "R04": ("其他定案數值：橘光 3 倍、假雲、白天的顏色和海、拍照開關", ("各有原話，見 gate.py 的 VALUES", None), "讀程式裡的數字", C + "、" + P, "假雲關掉", "擋得住"),
    "R05": ("世界是平的，沒有地球曲率", ("地球曲率也她媽給我拿掉　不要只改一項而沒改到相關，你做錯一萬次了", "UpBaVtKosgwbGczsfoSY9k"), "flat_world_check.py", C + "、" + P, "海面加往下彎的公式", "擋得住"),
    "R06": ("近處雲不變淡；著色器不用不存在的函式", ("不用變淡!!!!!!!!", "USKyWfjbvV6Ar6bk1uezk5"), "shader_defuse_check.py", C + "、" + P, "呼叫沒有定義的函式", "擋得住"),
    "R07": ("素材、截圖、建置輸出不進 repo", ("我不是他媽的說只放原始碼嗎?", "GTbM3fEBDZ4YWM3hZwmL3t"), "tools/hooks/guard.sh 看副檔名和資料夾", "commit、push", "commit 一張截圖", "擋得住"),
    "R08": ("金鑰不進 repo", ("repo 是公開的", None), "找金鑰的樣子", "commit", "commit 一個權杖", "擋得住"),
    "R09": ("包裡有音效、13 首配樂、敵機、飛彈、F-14", SOUND, "讀打包好的 .pak、.utoc 目錄", "打包好、切片前", "包裡少一首配樂", "能跑"),
    "R10": ("包裡沒有夾帶測試設定、存檔", ("安裝包要是乾淨的預設", None), "同上", "打包好、切片前", "放一個 azr_settings.json", "能跑"),
    "R11": ("沒有材質編不過", ("編不過的材質在遊戲裡是灰格子", None), "讀打包紀錄", "上傳前", "紀錄裡有 Failed to compile", "能跑"),
    "R12": ("不准跳過檢查", ("檢查被跳過就等於沒有檢查", None), "看 git 指令", "直接從 repo 開的 Claude Code；雲端 thread 不讀這個", "git commit --no-verify", "能跑"),
    "R20": ("同一包要有「全新狀態開過、編完、飛一分鐘、正常離開」的機器紀錄，個數、時間、記憶體不超過上限", ("然後編譯了兩次，都在途中當掉退出", "2xAvCuDy5LCCJDp57iwq5z", "記憶體 20 GB、顯示記憶體 6 GB 是他定的，見 R22；其他做法是我們訂的"), "ROG 跑 release.py first，照清單內容的雜湊認包", "上線（r2_ue.py check --go）", "拿別包的紀錄、只飛 59 秒、飛行時漏編 2 次、名單少 3 個、整個遊戲吃到 21.2 GB", "能跑"),
    "R21": ("核爆閃光過後沒有整片死白", ("0.60.4 夜裡引爆整片死白還是上線了；幾秒、幾成是我們訂的", None), "ROG 跑 release.py nuke：白天、日落、夜裡連續存圖到火光退完，量死白面積", "上線（r2_ue.py check --go）", "夜裡 12 秒後全白、只交停格", "能跑"),
    "R22": ("每包量「能不能玩」：裝好和下載多大、第一次和第二次幾秒能飛、最慢的著色器、記憶體、顯示記憶體、每秒幾張；比上一包大或慢超過一成要說明", ("沒把它當成一個要給人玩的遊戲來做", "EpH9KkSxQmZCgphEb66g5e", "記憶體上限是他說的「這個遊戲占用到的ＤＲＡＭ不能超過 20GB」（…TwULzniu）、「顯存不能超過6GB」（…W3CdTn2A）；量哪幾項是協調者訂的，其他上限也是協調者訂的，著色器秒數和個數還沒定，要他看過"), "release.py first 開三次（全新、第二次、空戰加核爆換三個時刻），2560×1600 主螢幕量，取最高；上一包看線上的清單和紀錄", "上線（r2_ue.py check --go）", "沒量到、平飛 40 張、裝好 1.7 GB、開著 Chrome 量、比上一包慢兩成", "能跑"),
    "R23": ("包裡不可以有遊戲讀不到的檔案：舊雲、選不到的天空、去雜訊 AI、匯入外掛等", WASTE, "讀 .utoc 的檔案清單，對 gate.py 的 UNUSED 名單", "打包好、切片前", "包裡有 Skies/2、有舊雲貼圖、有 onnxruntime.dll、清單讀不出來、ini 開了的天空包裡沒有", "能跑"),
    "R24": ("掉幀沒量過或沒過，不可以說「修好」；沒過要協調者看過才上線", ("飛行中，時常會掉到10~16FPS，這個問題需要好好的去修正", "4yYdqe4FPBf5iszuxMs9Q6", "數字是我們訂的（Carmack 審查那組 12-30）"), "ROG 跑 release.py heat：2560×1600 平飛、空戰各 10 分鐘，判最後 5 分鐘（最慢 1%、每一秒、溫度、供電煞車）", "上線（r2_ue.py check --go）", "有一秒 29 張、煞車 3 次、只飛 5 分鐘、沒過卻寫修好", "寫好了，還沒在 ROG 跑過"),
    "R30": ("檢查工具不見、逾時、當掉、沒跑，一律算沒過", ("沒查完就不能算過", None), "每支檢查有時限；結束碼不是 0 就擋", "上面每一處", "把檢查工具刪掉、讓它卡住", "擋得住"),
    "R31": ("改檢查標準和改遊戲不准在同一個 commit", ("協調者 12-29 訂的", None), "看這次動到哪些檔", "commit、push", "上限和雲的程式一起 commit", "擋得住"),
    "R32": ("放寬標準要先給協調者看", ("協調者 12-29 訂的", None), "比對上限、規則數、放行名單，訊息要寫明。查不了是不是真的同意過", "commit、push", "上限調鬆卻寫「不變」", "擋得住"),
    "R33": ("在導演電腦上只准寫 D:\\Azure_Unreal", ("你再在我指定的資料夾以外亂放東西，我真的會宰你", "ET9ZA1EEjwNFY7R7CMdc5L"), "看腳本和程式裡的路徑。跑起來有沒有多，靠 only_here.py 前後各記一次", C + "、" + P, "輸出改到 C 槽使用者資料夾", "擋得住"),
    "R34": ("往 R2 傳檔之前先數整個帳號，超過 10 GB 不傳；只准經過 r2_room.py 傳", ("私人 R2 只有 10GB你以為無限空間嗎?", "TnR3Fc6xpektZDSw1RakKG", "照整個帳號算是我們訂的"), "掃腳本裡自己上傳的寫法；臨時打指令傳的擋不住，r2_room.py stamp 事後列得出來", C + "、" + P + "、上傳時", "腳本自己呼叫 wrangler 上傳、總量 43.7 GB 再傳 1 個位元組", "擋得住"),
    "R35": ("天空的雲圖和程式要成對：雲圖寫了低雲移高幾公尺，程式就要會讀", ("為啥講過了，又改過了的問題，可以再度出現?", None), "讀 Skies 的 VT_AzrVolS.uasset 有沒有 AzrSkyInfo，再看程式有沒有讀它", "打包前", "新雲圖配舊程式、雲圖沒寫移高幾公尺", "能跑"),
    "R36": ("改到雲、天空、海、光：導演認可的機位新舊相減，沒有他沒叫改的差別才准推整合分支", ("你總是能把做好的東西再改爛，然後再重來，這樣循環兩百次，又騙走不少token", "AduD5vrwSJ58BJb2JiGbKQ", "幾階算有差是我們訂的"), "tools/ue/look_gate.py：看 ue/docs/look_gate.json 記的是不是這一版", "推整合分支", "改了雲沒重拍就推", "擋得住"),
    "R37": ("導演這一包點名的每一項，要有沒參與的人看過這一包程式拍的停格、說「過」，才上線", ("到底要怎樣才能把寫下來的東西好好的去進行", "2qQRpWnXaeXrsA8RGZcUhV", "看圖紀錄的做法是協調者 2027-01-01 訂的，0.61.3 起"), "tools/ue/pc/seen.py：點名的項目、停格、誰做的、誰看的、結論；包的程式版本從包裡的 版本.txt 讀", "上線（r2_ue.py check --go）", "少一項、缺圖、舊版的圖、自己看自己做的、有一項退回", "能跑"),
    "R38": ("省法（雲、海、島、影子、飛機、薄霧）：量過有省、畫面看不出差的要開著；做好卻關著的每一項都要寫理由", TRUST, "讀各檔的開關預設值；雲的新開關預設 0 又沒寫理由就擋，雲以外只管列在 REST_ON、REST_OFF 的；關著的每次打包都列出來", C + "、" + P, "把 LampOnly 改回 0；加一個預設 0、沒寫理由的開關", "擋得住"),
    "R90": ("好不好看、像不像他的照片影片、有沒有震撼力", ("機器判斷不了", None), "另一個人看連續錄影", "沒有自動擋", "", "要人看"),
    "R91": ("有沒有聽懂他的意思、自作主張、漏掉他交代的", ("機器判斷不了", None), "協調者逐條對原話", "沒有自動擋", "", "要人看"),
    "R92": ("錄影不准臨時關掉東西；影片至少 10 秒、傳 Drive", ("還沒寫成檢查", None), "靠記得", "沒有自動擋", "", "只有寫"),
}
SEEN = set()
def table():
    q = lambda s: ("導演「%s」（…%s）" % (s[0], s[1][-6:]) if s[1] else "我們訂的：" + s[0]) + ("。" + s[2] if len(s) > 2 else "")
    return "\n".join(["| 編號 | 規則 | 出處 | 怎麼驗 | 在哪裡擋 | 故意弄錯試過 | 狀態 |", "|---|---|---|---|---|---|---|"] + ["| %s | %s | %s | %s | %s | %s | %s |" % (k, v[0], q(v[1]), v[2], v[3], v[4] or "無", v[5]) for k, v in RULES.items()])

class Bad(list):
    def add(self, rule, where, what, said, fix):
        assert rule in RULES, "沒有這條規則：" + rule
        SEEN.add(rule)
        q = "導演「%s」（%s%s）" % (said[0], MSG, said[1]) if said[1] else "我們訂的：" + said[0]
        if len(said) > 2: q += "。" + said[2]
        self.append("✗ %s %s\n    哪裡：%s\n    依據：%s\n    怎麼改：%s" % (rule, what, where, q, fix))

def strip(t):
    """拿掉註解（字串留著），換行保留才算得出第幾行"""
    return re.sub(r'"(?:\\.|[^"\\\n])*"|//[^\n]*|/\*.*?\*/', lambda m: m.group(0) if m.group(0)[0] == '"' else "\n" * m.group(0).count("\n"), t, flags=re.S)
def body(t, head):
    """從函式開頭到對應的右大括號，去掉空白"""
    i = t.find(head); j = t.find("{", i); n = 0
    for k in range(j, len(t)) if i >= 0 and j >= 0 else ():
        n += (t[k] == "{") - (t[k] == "}")
        if not n: return re.sub(r"\s+", "", t[j:k + 1])
    return ""

def values(read, bad):
    for name, path, pat, want, said in VALUES:
        t = strip(read(path)); m = list(re.finditer(pat, t)); fix = "改回 %g。導演真的改了主意，才改 tools/ue/gate.py 的 VALUES，並換上他的新原話和訊息編號" % want
        if len(m) != 1: bad.add(RULE(name), path, "%s：應該剛好一處，找到 %d 處" % (name, len(m)), said, "照原樣放回去；只是搬家或改名，就更新 tools/ue/gate.py 裡找它的寫法"); continue
        if abs(float(m[0].group(1)) - want) > 1e-6: bad.add(RULE(name), "%s:%d" % (path, t.count("\n", 0, m[0].start()) + 1), "%s 現在是 %s，定案是 %g" % (name, m[0].group(1), want), said, fix)

def saves(read, bad):
    got = {m.group(1): float(m.group(2)) for m in re.finditer(r'TAutoConsoleVariable<\w+>\s+\w+\(TEXT\("([^"]+)"\),\s*(-?[\d.]+)f?', strip(read(PASS)))}
    for n, want in SAVE_ON.items():
        if n not in got: bad.add("R38", PASS, "找不到省法開關 " + n, TRUST, "照原樣放回去；改名或刪掉就更新 gate.py 的 SAVE_ON")
        elif abs(got[n] - want) > 1e-6: bad.add("R38", PASS, "省法 %s 現在是 %g，應該是 %g" % (n, got[n], want), TRUST, "改回 %g；真的要關，從 SAVE_ON 搬到 SAVE_OFF 並寫理由" % want)
    for n, v in got.items():
        if v == 0 and n not in SAVE_ON and n not in SAVE_NOT and not SAVE_OFF.get(n, "").strip(): bad.add("R38", PASS, "開關 %s 預設是關的，沒寫理由" % n, TRUST, "是省法就寫進 gate.py 的 SAVE_OFF 並寫為什麼關；不是省法就加進 SAVE_NOT")
    def now(path, n):
        m = re.search(r'TEXT\("%s"\),\s*(-?[\d.]+)' % re.escape(n), strip(read(path))) if path.endswith(".cpp") else re.search(r"(?m)^%s=(-?[\d.]+)" % re.escape(n), read(path)); return float(m.group(1)) if m else None
    for path, want in REST_ON:
        for n, w in want.items():
            v = now(path, n)
            if v is None: bad.add("R38", path, "找不到省法開關 " + n, TRUST, "照原樣放回去；改名、搬家或刪掉就更新 gate.py 的 REST_ON")
            elif abs(v - w) > 1e-6: bad.add("R38", path, "省法 %s 現在是 %g，應該是 %g" % (n, v, w), TRUST, "改回 %g；真的要關，從 REST_ON 搬到 REST_OFF 並寫理由" % w)
    for path, n, _, _ in REST_OFF:
        if now(path, n) is None: bad.add("R38", path, "找不到省法開關 " + n, TRUST, "改名、搬家或刪掉就更新 gate.py 的 REST_OFF")
    return ["%s：%s" % (n, w) for n, w in SAVE_OFF.items() if got.get(n) == 0] + ["%s：%s" % (n, w) for path, n, v, w in REST_OFF if now(path, n) == v]

def knock(read, bad):
    fix = "放回去，不准加開關、不准為了錄影關掉。對照 git 裡上一版的同一段"
    s, c, j = strip(read(SIM)), strip(read(COMBAT)), re.sub(r"\s+", "", strip(read(JET)))
    wave, hit, push = body(s, "void Sim::updateNukeWaves("), body(s, "void Sim::blastKnock("), body(c, "void FAzrCombat::Knock(")
    for ok, where, what in [
        ("if(!nukeFreeze(*ac))blastKnock(*ac,w.p,d);" in wave, SIM, "震波掃到飛機時沒有叫 blastKnock"),
        ("isPlayer" not in hit and "isPlayer" not in wave, SIM, "掀飛把玩家另外挑出來，玩家可能不會被掀"),
        ("ac.blastDrift.addScaledVector(n,3*dv);" in hit and "ac.tumble.addScaledVector(t,3);" in hit, SIM, "推走或翻滾的力道被改掉"),
        (push.startswith("{if(!Sim)return;") and push.count("return") == 1 and "Air.pos=azr::V3(Air.pos.x+V.x*Dt" in push and "Sim::Spin(S,Me.tumble,Dt)" in push, COMBAT, "FAzrCombat::Knock 沒有把推走、翻滾套到玩家的飛機"),
        ("Combat.Knock(Air,SimStep,false);" in j and "Combat.Knock(Air,SimStep,true);" in j, JET, "每一步飛行前後沒有各叫一次 Combat.Knock"),
    ]:
        if not ok: bad.add("R02", where, "核爆震波不會把飛機掀飛：" + what, KNOCK, fix)

# 只准這幾個雲端工具、這幾個開關、這個值：不進遊戲包。同一個檔蓋掉別的，或別的檔蓋掉這幾個，照樣擋
CLOUD_OK = {("tools/ue/cloud_linux/draw.sh", "azr.IsleGround", 0), ("tools/ue/cloud_linux/draw.sh", "azr.IsleShadowMap", 0),      # 雲端軟體算圖太慢，拍圖時不畫島的細節
            ("tools/ue/cloud_linux/fast.sh", "azr.IsleShadowMap", 0),      # 不畫畫面的整關快轉，不關會漏記憶體
            ("tools/ue/island_perf/make_tree_shots.py", "azr.IsleTreePaint", 0)}      # 三種樹的對照拍照單，說明文字裡寫的
def overrides(files, read, bad):
    """設定檔、錄影和拍圖的腳本，不可以偷偷蓋掉定案的數值"""
    names = "|".join(re.escape(n) for n in sorted(CVARS, key=len, reverse=True) if n not in ("azr.Nuke.Rate", "azr.Nuke.HoldSec")); pat = re.compile(r"\b(%s)\s*[= ]\s*(-?[\d.]+)|-AzrTestFov=([\d.]+)" % names)
    for p in files:
        cfg = p.startswith("ue/Config/"); tool = p.startswith("tools/ue/") and p != "tools/ue/gate.py" and "/perf_sets/" not in p      # perf_sets 只拿來比時間，會故意一項一項關
        if not (cfg and p.endswith(".ini") or tool and p.endswith((".sh", ".ps1", ".py", ".json", ".txt"))): continue
        for i, l in enumerate(read(p).split("\n"), 1):
            if l.lstrip().startswith((";", "#")): continue
            for m in pat.finditer(l):
                n, v, want = m.group(1) or "-AzrTestFov", float((m.group(2) or m.group(3)).rstrip(".")), CVARS.get(m.group(1), 30)
                if v != want and (p, n, v) not in CLOUD_OK: said = next((x[4] for x in VALUES if x[0].endswith(n)), TRUST if n in SAVE_ON or any(n in d for _, d in REST_ON) else FOV); bad.add("R38" if said is TRUST else "R03" if said is FOV else "R04", "%s:%d" % (p, i), "%s 被蓋成 %g，定案是 %g" % (n, v, want), said, "拿掉這一段，用遊戲預設的數值")

# 只准這幾個地方出現在腳本裡。D:\Azure_Requiem（網頁版素材）、Dropbox、Program Files、Epic Games、Windows 只讀不寫；C:\AceHighlander 是玩家安裝的預設位置（導演 12-16 訂的）
HERE_OK = re.compile(r"(?i)^(d:/(azure_unreal|github/azurerequiem|azure_requiem|dropbox|x)\b|c:/(program files|windows|users/[^/]+/epic games|users/jami/appdata/roaming/python|acehighlander)\b)")
def outside(files, read, bad):
    for p in files:
        if not (p.startswith(("tools/", "ue/Source/", "ue/Scripts/")) and p.endswith((".py", ".ps1", ".mjs", ".cjs", ".js", ".ts", ".sh", ".bat", ".h", ".cpp", ".cs"))) or p in ("tools/ue/gate.py", "tools/ue/pc/only_here.py"): continue
        for i, l in enumerate(read(p).split("\n"), 1):
            for m in re.finditer(r"(?<![A-Za-z0-9_])[CDcd]:(?:\\{1,2}|/)[A-Za-z_][^\"'`,;|<>()\n]*", l):
                if not HERE_OK.match(re.sub(r"\\+", "/", m.group(0))): bad.add("R33", "%s:%d" % (p, i), "路徑在指定的資料夾外：" + m.group(0)[:60], RULES["R33"][1], "改到 D:\\Azure_Unreal\\_work；暫存用 D:\\Azure_Unreal\\_work\\tmp")

UPLOAD = re.compile(r"""(?i)\br2["',\s]+object["',\s]+put\b|cloudflarestorage|\bboto3\b|\bS3Client\b|\brclone\s+(copy|sync|move)|\baws\s+s3\b|\benv\.\w+\.(put|createMultipartUpload)\(""")
def direct(files, read, bad):
    """自己往 R2 傳、沒有先算總量的寫法"""
    for p in files:
        if not p.endswith((".py", ".ps1", ".mjs", ".cjs", ".js", ".ts", ".sh", ".bat", ".cs", ".json", ".yml", ".yaml")) or p in ("tools/ue/gate.py", "tools/ue/pc/r2_room.py"): continue
        t = read(p); hit = [(i, l) for i, l in enumerate(t.split("\n"), 1) if UPLOAD.search(l)]
        if not hit and re.search(r"/r2/buckets", t): hit = [(i, l) for i, l in enumerate(t.split("\n"), 1) if re.search(r"""["']PUT["']|-X\s*PUT|-T\s|--upload-file""", l)]      # 直接呼叫 API
        for i, l in hit: bad.add("R34", "%s:%d" % (p, i), "自己往 R2 傳檔，沒有先算總量：" + l.strip()[:80], RULES["R34"][1], "改用 tools/ue/pc/r2_room.py：r = Room(wrangler)；r.need([(\"bucket/路徑\", 大小)])；r.put(…)")

SECRET = re.compile(r"SecurityToken\s*=\s*\S{8,}|\bgh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|\bAKIA[A-Z0-9]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-ant-[\w-]{20,}")
def secrets(files, read, bad):
    for p in files:
        for i, l in enumerate(read(p).split("\n"), 1):
            if SECRET.search(l): bad.add("R08", "%s:%d" % (p, i), "有金鑰或權杖（內容不印出來）", OURS("repo 是公開的，金鑰不准 commit"), "拿掉那一行。DefaultEngine.ini 是 Unreal 自己加的：git checkout ue/Config/DefaultEngine.ini")

def index_of(pak):
    """只讀 .pak 結尾的目錄（檔名是明文），不用讀整包"""
    with open(pak, "rb") as f:
        size = f.seek(0, 2); f.seek(max(0, size - 400)); tail = f.read(); i = tail.rfind(struct.pack("<I", 0x5A6F12E1))
        if i < 0: return b""
        at, n = struct.unpack("<QQ", tail[i + 8:i + 24]); f.seek(at); return f.read(size - at)
# 遊戲讀不到的檔案，進了包就擋。出處：共用資料夾 Azure_Requiem/遊戲大小_1229/大小清單_0.60.5.md（列帳那組讀程式和材質引用查的）。要加、要拿掉先跟他們對
UNUSED = (
    (r"/(T_AzrSkyKitB|T_AzrKitHigh|T_AzrKitThunder|T_AzrSkyLow|T_AzrSkyHigh|T_AzrRealCirrus|T_AzrSoftMap[45]|T_AzrSoftLow|T_AzrFogGround|VT_AzrRealCumSim|VT_AzrRealVol)\.uasset$", "舊雲的貼圖，畫面用不到"),
    (r"/(M_AzrCloudKit(Deck|Sea)|M_AzrFarPano|M_AzrSunVis|M_AzrCloudReal|M_AzrCloudVol)\.uasset$", "舊雲的材質，畫面用不到"),      # M_AzrCloudVolVis 不在內：海面看太陽被雲擋住幾成還在用（AzrOceanActor.cpp）
    (r"/SM_AzrGroveVox[^/]*\.uasset$", "樹的另一種替身，預設不用"),
    (r"/NNEDenoiser/|/NNERuntimeORT/|/(onnxruntime|DirectML)\.dll$", "引擎的去雜訊 AI，我們沒開"),
    (r"/Plugins/[^:]*Interchange", "匯入模型用的外掛，只有編輯器要"),
    (r"/d3d12SDKLayers\.dll$", "除錯用"),
)
def listing(toc):
    """.utoc 裡的檔案清單（引擎 IoStore.h、IoDirectoryIndex.h 的格式）。讀不出來就丟錯，不當作沒有"""
    if toc[:16] != b"-==--==--==--==-": raise ValueError("不是 .utoc")
    head, n, blocks, bsize, methods, mlen, _, size = struct.unpack_from("<8I", toc, 20); flags = toc[80]; seeds, = struct.unpack_from("<I", toc, 84); loose, = struct.unpack_from("<I", toc, 96)
    if not size: return []
    if flags & 2: raise ValueError("清單有加密")
    at = head + n * 22 + seeds * 4 + loose * 4 + blocks * bsize + methods * mlen
    if flags & 4: k, = struct.unpack_from("<I", toc, at); at += 4 + k * 2 + blocks * 20
    end = at + size
    def text():
        nonlocal at
        k, = struct.unpack_from("<i", toc, at); at += 4; b = toc[at:at + (k if k >= 0 else -k * 2)]; at += len(b); return (b.decode("utf-8") if k >= 0 else b.decode("utf-16-le")).rstrip("\0")
    def table(w):
        nonlocal at
        k, = struct.unpack_from("<I", toc, at); at += 4; out = [struct.unpack_from("<%dI" % w, toc, at + i * w * 4) for i in range(k)]; at += k * w * 4; return out
    mount = text(); dirs, files = table(4), table(3); k, = struct.unpack_from("<I", toc, at); at += 4; names = [text() for _ in range(k)]; none = 0xFFFFFFFF; out = []
    if at != end: raise ValueError("清單長度對不上")
    todo = [(0, mount.rstrip("/"))] if dirs else []
    while todo:
        i, p = todo.pop(); f, c = dirs[i][3], dirs[i][1]
        while f != none: out.append(p + "/" + names[files[f][0]]); f = files[f][1]
        while c != none: todo.append((c, p + "/" + names[dirs[c][0]])); c = dirs[c][2]
    if len(out) != len(files): raise ValueError("清單只讀到 %d／%d 個檔" % (len(out), len(files)))
    return out
# 准進安裝檔的天空。這裡准了還不夠，DefaultGame.ini 有列才算開；沒列的進了包就擋，列了包裡卻沒有也擋（遊戲載不到會照舊用別的天空，只寫一行記錄，玩的人看不出來）
SKIES = {1: "白天晴天", 3: "第二關雷雨", 4: "17:50 日落"}      # 3、4 協調者 12-31 先准，收進整合版才列進 DefaultGame.ini
SKY_FIX = "天空進整合版要一起改：ue/Config/DefaultGame.ini 加 +DirectoriesToAlwaysCook=(Path=\"/Game/AzrWeather/Skies/N\")，ROG 的 Content 要有那份素材，再重新打包。沒要用的就從包裡和 ini 拿掉；SKIES 沒有的那份先問協調者"
def skies(ini, inside, bad):
    """ini 列的、准進包的、包裡真的有的，三邊要一樣"""
    want = {int(x) for x in re.findall(r'(?m)^\+DirectoriesToAlwaysCook=\(Path="/Game/AzrWeather/Skies/(\d+)"\)', ini)}; have = {}
    for p in inside:
        m = re.search(r"/AzrWeather/Skies/([^/]+)/([^/]+)$", "/" + p)
        if m: have.setdefault(m.group(1), set()).add(m.group(2))
    for n in sorted(want - set(SKIES)): bad.add("R23", "DefaultGame.ini Skies/%d" % n, "這份天空沒有准進安裝檔", WASTE, SKY_FIX)
    for n in sorted(set(have) - {str(x) for x in want & set(SKIES)}): bad.add("R23", "Skies/%s（共 %d 個）" % (n, len(have[n])), "包裡有選不到的天空", WASTE, SKY_FIX)
    for n in sorted(want & set(SKIES)):
        if "VT_AzrVolS.uasset" not in have.get(str(n), ()): bad.add("R23", "Skies/%d（%s）" % (n, SKIES[n]), "DefaultGame.ini 列了，包裡卻沒有它的雲圖，進遊戲會默默換成別的天空", OURS("沒有的天空要擋下報錯，不准默默換（協調者 12-31）"), SKY_FIX)
def unused(paths):
    """回 {為什麼用不到: [檔…]}"""
    out = {}
    for p in paths:
        for rx, why in UNUSED:
            if re.search(rx, "/" + p): out.setdefault(why, []).append(p); break
    return out
# 17:50、17:58 那兩片日落要讀的。起飛程式選得到那兩片才准進包；選得到卻少一個，遊戲會默默換成別的天空，也擋
KIT = ("T_AzrSkyKit", "VT_AzrRealShape", "VT_AzrRealDetail", "M_AzrCloudKit")
def kit(mode, inside, bad):
    have = {m.group(1) for m in (re.search(r"/(%s)\.uasset$" % "|".join(KIT), "/" + p) for p in inside) if m}
    pick = re.search(r"(?m)^[^/\n]*ChooseSky\([^;\n]*kKitSky\b[^;\n]*kKitSky8\)", mode)
    if pick:
        for n in KIT:
            if n not in have: bad.add("R23", n, "日落（第 4、5 份天空）要讀它，包裡卻沒有", OURS("沒有的天空要擋下報錯，不准默默換（協調者 12-31）"), "ROG 先解 Content_日落09_1231.tar、跑 ue/Scripts/build_kit09.py，再重新打包")
    else:
        for n in sorted(have - {"VT_AzrRealShape"}): bad.add("R23", n, "包裡有用不到的檔案：起飛程式選不到那兩片日落", WASTE, "收進日落的程式，或把這幾個素材從包裡拿掉")
def leaf(n): return struct.pack("<I", len(n)) + n.encode()      # 目錄裡的檔名：前面 4 個位元組是長度，後面沒有 0（照 0.60.3 真的包看的）
def package(d, bad, ini=None, mode=None):
    names = [os.path.relpath(os.path.join(a, x), d).replace(os.sep, "/") for a, _, b in os.walk(d) for x in b]; paks = [n for n in names if n.endswith(".pak")]; tocs = [n for n in names if n.endswith(".utoc")]
    pak = b"".join(index_of(os.path.join(d, p)) for p in paks); toc = b"".join(open(os.path.join(d, p), "rb").read() for p in tocs)
    if not pak or not toc: bad.add("R09", d, "讀不到包裡的目錄（.pak %d 個、.utoc %d 個）" % (len(paks), len(tocs)), OURS("讀不到就不能說檢查過"), "確認給的是打包出來、裡面有 AzureRequiem.exe 的 Windows 資料夾"); return
    fix = "查 DefaultGame.ini 的 DirectoriesToAlwaysCook／StageAsUFS 和 Content\\AzrWeather\\%s 有沒有檔，補好重新打包"
    songs = [i for i in range(1, 14) if leaf("%02d.ogg" % i) not in pak]
    if songs or b"/AzrWeather/Music/\0" not in pak: bad.add("R09", d, "包裡少了配樂：" + "、".join("%02d.ogg" % i for i in songs or range(1, 14)), SOUND, fix % "Music")
    if leaf("f14_snd.bin") not in pak: bad.add("R09", d, "包裡沒有音效檔 f14_snd.bin，整個遊戲會沒聲音", SOUND, fix % "Sound")
    for n, what in (("Planes", "敵機"), ("Arms", "飛彈和標靶"), ("F14", "F-14")):
        if not re.search(rb"(?<![\w/])" + n.encode() + rb"\0", toc): bad.add("R09", d, "包裡沒有 %s（%s 資料夾）" % (what, n), SOUND, fix % n)
    try: inside = [x for p in tocs for x in listing(open(os.path.join(d, p), "rb").read())]
    except (ValueError, IndexError, struct.error) as e: inside = []; bad.add("R23", d, "讀不出包裡的檔案清單：%s" % e, OURS("讀不到就不能說檢查過"), "確認 .utoc 沒壞；引擎換版本的話照 IoStore.h 改 gate.py 的 listing")
    if inside: skies(disk(ROOT)("ue/Config/DefaultGame.ini") if ini is None else ini, inside, bad); kit(disk(ROOT)("ue/Source/AzrWeather/Private/AzrWeatherGameMode.cpp") if mode is None else mode, inside, bad)
    for why, xs in unused(inside + names).items(): bad.add("R23", "%s（共 %d 個）" % (xs[0], len(xs)), "包裡有用不到的檔案：" + why, WASTE, "從 DefaultGame.ini 的 DirectoriesToAlwaysCook 拿掉、加進 DirectoriesToNeverCook，或在 .uproject 關掉外掛，重新打包")
    left = [n for n in names if re.search(r"azr_settings\.json$|(^|/)Saved/|(^|/)起飛設定\.json$|_autolook[^/]*\.json$", n)] + (["pak 裡的 azr_settings.json"] if leaf("azr_settings.json") in pak else [])
    if left: bad.add("R10", "、".join(left[:5]), "包裡夾帶了我們測試用的設定或存檔，玩家一開就是我們調過的樣子", OURS("安裝包要是乾淨的預設"), "從打包來源刪掉這些檔（ue\\Saved 不可以進包），重新打包")

BROKEN_OK = ("M_AzrIslandReal_NoNear",)      # 從 0.60.2 起就編不過、只有 azr.IsleGround 2 才用到（預設 4）
OLD_SKY = 14134499      # 0.60.x 一直在用的晴天 VT_AzrVolS（ROG），匯入時還沒有 AzrSkyInfo，低雲沒移高
def sky(content, read, bad):
    """雲圖移高、程式沒跟著移（或反過來），海平線那圈雲和核爆推雲的高度就錯"""
    said = OURS("雲圖和程式只換一樣，海平線會畫錯"); fs = glob.glob(os.path.join(glob.escape(content), "Skies", "*", "VT_AzrVolS.uasset"))
    if not fs: bad.add("R35", content, "找不到 Skies 裡的雲圖", said, "確認給的是 Content\\AzrWeather"); return
    code = "UPROPERTY" in read("ue/Source/AzrWeather/Public/AzrSkyInfo.h") and re.search(r"(?m)^[^/\n]*LowCloudUpM = Info \? Info->LowUpM : 0\.0;", read(DIRECTOR)) and re.search(r"(?m)^\s*In\.LookUp = float\(LowCloudUpM\);", read(DIRECTOR))
    if not code: bad.add("R35", DIRECTOR, "程式不會讀雲圖寫的移高公尺數", said, "併進有 AzrSkyInfo.h 的那一版")
    for f in fs:
        if b"AzrSkyInfo" not in open(f, "rb").read() and os.path.getsize(f) != OLD_SKY: bad.add("R35", f, "雲圖沒寫低雲移高幾公尺，也不是原本那份", said, "用現在的 build_sky_set.py 重新匯入 S（資料夾要有 sky_up.txt）")

def log(path, bad):
    t = open(path, encoding="utf-8", errors="replace").read()
    if not t.strip(): bad.add("R11", path, "打包紀錄是空的", OURS("沒有紀錄就不能說著色器編過"), "重新打包"); return
    for l in sorted({x.strip()[:300] for x in t.splitlines() if "Failed to compile" in x and not any(b in x for b in BROKEN_OK)})[:10]: bad.add("R11", path, l, OURS("著色器真的編過才准交；編不過的材質在遊戲裡是灰格子"), "把同一段紀錄裡 error 那幾行修好，重新 cook、打包")

def git(*a, cwd=ROOT): return subprocess.run(["git", "-c", "core.quotepath=off", *a], cwd=cwd, capture_output=True, check=True, timeout=60).stdout
def disk(root):
    def read(p):
        try: return open(os.path.join(root, p), encoding="utf-8", errors="replace").read()
        except OSError: return ""
    return read
def index(p):
    r = subprocess.run(["git", "show", ":" + p], cwd=ROOT, capture_output=True); return r.stdout.decode("utf-8", "replace") if r.returncode == 0 else ""
def child(p, name, secs, bad):
    """等一支檢查跑完。逾時算沒過，不會當作過"""
    try: return p.communicate(timeout=secs)[0].decode("utf-8", "replace"), p.returncode
    except subprocess.TimeoutExpired: p.kill(); p.communicate(); bad.add("R30", name, "%d 秒還沒查完" % secs, OURS("沒查完就不能算過"), "單獨跑一次看卡在哪；不要拿掉這項檢查"); return "", 0
def older(bad, here=None, secs=60):
    """本來就有的兩支檢查，一起跑"""
    here = here or os.path.join(ROOT, "tools/ue")
    jobs = [(r, n, said, fix, subprocess.Popen([sys.executable, "-X", "utf8", "-I", os.path.join(here, n)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)) for r, n, said, fix in (
        ("R06", "shader_defuse_check.py", ("不用變淡!!!!!!!!", "USKyWfjbvV6Ar6bk1uezk5", "指近處雲變淡那幾個刪掉的函式不准回來；函式先定義再用是我們訂的"), "照上面列的檔名和行數改：先用後定義就把函式搬到前面，用到刪掉的函式就刪那一行"),
        ("R05", "flat_world_check.py", ("地球曲率也她媽給我拿掉　不要只改一項而沒改到相關，你做錯一萬次了", "UpBaVtKosgwbGczsfoSY9k"), "把往下彎的公式拿掉，遠處一律平的，見 ue/docs/flat-world.md"))]
    for r, n, said, fix, p in jobs:
        out, code = child(p, "tools/ue/" + n, secs, bad)
        if not os.path.exists(os.path.join(here, n)): bad.add("R30", "tools/ue/" + n, "檢查工具不見了", OURS("沒有檢查就不能算過"), "git checkout HEAD tools/ue/" + n)
        elif code: bad.add(r, "tools/ue/" + n, "\n    ".join([n + " 沒過"] + [l for l in out.splitlines() if "通過：" not in l or "不通過" in l][-12:]), said, fix)

def source(root):
    bad = Bad(); read = disk(root); files = git("ls-files", "ue/Config", "tools/ue").decode().split("\n"); values(read, bad); off = saves(read, bad); knock(read, bad); overrides(files, read, bad); print("做好但關著的省法 %d 項（R38）：" % len(off) + "".join("\n  " + x for x in off)); outside(git("ls-files", "tools", "ue/Source", "ue/Scripts").decode().split("\n"), read, bad); direct(git("ls-files", "tools", "worker", "desktop", "ue/Scripts", ".github", "*.mjs", "*.sh", "*.ps1").decode().split("\n"), read, bad)
    if os.path.samefile(root, ROOT): older(bad)
    return bad
CRIT = re.compile(r"^(tools/ue/(gate|look_gate|flat_world_check|shader_defuse_check)\.py|tools/ue/pc/(first_run\.py|seen\.py|White\.cs|r2_ue\.py|r2_room\.py|release\.py|package_jet\.ps1)|tools/hooks/.*|\.claude/settings\.json)$")
GAME = re.compile(r"^ue/(Source|Shaders|Config|Scripts|Content)/|^ue/[^/]*\.uproject$")
def mixed(files, bad, where="這次 commit"):
    """改檢查標準和改遊戲放在一起，就可能是為了讓自己過而改標準"""
    c, g = [f for f in files if CRIT.match(f)], [f for f in files if GAME.match(f)]
    if c and g: bad.add("R31", where, "同時改了檢查標準（%s）和遊戲（%s）" % ("、".join(c[:3]), "、".join(g[:3])), OURS("誰改檢查標準，不能在同一次順便改遊戲（協調者 12-29 訂的）"), "分成兩個 commit：git restore --staged 其中一邊，先 commit 標準，再 commit 遊戲")
UP, DOWN = ("shaders_most", "compile_sec", "install_mb", "download_mb", "first_sec", "second_sec", "slowest_sec", "frame_p99_ms", "peak_commit_mb", "vram_mb", "first_p99_ms", "heat_p99_ms", "heat_under45", "heat_brakes", "heat_temp", "white_after_sec", "white_most", "nuke_gap_sec"), ("fly_sec", "nuke_until_sec", "fps", "heat_fly_sec", "heat_last_sec", "heat_sec_fps")
def looser(old, new):
    """old、new：讀檔的函式。機器看得出來的放寬：上限調鬆、規則少一條、多放行一個檔"""
    f, out = "tools/ue/pc/first_run.py", []; get = lambda t: dict(re.findall(r'^    "(\w+)":\s*(None|[\d.]+),', t, re.M)); a, b = get(old(f)), get(new(f))
    for k in UP + DOWN:
        x, y = a.get(k), b.get(k)
        if x is None or x == y or y == "None": continue
        if y is None: out.append(k + " 不見了")
        elif x == "None" or (float(y) > float(x)) == (k in UP): out.append("%s 從 %s 改成 %s" % (k, x.replace("None", "還沒訂"), y))
    ids = lambda t: set(re.findall(r'^    "(R\d\d)": \(', t, re.M)); lines = lambda t: {l.strip() for l in t.split("\n") if l.strip() and l[0] != "#"}
    return out + ["少了規則 " + r for r in sorted(ids(old("tools/ue/gate.py")) - ids(new("tools/ue/gate.py")))] + ["多放行 " + l for l in sorted(lines(new("tools/hooks/allow.txt")) - lines(old("tools/hooks/allow.txt")))]
def message(text, files, loose, bad, where="commit 訊息"):
    if not any(CRIT.match(f) for f in files): return
    m = re.search(r"^檢查標準[：:]\s*(收緊|不變|放寬)", text, re.M); fix = "訊息加一行「檢查標準：收緊」「檢查標準：不變」或「檢查標準：放寬」；放寬再加一行「協調者：」寫他同意的原話"; said = OURS("放寬要先拿給協調者看（協調者 12-29 訂的）")
    if not m: bad.add("R32", where, "改到檢查標準，沒寫是收緊、不變還是放寬" + ("（機器看到放寬：%s）" % "、".join(loose) if loose else ""), said, fix)
    elif loose and m.group(1) != "放寬": bad.add("R32", where, "寫「%s」，但其實放寬了：%s" % (m.group(1), "、".join(loose)), said, fix)
    elif m.group(1) == "放寬" and not re.search(r"^協調者[：:]\s*\S{2,}", text, re.M): bad.add("R32", where, "放寬檢查標準，沒寫協調者同意的原話", said, fix)
def at(rev):
    def read(p): r = subprocess.run(["git", "show", rev + ":" + p], cwd=ROOT, capture_output=True, timeout=60); return r.stdout.decode("utf-8", "replace") if r.returncode == 0 else ""
    return read
def merging(): return subprocess.run(["git", "rev-parse", "-q", "--verify", "MERGE_HEAD"], cwd=ROOT, capture_output=True, timeout=60).returncode == 0
def changed(): return [f for f in git("diff", "--cached", "--name-only", "--no-renames").decode().split("\n") if f]
WHOLE = ("refs/heads/claude/project-thread-vtjtcp", "refs/heads/main")      # 整合分支才擋；各組自己的分支照推，併進來時才拍
def real_disk(f): return open(os.path.join(ROOT, f), encoding="utf-8").read()
def same(rev, bad, dirty=None):
    """檢查用的是硬碟上的檔，要和推上去的那份一樣。12-31：名單改到一半、還沒 commit，就把本來會擋的一筆放過去了"""
    f = git("diff", "--name-only", rev, "--", "tools/ue/look_gate.py", "tools/ue/gate.py").decode().split() if dirty is None else dirty
    if f: bad.add("R36", "commit " + rev[:8], "檢查工具在硬碟上改過，和要推的不一樣：" + "、".join(f), RULES["R36"][1], "先把檢查工具單獨 commit（或還原），再推")
def looked(rev, bad, was=None):
    """雲、天空、海、光和上一次比過的不一樣，就要重拍。「哪些檔要算」只讀 commit 裡的：用遠端現在那份（改之前的）判，沒有才用要推的那份；所以改名單要自己先推一次"""
    f = "tools/ue/look_gate.py"; code = (at(was)(f) if was else "") or at(rev)(f) or real_disk(f)
    r = subprocess.run([sys.executable, "-X", "utf8", "-I", "-c", "import sys; sys.argv = sys.argv[1:]; exec(compile(sys.stdin.buffer.read().decode('utf-8'), sys.argv[0], 'exec'), {'__file__': sys.argv[0], '__name__': '__main__'})", os.path.join(ROOT, f), "check", rev] + ([was] if was else []), cwd=ROOT, input=code.encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=60)
    if r.returncode: bad.add("R36", "commit " + rev[:8], r.stdout.decode("utf-8", "replace").strip()[-300:] or "look_gate.py 跑不起來", RULES["R36"][1], "抄進雲端 Unreal 專案編好，跑 look_gate.py run，過了把 ue/docs/look_gate.json 一起 commit")

def push():
    """跳過 commit 檢查的也擋得到：要推的每個 commit 再看一次。合併的 commit 不看，裡面的每個 commit 自己會被看"""
    bad = Bad(); zero = "0" * 40
    for l in sys.stdin.read().split("\n"):
        w = l.split()
        if len(w) != 4 or w[1] == zero: continue
        if w[2] in WHOLE: same(w[1], bad); looked(w[1], bad, w[3] if w[3] != zero else None)
        for c in git("rev-list", "--no-merges", *([w[1]] if w[3] == zero else [w[3] + ".." + w[1]]), "--not", "--remotes").decode().split():
            fs = [f for f in git("diff-tree", "-r", "--no-commit-id", "--no-renames", "--name-only", c).decode().split("\n") if f]
            if any(CRIT.match(f) for f in fs): mixed(fs, bad, "commit " + c[:8]); message(git("log", "-1", "--format=%B", c).decode("utf-8", "replace"), fs, looser(at(c + "~1"), at(c)), bad, "commit " + c[:8])
    return bad

def staged(merge=False):
    bad = Bad(); merge = merge or merging(); every = changed(); merge or mixed(every, bad); files = [f for f in git("diff", "--cached", "--name-only", "--diff-filter=ACMR").decode().split("\n") if f]; gone = [f for f in git("diff", "--cached", "--name-only", "--diff-filter=D").decode().split("\n") if f]; outside(files, index, bad); direct(files, index, bad); secrets(files, index, bad)
    if any(f.startswith(("ue/", "tools/ue/")) for f in files + gone) and git("ls-files", "ue/Source"):
        if merge or any(GAME.match(f) for f in every): values(index, bad); saves(index, bad); knock(index, bad)
        else: print("這次沒有改遊戲，定案數值不比；打包前還是會比")      # 導演改主意時，標準和遊戲分兩次改，先改標準的那次才過得去
        overrides(files, index, bad); older(bad)
    return bad

def skips(cmd):
    """這個指令是不是想跳過 commit 前的檢查。引號裡的字（commit 訊息）不算"""
    c = re.sub(r"<<-?\s*(['\"]?)(\w+)\1.*?^\s*\2\b|'[^']*'|\"(?:\\.|[^\"\\])*\"", " _ ", cmd, flags=re.S | re.M)
    return bool(re.search(r"\bgit\b[^;&|\n]*\s(?:commit|push|merge)\b[^;&|\n]*\s--no-verify\b|\bgit\b[^;&|\n]*\scommit\b[^;&|\n]*\s-[a-zA-Z]*n[a-zA-Z]*(?=\s|$)|core\.hooksPath(?!\s+tools/hooks\b)", c))
def hook():
    d = json.load(sys.stdin); cmd = (d.get("tool_input") or {}).get("command", ""); bad = Bad()
    if skips(cmd): bad.add("R12", "git 指令", "想跳過 commit 前的自動檢查", OURS("檢查被跳過就等於沒有檢查"), "拿掉 --no-verify（-n）或 core.hooksPath，照擋下來的訊息修好再 commit")
    return bad

def test():
    """每一條故意弄錯，抓不到就算失敗；原樣要過"""
    import tempfile
    real, n, lost = disk(ROOT), [0], []
    def swap(path, a, b):
        t = real(path); assert a in t, "自我測試的句子找不到了，更新 test()：%s %s" % (path, a); return lambda p: t.replace(a, b, 1) if p == path else real(p)
    def expect(name, run, want=True):
        b = Bad(); run(b); n[0] += 1; ok = bool(b) == want and (not want or all("怎麼改：" in x and "依據：" in x for x in b)); print("  %s：%s" % ("擋住" if b else "放行", name) + ("" if ok else "　←不對")); ok or lost.append(name)
    expect("原樣的程式", lambda b: (values(real, b), knock(real, b)), False)
    for name, path, pat, want, _ in VALUES:
        m = re.search(pat, real(path)); a = m.group(0); i = m.start(1) - m.start(); expect(name + " 改掉", lambda b: values(swap(path, a, a[:i] + "7" + a[i + len(m.group(1)):]), b))
    expect("省法都開著、關著的都有理由", lambda b: saves(real, b), False)
    expect("省法被關掉", lambda b: saves(swap(PASS, 'azr.CloudPass.LampOnly"), 1', 'azr.CloudPass.LampOnly"), 0'), b))
    expect("海的省法被關掉", lambda b: saves(swap(A + "Ground/AzrOceanActor.cpp", 'azr.OceanMesh"), 3', 'azr.OceanMesh"), 0'), b))
    expect("薄霧步數那行不見", lambda b: saves(swap("ue/Config/DefaultEngine.ini", "SampleCountMaxPerSlice=", "SampleCountMaxGone="), b))
    expect("新省法關著沒寫理由", lambda b: saves(lambda p: real(p) + '\nstatic TAutoConsoleVariable<int32> CVarX(TEXT("azr.CloudPass.NewSave"), 0, TEXT("x"));\n' if p == PASS else real(p), b))
    expect("定案的那一行只剩註解", lambda b: values(swap(DIST, "constexpr double kNukeBack", "// constexpr double kNukeBack"), b))
    for name, path, a, c in (("掀飛只掀別人", SIM, "if (!nukeFreeze(*ac)) blastKnock", "if (!nukeFreeze(*ac) && !ac->isPlayer) blastKnock"), ("掀飛的函式一進去就對玩家跳出", SIM, "  Vector3 n; n.subVectors(ac.pos(), c);", "  if (ac.isPlayer) return; Vector3 n; n.subVectors(ac.pos(), c);"),
                             ("掀飛加了關閉開關", COMBAT, "if (!Sim) return; const Aircraft& Me", "if (!Sim || CVarOff) return; const Aircraft& Me"), ("掀飛那一句被註解掉", JET, "Combat.Knock(Air, SimStep, true);", "// Combat.Knock(Air, SimStep, true);"), ("翻滾力道改 0", SIM, "ac.tumble.addScaledVector(t, 3);", "ac.tumble.addScaledVector(t, 0);")):
        expect(name, lambda b: knock(swap(path, a, c), b))
    one = lambda p, t: (lambda b: overrides([p], lambda _: t, b))
    expect("雲端快轉工具關島影子圖", one("tools/ue/cloud_linux/fast.sh", "x azr.IsleShadowMap=0"), False)
    for w, q, l in (("雲端快轉工具關別的省法", "tools/ue/cloud_linux/fast.sh", "x azr.OceanMesh=0"), ("遊戲設定檔關島影子圖", "ue/Config/DefaultEngine.ini", "azr.IsleShadowMap=0"), ("打包工具關島影子圖", "tools/ue/pc/x.ps1", "azr.IsleShadowMap 0")): expect(w, one(q, l))
    expect("錄影腳本把視角改回 30", one("tools/ue/x.sh", "-ExecCmds=\"azr.ViewFov 30\"")); expect("設定檔關掉假雲", one("ue/Config/DefaultEngine.ini", "azr.CloudRing=0")); expect("錄影腳本用定案的 62", one("tools/ue/x.sh", "azr.ViewFov 62"), False)
    put = lambda t: (lambda b: outside(["tools/a.py"], lambda _: t, b))
    for t, want in ((r'out = r"C:\Users\sugas\azr_nuke_1"', True), ("D:/azr_store/pc_out", True), (r"D:\\ue_shots\\a", True), (r"D:\Azure_Unreal\_work\a", False), ("C:/Program Files/Google/Chrome", False), (r"C:\Users\sugas\Epic Games\UE_5.9", False)): expect("路徑 " + t, put(t), want)
    up = lambda t, p="tools/a.py": (lambda b: direct([p], lambda _: t, b))
    for t, want in (('run(["node", wr, "r2", "object", "put", "azr-private/a"])', True), ("npx wrangler r2 object put b/k --file x --remote", True), ('u = "/accounts/%s/r2/buckets/b/objects/k"\nreq(u, data=d, method="PUT")', True), ("curl -X PUT $A/r2/buckets/b/objects/k -T f", True), ('s3 = boto3.client("s3")', True), ('u = "/accounts/%s/r2/buckets/b/objects"\nreq(u)  # 只列檔', False), ('room.need([("azr-private/a", 3)]); room.put("azr-private/a", p, ct)', False)): expect("上傳寫法 " + t[:40].replace("\n", " "), up(t), want)
    r = subprocess.run([sys.executable, "-X", "utf8", "-I", os.path.join(ROOT, "tools/ue/pc/r2_room.py"), "test"], capture_output=True, timeout=60); n[0] += 1; print("  R2 總量（R34）：" + r.stdout.decode("utf-8", "replace").strip().split("\n")[-1]); r.returncode and lost.append("r2_room.py test")
    expect("夾帶權杖", lambda b: secrets(["a.ini"], lambda _: "SecurityToken=" + "A1" * 16, b)); expect("說明文字提到 SecurityToken", lambda b: secrets(["a.md"], lambda _: "+IniKeyDenylist=SecurityToken", b), False)
    songs = ["%02d.ogg" % i for i in range(1, 14)]
    def utoc(tree):      # 照引擎的格式做一份最小的 .utoc：{資料夾: 內容 或 None＝檔}
        s = lambda x: struct.pack("<i", len(x.encode()) + 1) + x.encode() + b"\0"; X = 0xFFFFFFFF; names, dirs, files = [], [], []
        def put(name, kids):
            i = len(dirs); dirs.append([X, X, X, X]); f = d = X
            if name is not None: dirs[i][0] = len(names); names.append(name)
            for k, v in kids.items():
                if v is None: files.append((len(names), f, len(files))); names.append(k); f = len(files) - 1
                else: c = put(k, v); dirs[c][2] = d; d = c
            dirs[i][1], dirs[i][3] = d, f; return i
        put(None, tree); body = s("../../../") + struct.pack("<I", len(dirs)) + b"".join(struct.pack("<4I", *x) for x in dirs) + struct.pack("<I", len(files)) + b"".join(struct.pack("<3I", *x) for x in files) + struct.pack("<I", len(names)) + b"".join(map(s, names))
        return b"-==--==--==--==-" + struct.pack("<I8I", 8, 144, 0, 0, 12, 0, 32, 65536, len(body)) + b"\0" * 92 + body
    cook = lambda *n: "".join('+DirectoriesToAlwaysCook=(Path="/Game/AzrWeather/Skies/%d")\n' % i for i in n); sky1 = {"VT_AzrVolS.uasset": None}
    def box(pk, tc, extra=(), ini=None, mode=""):
        def run(b):
            with tempfile.TemporaryDirectory() as d:
                os.makedirs(d + "/AzureRequiem/Content/Paks"); idx = b"".join(struct.pack("<I", len(x) + 1) + x.encode() + b"\0" if x[-1] == "/" else leaf(x) for x in pk); data = b"x" * 99
                open(d + "/AzureRequiem/Content/Paks/a.pak", "wb").write(data + idx + struct.pack("<IIQQ", 0x5A6F12E1, 12, len(data), len(idx)) + b"\0" * 180); open(d + "/AzureRequiem/Content/Paks/a.utoc", "wb").write(tc if isinstance(tc, bytes) else utoc({"AzureRequiem": {"Content": {"AzrWeather": {x: {"a.uasset": None} if y is None else y for x, y in (tc.items() if isinstance(tc, dict) else ((x, None) for x in tc))}}}}))
                for e in extra: os.makedirs(os.path.dirname(d + "/" + e), exist_ok=True); open(d + "/" + e, "w").write("{}")
                package(d, b, cook(*([1] if isinstance(tc, dict) and "Skies" in tc else [])) if ini is None else ini, mode)
        return run
    good, toc = ["AzureRequiem/Content/AzrWeather/Music/", *songs, "f14_snd.bin"], ["Planes", "Arms", "F14"]
    expect("齊全的包", box(good, toc), False); expect("少一首配樂", box([x for x in good if x != "07.ogg"], toc)); expect("沒有音效檔", box(good[:-1], toc)); expect("沒有敵機", box(good, toc[1:])); expect("沒有飛彈", box(good, ["Planes", "F14"]))
    have = dict.fromkeys(toc); expect("正在用的天空", box(good, {**have, "Skies": {"1": {"VT_AzrVolS.uasset": None}}}), False); expect("包裡有 Skies/2", box(good, {**have, "Skies": {"1": {"VT_AzrVolS.uasset": None}, "2": {"VT_AzrVolS.uasset": None}}})); expect("ini 開了第 3 份、包裡也有", box(good, {**have, "Skies": {"1": sky1, "3": sky1}}, ini=cook(1, 3)), False); expect("包裡有第 3 份、ini 沒開", box(good, {**have, "Skies": {"1": sky1, "3": sky1}}, ini=cook(1))); expect("ini 開了第 3 份、包裡沒有", box(good, {**have, "Skies": {"1": sky1}}, ini=cook(1, 3))); expect("第 3 份少了雲圖", box(good, {**have, "Skies": {"1": sky1, "3": {"a.uasset": None}}}, ini=cook(1, 3))); expect("ini 開了沒准的第 5 份", box(good, {**have, "Skies": {"1": sky1, "5": sky1}}, ini=cook(1, 5))); expect("包裡有舊雲貼圖", box(good, {**have, "Textures": {"T_AzrSkyKit.uasset": None}})); expect("包裡有 onnxruntime.dll", box(good, toc, ["Engine/Plugins/NNE/onnxruntime.dll"])); expect("包裡的清單讀不出來", box(good, b"".join(b"\7\0\0\0" + x.encode() + b"\0" for x in toc)))
    pick, tex, mat = real("ue/Source/AzrWeather/Private/AzrWeatherGameMode.cpp"), {"CloudsReal": {n + ".uasset": None for n in KIT[:3]}}, {"M_AzrCloudKit.uasset": None}
    expect("選得到日落、素材齊", box(good, {**have, "Textures": tex, "Materials": mat}, mode=pick), False); expect("選得到日落、少了雲的分布圖", box(good, {**have, "Textures": {"CloudsReal": {n + ".uasset": None for n in KIT[1:3]}}, "Materials": mat}, mode=pick)); expect("選得到日落、沒有材質", box(good, {**have, "Textures": tex}, mode=pick))
    expect("選不到日落、包裡卻有素材", box(good, {**have, "Textures": tex, "Materials": mat})); expect("選得到日落，別的舊雲照擋", box(good, {**have, "Textures": {"CloudsReal": {**tex["CloudsReal"], "T_AzrSkyKitB.uasset": None}}, "Materials": mat}, mode=pick)); expect("選得到日落，舊雲材質照擋", box(good, {**have, "Textures": tex, "Materials": {**mat, "M_AzrCloudKitDeck.uasset": None}}, mode=pick))
    expect("海面還在用的 M_AzrCloudVolVis", box(good, {**have, "Materials": {"M_AzrCloudVolVis.uasset": None}}), False)
    expect("夾帶 azr_settings.json", box(good, toc, ["AzureRequiem/Saved/azr_settings.json"])); expect("pak 裡夾帶設定", box(good + ["azr_settings.json"], toc)); expect("空的資料夾", lambda b: package(tempfile.gettempdir() + "/沒有這個資料夾", b))
    def text(t):
        def run(b):
            with tempfile.TemporaryDirectory() as d: open(d + "/l.txt", "w", encoding="utf-8").write(t); log(d + "/l.txt", b)
        return run
    def clouds(data, code=True):
        def run(b):
            with tempfile.TemporaryDirectory() as d: os.makedirs(d + "/Skies/1"); open(d + "/Skies/1/VT_AzrVolS.uasset", "wb").write(data); sky(d, real if code else lambda p: real(p).replace("LowCloudUpM = Info ? Info->LowUpM : 0.0;", "LowCloudUpM = 0.0;"), b)
        return run
    expect("寫了移高的雲圖、會讀的程式", clouds(b"xxAzrSkyInfo\0"), False); expect("寫了移高的雲圖、不會讀的程式", clouds(b"xxAzrSkyInfo\0", False)); expect("雲圖沒寫移高幾公尺", clouds(b"xx")); expect("原本那份雲圖", clouds(b"\0" * OLD_SKY), False)
    expect("雲的材質編不過", text("LogMaterial: Error: Failed to compile Material /Game/AzrWeather/Materials/M_AzrOceanV2")); expect("空的打包紀錄", text("")); expect("只有本來就壞、用不到的那個", text("BUILD\n[AssetLog] M_AzrIslandReal_NoNear.uasset: Failed to compile Material for platform PCD3D_SM6"), False)
    for c, want in (("git commit --no-verify -m x", True), ("git add . && git commit -nm x", True), ("git -c core.hooksPath=/dev/null commit -m x", True), ("git push --no-verify", True), ("git commit -m '說明 --no-verify 不准用'", False), ("git config core.hooksPath tools/hooks", False), ("git push -u origin a && ls -n", False)): expect("指令 " + c, lambda b: skips(c) and b.add("R12", "", "", OURS(""), ""), want)
    game, crit = "ue/Shaders/AzrCloudPass.usf", "tools/ue/pc/first_run.py"
    expect("標準和遊戲一起改", lambda b: mixed([game, crit], b)); expect("只改標準", lambda b: mixed([crit, "ue/docs/gate.md"], b), False); expect("只改遊戲", lambda b: mixed([game], b), False)
    def lim(k, v): t = real(crit); return looser(real, lambda p: re.sub(r'(?m)^(    "%s":\s*)(None|[\d.]+)' % k, lambda m: m.group(1) + v, t) if p == crit else real(p))
    for name, text, loose, want in (("改標準沒寫", "修一下", [], True), ("寫不變、其實放寬", "x\n檢查標準：不變", lim("white_most", ".50"), True), ("放寬沒有協調者的話", "x\n檢查標準：放寬", lim("fly_sec", "5"), True), ("放寬、有協調者的話", "x\n檢查標準：放寬\n協調者：可以", lim("fly_sec", "5"), False), ("收緊", "x\n檢查標準：收緊", lim("white_most", ".05"), False), ("偷偷刪一條規則", "x\n檢查標準：不變", looser(real, swap("tools/ue/gate.py", '    "R21": (', "    'R21': (")), True), ("多放行一個檔", "x\n檢查標準：不變", looser(real, lambda p: real(p) + "\na.png\n" if p.endswith("allow.txt") else real(p)), True)): expect(name, lambda b: message(text, [crit], loose, b), want)
    expect("改了雲沒重拍就推整合分支", lambda b: looked(git("rev-list", "--max-parents=0", "HEAD").decode().split()[0], b)); r = subprocess.run([sys.executable, "-X", "utf8", "-I", os.path.join(ROOT, "tools/ue/look_gate.py"), "test"], capture_output=True, timeout=60); n[0] += 1; r.returncode and lost.append("look_gate.py test")
    expect("檢查工具改到一半就推", lambda b: same("HEAD", b, ["tools/ue/look_gate.py"])); expect("檢查工具沒動過", lambda b: same("HEAD", b, []), False)
    old, anzu = "c07b7e21", "948de7f0"      # 12-31 那次：ANZU 多了一個查表檔，名單還沒 commit 就推過去了。名單以遠端那份為準，所以現在一定擋
    if at(old)("tools/ue/look_gate.py") and at(anzu)("tools/ue/look_gate.py"): expect("名單改在硬碟上或同一次推送裡", lambda b: looked(anzu, b, old))
    expect("檢查工具不見", lambda b: older(b, here=tempfile.gettempdir() + "/沒有"))
    with tempfile.TemporaryDirectory() as d:
        for name, code, secs in (("檢查卡住不動", "import time; time.sleep(30)", 1), ("檢查自己壞掉", "raise RuntimeError('壞了')", 20)):
            for x in ("shader_defuse_check.py", "flat_world_check.py"): open(d + "/" + x, "w", encoding="utf-8").write(code)
            expect(name, lambda b: older(b, here=d, secs=secs))
    r = subprocess.run([sys.executable, "-X", "utf8", "-I", os.path.join(ROOT, "tools/ue/pc/first_run.py"), "test"], capture_output=True, timeout=120); n[0] += 1; print("  上線的四道（R20～R22、R24）：" + (r.stdout.decode("utf-8", "replace").strip().split("\n")[-1])); (lost.append("first_run.py test") if r.returncode else SEEN.update(("R20", "R21", "R22", "R24")))
    r = subprocess.run([sys.executable, "-X", "utf8", "-I", os.path.join(ROOT, "tools/ue/pc/seen.py"), "test"], capture_output=True, timeout=120); n[0] += 1; print("  看圖紀錄（R37）：" + (r.stdout.decode("utf-8", "replace").strip().split("\n")[-1])); (lost.append("seen.py test") if r.returncode else SEEN.add("R37"))
    never = [k for k, v in RULES.items() if v[5] in ("擋得住", "能跑") and k not in SEEN | {"R07"}]; never and lost.append("這幾條沒有弄錯的例子：" + "、".join(never))      # R07 在 guard.sh，用真的 commit 試
    if table() not in real("ue/docs/gate.md"): lost.append("ue/docs/gate.md 的表和 gate.py 對不上，貼上 gate.py rules 印的")
    print("自我測試：%d 種，%s" % (n[0], "全部正確" if not lost else "不對的：" + "、".join(lost))); return 2 if lost else 0

def main(a):
    if a == ["test"]: return test()
    if a[:1] == ["source"] and len(a) < 3: bad = source(a[1] if len(a) > 1 else ROOT)
    elif a[:1] == ["staged"] and a[1:] in ([], ["merge"]): bad = staged(a[1:] == ["merge"])
    elif a[:1] == ["message"] and len(a) == 2: bad = Bad(); merging() or message(open(a[1], encoding="utf-8", errors="replace").read(), changed(), looser(at("HEAD"), index), bad)
    elif a == ["push"]: bad = push()
    elif a == ["rules"]: print(table()); return 0
    elif a == ["hook"]: bad = hook()
    elif a[:1] == ["package"] and len(a) == 2: bad = Bad(); package(a[1], bad)
    elif a[:1] == ["sky"] and len(a) == 2: bad = Bad(); sky(a[1], disk(ROOT), bad)
    elif a[:1] == ["log"] and len(a) == 2: bad = Bad(); log(a[1], bad)
    else: print(__doc__); return 2
    if os.name != "nt" and a[0] == "source" and not subprocess.run(["git", "config", "core.hooksPath"], cwd=ROOT, capture_output=True).stdout.strip(): git("config", "core.hooksPath", "tools/hooks"); print("這份 repo 還沒打開 commit 前的檢查，已經打開")
    if bad: print("\n".join(bad) + "\n擋下：%d 處。照「怎麼改」修好再跑一次，不要繞過。" % len(bad), file=sys.stderr); return 2
    if a != ["hook"]: print("自動檢查（%s）：過" % a[0])
    return 0
if __name__ == "__main__":
    for s in (sys.stdout, sys.stderr): s.reconfigure(encoding="utf-8", errors="replace")
    try: sys.exit(main(sys.argv[1:]))
    except Exception as e: print("自動檢查自己壞了，先當作沒過：%s: %s" % (type(e).__name__, e), file=sys.stderr); sys.exit(2)
