/** AI 戰術風格與技術等級（資料驅動；同機種可因風格不同而有不同節奏） */
export interface AIStyle {
  id: string;
  label: string;
  desc: string;
  aggression: number;        // 0~1：開火意願、貼近程度
  highGUse: number;          // 0~1：使用 High-G 的傾向
  extendAfterAttack: boolean;// 攻擊後是否拉開距離重新進場
  patience: number;          // 纏鬥多久沒有射擊機會就脫離重整（秒）
  speedBias: number;         // 相對轉角速度的偏好倍率（>1 偏能量戰）
  retarget: number;          // 重新評估目標的間隔（秒）
  followLead: boolean;       // 是否優先協同長機的目標
  usePSM: boolean;           // 是否會嘗試失速後機動
}

export const ENEMY_STYLES: Record<string, AIStyle> = {
  balanced:   { id: 'balanced',   label: '均衡型',     desc: '尋找機會、保持合理接戰距離', aggression: 0.5,  highGUse: 0.35, extendAfterAttack: false, patience: 22, speedBias: 1.1,  retarget: 9,  followLead: false, usePSM: false },
  formation:  { id: 'formation',  label: '編隊協同',   desc: '跟隨長機集中攻擊同一目標',   aggression: 0.5,  highGUse: 0.3,  extendAfterAttack: false, patience: 24, speedBias: 1.1,  retarget: 10, followLead: true,  usePSM: false },
  aggressive: { id: 'aggressive', label: '攻擊型',     desc: '積極狗鬥、貼身纏鬥',         aggression: 0.85, highGUse: 0.55, extendAfterAttack: false, patience: 30, speedBias: 1.0,  retarget: 12, followLead: false, usePSM: false },
  agile:      { id: 'agile',      label: '高機動型',   desc: '積極爭取尾隨位置、急轉迴避', aggression: 0.7,  highGUse: 0.8,  extendAfterAttack: false, patience: 26, speedBias: 0.92, retarget: 10, followLead: false, usePSM: true },
  disruptor:  { id: 'disruptor',  label: '擾亂型',     desc: '頻繁變向與更換目標',         aggression: 0.6,  highGUse: 0.7,  extendAfterAttack: true,  patience: 12, speedBias: 1.0,  retarget: 5,  followLead: false, usePSM: true },
  boomzoom:   { id: 'boomzoom',   label: '高速脫離型', desc: '高速接近、攻擊後拉開再進場', aggression: 0.6,  highGUse: 0.2,  extendAfterAttack: true,  patience: 9,  speedBias: 1.5,  retarget: 8,  followLead: false, usePSM: false },
  hunter:     { id: 'hunter',     label: '獵殺型',     desc: '管理速度與角度，攻擊後脫離', aggression: 0.75, highGUse: 0.5,  extendAfterAttack: true,  patience: 14, speedBias: 1.3,  retarget: 7,  followLead: false, usePSM: true },
};

export type WingOrder = 'attack' | 'cover' | 'free' | 'formation';

export interface WingmanStyle extends AIStyle { order: WingOrder }

export const WINGMAN_STYLES: Record<string, WingmanStyle> = {
  aggressive: { id: 'aggressive', label: '積極攻擊', desc: '主動尋敵並貼近攻擊',       order: 'free',      aggression: 0.85, highGUse: 0.55, extendAfterAttack: false, patience: 26, speedBias: 1.05, retarget: 9,  followLead: false, usePSM: false },
  cover:      { id: 'cover',      label: '掩護玩家', desc: '優先攔截威脅玩家的敵機',   order: 'cover',     aggression: 0.6,  highGUse: 0.45, extendAfterAttack: false, patience: 20, speedBias: 1.1,  retarget: 5,  followLead: false, usePSM: false },
  formation:  { id: 'formation',  label: '保持編隊', desc: '留在編隊中，只反擊近距離威脅', order: 'formation', aggression: 0.45, highGUse: 0.3,  extendAfterAttack: true,  patience: 12, speedBias: 1.1,  retarget: 6,  followLead: false, usePSM: false },
  free:       { id: 'free',       label: '自由交戰', desc: '各自尋找合理目標',         order: 'free',      aggression: 0.65, highGUse: 0.45, extendAfterAttack: false, patience: 22, speedBias: 1.1,  retarget: 9,  followLead: false, usePSM: false },
};

export interface SkillLevel {
  level: number; label: string;
  reaction: number;      // 決策間隔 s
  aimError: number;      // 瞄準誤差（弧度）
  missileDelay: [number, number]; // 鎖定後到發射的延遲
  missileInterval: number;        // 兩次發射最短間隔
  gunSkill: number;      // 0~1 機砲開火門檻
  flareSkill: number;    // 0~1 適時施放熱焰彈的機率
  evadeSkill: number;    // 0~1 迴避品質
  energy: number;        // 0~1 速度管理品質
  stick: number;         // 拉桿幅度上限（1 = 拉滿）
  highG: number;         // High-G 使用意願倍率（0 = 不用）
}

export const SKILLS: Record<number, SkillLevel> = {
  1: { level: 1, label: '新手', reaction: 0.75, aimError: 0.05,  missileDelay: [1.6, 3.2], missileInterval: 9,   gunSkill: 0.25, flareSkill: 0.25, evadeSkill: 0.2,  energy: 0.3,  stick: 0.58, highG: 0 },
  2: { level: 2, label: '一般', reaction: 0.5,  aimError: 0.03,  missileDelay: [1.0, 2.2], missileInterval: 8, gunSkill: 0.42,  flareSkill: 0.45, evadeSkill: 0.45, energy: 0.55, stick: 0.74, highG: 0.35 },
  3: { level: 3, label: '老手', reaction: 0.34, aimError: 0.018, missileDelay: [0.6, 1.5], missileInterval: 5,   gunSkill: 0.7,  flareSkill: 0.65, evadeSkill: 0.7,  energy: 0.75, stick: 0.9,  highG: 0.75 },
  4: { level: 4, label: '菁英', reaction: 0.22, aimError: 0.009, missileDelay: [0.35, 0.9], missileInterval: 3.8, gunSkill: 0.88, flareSkill: 0.82, evadeSkill: 0.88, energy: 0.92, stick: 1,    highG: 1 },
};

/**
 * Tyrant 專用的技術等級（第 41.4 版）：不受難度影響，固定用這一組。
 * 預設值 = 原本在「一般」難度下他實際用到的數值（老手等級＋王牌修正：反應 ×0.8、瞄準誤差 ×0.7、速度管理 +0.1）。
 */
export const TYRANT_SKILL: SkillLevel = { level: 3, label: 'Tyrant', reaction: 0.272, aimError: 0.0126, missileDelay: [0.6, 1.5], missileInterval: 5, gunSkill: 0.7, flareSkill: 0.65, evadeSkill: 0.7, energy: 0.85, stick: 0.9, highG: 0.75 };

export interface DifficultyDef {
  label: string;
  baseSkill: number;          // 敵機預設技術等級（ACE 再 +1）
  playerHits: number;         // 玩家可承受幾發標準飛彈的完全命中（第幾發會被擊墜；可為小數）
  crashDamage: number;        // 玩家撞到地面／海面時損失的耐久比例（1 = 直接墜毀）
  collideDamage: number;      // 玩家與敵機相撞時損失的耐久比例（1 = 直接墜毀）
  infiniteGun: number;        // 玩家機砲無限（1 = 是）
  gunVsPlayer: number;        // 敵方機砲對玩家的額外傷害倍率
  missileCap: number;         // 同時追蹤玩家的敵方飛彈上限
  playerBias: number;         // 敵機選目標時對玩家的偏好（負值 = 偏好僚機）
  homingVsPlayer: number;     // 追蹤玩家的飛彈轉向率倍率
  lockTimeVsPlayer: number;   // 敵機鎖定玩家所需時間倍率
  fireIntervalMul: number;    // 敵機飛彈發射間隔倍率
  desc: string;
}

export const DIFFICULTIES: Record<string, DifficultyDef> = {
  easy:   { label: '簡單', baseSkill: 1, playerHits: 8, crashDamage: 0.15, collideDamage: 0.2, infiniteGun: 1,  gunVsPlayer: 0.5, missileCap: 1, playerBias: -1.4, homingVsPlayer: 0.5,  lockTimeVsPlayer: 2.4,  fireIntervalMul: 2.4, desc: '敵機很少找你、飛彈很好甩' },
  normal: { label: '普通', baseSkill: 1, playerHits: 5, crashDamage: 0.3, collideDamage: 0.35, infiniteGun: 1, gunVsPlayer: 0.65, missileCap: 1, playerBias: -0.8, homingVsPlayer: 0.62, lockTimeVsPlayer: 1.7,  fireIntervalMul: 1.6, desc: '一次只會有一枚飛彈追你，急轉通常甩得掉' },
  hard:   { label: '困難', baseSkill: 2, playerHits: 3, crashDamage: 0.55, collideDamage: 0.6, infiniteGun: 0, gunVsPlayer: 0.85, missileCap: 1, playerBias: -0.4, homingVsPlayer: 0.75, lockTimeVsPlayer: 1.3,  fireIntervalMul: 1.3, desc: '敵機會主動圍攻，需要熱焰彈與時機' },
  ace:    { label: 'ACE',  baseSkill: 3, playerHits: 1.5, crashDamage: 1, collideDamage: 1, infiniteGun: 0, gunVsPlayer: 1,   missileCap: 2, playerBias: 0.1,  homingVsPlayer: 0.95, lockTimeVsPlayer: 1.0,  fireIntervalMul: 1.0, desc: '敵機全力獵殺你' },
};

/** AI 群組倍率（可在參數面板調整）：積極度、命中率、閃躲能力。1 = 原始值 */
export interface AIGroup { label: string; aggression: number; accuracy: number; evasion: number; hp: number; dmgTaken?: number }
export const AI_GROUPS: Record<string, AIGroup> = {
  wingman: { label: '僚機', aggression: 0.75, accuracy: 0.25, evasion: 20, hp: 5 },
  enemy:   { label: '一般敵機', aggression: 0.5, accuracy: 0.3, evasion: 0.75, hp: 0.85 },      // 兩發標準飛彈擊墜
  ace:     { label: '敵方王牌', aggression: 0.75, accuracy: 0.5, evasion: 3, hp: 3 },      // 約七發標準飛彈擊墜
  // 第 41.53 版：地獄犬（CERBERUS）2～4 號——是 ACE，但用自己的一組：耐久 1.5 倍（其餘和敵方王牌相同）
  cerbEscort: { label: '地獄犬隊員（CERBERUS 2～4，ACE）', aggression: 0.75, accuracy: 0.5, evasion: 3, hp: 1.5 },
  // ---- Tyrant 不套用「敵方王牌」群組，改用下面兩組（第 41.3 版；數值 = 你指定的規則，可在參數調整改）
  //   閃躲倍率 = 閃飛彈的飛行技巧（第 41.4 版起不再削弱追它的飛彈）：1 = 一般，5 以上 = 最高（察覺更早、時機精準的急轉、拉滿 High-G、看準時機放熱焰彈）
  tyrantHeld: { label: 'Tyrant（三名隊員還在時）', aggression: 0.2, accuracy: 0.5, evasion: 5, hp: 10, dmgTaken: 0.1 },
  tyrantFree: { label: 'Tyrant（隊員全滅、解放後）', aggression: 0.85, accuracy: 0.5, evasion: 5, hp: 5 },
  // 僚機在打 Tyrant 時，積極度與命中率改用這一組（其餘照僚機自己的設定）
  // 第 42.6 版：第二關的 UAV（KITE）自己一組（數值和原本套用的「一般敵機」相同（含 default-tuning 的命中率 0.5），只有耐久倍率 1 = 機體設定的 18）
  uav: { label: '第二關 UAV（KITE）', aggression: 0.75, accuracy: 0.5, evasion: 0.75, hp: 1 },
  // 第 42.7 版（使用者指定）：僚機對 Stingray——攻擊欲望 = 每 10 秒去打它的機率，命中率 5%
  wingVsStingray: { label: '僚機對 Stingray', aggression: 0.1, accuracy: 0.05, evasion: 1, hp: 1 },
  wingVsTyrant: { label: '僚機對 Tyrant', aggression: 0.5, accuracy: 0.05, evasion: 1, hp: 1 },
};
