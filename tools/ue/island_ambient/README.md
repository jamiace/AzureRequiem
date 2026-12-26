# 島的天光遮蔽圖（azr.IsleAmbient，預設 0）
關掉 Lumen 時的替代：島自己把天擋掉幾成，預先算成一張 1024 的圖。**還沒在 Unreal 編譯、實拍、量毫秒**；數值都是【提案】。

- 要的東西：影子裡看得到溝和稜、不比開著 Lumen 時黑。太陽怎麼動都不用重算；島的形狀（height.bin）換了才要。
- 每格存四個數（平均＋方向），材質用自己的法線換算「看得到幾成天」。和直接打 1,024 條光線比（法線故意歪 27 度）：緩坡平均差 .005、陡坡 .009、崖壁 .012；不算遮蔽是 .091、.163、.226。直接用球諧投影會一律偏暗 1～4%，所以改用最小平方求那四個數。
- 天光：接材質的環境遮蔽，引擎的天光自己會乘。補光（`AzrIsland_DayFill`）：乘「這裡 ÷ 附近 1 km 的平均」，整片平均不變，影子不會變黑。補光的倍率、顏色由影子那組定，這裡不動。
- 對面坡彈過來的太陽光**不做**：影子裡它只有天光的 0～1.4%（中位，太陽 15～30 度），九成的點在 6.4% 以內（底色反照率當 .10 算）。最窄的谷底有 1% 的點到 20%。
- 中午沙灘後的崖腳（攝影大師要求補算，沙 .40、草 .08）：反彈光是天光的 13～17%（中位），九成的點在 28% 以內，四分之三來自沙灘；但那些點幾乎都曬得到太陽，加上太陽光以後只佔總亮度的約 3%。唯一會看出來的是那裡的樹蔭、機影底下，要在遊戲裡看。
- 少了什麼：Lumen 還管樹底下、飛機貼近地面時的互相遮蔽，這張圖沒有樹。`r.AmbientOcclusionLevels 0` 和 `-1` 要各拍一次，看樹腳要不要靠引擎的螢幕遮蔽。F-14 機身和海也要一起看關掉 Lumen 有沒有變。

## 怎麼跑
1. `python tools/ue/make_island_ambient.py <island_rock.py 輸出的 height.bin> D:/Azure_Unreal/ue_import/island_ambient`（會核對著色器裡的位置常數）
2. `build_ground_content.py`（MPC 多一個 IsleAmbient）→ `build_island_real.py`
3. 比：`azr.IsleAmbient 0; r.Lumen.DiffuseIndirect.Allow 1; r.Lumen.Reflections.Allow 1` 對 `azr.IsleAmbient 1; r.Lumen.DiffuseIndirect.Allow 0; r.Lumen.Reflections.Allow 0`。**不要兩個都開**，會暗兩次。
4. 離線小樣：`AZR_AMB=T_AzrIsleAmb.png AZR_FILL=1 python tools/ue/island_preview/run.py …`；加 `AZR_AMB_BASE=1` 是補光不變的對照。三個機位影子平均 1.00～1.01 倍。這只證明平均不變，不是和真的 Lumen 比。
