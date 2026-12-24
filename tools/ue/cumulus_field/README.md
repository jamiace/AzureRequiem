# 散布積雲群與雲海（統計擺放）

對照參考圖 15、07、06（積雲群）與 18 下半（雲海）。13、17 只取氣氛。
離線小樣是 CPU 畫的，只能用來淘汰排法；**沒有在 Unreal 裡看過**，顏色和細邊以 Unreal 實拍為準。

**目前是第二版（12-24）**：第一版從高空看太均勻、像碎棉花，改成先排大雲帶再放雲。舊檔在 `第一版/`，不要混用；圖集和 `shape_*.npy` 兩版相同，不用重新匯入。

## 檔案（/mnt/project-files/Azure_Requiem/ue_cloud_out/散布積雲群與雲海/）
| 檔案 | 用途 |
| --- | --- |
| `scatter_A_給SkyKit_4096.npy`、`sea_A_給SkyKit_4096.npy` | **先用這兩張**：`T_AzrSkyKit` 的 A 通道。已照目前 `AzrSkyKit.ush` 的 `pow(t, 0.7)` 先反算，設 `UCov=1`、`UKm=64`、`UThickM`＝json 的 `top_m`（第二版：積雲群 1,868.5、雲海 2,147.4），著色器裡的雲頂高度就等於原本的公尺數。`UCov` 低於 1 會把矮雲淹掉，只剩高的 |
| `scatter_雲頂高度比例_4096.npy` | 沒反算的比例：散布積雲。4096²、float32、64 km、0＝沒雲、1＝最高（公尺數見 `scatter.json` 的 `top_m`） |
| `sea_R_均勻分布_4096.npy` | 規格第 1 種的 R 通道：雲海，直方圖已攤平。目前 R 那一層會把圖糊開再混（`AzrKit_Mass`），積雲的團塊會被抹掉，所以雲海建議先走 A。`sea.json` 的 `height_m_at_u` 是 0～1 分 32 等分時的真正雲頂高度（m），用它把攤平的值換回高低，雲頂才不會全部一樣高 |
| `sea_雲頂高度比例_4096.npy` | 雲海沒攤平的高度，要跟 A 通道用同一套著色時用這張 |
| `T_AzrFieldCumWide_Atlas.png` | 六種立體單朵，16384×16384，每朵 512×512×170 層；排法和四個通道同 `T_AzrRealCumWide`（`make_cumulus_hd.py --packwide`） |
| `T_AzrField_scatter.png`、`T_AzrField_sea.png` | 擺位表（512×256、8 位元 RGBA） |
| `shape_*.npy` | 單朵原始密度，float16，[z, y, x]＝192×512×512，1＝雲裡、0＝外面，邊緣 4 格漸變。這份資料沒有固定大小：擺位表決定一格幾公尺（約 0.7～8 m） |

分布圖和立體擺位是**同一批雲**：分布圖就是立體雲從正上方看的雲頂高度，所以近處用立體、遠處用分布圖時位置對得上。
欄＝順著走向（東），列＝垂直走向（北）。

## 建議用法
1. 先接分布圖：積雲群或雲海的 `*_A_給SkyKit` 放 T_AzrSkyKit 的 A（一次一張）。便宜，遠景和高空夠用。
   高度圖近看（約 5 km 內）側面會像雪堆或直條，這是高度圖本身的限制，小樣已經看到，換任何排法都一樣。
2. 近處換立體：`ue/Shaders/AzrCumulusField.ush` 的 `AzrField_Bake`，回傳值和現有 `AzrReal_Bake` 相同，可以直接換掉那一個函式，後面的打光照用。
   一個取樣點最多查 8 朵（低解析試排時平均：積雲群約 3 朵、雲海約 4.5 朵），比現有的 4 朵貴；**耗時沒量過**。

## 匯入
- `T_AzrFieldCumWide_Atlas.png`：放進 clouds_real，`AZR_CUM=T_AzrFieldCumWide`，`build_real_cloud.py` 會照六朵的排法建成 `VT_AzrFieldCumWide`（那支腳本看到名稱有 Wide 也會找 `T_AzrPlace.png`、`T_AzrSkyHighMix.png`，沒有這兩張要先補）。
- `T_AzrField_*.png`：不壓縮的 8 位元 RGBA（`TC_VectorDisplacementmap`）、sRGB 關、mip 關、Nearest。**不要用 TC_HDR**，半精度浮點存不下編號。
- 雲底高度、整層厚度由著色器決定；小樣用雲底 1,000 m（約 3,300 ft）。

## 查過什麼、還差什麼
- 著色器原文用 C++ 編譯，讀真正的交付檔，和小樣的讀法比 60,000 點：雲裡雲外 100% 一致（`shader_check.py`）。**沒有用 Unreal 編譯過**。
- 散布積雲 5,633 朵、覆蓋 41%、最高 1,868 m；雲海 2,895 朵、覆蓋 79%、最高 2,147 m（雲底以上）。
- 四邊接縫的高低差和圖內相鄰格差不多，沒有接縫。
- 還不像參考圖的地方：①雲邊太硬、近看表面偏光滑，像黏土；要靠著色器的細碎邊緣，邊緣厚度也要放寬 ②少了雲和雲之間的薄紗，參考 18 的溝裡有一層白霧，小樣的破洞直接看到深藍海、邊緣很硬 ③雲海覆蓋 79%，參考 18 目測約 90% ④參考 15 是很多中型雲一排排靠得很近，小樣是幾大塊加大片空海，大雲塊比參考大 ⑤雲海從 1,000 ft 往上看，雲底一整片深灰、沒層次；小樣沒算雲底透光和海面反光。
- 一張 64 km 會重複；30,000 ft 兩個方向的小樣沒看出重複，但沒有飛行檢查過。
- 覆蓋不夠時先加 `layout.py` 的 `area`、`fill`；一格最多 8 朵，滿了就放不進去，要更滿請在底下墊一層薄的連片雲（R 通道）。

## 排法（先大後小）
1. 雲帶：順走向拉長的大尺度起伏，只留最高的一部分當雲帶（積雲群約六成、雲海全圖），其餘是空海。
2. 主角：雲帶最厚的地方放 5～6 座大雲，彼此至少隔 15 km，大小差很多。
3. 雲帶裡：越靠中間越大、越高、越密，邊上變小變扁；帶外幾乎不放，小雲只跟在大雲旁。
- 單朵寬是冪次分布，小的多、大的少；格子放滿時先丟小的。
- 六種：高塔、雙塔、扁寬、小朵、長排、碎雲；各自轉角和大小，高度只在 0.4～1.35 倍之間，不拉長（拉長會像石筍）。

## 重做
```
pip install numba scipy pillow
python tools/ue/cumulus_field/build_field.py shapes <資料夾>
python tools/ue/cumulus_field/build_field.py field <資料夾> scatter
python tools/ue/cumulus_field/build_field.py field <資料夾> sea
```
數值都在 `layout.py` 的 `PRESET`，全部【提案】。
