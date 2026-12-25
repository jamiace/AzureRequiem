# 真的太陽光（sunlight）

一套打光，配哪一種雲形都能用。陽光、月光由引擎的體積雲打光算；天空光由 `ue/Shaders/AzrSunLight.ush` 算；雲自己不發光。同一片雲只改太陽時刻，全程只有一組設定。數值全部【提案】。

## 接到雲形上

雲形只要交「世界座標 → 消光（1/m）」，不准看鏡頭、不准看太陽，再給這一點往六個方向（上、下、四個水平）各隔多少光學厚度 `t0`、`t1`。

| 材質輸出 | 接什麼 |
|---|---|
| Extinction | 雲形的消光 |
| Albedo | `AzrSunLight_Albedo(t0, t1)` |
| Emissive | `AzrSunLight_Emissive(…)`，只有天空光；六個天空亮度全 0 時一定是 0 |
| Ambient Occlusion | 0（引擎沒有方向的那份天光關掉，不然算兩次） |

- 六個厚度可以現場往外取樣，也可以事先算好：四個水平方向換成貼圖自己的兩軸，六個天空亮度用同一組方向算即可。
- 舊雲 `AzrSkyKit.ush` 自發光裡畫陽光的那一整段（朝太陽暖色、紅色區塊、亮邊、雲腹、光柱）都不要接。

## 引擎端的值（全時刻同一組）

- 多重散射：Contribution .773、Occlusion .324、Eccentricity .501；Phase G .852、G2 −.46、Blend .096；兩階。
- 反照率 ＝ 1 − .716 × G（往光穿過去的那一面）：平板雲的雙流近似，底下雲薄的地方光漏掉、比較暗，雲厚的地方被彈回來、比較亮。以前用「靠近雲面就變暗」，塔頂會發灰發藍，是錯的。
- 太陽、月亮的 Cloud Scattered Luminance Scale ＝ 2.487 × 一條只看光源仰角的倍率（5／24.6／45／65 度：.609／.785／.951／1.081，見 `SUNK`），由光子追蹤量出來，灰階，不看鏡頭、方位、天空編號。
- 太陽 120,000 lux、月亮 .32 lux（不分月相）；月亮當第二盞大氣燈。往光源取 48 點，距離剛好走出雲頂（`shadow()`）：高太陽約 3 km，低太陽最多 60 km。追太短會漏光，點太少會漏掉中間的雲。
- 大氣：`light.py` 的 `ATMO`。引擎預設係數對應 680／550／440 nm，日落後天空會發桃紅；這組換成接近螢幕三原色的波長。
- `r.SkyAtmosphere.MultiScatteringLUT.HighQuality 1`。
- 太陽低於 −6.5 度：引擎的天空掉得比真的快，−9～−10 度頭頂整片變黑。燈的角度停在 −6.5 度，亮度每低一度除以 2.65（實測天頂亮度，hnsky.org/sqm_twilight.htm），見 `light.py` 的 `dusk()`。
- 曝光：一條只看天空和直射有多亮的線，見 `exposure()`、`meter()`。

## 接固定立體雲（azr.CloudVol 1）

1. `tools/ue/cloud_vol/build.sh <資料夾> <現用R_4096.npy>`，再跑 `bake_g <資料夾>`（六個方向出去的容易度）、`pack_g.py <資料夾> <輸出>`。
2. Unreal 裡先跑 `build_cloud_vol.py`，再把 T_AzrVolG0／G1.png 放進 AZR_VOL_DIR 跑 `build_cloud_vol_sun.py`（材質 M_AzrCloudVolSun、參數集 MPC_AzrTrueSun）。
3. 導演程式：`azr.CloudVol 1` 就用真的太陽光；`azr.TrueSun 0` 換回舊的打光。算式在 `Core/AzrTrueSun.cpp`，表由 `make_table.py` 產生，`true_sun_test.py` 對離線工具（14 個時刻，天空差平均的 1.6% 以內、曝光差 .006 級以內）。
4. 開著時舊的夜景墊亮（海、島、雲）、遠景圖、日落染色都不跑。夜空球只加星星和月面，亮度固定。
5. 每步 25 m、一步平均四點（`CloudStepM`）；`render.cpp` 照同樣走法算。

## 工具

```
python3 field.py both.u8 both                       # 測試用的雲（形狀不拿來評）
python3 run_day.py sheet|fly|check 雲 輸出 [方位 高度m 俯仰]
python3 run_day.py check both.u8 x                  # 自動檢查，約 30 秒
python3 calib.py cu.u8 make 128 ; python3 calib.py cu.u8 fit|check
```
換雲形：改 `render.cpp` 的 `ext(float3 p)` 一處。

## 查過的（2026-12-26，全部離線）

- 白爐：四周一樣亮時，九個場面的雲都等於天空亮度（1.00），公式和光子追蹤都是。
- 太陽和天空都關掉，雲全黑；只關太陽，日光項全黑；全程遮蔽一模一樣。
- AzrCloudVolSun.ush 用 slang 編譯過（材質那一段原樣貼進去）；C++ 除了 AzrTrueSun.cpp 都還沒編過。

## 還沒過、還沒做

- 對光子追蹤（雲塔群、十五個場面）：每個場面平均差 20～47%，明暗位置相關 .55～.96。朝太陽低角度的亮邊偏暗、太陽在背後的亮面偏暗約三成。
- 日落後有兩分鐘亮度回升 1.1 階（255 階制），來自示意用的海面。
- 日落那幾分鐘每 2 分鐘整張平均變 12.7 階，切細後是連續的，不是跳。
- 星星、海面夜光的修正沒有在 Unreal 拍過；還沒有別人對照真實照片評過。
- 海面只是示意，雲到 110 km 就停，海平線會留一條亮縫。
