# 機砲、飛彈、鎖定、打靶場：網頁版／現在

導演 12-27：「你到底是在做遊戲還是只是做雲？」玩法和數值以網頁版為準，沒有自己訂的數字；刻意不同的列在第三節。

- 規則：`Sim/`（`AzrSim` 一步的流程、`AzrWeaponSystem` 武器和鎖定、`AzrRange` 打靶場、`AzrAircraft`），逐行搬自 `src/game/`
- 接線：`Game/AzrCombat`（按鍵 → 模擬 → 畫面），`Game/AzrArms`（飛彈和標靶的模型）
- 鎖定框、兵裝列、準星：`Hud/AzrCombatHudCore`（搬自 `src/ui/CombatHUD.ts`）
- 曳光彈、尾焰、尾煙、熱焰彈、砲彈火花、水花：`Core/AzrFxCore.h`、`AzrBoom.cpp`（搬自 `src/render/Effects.ts`）
- 按鍵：`Input/AzrSticks` 的 `CombatKeys`（搬自 `src/input/Input.ts`）
- 飛行仍由 `AAzrJetPawn` 算；飛彈、砲彈、標靶、鎖定被山擋住，讀的山高是 `AAzrIslandActor::LandHeightM`，和飛機撞地同一份

## 網頁版數值／現在數值

武器表由網頁版的資料檔自動產生（`AzrSimData.generated.h`），不是手抄。`weapon_parity_test.cpp` 讓兩邊跑同一段操作 4,200 步，34 萬個數值不符 0，位置最大差 0.00000002 公尺。

| 項目 | 網頁版 | 現在 |
|---|---|---|
| 機砲 | 每秒 25 發、初速 1,100 m/s、飛 1.7 秒、有效 6,000 ft（1,829 m） | 一樣 |
| 機砲傷害、散布 | 3.4 × 1.5（玩家）、.0035 弧度 | 一樣 |
| 準星 | 有效射程 × 1.4 內出現，自動移到前置點 | 一樣 |
| 標準飛彈 MSL | 鎖定 12,000 ft、半角 20 度、1 秒、最快 880 m/s、2 發、裝填 3.2 秒 | 一樣 |
| QAAM | 鎖定 9,800 ft、半角 48 度、.8 秒、轉向每秒 75 度 | 一樣 |
| 4AAM | 鎖定 15,000 ft、一次 4 個、第一個 1.2 秒、之後 .5 秒 | 一樣 |
| MSL-HS | 鎖定 15,000 ft、半角 16 度、1.2 秒、最快 1,080 m/s、轉向每秒 21 度 | 一樣 |
| HVAA | 鎖定 22,000 ft、半角 14 度、1.8 秒、最快 1,350 m/s、轉向每秒 10 度 | 一樣 |
| SAAM | 鎖定 10,000 ft；沒打中時在 100 ft 內最近的那一刻自爆，傷害 50%～10% | 一樣 |
| EML | 一次三發、間隔 .11 秒、3,200 m/s、每發傷害 20、不導引（機鼻 7 度內自動算前置量） | 一樣 |
| TLS | 按一下照 6 秒、6,900 m、每秒傷害 120、照完冷卻 5 秒 | 一樣 |
| MPBM | 鎖定 30,000 ft；600 ft 內傷害 80～30 | 一樣 |
| NUKE | 2 發、冷卻 30 秒、沒命中飛滿 60 秒引爆；15,000 ft 內衝擊波掃到才受傷 1,000～100 | 一樣 |
| 核爆推開飛機、掀翻、電磁干擾 | `Sim.ts` blastKnock、nukeInput | 一樣（`Sim/AzrSimNuke.cpp`），自己這架由 `FAzrCombat::Jam`、`Knock` 接到飛行 |
| 電磁砲光條、尾跡、砲口環 | 長 140 m、每 45 m 一團、砲口 18 個方向 | 一樣 |
| 雷射落點 | 地：火苗、黑煙、焦痕每 4 m 一片；海：蒸氣柱；空：火星 | 一樣 |
| 廣域爆炸彈火球 | 直徑撐滿 600 ft 殺傷半徑、3.4 秒 | 一樣 |
| 核爆的光、火球、蕈狀雲、推開雲 | 網頁版 NukeFX | 用 `AAzrWeatherDirector::AddCloudNuke`（原本就有的那一套） |
| 核爆照亮海面 | `BlastLight.ts` blastWater：散射 (.40,.62,.75)×(.79＋朝向×4.2)、反光 24 次方×.64＋115 次方×2.1、1/(1＋d²/3.8 億) | 數字一樣（`AzrOceanV2.ush` AzrV2_PointLight 的 w<0 那條），海每一點自己算 |
| 核爆照亮天空 | blastSky：.14＋.58×朝向²＋.38×朝向⁹；島、海、飛機在 7.5～18 km 漸入、乘 .32 | 數字一樣（`AzrCloudPass.usf` AzrP_BlastSky）；被雲擋住的那幾成不加，雲自己的火光原本就有 |
| 核爆照亮飛機、島 | `WorldView.ts` blastPoint：強度 5×(1.6e10×閃光＋2e9×餘光)，顏色從 (1,.42,.12) 換到 (1,.93,.82)，沒有距離上限、沒有影子 | 強度、顏色一樣；照到 120 km 為止；燈的反光關掉（海的反光自己算，不關會疊兩條），所以機身只有漫射的亮，沒有反光點 |
| 核爆時太陽轉向爆心 | applyFlash：太陽最多減 88%、轉向爆心 | 沒做：10 km 外比上面那盞燈弱約 30 倍，太陽轉向還會讓全部雲影重算 |
| 核爆時海平線的遠雲 | 只加天空和地面，雲不加 | 貼海平線的遠雲（25～60 km 漸入）也加同一份空氣的亮：不加的話天全亮，那一排雲會變成海平線上一條黑線【提案】 |
| 蕈狀雲後面的爆炸、煙 | 照遠近排先後畫 | 特效是最後才畫的半透明，改成問「視線有沒有穿過蕈狀雲」，擋住就不畫（`AzrCloudDisturb.h` NukeCover，扁球＋直筒，邊上漸變）【提案】 |
| 打靶場 5 個標靶 | SAM、AIRCRAFT、SHIP、SHIP ×5、SHIP ×20，半徑 35／機體／74／370／1,480 m | 一樣 |
| 打中標靶 | 爆炸、倒下 .55 秒、4.4 秒後站起來 | 一樣 |
| 打靶場起點 | 標靶南方 2,600 m、高 160 m、朝北、機頭抬 6 度，彈藥無限 | 一樣 |
| 曳光彈 | 長 .06 秒的距離、寬 .45 m | 一樣 |
| 飛彈尾焰、照亮四周 | 燃燒時間內才有，最近兩枚照 140 m | 一樣 |
| 飛彈爆炸、敵機爆炸倍率 | 2.5、3 | 一樣 |
| 按鍵 | × 機砲、○ 飛彈、□ 換兵裝、△ 換目標（長按 .35 秒看著目標）、L3＋R3 熱焰彈；空白鍵、F、R、T、G | 一樣 |

## 和網頁版不一樣的地方

1. 打靶場飛的是正常那架 F-14，用正常的鎖定。網頁版打靶場另有一套簡化的飛機，沒鎖定也能射。
2. 特殊兵裝共 8 種：QAAM、4AAM、HVAA、SAAM、EML、TLS、MPBM、NUKE，加上標準的 MSL、MSL-HS；`data/special-weapons.json` 那 26 款不做（導演 12-28 02:37、02:39）。網頁版在出擊前的畫面選，這裡放在暫停選單最上面一列【提案】：空戰裡改的下次出擊才換，其他時候馬上換。
3. 選定目標的字沒有網頁版那一圈深綠色的影子：導演說過抬頭顯示不要黑框。
4. 爆炸、飛彈尾焰、曳光彈照海面：`AzrOceanV2.ush` 的 `AzrV2_PointLight`，照 `SeaLights.ts` 的算式和數字（漫射 .3、反光 30 次方 × 2、整體 × 3），在海的材質裡算。網頁版最多 4 盞，這裡取最亮的 2 盞。`azr.SeaLamps 0` 可以關掉量時間，還沒在 ROG 量過。改過要重建海的材質（`AZR_GROUND_ONLY=ocean_v2 build_ground_content.py`）。
5. 飛行搖桿的武器按鍵是我們排的【提案】：扳機機砲，3、4、5、6 號鍵是飛彈、換目標、換兵裝、熱焰彈，按 B 可以自己設。
6. Create（換地方重飛）和方向鍵左右（改時刻）在網頁版是雷達和僚機指令。雷達改用觸控板按下或鍵盤 M。空戰裡這幾個鍵照網頁版（`enemies.md`）。
7. 核爆不會炸壞建築、燒焦樹，地上不會留彈坑：這一版沒有這些東西可以炸。
8. 核爆後抬頭顯示的干擾（`Hud/AzrHudGlitch.h`，搬自 `empGlitch`）：網頁版把整張圖切成橫條平移，這裡搬動每一條線和每一個字，不多畫全螢幕的圖。所以字不會從中間切開，紅藍殘影只有線有，雜訊顆粒換成平均濃度的變淡。干擾開始的無線電雜訊沒有（聲音還沒做）。

## 看到的問題，還沒改

- 正後方看飛彈尾煙（剛好對準飛彈飛的方向）：煙團全部疊在一起，像一顆淡橘色的平滑圓球，會擋住爆炸中間（雲端錄影 16.5～17.5 秒）。煙團的數量、大小、濃度、壽命和網頁版 `Effects.ts` missileTrail 相同；煙的打光是這一版本來就和網頁版不同的地方（見 boom.md）。沒有和網頁版並排過，所以不知道網頁版是不是也這樣。`azr.TrailThin 1`＝沿著看過去的方向疊太多時變薄【提案】，預設關，等並排圖給導演看過再決定

## 還沒有

- 武器的聲音（導演 12-27：「先不急著放那些聲音，你先把畫面搞定」）
- 地面、海上目標的外觀

## 聲音要接時（檔案都有，還沒接）

來源和飛行聲音同一包：R2 的 `sound/sound_pack.bin`，沒有的用 `assets/default-sfx-dcf94c0b94af.bin`。把下面幾個加進 `tools/ue/f14/make_sound.py` 的清單、重做 `f14_snd.bin`，再由 `AzrCombat::Events()` 觸發。

| 什麼時候 | 檔案 | 音量（× 音效音量） |
|---|---|---|
| 開砲中／放開 | `gun_fire_loop`（循環）／`gun_fire_tail` | .5／.45 |
| 發射飛彈 | `missile_launch` | .9 |
| 擊毀／飛彈空爆／打中 | `explosion_kill`／`explosion_missile_air`／`explosion_missile_hit` | 1／.9／.9，照距離變小 |
| 砲彈打到 | `gun_impact` | .4 |
| 熱焰彈 | `flare` | .5 |
| 換目標／換一般／換特殊兵裝 | `target_switch`／`weapon_switch_standard`／`weapon_switch_special` | .5／.45／.45 |
| 還沒好／沒彈 | `weapon_not_ready`／`weapon_empty` | .1／.5 |
| 鎖定中／鎖定 | `lock_seeking_loop`／`lock_locked_loop`（循環） | .22／.2 |

## 測試

- `sh tools/ue/run-sim-parity.sh <暫存>`、`tools/ue/stick_test.cpp`
- `-AzrRange` 直接從打靶場開始；`-AzrGunTest=pad`（模擬 DualSense 的原始報告）或 `=keys`（鍵盤事件）自動飛、鎖定、發射、開砲，記錄寫「武器測試」；`-AzrGunTest=arms -AzrArms=MPBM,EML` 兩格特殊兵裝各射一次；`-AzrTestNose` 一開始就用機鼻視角；空戰或打靶場裡 `-AzrTestNuke=秒` 在正前方 9 公里引爆一顆核彈，`-AzrTestLineup` 把六架模型排在前面近看；`-AzrStickTest -AzrTestStraight` 油門到底直直飛，不做動作
- 素材：`tools/ue/arms/make_arms.py`（來源是網頁版的模型）的輸出放在 `/mnt/project-files/Azure_Requiem/UE_武器/`，不進 repo；用 `AZR_ARMS_DIR` 指到那裡 → `ue/Scripts/build_arms.py`；曳光彈和尾焰要重跑 `AZR_F14_STEP=mat build_f14.py`；雷射點著的火苗多一張圖 `T_F14_FX_Flame.png`（共用資料夾 `UE_F14/`），要重跑 `AZR_F14_STEP=tex`
