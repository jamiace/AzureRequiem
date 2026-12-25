# 固定在世界座標的積雲群（world_cloud）

低空看到的雲，飛上去就是那些雲：形狀只看世界座標，算式裡沒有鏡頭高度，也沒有自發光。目前只做 16:12。

## 做法從哪裡來

| 來源 | 用了什麼 |
|---|---|
| [Nubis Cubed，《地平線：西域禁地》燃燒海岸](https://d3d3g8mu99pzk9.cloudfront.net/AndrewSchneider/Nubis%20Cubed.pdf)（[介紹頁](https://www.guerrilla-games.com/read/nubis-cubed)） | 先有「離雲邊多深」的漸層，再用立體雜訊由外往內刻；遠處讀糊一點的雜訊 |
| [Unreal 5.9 體積雲材質](https://dev.epicgames.com/documentation/unreal-engine/volumetric-cloud-material-in-unreal-engine)、[體積雲元件](https://dev.epicgames.com/documentation/unreal-engine/volumetric-cloud-component-in-unreal-engine) | 分布圖加高度輪廓加立體雜訊；保守密度；多重散射最多兩階；文件說模式 0 適合飛進雲裡 |
| [《空戰奇兵 7》CEDEC 2019](https://www.gamebusiness.jp/article/2019/11/06/16410.html) | 美術先擺雲、再由程式補細節 |

沒選的：[Heterogeneous Volumes](https://dev.epicgames.com/documentation/unreal-engine/heterogeneous-volumes-in-unreal-engine) 文件標示為實驗功能，也沒有大片天空的用法。Nubis 的整塊立體資料由另一組在試。

程式全部自己寫，沒有抄任何人的碼。

## 檔案

- `make_map.py <資料夾>`：擺放圖 T_AzrWorldCloud（4096²、16 位元 RGBA、一輪 87.1 km）。哪裡雲多沿用連片層積雲組的 R 圖；一朵朵雲用統計擺放，小的多、大的少、成群。
- `ue/Shaders/AzrWorldCloud.ush`：形狀。離線工具和 Unreal 用同一個檔。
- `fly.cpp`：離線飛行（CPU）。`fly <資料夾> same - 1 1` 查固定地面上同一塊天空，在不同高度看是不是同一片。
- `ue/Scripts/build_world_cloud.py`：Unreal 匯入與材質 M_AzrWorldCloud；主控台 `azr.WorldCloud 1`，預設 0，舊的雲不變。

## 離線重跑

`make_map.py` 要 numpy、scipy、numba、ffmpeg；雜訊用 `tools/ue/make_real_cloud_textures.py` 的兩張切片圖，拆成 Shape.u8（128³）、Detail.u8（64³）RGBA 放進同一個資料夾。

## 限制

- Unreal 未編譯、未實拍。離線的天空和海是簡單近似，顏色不能當成 Unreal 的結果。
- 沒有中層雲、高空薄雲、島。
- 離線走步跨太大，陡坡會出現平行細紋（步伐改小就消失）。Unreal 的步數設定要注意同一件事。

## 第二輪：雲塔群（`bake_towers.cpp`）

只換固定立體雲（分支 `claude/project-thread-4glxs2` 的 `tools/ue/cloud_vol`）讀的三個檔：`S.u8`（離雲面多遠）、`V.u8`（看得到多少天、海）、`D.u8`（多濃）。讀取程式和材質不動。

- 擺放：疏密圖（順風拉長）→ 群 → 群裡的堆 → 塔 → 熱氣泡疊成塔，泡上再長兩代小泡。每一層大小都照冪次分布：小的多、大的少。底部照起伏的凝結高度切平。
- 刻：先把泡泡扭一點，再由外往內刻兩級立體雜訊；比一格細的由共用的 `AzrCloudVol.ush` 加。
- 塔之間：很薄、很淡的一層，透得到海。
- 全部只看世界座標、一圈 87.1 km 頭尾相接，沒有鏡頭、沒有自發光。

```
C=<4glxs2>/tools/ue/cloud_vol
python3 $C/export_tex.py <現用R_4096.npy> <雜訊資料夾>
clang++ -O3 -march=native -ffast-math -std=c++17 -pthread -I$C bake_towers.cpp -o bake_towers
bake_towers <雜訊資料夾> <輸出資料夾> [cov .24] [h 1.6] [den 1.1] [sd .4] [carve 1.4] [seed 1]
```

約 20 秒。`cov`＝雲塔群蓋多少、`h`＝多高、`den`＝一堆佔幾平方公里、`sd`＝薄層多濃。數值全部【提案】。
