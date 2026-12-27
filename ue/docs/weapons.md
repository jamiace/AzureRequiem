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
| 打靶場 5 個標靶 | SAM、AIRCRAFT、SHIP、SHIP ×5、SHIP ×20，半徑 35／機體／74／370／1,480 m | 一樣 |
| 打中標靶 | 爆炸、倒下 .55 秒、4.4 秒後站起來 | 一樣 |
| 打靶場起點 | 標靶南方 2,600 m、高 160 m、朝北、機頭抬 6 度，彈藥無限 | 一樣 |
| 曳光彈 | 長 .06 秒的距離、寬 .45 m | 一樣 |
| 飛彈尾焰、照亮四周 | 燃燒時間內才有，最近兩枚照 140 m | 一樣 |
| 飛彈爆炸、敵機爆炸倍率 | 2.5、3 | 一樣 |
| 按鍵 | × 機砲、○ 飛彈、□ 換兵裝、△ 換目標（長按 .35 秒看著目標）、L3＋R3 熱焰彈；空白鍵、F、R、T、G | 一樣 |

## 和網頁版不一樣的地方

1. 打靶場飛的是正常那架 F-14，用正常的鎖定。網頁版打靶場另有一套簡化的飛機，沒鎖定也能射。
2. 特殊兵裝現在只有 QAAM、4AAM。還要做的是 MSL-HS、HVAA、SAAM、EML、TLS、MPBM、NUKE；`data/special-weapons.json` 那 26 款不做（導演 12-28 02:37、02:39）。
3. 選定目標的字沒有網頁版那一圈深綠色的影子：導演說過抬頭顯示不要黑框。
4. 曳光彈照海面用一盞只照海的燈（打光頻道 2，照到 1,500 m【提案】）；網頁版寫在海的著色器裡，海面反光的樣子不會完全一樣。`azr.TracerSea 0` 可以關掉量時間，還沒在 ROG 量過。
5. 飛行搖桿的武器按鍵是我們排的【提案】：扳機機砲，3、4、5、6 號鍵是飛彈、換目標、換兵裝、熱焰彈，按 B 可以自己設。
6. Create（換地方重飛）和方向鍵左右（改時刻）在網頁版是雷達和僚機指令。雷達改用觸控板按下或鍵盤 M。空戰裡這幾個鍵照網頁版（`enemies.md`）。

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
- `-AzrRange` 直接從打靶場開始；`-AzrGunTest=pad`（模擬 DualSense 的原始報告）或 `=keys`（鍵盤事件）自動飛、鎖定、發射、開砲，記錄寫「武器測試」
- 素材：`tools/ue/arms/make_arms.py`（來源是網頁版的模型）的輸出放在 `/mnt/project-files/Azure_Requiem/UE_武器/`，不進 repo；用 `AZR_ARMS_DIR` 指到那裡 → `ue/Scripts/build_arms.py`；曳光彈和尾焰要重跑 `AZR_F14_STEP=mat build_f14.py`
