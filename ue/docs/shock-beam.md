# ANZU 的震盪束：樣子、打穿雲

規則（起點、方向、粗細、長度、充能 12／10 秒、開火 3 秒、淡掉 8 秒、傷害）全部在 `Sim/`，和網頁版一樣，這裡沒有動。這份只講看得到的部分，數字沒註明出處的都是【提案】。

## 光束的樣子
| 檔案 | 做什麼 |
|---|---|
| `Shaders/AzrShock.ush` | 光束、充能的光球、射出時的震波三段算式。一個方塊只畫背面，每個點自己算視線穿過光束的哪一段 |
| `Scripts/build_anzu.py` 的 `shock()` | 建 `M_AzrShock`（只重做這一個：`AZR_ANZU_STEP=mat AZR_ANZU_MAT=shock`） |
| `AzrAnzu.cpp` 的 `DrawBeam()` | 三個方塊擺在哪、給數字；`Warm()` 讀取時三個都先畫一份 |
| `Game/AzrAnzuView.cpp` 的 `Beam()` | 戰況 → 數字；充能時光球的位置就是 `beam.origin`，等一下從那裡射出來 |

不用貼圖。舊的直管、圓頭、白圈、泡泡拿掉了（網格檔 `SM_Anzu_05`～`08`、`18` 還在，雷射還用 `05`）。

坑：材質裡不能寫 `Kind < 0.5 ? A(…, At) : B(…, At)`，兩邊都會算，`At`（離鏡頭多遠）會被另一邊蓋掉，光束在有雲的背景前就整段不見。

## 打穿雲
接在核爆推雲同一套（`AzrCloudDisturb.ush`）後面，沒有另外的貼圖或立體圖，新增 0 MB。
- `Shaders/AzrCloudBeam.ush`：洞的形狀。洞＝「起點走過的那一段 × 光束方向」，斜的、平的、往上往下是同一條式子。震波沿著光束往前傳，所以離 ANZU 近的地方先開。
- 上層雲的切口另外補撕裂的碎邊（`AzrBm_RagNear`、`AZRB_RAG`，讀現有的立體雜訊兩次，只在洞邊那一圈）；不補的話切口是一整片光滑的面，像枕頭。
- `Core/AzrCloudBeam.h`：會動的時間。1.2 秒撐開六成三（半徑 1,100 m），第 8 秒開始合，第 34 秒合完。
- 雲的著色器多一份「只有光束」（`AZR_DISTURB` 3）；沒有光束、沒有核彈時用原本的 0，和加這個以前一字不差。核彈和光束同時才用 1（兩個都算）。
- `UAzrWeatherDirector::CloudBeam()` 光束亮著時每格叫一次；`ClearCloudBeams()` 重飛時清掉。最多同時兩條。
- 立體陽光、雲影圖、遠處的假雲圈不為光束重算：洞壁上的太陽光、海面上的雲影還是打穿以前的。光束自己照亮洞壁有算。

## 主控台
- `azr.CloudBeam 0`：不推雲（比對用）。`azr.CloudBeam.Glow`：照亮洞壁多亮。`azr.CloudBeam.HoldSec 秒`：停在打穿後第幾秒。
- `azr.CloudBeam.Test 前方幾公里 高幾公尺 右轉幾度 往上幾度 [起點每秒右移幾公尺]`：不用等 ANZU，只打洞沒有光束；`clear` 清掉。
- `azr.AnzuEye 前,右,上,看前,看右,看上,1`：鏡頭掛在 ANZU 旁邊，最後的 1＝方向照光束，不照機頭。`run` 後面不加 `eye` 才會跟著走。
- `azr.AnzuFace 公尺`＋`azr.AnzuFaceLow 比例`：代飛跟在 ANZU 後面多遠、低多少（預設 .17；.03 時光束和切開的雲都在畫面裡），從玩家的位置看開火用。

## 改完要跑
- `tools/ue/cloud_disturb/beam_test.cpp`：洞的軸線跟不跟光束、位移折不折回、跨步夠不夠保守、範圍有沒有漏掉。編譯指令在檔頭。
- `python3 tools/ue/shader_defuse_check.py`
