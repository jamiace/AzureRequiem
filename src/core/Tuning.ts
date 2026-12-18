import { AIRCRAFT, AIRCRAFT_ALIAS } from '../data/aircraft';
import { WEAPONS, GUN, FLARE, HIT_ZONES } from '../data/weapons';
import { SKILLS, DIFFICULTIES, AI_GROUPS, TYRANT_SKILL } from '../data/aiProfiles';
import { Settings } from './settings';
import defaultTuning from '../../data/default-tuning.json';
import { COMMON } from '../data/common';
import { GROUND } from '../data/ground';
import { STINGRAY, UAV_DEF } from '../data/stingray';

/**
 * 參數調整：把機體、飛彈、機砲、雷達、AI 的數值開放給玩家修改。
 * 修改會直接寫回遊戲使用中的資料物件（即時生效），並可儲存到瀏覽器、匯出／匯入 JSON、還原預設。
 */
export interface TField { path: string; label: string; scale?: number; step?: number }
export interface TItem { id: string; label: string; obj: any; fields: TField[] }
export interface TSection { id: string; label: string; note: string; items: TItem[] }

const KT = 1.94384, FT = 3.28084;
const AC_FIELDS: TField[] = [
  { path: 'maxSpeed', label: '高空極速 (kt，後燃器，36,000 ft)', scale: KT }, { path: 'maxSpeedSL', label: '海平面極速 (kt，後燃器)', scale: KT }, { path: 'milSpeed', label: '高空軍用推力極速 (kt，超過音速 = 超音速巡航)', scale: KT }, { path: 'milSpeedSL', label: '海平面軍用推力極速 (kt)', scale: KT }, { path: 'cruiseSpeed', label: '巡航速度 (kt)', scale: KT }, { path: 'minControllableSpeed', label: '最低可控速度 (kt)', scale: KT },
  { path: 'acceleration', label: '軍用推力加速度 (m/s²，海平面靜推力)', step: 0.1 }, { path: 'afterburnerThrust', label: '後燃器加速度 (m/s²，海平面靜推力)', step: 0.1 },
  { path: 'pitchRate', label: '轉向率 (°/s，一般全拉桿的航跡轉向)', step: 0.5 }, { path: 'rollRate', label: '滾轉率 (°/s)' }, { path: 'yawRate', label: '偏航率 (°/s)', step: 0.1 },
  { path: 'highGMultiplier', label: 'High-G 轉向倍率', step: 0.01 }, { path: 'hgLag', label: 'High-G 進入延遲 (s)', step: 0.01 }, { path: 'speedDownerR', label: '俯衝加速 SpeedDownerR', step: 0.05 }, { path: 'energyBleed', label: '轉彎耗能倍率', step: 0.05 },
  { path: 'response.pitch.0', label: '俯仰反應：建立 (1/s)', step: 0.5 }, { path: 'response.pitch.1', label: '俯仰反應：消退 (1/s)', step: 0.5 }, { path: 'response.roll.0', label: '滾轉反應：建立 (1/s)', step: 0.5 }, { path: 'response.roll.1', label: '滾轉反應：消退 (1/s)', step: 0.5 }, { path: 'drag', label: '空氣煞車倍率', step: 0.05 },
  { path: 'lowSpeedHandling', label: '低速操控 (0~1)', step: 0.05 }, { path: 'maxG', label: 'G 值顯示基準', step: 0.5 }, { path: 'maxHP', label: '耐久' }, { path: 'ceilingFt', label: '強制失速高度 (ft，AC8 的 AltStall)', step: 100 },
  { path: 'gunAmmo', label: '機砲彈數' }, { path: 'standardMissiles.count', label: '標準飛彈數' }, { path: 'flareCount', label: '熱焰彈數' },
  { path: 'sensor.lockTimeMul', label: '鎖定時間倍率（越小越快）', step: 0.05 }, { path: 'sensor.lockRangeMul', label: '鎖定距離倍率', step: 0.05 },
  { path: 'stallBehavior.noseDropRate', label: '失速機鼻下墜率', step: 0.05 }, { path: 'stallBehavior.intensity', label: '失速強度 (3 平順～10 立刻朝地)', step: 0.5 },
  { path: 'psm.maxEntrySpeed', label: 'PSM 最高進入速度 (kt)', scale: KT }, { path: 'psm.pitchRate', label: 'PSM 俯仰率 (°/s)' }, { path: 'psm.maxDuration', label: 'PSM 最長持續 (s)', step: 0.1 }, { path: 'psm.drag', label: 'PSM 阻力' },
  { path: 'collisionShape.radius', label: '碰撞半徑 (m)', step: 0.5 },
];
const W_FIELDS: TField[] = [
  { path: 'lockRange', label: '鎖定距離 (ft)', scale: FT, step: 100 }, { path: 'lockCone', label: '鎖定半角 (°)' }, { path: 'lockTime', label: '鎖定時間 (s)', step: 0.1 }, { path: 'multiLock', label: '同時鎖定數' },
  { path: 'speed', label: '最高速度 (kt)', scale: KT }, { path: 'accel', label: '推進加速度 (m/s²)' }, { path: 'burnTime', label: '推進時間 (s)', step: 0.5 },
  { path: 'turnRate', label: '轉向率 (°/s)' }, { path: 'seekerFov', label: '尋標器半角 (°)' }, { path: 'life', label: '最長飛行時間 (s)', step: 0.5 },
  { path: 'damage', label: '傷害' }, { path: 'fuseRadius', label: '近炸半徑 (ft)：離敵機多近就引爆（不是爆炸大小）', scale: FT },
  // 第 41.86 版：爆炸型兵裝（MPBM、核彈）的爆炸半徑與傷害；原本面板上沒有，只能改到近炸半徑
  { path: 'burstRadius', label: '爆炸半徑 (ft)：傷害範圍，爆炸特效大小也跟著變', scale: FT, step: 50 }, { path: 'burstDmg.1', label: '爆炸傷害：邊緣（爆心 = 上面的「傷害」）' }, { path: 'rails', label: '掛架數（下次出擊生效）' }, { path: 'reload', label: '裝填時間 (s)', step: 0.5 },
  { path: 'ammo', label: '攜帶量（下次出擊生效）' }, { path: 'flareResist', label: '抗熱焰彈 (0~1)', step: 0.05 },
];
const GUN_FIELDS: TField[] = [
  { path: 'rof', label: '射速 (發/秒)' }, { path: 'bulletSpeed', label: '彈速 (kt)', scale: KT }, { path: 'life', label: '彈丸存活時間 (s)', step: 0.1 },
  { path: 'range', label: '有效射程 (ft)', scale: FT, step: 100 }, { path: 'damage', label: '每發傷害', step: 0.1 }, { path: 'spread', label: '散布 (弧度)', step: 0.0005 },
  { path: 'playerDamageMul', label: '玩家傷害倍率', step: 0.1 }, { path: 'playerHitMul', label: '玩家命中判定倍率', step: 0.1 }, { path: 'assistDeg', label: '玩家瞄準輔助角度 (°，0 = 關閉)', step: 0.1 }, { path: 'track', label: '機砲準星自動追瞄範圍（佔中央框的比例，0 = 關閉）', step: 0.05 }, { path: 'reticleRange', label: '準星出現距離（射程倍率）', step: 0.05 },
];
const FLARE_FIELDS: TField[] = [
  { path: 'cooldown', label: '冷卻時間 (s)', step: 0.5 }, { path: 'life', label: '燃燒時間 (s)', step: 0.1 }, { path: 'baseDecoyChance', label: '基本誘騙機率 (0~1)', step: 0.05 }, { path: 'tooLateDistance', label: '太晚施放的距離 (ft)', scale: FT, step: 50 },
];
const GROUP_FIELDS: TField[] = [
  { path: 'aggression', label: '攻擊積極度倍率', step: 0.05 }, { path: 'accuracy', label: '攻擊命中率倍率', step: 0.05 }, { path: 'evasion', label: '閃躲（閃飛彈的飛行技巧；1 = 一般，5 以上 = 最高）', step: 0.05 }, { path: 'hp', label: '耐久倍率（下次出擊生效）', step: 0.5 },
];
const SKILL_FIELDS: TField[] = [
  { path: 'reaction', label: '決策間隔 (s)', step: 0.02 }, { path: 'aimError', label: '瞄準誤差 (弧度)', step: 0.002 }, { path: 'missileInterval', label: '飛彈發射間隔 (s)', step: 0.5 },
  { path: 'gunSkill', label: '機砲技術 (0~1)', step: 0.05 }, { path: 'flareSkill', label: '熱焰彈時機 (0~1)', step: 0.05 }, { path: 'evadeSkill', label: '迴避技術 (0~1)', step: 0.05 },
  { path: 'energy', label: '速度管理 (0~1)', step: 0.05 }, { path: 'stick', label: '拉桿幅度上限 (0~1)', step: 0.02 }, { path: 'highG', label: 'High-G 使用意願 (0~1)', step: 0.05 },
];
const DIFF_FIELDS: TField[] = [
  { path: 'baseSkill', label: '敵機基本技術等級 (1~4)' }, { path: 'playerHits', label: '玩家可承受的標準飛彈數', step: 0.5 }, { path: 'crashDamage', label: '玩家撞地損傷比例（1 = 直接墜毀）', step: 0.05 }, { path: 'collideDamage', label: '玩家撞敵機損傷比例（1 = 直接墜毀）', step: 0.05 }, { path: 'infiniteGun', label: '玩家機砲無限（1 = 是，0 = 否）' }, { path: 'gunVsPlayer', label: '敵機砲對玩家傷害倍率', step: 0.05 },
  { path: 'missileCap', label: '同時追玩家的飛彈上限' }, { path: 'playerBias', label: '敵機找玩家的傾向', step: 0.1 }, { path: 'homingVsPlayer', label: '追玩家飛彈的轉向倍率', step: 0.05 },
  { path: 'lockTimeVsPlayer', label: '敵機鎖定玩家的時間倍率', step: 0.05 }, { path: 'fireIntervalMul', label: '敵機發射間隔倍率', step: 0.05 },
];


const PART_LABEL: Record<string, string> = { hull: '本體', core: '震盪束產生器（加速核心的位置）', ciws: '雷射 CIWS（每座）', sam: 'AAM 發射器（每座）', aagun: 'AA GUN（每門）', engine: '引擎（每具）', mainEngine: '主引擎（每具）', emitter: '震盪束發射器' };
/** 第 42.6 版：第二關 Stingray 的全部數值（data/stingray.ts 的 STINGRAY）。距離類顯示成 ft */
function stingraySection(): TSection {
  const S = STINGRAY, mm = (path: string, label: string, step = 1, scale?: number): TField => ({ path, label, step, scale });
  const pair = (path: string, label: string, unit: string, step = 1, scale?: number): TField[] => [mm(path + '.0', `${label}：最短 ${unit}`, step, scale), mm(path + '.1', `${label}：最長 ${unit}`, step, scale)];
  return { id: 'stingray', label: '第二關 ANZU', note: '第二關頭目 ANZU（程式裡的代號 Stingray）。大部分即時生效；部件耐久與命中半徑在下次出擊生效。整架的大小（250%）是模型與部件位置一起縮放，不在這裡改。命中率 = 瞄在會打中你那條線上的比例（AAM 除外：是追蹤力倍率）。', items: [
    { id: 'body', label: '本體、階段與航線', obj: S, fields: [mm('speed', '巡航速度 (km/h)', 10, 3.6), mm('coreBonusDamage', '能量核心被毀時對本體的追加傷害'), mm('hullResist.GUN', '本體對機砲的減傷 (0~1)', 0.01), mm('hullResist.EML', '本體對電磁砲的減傷 (0~1)', 0.01), mm('hullResist.TLS', '本體對雷射的減傷 (0~1)', 0.01),
      mm('phaseHp.1', '進入第二階段的本體耐久比例', 0.05), mm('phaseHp.2', '進入第三階段的本體耐久比例', 0.05), mm('phaseHp.3', '進入第四階段的本體耐久比例', 0.05),
      mm('path.alt', '搜索階段高度 (ft)', 500, FT), mm('path.bossAlt', 'Boss 戰高度 (ft)', 500, FT), mm('base.startKm', '搜索開始時距基地 (km)')] },
    { id: 'parts', label: '部件耐久與命中半徑（下次出擊生效）', obj: S.part, fields: Object.keys(S.part).flatMap((k) => [mm(k + '.hp', `${PART_LABEL[k] || k}：耐久` + (k === 'hull' ? '（第二關進行中改這項：離開參數頁時關卡重新開始）' : '')), mm(k + '.r', `${PART_LABEL[k] || k}：命中半徑 (ft)`, 5, FT)]) },
    { id: 'cloak', label: '匿蹤', obj: S, fields: [...pair('cloak.on', 'Boss 戰：隱形', '(s)', 0.5), ...pair('cloak.off', 'Boss 戰：現身', '(s)', 0.5), mm('cloak.uavN', '無人機還有幾架以上時改用下面的秒數'), ...pair('cloak.uavOn', '無人機多時：隱形', '(s)', 0.5), ...pair('cloak.uavOff', '無人機多時：現身', '(s)', 0.5), ...pair('searchFlicker.gap', '搜索階段：關閉匿蹤的間隔', '(s)', 0.5), ...pair('searchFlicker.show', '搜索階段：關閉匿蹤多久', '(s)', 0.5)] },
    { id: 'ciws', label: '雷射 CIWS', obj: S.ciws, fields: [mm('range', '攔飛彈：飛彈進到這個距離內才開火 (ft)', 100, FT), mm('engage', '攔飛彈：每一座開火的機率（開火就命中）(0~1)', 0.05), mm('cooldown', '每座開火後的冷卻 (s)'),
      ...[0, 1, 2, 3].flatMap((i) => [mm(`rate.${i}.0`, `擊落率表 第 ${i + 1} 點：發射距離 (ft)`, 100), mm(`rate.${i}.1`, `擊落率表 第 ${i + 1} 點：擊落率 (0~1)`, 0.05)]),
      mm('laserRange', '照射戰機：瞄準範圍 (ft)', 100, FT), mm('reach', '照射戰機：光束射程 (ft)', 100, FT), mm('laserHit', '照射戰機：每座每秒擲一次的機率 (0~1)', 0.05), mm('laserDps', '照射戰機：每秒傷害'), mm('laserSec', '每次發射持續 (s)', 0.5), mm('laserGap', '光束斷掉後再找目標的間隔 (s)', 0.5), mm('stagger.0', '兩座之間的開火間隔：最短 (s)', 0.1), mm('stagger.1', '兩座之間的開火間隔：最長 (s)', 0.1), mm('beamLen', '光束長度極限（穿透後）(ft)', 1000, FT)] },
    { id: 'aam', label: 'AAM', obj: S.aam, fields: [mm('cooldown', '全機共用冷卻 (s)'), mm('desire', '攻擊欲望：冷卻後每秒擲一次 (0~1，簡單難度)', 0.05), mm('accuracy', '命中率＝追蹤力倍率 (0~1，簡單難度)', 0.05), mm('desireStep', '每提高一個難度：攻擊欲望加多少', 0.01), mm('accuracyStep', '每提高一個難度：命中率加多少', 0.01), mm('range', '瞄準範圍 (ft)', 500, FT), mm('flight', '最大飛行距離 (ft)', 500, FT)] },
    { id: 'aagun', label: 'AA GUN', obj: S.aagun, fields: [mm('cooldown', '全機共用冷卻：掃射結束後 (s)'), mm('chance', '攻擊欲望：冷卻後每秒擲一次 (0~1，簡單難度)', 0.05), mm('accuracy', '命中率 (0~1，簡單難度)', 0.05), mm('desireStep', '每提高一個難度：攻擊欲望加多少', 0.01), mm('accuracyStep', '每提高一個難度：命中率加多少', 0.01), mm('burst', '每次掃射幾秒 (s)', 0.5), mm('rof', '射速 (發/秒)'), mm('range', '瞄準範圍 (ft)', 500, FT), mm('flight', '砲彈最大飛行距離 (ft)', 500, FT)] },
    { id: 'beam', label: '震盪束（Shock Wave）', obj: S.beam, fields: [mm('hit', '命中率 (0~1)', 0.05), mm('aim', '瞄準範圍 (ft)', 1000, FT), mm('range', '射程 (ft)', 1000, FT), mm('radius', '光束半徑＝殺傷範圍（直徑的一半）(ft)', 10, FT),
      mm('charge3', '第三階段：充能 (s)', 0.5), mm('fire3', '第三階段：發射持續 (s)', 0.5), mm('jamResume', '第三階段：發射後到下一個動作 (s)', 0.5),
      mm('warnFromShot', '第幾發開始倒數與雷達紅線'), mm('aimFreeze', '發射前幾秒鎖定方向（前置量）(s)', 0.1), mm('fadeSec', '停止發射後光束淡出 (s)', 0.5), mm('ringK', '環狀空氣擠壓的大小（光束半徑的幾倍）', 0.5), mm('hitWing', '打中僚機：扣耐久比例 (0~1)', 0.05), mm('blackout', '打中玩家：HUD 黑屏 (s)', 0.1), mm('modeHint', 'HUD 顯示這一發的鎖定模式 A／B（測試用：1 開、0 關）', 1)] },
    { id: 'uav', label: 'UAV 出動數量、自爆與護衛', obj: S.uav, fields: [mm('phase1', '第一階段放出（架）'), mm('waves.0', '第二階段第 1 批（架）'), mm('waves.1', '第二階段第 2 批（架）'), mm('waves.2', '第二階段第 3 批（架）'), mm('waveGap', '第二階段每批的間隔 (s)'), mm('phase3', '第三階段放出（架）'), mm('phase4', '第四階段放出（架）'), mm('skill', 'UAV 技術等級 1～4（下次出動生效）'), ...pair('acc', '每架的命中率（隨機）', '(0~1)', 0.05), mm('selfDestructR', '自爆半徑 (ft)', 50, FT), mm('selfDestructDmg', '自爆傷害'), mm('guardCheck', '護衛：每幾秒檢查一次 (s)'), mm('guardChance', '護衛：每次檢查去擋的機率 (0~1)', 0.05), mm('guardSec', '護衛：每次擋多久 (s)')] },
    { id: 'search', label: '搜索階段（漣漪、干擾）', obj: S.search, fields: [...pair('rippleGap', '漣漪間隔', '(s)', 0.5), mm('rippleLife', '漣漪顯示多久 (s)', 0.1), mm('jitter', '漣漪位置誤差 (ft)', 100, FT), ...pair('relay', '影武者晚幾秒複製', '(s)', 0.05), ...pair('resync', '重新同步後本體延後', '(s)', 0.1),
      ...pair('jamGap', '干擾間隔', '(s)'), mm('jamSec', '干擾持續 (s)', 0.5), mm('eyeR', '颱風眼（淨空區）半徑 (ft)', 500, FT)] },
  ] };
}

/**
 * 參數調整的分類。第 45.67 版整理：「雷達」「音量」和設定頁重複，移到設定頁（設定頁的「遊戲」「聲音」）；
 *   遊戲已經不讀的欄位拿掉（失速舵效保留、震盪束第四階段與依難度的命中率、目視確認、距離播報間隔）；Stingray 分類改叫 ANZU（遊戲裡的名稱）
 */
export function tuningSections(_settings: Settings): TSection[] {
  return [
    { id: 'common', label: '共通', note: '套用到所有飛機（玩家、僚機、敵機）。倍率 1 = 各機體的設定值。', items: [{ id: 'flight', label: '所有飛機的操縱倍率與畫面效果', obj: COMMON, fields: [{ path: 'pitchMul', label: '俯仰率倍率', step: 0.05 }, { path: 'rollMul', label: '滾轉率倍率', step: 0.05 }, { path: 'yawMul', label: '偏航率倍率', step: 0.05 }, { path: 'speedLines', label: '速度線密度 (0~0.5)', step: 0.02 }, { path: 'hgUpDeg', label: 'High-G 額外視覺仰角 (°)' }, { path: 'hgDownDeg', label: 'High-G 額外視覺俯角 (°)' }, { path: 'hgRecover', label: 'High-G 結束後機身回復時間 (秒)', step: 0.1 }, { path: 'alphaSoft', label: '一般：攻角開始限制 (°)', step: 0.5 }, { path: 'alphaHard', label: '一般：攻角上限 (°)', step: 0.5 }, { path: 'alphaSoftHG', label: 'High-G：攻角開始限制 (°)', step: 0.5 }, { path: 'alphaHardHG', label: 'High-G：攻角上限 (°)', step: 0.5 }, { path: 'noseLead', label: '一般：機鼻超前倍率', step: 0.05 }, { path: 'noseLeadHG', label: 'High-G：機鼻超前倍率', step: 0.05 }, { path: 'kAlign', label: '速度向量追隨強度 (1/s)', step: 0.5 }, { path: 'coastPitch', label: '放桿慣性：俯仰停止速率 (1/s，越小滑越多)', step: 0.25 }, { path: 'coastRoll', label: '放桿慣性：滾轉停止速率 (1/s)', step: 0.25 }, { path: 'coastYaw', label: '放桿慣性：偏航停止速率 (1/s)', step: 0.25 }, { path: 'altClimbCost', label: '高空爬升代價（強制失速高度處的重力倍數）', step: 0.5 }, { path: 'altPlateauFt', label: '高原起點 (ft，推力開始下降)', step: 500 }, { path: 'altBandFt', label: '失速帶厚度 (ft)', step: 100 }, { path: 'accelK', label: '加速倍率（推力×阻力同乘，極速不變）', step: 0.05 }, { path: 'longK', label: '加減速倍率（淨加減速再乘，極速不變）', step: 0.05 }, { path: 'altBandThrust', label: '失速帶頂端推力倍率', step: 0.05 }, { path: 'altBandPull', label: '失速帶頂端機鼻下壓比例', step: 0.05 }, { path: 'stallPitch', label: '失速時俯仰能力比例', step: 0.01 }, { path: 'stallRoll', label: '失速時滾轉能力比例', step: 0.01 }, { path: 'stallYaw', label: '失速時偏航能力比例', step: 0.05 }, { path: 'diveRamp', label: '俯衝加速：倍率增加速度', step: 0.1 }, { path: 'diveMax', label: '俯衝加速：倍率上限', step: 0.1 }, { path: 'hgFullTime', label: 'High-G 全力時間 (s)', step: 0.1 }, { path: 'hgSustain', label: 'High-G 持續時的效果比例', step: 0.05 }, { path: 'hgRelease', label: 'High-G 放開後退回時間 (s)', step: 0.05 }, { path: 'turnDrag', label: '轉彎阻力係數', step: 0.002 }, { path: 'aoaDrag', label: '攻角阻力係數', step: 0.0002 }, { path: 'hgDrag', label: 'High-G 額外減速 (m/s²)', step: 0.5 }, { path: 'stallLoss', label: '失控速度比例', step: 0.02 }, { path: 'camVelWeight', label: '鏡頭朝向：速度向量權重', step: 0.05 }, { path: 'camVelWeightHG', label: 'High-G 鏡頭朝向：速度向量權重', step: 0.05 }, { path: 'camDirTau', label: '鏡頭方向追隨時間 (s)', step: 0.01 }, { path: 'camRollTau', label: '鏡頭滾轉追隨時間 (s)', step: 0.01 }, { path: 'hgShake', label: 'High-G 震動幅度 (0~0.5)', step: 0.01 }, { path: 'alarmMid', label: '飛彈警報第 2 段距離 (ft)', scale: 3.28084, step: 500 }, { path: 'alarmNear', label: '飛彈警報第 3 段距離 (ft)', scale: 3.28084, step: 500 }, { path: 'pullUpAlt', label: 'PULL UP 警告高度 (ft)', scale: 3.28084, step: 10 }, { path: 'visualRangeFt', label: '肉眼可見敵機距離 (ft)', step: 1000 }, { path: 'hudRangeFt', label: 'HUD 敵機框距離 (ft)', step: 1000 }, { path: 'targetRangeFt', label: '可選擇目標距離 (ft)', step: 1000 }, { path: 'radarScaleS', label: '雷達 S 最外圈距離 (ft，顯示比例)', step: 500 }, { path: 'radarScaleM', label: '雷達 M 最外圈距離 (ft，顯示比例)', step: 500 }, { path: 'radarDetectS', label: '雷達 S 探測敵機距離 (ft)', step: 5000 }, { path: 'radarDetectM', label: '雷達 M 探測敵機距離 (ft)', step: 5000 }] },
      { id: 'skin', label: '機體蒙皮（反光與凹凸）', obj: COMMON, fields: [{ path: 'skinReflect', label: '反光強度（0 = 不反光）', step: 0.1 }, { path: 'skinRough', label: '粗糙度（越小越亮面，0.05～1）', step: 0.02 }, { path: 'skinMetal', label: '金屬感 (0～1)', step: 0.05 }, { path: 'skinBump', label: '蒙皮凹凸強度（0 = 關閉）', step: 0.1 }, { path: 'skinAniso', label: '太陽紋（拉絲反光，0 = 關閉）', step: 0.05 }] },
      { id: 'fx', label: '特效倍率', obj: COMMON, fields: [{ path: 'flareGain', label: '太陽光暈明顯度', step: 0.1 }, { path: 'boomMissile', label: '飛彈爆炸大小倍率', step: 0.1 }, { path: 'boomAircraft', label: '飛機爆炸大小倍率', step: 0.1 }, { path: 'tracerFx', label: '曳光彈視覺倍率', step: 0.1 }, { path: 'bannerAlpha', label: '任務完成字樣不透明度 (0~1)', step: 0.05 }] },
      { id: 'special', label: '特殊兵裝（TLS／EML）', obj: COMMON, fields: [{ path: 'tlsVolume', label: 'TLS 照射音量 (0~1)', step: 0.05 }, { path: 'tlsArea', label: '玩家 TLS 命中面積倍率', step: 0.1 }, { path: 'tlsDamage', label: '玩家 TLS 傷害倍率', step: 0.05 }, { path: 'emlArea', label: '玩家 EML 命中面積倍率', step: 0.1 }] },
      { id: 'stealth', label: '匿蹤（Tyrant 等匿蹤機）', obj: COMMON, fields: [{ path: 'stealthHoming', label: '對匿蹤機的飛彈追蹤力倍率', step: 0.05 }, { path: 'stealthNearFt', label: '不會消失的距離 (ft)', step: 500 }, { path: 'stealthFarFt', label: '消失機率最高的距離 (ft)', step: 1000 }, { path: 'stealthChanceMin', label: '最近時消失機率 (0~1)', step: 0.05 }, { path: 'stealthChanceMax', label: '最遠時消失機率 (0~1)', step: 0.05 }, { path: 'stealthDurMin', label: '消失時間：最近 (s)', step: 0.1 }, { path: 'stealthDurMax', label: '消失時間：最遠 (s)', step: 0.1 }, { path: 'stealthGapNear', label: '判定間隔：最近 (s)', step: 0.5 }, { path: 'stealthGapFar', label: '判定間隔：最遠 (s)', step: 0.5 }] },
      { id: 'boom', label: '音爆', obj: COMMON, fields: [{ path: 'boomMach', label: '觸發馬赫數', step: 0.01 }, { path: 'boomReset', label: '重新準備的馬赫數', step: 0.01 }, { path: 'boomScale', label: '視覺大小倍率', step: 0.1 }, { path: 'boomVolume', label: '音量 (0~2)', step: 0.05 }] },
      { id: 'haptics', label: '手把震動與自適應扳機', obj: COMMON, fields: [{ path: 'hgTrigger', label: 'High-G：L2＋R2 都要壓過的行程 (0~1)', step: 0.05 }, { path: 'trigWall', label: '自適應扳機：阻力牆起點 (0~1 行程)', step: 0.1 }, { path: 'trigWallL', label: '自適應扳機：L2 阻力 (1~8)' }, { path: 'trigWallR', label: '自適應扳機：R2 阻力 (1~8)' }, { path: 'rumbleAB', label: '震動：後燃器 (0~1)', step: 0.02 }, { path: 'rumbleHG', label: '震動：High-G (0~1)', step: 0.02 }, { path: 'rumbleGunHit', label: '震動：被機砲命中 (0~1)', step: 0.02 }, { path: 'rumbleMslHit', label: '震動：被飛彈命中 (0~1)', step: 0.05 }] }] },
    { id: 'aircraft', label: '機體', note: '飛行性能即時生效；彈量類在下次出擊生效。', items: [...Object.values(AIRCRAFT).map((d) => ({ id: d.id, label: d.displayName, obj: d, fields: AC_FIELDS })), { id: 'UAV', label: 'UAV KITE（第二關的無人機，不能選用）', obj: UAV_DEF, fields: AC_FIELDS.filter((f) => !f.path.startsWith('psm.')) }] },
    { id: 'weapons', label: '飛彈', note: '鎖定與飛行性能即時生效（已在空中的飛彈也會套用）。', items: Object.values(WEAPONS).map((w) => ({ id: w.id, label: w.label, obj: w, fields: W_FIELDS })) },
    { id: 'gun', label: '機砲與熱焰彈', note: '', items: [{ id: 'GUN', label: '機砲', obj: GUN, fields: GUN_FIELDS }, { id: 'FLARE', label: '熱焰彈', obj: FLARE, fields: FLARE_FIELDS },
      { id: 'ZONES', label: '飛彈命中部位的傷害倍率', obj: HIT_ZONES, fields: [{ path: 'cockpit', label: '機艙（完全命中）', step: 0.05 }, { path: 'fuselage', label: '機身', step: 0.05 }, { path: 'wing', label: '機翼', step: 0.05 }, { path: 'tail', label: '機尾', step: 0.05 }] }] },
    { id: 'ai', label: 'AI', note: '群組倍率即時生效；技術等級與難度在下次出擊生效。1 = 原始值，例如閃躲 3 = 原本的三倍。', items: [
      ...Object.keys(AI_GROUPS).map((k) => ({ id: 'group:' + k, label: 'AI 群組｜' + AI_GROUPS[k].label, obj: AI_GROUPS[k],
        fields: k === 'wingVsTyrant' || k === 'wingVsStingray' ? GROUP_FIELDS.slice(0, 2)
          : k === 'tyrantHeld' ? [...GROUP_FIELDS.slice(0, 3), { path: 'hp', label: '耐久倍率（進場時）', step: 0.5 }, { path: 'dmgTaken', label: '受到的傷害倍率（0.1 = 減傷 90%）', step: 0.05 }]
          : k === 'tyrantFree' ? [...GROUP_FIELDS.slice(0, 3), { path: 'hp', label: '耐久倍率（解放時換算，已受的損傷比例保留）', step: 0.5 }]
          : GROUP_FIELDS })),
      ...[1, 2, 3, 4].map((n) => ({ id: 'skill:' + n, label: `技術等級 ${n}｜${SKILLS[n].label}`, obj: SKILLS[n], fields: SKILL_FIELDS })),
      { id: 'skill:tyrant', label: '技術等級｜Tyrant（固定用這一組，不受難度影響）', obj: TYRANT_SKILL, fields: SKILL_FIELDS },
      ...Object.keys(DIFFICULTIES).map((k) => ({ id: 'diff:' + k, label: '難度｜' + DIFFICULTIES[k].label, obj: DIFFICULTIES[k], fields: DIFF_FIELDS })),
    ] },
    { id: 'ground', label: '地面與艦艇', note: '第 41.6 版：島上的防空砲與地對空飛彈（敵方）、三艘我方艦艇。積極度 = 開火頻率與反應；命中率 = 飛彈追蹤力倍率與機砲散布。即時生效（耐久在下次出擊生效）。', items: [
      { id: 'aagun', label: GROUND.aagun.label, obj: GROUND.aagun, fields: [{ path: 'range', label: '射程 (ft)', scale: FT, step: 100 }, { path: 'aggression', label: '攻擊積極度', step: 0.05 }, { path: 'accuracy', label: '命中率', step: 0.05 }, { path: 'hp', label: '耐久（標準飛彈一發 46）' }] },
      { id: 'sam', label: GROUND.sam.label, obj: GROUND.sam, fields: [{ path: 'range', label: '射程 (ft)', scale: FT, step: 100 }, { path: 'aggression', label: '攻擊積極度', step: 0.05 }, { path: 'accuracy', label: '命中率', step: 0.05 }, { path: 'hp', label: '耐久（標準飛彈一發 46）' }] },
      { id: 'ship', label: GROUND.ship.label, obj: GROUND.ship, fields: [{ path: 'range', label: '防空砲射程 (ft)', scale: FT, step: 100 }, { path: 'samRange', label: '艦載飛彈射程 (ft)', scale: FT, step: 500 }, { path: 'aggression', label: '攻擊積極度', step: 0.05 }, { path: 'accuracy', label: '命中率', step: 0.05 }, { path: 'hp', label: '耐久' },
        { path: 'ecmRange', label: 'ECM 範圍 (ft)', scale: FT, step: 1000 }, { path: 'ecmHoming', label: 'ECM：我方飛彈追蹤力倍率', step: 0.05 }, { path: 'ecmFlare', label: 'ECM：敵機熱焰彈誘騙機率倍率', step: 0.05 }, { path: 'speed', label: '航速 (kt)', scale: KT }] },
      { id: 'layout', label: '島嶼防空陣地的數量（下次出擊生效）', obj: GROUND, fields: [{ path: 'perIslandMin', label: '每座島最少' }, { path: 'perIslandMax', label: '每座島最多' }] },
    ] },
    stingraySection(),
  ];
}

export function getPath(o: any, path: string): any { let v = o; for (const k of path.split('.')) { if (v == null) return undefined; v = v[k]; } return v; }
export function setPath(o: any, path: string, val: number) {
  const ks = path.split('.'); let v = o;
  for (let i = 0; i < ks.length - 1; i++) { v = v[ks[i]]; if (v == null) return; }
  v[ks[ks.length - 1]] = val;
}

type Snapshot = Record<string, Record<string, Record<string, number>>>;
/** 收集目前所有可調參數的值 */
export function collectTuning(settings: Settings): Snapshot {
  const out: Snapshot = {};
  for (const sec of tuningSections(settings)) {
    out[sec.id] = {};
    for (const it of sec.items) {
      const o: Record<string, number> = {};
      for (const f of it.fields) { const v = getPath(it.obj, f.path); if (typeof v === 'number') o[f.path] = v; }
      out[sec.id][it.id] = o;
    }
  }
  return out;
}
/** 把一份參數套用到遊戲資料（只接受已知欄位的數值） */
export function applyTuning(settings: Settings, snap: any) {
  if (!snap || typeof snap !== 'object') return;
  if (snap.aircraft) for (const k of Object.keys(snap.aircraft)) { const n = AIRCRAFT_ALIAS[k]; if (n && !snap.aircraft[n]) snap.aircraft[n] = snap.aircraft[k]; }
  for (const sec of tuningSections(settings)) for (const it of sec.items) {
    const src = snap[sec.id] && snap[sec.id][it.id];
    if (!src) continue;
    for (const f of it.fields) { const v = src[f.path]; if (typeof v === 'number' && isFinite(v) && typeof getPath(it.obj, f.path) === 'number') setPath(it.obj, f.path, v); }
  }
}

const KEY = 'azr.tuning.v4';
let DEFAULTS: Snapshot | null = null;
export const TuningStore = {
  /** 啟動時呼叫：先記下預設值，再套用已儲存的調整 */
  init(settings: Settings) {
    // 專案預設參數（data/default-tuning.json）。檔案裡的 radar、audio 是舊的（45.67 起雷達與音量只在設定頁），沒有對應的分類，套用時自動略過
    const dt: any = defaultTuning;
    applyTuning(settings, dt);
    DEFAULTS = collectTuning(settings);
    try {
      let s = localStorage.getItem(KEY);
      if (!s) {
        // 第 33 版：飛行模型依 AC7／8 研究重新校準。舊存檔中與操縱手感相關的數值不再沿用（會蓋掉新的校準），其餘調整保留
        const v3 = localStorage.getItem('azr.tuning.v3');
        if (v3) {
          const o = JSON.parse(v3);
          const DROP_AC = ['pitchRate', 'rollRate', 'yawRate', 'highGMultiplier', 'energyBleed', 'psm.pitchRate', 'psm.maxDuration'];
          for (const k of Object.keys(o.aircraft || {})) for (const f of DROP_AC) delete o.aircraft[k][f];
          if (o.common && o.common.flight) for (const f of ['pitchMul', 'rollMul', 'yawMul', 'hgUpDeg', 'hgDownDeg']) delete o.common.flight[f];
          s = JSON.stringify(o); localStorage.setItem(KEY, s);
        }
      }
      if (!s) {
        // 第 14 版：舊存檔的彈量換算成新倍率（機砲 ×2、飛彈 ×3），其餘調整保留
        const old = localStorage.getItem('azr.tuning.v2');
        if (old) {
          const o = JSON.parse(old);
          for (const k of Object.keys(o.aircraft || {})) { const a = o.aircraft[k]; if (a.gunAmmo) a.gunAmmo *= 2; if (a['standardMissiles.count']) a['standardMissiles.count'] *= 3; }
          for (const k of Object.keys(o.weapons || {})) { const w = o.weapons[k]; if (w.ammo) w.ammo *= 3; }
          s = JSON.stringify(o); localStorage.setItem(KEY, s);
        }
      }
      if (s) {
        const o = JSON.parse(s);
        // 第 36～37 版：4AAM 改為 25,000 ft、HVAA 改為 22,000 ft。舊存檔中的這兩個鎖定距離不再沿用（只升級一次）
        if (localStorage.getItem('azr.tuning.wver') !== '2') {
          for (const id of ['4AAM', 'HVAA']) if (o.weapons && o.weapons[id]) delete o.weapons[id].lockRange;
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.wver', '2');
        }
        // 第 44.73 版（使用者指定）：HVAA 彈藥數 36，蓋過瀏覽器裡存的舊值（只升級一次）
        if (localStorage.getItem('azr.tuning.wver3') !== '1') { if (o.weapons && o.weapons.HVAA) delete o.weapons.HVAA.ammo; localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.wver3', '1'); }
        // 第 40.3 版：雷達顯示比例改為 S 12,000／M 60,000 ft。已儲存的參數裡若有舊的雷達量程，移除一次（其餘調整保留）
        if (localStorage.getItem('azr.tuning.rver') !== '2') { delete o.radar; localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.rver', '2'); }
        // 第 42.11 版：使用者後來指定的震盪束規則（光束直徑 600 ft、第四階段發射 3 秒）蓋過瀏覽器裡存的舊值；機首圓錐已不再使用（只升級一次）
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 1) {
          const b = o.stingray && o.stingray.beam;
          if (b) { delete b.radius; delete b.fire4; delete b.cone; }
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '1');
        }
        // 第 42.12 版（使用者指定）：第二關倒數距離改成 500 km，蓋過瀏覽器裡存的 90（只升級一次）
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 2) {
          const bd = o.stingray && o.stingray.body;
          if (bd) delete bd['base.startKm'];
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '2');
        }
        // 第 42.13 版（使用者指定）：第二關無人機的攻擊欲望改成 0.8，蓋過瀏覽器裡存的舊值（只升級一次）
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 3) {
          const gu = o.ai && o.ai['group:uav'];
          if (gu) delete gu.aggression;
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '3');
        }
        // 第 42.14 版（使用者指定）：AAM／AAGUN 耐久 20、CIWS 60，蓋過瀏覽器裡存的舊值（只升級一次）
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 4) {
          const pp = o.stingray && o.stingray.parts;
          if (pp) { delete pp['ciws.hp']; delete pp['sam.hp']; delete pp['aagun.hp']; }
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '4');
        }
        // 第 42.97 版（使用者指定）：AAM／AA GUN 改成冷卻＋攻擊欲望，命中率 25%；移除瀏覽器裡存的舊值（只升級一次）
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 5) {
          const st = o.stingray;
          if (st) { delete st.aam; delete st.aagun; }
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '5');
        }
        // 第 43.12 版（v10 劇本）：ANZU 本體 HP 減半成 1000，蓋過瀏覽器裡存的舊值（只升級一次）
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 6) {
          const pp = o.stingray && o.stingray.parts;
          if (pp) delete pp['hull.hp'];
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '6');
        }
        // 第 43.28 版（使用者指定）：EML 攻擊力 -50%（40 → 20），移除瀏覽器裡存的舊值（只升級一次）
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 7) {
          if (o.weapons && o.weapons.EML) delete o.weapons.EML.damage;
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '7');
        }
        // 第 43.35 版（使用者指定）：ANZU 階段改成 80／40／20%、CIWS 3,000 ft 規則、UAV 數量與攻擊欲望 0.75、命中率 0.25；移除瀏覽器裡存的舊值（只升級一次）
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 8) {
          const st = o.stingray;
          if (st && st.body) for (const k of ['phaseHp.1', 'phaseHp.2', 'phaseHp.3']) delete st.body[k];
          if (st && st.parts) delete st.parts['core.hp'];
          if (st && st.ciws) for (const k of ['range', 'laserRange', 'laserHit']) delete st.ciws[k];
          if (st) delete st.uav;
          const gu = o.ai && o.ai['group:uav'];
          if (gu) { delete gu.aggression; delete gu.accuracy; }
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '8');
        }
        // 第 43.74 版（使用者指定）：ANZU 的 AA GUN 命中率 0.15 起跳、每難度 +0.05；移除瀏覽器裡存的舊值（只升級一次）
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 9) {
          const ag = o.stingray && o.stingray.aagun;
          if (ag) { delete ag.accuracy; delete ag.accuracyStep; }
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '9');
        }
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 10) {
          const pp = o.stingray && o.stingray.parts;
          if (pp) delete pp['hull.hp'];      // 第 43.88 版（使用者指定）：本體 HP 改為 1500
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '10');
        }
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 11) {
          const pp = o.stingray && o.stingray.parts;
          if (pp) delete pp['hull.hp'];      // 第 43.90 版（使用者指定）：本體 HP 改為 3000
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '11');
        }
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 12) {
          const pp = o.stingray && o.stingray.parts;
          if (pp) delete pp['hull.hp'];      // 第 44.00 版（使用者指定）：本體 HP 改為 4000
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '12');
        }
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 13) {
          const aa = o.stingray && o.stingray.aam;
          if (aa) { delete aa.accuracy; delete aa.accuracyStep; }      // 第 44.46 版（使用者指定）：ANZU AAM 命中率 0.45／0.55／0.65／0.75，蓋過瀏覽器裡存的舊值（只升級一次）
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '13');
        }
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 14) {
          const bd = o.stingray && o.stingray.body;
          if (bd) { delete bd['path.alt']; delete bd['path.bossAlt']; }      // 第 44.58 版（使用者指定）：ANZU 搜索 10,800 ft、Boss 戰 13,900 ft，蓋過瀏覽器裡存的舊值（只升級一次）
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '14');
        }
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 15) {
          const pp = o.stingray && o.stingray.parts;
          if (pp) { delete pp['aagun.hp']; delete pp['sam.hp']; delete pp['core.hp']; }      // 第 44.71 版（使用者指定）：AA GUN 50、AAM 60、產生器 500，蓋過瀏覽器裡存的舊值（只升級一次）
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '15');
        }
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 16) {
          const bm = o.stingray && o.stingray.beam;
          if (bm) { delete bm.hitPlayer; for (const k of ['hitPreEasy', 'hitPreNormal', 'hitPreHard', 'hitPreAce', 'hitEasy', 'hitNormal', 'hitHard', 'hitAce']) delete bm[k]; }      // 第 44.77 版（使用者指定）：震盪束對玩家的傷害依難度與是否取得警告系統（只升級一次）
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '16');
        }
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 17) {
          // 第 45.63 版（導演指定）：速度、加速、後燃器改成各機種的真實性能，蓋過瀏覽器裡存的舊值（只升級一次；UAV 不動）
          for (const k of Object.keys(o.aircraft || {})) if (k !== 'UAV') for (const f of ['maxSpeed', 'maxSpeedSL', 'milSpeed', 'milSpeedSL', 'cruiseSpeed', 'minControllableSpeed', 'acceleration', 'afterburnerThrust']) delete o.aircraft[k][f];
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '17');
        }
        if (+(localStorage.getItem('azr.tuning.s2ver') || 0) < 18) {
          const bd = o.stingray && o.stingray.body;
          if (bd) { delete bd['path.alt']; delete bd['path.bossAlt']; }      // 47.15（導演指定）：ANZU 搜索、Boss 戰都 20,000 ft，蓋過瀏覽器裡存的舊值（只升級一次）
          localStorage.setItem(KEY, JSON.stringify(o)); localStorage.setItem('azr.tuning.s2ver', '18');
        }
        applyTuning(settings, o);
      }
    } catch { /* 忽略 */ }
  },
  defaults(): Snapshot { return DEFAULTS || {}; },
  /** 第 42.6 版：存檔的原始字串（參數頁「離開（不套用）」用來把「還原預設」刪掉的存檔放回去） */
  raw(): string | null { try { return localStorage.getItem(KEY); } catch { return null; } },
  setRaw(v: string | null) { try { if (v === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch { /* 忽略 */ } },
  save(settings: Settings): boolean { try { localStorage.setItem(KEY, JSON.stringify(collectTuning(settings))); return true; } catch { return false; } },
  reset(settings: Settings) { if (DEFAULTS) applyTuning(settings, DEFAULTS); try { localStorage.removeItem(KEY); } catch { /* 忽略 */ } },
};
