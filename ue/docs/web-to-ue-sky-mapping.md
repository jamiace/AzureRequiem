# 網頁版 → UE：天空、雲光照、霧、曝光的逐項對照

2026-12-22 整理（導演：「那我給你網頁版原始碼是好玩的嗎? 你為啥不參考呢?」）。第一輪 UE（R1）的雲光照、霧、曝光用了引擎預設值，沒照網頁版調；這份把網頁版每一個會影響天空、大氣、日月、雲（形狀＋光照）、雲影、霧、曝光、色調、海面顏色的數值列出來，
對照 UE 這邊的做法，並把能搬的都搬了。規則：UE 畫面只能變好、不能變差。

- 網頁出處：`src/render/VolumetricSky.ts`（簡寫 VolumetricSky.ts）、`node_modules/@takram/three-clouds/src/shaders/clouds.frag`（takram clouds.frag，0.7.6）、`node_modules/@takram/three-atmosphere`（0.19.1）、`src/render/AtmosphereCycle.ts`、`WorldView.ts`、`linear.ts`、`skyMood.ts`、`src/debug/CloudView.ts`、`src/main.ts`。
- UE 出處：`ue/Source/AzrWeather/Public/Core/AzrWeatherParamTable.h`（參數總表）、`ue/Source/AzrWeather/Private/AzrWeatherDirector.cpp`（套到 UE 元件）、`ue/Source/AzrWeather/Private/Core/AzrWebSky.cpp`（換算公式，g++ 測過）、`ue/Shaders/AzrCloud.ush`、`ue/Shaders/AzrPost.ush`、`ue/Scripts/build_weather_content.py`、`ue/Config/DefaultEngine.ini`。行號是 2026-12-22 這一版。
- 狀態：**已搬一樣**（同一個值或同一個算式）、**已搬換算**（單位或做法不同，給了換算公式）、**UE 做不到**（寫了原因與補法）、**未搬**。
- UE 那一半第三輪在 ROG 讀了 5.9 原始碼並實拍，結果見下面「UE 5.9 原始碼確認結果」；表格裡仍寫「未實測」的，以那一節為準。

## 統計

| 狀態 | 這一輪之前（R1） | 這一輪之後 | 第七輪之後（夜晚：「月亮」「星星」兩列拆成 11 列） |
|---|---|---|---|
| 已搬一樣 | 18 | 27 | 31 |
| 已搬換算 | 6 | 22 | 28 |
| UE 做不到 | 13 | 10 | 10 |
| 未搬 | 27 | 5 | 4 |
| 合計 | 64 | 64 | 73 |

## 對照表

### 雲的光照

| 網頁項目 | 網頁值 | 網頁出處 | UE 對應 | UE 出處 | 之前 | 之後 | 說明 |
|---|---|---|---|---|---|---|---|
| 相位函式（雙瓣 HG） | g1 0.84、g2 −0.25、mix 0.58（g2 那瓣的權重） | src/render/VolumetricSky.ts:619、takram clouds.frag:332 | VAO const_phase_g／g2／blend | build_weather_content.py:133 | 已搬一樣 | 已搬一樣 | UE 的 blend 是否也是「g2 那瓣的權重」未實測（文件寫 lerp(G, G2, Blend)） |
| 多重散射八度 | 8 階，每階散射、消光、相位 ×0.5 | src/render/VolumetricSky.ts:1754（PERF_BASE）、takram clouds.frag approximateMultipleScattering | VAO 2 階（UE 上限）＋貢獻 0.53／遮蔽 0.386／相位 0.5【提案】 | AzrWeatherParamTable.h（CloudMs*）、build_weather_content.py VAO_SETTINGS | 已搬換算 | 已搬換算 | 2026-12-22 第二版：擬合網頁 8 階在光學深度 0～40 的能量曲線、薄雲加權（假設 A：加權 RMS 11.2%）；若 UE 每階另有往鏡頭透射（假設 B）應為 0.134／0.25（tools/ue/cloud_ms_fit.py，ue/Shaders/README.md 第 2 節）。未實測 |
| powder | 1 − 0.8·exp(−消光×150 m)，乘在整個 radiance | src/render/VolumetricSky.ts:1881、takram clouds.frag:580 | 反照率×powder | AzrCloud.ush:480 | 已搬一樣 | 已搬一樣 | 比對 0 不符點 |
| 散射／吸收係數 | 晴 1／0，雨 0.2／0 | src/render/VolumetricSky.ts:1881、257–260 | CloudScattering／CloudAbsorption → 反照率、消光 | AzrWeatherParamTable.h:100–101 | 已搬一樣 | 已搬一樣 | — |
| 密度倍率、消光單位 | density（晴 0.1、多雲 0.2、雨 0.43）；1/m | src/render/VolumetricSky.ts:1838 | AzrCloud_Layers、CLOUD_EXTINCTION_SCALE 1 | AzrCloud.ush、build_weather_content.py:126 | 已搬一樣 | 已搬一樣 | 密度逐點比對 0 不符；UE Extinction 單位未實測 |
| 天光 | skyIrradiance(2π·E)/4π × skyGradient × skyLightScale（skyLight×1.36），不夾 1 | takram clouds.frag:575–576、src/render/VolumetricSky.ts:1880 | Emissive：(π/2)·SkyUp·g·K（AzrCloud_UE_WebAmbient），UE 內建天光 AO＝0 | AzrCloud.ush:504、build_weather_content.py:513 | 已搬換算 | 已搬換算 | 之前：UE 內建天光×AO（AO 夾 0～1，雨天 1.52 被夾成 1；UE 天光模型和網頁不同）。之後：算式一樣、不夾；E 用 SkyLight 往上取樣（粗糙度 1）近似 |
| 天光去飽和 skyGrey | mix(sky, 亮度, skyGrey)：晴 0、多雲 0.5、雨 0.8 | src/render/VolumetricSky.ts:1521 | Emissive 天光先去飽和（CloudSkyGrey） | AzrCloud.ush:504 | 未搬 | 已搬一樣 | 之前沒接（README 寫「沒有等價的地方」） |
| 雲受日光 cloudSun | 晴 1、多雲 0.72、雨 0.5（只乘雲） | src/render/VolumetricSky.ts:1521 | CloudScatteredLuminanceScale＝cloudSun ÷ sunK | AzrWeatherDirector.cpp:367 | 已搬一樣 | 已搬換算 | 之前沒除 sunK（UE 平行光已乘 sunK，雲多乘一次） |
| 地面反光 | 0.3/π·(天光＋(1−雲量)·日光)·exp(−τ)·1/4π·groundBounce，只在主雲層內、mip<0.5 | takram clouds.frag:455–469、568–573 | Emissive（同算式）；VAO Ground Contribution 關 | AzrCloud.ush:504、build_weather_content.py:143 | 已搬換算 | 已搬換算 | 之前：UE 內建地面反光（地面反照率 0.135，沒有雲量項與 1/4π）。之後：算式一樣；τ 用這一點的消光×100 m 近似（網頁往下走一步再取樣），地面天光用擷取點的天光 |
| 往地面的取樣數 | maxIterationCountToGround 1（100 m） | src/render/VolumetricSky.ts:1754 | 見上（消光×100 m） | AzrCloud.ush:42 | UE 做不到 | 已搬換算 | — |
| 日光的大氣透射（每一步） | accurateSunSkyLight：每一步依高度查透射 | src/render/VolumetricSky.ts:1755 | bUsePerSampleAtmosphericLightTransmittance 開 | AzrWeatherDirector.cpp:252 | 已搬一樣 | 已搬一樣 | — |
| Emissive 的灰階模式 | （網頁沒有） | — | VAO gray_scale_material 關 | build_weather_content.py:145 | 已搬一樣 | 已搬一樣 | Emissive 是彩色，關掉灰階保證不丟顏色（成本稍高） |

### 雲影與取樣

| 網頁項目 | 網頁值 | 網頁出處 | UE 對應 | UE 出處 | 之前 | 之後 | 說明 |
|---|---|---|---|---|---|---|---|
| 雲的自身陰影：BSM | 雲影圖 128²×3 層＋BSM 光學深度在 35～70 km 淡出 | src/render/VolumetricSky.ts:1754、1451 | UE Ray March Volume Shadow＋陰影追蹤 50 km、Shadow.ViewRaySampleMaxCount 256 | build_weather_content.py、DefaultEngine.ini:34 | UE 做不到 | UE 做不到 | UE 沒有 BSM；用逐步往太陽取樣（比網頁 4 步多），結果不會逐點一樣 |
| 往太陽的取樣 | maxIterationCountToSun 4、minSecondaryStepSize 100、secondaryStepScale 2 | src/render/VolumetricSky.ts:1695、takram clouds.frag:362 | 同上 | — | UE 做不到 | UE 做不到 | — |
| 主光線步進 | 最遠 300 km、最多 350 步、最小步長 75 m、每步 +1% | src/render/VolumetricSky.ts:1687–1698、1755 | CloudTracingMaxKm 300、ViewRaySampleMaxCount 2048、DistanceToSampleMaxCount 50 | AzrWeatherParamTable.h:125、DefaultEngine.ini:29–32 | 已搬換算 | 已搬換算 | UE 的步長規則不同，數值只往密的方向設 |
| 抖動 | STBN 藍噪聲 | takram clouds.frag | UE 自己的抖動 | — | UE 做不到 | UE 做不到 | — |
| 時間重建 | resolutionScale 0.8、temporalAlpha 0.04、varianceGamma 5、9 點 | src/render/VolumetricSky.ts:1734–1745、1754 | UE Volumetric Render Target 重建 | — | UE 做不到 | UE 做不到 | R1 的顆粒與方塊馬賽克可能來自這裡；UE 的 r.VolumetricRenderTarget.* 這一輪沒動（定義不確定，要在 ROG 試） |
| 遠處細節 mip | mipLevelScale 2.5 | src/render/VolumetricSky.ts:1738 | AzrCloud_MipLevel（密度比對內） | AzrCloud.ush:158 | 已搬一樣 | 已搬一樣 | — |
| 地面／海面雲影濃度 | 1 − CS_K·lowK·(1−exp(−od))；CS_K 晴 0.78、多雲 0.4、雨 0.2、其他 0.6；lowK＝smoothstep(0.07, 0.3, sin 仰角) | WorldView.ts:301、2512、linear.ts:245–264 | CloudShadowOnSurfaceStrength＝SunCloudShadowStrength×lowK | AzrWeatherParamTable.h:32、AzrWeatherDirector.cpp:560 | 未搬 | 已搬換算 | UE 雲影圖的做法不同（解析度、淡出）；濃度曲線照網頁 |
| 光束（雲影投在大氣） | lightShafts 關 | src/render/VolumetricSky.ts:1684 | CloudShadowOnAtmosphereStrength 0 | AzrWeatherParamTable.h:33、AzrWeatherDirector.cpp:368 | 未搬 | 已搬一樣 | UE 預設 1 |

### 大氣

| 網頁項目 | 網頁值 | 網頁出處 | UE 對應 | UE 出處 | 之前 | 之後 | 說明 |
|---|---|---|---|---|---|---|---|
| 瑞利散射 | (5.802, 13.558, 33.1)e-3/km、高度尺度 8 km | AtmosphereCycle.ts:126–127、three-atmosphere 預設 | SkyRayleighScale 0.0331＋UE 預設顏色、SkyRayleighHeight 8 | AzrWeatherParamTable.h:54–55 | 已搬一樣 | 已搬一樣 | — |
| 米氏係數 | 散射 3.996e-3、消光 4.44e-3/km、高度尺度 1.2 km | three-atmosphere AtmosphereParameters | SetMieScatteringScale 0.003996、吸收 0.000444、SkyMieHeight 1.2 | AzrWeatherDirector.cpp:414 | 已搬換算 | 已搬一樣 | 之前米氏×haze/0.4（網頁沒有，網頁 haze 只進薄霧）；之後霧照網頁算時固定 |
| 米氏相位 | Cornette-Shanks g 0.8 | three-atmosphere | UE 米氏 HG g 0.8 | AzrWeatherParamTable.h:57 | UE 做不到 | UE 做不到 | 相位函式形狀不同，太陽附近的光暈略不同 |
| 臭氧 | (0.65, 1.881, 0.085)e-3/km，25 km 帳篷形 | AtmosphereCycle.ts:127 | SkyOzone 0.001881＋UE 預設 | AzrWeatherParamTable.h:59 | 已搬一樣 | 已搬一樣 | — |
| 大氣厚度、地球半徑 | 60 km、6,360 km | AtmosphereCycle.ts:126 | SkyAtmosphereHeight 60 | AzrWeatherParamTable.h:60 | 已搬一樣 | 已搬一樣 | — |
| 大氣的地面反照率 | ground_albedo 0.1 | three-atmosphere AtmosphereParameters | SkyGroundAlbedo 0.1 → GroundAlbedo | AzrWeatherParamTable.h:64、AzrWeatherDirector.cpp:425 | 未搬 | 已搬一樣 | UE 預設約 0.4 |
| 多重散射 | Bruneton 高階散射表 | three-atmosphere | MultiScatteringFactor 1 | AzrWeatherParamTable.h:61 | 已搬一樣 | 已搬一樣 | 方法不同但都是物理全量 |
| 平面世界的大氣 | flatWorld.ts 平板大氣（上方向全世界一樣） | flatWorld.ts | 球殼大氣、星球中心每格移到鏡頭正下方 | AzrWeatherDirector.cpp | UE 做不到 | UE 做不到 | 遠方地平線附近的天空顏色會有差 |
| 光譜與亮度換算 | RGB＋sunRadianceToLuminance、luminanceScale 1/75717；天空與大氣透視另乘 skyRadianceToLuminance | three-atmosphere:122、runtime.glsl:424 | `SkySpectralFix`：SkyAndAerialPerspectiveLuminanceFactor ×(1.1703, 1.0193, 0.9825)（sky2lum ÷ sun2lum） | AzrWebSky.h WebSkySpectralFactor、AzrWeatherDirector.cpp | UE 做不到 | 已搬換算 | 第六輪：之前寫「只影響細節」是錯的——黑海偏青綠主要就是這一項（tools/ue/sea_colour_check.py：色相平均差 −10.6°，補正後 +0.4°）。ROG 未實測 |
| 天空亮度不受 sunK 影響 | sunK 只乘場景日光 | WorldView.ts:2339、skyMood.ts | SkyAndAerialPerspectiveLuminanceFactor＝1/sunK | AzrWeatherDirector.cpp:428 | 未搬 | 已搬換算 | 屬性名稱未實測（找不到會警告）；只有 veil／hazy／broken 三種樣貌的 sunK ≠ 1 |
| 大氣透視強度 | aerial×0.85，只乘場景；雲是完整大氣透視 | src/render/VolumetricSky.ts:644–645、1887；flatWorld.ts:376–379 | `SkyAerialMode`：2＝模式 B【提案】（全畫面 aerial×0.85＝場景照網頁；雲材質用一個 Sky Atmosphere Aerial Perspective 節點補 s·d→d 那一段）；1＝模式 A（全畫面 1）；0＝第三輪 | AzrCloud.ush AzrCloud_UE_AerialSeg、AzrWeatherDirector.cpp AerialScaleUE／CloudAerialK、build_weather_content.py | UE 做不到 | 已搬換算 | 第四輪。模式 A 的場景多出來的大氣透視在材質裡扣不回來（要負的 Emissive），所以預設 B。ROG 實拍過；倍率的算式已照引擎原始碼改正（見「第四輪 ROG 實拍」）；節點接不上時 B＝0 |
| 大氣透視距離 | 沒有上限（每像素查表） | three-atmosphere | r.SkyAtmosphere.AerialPerspectiveLUT.Depth 300、DepthResolution 64 | DefaultEngine.ini:41–42 | 未搬 | 已搬換算 | UE 預設 96 km；成本未實測 |
| 天空每像素算 | 每像素查表 | three-atmosphere sky.glsl | r.SkyAtmosphere.FastSkyLUT 0 | DefaultEngine.ini:44 | 未搬 | 已搬換算 | — |
| 雲的大氣透視 | 照雲前緣距離 | three-clouds | r.VolumetricCloud.HighQualityAerialPerspective 1 | DefaultEngine.ini:46 | 未搬 | 已搬換算 | 【提案】未實測 |

### 霧（takram haze）

| 網頁項目 | 網頁值 | 網頁出處 | UE 對應 | UE 出處 | 之前 | 之後 | 說明 |
|---|---|---|---|---|---|---|---|
| 霧濃度 | 3e-5×haze×remap(雲量, 0.2, 0.4)，1/m | src/render/VolumetricSky.ts:1873、takram clouds.frag:662–665 | FogDensity＝3e-4×haze×remap÷ln2（晴 1.731e-4） | AzrWebSky.cpp、AzrWeatherDirector.cpp:441 | 未搬 | 已搬換算 | 之前 0.002【提案】。UE 的 /1000 與 exp2 照引擎寫法推，未實測 |
| 霧的高度衰減 | exp(−高度×1e-3) | takram clouds.frag:665、680 | FogHeightFalloff 0.01÷ln2＝0.014427，基準海平面 | AzrWeatherDirector.cpp:442 | 未搬 | 已搬換算 | 之前 UE 預設 0.2 |
| 霧的反照率 | 0.9÷(0.5＋0.9)＝0.643 | takram clouds.frag:695 | 體積霧反照率 0.643 | AzrWeatherDirector.cpp:446 | 未搬 | 已搬換算 | — |
| 霧的相位 | 雲的雙瓣 HG | takram clouds.frag:693 | 體積霧 HG g＝平均餘弦 0.208；高度霧：前向瓣→Directional Inscattering（指數 4.25），後向瓣→各向同性 | AzrWeatherDirector.cpp:450、557–580 | 未搬 | 已搬換算 | UE 高度霧沒有 HG，是近似【提案】 |
| 霧的入射光 | 日光×相位＋天光/4π×skyLightScale，×0.643 | takram clouds.frag:691–695 | Fog/Directional Inscattering 顏色（照度×係數）、SkyAtmosphereAmbientContributionColorScale＝0.643×K/4 | AzrWebSky.cpp、AzrWeatherDirector.cpp:557–580 | 未搬 | 已搬換算 | 屬性名稱與 UE 天光貢獻的定義未實測 |
| 霧被雲遮住的部分 | shadowLength：雲影裡的霧沒有日光 | takram clouds.frag:683–693 | （UE 高度霧沒有雲影；體積霧有） | — | UE 做不到 | UE 做不到 | 體積霧範圍（6 km）以外做不到 |
| 遠景薄霧 DIST_HAZE | k 11.4×haze/0.4、max 0.375、sat 1.9、lift 0.45（只畫在場景，往地平線上 2° 天空色靠） | src/render/VolumetricSky.ts:57–82、1888 | 海面、島材質（`SkyDistHaze` 開）：光學厚度用平面大氣解析積分、天空色用 Sky Atmosphere View Luminance、拆成「底色×m＋Emissive」 | ue/Shaders/AzrHaze.ush、build_ground_content.py haze_nodes、MPC SkyHaze* | 未搬 | 已搬換算 | 第四輪。近似：有顏色的場景色相差最多約兩成（g++ 測）；海面的水體顏色乘不到 m（Single Layer Water）；兩個大氣節點在 Surface 材質未實測 |

### 日月

| 網頁項目 | 網頁值 | 網頁出處 | UE 對應 | UE 出處 | 之前 | 之後 | 說明 |
|---|---|---|---|---|---|---|---|
| 日光顏色 | 大氣頂 (1.474, 1.8504, 1.91198)×sunR2L → (1, 0.8939, 0.8777) | three-atmosphere runtime.glsl:408、AtmosphereParameters | SunWebColor：顏色 (1, 0.8939, 0.8777)、強度÷0.9153、不用色溫 | AzrWeatherParamTable.h:31、AzrWeatherDirector.cpp:352 | 未搬 | 已搬換算 | 之前 6500 K【提案】 |
| 日光照度（絕對值） | 相對值 1.7505（曝光 10） | three-atmosphere | SunIntensity 120,000 lux【提案】＋網頁曝光換算 | AzrWeatherParamTable.h:28 | 未搬 | 已搬換算 | 照度本身是【提案】，換算後畫面亮度只看比例 |
| 太陽視直徑 | 半徑 0.004675×3 弧度 → 直徑 1.6071° | src/render/VolumetricSky.ts:634 | SunDiskAngle 1.6071 | AzrWeatherParamTable.h:30 | 未搬 | 已搬一樣 | UE 同時決定陰影柔邊寬度（變軟） |
| 日盤亮度 | 總照度不變（÷π r²） | runtime.glsl:412–415 | UE 也是總照度不變 | — | 已搬一樣 | 已搬一樣 | — |
| sunK（場景日光倍率） | 只乘場景日光 | skyMood.ts、WorldView.ts:2339 | 平行光×sunK，雲與天空除回 | AzrWeatherDirector.cpp:367、428 | UE 做不到 | 已搬換算 | — |
| 太陽位置 | 緯度 24°、春分、時角 (h−12)·15° | AtmosphereCycle.ts solarLighting | NOAA、北緯 25.03°、3 月 20 日 | AzrWeatherParamTable.h:20–24 | 已搬換算 | 已搬換算 | 13:00 仰角差 < 1° |
| 夜空（漸層＋和物理天空的混合） | 天空像素＝mix(物理天空, renderNightSky ÷ 曝光, n)，n＝1 − ease((sin 太陽仰角＋0.15)/0.49)；夜空 mix((0.045, 0.070, 0.115), (0.021, 0.043, 0.079), √y)，地平線下 −0.055 以下只有底色。畫面上（色調映射前）＝夜空原值 | NightSky.ts:57–60、VolumetricSky.ts:656–663、skyLight.ts:44、AtmosphereCycle.ts:162 | 夜空球 M_AzrNightSky（Is Sky、跟著鏡頭、20,000 km）：Emissive＝mix(UE 天空亮度節點＋日盤節點, 夜空 × SkyNightToLum, SkyNightWeb)；SkyNightToLum＝2^(EV100 − 曝光補償)（網頁曝光 12.74 EV → 6,855） | AzrNight.ush、build_weather_content.py build_night_sky_material、AzrWeatherDirector.cpp:809 UpdateNightDome | 未搬 | 已搬換算 | 第七輪。算式 C++ 逐點比對最大差 2.4e-7。n ≤ 0.001 時球隱藏（白天和第六輪相同）。Is Sky 的行為未實測 |
| 星星 | 164 格、出現率 1%、依像素角大小反鋸齒；繞北天極（網頁 (0, 0.407, −0.914)）每小時 15°；清晰度 晴 1、多雲 0.24、雨 0 × 暮光 −3°～−8° | NightSky.ts:44–71、WorldView.ts:2263、2277 | AzrNight_Stars／AzrNight_StarDir 逐行照搬；SkyNightStars（天氣：陰、雷雨 0、霧 0.24【提案】）× 暮光 | AzrNight.ush、AzrWeatherParamTable.h:71 | 未搬 | 已搬一樣 | 像素角大小用 ddx＋ddy（網頁 fragmentAngle 同一式） |
| 銀河照片 | milky-way-eso（sRGB、flipY、橫向重複、縱向夾邊），pow(max(照片 − 0.003, 0), 0.72) × 0.625；清晰度 晴 1、多雲 0、雨 0 × 暮光 −12°～−18° | NightSky.ts:19–28、72–86 | T_AzrMilkyWay（tools/ue/convert_night_texture.py 轉 PNG，取 1 − v）、SampleGrad 經度接縫修正同網頁；SkyNightGalaxy（陰、雷雨、霧 0【提案】） | AzrNight.ush AzrNight_UE_Sky、build_weather_content.py import_night_texture | 未搬 | 已搬一樣 | uv 算法逐點比對過；照片匯入與 v 方向未實測。照片找不到時沒有銀河（網頁載入前也是黑圖） |
| 月盤與月暈 | 半徑 0.0094 弧度、亮面 lit／月海雜訊、月暈 exp(−0.34r)；月亮高度 smoothstep(−0.018, 0.12) | NightSky.ts:88–100 | 同一段照搬（畫在夜空球上）；UE 的大氣月盤不畫（月亮不是大氣光源） | AzrNight.ush | 未搬 | 已搬一樣 | 不分月相（網頁也一樣） |
| 月亮位置 | solarLighting(時刻＋11.1)：太陽 11.1 小時後的位置，整夜都在，不分月相 | WorldView.ts:2260 | MoonWebSchedule 1：UE 太陽星曆 +11.1 小時（同經緯度），受光比例 1 | AzrWeatherDirector.cpp:409 | 未搬 | 已搬換算 | 之前用真實月亮（2026-03-20 月相 2～5%、19:40 以後在地平線下 → 夜晚全黑的原因之一） |
| 月光照雲 | uMoonCol＝(0.70, 0.84, 1.15) × min(4, 0.1) × smooth(太陽 −6°～−12°) × smooth(月高)；每一步 (0.05＋(0.21＋0.54·多重散射(1.65τ))·e^(−0.53τ)) × 遠處 12 km 起漸弱，τ＝往月亮 3 步 | VolumetricSky.ts:813–819、1893–1898、138 | MPC MoonCloudLight（× 太陽照度 ÷ 1.7505）；AzrCloud_WebMoonRadiance（逐點比對 0 不符）＋AzrCloud_MoonDepth（CloudMoonMarch 2＝網頁完整介質，預設；1：3 步只取粗密度） | AzrCloud.ush:815–870、AzrWebSky.cpp WebMoonCloudColor | 未搬 | 已搬換算 | UE 的月光不進大氣 → UE 體積雲不會再自己算一次月光 |
| 月光照地面、海面 | 強度＝MOON_GROUND 0.24 × 白天日光（1.78）的比例 × 權重 × (1 − 0.8 storm)，顏色 (0.55, 0.68, 1.0) | skyLight.ts:106–111、WorldView.ts:72、2293 | 月亮平行光：WebMoonGroundLux【提案】＝0.24/1.78 × 0.6755/0.9134 × 權重 × (1 − 0.8 PostWebStorm) × UE 太陽 25° 的地面照度（120,000 lux → 約 9,000 lux）；顏色同網頁、不用色溫、不進大氣 | AzrWebSky.cpp、AzrWeatherDirector.cpp:483 | 未搬 | 已搬換算 | 【提案】真實滿月 0.1～0.3 lux；網頁曝光固定，月光要這麼亮畫面才和網頁同一個比例。要導演決定 |
| 月光的雲影（地面） | 太陽 −4° 以下雲影改沿月亮方向投影（45.24 版） | WorldView.ts:2296 | （沒有）：UE 的雲影只給大氣光源，網頁月光不能進大氣（不然會把夜空照亮） | — | 未搬 | 未搬 | 下一輪：要不要讓月亮進大氣、再把大氣的月光散射關掉（未實測有沒有這種設定） |
| 雲的夜間環境光 | aerial 合成：雲 ＋ (0.012, 0.021, 0.034) × 不透明度 × n ÷ 曝光（畫面上＝× 不透明度 × n） | VolumetricSky.ts:652–653 | MPC CloudNightAmbient＝同色 × n × SkyNightToLum，雲材質每一步 Emissive ＋ 這個 × 消光（積分 ≈ × 不透明度） | AzrCloud.ush:929 | 未搬 | 已搬換算 | 網頁這一份加在大氣透視之後，所以不乘 T段、並除掉 UE 之後會套的透射（ROG 第七輪：沒除時遠處的雲全黑） |
| 地平線光 | horizonBlend 一律 0（45.06／45.08 拿掉） | BlastLight.ts HORIZON_GLSL | （沒有） | — | 已搬一樣 | 已搬一樣 | 網頁畫面上沒有，不搬 |
| 夜晚的曝光 | 曝光一直是 10 × exp（夜空直接寫畫面值） | VolumetricSky.ts:55、651–663 | 固定 EV100 照舊（網頁模式），夜空、雲的環境光在材質裡乘 SkyNightToLum | AzrWeatherDirector.cpp NightDisplayToLum | 未搬 | 已搬換算 | 自動曝光模式 0 時用網頁模式的 EV【近似】 |
| 爆炸、點光源照雲 | CLOUD_PL_GAIN 0.005 等 | src/render/VolumetricSky.ts:137 | （沒有） | — | 未搬 | 未搬 | 預覽器的核彈；下一輪 |

### 天光（場景）

| 網頁項目 | 網頁值 | 網頁出處 | UE 對應 | UE 出處 | 之前 | 之後 | 說明 |
|---|---|---|---|---|---|---|---|
| 場景的天光 | 網頁場景用自己的燈（aerial.sunLight／skyLight 關） | src/render/VolumetricSky.ts:635 | UE 實體天光（SkyLight） | — | UE 做不到 | UE 做不到 | 網頁場景光照不是物理的，UE 只能用物理光 |
| 天光擷取有沒有雲 | 雲與霧的天光＝沒有雲的大氣照度 | runtime.glsl:394–410 | `SkyLightCaptureClouds` 開（UE 預設，第四輪改回）；雲自己的天光走網頁天光表（CloudSkyIrradiance 1），不受影響 | AzrWeatherParamTable.h、AzrWeatherDirector.cpp、build_weather_content.py | 未搬 | 已搬換算 | 【提案】開＝海面看得到雲的倒影、陰雨天地面被雲擋暗（網頁沒有＝只會更好）。第三輪關掉時海面沒有雲的倒影（實拍） |

### 曝光與色調

| 網頁項目 | 網頁值 | 網頁出處 | UE 對應 | UE 出處 | 之前 | 之後 | 說明 |
|---|---|---|---|---|---|---|---|
| 曝光 | EXPOSURE 10 × 天氣 exp | src/render/VolumetricSky.ts:55、300 | PostExposureMode 2：EV100＝log2(照度÷1.7505÷10)＝12.74；曝光補償＋log2(exp) | AzrWeatherParamTable.h:148、AzrWeatherDirector.cpp:489–492 | 未搬 | 已搬換算 | 之前自動曝光、exp 沒接。UE 曝光值＝1/2^EV，原始碼確認 |
| 色調映射 | PBR Neutral（0.76／0.15） | src/render/VolumetricSky.ts:284–300 | M_AzrWebTonemap（AzrPost.ush，取代 UE 色調映射） | AzrPost.ush:15、build_weather_content.py:584 | 未搬 | 已搬一樣 | 算式比對 0 差；材質接法（預曝光、sRGB）未實測 |
| renderer ACES 1.05 | 體積雲管線裡不作用（後製材質 toneMapped false） | main.ts:304–305 | UE 也不用 ACES（PBR Neutral 取代） | — | 未搬 | 已搬一樣 | — |
| 輸出色彩空間 | sRGB | main.ts:303 | AzrPost_SrgbOetf | AzrPost.ush:36 | 已搬一樣 | 已搬一樣 | — |
| Bloom／鏡頭光暈／暗角 | 沒有 | — | PostBloom 0、PostLensFlare 0、PostVignette 0 | AzrWeatherParamTable.h:156–160 | 未搬 | 已搬一樣 | 之前 UE 預設 0.675／1／0.4 |
| 白平衡、調色 | 沒有 | — | UE 預設中性（取代色調映射後不作用） | AzrWeatherParamTable.h:44 | 已搬一樣 | 已搬一樣 | — |

### 天氣與樣貌

| 網頁項目 | 網頁值 | 網頁出處 | UE 對應 | UE 出處 | 之前 | 之後 | 說明 |
|---|---|---|---|---|---|---|---|
| 晴、多雲、雨的雲與天空數值 | VOL_WEATHER＋VOL_V2 | src/render/VolumetricSky.ts:196–260 | WeatherOverrides | AzrWeatherParams.cpp:30–65 | 已搬一樣 | 已搬一樣 | — |
| 晴天 11 種樣貌的數值 | SKY_MOODS | skyMood.ts:21–34 | Moods() | AzrWeatherParams.cpp:71 | 已搬一樣 | 已搬一樣 | — |
| 樣貌自動輪換 | 預覽器每 5～9 分鐘換一種 | CloudView.ts:8 | （沒有，固定預設晴天） | — | 未搬 | 未搬 | 下一輪；導演要不要也問 |

### 海面

| 網頁項目 | 網頁值 | 網頁出處 | UE 對應 | UE 出處 | 之前 | 之後 | 說明 |
|---|---|---|---|---|---|---|---|
| 海水顏色 | waterColor #1d5682（線性 0.0123, 0.0931, 0.2232） | WorldView.ts:671 | OceanDeepR/G/B（Default Lit 退路的底色） | AzrWeatherParamTable.h:140–142 | 未搬 | 已搬一樣 | 之前導演程式寫 (0.01, 0.04, 0.07)【提案】蓋掉腳本的網頁值 |
| 海面反射與波紋 | three Water：rf0 0.2、反射 0.02＋0.98、uWave 2.2、distortionScale 3.2 | WorldView.ts:671–689 | UE Single Layer Water | README_ocean.md | UE 做不到 | UE 做不到 | 模型不同（預覽器沒有海：黑地面＋網格） |
| 預覽器網格 | 1 km #6f8fa8、10 km #d8e8f4、黑地面；不受光，顏色 hex/255 直接當場景值，之後吃大氣透視、曝光 | CloudView.ts:52–71 | `OceanGridWeb` 1：只走 Emissive（× EyeAdaptationInverse）、顏色 hex/255 原樣、`OceanGridBrightness` 1；不進底色與 Opacity（0＝第三輪舊畫法） | AzrOcean.ush AzrOcean_GridWebColor／GridEmissive、build_ground_content.py | 已搬一樣 | 已搬一樣 | 第四輪。差別：UE 格線下面是海（網頁是黑地面），格線是加在海上 |

## 換算公式（AzrWebSky.h／AzrCloud.ush）

- 雲的天光：網頁 `radiance += skyIrradiance/(4π)·skyGradient·skyLightScale`，`skyIrradiance`＝`GetSunAndSkyScalarIrradiance` 的「水平照度 E × 2π」→ E·g·K/2。UE（2026-12-22 第二輪起預設，`CloudSkyIrradiance` 1）：E＝網頁 three-atmosphere 的照度表（irradiance.bin 移植成 C++，`azrw::WebSkyIrradianceLux`）在 0～24 km 每 4 km 的值，寫進 MPC `CloudSkyIrr0`～`6`，材質依每一步的高度折線內插（＝網頁 `accurateSunSkyLight` 開時每一步查表、GPU 高度方向的雙線性）；地面反光用 0 km 那一格。舊做法（`CloudSkyIrradiance` 0）：E＝π·SkyUp（SkyLight 往正上方取樣，粗糙度 1）。Emissive＝消光×反照率（含 powder）×入射亮度。
- 雲的地面反光：(π·SkyUp＋(1−雲量)·SunGround)·0.3/π·exp(−消光·100 m)·1/(4π)·groundBounce，只在主雲層高度內、mip＜0.5。SunGround＝大氣頂照度÷0.9153×(1, 0.8939, 0.8777)×T(sin 仰角)×sin 仰角（T＝AtmosphereCycle.ts 的 `atmTransmittance`，海平面）。
- 霧：UE 消光（1/cm）＝FogDensity/1000·2^(−FogHeightFalloff/1000·高度 cm)、透射 2^(−∫) → FogDensity＝3e-4·haze·remap(雲量, 0.2, 0.4)/ln2、FogHeightFalloff＝0.01/ln2。
- 霧的入射光：前向瓣（權重 0.42、g 0.84）→ Directional Inscattering，指數 n＝(2g−1)/(1−g)＝4.25（平均餘弦相同），顏色＝照度·0.643·0.42·(n＋1)/(2π)；後向瓣（權重 0.58）→ 各向同性 照度·0.643·0.58/(4π)；天光 → SkyAtmosphereAmbientContributionColorScale＝0.643·K/4。
- 曝光：網頁畫面值＝10·exp·L網頁；UE 的 L＝L網頁·S（S＝UE 太陽照度÷1.7505）；UE 曝光值＝1/2^EV100（5.9 原始碼確認） → EV100＝log2(S/10)（120,000 lux → 12.74），exp 走曝光補償 log2(exp)。
- 色調映射：Khronos PBR Neutral（startCompression 0.76、desaturation 0.15）→ 夾 0～1 → sRGB OETF（three.js）。

## 還不一樣的地方（原因與補法）

1. **雲的自身陰影**：網頁 BSM 雲影圖（128²×3 層、35～70 km 淡出）＋往太陽 4 步；UE 用逐步往太陽取樣。UE 沒有 BSM，背光面的暗度不會逐點一樣。補法：只能在 ROG 並排調 CloudMs*（多重散射）與陰影取樣倍率。
2. **多重散射**：UE 最多 2 階，網頁 8 階；照引擎實際算式擬合的加權誤差 5%（tools/ue/cloud_ms_fit.py 的 C）。
3. **時間重建與抖動**：網頁 0.8 倍解析度＋自己的時間濾波（保留 96%、5 個標準差、9 點）；UE 用自己的 Volumetric Render Target 重建。R1 看到的顆粒、方塊馬賽克最可能在這裡；`r.VolumetricRenderTarget.*` 的定義不確定，這一輪沒改，要在 ROG 一個一個試。
4. **大氣透視倍率雲和場景共用**：網頁只乘場景（aerial×0.85），雲是完整的；UE 一個倍率同時管兩者。第四輪：`SkyAerialMode` 2（模式 B）在雲材質裡補（見下面「第四輪」），A／B／舊三種都可選，ROG 並排確認。
5. **米氏相位**（Cornette-Shanks vs HG）、**光譜換算**、**平面大氣 vs 球殼**：太陽附近光暈、地平線天空顏色會有小差。
6. **霧**：高度霧沒有 HG 相位（用前向 pow 瓣＋各向同性近似）、沒有雲影（網頁 shadowLength）；體積霧範圍（6 km）以內是物理的。
7. **遠景薄霧 DIST_HAZE**：第四輪搬到海面、島材質（近似，見 ue/Shaders/AzrHaze.ush）。**樣貌自動輪換**、**月光照雲**、**星星**、**爆炸照雲**：未搬（前兩項影響白天預覽器；後三項只影響夜晚或核彈）。
8. **雲的天光入射**：網頁用雲所在高度的大氣照度（Bruneton 表）。2026-12-22 第二輪起 UE 預設也用同一張表（附帶的 irradiance.bin；網頁開機時在 GPU 用同一組預設參數重算，兩者是否逐位元相同未驗證），依每一步高度內插；舊做法（SkyLight 擷取點往上取樣）留在 `CloudSkyIrradiance` 0 做 A/B。地面反光的往下透射仍用這一點的消光近似。
9. **海面**：UE Single Layer Water 和 three Water 是不同的模型，只有退路底色照搬。
10. **場景光照**：網頁場景用自己的非物理燈；UE 只有物理的日光與天光。

## UE 5.9 原始碼確認結果（ROG 2026-12-22 第三輪）

引擎路徑：`Engine/Shaders/Private/`、`Engine/Source/Runtime/Renderer/Private/`。「實拍」＝也用畫面確認過；沒寫的只讀了原始碼。

| 項目 | 結論 | 依據 |
|---|---|---|
| 雲自身陰影步數 | 是，min(10 × ShadowViewSampleCountScale, Shadow.ViewRaySampleMaxCount)；步距照 x² 分布，不是等距 | VolumetricCloudRendering.cpp:1780、VolumetricCloudComponent.h:237 |
| 太陽雲影圖兩個屬性 | 名稱都對（CloudShadowMapResolutionScale、CloudShadowRaySampleCountScale）。解析度＝512 × 倍率；**基本步數 16**，4 倍＝64 步，不是 256 | VolumetricCloudRendering.cpp:430、1896–1898 |
| 多重散射往鏡頭的透射 | **只有一條**（只在 ms＝0 更新），所以是 A 不是 B。但第 2 個額外階是 C³、O³，且每步積分用該階變小的消光 → 重新擬合成 0.53／0.386 | VolumetricCloud.usf SetupParticipatingMediaContext、積分迴圈 |
| Emissive 怎麼積分 | 是每公尺光源項、解析積分；但**每一階多重散射都各加一次**（共 3 次、消光各不同）→ 材質乘 AzrCloud_UE_EmissiveFix 抵銷（`azr.CloudEmissiveFix 0` 可關） | VolumetricCloud.usf 積分迴圈 `ScatteredLuminance = … + EmissiveLuminance` |
| SvPosition | 是像素座標，但是**雲自己的低解析度算圖目標**的像素，不是全螢幕像素；Mode 0 時一格約等於畫面 4×4 | VolumetricCloud.usf MainCS、TracingCoordToFullResPixelCoordScaleBias |
| 保守密度 | 只看 x（`.x <= 0`），y、z 不影響 | VolumetricCloud.usf |
| 相位混合 | lerp(G, G2, Blend)，Blend 是 g2 那瓣的權重，和網頁相同 | VolumetricCloud.usf SamplePhaseFunction |
| 消光單位 | 1/m（步長先換成公尺再乘） | VolumetricCloud.usf dtMeters |
| r.VolumetricRenderTarget.Mode | 預設 0 | VolumetricRenderTarget.cpp:34 |
| SkyLightEnvMapSample | **不能用**：只准 Surface 材質，Volume 編譯失敗（實拍）→ 改讀 View.SkyIrradianceEnvironmentMap | 內容腳本記錄檔 |
| 曝光換算 | UE 曝光＝**1/2^EV100**（鏡頭衰減預設 0.78，沒有 1.2）→ EV100＝**12.74**，不是 12.48 | PostProcessEyeAdaptation.cpp:107、378–392 |
| 色調映射材質預曝光 | PostProcessInput0 **已經**除回預曝光；材質再除一次就整片白（實拍）→ 拿掉。sRGB 要自己做 | HLSLMaterialTranslator.cpp:8322 |
| 霧 /1000 與 exp2 | 對 | SceneCore.cpp:405、HeightFogCommon.ush |
| 霧屬性、SkyAtmosphereAmbientContributionColorScale | 名稱都在；後者＝倍率 × SkyAtmosphereHeightFogContribution × 遠方天空平均亮度 | HeightFogCommon.ush:191 |
| 霧的方向光顏色 | UE 會**再乘太陽燈的亮度（lux）**；原本已經用 lux 算，等於亮了約 12 萬倍，太陽那側的雲、海面、地面整片白（實拍）→ 先除掉 | FogRendering.cpp:459 |
| 霧的鏡頭高度 | UE 把鏡頭夾在「霧基準＋655 m」內，高空時網頁霧多算十幾倍 → 基準高度跟著鏡頭換、濃度等價換算 | FogRendering.cpp MaxObserverHeightDifference |
| 霧與天光擷取 | 網頁的天光是沒有霧的大氣 → 霧不進天光擷取 | bVisibleInRealTimeSkyCaptures |
| SkyAndAerialPerspectiveLuminanceFactor | 屬性名稱對，乘在大氣光源照度上 | SkyAtmosphereComponent.h:153、SkyAtmosphere.usf |
| FastSkyLUT 0 | **不能和 0.238 的大氣透視一起用**：天空像素會走大氣透視表、一起被 0.238 壓暗約 4 倍（實拍）→ 改回 1 | SkyAtmosphere.usf FASTAERIALPERSPECTIVE_ENABLED |

## 一次改一項的實拍對照（ROG 2026-12-22 第三輪，晴天為主；顯示卡時間不是獨占量測）

| 項目 | 看到的 | 選用 |
|---|---|---|
| 多重散射 0.46/0.244、0.38/0.204、0.6/0.204、0.53/0.386 | 0.6 最亮最平、明暗對比最小；0.38 和 0.46 接近；0.53/0.386 受光面和 0.46 差不多、暗面最深、立體感最好 | 0.53/0.386 |
| Emissive 修正（步數 5.33 對 21.35 倍） | 沒修正時暗面整片亮藍，換步數暗面亮度差約 9～13%；修正後雲塔暗面差約 2～3%。雲裡鏡頭修正後仍差約 15～22%（日光的多重散射也跟步長有關） | 修正開 |
| CloudSkyIrradiance 0/1/2 | 0 暗面偏青灰；1 偏藍、最深；2 偏藍、比 1 亮一點（雲塔暗面 RGB 79,98,137 對 65,87,129） | 維持預設 |
| CloudShadowSamples 1／6.4／25.6 | 1 倍雲面像挖空的白斑；6.4 和 25.6 幾乎看不出差別。雲塔 43／58／121 ms，10,000 ft 平視 48／62／104 ms | 6.4 |
| CloudDetailDither 開關 | 這兩個機位看不出差別（遠雲橫紋兩邊都沒看到） | 維持預設 |
| DistanceToSampleMaxCount 50／150 | 50：雲裡有一條水平亮帶、顆粒少；150：亮帶消失、顆粒明顯變多 | 50 |
| VolumetricRenderTarget.Mode 0／1 | 進雲直條紋兩邊都有；1 顆粒較少，但連拍相鄰張的變動較大，61 → 127 ms | 0 |
| 曝光模式 2（網頁）／上一輪固定曝光 | 舊的整體偏暗；網頁曝光亮度較接近網頁圖 | 2 |
| 多雲暗面偏藍 | 天光造成：`CloudSkyGrey` 1 就變中性、`CloudSkyLight` 0 就不藍；地面反光、多重散射不是原因。網頁晴天圖的雲暗面也是藍的（多雲沒有網頁圖可比） | 不改 |
| 高空薄雲太灰 | powder 造成：`CloudPowder` 0 就變白；雲量、天光、大氣透視不是主因。算式和網頁相同，網頁 30,000 ft 圖裡近處的薄雲也偏灰 | 不改 |

## 這一輪改的檔

- `ue/Shaders/AzrCloud.ush`：天光、地面反光移植成 Emissive（`AzrCloud_UE_WebAmbient`，`CloudWebAmbient` 開關，AO＝0）。
- `ue/Shaders/AzrPost.ush`（新）：PBR Neutral＋sRGB。
- `ue/Source/AzrWeather/Public/Core/AzrWebSky.h`、`Private/Core/AzrWebSky.cpp`（新）：日光顏色、大氣透射、地面日光照度、霧、曝光的換算。
- 參數總表：新 `SunWebColor`、`SunCloudShadowStrength`、`SunCloudShadowOnAtmosphere`、`SkyLightCaptureClouds`、`SkyGroundAlbedo`、`FogFromWebHaze`、`CloudWebAmbient`、`PostWebTonemap`；預設改成網頁值：`SunDiskAngle` 1.6071、`OceanDeepR/G/B`、`PostExposureMode` 2（網頁）、`PostBloom`／`PostLensFlare`／`PostVignette` 0。天氣：雲影濃度照 CS_K；雨天拿掉【提案】霧濃度 0.01（網頁雨天沒有另外的霧）；陰、雷雨、霧天維持原本的 UE 霧。
- MPC 新向量 `SunGroundIlluminance`；`ue/Config/AzrWeather_MPC.json` 重新產生。
- `AzrWeatherDirector`：上面這些參數套到 UE（不確定的屬性用名稱設值，找不到只警告）；`AzrShotRunner`：網頁曝光模式不再被改成固定 EV。
- `build_weather_content.py`：雲材質接 Emissive、SkyLight 取樣、`SunGroundIlluminance`；VAO 地面反光與灰階模式關；新建 `M_AzrWebTonemap`；關卡的大氣地面反照率、雲不進天光擷取。
- `DefaultEngine.ini`：大氣透視表 300 km／64 格、每像素天空、雲的高品質大氣透視【提案】。
- 測試：`tools/ue/cloud_parity_test.cpp`（Emissive 與網頁算式、AO＝0、PBR Neutral 與網頁機械取出的 `neutralTone`、sRGB）、`tools/ue/weather_params_test.cpp`（AzrWebSky 與新預設）。

## 第四輪（2026-12-22，雲端改程式；ROG 實拍結果在本節最後）

| 項目 | 做法 | 驗證 |
|---|---|---|
| O1 空層不取樣 | `CloudSkipEmptyLayers`（預設開）：濃度倍率 0 的層不取樣。亂流位移會用到倍率 0 的層的粗密度（高度比例 < 0.3 那一段），那一段照算；主雲層雲層頂以上照算（雲塔泡泡在高度比例夾 1 時可能還有密度） | g++：7 種天氣 × 5 種高積雲／卷雲量、279 萬點 × 2 條路徑，消光／反照率×消光／Emissive 和舊做法逐位元相同；主材質要算的點少 30.3% |
| Emissive 校正的光線長度 | 用 UE 雲層元件實際的下界與厚度（MPC CloudLayerBottomKm／CloudLayerHeightKm，含 +300 m 與平面餘裕）與 UE 大氣的星球半徑（新 MPC SkyPlanetRadiusKm），不再用材質三層範圍與寫死的 6,360 km | g++：解析幾何值、元件範圍＝材質範圍時和舊做法相同 |
| 海面網格 | 網頁畫法（只 Emissive、hex/255、亮度 1），`OceanGridWeb` 0＝舊畫法；舊 MPC 資產的 OceanGridBrightness 0.5 由腳本換成 1（只在還是 0.5 時） | g++：粗／細線顏色＝hex/255、不進 Opacity 與底色 |
| 遠景薄霧 | 見上表 DIST_HAZE 列 | g++：光學厚度＝數值積分（3.7e-7）、灰色場景 UE 拆法＝網頁原式（3e-7）、有顏色時最多差 20% |
| 天光擷取包含雲 | 預設改回開 | — |
| 雲的大氣透視 | 見上表大氣透視強度列（模式 B 預設） | g++：「材質補一段＋UE 套 AP(s·d)」＝AP(d)（同一條視線上的連乘關係，1e-7） |
| 診斷開關 | `CloudDebugNoiseSwap`（3D 雜訊 pos.xzy）、`CloudDebugWeatherOnly`（只用粗密度 CD.y） | 只編譯；用法見 ue/docs/rog-round4-ab.md |
| 截圖清單 | 每張可加 `exec`（例如 profilegpu）；params／cvars 原本就可以 | weather_params_test |

### 第四輪 ROG 實拍與引擎原始碼確認（2026-12-22，UE 5.9.0；速度都不是獨占量測）

- Sky Atmosphere Aerial Perspective（雲材質）、View Luminance（海面、島材質）兩個節點都接得上、編譯過；輸出已除掉預曝光（MaterialTemplate.ush）。只有舊的材質翻譯器會開 MATERIAL_SKY_ATMOSPHERE，新的（MIR）不會。
- **模式 B 原本的前提不對**：大氣透視倍率 s 乘的是實際路徑上的光學厚度（SkyAtmosphere.usf:651），不是「距離 × s 再查表」。改成只取這一點，由著色器換算 T(1)＝T(s)^K、S(1)＝S(s)(1−T^K)/(1−T)（AzrCloud.ush AzrCloud_UE_AerialSegRGB）。分色用固定比例近似（紅 0.42、綠 0.80、藍 1.78），是近似值，沒有逐項和引擎核對。
- **進雲直條紋**：原因是顯示卡雙線性過濾的權重只有 8 位元。天氣圖的模糊層一格幾公里，每階十幾到三十幾公尺，天氣圖又是上下一樣的 2D 圖，近看就成直條。對策 `CloudPreciseNearKm`（預設 4 km）：近處的模糊層用浮點數自己內插。欄方向條紋量 0.94 → 0.27，只看天氣圖時 1.05 → 0.12；拿掉 3D 雜訊條紋還在、換畫面重建模式條紋不變。成本：雲內 43.1 → 45.3 ms、10,000 ft 平視 63.7 → 65.6 ms。
- `CloudSkipEmptyLayers` 0／1：兩張差異和同設定重拍的雜訊一樣大（10,000 ft 平均 0.49／255，都不是 0），時間也沒差（76.2／76.1 ms）。
- `r.VolumetricCloud.EmptySpaceSkipping`：存在，預設 0；我們的材質沒有它要的輸出，開關沒有差別。
- `SkyLightCaptureClouds` 1：海面的雲倒影回來了。海面倒影上有規律的網點紋，還沒處理。
- 雲影圖：解析度 1 倍時雲影位置和 2、4 倍不同（2、4 倍一致），保留 2。取樣 4 → 2 省約 13 ms，但雲影邊緣最大差 36／255（99.9% 差 10，雜訊 3），不算畫面不變，沒有採用。
- 雲最深處的藍：UE 第 470 格約 (45,76,128)，網頁 5,000 m 雲內 36 km 處約 (51,85,149)，網頁本來就藍，不改。位置不是同一點，只能比色調。
- GPU（profilegpu）：雲影圖 18～22 ms，主雲 15 ms（雲內）～50 ms（10,000 ft 平視）。陰影步數 6.4／3.2／1 → 76／65／54 ms。HighQualityAerialPerspective、逐點大氣透射、CloudWebAmbient、SkyAerialMode 差都在 1 ms 內。
- 還有的差別：地平線一條淡褐色細線（追蹤距離 300 km 也還在）；30,000 ft 俯視時海和島比網頁亮、偏藍。
- 未實測：網頁遊戲本體的海和 UE 網格亮度的比較；MPC 改預設值會不會自己重編；`tools/ue/cloud_parity.py`（這台沒有 g++）。


## 第五輪 ROG 實測（2026-12-22～23，時間都不是獨占量測）

- **可重現拍攝**：`-AzrAlign=192`（即時天光擷取 12 格一循環、雲抖動 64 格的公倍數）＋固定時間步、風 0。多數機位同設定重拍逐位元相同；有島、有海面的幾個機位剩零星像素差（最大 12／255）。關掉 Lumen 後晴天 3 個機位、多雲 mid／hi／hidown 差 0，多雲 low／down／lowdown 剩 24～177 個像素差 1～3，來源沒查出來。
- **引擎原始碼 4 件**：① 空白區跳過（VolumetricCloudRendering.cpp:302）要材質另一個自訂輸出，我們沒有 → 開關沒作用。② 主視線、自陰影、雲影圖都先讀保守密度，≤0 就跳過（VolumetricCloud.usf 861、994、2192）。③ 色調映射前的後製，輸入輸出的 PreExposure 引擎都自己處理（PostProcessMaterialShaders.usf:389），材質不可再乘。④ 受光材質開 bAllowNegativeEmissiveColor 會編譯錯誤（MaterialShared.cpp:6676）→ 海面、島維持 Emissive ≥ 0。
- **CloudTopEarlyOut**：關 Lumen 時，重拍差 0 的機位開關差也是 0；其他機位開關差不大於重拍差。時間中位數 30,000 ft 俯視 65.8 → 65.3 ms、10,000 ft 65.6 → 64.3 ms。維持 1。
- **海面網點紋**：原因是固定方向的平面波紋整片同步，倒映雲時排成格子（關倒影或擷取不含雲就消失；換擷取解析度、取樣數、時間切片都還在）。修法：每道波紋各用雜訊推相位、分片強弱（AzrOcean.ush），格子消失。海面因此多幾次雜訊運算，成本未單獨量。
- **地平線淡褐線**：原因是 UE 高度霧。① 網頁在鏡頭高度密度 < 1e-7 時完全不畫薄霧（晴天約 15,700 ft 以上），UE 沒有這個門檻 → 加 `WebHazeCutoff`（淡出是【提案】）。② 天光項原本交給 SkyAtmosphereAmbientContribution，量太少，1,000 ft 是褐色帶 → 改成照網頁直接算進霧的顏色，日光改用不乘 sin 仰角的 scalar 照度。1,000 ft 變成和網頁一樣的淡色細線。
- **SkyHazeMode 1 不採用**：後製讀不到雲的距離，把遠處海面的霧蓋在雲上，10,000 ft 平視會切出一條橫線。預設 0。
- **30,000 ft 偏亮偏藍**：兩個原因。
  1. 網頁最後還有一道電影調色（PostFX.ts:187 setLook：對比 1.14、飽和度 1.16、陰影／亮部分色、暗角 0.22），UE 一直漏掉 → 新增 `PostWebLook`（預設開）、`PostWebStorm`。第四輪以前說「網頁沒有暗角」是錯的。
  2. **網頁雲預覽器的參考圖本身不對**：大氣透視的 cameraNear 只在建立時抄一次（10,000 ft 時 12.192），自由視角的 near 會跟高度變（FreeCamera.ts:162，30,000 ft 是 36.576、1,000 ft 是 1.219）。30,000 ft 的海面距離被算短（實際約 16 km、讀到約 4.7 km），薄霧太淡；1,000 ft 相反。把 near 寫對再拍，30,000 ft 的海和 UE 一樣是飽和的藍。遊戲本體 near 是 3／5（CameraController.ts:175），也可能有同類誤差，未實測。網頁程式沒有改。
- **4 km 近處分界**（CloudPreciseNearKm 4／8／50）：雲內幾乎相同（最多 69 個像素差 2），飛進雲 120 格最大差 5；看不到分界，維持 4。
- **HighQualityAerialPerspective** 0／1：30,000 ft 最大差 28、平均 0.07，時間 71.9／72.2 ms，維持 1。
- **profilegpu**：雲影圖 18.4～20.7 ms、主雲 34.5～36.2 ms，其他每項約 1 ms 以下，整格 61.8～65.1 ms。
- 還有的差別：陰天 30,000 ft 平視，雲海在地平線前就斷掉，露出一條深藍色的海。同樣用預覽器的黑海面比，1,000 ft、10,000 ft 俯視的海 UE 偏青綠、網頁偏藍，原因沒查。
- 未實測：天光擷取時間切片 2；晨昏、夜晚的電影調色；`tools/ue/cloud_parity.py`（這台沒有 g++，著色器有改，要在雲端跑）。

ROG 要拍的對照組與 GPU 時間量法：`ue/docs/rog-round4-ab.md`。

## 第六輪（2026-12-23，雲端；ROG 實測見下一節）

- 黑海偏青綠：數值重現兩條管線（`tools/ue/sea_colour_check.py`），確認是網頁天空散射光的光譜換算（sky2lum ÷ sun2lum）UE 沒有 → `SkySpectralFix`。其他候選（米氏相位、大氣透視倍率、起點 0.1 km、薄霧拆法）都 < 1°、偏藍方向。
- 陰天 30,000 ft 雲海斷在地平線前：追蹤 150 km 時斷在水平線下 2.1° → `CloudTracingHighKm` 300（只在雲頂以上，步長不變粗、球殼不加厚）。
- 雲影圖：沒有找到能證明「畫面不變」的省法；`AZR_CLOUD_EXT_ONLY` 診斷材質量編譯器有沒有把反照率、Emissive 從雲影圖刪掉。
- ROG 要拍的對照組：`ue/docs/rog-round6-ab.md`。

## 第七輪（2026-12-23，雲端：夜晚）

**夜晚為什麼全黑（數值）**：
- 網頁的夜空直接寫「畫面值」：天頂 (0.021, 0.043, 0.079)（亮度 0.040）、地平線 (0.045, 0.070, 0.115)（亮度 0.068），曝光一直是 10 × exp、不跟著變。
- UE 的網頁曝光模式 EV100＝log2(120,000 ÷ 1.7505 ÷ 10)＝12.74 → 畫面值 1 ＝ 6,855 cd/m²。要畫出網頁的夜空，UE 的天空要有 270～470 cd/m²。
- UE 第六輪的夜空只有物理大氣：太陽 −10° 以下關燈；月亮是真實星曆（2026-03-20 受光 2.4～4.8%，0.3 lux × 0.024 ≈ 0.007 lux，19:00 仰角 4.4°、約 19:40 以後在地平線下）。照出來的天空 ≤ 約 1e-3 cd/m² → 畫面值約 1e-7，比網頁暗 6 個數量級＝全黑。
- 海面格線的 Emissive 乘了 EyeAdaptationInverse（和曝光無關），所以只剩格線。自動曝光也救不回來：月亮在地平線下（或月相 2%）時沒有光，而且格線本身會把直方圖拉住。

**這一輪搬的**（逐項見上面「日月」表，第七輪那 11 列）：網頁夜空（漸層、星星、銀河、月盤月暈）用夜空球照網頁的混合方式畫；網頁的月亮位置；月光照雲（網頁算式）；月光照地面（【提案】換算）；雲的夜間環境光；暮光連續（夜晚程度、星星、銀河的淡入都照網頁的太陽仰角曲線，球在 n ≤ 0.001 時才隱藏）。

**1,000 ft 黑海比網頁暗（UE (0,3,13)、網頁 (0,13,39)）**：`tools/ue/sea_colour_check.py` 第七輪段落。
- 兩條管線在模型裡（天空相同時）只差 1%；UE 大氣透視的 0.1 km 起點只影響 2.4%；網頁預覽器的「海面距離算錯 ×10」假說會讓網頁亮 6.9 倍、顯示 (57,74,81)，不是實拍的網頁圖 → 排除。
- 1,000 ft 的黑海約 89% 來自遠景薄霧「往地平線上 2° 天空色抬」的那一份（F × 0.45 × 天空亮度）。第六輪已確認 UE 的天空色節點＝UE 自己的天空，所以最可能是「UE 地平線上 2° 的天空」本身比網頁暗。雲端沒有網頁那個角度的實拍值，**沒有證明，不修**。ROG 要拍的見 `ue/docs/rog-round7-ab.md` 第 4 組。

ROG 實測結果見最後一節；當時要拍的清單： `ue/Source/AzrWeather/README.md`「未實測」第七輪那一條與 `ue/docs/rog-round7-ab.md`。

## 第六輪 ROG 實測（2026-12-23，時間都不是獨占量測）

- **天空色節點**（`SkyHazeDebug` 1，關雲、關霧、關電影調色）：海面＝同一張圖地平線上 2° 的天空，差 ≤ 1／255；開 `SkySpectralFix` 後兩邊一起變（10,000 ft (190,223,245)→(206,227,245)）。方向、單位、光譜都對。
- **`SkySpectralFix` 維持 1**。黑海往下 35° 的海面中央（沒有島的位置）：10,000 ft 晴 (16,75,110)→(35,72,103)，網頁 (33,81,130)；色相 202°→207°，網頁 210°。多雲 (30,90,129)→(53,89,122)，204°→209°（多雲的網頁圖沒拍）。12 個機位的天空、遠雲沒有變差。
  - 1,000 ft：晴 (0,11,22)→(0,3,13)，網頁 (0,13,39)。色相 210°→226°（網頁 220°），但比網頁暗；雲端推測是 UE 大氣透視從 0.1 km 才開始算，沒有實測。
  - `SkyAerialLinearFix` 補正後仍沒有看得出的差（≤ 1／255）。
- **`CloudTracingHighKm` 維持 300**。1,000、10,000 ft 共 4 個機位（關 Lumen）：晴天 0／300 差 0；多雲 10,000 ft 平視差 0，另 3 個機位差最多 4／255、38～406 個像素，同設定重拍也有最多 4／255、19～189 個像素。
  - 30,000 ft 平視的地平線：晴、多雲的缺口補滿；陰天的帶子 22 → 10 像素（500 km 約 5～7 像素）。
  - 時間：陰 30,000 ft 平視 58.8 → 74.1 ms（多約 15 ms）、陰往下 35° 38.2 → 39.8 ms、晴往下 35° 69.4 → 76.9 ms。
  - **換模式會跳**：往下降時海面的雲倒影跳一格。原因是天光擷取和主畫面共用 `DistanceToSampleMaxCount`（VolumetricCloudRendering.cpp:1782），距離乘 2、倒影步數沒乘 → 倒影步長變粗。改成倒影步數、上限一起乘 k 後，晴、陰消失，多雲剩約一半（畫面平均差比平常一格多 0.36／255，原本約 0.7）。
- **陰天那條深藍色海面的主因是霧，不是距離**：陰、雷雨還用【提案】的 UE 高度霧（`FogFromWebHaze` 0），那個霧把遠處的海染成深藍（關 `r.Fog` 就消失；1,000 ft 的地平線也有同一條深藍線）。陰、雷雨改成和雨天一樣照網頁的霧，1,000、30,000 ft 都消失。「霧」天氣沒有動。
- **雲影圖沒有「畫面不變」的省法**：`AZR_CLOUD_EXT_ONLY` 1 的雲影圖 17.4～19.2 ms，正式材質 18.0～19.9 ms，差 0.5～1.2 ms，同設定兩次也差 0.7～0.9 ms。編好的著色器：雲影圖 4,465 個指令、主畫面 11,256 個；雲影圖那份沒有大氣透視貼圖、也沒有天光緩衝 → 編譯器已經刪掉。
  - 只供選擇（畫面會變）：取樣 4 → 3 省約 7 ms，最大差 52／255；解析度 2 → 1.5 省約 10 ms，最大差 96／255。沒有採用。
- **晨昏**（晴，6:18、17:12、17:54）：第五輪的電影調色套上後正常，日出日落偏橘。5:42、18:24 已經接近全黑（見下一項）。
- **夜晚有問題，還沒修**：太陽下山後畫面全黑，只剩海面格線發亮。UE 用白天的固定曝光（約 EV14），真實亮度的月光和夜空低太多；網頁的夜空、地平線光、海面底色是除以曝光後另外畫的（NightSky.ts、VolumetricSky.ts:651～675），UE 沒有搬。改自動曝光 19:00、22:00 也還是黑。格線的亮度抵銷了曝光，所以不會跟著變暗。
- 未實測：多雲的網頁黑海參考圖；陰天 500 km 的時間；夜晚的雲。

## 第七輪 ROG 實測（2026-12-23，時間都不是獨占量測，只供參考）

- **編譯、匯入一次過**：兩個 content 腳本沒有【失敗】；Is Sky 材質、大氣節點、銀河貼圖都有接上。單元測試 217 項全過。
- **白天沒被改到**：13:00 和第六輪用可重現的拍法比，晴天 4 個機位差 0；正式 12 張平均差 0，最多 6／255 的零星幾點（同設定重拍也有）。夜空球剛出現的那一刻（16:36）開、關平均差 0.03／255，不會跳。
- **夜空和網頁同時刻比**（10,000 ft 平視，雲上方的天空中位數）：22:00 UE (14,40,84)、網頁 (14,39,84)；19:30 (23,47,90)、(19,42,87)；00:54 (10,38,81)、(16,40,84)。銀河的位置、方向、月亮的位置都對得上，沒有左右或上下顛倒。
  - 18:24、18:48 的 UE 少一點紅：(1,35,76)、(7,36,77)，網頁 (14,41,86)、(18,42,88)。看起來稍微偏藍綠，沒有修。
- **雲、霧、天光**：雲擋得住星星和月亮；關霧時夜空一樣（沒被霧蓋到）；關夜空球天空變 (0,0,0)。天光擷取拍得到夜空，但很弱：海面 (0,3,28)→(0,6,34)、島 (1,32,24)→(4,36,30)。
- **修掉：夜晚遠處的雲全黑**。網頁的夜間環境光是在雲吃完大氣透視之後才加（VolumetricSky.ts:653），UE 版放在大氣透視之前，遠處被吃掉。改成不乘透射、並除掉 UE 之後會再套的那一份。地平線附近最暗的雲 (0,0,0)→(0,11,31)，網頁 (0,12,38)。
- **`CloudMoonMarch` 預設改 2（＝網頁）**。22:00 晴 10,000 ft 平視整格的顯示卡時間（3 次）：0＝39.4、1＝47.9、2＝49.1 ms。1 和 2 差約 1.3 ms，但 1 的雲比 2 暗（同一塊雲 (28,45,75) 對 (41,58,89)），0 沒有立體感。
- **月光照地面（`MoonWebGround`，沒有改預設）**：22:00 往下 35° 島中央：0.12＝(0,18,13)、0.24＝(0,31,26)、0.48＝(9,50,46)；同機位 13:00＝(160,211,134)。0.24 時島看得出山形、比天空暗。**和網頁的真地形沒有比到**：預覽器沒有島；用內建瀏覽器進網頁遊戲關卡時頁面卡住超過 3 分鐘，放棄。要不要維持約 9,000 lux 等導演看圖決定。
- 18:24、18:48、05:42（太陽剛下山、月光還沒開始）UE 的島幾乎全黑，網頁這時的地形亮度沒有比到。
- **1,000 ft 黑海比網頁暗：原因縮小，沒有修**。不是「地平線上 2° 的天空比較暗」，是顏色不同。關雲後同一個角度（地平線上約 2°）：網頁 (231,244,253) 偏藍，UE (255,255,244) 偏黃；往上到約 11° 還差一點，越高越接近。薄霧拿這個天空色、再把飽和度 ×1.9，所以 UE 的海少了藍和綠：海面同一列的線性亮度 UE ÷ 網頁＝紅約 1.0、綠 0.5～0.75、藍 0.3～0.5。`SkyHazeDebug` 1 和關雲後的天空同方向接近（1,000 ft：右側 (237,239,224) 對 (246,244,228)）。下一輪要查：UE 近地平線的天空為什麼偏黃（還沒找到是哪一項）。
- **未實測**：雨、陰、霧、雷雨的夜晚；多雲夜晚和網頁並排；月光的雲影（UE 沒有，網頁有）；獨占顯示卡的效能。

## 第八輪（2026-12-22，雲端，全部未實測）

- **地平線上 2° 偏黃：大氣參數不是原因**（`tools/ue/sky_horizon_check.py`）。網頁 Bruneton 表和 UE Hillaire 2020（照我們給 UE 的參數用 Python 重做）在 1,000 ft、地平線上 2°：網頁 (236,249,255)、UE (239,250,254)，亮度 ×0.95、B/R ×0.96；米氏外插、相位函數的影響都 < 1%。實拍的 UE 天空 (255,255,244)、節點 (237,239,224) 比模擬黃很多，差在模擬以外（懷疑：天空 LUT 在地平線的解析度、高度霧蓋到天空、接近白色時的色調映射；A/B 見 `rog-round8-ab.md` 第 2 節）。
- **薄霧天空色改用網頁查表**（`SkyHazeSkySource` 1，表 `AzrWebSkyHazeTable.inc`：高度 0～16 km 17 格、太陽 −30°～90° 每 2°、相對方位每 22.5°）。查表和 Python 直接算的差 < 2%（`weather_params_test`）。海整體偏暗（海／天空約只有網頁的 1/4.5）的原因還沒找到，換天空色不一定會變亮。
- **暮光、夜裡的島**：搬網頁 HemisphereLight（`SkyGroundNightAmbient`），夜裡約 307 lux（月光照地面的 3.4%），白天 0。網頁平面地形的補償 gk（WorldView.ts:2348）沒有搬。
- **月光雲影**：Light Function `M_AzrMoonCloudShadow`（`MoonCloudShadow`），算式照網頁 linear.ts cloudShadow；光學深度用天氣圖粗密度往月亮步進【提案】。

