# 素材署名

## 夜空銀河

*The Milky Way panorama*，ESO/S. Brunier。遊戲內版本縮至 4096 × 2048、轉為 WebP，並依遊戲天空調整方向與亮度。

[原圖](https://www.eso.org/public/images/eso0932a/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## 第三關（淡水・八里）的地理資料（第 45.26 版）

詳細清單見 `assets/terrain/CREDITS.md`。

* 衛星底色：ESA WorldCover 2021 v200 Sentinel-2 RGBNIR 合成影像。© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
* 永和、五股地面航照：內政部國土測繪中心 正射影像（通用版 PHOTO2，WMTS z18，約 0.5 m；影像年份 2024）。依[政府資料開放授權條款第 1 版](https://data.gov.tw/license)使用，來源標示：內政部國土測繪中心。
* 大台北盆地地面航照（46.24）：內政部國土測繪中心 正射影像（通用版 PHOTO2，WMTS z17，約 1.2 m），經 121.44–121.62、緯 24.98–25.13；依[政府資料開放授權條款第 1 版](https://data.gov.tw/license)使用，來源標示：內政部國土測繪中心。已去除影像標記、以 Sentinel-2 低頻色調對齊不同拍攝日期的區塊。
* 石門水庫一帶（46.22）：地面航照同上（內政部國土測繪中心 正射影像 PHOTO2 z18）；地形為內政部 20 公尺網格數值地形模型（DTM，TWVD2001），依[政府資料開放授權條款第 1 版](https://data.gov.tw/license)使用，來源標示：內政部。湖面範圍參考 OpenStreetMap（ODbL）。壩、溢洪道、後池堰的造形依航照量測，Google 地圖／街景僅供目視參考，未使用其圖資。
* 建築、道路、高架橋：[Overture Maps Foundation](https://overturemaps.org) release 2026-11-18.0。© OpenStreetMap contributors · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)；建築另含 Shi et al. (2023) East Asian building data（doi:10.5281/zenodo.8174931，CC BY 4.0）
* 地形：AWS Terrain Tiles（Mapzen；USGS SRTM／GMTED2010、NOAA ETOPO1、EU-DEM／Copernicus）
* 淡江大橋：依公開資料（維基百科、Zaha Hadid Architects）的尺寸自行建模，未使用第三方模型
* 海岸線、河岸、防波堤、碼頭（第 45.27 版）：Overture Maps base 主題（land、water、infrastructure），同上 © OpenStreetMap contributors · ODbL 1.0；46.19 起外圈（基隆、蘇澳、新竹、烏石、永安等港）海岸線、港池水面、防波堤、棧橋、貨櫃場範圍同一來源
* 淡江大橋的平面線形（第 45.27 版）：OpenStreetMap 的「淡江大橋」車道中線與自行車道線（經 Overture Maps，ODbL）
* 關渡大橋（第 45.27 版）：依公開資料的尺寸自行建模（中路式五孔連續鋼繫拱橋，跨徑 44＋143＋165＋143＋44 m、寬 19 m、紅色拋物線拱，1983 年通車），位置照 OpenStreetMap 的「關渡大橋」路段。資料來源：[Wikipedia: Guandu Bridge](https://en.wikipedia.org/wiki/Guandu_Bridge)、[Structurae: Guandu Bridge](https://structurae.net/structures/guandu-bridge)、[新北市觀光旅遊網](https://newtaipei.travel/en/Attractions/Detail/402160)。未使用第三方模型
* 淡水漁人碼頭情人橋、漁港小燈塔（第 45.27 版）：位置照 OpenStreetMap 的「情人橋」橋面與漁人碼頭防波堤，外形為簡化的自行建模（白色人行斜張橋，2003 年 2 月 14 日啟用；[Wikipedia: Tamsui Lover's Bridge](https://en.wikipedia.org/wiki/Tamsui_Lover%27s_Bridge)）
* 地面道路（第 45.28 版）：Overture Maps 的道路資料（淡水、八里、林口、關渡），經 tools/build_d03_roads.py 轉成路面的距離場，同上 © OpenStreetMap contributors · ODbL 1.0
* 整張第三關地圖的建築、道路、市區鋪面、橋與高架（第 45.98 版）：Overture Maps buildings、transportation、base（land_use）主題，同上 © OpenStreetMap contributors · ODbL 1.0；市區鋪面另參考 ESA WorldCover 的 Sentinel-2 影像（同上 CC BY 4.0）
* 建築外牆貼圖（第 45.28 版）：tools/build_facades.py 程式繪製的 16 種通用外牆與 8 種屋頂水泥，未使用任何照片、地圖影像或第三方貼圖
* 淡江大橋淡水端螺旋引道與橋梁管理中心、漁人碼頭防波堤商店街（木棧道）、福容大飯店淡水漁人碼頭（第 45.28 版）：位置與外形照 OpenStreetMap 的建築與道路（經 Overture Maps，tools/build_d03_landmarks.py），© OpenStreetMap contributors · ODbL 1.0；立面為參考導演提供的照片自行建模，未使用照片貼圖
* 遠處淡出的抖動（第 45.28 版）：Interleaved Gradient Noise（Jorge Jimenez, "Next Generation Post Processing in Call of Duty: Advanced Warfare", SIGGRAPH 2014）

## 反鋸齒（第 45.27 版）

時間性反鋸齒照 AMD FidelityFX Super Resolution 2 公開的原理自行實作；銳化是 AMD FidelityFX FSR 1 的 RCAS（Robust Contrast Adaptive Sharpening）演算法移植成 WebGL。© Advanced Micro Devices, Inc. · [MIT License](https://github.com/GPUOpen-Effects/FidelityFX-FSR/blob/master/license.txt)
