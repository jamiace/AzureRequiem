# 體積雲資源來源

這個資料夾的檔案是體積雲（`src/render/VolumetricSky.ts`）使用的貼圖，建置時內嵌進 `dist/index.html`。

| 檔案 | 內容 | 來源 |
|---|---|---|
| `shape.bin` | 雲的形狀（128³ 的 3D 雜訊） | `@takram/three-clouds` 0.7.6 的 `assets/` |
| `shape_detail.bin` | 雲的邊緣細節（32³ 的 3D 雜訊） | 同上 |
| `local_weather.png` | 水平方向的雲量分布 | 第 40.7 版起自行產生（`tools/gen_weather.py`，可無縫重複的 Perlin＋Worley 雜訊；數值分布對齊 Takram 原圖）。原圖帶有水平／垂直的暗紋，雲的邊界會出現直線 |
| `turbulence.png` | 雲底的擾動 | 同上 |
| `stbn.bin` | 時空藍雜訊（128×128×64），光線步進的抖動用 | `takram-design-engineering/three-geospatial` 的 `packages/core/assets/stbn.bin` |

- 程式庫：`@takram/three-clouds`、`@takram/three-atmosphere`、`@takram/three-geospatial`（MIT License，Copyright © Takram）。
  專案頁：https://github.com/takram-design-engineering/three-geospatial
- `postprocessing`（Zlib License）：https://github.com/pmndrs/postprocessing
- 正式對外發行前，請再到上面的專案頁確認各資源檔的授權條款（尤其是 `stbn.bin`）。
