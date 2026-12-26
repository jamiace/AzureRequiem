> 【12-27 作廢的部分】導演要求拿掉地球曲率：`CloudRealKitRound` 已從程式刪掉，下面提到它的地方只當歷史紀錄，不要照做。現行做法見 `ue/docs/flat-world.md`。

# 光色線交件：r24 回饋一次修完（2026-12-25）
分支 claude/project-thread-1j02na（以 3fcebb8 為底，已併入雲海第六版 0b67f6d、層積雲 31d65be；build_sky_kit.py、kit_render.py 的衝突已解）。
**全部只在雲端預覽看過；Unreal 沒編譯、沒實拍、沒量毫秒。數值都是【提案】。**

## 要做的
1. 重編 C++（參數表多 CloudRealKitRound、SkyIslandBacklit，AzrWeather_MPC.json 已更新）。
2. 重跑 build_weather_content.py（MPC）、build_sky_kit.py（雲）、build_island_real.py（島、樹）。雲海第六版要用它自己的第二張分布圖。
3. 拍：tools/ue/sky_lab/ 的 shots_photo4、burning、dusk_plus、high、day_moods、night、cloudsea。

## 回饋對照
| r24 說的 | 原因 | 改法 |
|---|---|---|
| 各張海平線細亮線、白帶 | 海面跟著地球彎，真正的海平線在平視線下面（400 ft 約 0.35 度、20,000 ft 約 2.5 度）；雲和貼海空氣是平的，只到平視線，中間露出光禿禿的天空 | 新參數 CloudRealKitRound（0／1）：雲、空氣用同一個半徑一起彎。開了而且有 Haze／City／Under 時，雲層下界自動降到 20 m |
| 日落 08 光束像輪輻 | 角度等距 | 粗細、長短、起點、深淺都不規則 |
| 日落 10 亮黃硬線 | 同第一項 | 同第一項 |
| 島逆光太亮、岸邊像積雪 | 天光 1.8～2.5 倍也照到島；沙灘底色約 0.5，太白 | 新參數 SkyIslandBacklit（0～1）：太陽低於約 17 度時，背光面和淺色沙石壓暗。日出日落清單都設 1 |
| 火燒雲海全黑 | 海面加強只在 CloudRealSky 1 生效，這兩種是 0 | OceanReflection 2.0、SkyLightIntensity 2.2（亮度以實拍為準） |
| burning_violet 左上粉紅塊 | 頭頂剛好一整片被照亮的雲 | 雲圖換位置，和 burning_gold 不再是同一片雲 |
| 30,000 ft 淺藍塊 | 沒拿到那張圖，原因不能確定；雲端看到舊雲海的暗面偏很藍 | 換成雲海第六版、遠處空氣 1.15；另加 high_sunset_30k（和 14,000 ft 黃昏雲海同一套光） |
| 雲塔黃色 | 雲塔組已在改 | 這邊不動 |

## 檢查過的
- 兩個新參數預設 0。雲：和 31d65be 比，8 種情況不同 0 點。C++ 單元測試 52／33／237／40 全過（導演程式 .cpp 沒編）。
- 島的材質節點只檢查過 Python 語法，沒編譯。

## 拍的時候請看
- 第一優先：clear_sunset、dusk10_A、burning_gold 的海平線放大。
- 認可三張請維持 CloudRealKitRound 0、SkyIslandBacklit 0，並照常比對。若要替它們去掉亮線，另外拍一份開的來比，不要直接換。
- 毫秒：雲追蹤距離 70 改 100 km、白天 150 km，雲層下界也降低，可能變慢。超過就先把 CloudTracingMaxKm 降回 70。
- high_dusk_30k、high_sunset_30k 很可能超過 100 ms，等雲海第六版的速度結果再決定。

## 後補
- high_dusk_30k、high_sunset_30k 加了高空薄雲（CloudRealKitCDir 250.16、CAmt 0.8），鏡頭改往上 2 度。只在雲端看過。
