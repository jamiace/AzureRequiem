/** 共通參數：套用到所有飛機與畫面效果，可在參數面板的「共通」分頁調整 */
export const COMMON = {
  pitchMul: 1,        // 所有飛機的俯仰率倍率（1 = 各機體的設定值；機體設定值已依 AC7 實測校準）
  rollMul: 1,         // 所有飛機的滾轉率倍率
  yawMul: 1,          // 所有飛機的偏航率倍率
  speedLines: 0.1,   // 速度線密度（0 = 沒有，0.28 = 原本的數量）
  hgUpDeg: 20,        // High-G 時機身在畫面上「額外」仰起的角度（實際的攻角與鏡頭落後之外，純視覺）
  hgDownDeg: 8,       // High-G 推桿時機身在畫面上額外俯下的角度（純視覺）
  hgRecover: 0.75,     // 離開 High-G 後機身降回來所需的時間（秒）
  // ---- 飛行模型（依 Ace Combat 7／8 研究文件：機鼻與速度向量分離、High-G 狀態機、耗能拆項）
  alphaSoft: 6,       // 一般飛行：攻角超過這個值（度）開始限制拉桿
  alphaHard: 14,      // 一般飛行：攻角上限（度）
  alphaSoftHG: 12,    // High-G：攻角開始限制的角度（度）
  alphaHardHG: 26,    // High-G：攻角上限（度）
  noseLead: 1.25,     // 一般飛行：機鼻轉速可以比航跡快多少（越大，機鼻越容易超前速度向量）
  noseLeadHG: 1.6,    // High-G：機鼻轉速可以比航跡快多少
  kAlign: 6,          // 速度向量追向機鼻的強度（1/秒）；越小越有「重量感」與滑移
  coastPitch: 4.5,    // 放桿後俯仰角速度消失的速率（1/秒；越小，放開後繼續轉得越多）
  coastRoll: 7,       // 放桿後滾轉角速度消失的速率（1/秒）
  coastYaw: 3,        // 放桿後偏航角速度消失的速率（1/秒）
  altClimbCost: 12,   // 高空爬升代價：到強制失速高度時，每往上爬要付出幾倍重力的減速（altPlateauFt 起由 0 漸增）
  // ---- 高度限制（依 AC7／AC8 調查：AC8 的 AltStallStart／AltStall 兩段式、AC7 的強制失速與絕對天花板）
  altPlateauFt: 24000, // 從這個高度起推力逐漸下降、爬升變慢（高原曲線；AC 沒有這段，是 Azure Requiem 自己的設計）
  altBandFt: 3281,    // 失速帶的厚度（ft）：強制失速高度往下這麼多開始進入失速帶；AC8 為 1,000 m
  accelK: 1.45, // 45.97（使用者指定）：所有飛機的加速倍率（軍用＋後燃器推力都乘；阻力由推力反推，各高度極速、巡航速度不變）
  altBandThrust: 0.5, // 失速帶頂端的推力倍率（帶內線性遞減；AC 查不到，暫定）
  stallPitch: 0.05,   // 失速時俯仰能力剩下的比例
  stallRoll: 0.1,     // 失速時滾轉能力剩下的比例
  stallYaw: 0.4,      // 失速時偏航能力剩下的比例
  diveRamp: 1.6,      // 俯衝加速：重力倍率每秒增加 = 機型 SpeedDownerR × 這個值
  diveMax: 3.5,       // 俯衝加速：重力倍率上限
  altBandPull: 0.3,   // 失速帶頂端，機鼻被往下壓的力量（相對於失速時的比例；AC 查不到，暫定）
  hgFullTime: 2.2,    // High-G 全力作用的時間（秒）；之後若繼續按住，效果降到 hgSustain
  hgSustain: 0.6,     // High-G 按住超過全力時間後保留的效果比例；放開再按可重新觸發
  hgRelease: 0.35,    // 放開 High-G 後效果退回所需的時間（秒）
  turnDrag: 0.036,    // 轉彎阻力：速度 × 航跡轉向率²
  aoaDrag: 0.0014,    // 攻角阻力：速度² × sin²(攻角)
  hgDrag: 12,         // High-G 額外減速（m/s²）
  stallLoss: 0.78,    // 失控速度 = 最低可控速度 × 這個比例（之上只有失速警告與舵效下降）
  camVelWeight: 0.5,  // 機後鏡頭朝向：0 = 對準機鼻，1 = 對準速度向量（一般飛行）
  camVelWeightHG: 0.8, // High-G 時的鏡頭朝向權重（越接近 1，越能看到機鼻超前速度向量）
  camDirTau: 0.14,    // 鏡頭方向追隨的時間常數（秒）
  camRollTau: 0.2,    // 鏡頭滾轉追隨的時間常數（秒）
  hgShake: 0.1,      // High-G 時畫面震動的幅度（原本 0.26）
  alarmMid: 3000,     // 飛彈警報：最近的飛彈在這個距離（公尺）內 → 第 2 段（中等）
  alarmNear: 1300,    // 飛彈警報：在這個距離（公尺）內 → 第 3 段（危急）
  visualRangeFt: 60000, // 肉眼看得見敵機的距離（ft）：超過就不畫出機體（HUD 是否察覺另計）
  hudRangeFt: 38000,  // HUD 顯示敵機框的距離（ft）
  targetRangeFt: 30000, // 可以選擇為目標的距離（ft）
  radarScaleS: 10000,  // 45.96（使用者：雷達距離只放在遊戲參數）：雷達第 1 段最外圈代表的距離（ft，顯示比例；原本在選項）
  radarScaleM: 50000,  // 雷達第 2 段最外圈代表的距離（ft）；第 3 段為全地圖
  radarDetectS: 100000, // 雷達第 1 段（S）能探測到敵機的距離（ft）；方形雷達的顯示比例不變
  radarDetectM: 300000, // 雷達第 2 段（M）能探測到敵機的距離（ft）；第 3 段（L）為全地圖
  // ---- 手把觸覺回饋（震動強度 0～1；DualSense 自適應扳機）
  hgTrigger: 0.8,     // High-G：L2 與 R2 都要壓過這個行程（0～1）才觸發
  trigWall: 0.7,      // 自適應扳機：從這個行程（0～1）起出現阻力牆（要用力才壓得過去進入 High-G）
  trigWallL: 6,       // 自適應扳機：L2 阻力（1～8）
  trigWallR: 6,       // 自適應扳機：R2 阻力（1～8）
  rumbleAB: 0.1,      // 後燃器：持續的微弱震動
  rumbleHG: 0.2,     // High-G：持續震動（比後燃器強一點）
  rumbleGunHit: 0.34, // 被機砲命中（與 High-G 差不多）
  rumbleMslHit: 1,    // 被飛彈命中（強烈，0.55 秒漸弱）
  pullUpAlt: 30.48,   // PULL UP 警告：離地高度低於這個值（公尺；30.48 = 100 ft）就警告
  // ---- 機體蒙皮的質感（第 41.1 版；參數調整 → 共通 → 機體蒙皮，即時生效）
  skinReflect: 0.95,  // 反光強度：機身映出天空與太陽的程度（0 = 完全不反光）。第 41.12 版：金屬漆面，0.5 → 0.85
  skinRough: 0.42,   // 粗糙度（底層金屬）：越小反光越集中。表面另有一層透明亮漆（第 41.12 版）
  skinMetal: 0.75,    // 金屬感（第 41.12 版：0.35 → 0.6）
  skinBump: 0.25,        // 拉絲紋（細微的法線凹凸）的強度（0 = 關閉）。第 41.12 版起不再用塗裝貼圖刻出壁板線
  // ---- 特效倍率（第 41.2 版）
  flareGain: 2.5,     // 太陽光暈的明顯度（1 = 第 41.1 版）
  boomMissile: 3.5,     // 飛彈爆炸的大小倍率（1 = 第 41.1 版）
  boomAircraft: 3,    // 飛機爆炸的大小倍率（1 = 第 41.1 版）
  tracerFx: 2.5,      // 機砲曳光彈的視覺倍率（寬度、亮度；長度最多 2 倍）。1 = 第 41.8 版以前的細線
  // ---- 特殊兵裝（第 41.45 版；參數調整 → 共通 → 特殊兵裝，即時生效）
  tlsVolume: 0.5,    // TLS 照射聲的音量（再乘上戰鬥音效音量）
  tlsArea: 2.5,       // 玩家 TLS 的命中面積倍率（1 = AI 的判定；41.39 版 2 倍，41.45 版再加 25% → 2.5）
  tlsDamage: 1.4,     // 玩家 TLS 的傷害倍率（乘在 TLS 每秒傷害上；41.45 版 +40%）
  emlArea: 3,         // 玩家 EML 的命中面積倍率（1 = AI 的判定）
  // ---- 匿蹤（第 41.45 版；機體設定 stealth: true 的機種，目前是 Tyrant 的座機）
  stealthHoming: 0.75, // 對匿蹤機發射的追蹤武器，追蹤能力（轉向率）倍率
  stealthNearFt: 500, // 這個距離以內不會消失（從這裡開始是 stealthChanceMin）
  stealthFarFt: 28000, // 這個距離（含以外）消失機率最高、持續最久、間隔最短
  stealthChanceMin: 0.25, // 第 41.48 版：最近（stealthNearFt）時每次判定消失的機率
  stealthChanceMax: 0.95, // 最遠時每次判定消失的機率
  stealthDurMin: 5,   // 消失持續時間（秒）：最近
  stealthDurMax: 10,   // 消失持續時間（秒）：最遠
  stealthGapNear: 3,  // 兩次判定的間隔（秒）：最近
  stealthGapFar: 10,   // 兩次判定的間隔（秒）：最遠
  // ---- 音爆（第 41.45 版）
  boomMach: 1,        // 速度超過這個馬赫數時觸發音爆（降回 boomReset 以下才能再觸發）
  boomReset: 0.95,    // 降到這個馬赫數以下才重新準備
  boomScale: 1.2,       // 音爆視覺大小倍率
  boomVolume: 0.5,      // 音爆音量
  bannerAlpha: 0.75,  // MISSION ACCOMPLISHED／FAILED 橫帶的不透明度（透明度 25% = 0.75）
};
