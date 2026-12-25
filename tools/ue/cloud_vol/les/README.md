# 大氣模擬雲（第二輪）

雲形來自流體模擬，不是雜訊堆的。輸出和共用底一樣：S.u8、V.u8、D.u8。

1. `run_les.py <資料夾> <A|B|D|E|F> <粗算分鐘> <細算分鐘>`：每種空氣一個核心，約 20 分鐘，存多個時刻（每塊 10.9 km、42.5 m 一格）。第二版用 A、B、D 粗算 80 分鐘，E 70，F 60；共 20 個時刻。C 長太高會撞到資料上限變平頂，已拿掉。
2. `bake_les <資料夾> <資料夾> map`：算疏密圖（雜訊檔由 `../export_tex.py` 產生）。
3. `assemble.py <資料夾> <資料夾>/[ABDEF]_???.npz`：挑塊、疊塊、加薄層、併雲群、切平雲底、刪懸空塊。輸出 F.f32、D.u8 和俯瞰圖 top.png。
4. `bake_les <資料夾> <資料夾> F.f32 2.2`：補 250 m 以下的小翻滾（模擬解析不到，這一段是細胞雜訊）、換成距離、算遮蔽。

編譯：`clang++ -O3 -march=native -ffast-math -std=c++17 -pthread bake_les.cpp -o bake_les`。
離線看過；Unreal 未實拍。A 1.15、FILL .5、SHARP 1.3、SHELF .7 都是【提案】。
