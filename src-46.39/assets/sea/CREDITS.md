# 海面資源來源

| 檔案 | 用途 | 來源 |
|---|---|---|
| `water_normal.jpg` | Three.js 官方 Water 的水面法線圖（512×512，可無縫重複） | 自行產生：`tools/gen_water_normal.py`（多個方向、波長的波疊成高度場再算法線）。沒有使用任何第三方圖檔 |

海面本身用的是 Three.js 官方附加元件 `three/examples/jsm/objects/Water.js`（MIT License，隨 `three` 套件安裝，版本與專案的 Three.js 相同）。
