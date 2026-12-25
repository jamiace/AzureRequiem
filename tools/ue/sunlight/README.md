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

- 多重散射：Contribution .632、Occlusion .362、Eccentricity .755；Phase G .901、G2 −.077、Blend .403；兩階。
- 太陽、月亮的 Cloud Scattered Luminance Scale 2.331；太陽 120,000 lux、月亮 .32 lux × 受光比例；月亮當第二盞大氣燈。陰影追 20 km、每條 24 點。
- 大氣：`light.py` 的 `ATMO`。引擎預設係數對應 680／550／440 nm，日落後天空會發桃紅；這組換成接近螢幕三原色的波長。
- `r.SkyAtmosphere.MultiScatteringLUT.HighQuality 1`。
- 太陽低於 −6.5 度：引擎的天空掉得比真的快，−9～−10 度頭頂整片變黑。燈的角度停在 −6.5 度，亮度每低一度除以 2.65（實測天頂亮度，hnsky.org/sqm_twilight.htm），見 `light.py` 的 `dusk()`。
- 曝光：一條只看照度的曲線，見 `exposure()`、`meter()`。

## 工具

```
python3 field.py both.u8 both                       # 測試用的雲（形狀不拿來評）
python3 run_day.py sheet|film both.u8 輸出 [方位 高度m 俯仰]
python3 run_day.py check both.u8 x                  # 自動檢查，約 30 秒
python3 calib.py cu.u8 make 128 ; python3 calib.py cu.u8 fit|check
```
換雲形：改 `render.cpp` 的 `ext(float3 p)` 一處。

## 查過的（2026-12-26，全部離線）

- 白爐：四周一樣亮時，九個場面的雲都等於天空亮度（1.00），公式和光子追蹤都是。
- 太陽和天空都關掉，雲全黑；只關太陽，日光項全黑；全程遮蔽一模一樣。
- 對光子追蹤（九個場面）：日光平均差 24～45%（校準前 20～72%）。

## 還沒過、還沒做

- 太陽在背後時，亮面比標準答案暗約三成（.110 對 .160）。
- 日落後有兩分鐘亮度回升 1.1 階（255 階制），來自示意用的海面。
- 日落那幾分鐘每 2 分鐘整張平均變 12.7 階，切細後是連續的，不是跳。
- 沒有在 Unreal 編譯或實拍；還沒有別人對照真實照片評過。
- 海面只是示意，雲到 110 km 就停，海平線會留一條亮縫。
