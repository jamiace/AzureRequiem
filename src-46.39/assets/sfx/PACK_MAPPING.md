# 音效資料夾的檔名對應

在「參數調整 → 音量 → 自訂音效檔 → 匯入整個音效資料夾」選取資料夾後，遊戲會依下列檔名規則自動對應。檔案只存在你的瀏覽器，不會被上傳或打包進遊戲。
對應是依檔名推測用途，沒有試聽過；不合適的可以在同一個畫面逐項改選或還原。

| 檔名包含 | 用在 |
|---|---|
| `Player_Engine [AircraftEngineType=f14a]` | 飛行聲：F-14A |
| `Player_Engine [AircraftEngineType=f18f]` | 飛行聲：F/A-18E／F |
| `Player_Engine [AircraftEngineType=f35c]` | 飛行聲：F-35C |
| `Player_Engine [AircraftEngineType=pkfa]` | 飛行聲：Su-57 |
| `Player_Engine [AircraftEngineType=1925914845]` | 飛行聲：F-22A（數字代號無法辨識機種，這是暫定） |
| `Player_Engine [AircraftEngineType=2722586591]` | 飛行聲：其他機種的預設（暫定） |
| `Player_Air_Resistance_HiG` | High-G 氣流（High-G 期間循環） |
| `Player_Air_Resistance_COBRA_In` | PSM 進入 |
| `Player_Damage_Gun` | 自機被機砲擊中 |
| `Player_Damage_Missile [CameraViewType=behind]` | 自機被飛彈擊中 |
| `EXP_TARGET_Air_NORMAL` | 擊墜爆炸 |
| `EXP_MSL_Air` | 飛彈空中爆炸（落空、自毀） |
| `EXP_MSL_Hit_TARGET` | 飛彈命中目標 |
| `EXP_CRASH` | 墜毀 |
| `HUD_MISL_ALERT_RADER` | 被雷達照射（每 1 秒一響） |
| `HUD_MISL_ALERT_WARNING_Play` | 被鎖定（每 0.5 秒一響） |
| `HUD_MISL_ALERT_CAUTION` | 飛彈來襲（距離越近響得越快） |
| `HUD_MISL_ALERT_DANGER` | 飛彈逼近（約 4,300 ft 內） |
| `HUD_ALERT_OUT_OF_AREA` | 離開作戰區 |
| `HUD_WEAPON_SELECT_NORMAL` | 切換到標準飛彈 |
| `HUD_WEAPON_SELECT_SPECIAL` | 切換到特殊兵裝 |
| `HUD_WEAPON_EMPTY` | 彈藥用盡 |
| `HUD_WEAPON_READY` | 裝填完成（已有欄位，目前尚未接上觸發） |
| `UI_Select_Move` | 切換目標 |
| `UI_Pause_On`／`UI_Pause_Off` | 暫停／解除暫停 |
| `UI_Decide`、`UI_3_Cursor_Move` | 選單確定／移動 |
| `Pass_All [Pass_SoundType=Side]`、`Pass_Missile` | 近距離掠過（已有欄位，目前尚未接上觸發） |

你的資料夾裡沒有對應到「機砲開火、飛彈發射、鎖定音、後燃器、熱焰彈」的檔案，這幾項仍使用內建音效。
