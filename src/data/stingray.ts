import type { AircraftDefinition } from './aircraft';
import { AIRCRAFT } from './aircraft';

/**
 * 第 42 版：第二關「雲海巨獸」的頭目 Stingray（XB-90 匿蹤洲際打擊平台）與 UAV 的資料。
 *   部件位置由模型（assets/models/stingray.glb）的節點量出來，單位公尺，機體座標：+X 右、+Y 上、-Z 機首。
 *   模型翼展縮放成 396 m（約 1,300 ft）。數值照關卡劇本的「實作規劃」。
 */
const FT = 0.3048;
export type PartKind = 'hull' | 'core' | 'ciws' | 'sam' | 'aagun' | 'engine' | 'mainEngine' | 'emitter';
export interface PartSpec { kind: PartKind; node: string; p: [number, number, number]; ex?: [number, number, number] }
/** 模型 → 機體座標：縮放、置中（見 GltfModels 的 normalizeBoss） */
/** 第 42.3 版（使用者指定）：整架放大 250%（翼展 396 m → 990 m）。部件位置、命中判定、模型縮放都乘這個數 */
export const STINGRAY_SIZE = 2.5;
const SZ = STINGRAY_SIZE;
const sv = (v: [number, number, number]): [number, number, number] => [v[0] * SZ, v[1] * SZ, v[2] * SZ];
export const STINGRAY_MODEL = { scale: (396 / 4224) * SZ, center: [3.77294921875 * 0.2, 1300 * 0.2, -3879.488182067871 * 0.2] as [number, number, number] };
const PARTS_1X: PartSpec[] = [
  {kind: "mainEngine", node: "Port / stern block 780", p: [14.6, -3.3, 52.7], ex: [14.6, -3.3, 55.5]},
  {kind: "engine", node: "Port / stern block 3560", p: [66.8, -3.3, 42.0], ex: [66.8, -3.3, 44.8]},
  {kind: "engine", node: "Port / stern block 5860", p: [109.9, -3.3, 45.9], ex: [109.9, -3.3, 48.7]},
  {kind: "engine", node: "Port / stern block 7740", p: [145.1, -3.3, 51.4], ex: [145.1, -3.3, 54.2]},
  {kind: "mainEngine", node: "Starboard / stern block 780", p: [-14.6, -3.3, 52.7], ex: [-14.6, -3.3, 55.5]},
  {kind: "engine", node: "Starboard / stern block 3560", p: [-66.8, -3.3, 42.0], ex: [-66.8, -3.3, 44.8]},
  {kind: "engine", node: "Starboard / stern block 5860", p: [-109.9, -3.3, 45.9], ex: [-109.9, -3.3, 48.7]},
  {kind: "engine", node: "Starboard / stern block 7740", p: [-145.1, -3.3, 51.4], ex: [-145.1, -3.3, 54.2]},
  {kind: "core", node: "Emitter / recessed optical assembly", p: [-0.0, -1.1, 7.1]},
  // 第 42.13 版（使用者指定）：CIWS、AAM、AAGUN 全部移到機身靠後側的上層邊緣（後緣往前 16～30 m 的上表面，高度照模型實際的表面），避開 8 具引擎（左右各 20 m 內不放）
  {kind: "ciws", node: "Laser CIWS 01", p: [0, -3.04, 24.8]},
  {kind: "ciws", node: "Laser CIWS 02", p: [-83.6, 1.48, 28.0]},
  {kind: "ciws", node: "Laser CIWS 03", p: [83.6, 1.48, 28.0]},
  {kind: "ciws", node: "Laser CIWS 04", p: [-156.4, -1.96, 40.4]},
  {kind: "ciws", node: "Laser CIWS 05", p: [156.4, -1.96, 40.4]},
  {kind: "sam", node: "AAM 01", p: [-38.8, 3.56, 30.8]},
  {kind: "sam", node: "AAM 02", p: [38.8, 3.56, 30.8]},
  {kind: "sam", node: "AAM 03", p: [-50.0, 3.28, 27.2]},
  {kind: "sam", node: "AAM 04", p: [50.0, 3.28, 27.2]},
  {kind: "sam", node: "AAM 05", p: [-100.4, 0.4, 35.6]},
  {kind: "sam", node: "AAM 06", p: [100.4, 0.4, 35.6]},
  {kind: "sam", node: "AAM 07", p: [-134.0, -0.8, 38.8]},
  {kind: "sam", node: "AAM 08", p: [134.0, -0.8, 38.8]},
  {kind: "sam", node: "AAM 09", p: [-167.6, -2.16, 41.6]},
  {kind: "sam", node: "AAM 10", p: [167.6, -2.16, 41.6]},
  {kind: "aagun", node: "AAGUN 01", p: [-55.6, 1.96, 32.4]},
  {kind: "aagun", node: "AAGUN 02", p: [55.6, 1.96, 32.4]},
  {kind: "aagun", node: "AAGUN 03", p: [-78.0, 1.16, 32.0]},
  {kind: "aagun", node: "AAGUN 04", p: [78.0, 1.16, 32.0]},
  {kind: "aagun", node: "AAGUN 05", p: [-89.2, 0.68, 35.2]},
  {kind: "aagun", node: "AAGUN 06", p: [89.2, 0.68, 35.2]},
  {kind: "aagun", node: "AAGUN 07", p: [-122.8, -0.28, 37.2]},
  {kind: "aagun", node: "AAGUN 08", p: [122.8, -0.28, 37.2]},
  {kind: "aagun", node: "AAGUN 09", p: [-128.4, -0.6, 32.4]},
  {kind: "aagun", node: "AAGUN 10", p: [128.4, -0.6, 32.4]},
  {kind: "aagun", node: "AAGUN 11", p: [-178.8, -1.16, 42.4]},
  {kind: "aagun", node: "AAGUN 12", p: [178.8, -1.16, 42.4]},
];
export const STINGRAY_PARTS: PartSpec[] = PARTS_1X.map((q) => ({ ...q, p: sv(q.p), ex: q.ex ? sv(q.ex) : undefined }));
/** 本體的命中判定：沿著機身與兩翼排開的球（打到任何一顆都算打到本體） */
export const STINGRAY_HULL: [number, number, number, number][] = ([
  [0, 0, -38, 26], [0, 0, 8, 34], [0, -2, 46, 24],
  [-40, 3, 4, 28], [40, 3, 4, 28], [-80, 2, 18, 24], [80, 2, 18, 24], [-120, 0, 32, 20], [120, 0, 32, 20], [-160, -2, 42, 15], [160, -2, 42, 15],
] as [number, number, number, number][]).map((h) => [h[0] * SZ, h[1] * SZ, h[2] * SZ, h[3] * SZ]);
/** 震盪束發射點（機首兩根長叉的前端中間）與兩根叉的前端 */
export const STINGRAY_NOSE: [number, number, number] = sv([0, 0.3, -69]);
export const STINGRAY_PRONGS: [number, number, number][] = [sv([-24.4, 0.3, -69]), sv([24.4, 0.3, -69])];
export const SHOCK_ORIGIN_CLEARANCE = 150 * FT;

export const STINGRAY = {
  hp: 1000,      // 第 43.12 版（v10 劇本）：本體 HP 減半
  /** 補給一次算過了幾秒（Stingray 繼續前進） */
  resupplySec: 30,
  speed: 250 / 3.6,                 // 巡航 250 km/h
  /** 各部件的名稱、耐久、命中判定半徑（m） */
  part: {
    hull: { name: 'ANZU', hp: 4000, r: 60 * SZ },
    core: { name: 'SHOCK GENERATOR', hp: 500, r: 20 * SZ },      // 第 43.35 版（使用者指定）：震盪束產生器與加速核心合併成一個（在加速核心的位置），HP 400
    ciws: { name: 'LASER CIWS', hp: 60, r: 13 * SZ },
    sam: { name: 'AAM', hp: 60, r: 12 * SZ },
    // 第 44.71 版（使用者指定）：AA GUN 50、AAM 60、震盪束產生器 500
    aagun: { name: 'AA GUN', hp: 50, r: 11 * SZ },
    engine: { name: 'ENGINE', hp: 150, r: 15 * SZ },
    mainEngine: { name: 'MAIN ENGINE', hp: 300, r: 18 * SZ },
    emitter: { name: 'SHOCK GENERATOR', hp: 1000, r: 24 * SZ },
  } as Record<PartKind, { name: string; hp: number; r: number }>,
  collide: { hullDamage: 60 },      // 第 42.11 版：玩家撞上本體時，本體受到的傷害（玩家自己依難度的「相撞」扣耐久）
  hullResist: { GUN: 0.98, EML: 0.8, TLS: 0.9 } as Record<string, number>,      // 第 42.14 版（使用者指定）：本體對機砲、電磁砲、雷射的減傷比例
  p4LockSec: 10,                    // 第 42.12 版：進入第四階段後本體鎖血幾秒
  coreBonusDamage: 200,             // 能量核心被破壞：本體追加傷害（我自行決定的規則，其餘不變）
  phaseHp: [1.0, 0.8, 0.4, 0.2],      // 第 43.35 版（使用者指定）：80% 第二階段、40% 第三階段、20% 第四階段
  repairHeal: 0.2,      // 47.12（導演指定）：奈米修復結束時本體回復最大耐久的 20%（只有一次）
  cloak: { on: [5, 15], off: [5, 10], uavN: 3, uavOn: [8, 20], uavOff: [3, 5] },      // 第 42.13 版：無人機還有 3 架以上時，隱形 8～20 秒、現身 3～5 秒（逼玩家先處理無人機）      // Boss 戰（劇本）：隱形秒數、現身秒數
  /** 搜索階段獨有（第 42.4 版，使用者指定）：每隔 8～15 秒關閉匿蹤 2～4 秒（只看得到，還不能鎖定、攻擊） */
  searchFlicker: { gap: [8, 15] as [number, number], show: [2, 4] as [number, number] },
  /**
   * 雷射 CIWS（第 42.1 版，使用者指定的規則）：
   *   - 飛彈飛到某一座 CIWS 的 2,000 ft 內才會被雷射打（range）；遠遠發射不會一出手就被打掉。
   *   - 擊落的機率看「發射時離 Stingray 多遠」（rate：[距離 ft, 機率]，中間線性內插）：5,000 ft 以外 95%、3,500 ft 75%、2,000 ft 30%、1,000 ft 以內 0%。
   *   - 每一座打過一次要冷卻 30 秒（不管有沒有打中）；五座輪流，被擊毀的不算；全部在冷卻就攔不了。
   *   laserRange = 照射戰機的瞄準範圍（2,000 ft）；reach = 光束的射程（6,000 ft：鎖上之後目標飛出這個距離才斷）。
   *   第 42.6 版：搜索階段也照這一套（之前搜索階段是水平 1,500 m 內一律擊落，不符合 2,000 ft）；searchRange 已不使用。
   */
  /** 第 43.35 版（使用者指定）：range = 3,000 ft 內才開火；engage = 每一座對每一枚飛彈開火的機率（開火就命中）；laserHit = 照射戰機：3,000 ft 內每座每秒擲一次的機率 */
  ciws: { engage: 0.95, range: 3000 * FT, rate: [[1000, 0], [2000, 0.3], [3500, 0.75], [5000, 0.95]] as [number, number][], cooldown: 30, searchRange: 1500, laserRange: 3000 * FT, reach: 6000 * FT, laserDps: 70, laserHit: 0.05, laserSec: 3, laserGap: 4, stagger: [1, 2] as [number, number], beamLen: 30000 * FT },      // 第 42.7 版：stagger = 每次開火後隔幾秒才輪到下一座；beamLen = 光束穿透後的長度極限
  /**
   * 命中率（第 42.2 版，使用者指定）＝「這一次有沒有瞄在會打中你的那條線上」的機率：
   *   雷射 CIWS 打戰機 10%（laserHit）、AA GUN 20%（每一發）、震盪束 30%（每一發）——沒中的那些是故意偏開、從旁邊擦過去，自己飛進去照樣會中，要自己躲。
   *   AAM 例外：每一枚都真的朝目標射過來，只是追蹤力弱（accuracy 0.25 = 追蹤力的倍率）。
   */
  /**
   * 第 42.97 版（使用者指定）：AAM 與 AA GUN 各有一個全機共用的冷卻；冷卻結束後每秒擲一次「攻擊欲望」，擲中才攻擊，攻擊後重新冷卻。
   *   同一時間只有一座發射器在攻擊。每提高一個遊戲難度（簡單 → 普通 → 困難 → ACE），攻擊欲望 +10%、命中率 +5%（以「簡單」為基準）。
   *   AAM：欲望 50%、命中率 25%（= 追蹤力倍率，每一枚都真的朝目標飛）、冷卻 20 秒；AA GUN：欲望 50%、命中率 25%、冷卻 15 秒
   */
  aam: { cooldown: 20, desire: 0.5, range: 10000 * FT, flight: 20000 * FT, accuracy: 0.45, desireStep: 0.1, accuracyStep: 0.1 },      // 第 44.46 版（使用者指定）：命中率 簡單 0.45／普通 0.55／困難 0.65／ACE 0.75      // range = 瞄準範圍（目標在這個距離內才發射）；flight = 飛彈最多飛多遠
  aagun: { cooldown: 15, chance: 0.5, burst: 2, accuracy: 0.15, rof: 12, range: 6000 * FT, flight: 10000 * FT, desireStep: 0.1, accuracyStep: 0.05 },      // chance = 攻擊欲望；range = 瞄準範圍；flight = 砲彈最多飛多遠
  /** UAV：waves = 第二階段三批各幾架；hide = 第三階段每次隱形前放幾架；phase4 = 第四階段放幾架；skill = 技術等級 1～4（AI 群組倍率在「AI」分頁的「第二關 UAV」） */
  uav: { phase1: 10, waves: [10, 10, 10], waveGap: 30, hide: 5, phase3: 20, phase4: 20, selfDestructR: 300 * FT, selfDestructDmg: 40, skill: 1, guardCheck: 5, guardChance: 0.5, guardSec: 10, acc: [0.25, 0.25] },      // 第 43.35 版（使用者指定）：命中率 0.25
  beam: { hit: 0.3, aim: 60000 * FT, range: 100000 * FT, radius: 300 * FT, charge3: 12, fire3: 3, jamResume: 10, charge4: 10, fire4: 3, gap4: [5, 8], fadeSec: 8, ringK: 3, warnFromShot: 4, aimFreeze: 0.6, cone: 180, sweepDeg: 1, hitPreEasy: 0.08, hitPreNormal: 0.10, hitPreHard: 0.12, hitPreAce: 0.16, hitEasy: 0.15, hitNormal: 0.20, hitHard: 0.25, hitAce: 0.35, hitWing: 0.35, blackout: 1.5, modeHint: 1 },
  search: { rippleGap: [6, 8], rippleLife: 1.5, jitter: 1500 * FT, relay: [0.4, 0.6], resync: [0, 0.8], jamGap: [22, 34], jamSec: 4, eyeR: 10000 * FT, confirmDist: 6000 * FT, confirmDeg: 4.5, confirmSec: 2, nearFt: 20000 },
  base: { startKm: 500, stepKm: 5 },      // 距基地防空區：搜索開始時 90 公里，以巡航速度逼近；每 5 公里播報一次
  /** 航線：戰場東北方的一個大圓（故事上它一路飛向基地；距離另外計算） */
  path: { cx: 24000, cz: -24000, r: 14000, alt: 20000 * 0.3048, bossAlt: 20000 * 0.3048 },      // 47.15（導演 12-18：「主角，anzu，anzu尾流，都在20000ft」「敵機跟raven 1也在 20000ft」）：ANZU 搜索與 Boss 戰都 20,000 ft（原本 10,800／13,900 ft）
       // 第 44.58 版（使用者指定）：陰雨雲頂 11,000 ft，搜索 10,800 ft、Boss 戰 13,900 ft（原本 13,300／16,400 ft，配合舊的 13,500 ft 雲海）      // 第 42.14 版：航線改成漫遊（見 Stingray.ts 的 WANDER）；cx、cz、r 已不使用
};

/** UAV（KITE 07）：小型無人戰鬥機。不在機體清單裡（編成畫面選不到），由第二關的導演直接生成 */
export const UAV_DEF: AircraftDefinition = (() => {
  const b = JSON.parse(JSON.stringify(AIRCRAFT['Su-30']));      // 第 42.6 版：深拷貝——UAV 可以在參數頁單獨調整，不能和 Su-30 共用同一個 response／sensor／失速設定
  return {
    ...b, id: 'UAV', displayName: 'UAV KITE', shortName: 'UAV', gltf: 'uav', scale: 1,
    collisionShape: { type: 'sphere', radius: 7 }, role: '無人戰鬥機',
    maxSpeed: 330, cruiseSpeed: 230, minControllableSpeed: 55, acceleration: 16, afterburnerThrust: 22,
    pitchRate: 46, rollRate: 170, maxHP: 18, flareCount: 0, supportsPSM: false, psm: null, gunAmmo: 400,
    standardMissiles: { allowed: ['MSL'], count: 4 }, specialWeaponSlots: { slots: 0, allowed: [] },
    visualEffectsAnchors: { ...b.visualEffectsAnchors, engines: [[-1.4, 0.2, 3.3], [1.4, 0.2, 3.3]], wingtips: [[-4.4, 0.3, 0.6], [4.4, 0.3, 0.6]], pylons: [[-1.6, -0.2, 0], [1.6, -0.2, 0]] },
    cameraOffsets: b.cameraOffsets,
  } as AircraftDefinition;
})();
/** 第 43.12 版：RAVEN 1 的 SF 37 偵察機（模型 models/sf37.glb，單位公尺、機頭 -Z）。沒有武裝，劇情控制飛行 */
export const RAVEN_DEF: AircraftDefinition = (() => {
  const b = JSON.parse(JSON.stringify(AIRCRAFT['F/A-18']));
  return {
    ...b, id: 'SF37', displayName: 'SF 37 VIGGEN', shortName: 'SF 37', gltf: 'sf37', scale: 1,
    collisionShape: { type: 'sphere', radius: 8 }, role: '偵察機', maxHP: 999, flareCount: 0, gunAmmo: 0,
    standardMissiles: { allowed: ['MSL'], count: 0 }, specialWeaponSlots: { slots: 0, allowed: [] },
    visualEffectsAnchors: { ...b.visualEffectsAnchors, engines: [[0, 0.3, 7.6]], wingtips: [[-5.2, -0.3, 5.6], [5.2, -0.3, 5.6]], pylons: [] },
  } as AircraftDefinition;
})();
/** UAV 模型 → 機體座標的縮放（翼展約 9 m） */
export const UAV_MODEL = { scale: 9 / 29.2 };
