# ROG 第四輪 A/B 拍攝清單（2026-12-22）

第四輪改的東西全部**未實測**（雲端沒有 UE）。這份是在 ROG 上要拍的對照組。規則和前幾輪一樣：固定機位、時間、曝光（`"exposure": "fixed"`），一次只改一項；背景拍、不開視窗搶焦點；不碰導演的 Chrome。

## 0. 怎麼拍

```
UnrealEditor.exe D:\Azure_Unreal\AzureRequiem\ue\AzureRequiem.uproject /Game/AzrWeather/Maps/WeatherLab -game -windowed -ResX=1920 -ResY=1080 -AzrShots=D:/Azure_Unreal/ue_shots/r4_ab.json -AzrShotDir=D:/Azure_Unreal/ue_shots/20261222_r4/ab
```

每張可以單獨設：
- `params`：總表參數（名稱照 `ue/Source/AzrWeather/README.md` 的表），拍完下一張前自動回預設。
- `cvars`：主控台變數（數字），下一張前自動還原原值。
- `exec`：截圖前依序執行的主控台指令（字串陣列），例如 `stat gpu`、`profilegpu`。**不會自動還原**，改了狀態的指令後面的張要自己改回。
- `seq_frames`／`seq_speed`：連拍幾格、每秒往前飛幾公尺（0＝原地不動）。

範例（同一機位 A、B 兩張）：

```json
{
  "shots": [
    { "name": "tower_mode2", "pos_ft": [0, -30000, 10000], "yaw": 0, "pitch": 0, "time": 13, "preset": "clear",
      "exposure": "fixed", "params": { "SkyAerialMode": 2 } },
    { "name": "tower_mode0", "pos_ft": [0, -30000, 10000], "yaw": 0, "pitch": 0, "time": 13, "preset": "clear",
      "exposure": "fixed", "params": { "SkyAerialMode": 0 } },
    { "name": "tower_vfog0", "pos_ft": [0, -30000, 10000], "yaw": 0, "pitch": 0, "time": 13, "preset": "clear",
      "exposure": "fixed", "cvars": { "r.VolumetricFog": 0 } },
    { "name": "tower_gpu", "pos_ft": [0, -30000, 10000], "yaw": 0, "pitch": 0, "time": 13, "preset": "clear",
      "exposure": "fixed", "exec": ["stat gpu"] }
  ]
}
```

機位：沿用第三輪的 12 個（晴／多雲 × 1,000 ft（305 m）、10,000 ft（3,048 m）、30,000 ft（9,144 m）× 平視／俯視）＋穿雲。下表「機位」欄寫最少要拍的那幾個。

## 1. 第四輪新開關（先拍，確認沒有變差）

| 項目 | A | B | 機位 | 看什麼 |
|---|---|---|---|---|
| `SkyAerialMode`（大氣透視） | 2（新預設【提案】） | 0、1 | 晴 30,000 ft 平視、晴 10,000 ft 平視、網頁 6 機位 | 遠雲的朦朧、顏色是否接近網頁；2 若整片發黑／發白或雲不見，先查 AP 節點有沒有接上（記錄檔【失敗】） |
| `CloudSkipEmptyLayers`（跳過空層） | 1（新預設【提案】） | 0 | 晴 10,000 ft 平視、穿雲 | 兩張應**完全相同**（雲端測逐位元相同）；只看 GPU 時間 |
| `SkyLightCaptureClouds`（天光擷取含雲） | 1（改回） | 0 | 晴／多雲 1,000 ft 俯視看海 | 海面雲的倒影是否回來；雲暗面、整體亮度 |
| `SkyDistHaze`（遠景薄霧） | 1（新預設） | 0 | 晴 10,000 ft 俯視、30,000 ft 平視（看島與海的遠方） | 遠處地面、海面是否淡進天空色，近處不變 |
| `OceanGridWeb`（網格照網頁） | 1（新預設） | 0 | 晴 1,000 ft 俯視、預覽器 6 機位 | 網格線亮度是否接近網頁，海面不再一整片網格狀雜紋 |
| `CloudDebugNoiseSwap`（診斷） | 0 | 1 | 穿雲、雲塔 | 進雲直條紋若跟著轉 90°或消失＝雜訊座標軸問題 |
| `CloudDebugWeatherOnly`（診斷） | 0 | 1 | 穿雲、遠雲橫紋機位 | 只剩天氣圖時條紋還在＝不是雜訊造成 |

`OceanGridWeb` 不是總表參數，只在 MPC：在編輯器把 `MPC_AzrWeather` 的 `OceanGridWeb` 預設改 0 拍 B，拍完改回 1（未實測有沒有更方便的改法）。
若 `SkyAerialMode` 2 的節點接不上：設環境變數 `AZR_CLOUD_AERIAL_NODE=0` 重跑 `build_weather_content.py`，雲材質退回不含 AP 節點的舊做法，再拍 0／1。

## 2. 雲的品質旋鈕（各拍 A/B）

| 旋鈕 | 種類 | A（目前） | B | 機位 |
|---|---|---|---|---|
| `CloudShadowSamples` | params | 6.4 | 25.6 | 雲塔 |
| `CloudShadowMapResolution` | params | 2 | 1、4 | 晴 10,000 ft 俯視（島上雲影） |
| `CloudShadowMapRaySamples` | params | 4 | 1、8 | 同上 |
| `r.VolumetricCloud.HighQualityAerialPerspective` | cvars | 1 | 0 | 晴 30,000 ft 平視 |
| `r.VolumetricFog` | cvars | 目前值 | 0／1 | 晴 1,000 ft 平視、穿雲 |
| `r.VolumetricRenderTarget.Mode` | cvars | 0 | 1、3 | 穿雲、雲塔 |
| `r.VolumetricRenderTarget.UpsamplingMode` | cvars | 目前值 | 2、4 | 穿雲 |
| `CloudTracingMaxKm` | params | 150 | 300 | 晴 30,000 ft 平視（地平線橫線） |
| `SunCloudShadowStrength` | params | 0.78 | 0.4、1 | 晴 10,000 ft 俯視（島上雲影變淡的問題） |

## 3. 直條紋：跟世界走還是跟畫面走

1. 穿雲機位拍一張（S0）。
2. 同機位往前移 10 m（`pos_ft` 加 32.8 ft）拍 S1；同機位 yaw 加 2° 拍 S2。
   - 條紋跟著雲移動＝在世界裡（雜訊、天氣圖、取樣位置）；條紋固定在畫面同一個像素位置＝畫面空間（升頻、時間重建、抖動）。
3. 連拍：`"seq_frames": 120, "seq_speed": 0`（停在雲裡 120 格）對 `"seq_frames": 120, "seq_speed": 250`（從雲外飛進雲裡）。
   - 停著時條紋會慢慢淡掉＝時間累積沒收斂；只在飛的時候有＝重投影／歷史問題。
4. 每組再配第 1 節兩個診斷開關各拍一次。

## 4. GPU 時間拆解

- 不是獨占時的數字只供參考，不能當結論（CLAUDE.md 第 3 節）。獨占量測要導演同意、真全螢幕。
- 每張讀 `shots_result.json` 的 `gpu_ms`；要細項時在 `exec` 放 `"stat gpu"`（畫面上的表）或 `"profilegpu"`（記錄檔印各 pass 時間，看 VolumetricCloud、ShadowMap、Reconstruct 幾項）。
- 順序 A→B→A→B，整組重複 3 次，每個設定取 6 個值的中位數；每張 `settle_frames` 至少 60。
- 一定要量：`CloudSkipEmptyLayers` 0／1（雲端估主材質計算點少 30.3%，實際省多少未實測）、`SkyAerialMode` 0／2（多兩個 AP 取樣）、`SkyDistHaze` 0／1、`CloudShadowSamples` 6.4／25.6、`r.VolumetricRenderTarget.Mode` 0／1。

## 5. 回報要寫

每項：A/B 圖檔名、看到的差別、選哪個、理由；GPU 中位數與量測條件（是不是獨占）。記錄檔有沒有「找不到屬性」與【失敗】。

> 2026-12-22 已照這份做完，結果寫在 `ue/docs/web-to-ue-sky-mapping.md`「第四輪 ROG 實拍與引擎原始碼確認」。`OceanGridWeb` 不在參數表，拍攝清單切不了，沒有做 0／1 對照。
