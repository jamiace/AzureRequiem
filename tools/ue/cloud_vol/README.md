# 固定立體雲（cloud_vol）

16:12 的連片雲先算成一塊固定在世界座標的立體資料，遊戲只讀這份。鏡頭高度、位置不進算式；雲沒有自發光。

| 檔 | 做什麼 |
|---|---|
| `build.sh <資料夾> <現用R_4096.npy>` | 一次做完：雜訊、烤形狀、離線工具 |
| `bake.cpp` | 形狀。外形照 `AzrSkyKit.ush`（認可的 05），雲頂另外長出大小不一的雲堆，分三級往外鼓 |
| `ue/Shaders/AzrCloudVol.ush` | 遊戲讀資料的程式；離線工具直接編譯同一個檔 |
| `fly.cpp`、`film.py` | 離線連續飛行錄影（tour＝爬升、原地轉圈、俯衝、穿雲，同一段不剪）；分小段算，可接續 |
| `check.cpp` | 同一塊天空從 400～30,000 ft 看是不是同一片雲，不是就結束碼 1 |
| `pack.py` | 轉成 Unreal 匯入用的切片圖 |
| `ue/Scripts/build_cloud_vol.py` | Unreal 匯入貼圖、建材質 M_AzrCloudVol |

- 範圍：水平一圈 87.1 km（重複鋪，接縫漸變），高 700～2,748 m，一格 42.5 × 42.5 × 32 m。
- 薄雲區的「離雲面多遠」刻意壓緩（最多 0.3 倍），邊緣才會寬、會散；這個值只會低估距離，跳步不會跳過雲。
- 濃度由雲底往上變濃；細凹縫的天光遮蔽用糊掉的雲形算，都不是自發光。
- 顯示卡記憶體：雲形 8 位元含縮小層約 307 MB；天光遮蔽（匯入成四通道）約 154 MB。
- 比一格細的起伏（約 90 到 7 m）由固定在世界座標的雜訊加，一個像素看不出來時才淡掉。

## 進 Unreal（未編譯、未實拍）

1. `python3 pack.py <資料夾> <輸出>`，把兩張圖（和 `make_real_cloud_textures.py` 的 T_AzrRealShape_Atlas.png）放到 `D:/Azure_Unreal/ue_import/cloud_vol`。
2. 編 C++，跑 `ue/Scripts/build_cloud_vol.py`。
   現成的圖在共用資料夾 `Azure_Requiem/ue_cloud_out/固定立體雲/第二份/`（共約 74 MB）。
3. 主控台 `azr.CloudVol 1`。預設 0，舊的雲不變。

## 已知限制

- 換上時只有低雲，中層雲和高空薄雲不畫。
- `AzrWeatherDirector.cpp` 仍依鏡頭高度換雲的解析度和步數，形狀不變，但顆粒可能不同，要實拍確認。
- 離線工具的天空、海是簡單近似，顏色不能當成 Unreal 的結果。
