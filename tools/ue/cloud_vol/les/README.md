# 大氣模擬雲（第二輪）

雲形來自流體模擬，不是雜訊堆的。輸出和共用底一樣：S.u8、V.u8、D.u8。

1. `run_les.py <資料夾> <A|B|D|E|F> <粗算分鐘> <細算分鐘>`：每種空氣一個核心，約 20 分鐘，存多個時刻（每塊 10.9 km、42.5 m 一格）。第二版用 A、B、D 粗算 80 分鐘，E 70，F 60；共 20 個時刻。C 長太高會撞到資料上限變平頂，已拿掉。
2. `bake_les <資料夾> <資料夾> map`：算疏密圖（雜訊檔由 `../export_tex.py` 產生）。
3. `assemble.py <資料夾> <資料夾>/[ABDEF]_???.npz`：挑塊、疊塊、加薄層、併雲群、切平雲底、刪懸空塊。輸出 F.f32、D.u8 和俯瞰圖 top.png。
4. `bake_les <資料夾> <資料夾> F.f32 1.2`：補 600 m 以下的小翻滾（模擬解析不到，這一段是細胞雜訊）、換成距離、算遮蔽。

編譯：`clang++ -O3 -march=native -ffast-math -std=c++17 -pthread bake_les.cpp -o bake_les`。
離線看過；Unreal 未實拍。第三版：外圍壓矮、群心長高，另加透得到海的薄絮，刪掉約 340 m 以下的孤塊；26 個時刻。A 1.0、FILL .5、SHARP .9、SHELF .7、VEIL .62 都是【提案】。

## 第四版：模擬的塔種進雲塔群（交件用這個）

`bake_towers <雜訊資料夾> <輸出資料夾> les <towers.bin>`。雲的位置、薄層、碎雲和沒加 `les` 時相同，只把最大的雲堆（約 18%）換成模擬的塔。沒有 `les` 時結果不變。
- 塔庫 `towers.bin`（約 3 MB，不放 GitHub）在共用資料夾 `Azure_Requiem/ue_cloud_out/評審/大氣模擬雲塔_第四版/`。ROG 重跑只要這個檔，不必重跑模擬。
- 重做塔庫：`run_les.py` 跑 A、B、E、F 和 G、H（大塔），再 `cut_towers.py towers.bin 預覽.png <雲塊.npz…>`。
- 選項：`lesr` 換掉多大半徑以上（420 m）、`lesh` 多高以上（560 m）、`lesk` 塔上少刻多少（.45）。都是【提案】。
