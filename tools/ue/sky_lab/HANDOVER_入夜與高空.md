# 入夜、夜晚、高空白天的光色：交件（2026-12-25）

全部只在雲端預覽看過。Unreal 沒有編譯、沒有實拍、沒有量毫秒。

## 先看這個：之前低角度太陽的預覽是錯的
引擎的夜空球（SkyNightDome）從太陽約 20 度就開始混進天空，0 度已 78%，-4 度 93%。kit_render.py 之前沒畫這層，所以日出前、餘暉、30,000 ft 黃昏的實拍會比舊預覽暗、偏深藍。已補進工具，並用 08、09、乾淨日落、粉彩清晨四張實拍對過（仰角 3 度以上多半差 5～10 階，0～3 度最多還差約 30 階）。夜裡雲的亮度也照 r25 月亮破雲實拍校正（原本約少一半）。

## 新參數（預設都是 0＝原樣；kit_check 對 7e36148 八種情況 0 點不同）
| 參數 | 作用 |
|---|---|
| SkyNightLate | 1＝夜空球延到太陽 -5 度才開始、-11 度蓋滿，也不加畫上去的餘暉。AzrNight.ush、AzrWebSky、導演程式、MPC、build_weather_content.py |
| CloudRealKitTwi | 太陽下山後，雲從天空得到的光加幾倍（不然是全黑剪影） |
| CloudRealKitTeal | 日落時雲腹的天光由藍紫轉青灰 |

要重編 C++，重建夜空材質（build_weather_content.py）和天空元件材質（build_sky_kit.py）。

## 拍圖清單（請優先拍前四張）
1. shots_photo4.json：predawn、afterglow_pinkviolet、dusk_blue（新：剛入夜）
2. shots_high.json：high_dusk_30k、high_sunset_30k（換成乾淨日落的天空，雲海不再一片白）、high_day_30k_sea（新：30,000 ft 白天雲海）
3. shots_night.json：moon_break、moon_cloudsea、city_glow、city_overcast。r25 實拍的海太藍、倒影全白、星星像雪，改 MoonWebGround 0.06、OceanDeep 壓暗、SkyNightStars 0.4；moon_break 再改白平衡 10500，月亮旁的雲由藍轉奶黃到褐（照片 65、66）
4. ../stratocu/dusk/backlit_shots.json 的 backlit、more_shots.json 的 night_sheet_holes（只改光色）

## 日落到入夜
ue/Config/AzrDuskKeys.json：太陽 +3、-2.5、-4.5、-7、-11、-14 度六個關鍵點，8 度開始從原本的白天淡入，中間直線內插。九格（+2～-9 度）量天空三段與雲的顏色，沒有突然跳；最快在 -2.5～-4.5 度，每度約 0.15～0.2（OKLab）。遊戲裡還沒有接這份關鍵點。

## 還沒把握
- 海面的倒影工具畫不準，MoonWebGround、OceanDeep 是推算的，要實拍才算數。
- -8～-11 度之間，工具沒算月光照雲。
- 22 度月暈由高空雲組負責（claude/project-thread-kb9aul），這裡沒有做。
