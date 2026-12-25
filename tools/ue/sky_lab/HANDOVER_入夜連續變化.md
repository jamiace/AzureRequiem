# 日落到入夜的連續變化：接口（2026-12-25）

獨立部分已寫好：`Core/AzrDuskKeys.h/.cpp`、`ue/Config/AzrDuskKeys.json`、`tools/ue/dusk_keys_test.cpp`（已加進 run-weather-tests.sh）。預設關閉，共用程式（導演程式、參數表）沒有為這項改動。

## 整合組要接的地方（AzrWeatherDirector）
1. 成員 `azrw::DuskKeys DuskKeys;`。開始時讀 `FPaths::ProjectConfigDir()/AzrDuskKeys.json`（UTF-8）給 `Load`，失敗只記 log。打包時要把這個檔帶進去。
2. 開關由你們決定放參數表或 CVar，預設關，寫進 `DuskKeys.enabled`。
3. `Tick` 裡 `SkyVar.Tick(...)` 之後、`UpdateSunMoon()` 之前（拍圖時 bCloudClockFrozen 為真，不要呼叫）：
   `DuskKeys.Apply(AppliedParams, azrw::DuskSunElevation(AppliedParams), 鏡頭高度 ft);`

每格從原本的參數重算，不累積；關掉的下一格就回到原樣。

## 要知道的限制
- 開著時，太陽低於 14 度的光色（12-25 起，原本 8 度）都由關鍵點決定，所以日落 08、09 那種指定時刻的天空**會變**。關卡時刻固定、或要 08／09 的地方不要開。
- 只在晴天、寫實外觀、元件天空作用。傍晚中途換成雨天，光色會在天氣種類切換那一刻跳，和現在「會變的天空」相同。
- 清晨走同一組關鍵點、順序相反【提案】。
- `BakeRealSkyDusk` 抄了導演程式 DuskLift、DuskSea、DuskAir、SkyOzoneAt 的曲線，那幾條改了要一起改。
- 傍晚每走 0.01 度會重設一次大氣，成本沒量。

## 驗過什麼
單元測試 22 項全過：關閉時逐位元不變、開始角以上逐位元不變、換算前後送進引擎的值相同、9 度到 -20 度每 0.01 度沒有跳、60 倍速走 17:00～20:00 每格曝光變化不到 0.02 級。雲端預覽 12 格最快每度約 0.2（OKLab），沒有跳。**沒有在 Unreal 編譯或實拍。**
