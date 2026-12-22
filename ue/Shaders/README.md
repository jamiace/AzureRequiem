# ue/Shaders — 體積雲著色器（AzrCloud.ush）與網頁色調映射（AzrPost.ush）

UE 5.9 天氣實驗室的體積雲。**密度模型逐行照搬網頁版的雲型 v2**（takram three-clouds 0.7.6 的 `sampleWeather`／`sampleMedia`，加上 `src/render/VolumetricSky.ts` 的 v2 修改），光照的日光部分交給 UE 的 Volumetric Cloud（相位、多重散射照網頁設）；**天光與地面反光照網頁 takram 的算式移植成 Emissive**（2026-12-22，見下面 `AzrCloud_UE_WebAmbient`）。每一項光照、天空、霧、曝光和網頁的對照見 [ue/docs/web-to-ue-sky-mapping.md](../docs/web-to-ue-sky-mapping.md)。

`AzrPost.ush`：網頁 `ExposeToneEffect` 的 PBR Neutral 色調映射＋sRGB 編碼，給後製材質 `M_AzrWebTonemap`（取代 UE 的色調映射）用。

`AzrNight.ush`（第七輪）：網頁夜空 `NightSky.ts renderNightSky`（夜空漸層、星星、銀河照片、月盤月暈）逐行移植，給夜空球材質 `M_AzrNightSky`（Unlit、Is Sky）用；`tools/ue/cloud_parity.py` 和網頁機械式取出的 GLSL 逐點比對。雲的月光照網頁算（`AzrCloud.ush` 夜晚段落）。

導演規則：UE 版的雲可以和網頁版長得不一樣，但**只能更好、不能更差**。所以這一版先做到和網頁版的密度數字完全一樣，之後的改進都從這個基準出發，每一項都要比對。

`AzrOcean.ush` 是海面的檔案，不歸這份說明管。

整體狀態：**未實測**。雲端環境沒有 UE、Windows 和顯示卡，UE 這邊沒有編譯過，也沒有看過畫面。只有和網頁版的數值比對實際跑過，方法是在 CPU 上把兩邊都翻成 C++ 執行，見下面「比對結果」。

---

## 1. 模型

每一個取樣點的計算分三步：

1. **天氣圖**（512²，RGBA，水平重複）
   - 取樣位置：`uv = UvOrigin + UvEast·東(km) + UvNorth·北(km)`，再乘上 `WeatherRepeat`（網頁值 70）。
   - 這組常數和網頁 `setFlatUv` 在經度 25°、緯度 0° 算出的值完全一樣（比對差 0）。
   - 從天氣圖得到每一層的「覆蓋量」。這三步的計算都在 `AzrCloud_SampleWeather` 裡。
2. **雲型 v2**（`h2`），照網頁版算：
   - 雲塔：活動度、寬度、砧狀雲頂、底部起伏。
   - 低積雲：用 `step(LowCumulus, 雲種)` 決定。
   - 天氣圖 breakup（lwB）、每朵雲自己的高度比例（0.45–0.85）、塔頂上限 `towerCap`、`lowerFade`。
3. **三層雲**（在 `AzrCloud_Layers` 裡算）

   | 層 | 高度 | 密度倍率 | 形狀 | 細節 | 指數 | bias | filter |
   |---|---|---|---|---|---|---|---|
   | 主雲層 | max(150 m, min(BaseFt, LowFt)·ft − 1500 m) 到 TowerFt | Density | 1 | DetailAmount | 1 | ShapeBias | CoverageFilter |
   | 高積雲 | AltoBaseFt，厚 AltoThickFt | Density×0.55×0.5×AltoAmount | 1 | 1 | 2.4 | 0.35 | 0.5 |
   | 卷雲 | CirrusBaseFt，厚 CirrusThickFt | 0.004×CirrusAmount | 0.4 | 0 | CirrusExp | 0.5 | 0.5 |

   - 網頁版的第 4 層（a）高度 0、厚度 0，密度永遠是 0，所以沒有搬過來。
   - 高積雲和卷雲在高度上不會重疊，所以保守密度把這兩層合成一格。

4. **介質**（在 `AzrCloud_SampleMedia` 裡算）
   - 亂流圖位移：`TurbDisp`，網頁值 600 m。
   - 3D 形狀噪聲 128³、細節噪聲 32³，都用 `SampleLevel` lod 0，和網頁的 `textureLod 0` 一樣。
   - 遠處（mip ≥ 1）跳過細節噪聲。
   - 密度剖面是 `0.75·hf + 0.25`。
   - 消光 `= 密度 × (散射 + 吸收)`，網頁版的單位是 1/m。

UE 這邊的入口函式：

| 函式 | 用途 | 接到 |
|---|---|---|
| `AzrCloud_UE_ConservativeDensity(P, RelCm, CamCm, …)` | 只算主雲層的天氣，傳回 **float3**（是否有雲、主層粗密度、這朵雲的高度比例 CloudHF）。高積雲、卷雲不放進去（UE 文件只保證 3 個分量） | Volumetric Advanced Output 的 Conservative Density |
| `AzrCloud_UE_Media(P, RelCm, CamCm, CD, UseCD, …)` | 一次算出 `AzrCloudUEOut {Extinction, Albedo, AO, Emissive}`。`UseCD=1` 時主雲層讀回上一步的值、不重算；高積雲、卷雲只在取樣點落在那兩層的高度裡才重算（兩層很薄，多數取樣點不用算）；`=0` 時全部重算，結果一樣但比較慢 | 回傳值 → Extinction（Subsurface Color 格）；附加輸出 `AzrAlbedo` → Albedo（Base Color 格）、`AzrAO` → Ambient Occlusion、`AzrEmissive` → Emissive Color |
| `AzrCloud_UE_Extinction` | 只要消光的包裝（呼叫上面那個） | 備用 |
| `AzrCloud_UE_Albedo(P, 消光)` | 散射 ÷（散射＋吸收）×（1 − PowderScale·exp(−消光×150 m)）：網頁的 powder（雲邊薄處較暗、雲心亮），放進反照率 | （在 Media 裡用） |
| `AzrCloud_UE_SkyAO(P, hf, 密度)` | saturate(SkyLightK × dot(hf×0.5＋0.5, 各層權重))：網頁 skyGradient（雲底比雲頂少天光）×`CloudSkyLight`×1.36。只在 `CloudWebAmbient`＝0（舊做法）時用 | （在 Media 裡用） |
| `AzrCloud_UE_WebAmbient(P, L, hf, 密度, 消光, 高度, mip)` | 網頁 clouds.frag 的天光＋地面反光入射亮度：天光＝E/2（E＝這一步高度的水平面天光照度：網頁天光表依高度內插，或舊做法 π×SkyUp；`CloudSkyGrey` 去飽和）×skyGradient×SkyLightK，**不夾 1**；地面反光＝(地面 E＋(1−雲量)×地面日光照度)×0.3/π×exp(−消光×100 m)×1/(4π)×`CloudGroundBounce`，只在主雲層內、mip＜0.5（地面 E：網頁天光表 0 km，舊做法 π×SkyUp）。Emissive＝這個×消光×反照率（含 powder）。`CloudWebAmbient`＝1（預設）時 AO＝0（UE 內建天光不重複算） | （在 Media 裡用） |
| `AzrCloud_ApplyWind(P, 天氣東, 天氣北, 雜訊東, 雜訊北, 時間, 種子, advect)` | 風、時間、種子換算成天氣圖位移、雲的演變和噪聲平移【提案】。天氣圖位移與雜訊位移分開給：雜訊位移由 C++ 在 5,000 m（雜訊貼圖的週期）繞回，時間在 12,500 s 繞回，float 精度不會隨時間變差 | 在 Custom 節點裡呼叫 |

座標換算（`AzrCloud_WorldM`）：UE 的 +X 是北、+Y 是東、+Z 是上，單位 cm（照 `AzrCoords.h`）。換成公尺：東 = Y/100、北 = X/100、高 = Z/100。
**大世界座標（LWC）**：材質圖裡先用 LWC 精度算 `RelCm = WorldPosition − CameraPositionWS`，Custom 節點收 `RelCm` 與 `CamCm` 兩個一般 float3，著色器裡再加回 `CamCm + RelCm`。鏡頭附近（雲最近、最看得出來的地方）的取樣點精度不會因為飛遠而變差。
**平面世界**：雲的高度直接用世界 Z，不算地球曲率。

## 2. 參數（MPC_AzrWeather 的 Cloud* 純量）

- 名稱、預設值的來源是 `ue/Config/AzrWeather_MPC.json`，由 C++ 參數總表 `AzrWeatherParamTable.h` 產生，屬於另一位負責 C++ 的人。
- 下表「HLSL 欄位」是 `AzrCloudParams` 裡的名稱。
- 標【提案】的是網頁版沒有、或是我自己定的值。

| MPC 名稱 | 單位 | 範圍 | 預設 | HLSL 欄位 | 網頁對應 |
|---|---|---|---|---|---|
| CloudCoverage | 0–1 | 0–1 | 0.4 | Coverage | `coverage` |
| CloudDensity | 倍率 | 0–1 | 0.1 | Density | VOL_WEATHER `density` |
| CloudLowFt | ft | 0–20000 | 3000 | LowFt | `low` |
| CloudBaseFt | ft | 0–30000 | 9000 | BaseFt | `base` |
| CloudTopFt | ft | 0–45000 | 16000 | TopFt | `top` |
| CloudTowerFt | ft | 0–50000 | 42000 | TowerFt | `tower` |
| CloudTowerAmount | 0–1 | 0–1 | 1 | TowerAmount | VOL_V2 雲塔量 |
| CloudTowerActivity | 0–1 | 0–1 | 0.65 | TowerForm.x | v2 `towerForm.x` |
| CloudTowerBreadth | 0–1 | 0–1 | 0.8 | TowerForm.y | v2 `towerForm.y` |
| CloudAnvil | 0–1 | 0–1 | 0.02 | TowerForm.z | v2 `towerForm.z` |
| CloudUnderside | 0–1 | 0–1 | 0.48 | TowerForm.w | v2 `towerForm.w` |
| CloudBaseRelief | 倍率 | 0–2 | 1 | BaseRelief | v2 雲底起伏 |
| CloudLowCumulus | 0–1 | 0–1 | 0.1【提案】 | LowCumulus | 網頁固定值 |
| CloudScale | 倍率 | 0.25–4 | 1【提案】 | WeatherRepeat = 70 / CloudScale | 網頁固定 70（數字越大，雲越大） |
| CloudDetailErosion | 0–1 | 0–1 | 0.5 | DetailAmount | DETAIL_V2 0.5 |
| CloudShapeBias | 0–1 | 0–1 | 0.55 | ShapeBias | SHAPE_BIAS_V2 0.55 |
| CloudTurbulence | m | 0–2000 | 600 | TurbDisp | TURB_V2 600 |
| CloudScattering | 倍率 | 0–2 | 1 | Scattering | `scatteringCoefficient` 1 |
| CloudAbsorption | 倍率 | 0–1 | 0 | Absorption | `absorptionCoefficient` 0 |
| CloudAltoAmount | 0–1 | 0–1 | 0 | AltoAmount | `alto` |
| CloudAltoBaseFt | ft | — | 20900 | AltoBaseFt | 網頁：TopFt·ft + 1500 m（16000 ft 時是 20922） |
| CloudAltoThickFt | ft | — | 3280 | AltoThickFt | 網頁固定 1000 m（3281 ft） |
| CloudCirrusAmount | 0–1 | 0–1 | 1 | CirrusAmount | `cirrus` |
| CloudCirrusBaseFt | ft | — | 50200 | CirrusBaseFt | 網頁：max(10500 m, TowerFt·ft + 2500 m)（42000 ft 時是 50203） |
| CloudCirrusThickFt | ft | — | 2300 | CirrusThickFt | 網頁固定 700 m（2297 ft） |
| CloudCirrusSparsity | 指數 | 1–4 | 2.2 | CirrusExp | `cirrusExp` |
| CloudWindOffsetXM | m（向北） | — | 導演程式算 | ApplyWind 的 north | 網頁沒有風 |
| CloudWindOffsetYM | m（向東） | — | 導演程式算 | ApplyWind 的 east | 網頁沒有風 |
| CloudTimeSec | s（已乘 CloudEvolution） | — | 導演程式算 | ApplyWind 的 time → EvolutionM = t×0.4 m/s【提案】 | `localWeatherVelocity` |
| CloudSeed | 整數 | 0–999 | 0 | ApplyWind 的 seed → 天氣圖偏移 frac(seed×黃金比)×7【提案】 | 網頁沒有種子 |

**材質裡固定、不從 MPC 讀的值**（`build_weather_content.py`）：

| 項目 | 值 | 說明 |
|---|---|---|
| `CLOUD_NOISE_ADVECT` | 1【提案】 | 3D 噪聲和亂流圖跟著風走。網頁版只有天氣圖會動，噪聲留在原地，雲看起來像在「滑」。風為 0 時兩者結果相同 |
| `CLOUD_EXTINCTION_SCALE` | 1 | UE 的 Extinction 單位**未實測**。若第一次看到雲時太淡或太濃，只改這個數字 |
| Phase G／G2／Blend | 0.84／−0.25／0.58 | 網頁的散射異向性【提案：光線最後由導演調】 |
| 多重散射八度 | 2 | UE 最多 2；網頁是 8 |
| 多重散射 貢獻／遮蔽／相位衰減 | 0.46／0.244／0.5【提案】（2026-12-22 第二版擬合：含薄雲 τ 0～5；和總表預設相同。ROG 舊天光下看圖選過 0.6） | MPC `CloudMsContribution`／`CloudMsOcclusion`／`CloudMsEccentricity`，接到節點輸入（接不上時用這組固定值）。擬合方法見下 |
| Ray March Volume Shadow | 開 | 雲的自身陰影用 ray march |
| Ground Contribution | **關**（2026-12-22） | 網頁的地面反光移植成 Emissive（算法見 `AzrCloud_UE_WebAmbient`），UE 內建的關掉免得算兩次 |
| Gray Scale Material | **關**（2026-12-22） | Emissive 是彩色（天光偏藍），灰階模式下 UE 會不會保留彩色 Emissive 未實測，關掉保證對 |
| 天光入射 | 預設＝網頁天光表（`CloudSkyIrradiance` 1）：MPC 向量 `CloudSkyIrr0`～`6`（0～24 km 每 4 km），材質依每一步的高度折線內插（`AzrCloud_SkyERow`；網頁 GPU 雙線性在高度方向就是這個） | 導演程式用 three-atmosphere `irradiance.bin` 的 C++ 版（`azrw::WebSkyIrradianceLux`）算。`CloudSkyIrradiance` 0＝舊做法 Sky Light Env Map Sample（方向朝上、粗糙度 1，當作 E/π【未實測：和 UE 的 SH 漫射差多少】）；2＝takram 省略版（雲層底、頂兩點內插，網頁沒用）。找不到 Env Map Sample 節點時腳本印【失敗】並強制用網頁天光表 |
| 細節侵蝕抖動（Jitter） | 每像素每格 interleaved gradient noise（`CloudDetailDither` 1）：`AzrCloud_PixelJitter(Parameters.SvPosition.xy, CloudFrameIndex)` | 網頁每像素 STBN；固定 0.5 時約 100 km 有一圈硬邊。【未實測：體積雲著色器裡 `Parameters.SvPosition` 是不是像素座標；若是 0，整個畫面每格同一個值，仍會在時間上打散】 |
| 地面日光照度（SunGround） | MPC 向量 `SunGroundIlluminance` | 導演程式用網頁 `atmTransmittance`（AtmosphereCycle.ts）的移植算（`azrw::SunGroundIlluminance`） |

**MPC 裡有、但這個著色器沒用到的參數**：

- `CloudStratiform`、`CloudShear`：網頁沒有這些效果。我沒有自己發明實作，要做請導演決定。現在改它們不會有任何變化。
- `CloudExposure`：UE 用後製曝光補償 log2(值)（導演程式）。
- （已接上）`CloudPowder` → 反照率的 powder；`CloudSkyLight` → 天光倍率；`CloudSkyGrey` → 天光去飽和（2026-12-22 起，Emissive 天光）；`CloudGroundBounce` → Emissive 地面反光倍率（2026-12-22 起；`CloudWebAmbient`＝0 時才是 C++ 設的雲元件地面反照率 0.3×值，但 VAO 的 Ground Contribution 已關，這時雲底沒有地面反光）。

**多重散射擬合**（`python3 -I tools/ue/cloud_ms_fit.py`，2026-12-22 第二版）：網頁是 8 階、每階散射、消光、相位都 ×0.5（takram `approximateMultipleScattering`）。UE 只有 3 項（八度 0、1、2），每階乘「貢獻」C、往太陽的消光乘「遮蔽」O。第一版只擬合 τ＝5～40，薄雲與雲邊（τ＜5）少 25%；第二版擬合 τ＝0～40、τ＜5 權重 3 倍【提案】。
- 假設 A（UE 往鏡頭的透射只有一條，和網頁相同）——**採用**：C＝0.460、O＝0.244，加權 RMS 11.2%、最大誤差 τ0～5 16.1%、τ5～40 32.5%；UE÷網頁 τ＝0／1／5／10／20／40＝0.839／0.852／1.067／1.147／1.048／0.675。
  - 「最大誤差最小」版：C＝0.468、O＝0.238（最大 τ0～5 15.3%、τ5～40 22.7%，RMS 12.7%）。
  - 舊值 0.38／0.204：加權 RMS 16.4%、薄雲最大 25.0%、深處 7.3%。ROG 選過的 0.6／0.204：雲邊 τ＝0 剛好（0.984），但 τ＝10～40 是網頁的 2.3～2.6 倍。
  - 3 項的極限：τ＝0 時網頁是 Σ0.5ⁱ≈1.99，要 C≈0.62 才對得上；深處又要 C 小。所以薄雲和深處不可能同時準。
- 假設 B（UE 每一階另有自己的往鏡頭透射、也 ×O^k）：不能只比一個取樣點，改比整條視線積分後的亮度（往太陽光學深度＝τ0＋a·t，a＝0／0.5／1）。最佳 C＝0.134、O＝0.250（加權 RMS 23.2%、最大 58.1%）；B 底下若用 A 的值會亮 8～16 倍。
- 哪個假設對要在 ROG 讀 UE 5.9 原始碼（`ParticipatingMedia` 的 `TransmittanceToView` 是一條還是每階一條）。若是 B，總表 `CloudMsContribution`／`CloudMsOcclusion` 改 0.134／0.25。
- 相位項沒有擬合（E 直接用網頁的 0.5）；網頁第 3～7 階接近各向同性，UE 只有到第 2 階。
- 網頁 mood 的 `altShift` 永遠是 1，所以沒有開成參數，HLSL 裡固定 `AltShift = 1`。

## 3. UE 體積雲的事實（查 Epic 文件，2026-12）

- 雲材質的 Material Domain 是 **Volume**。輸出用 Extinction、Albedo、Emissive、Ambient Occlusion，另加 **Volumetric Advanced Material Output** 節點。這個節點提供的設定有：
  - Phase G／G2／Blend；
  - Multi-Scattering Contribution／Occlusion／Eccentricity；
  - Conservative Density；
  - Ground Contribution、Gray Scale Material、Ray March Volume Shadow；
  - 多重散射近似八度數（0–2）。
  - 來源：https://dev.epicgames.com/documentation/unreal-engine/volumetric-cloud-material-in-unreal-engine?lang=en-US
- **Conservative Density** 的 x > 0 才會算主材質，否則跳過這個取樣點。算出的值可以在主材質裡用 **Volumetric Advanced Material Input** 讀回。
  - 文件寫法不一致：屬性頁寫 Vector4，元件頁寫 Vector3。所以這一版只用 3 個分量（float3），高積雲、卷雲在介質節點裡重算，兩種讀法都能用。
- 元件的 **Layer Bottom Altitude**、**Layer Height**、**Tracing Max Distance** 都以 km 為單位。
  - **Planet Radius** 只在關卡裡沒有 SkyAtmosphere 時才有用。
  - **View Sample Count Scale** 受 `r.VolumetricCloud.ViewRaySampleMaxCount` 限制。相關 cvar 還有 `r.VolumetricCloud.SampleMinCount`、`r.VolumetricCloud.DistanceToSampleMaxCount`。
  - 來源：
    - https://dev.epicgames.com/documentation/en-us/unreal-engine/volumetric-cloud-component-properties-in-unreal-engine
    - https://dev.epicgames.com/documentation/unreal-engine/volumetric-cloud-component-in-unreal-engine?lang=en-US
- 手機（Mobile）不支援 Volumetric Cloud。手機版目前暫停，不影響。
- 平行光的 **Atmosphere Sun Light Index**：0 是太陽、1 是月亮。
- SkyLight 的 **Real Time Capture** 會把擷取分散到 9 格做。
- Python 的 **VolumeTexture** 有這些屬性：`source2d_texture`、`source2d_tile_size_x/y`、`compression_settings`、`srgb`、`mip_gen_settings`。
  - 用 2D 切片圖建體積貼圖時，切片排列是先往右、再往下。
  - `VolumeTextureFactory` 在 C++ 裡有 `InitialTexture`，但 Python 沒有開放，所以先建空的體積貼圖，再設 `source2d_texture`。
  - 來源：
    - https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/VolumeTexture
    - https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/VolumeTextureFactory
    - https://dev.epicgames.com/documentation/unreal-engine/API/Editor/UnrealEd/UVolumeTextureFactory
    - https://docs.unrealengine.com/4.27/en-US/RenderingAndGraphics/Textures/VolumeTextures/VolumeTextureReference

### 平面世界與 UE 的球殼

UE 的雲層是繞著星球的球殼，我們的高度卻用平面的世界 Z。水平距離 d 處、平面高度 h 的點，在球殼裡的高度是 **h + d²/2R**。所以雲層頂要多留 d²/2R，遠處的雲頂才不會被切掉：

| d | 餘裕 |
|---|---|
| 100 km | 0.8 km |
| 200 km | 3.1 km |
| 300 km | 7.1 km |

- 已和 C++ 對齊：腳本與導演程式 `CloudLayerExtent` 都用 d＝追蹤最遠距離（預設 150 km）→ 1.77 km；導演程式隨 `CloudTracingMaxKm` 即時重算。
- 另外，導演程式每格把 Sky Atmosphere 的星球中心放在相機正下方（`PlanetCenterAtComponentTransform`），所以「d」永遠是從相機量起，飛多遠都一樣。

## 4. 怎麼跑

### 4.1 轉貼圖（任何有 Python＋numpy＋Pillow 的電腦）

```
python -I tools/ue/convert_cloud_textures.py D:/Azure_Unreal/ue_import/clouds [<takram assets 資料夾>]
```

- takram 的 assets 資料夾預設是 `node_modules/@takram/three-clouds/assets`。
- 輸出（不放進 repo）：

| 檔案 | 內容 |
|---|---|
| `T_AzrCloudShape_Atlas.png` | 2048×1024 L8：128 張 128² 切片，16 欄 × 8 列；切片 z 在第 z%16 欄、第 z//16 列 |
| `T_AzrCloudShapeDetail_Atlas.png` | 256×128：32 張 32² 切片，8×4 |
| `T_AzrCloudWeather.tga` | 512² RGBA。用 TGA 是因為原始 PNG 有 836 個 alpha=0 的像素，匯入 PNG 時 UE 可能把這些像素的 RGB 填掉 |
| `T_AzrCloudTurbulence.tga` | 128² |
| `cloud_textures.json` | 尺寸、切片、sha256 |

- 轉完會自己倒轉比對：切片圖還原成體積後，和原始 .bin 逐位元相同。

### 4.2 數值比對（Linux／任何有 g++ 的電腦，不需要 UE）

```
python3 -I tools/ue/cloud_parity.py <暫存資料夾> [--images]
```

- 從 `VolumetricSky.ts` 和 takram 的 `clouds.glsl` 自動組出網頁版實際用的 GLSL，再和 `AzrCloud.ush` 一起翻成 C++，用同一份貼圖跑。
- 網頁版的貼圖讀原始檔，UE 版讀轉換後的檔。
- 比對範圍：
  - 81×81 根柱子，範圍 ±60 km；
  - 每 150 m 一層，0 到 16 km；
  - 5 種距離（mip）；
  - 7 種天氣：clear_cumulus、clear_towering、clear_fair、clear_isolated、cloudy、storm、clear_wind。
- `--images` 會輸出東西向剖面圖：網頁｜UE｜差×1000。
- 另外比對：powder 反照率、天光 AO 與網頁同一公式的值；Emissive（天光＋地面反光）與網頁 clouds.frag 的算式（含 skyGrey、雲量、往下 100 m 的透射、主雲層與 mip 條件）；色調映射 PBR Neutral（網頁 `neutralTone` 從 VolumetricSky.ts 機械式取出）與 `AzrPost_PbrNeutral`、sRGB 編碼；保守密度讀回與整個重算；`ApplyWind` 在風 0／種子 0 時與網頁相同；雜訊位移加 5,000 m、時間加 12,500 s 後結果相同（週期繞回）。
- 改了 `AzrCloud.ush` 或網頁的雲，都要重跑這個比對。

### 4.3 建 UE 資產（ROG）

```
"C:\Users\sugas\Epic Games\UE_5.9\Engine\Binaries\Win64\UnrealEditor-Cmd.exe" ^
  D:\Azure_Unreal\AzureRequiem\ue\AzureRequiem.uproject -run=pythonscript ^
  -script="D:/Azure_Unreal/AzureRequiem/ue/Scripts/build_weather_content.py"
```

- 貼圖不在 `D:/Azure_Unreal/ue_import/clouds` 時，先設 `AZR_CLOUD_TEX_DIR`。
- 需要先編譯 AzrWeather 和 AzrWeatherShaders 模組：
  - 沒有 AzrWeatherShaders，`/Project/AzrWeather/AzrCloud.ush` 找不到。
  - 沒有 AzrWeather，關卡裡不會放 AzrWeatherDirector。
- **執行順序**：①編譯模組 → ②`build_weather_content.py`（貼圖、MPC、雲材質、關卡）→ ③`build_ground_content.py`（海面、島嶼放進 WeatherLab）。
  - MPC 一次建齊：先加 `ue/Config/AzrWeather_MPC.json` 的清單，再加 `build_ground_content.py` 裡的 `EXTRA_MPC_SCALARS`／`EXTRA_MPC_VECTORS`（腳本用 ast 讀那兩個清單，不執行那個檔）。第 ③ 步不必再改 MPC，雲材質不會被重新編譯。讀不到那兩個清單時印【失敗】。
- 貼圖：群組改 `TEXTUREGROUP_Effects`（原本的 EffectsNotFiltered 是點取樣，會一格一格），過濾方式明確指定：有 mip 的 2D 圖三線性、體積貼圖雙線性（＝3D 線性內插，和網頁 WebGL LINEAR 相同），設完讀回檢查；三軸都 Wrap。
- 關卡：Sky Atmosphere 設 `PlanetCenterAtComponentTransform`、放在 (0, 0, −地球半徑)；雲的陰影追蹤 50 km【提案】、開逐樣本大氣透射、地面反照率 0.135（＝0.3×0.45，sRGB 顏色）。
- 腳本可以重跑：
  - MPC 只補缺的參數；
  - 材質圖整張重建；
  - 關卡裡已有的東西不會重複放。
- 最後會列出所有【失敗】的項目。
- 腳本會改 `ue/Config/DefaultEngine.ini` 的 `EditorStartupMap`／`GameDefaultMap`，這兩項是原始碼，要 commit。

## 5. 比對結果（2026-12-22，雲端 Linux，CPU，float32）

| 天氣 | 比對點（雲層內） | 有雲 | 消光最大差 | 不符點 |
|---|---|---|---|---|
| clear_cumulus | 約 59 萬 | 6.1% | 0 | 0 |
| clear_towering | 約 59 萬 | 8.5% | 0 | 0 |
| clear_fair | 約 59 萬 | 2.4% | 0 | 0 |
| clear_isolated | 約 59 萬 | 0.5% | 0 | 0 |
| cloudy | 約 59 萬 | 9.8% | 1.13e-6（ft↔m 換算的進位，容許 1e-5） | 0 |
| storm | 約 59 萬 | 23.2% | 0 | 0 |
| clear_wind | 約 59 萬 | 6.3% | 0 | 0 |

- 這一輪（審查修正後）重跑：上表全部相同。消光總和網頁＝UE：clear_cumulus 853.689、clear_towering 1426.67、clear_fair 171.559、clear_isolated 70.9092、cloudy 2303.14、storm 4616.69、clear_wind 866.195。
- powder 反照率最大差 0（cloudy 1.13e-6）；天光 AO 最大差 5.96e-8（cloudy 8.34e-7）；不符點 0。
- 2026-12-22 加：Emissive（天光＋地面反光，網頁算式 vs UE）7 種天氣全部不符 0 點（clear_wind 最大差 1.35e-8、相對 3.8e-7；入射光用測試值，不是真的天空亮度）；網頁算式模式下 AO 全部 0；色調映射 2,807 組顏色最大差 0，sRGB 編碼通過。
- 雜訊位移＋5,000 m、時間＋12,500 s：最大差 1.62e-6（cloudy 3,280 個有雲點），不符點 0。
- 三層的粗密度、這朵雲的高度比例都相同。
- 保守密度讀回和整個重算的結果相同，跳過判斷的不一致是 0 點，雲層外的值都是 0。
- 雲底和雲頂的百分位，網頁和 UE 完全相同。例如 clear_cumulus：
  - 雲底 10/50/90% 是 6519／10456／16362 ft；
  - 雲頂最高 38999 ft。
- `AzrCloud_ApplyWind` 在風 0、種子 0 時和網頁版相同（差 0），沒有 NaN。
- 天氣圖 UV 常數和網頁 `setFlatUv` 相同（差 0）。

- 2026-12-22 第四輪加：
  - O1 跳過空層（`CloudSkipEmptyLayers`，預設 1【提案】）：DensityScale 為 0 的層不再取樣、不算進 dMax、不觸發上層重算。零比例層的粗密度仍會被亂流項（`remap(HF,0.3,0)`）用到，所以只在 HF ≥ 0.3 時跳過。7 種天氣 × 5 種高積雲／卷雲組合，開與關的消光逐位元相同（不符 0 點）；主材質計算點 269,135 → 187,631（少 30.3%）。
  - EmissiveFix 改用元件實際的雲層底／厚（含上下餘量，MPC `CloudLayerBottomKm`／`CloudLayerHeightKm`）與行星半徑（`SkyPlanetRadiusKm`）；測試確認換半徑、換層厚時路徑長與修正值跟著變。
  - 大氣透視模式 `SkyAerialMode`：0＝UE 原樣、1＝強度 1、2＝雲材質自己照網頁合成（預設【提案】）。模式 2 用兩個 AP 節點（雲點、相機＋rel×K）算出這一段的透射與散射，乘在反照率與 Emissive 上；合成公式有測試（T_seg＝T_far/T_near、S_seg＝(S_far−S_near)/T_near）。若 AP 節點在體積材質用不了，建置時設 `AZR_CLOUD_AERIAL_NODE=0` 退回舊做法。
  - 診斷開關（只給 A/B 用，預設 0）：`CloudDebugNoiseSwap`（雜訊座標 y、z 對調，查直條紋是不是座標軸錯）、`CloudDebugWeatherOnly`（只用天氣圖算消光，不用雜訊，查條紋來自雜訊還是天氣圖）。
  - 新增輸出 `AlbedoRGB`，反照率節點直接讀它。

**這只證明「同樣的數學」。** GPU 的貼圖過濾精度（UE 的雙線性過濾可能只有 8 位元小數）、UE 的取樣步長和光照，都沒有驗到。

**網頁版本來就有的缺陷（照樣搬過來，沒有修）**：storm 的剖面在天氣圖的格子邊界（約每 20 km）有垂直的直線切口；clear_cumulus 也有一朵雲的側面是垂直的。要不要修、怎麼修，請導演決定。修了外觀就會和網頁不同，屬於「變好」的那種改動。

## 6. 未實測與不確定的 UE API

整個 UE 部分都**未實測**：沒有編譯、沒有開過編輯器、沒有看過畫面。不確定的地方：

1. Extinction 的單位。我假設是 1/m，和網頁一樣，所以留了 `CLOUD_EXTINCTION_SCALE`。
2. Volume domain 的 Blend Mode 用 Additive（引擎範例雲材質是這樣），以及 Extinction 對應 `MP_SUBSURFACE_COLOR`、Albedo 對應 `MP_BASE_COLOR`。
3. Custom 節點接貼圖物件時，HLSL 裡是 `Texture3D 名稱` 加上 `名稱Sampler`。
4. 切片圖排成體積的順序（z%欄、z//欄），以及 `set_editor_property` 是否會觸發 `UpdateSourceFromSourceTexture`。不會的話，體積貼圖是空的。
5. 兩個 Python 類別名稱 `MaterialExpressionVolumetricAdvancedMaterialOutput`／`...Input`，以及它們的接腳名稱（`ConservativeDensity`）和屬性名稱（`const_phase_g` 等）。找不到時腳本會印【失敗】，並退回「不讀回、重算」的做法。
6. Conservative Density 讀回的分量數（這一版只用 3 個，見第 3 節）；Custom 節點的 `additional_outputs`（`CustomOutput`、輸出型別 F3／F1）的 Python 寫法。接不上時腳本退回「反照率節點不含 powder、沒有 AO」並印【失敗】。
7. LWC：`WorldPosition − CameraPositionWS` 在材質圖裡相減後是否真的保留 LWC 精度（應該是，未實測）。
7.1 多重散射：VAO 節點的輸入接腳名稱（`MultiScatteringContribution` 等，腳本試兩種寫法）、UE 每階遮蔽的次方（見第 2 節）。
7.2 AO：UE 是否把 Ambient Occlusion 夾在 0～1；舊做法先自己夾（雨天 CloudSkyLight 1.12 時 1.52 會變 1）。2026-12-22 起預設改走 Emissive，不夾。
7.2.1 （已確認，見 `ue/docs/web-to-ue-sky-mapping.md`「UE 5.9 原始碼確認結果」；7.2.2、7.4 也是。以下是當時的疑問）Emissive：體積雲材質的 Emissive 是否當「每公尺的光源項」和日光一起積分（Emissive＝消光×反照率×入射亮度是照這個假設）；若 UE 是別的定義（例如再乘一次消光或步長），雲的暗面會整片太亮或太暗，ROG 第一次看就看得出來。`MaterialExpressionSkyLightEnvMapSample` 在 Volume domain 是否可用。
7.2.2 `M_AzrWebTonemap`：`BL_REPLACING_TONEMAPPER`、`PostProcessInput0` 是否已乘預曝光（材質乘 `View.OneOverPreExposure`）、`EyeAdaptation` 節點、輸出要不要自己做 sRGB（這裡做）。畫面若整片太亮／太暗或發白，先看這三項。
7.3 `r.VolumetricCloud.*`（`ue/Config/DefaultEngine.ini` 的 [SystemSettings]）：ViewRaySampleMaxCount 2048、SampleMinCount 16、DistanceToSampleMaxCount 50、ReflectionRaySampleMaxCount 160、Shadow.ViewRaySampleMaxCount 256、Shadow.ReflectionRaySampleMaxCount 64、ShadowMap.MaxResolution 2048、ShadowMap.RaySampleMaxCount 256、StepSizeOnZeroConservativeDensity 2。2026-12-22 ROG 對照拍攝：畫面最多步數＝min(96×CloudViewSamples, ViewRaySampleMaxCount)，只調高上限沒有作用（CloudViewSamples 2 倍時仍是 192 步，和引擎預設看不出差別）；CloudViewSamples 改 21.35 才真的用到 2,048 步。空處跳步 4 會在雲緣留下橫條紋，2 看不出差別。
7.4 2026-12-22 第二輪審查新加、要在 ROG 確認的：
   - 雲自身陰影步數＝min(10 × `ShadowViewSampleCountScale`, `r.VolumetricCloud.Shadow.ViewRaySampleMaxCount`)：基本 10 步是雲端推測（約七成把握）。總表 `CloudShadowSamples` 預設改 25.6（＝256 步、每步約 200 m）【提案】；若實際基本步數不是 10，256 步的上限仍擋著，但步長會不同。A/B：`CloudShadowSamples` 1 對 25.6，看雲的暗面與 GPU 時間。
   - 太陽平行光 `CloudShadowMapResolutionScale`／`CloudShadowRaySampleCountScale` 兩個屬性名稱（用名稱設值，找不到記一次警告）；預設 2 倍、4 倍【提案】。
   - 細節侵蝕抖動用的 `Parameters.SvPosition`、MPC `CloudFrameIndex` 在體積雲著色器裡是否可用、是不是像素座標。
   - 網頁天光表：Emissive 天光的亮度改由網頁 three-atmosphere 的照度表決定（晴天正午海平面約 7,000 lux），和舊做法 Sky Light 取樣的值不同；雲的暗面亮度會變，要和網頁並排看。
   - 保守密度沒雲時改回傳 (0, 0, 0)：若 UE 本來就只看 x，畫面與效能都不變；若 UE 看 any(>0)，沒雲的地方會少算主材質（變快、畫面不變）。
8. TGA 匯入後的壓縮格式（TC_VectorDisplacementmap = BGRA8 不失真）、灰階切片圖用 TC_Grayscale（G8），以及 never_stream 是否生效。
9. 腳本裡的 `EditorLoadingAndSavingUtils.new_blank_map`／`save_map`、各元件屬性名稱：
   - `atmosphere_sun_light_index`
   - `cast_cloud_shadows`
   - `real_time_capture`
   - `volumetric_fog`
   - `layer_height`
   - `tracing_max_distance`
   - `tracing_start_max_distance`
   - `unbound`
10. 導演程式（AzrWeatherDirector）每格寫入雲層高度、太陽方向等，會蓋掉腳本給的初始值。兩邊的實際互動未實測。
11. 冷開時的著色器編譯時間。Custom 節點的 HLSL 不短，雲材質第一次編譯可能要幾十秒。

12. 第四輪（2026-12-22）新增、未實測：`SkyAtmosphereAerialPerspective` 節點在 Volume domain 是否可用、接腳名稱、輸出是否已含預曝光；UE 是否把大氣透視當「距離 × 強度」套用（模式 2 的 K＝1/強度靠這個假設）；AP 查表深度上限（約 300 km）以外的雲；MPC 預設值遷移會不會讓材質重編譯。

## 7. 風險

- **下一輪（這一輪刻意沒做）**：天氣場烘成貼圖（省每點約 30 次天氣圖讀取，但面板即時調雲、風吹天氣圖要重烘，解析度與精度可能變差，違反「只能變好」的風險要先量再決定）；島嶼改 Nanite 靜態網格（見 `ue/Source/AzrWeather/README.md`）。

- **效能**：
  - 每個取樣點大約讀 30 次天氣圖（h2 的雲塔、breakup、低積雲都要讀），還有 3D 形狀、細節和亂流圖。
  - 讀不回保守密度時，天氣要算兩次。
  - 網頁的 300 km 追蹤距離放到 UE，取樣數可能不夠或太貴，要在 ROG 上量。HUD 與面板有 GPU 時間與成本估計，超過警告值變紅字；**照導演規則只警告、不自動降畫質**。
  - 量效能要照 CLAUDE.md 第 3 節（獨占、全螢幕）。
- **條紋（banding）**：UE 的取樣步長和抖動跟網頁不同，雲邊可能出現層狀條紋。要調的是 `View Sample Count Scale`、`r.VolumetricCloud.*`，不改密度。
- **球殼切雲**：見第 3 節，已加餘裕並和 C++ 對齊；實際遠方有沒有被切未實測。
- **畫質可能比網頁差的地方**：
  - 多重散射八度 2 對上網頁的 8：已用擬合把總能量拉到 ±7.3% 內，但各角度的分佈仍不同，雲的亮部可能比較平。
  - 雲邊在低精度過濾下可能出現階梯。
  - 這兩項都要在 ROG 上和網頁版並排看。違反「不能變差」時，要先回報導演。
- **天氣圖格子的直線切口**：網頁原本就有，見第 5 節。
