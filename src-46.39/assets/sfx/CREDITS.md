# 音效來源

所有音效皆取自 Freesound 上標示為 **CC0（公眾領域）** 的錄音，下載的是網站提供的高品質預覽檔，經剪輯、低通濾波、音量正規化、混音後轉為 128 kbps 單聲道 MP3 內嵌。
下載前逐一確認過每個頁面的授權標示為 CC0。CC0 不要求署名，以下列出來源以供查證。

| 檔案 | 用途 | 原始錄音 | 作者 | 來源 |
|---|---|---|---|---|
| loop_engine.mp3 | 飛行聲（機艙內引擎聲，循環） | G10-07-Constant Jet Noise - Interior.wav | craigsmith | https://freesound.org/s/437922/ |
| loop_wind.mp3 | 氣流／風切（循環） | Mono 737 cabin noise at 10k feet.wav | itinerantmonk108 | https://freesound.org/s/585510/ |
| loop_ab.mp3 | 後燃器（循環） | Afterburner sound.wav | StoneyJ | https://freesound.org/s/104883/ |
| loop_ab.mp3（低頻層） | 後燃器的低頻推力 | Rocket Boost Engine Loop.wav | qubodup | https://freesound.org/s/146770/ |
| ab_kick.mp3 | 後燃器點燃 | Afterburner (Close, Screamer, Quick Onset) | JSK_Productions | https://freesound.org/s/829068/ |
| loop_gun.mp3、gun_tail.mp3、gun_burst.mp3 | 20mm 機砲連射、收尾、遠處點放 | Navy MK 15 Phalanx CIWS Anti-Air Fast Burst | qubodup | https://freesound.org/s/163119/ |
| launch.mp3 | 飛彈發射（低頻主體） | Launch.wav | Philip_Daniels | https://freesound.org/s/259285/ |
| launch.mp3（高頻層） | 飛彈發射的噴射聲 | AGM-114 Hellfire Rocket Missile Launch.flac | qubodup | https://freesound.org/s/162368/ |
| expl_big.mp3 | 擊墜爆炸 | Explosion_01.wav | tommccann | https://freesound.org/s/235968/ |
| expl_small.mp3 | 飛彈爆炸 | explosion_big_02.ogg | derplayer | https://freesound.org/s/587193/ |
| hit.mp3 | 自機被擊中 | Deep Boom Heavy Cannon Fire - Game SFX (2 of 2) | el_boss | https://freesound.org/s/853281/ |
| hit.mp3、spark.mp3 | 金屬撞擊／機砲命中 | HeavyBulletPing.mp3 | wilhellboy | https://freesound.org/s/351371/ |
| flare.mp3 | 熱焰彈 | Firework Launch (1) | LukaCafuka | https://freesound.org/s/750684/ |
| loop_lockbeep.mp3、loop_locktone.mp3 | 鎖定中／鎖定完成提示音 | lock on | SamsterBirdies | https://freesound.org/s/467881/ |
| loop_alarm.mp3 | 飛彈來襲警報（循環） | missile lock on sound | Alxy | https://freesound.org/s/189327/ |
| v_pullup.mp3 | PULL UP 警告（女聲） | 以 Piper 語音合成（en_US-ljspeech-high 模型，訓練資料 LJ Speech 為公眾領域）產生「Pull up! Pull up!」，再限頻、壓縮成座艙警告的質感 | — | https://huggingface.co/rhasspy/piper-voices |
| v_terrain.mp3 | TERRAIN 警告 | Terrain Warn | KIZILSUNGUR | https://freesound.org/s/203542/ |
| v_missile.mp3 | MISSILE ALERT 警告 | Missile Alert! | adh.dreaming | https://freesound.org/s/656060/ |
| radio.mp3 | 無線電提示音 | Walkie-talkie end of transmission | LukaCafuka | https://freesound.org/s/760245/ |
| select.mp3 | 切換目標提示音 | UI Hover Digital Blip | Qvantor | https://freesound.org/s/878246/ |
| select2.mp3 | 切換兵裝提示音 | Sci-Fi Two-Part Click | Jofae | https://freesound.org/s/382574/ |
| tls_start.mp3 | TLS 戰術雷射：開始照射 | laserLarge_000.ogg、forceField_002.ogg（Sci-Fi Sounds，CC0） | Kenney | https://kenney.nl/assets/sci-fi-sounds |
| tls_loop.mp3 | TLS 戰術雷射：照射中（循環） | spaceEngine_000.ogg、thrusterFire_000.ogg、computerNoise_002.ogg（Sci-Fi Sounds，CC0）調高音調後混合、做成無縫循環 | Kenney | https://kenney.nl/assets/sci-fi-sounds |
| tls_end.mp3 | TLS 戰術雷射：停止照射 | forceField_004.ogg（Sci-Fi Sounds，CC0）降低音調 | Kenney | https://kenney.nl/assets/sci-fi-sounds |

失速提示音與按鍵提示音為程式合成的柔和正弦音。PULL UP 女聲由瀏覽器內建的語音合成即時產生（無內建語音時改播 v_pullup.mp3）。
