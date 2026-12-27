# 世界是平的：地球曲率全部拿掉

導演 2026-12-27 04:56（台北）：「地球曲率也她媽給我拿掉　不要只改一項而沒改到相關，你做錯一萬次了」。
沒有開關、沒有兩套。改前的版本：92477aef（只有我這邊的舊底）、整合分支 96d16db5（第一次併進來之前）。取代並作廢 `far-bend.md`。

**規則**：海、島、雲、船、飛機、特效一律畫在它真正的位置，不准為了海平線把任何東西往下移。海平線永遠在平視線上（0 度）。
新增東西什麼都不用接。檢查：`python3 tools/ue/flat_world_check.py`（`ground_run.sh` 會一起跑），再出現彎曲的公式、名稱或島樹的位移就失敗。

## 天空怎麼接到平的海
天空的顏色仍由 Unreal 的大氣算（6,360 km 的球），日落從橘到藍靠它，所以那顆球留著，**只算顏色、不碰任何東西的位置**。
那顆球的海平線在平視線下面：400 ft 0.35 度、3,000 ft 0.97、7,500 ft 1.5、30,000 ft 3.1 度。什麼都不做，平的海會切進天空裡，切口是一條線。
1. **天空抬平**（`AzrFlatSky_Dir`，`ue/Shaders/AzrFlatSky.ush`）：整片天空往上抬，讓那顆球的海平線剛好落在 0 度；越往上抬越少，仰角 40 度以上不動【提案】。每個高度的海平線顏色、太陽碰到海平線的時刻，算出來都和改平前相同。
2. **太陽盤、月面**：只把圓盤的中心搬到抬過的位置，圓盤本身保持圓（`AzrFlatSky_Disk`；離線算過，400～30,000 ft 半徑誤差最多 0.14%）。雲的透亮邊也圍著看得到的太陽。
3. **遠霧**（`AzrFlatSky_Veil`）：雲、海、島照距離慢慢換成「這個方位的海平線天空色」：60 km 4%、100 km 11%、200 km 36%、300 km 63%、500 km 94%【提案】。顏色每個方位不同（朝太陽暖、背太陽冷），不是一圈同樣的灰。假雲圈也用這一條，不要另外寫。

知道的代價：
- 大氣顏色仍然用球算（引擎的 Sky Atmosphere）。天空裡看不出位置，但它不是平的。
- 看得到的太陽比打光用的高：400 ft 0.3 度、7,500 ft 1.4、30,000 ft 2.4～2.6（日落時）。左右方位完全一樣，所以雲的亮面、海上的光路都朝著看得到的太陽，差的只有上下。
  打光用的方向刻意不跟著鏡頭高度變：跟著變的話，日落時爬升，全世界雲影的長度會跟著鏡頭縮（1,000 m 高的雲塔，影子從 33 km 縮到約 14 km），等於光在追鏡頭。
- `AZRS_LATE`（.000561）是 √(2÷6,360 km)，從地球半徑算的，留著是為了日落後雲頂的餘光；它只決定哪個時刻失去太陽。
- 遠霧畫在 `azr.CloudPass 1` 的合成裡。`azr.CloudPass 0`（引擎自己的雲，只當對照）沒有遠霧。
- 用真的太陽光時，天空球 `M_AzrNightSky` 從入夜才顯示改成整天顯示。
- 天光、海面倒影拍的那六面天空圖沒有加遠霧。

## 相關的地方，一項一項
| 項目 | 以前 | 現在 | 在哪 |
|---|---|---|---|
| 海面網格 | 6～20 km 起往下移 | 只有浪。鋪到鏡頭外 10,000 km，邊緣在平視線下 0.05 度（30,000 ft），被遠霧蓋掉 | `AzrOcean.ush`、`AzrOceanV2.ush`、`AzrOceanActor.cpp` |
| 島的地形、岩石、樹 | 材質位移，上限分 8 級換材質 | 沒有位移。分級材質 `_W0～_W6`、放大的剔除範圍刪掉 | `build_island_real.py`、`build_ground_content.py`、`AzrIslandActor` |
| 投影子用的島 | 跟著位移 | 沒有位移 | 同上 |
| 島的山影圖、雲影圖 | 用還原過的座標查 | 直接用世界座標查 | `build_ground_content.py` |
| 太陽、月亮在海和島上的雲影 | 光線照弧線走 | 直線 | `AzrSeaShadow.ush` |
| 海面的島倒影 | 用還原過的座標 | 直接用世界座標 | `build_ground_content.py` |
| 太陽、月亮的光路 | 雲擋住幾成照弧線算 | 直線 | `AzrCloudVolVis.ush`、`AzrSunVis.ush` |
| 立體雲（位置、跨步、最遠） | 高度加「距離平方÷2R」 | 高度就是高度；最遠 500 km，再遠被遠霧蓋掉 | `AzrCloudPass.usf`、`AzrCloudVol.ush` |
| 雲往太陽的取樣、日落時陽光被擋 | 每處的太陽高度不同 | 全世界同一個太陽高度，陰影照雲多高算 | `AzrCloudVolSun.ush`、`AzrCloudPass.usf` |
| 中層雲、高空薄雲 | 同上 | 平的 | `AzrCloudVolHigh.ush` |
| 舊的元件雲 | 參數 `CloudRealKitRound` | 參數整個刪掉（參數表、天空表 20 套、52 份拍照單） | `AzrSkyKit.ush` 等 |
| 遠景圖、海平線長條雲 | 遠處下沉、圈隨高度變大 | 平的、固定距離 | `AzrFarPano.ush`、`AzrHorizon.ush` |
| 海面雲影圖 | 用還原過的座標 | 直接用世界座標 | `build_ground_content.py` |
| 雲底空氣光（白霧扣光） | 視線照弧線 | 直線；朝太陽那邊用抬過的方向 | `AzrCloudPass.usf` |
| 核爆推雲、火光、爆炸、水氣 | 位置先換算 | 不換算 | `AzrNukePass.usf`、`AzrNukeShow.h`、`AzrBoom.cpp` |
| 船、飛彈、F-14 | 從來沒有接過下彎 | 不用動 | |
| 抬頭顯示目標框 | 這個版本沒有目標框，沒有把世界位置投到畫面的程式 | 不用動。以後做直接投真正的位置 | |
| 太陽、月亮沉下海平線的時刻 | 照大氣那顆球 | 相同（天空、圓盤一起抬） | `AzrFlatSky.ush`、`AzrNight.ush`、`build_weather_content.py` |
| Nanite 小塊爆量的檢查（`nanite_overflow.txt`） | 位移造成 | 檢查留著；原因已經沒了 | |
| 手機版 | 自己一份弧線 | 平的，用同一份抬法和遠霧 | `AzrMobile.ush` |
| 離線算圖工具 | 各自一份弧線 | 全部改平：`sunlight/`、`cloud_vol/`、`cloud_pass/`、`sky_lab/`、`sky_world/`、`tower/`、`mobile/` | `tools/ue` |
| 引擎雲層的上下界 | 球殼 | 引擎寫死是球殼，改不掉；只決定從哪裡開始算雲，雲本身是平的。上層雲的殼加高 600 m，90 km 外才不會切到 | `AzrWeatherDirector.cpp`、`AzrSkyKit.ush` 的 `AzrKit_LayerIn` |

## 併別的分支時會撞到的
- 衝突幾乎都在 `AzrCloudPass.usf` 同幾行的弧度項：`AzrP_Bend(...)`、`dot(dir.xy, dir.xy) / 12720000.0`、`AzrVolSun_Limb` 的第二個參數，一律拿掉。併完跑 `flat_world_check.py`，它會指出漏掉的行。
- `AzrVolSun_Limb(高度, 太陽方向)` 本身留著：太陽 0～−4 度時高處的雲還有光，靠它。只拿掉跟距離有關的部分。
- 看太陽的角度（透亮邊、朝太陽少扣光）用抬過的方向：`sm`、`AzrFlatSky_Dir(dir, CamZ)`，不要用原本的 `d`、`dir`。
- `ComposePS` 的順序：雲、海先換成遠霧，最後才扣雲底空氣光。反過來時，雲邊會出現一條細亮線（3,000 ft 白天在 Unreal 拍到，改完重拍沒了）。

## 換到別的分支或電腦要重做的
1. 重編 C++。
2. 依序重建：`build_weather_content.py`（天空球）→ `build_cloud_vol.py`、`build_cloud_vol_sun.py`（雲、太陽被擋幾成）→ `build_sky_kit.py` → `build_ground_content.py`（海、雲影、山影）→ `build_island_real.py`（島、樹；會自己刪掉 `_W0～_W6`）→ `build_mobile_content.py`（手機）。
3. 重烤：上層雲的分布圖 `T_AzrVolHi`（`make_high.py`：導演圈過的天空在圖上的位置變了）。
4. 預先算好的雲中陽光：用 `AZR_SOLVE` 算的那種本來就沒有彎曲，不用重算。用光子追蹤（沒設 `AZR_SOLVE`）烤的，路徑有彎曲；47 km 內高度最多差約 170 m，要換成新的由打光那邊決定。
5. 雲形 `S`、`V`、`D`、`G0`、`G1` 和曲率無關，不用重算。

`HANDOVER_r24.md`、`0442_停止_狀態.md` 等舊紀錄裡講到彎曲的地方只是歷史。
