# 遠處下彎：所有東西都貼著海

海面從 40 km（131,000 ft）起漸漸往下彎，100 km 以外照地球的 d²/2R。以前只有海和雲會彎，島和樹是平的，從遠處看會浮起來（60 km 約高 73 m、100 km 約高 786 m）。現在全部用同一條式子。只改畫面；物理、碰撞、命中判定、雷達距離都照原本的平面座標。

- 著色器：`ue/Shaders/AzrFarBend.ush`。海（新、舊兩個材質）、島、樹、投影子的地形都呼叫它。
- C++：`ue/Source/AzrWeather/Public/Core/AzrFarBendCore.h`（公式）、`ue/Source/AzrWeather/Public/AzrFarBend.h`（引擎用）。
- 材質腳本：`ue/Scripts/azr_far_bend.py`；名單：`ue/Config/AzrFarBend.json`。
- 鏡頭位置：`AzrOceanActor` 每格寫進 MPC 的 `FarBendCamCm`。畫影子時也用玩家的鏡頭，影子才對得上本體。

## 新增船、建築、飛機、飛彈、爆炸、煙的時候

1. 材質：自己建的在建圖函式裡加 `far_bend.wire(g, mat)`；匯入的呼叫 `far_bend.wire_asset("/Game/…/M_xxx")`。原本就有位移的會加在一起。粒子材質一樣。
2. 材質裡要用世界座標上色時，用 `far_bend.rest(g)`，不要直接用 WorldPosition，不然顏色會跟著鏡頭爬。
3. 在 `ue/Config/AzrFarBend.json` 登記。
4. 演員每格對自己的網格或特效元件呼叫 `AzrFarBend::Update(元件, 鏡頭位置)`：40 km 內把位移整個關掉，更遠時放大剔除範圍。
5. 不是用材質畫的東西（準星、目標框、爆炸的點光源）用 `AzrFarBend::VisualPos` 換成畫面上的位置。

漏掉 1～4 會被 `python3 tools/ue/far_bend_check.py` 擋下來（`tools/ue/ground_run.sh` 也會跑它）；匯入的材質漏接，由 `azr_far_bend.py` 的 `audit()` 在 Unreal 裡列為失敗，`build_island_real.py` 最後會自動跑。第 5 項自動檢查抓不到，要自己記得。

## 數字（離線）

- 物體底部和海面公式：10～150 km、0～30,000 ft 相差 0。實際海面網格因為遠處一格好幾公里，最多差 5.3 m，在 1920 寬、90 度視角的畫面上約 0.07 像素。
- 材質位移上限 4,200 m【提案】：230 km 內有效，更遠的東西會停在這個下移量。
- 認可的機位：08、09 整座島在 29 km 內，位移是 0；05 只有島背面的遠岸超過 40 km（最遠 46 km），下移 5 m，不到 0.14 像素。
- 雲沒有改：雲從近處就照地球彎，海 40 km 內是平的，兩者在 40～100 km 之間最多差 210 m。要完全一致就得動認可畫面裡的雲或海平線，所以保留；雲底最低約 1,300 m，不會碰到海。
- 島在海裡的倒影照平面的島算，方向差在 60 km 約 0.07 度、100 km 約 0.45 度，沒有另外修。

## 換版步驟

重新編譯 C++，依序重跑 `build_weather_content.py`、`build_ground_content.py`、`build_island_real.py`（MPC 多了一個向量，讀它的材質都會重新編譯）。網格不用為了這一項重匯。

還沒在 Unreal 編譯、實拍。實拍要看：40、60、100、150 km 在 400／10,000／30,000 ft 的島腳有沒有貼海、島有沒有整塊消失或缺角、樹有沒有離地、影子有沒有對上；飛越 40 km 時有沒有跳一下；05、08、09 和上一版逐張比。近處每格時間也要和上一版比：位移在近處是關掉的，理論上不變，但沒有量過。
