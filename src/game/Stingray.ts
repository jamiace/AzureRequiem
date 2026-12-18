import { anyInHud } from './hudRange';
import { S2STATE, type PilotGoal } from './s2state';
import * as THREE from 'three';
import type { Sim } from './Sim';
import { Aircraft } from './Aircraft';
import { GroundUnit, fireShell, launchSam, firePathClear } from './Ground';
import { GUN } from '../data/weapons';
import { AIController } from '../ai/AIController';
import { Missile } from '../combat/WeaponSystem';
import { WEAPONS } from '../data/weapons';
import { newEnemyUnit } from '../data/roster';
import { DIFFICULTIES } from '../data/aiProfiles';
import { ARENA_HALF, arenaDist, terrainHeight } from '../world/terrain';
import { RAVEN_DEF } from '../data/stingray';
/** 第 45.03 版：追殺 RAVEN 1 的戰機待命在無人機群後方的距離（50,000 ft） */
const HOLD_BACK = 15240;
import { STINGRAY as C, STINGRAY_SIZE, STINGRAY_PARTS, STINGRAY_HULL, STINGRAY_NOSE, STINGRAY_PRONGS, SHOCK_ORIGIN_CLEARANCE, UAV_DEF, PartKind } from '../data/stingray';
import radioLinesJson from '../../data/radio-lines.json';
/** 第 42.16 版（使用者指定）：砸到地面或海面後持續爆炸的秒數；之後整架完全焦黑、在幾秒內消失 */
export const BURN_SEC = 15, BURN_FADE = 4;      // 第 44.88 版（使用者指定）：落海滑行 8 秒後大爆炸，炸 15 秒收工（原本 26 秒）
const GROUND_PTS: [number, number, number][] = [...STINGRAY_HULL.map((h) => [h[0], h[1], h[2]] as [number, number, number]), [-198 * STINGRAY_SIZE, 0, 51 * STINGRAY_SIZE], [198 * STINGRAY_SIZE, 0, 51 * STINGRAY_SIZE], STINGRAY_NOSE];
const BEAM_HULL = [...STINGRAY_HULL, ...[...GROUND_PTS.slice(-3), ...STINGRAY_PRONGS].map(([x, y, z]) => [x, y, z, 0])];

/**
 * 第 42 版：第二關「雲海巨獸」——頭目 Stingray 與整關的導演。
 *
 * 流程（照關卡劇本）：開場 → 第一波（Su-30 ×4、Su-35 ×2）→ 第二波（Su-30 ×4、Su-35 ×4＋無人機）→ 搜索（漣漪、影武者、干擾的颱風眼、目視確認）
 *   → Boss 戰四個階段（100% 浮上／80% 無人機群／60% 震盪／40% 霸主）→ HP 歸零且 6 具引擎＋2 具主引擎全毀 = 勝利。
 *   飛出戰場 = 補給（不算失敗）。Stingray 抵達基地防空區（估計距離歸零）= 失敗。
 *
 * 對遊戲其他部分的介面和 D01 的劇情導演（Director）相同（update／onDamage／onDestroyed／…），Sim 直接把它當成 story 用。
 * 純邏輯（不碰 DOM）。畫面（StingrayView）、HUD、主程式只讀這裡的公開狀態與 sim 的事件。
 */
/**
 * 第 43.12 版：v10 劇本（《第二關劇本草稿》v10）的台詞編號（M2-*，語音包裡的檔名）。
 *   數字 = 停頓秒數；字串 = 台詞編號（連續的字串一句接一句播）。舊的 S2-* 台詞群組（mission2-lines.json）不再使用
 */
const M = (n: string) => 'M2-' + n;
const V: Record<string, (string | number)[]> = {
  brief: ['01001', '01002', '01003', '01004', '01005', '01006', '01007', '01008', '01009', 1, '01010', '01011'],
  // 第 43.28 版（使用者重新安排第二關的位置）：方位、距離改過的台詞換新編號（02001B、03010B、03013B、05021B）
  w1Contact: ['02001C', '02002', '02003', '02004', '02005'],
  w1At15: ['02006'], w1Two: ['02007'],
  e1: [2, '02008', '02009', '02010', '02011', 1.5, '02012', '02013B', '02014', '02015'],
  ravenIn: ['03001', '03002', '03003', '03004', '03005', 1, '03006', '03007'],
  // 第 43.46 版（使用者指定）：RAVEN 1 是女性——提到她的台詞換新編號（03013D、04004B、04009B、05019B、05024B、05025C、11012B、11013B、11014B）
  ravenDrones: ['03008', '03009', '03010B', '03011', '03012', '03013D', '03014', '03015'],
  ravenClose: ['03016', '03017B', '03018', '03019', '03020'],
  w2Front: ['04001'], w2FrontB: ['04002', '04003', 1, '04004B', '04005'],      // 第 44.78 版（使用者指定）：04001 說完後 8 秒內還沒擊落任何一架，才接著說後面這段
  w2Pass: ['04006', '04007', '04008', '04009B'],
  w2Fighters: ['04010', '04011', '04012'],
  w2Four: ['04013', '04014'],
  e2: [2, '04015', '04016'],
  lost1: ['05001', '05002', '05003', '05004'],
  lost2: ['05005', '05006', '05007', '05008', '05009', '05010', '05011', 1.5, '05012', '05013B', '05014', '05015C', '05016', '05027B'],
  lost3: [5, '05017', 2, '05018', 2, '05019B', '05020', '05021D', '05022', '05023', '05024B', 1.5, '05025C', '05026B'],
  jam1: ['05028', '05029B'],
  // 第 43.29 版（使用者：ANZU 從發現到試探 CIWS 冷卻這段台詞太多、太花時間，減半）：只留推動劇情的句子（都是已錄好的語音，不用重錄）
  arrive: ['06001B', 1, '06003B', '06004C'],      // 第 44.78 版（使用者指定）：高度改成 11,500 ft、「最後回報的位置」（新編號）
  search40: ['06006', '06007'], search90: ['06009B'],
  // 第 44.31 版（使用者重寫第二關的發現橋段）：拿掉假飛彈警報；看見雲頂的尾雲 → 接近 → 看見巨大的半透明物體 → King 試射被雷射攔截
  //   → Bishop 也射一發、被攔截後迷彩減弱 → 回報 Spoiler → 主角靠近收集資料 → 比對出 ANZU → 繼續試射削弱迷彩 → 現身、LUGAL 放話直攻基地 → 任務變更「擊落 ANZU」
  trails: ['07007', '07008', '07011', '07020'],
  glass: ['08006?', '08007', '08008', '07021', '07022'],
  shot1: ['07013B', '07024'],
  shot2: ['07017', '07026', '07027'],
  collect: ['07028', '08016', '08015', '08017'],
  anIn: ['08019'], an50: ['08020'], anLost1: ['08021'], anLostA: ['08022'], anLostB: ['08023'], anDone: ['08024'],
  // 第 43.35 版（使用者指定）：加回 08029、08030、08034、08035、08039、08042
  // 第 44.31 版：比對出 ANZU、要玩家阻止它（基地與任務變更移到 LUGAL 現身放話之後）
  ident: [3, '08025', '08026', '08027A', '08028', '08029', '08030', '08038', '08039', 1.5, '08047'],
  probe: [3, '09070', '09071', '09072', '09073', '09074'],
  ic4: ['09007'], ic6: ['09008', '09009', '09010'], ic8: ['09011'],
  outline: ['09054'],      // 第 44.31 版：「迷彩變弱」在 Bishop 第二發之後就看到了（07026），這裡只留 Spoiler 的解釋
  ic10: ['09012', '09013', '09014'],
  ic10b: ['09058', '09016', '09017', '09018', '09019'],
  nudgeA: ['09020'], nudgeB: ['09021'],
  est2: ['09022'], est3: ['09023'], est4: ['09024'], estSoon: ['09025'], estEarly: ['09026'], estLate: ['09027'],
  reset1: ['09028'], resetA: ['09029'], resetB: ['09030'], resetC: ['09031'],
  revealCine: [0.5, '09032', '09061'],
  revealAfter: ['09075', '09034', '09035', '09036', '09062', '09063', '09064', '09065', '09066', '09067', '09076'],
  missionChg: ['09077', '08042', '08043', '09068', '09039'],
  firstCloak: ['10001', '10002', '10003B', '10004', '10005'],
  aagun1: ['10006'], aam1: ['10007B'], laser1: ['10008', '10009'], icpt1: ['10010', '10011'], decloak4: ['10012'], b60: ['10013B', '10014', '10015'],
  p2: ['10060', '10061', '10062A', '10063', '10064'], uav2: ['10065', '10066', '10067'], uav3: ['10068', '10069'],
  p3: ['10071'],      // 第 44.78 版（使用者指定）：10070「它沒有馬上隱形」移到第一次充能（充能期間一定不隱形），接在 charge1 前面 p3hide: ['10072'], sd: ['10073', '10074'],
  charge1: ['10075', '10076', '10077', '10078', '10079', '10080'],
  beam1: ['10081', '10082', '10083', 2, '10084'], beam2: ['10085', '10086', '10087'], beam3: ['10088', '10089', '10090', '10091', '10092', '10093'], beamMiss: ['10094'],
  p3r: ['10108', '10109'], p4: ['10107', '10110B'], p4b: ['10111'], emHint: ['10112B', '10113'], emDown: ['10114', '10115', '10116', 1, '10117'],      // 第 43.35 版（使用者指定）：「解除迷彩」「沒地方躲了」移到第四階段。第 43.39 版：修正 p4b、emHint、emDown 被誤併進註解（43.36 起沒播）
  hp0: ['10118', '10119', '10120', '10121'], lastEng: ['10122'],
  // 第 43.20 版（使用者回報：墜機動畫還沒播完，大家就在聊要去撈 RAVEN 1）：依墜機動畫的進度分三段——
  //   downA 墜落開始（LUGAL 棄艦）、downB 撞擊海面 4 秒後（Vesper：雜訊消失了）、downC 墜機鏡頭結束、回到玩家視角之後（確認擊墜、RAVEN 1 的信標、返航）
  // 第 43.28 版（使用者指定）：墜機動畫要等 downA（LUGAL 與火控官）講完才開始；動畫播完才輪到主角這邊講話（11004 從撞擊後 4 秒移到 downC 開頭）
  downA: ['11001', '11002', 1.2, '11003'],
  downC: ['11004', 1.5, '11005A', 1.5, '11006', '11007', '11008', '11009', 1.5, '11010', '11011', 1.5, '11012B', '11013B', '11014B', '11015'],
  supOut: ['12001', '12002'], supInA: ['12003'], supInB: ['12004'], supInC: ['12005'],
};
/** 部件擊毀（第 10-2 節）：每次從對應那組隨機挑一句；同一組 6 秒內不重複 */
const KILL: Record<string, string[]> = { ciws: ['10016', '10017', '10018'], sam: ['10021', '10022'], aagun: ['10024', '10025', '10026'], engine: ['10031', '10032'] };
/** 被咬住（第 10-3 節）：J2 = Bishop、J3 = King、J4 = Vesper */
const PIN: Record<string, { on: string[]; clear: string[]; self?: string[]; many?: string[]; manyClear?: string[]; long?: string[]; longClear?: string[] }> = {
  wing1: { on: ['10038', '10039'], clear: ['10040', '10041'] },
  wing3: { on: ['10042', '10043'], clear: ['10044', '10045'], self: ['10046', '10047'], many: ['10048', '10049'], manyClear: ['10050', '10051'] },
  wing2: { on: ['10052'], clear: ['10053', '10054', '10055'], long: ['10056'], longClear: ['10057'] },
};
/** 公開頻道：LUGAL 第一次現身時對我方說的話（其餘 LUGAL、火控官的台詞都是截聽） */
const OPEN_CH = new Set(['M2-09061', 'M2-09063', 'M2-09066', 'M2-09076']);
/** 距離射擊位置的播報點（公里 → 台詞；第 10-8 節） */
const DIST_CALL: [number, string[]][] = [[400, ['10123A']], [300, ['10124A']], [200, ['10125A']], [100, ['10126A']], [50, ['10127A', '10128']], [40, ['10129']], [30, ['10130']], [20, ['10131']], [10, ['10132']], [5, ['10133']]];
type Run = { steps: (string | number | (() => boolean | string))[]; i: number; wait: number; busy: boolean; pr: number; force: boolean; lane: string; onEnd?: () => void; ok?: () => boolean; onStart?: () => void; keep?: boolean };      // keep（第 44.02 版）= 不會因為排隊太久而過期；ok（第 43.28 版）：這段對話還符合戰況嗎——不符合就略過剩下的句子（已經在說的那句也不再接下去）
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/**
 * 第 42.13 版（使用者指定：搜索橋段拿掉、台詞之後大改，不合適的先別講）：和現在的遊戲不符的台詞暫時不播。
 *   第二波結束「改去搜索 Stingray」、震盪束「離開機首」「光束只有 200 ft 寬」、擊墜「差 20 公里」、「十架無人機」
 */
/**
 * 第 42.14 版（使用者指定：不要固定的圓圈或圓角方形，到處飛，但路線平穩不急迫；離邊界至少 30,000 ft）：
 *   漫遊：在地圖中央 ±28 km 內隨機挑下一個航點（離現在至少 25 km、在機頭前方 ±100° 內，不會突然掉頭），
 *   以最小迴轉半徑 18 km 的固定轉彎率慢慢轉過去；到了 6 km 內（或 5 分鐘還沒到）就換下一個。
 *   邊界保護：每 0.5 秒預測「現在開始往左／往右全力轉回中央」各會外移多遠，較好的那一邊也快要超過 38.5 km 時，就照那一邊轉回中央
 *   （實測 6 小時、20 組亂數：離邊界最近約 11.7 km）
 */
/** 第 44.71 版（使用者指定）：震盪束的左右掃描在倒數 2 秒停；B 在這一刻直接鎖在前置量位置，A 從這裡平順跟著目標到倒數 1 秒鎖定 */
const SWEEP_END = 2;
const WANDER = { R: 18000, box: 28000, hard: 38500 };
function wanderExcursion(x: number, z: number, h: number, d: number, v: number) {
  let m = Math.max(Math.abs(x), Math.abs(z)); const w = v / WANDER.R, dt = 2;
  for (let i = 0; i < 400; i++) {
    const c = Math.atan2(-x, -z); let da = c - h; da = Math.atan2(Math.sin(da), Math.cos(da));
    if (Math.abs(da) < 0.52) break;
    h += d * w * dt; x += Math.sin(h) * v * dt; z += Math.cos(h) * v * dt; m = Math.max(m, Math.abs(x), Math.abs(z));
  }
  return m;
}
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const DEG = Math.PI / 180;
/**
 * 第 43.29 版（使用者在戰區地圖上標的位置，x 東、z 南，公尺）：1 第一波出現、2 RAVEN 1 碰上敵機開始被追殺（東邊界外）、
 *   3 RAVEN 1 把敵人交給主角之後逃去的地方（北邊界外）、4 RAVEN 1 失聯
 */
const D02_POS = {
  wave1: { x: -43500, z: 43000 },
  chase: { x: 53600, z: -30500 },
  escape: { x: -4500, z: -55000 },
  lost: { x: 1200, z: -38900 },
};
/** 第 43.28 版：雲頂上的兩條航跡（ANZU 的尾流）看得到、會被注意到的距離（原本 6 km：玩家已經貼很近才開始問那是什麼） */
const TRAIL_SEE = 20000;      // 第 43.35 版（使用者指定）：20 km 內看見雲頂的尾雲
/** 第 44.31 版【提案】：接近到機體表面 4 km 內，大家看見那片「玻璃」（巨大的半透明物體） */
const GLASS_SEE = 4000;
/** 第 43.35 版（使用者指定）：近距離分析要累計幾秒 */
const ANALYZE_SEC = 10;
/** 第 43.29 版（使用者指定）：ANZU 登場動畫的長度（原本 10 秒） */
export const ANZU_CINE_SEC = 15;
/** 第 43.35 版：血條的顯示過程（秒） */
const BAR_SEC = 1.6;

/** Stingray 的一個部件（或本體）。沿用地面單位的類別：飛彈、機砲、鎖定、HUD 目標框、傷害與擊毀都直接共用 */
/** 第 44.00 版：擊落後到墜機動畫前，往下墜的角度 */
const SINK_DIVE = 15 * Math.PI / 180;
export const CRASH_START_FT = 2700;      // 第 44.98 版（使用者指定：再降 500 ft；第 44.95 版 3,200 ft）
export const CRASH_DIVE = 10 * Math.PI / 180, CRASH_FWD = (500 / 3.6) * Math.cos(10 * Math.PI / 180);      // 第 44.95 版（使用者指定）：下墜角 10°      // 第 44.91 版（使用者指定）：墜機動畫的下墜角 15°、沿飛行路徑 500 km/h；CRASH_FWD 是水平分量      // 第 44.47 版（使用者指定）：10° → 15°

export class BossPart extends GroundUnit {
  readonly bossPart = true;
  local = new THREE.Vector3();
  /** 引擎的噴口位置（機體座標） */
  ex: THREE.Vector3 | null = null;
  /** 命中判定球：打到算在 proxyOf 身上（本體） */
  proxyOf: BossPart | null = null;
  laserT = 0; laserTarget: Aircraft | null = null;
  /** CIWS：下一次可以攔截飛彈的時間 */
  icd = 0;
  /** CIWS 照射戰機：這一次是不是真的瞄在機體上；沒瞄準時定住的光束方向 */
  laserOn = false; laserOff = new THREE.Vector3();
  beamRef: { s: THREE.Vector3; e: THREE.Vector3; until: number; hit?: boolean; from?: BossPart } | null = null;
  constructor(public part: PartKind, public node: string, index: number, r?: number) {
    super(part === 'sam' ? 'sam' : part === 'aagun' ? 'aagun' : 'boss', 'enemy', 500 + index);
    const P = C.part[part];
    this.def = { ...this.def, id: 'S2:' + part, displayName: P.name, shortName: P.name, collisionShape: { type: 'sphere', radius: r ?? P.r }, maxHP: P.hp };
    this.callsign = P.name;
    this.maxHp = this.hp = P.hp;
    this.spawned = false;
    this.cloakManual = true; this.stealth = true; this.plasma = true;
    this.tgt = false;
  }
  get isHull() { return this.part === 'hull'; }
  get boss() { return this.part === 'hull'; }
  get label() { return this.def.shortName; }
  get name() { return this.def.shortName; }
}

type Seq = 'none' | 'vis' | 'hid' | 'p3vis' | 'charge' | 'fire' | 'post' | 'p4gap' | 'p4idle';

export class StingrayDirector {
  // ---- 和 D01 導演相同的介面
  story = true;
  music = 0;
  muteKill = new Set<number>();
  S = { name: 'D02 CLOUD LEVIATHAN' };
  tyrantWave = -1;
  assistChance = 0;
  get firstWaveAt() { return 9999; }
  get startAltitude() { return 20000 * 0.3048; }      // 47.14（導演指定）：主角們的起始位置 20,000 ft，其他不變（settings.altitude 12,500 ft、打 Boss 的搬位都不動）
  // 原本：get startAltitude() { return 12500 * 0.3048; }      // 第 44.58 版（使用者指定）：出發高度 12,500 ft（陰雨雲頂 11,000 ft 上方 1,500 ft；原本 15,000 ft）
  /** 第 42.12 版（使用者指定）：進入最後階段時先鎖血，至少 10 秒本體 HP 不會降低 */
  p4LockUntil = -1;
  /**
   * 第 43.35 版（使用者指定）：09039「允許自由開火」講完才顯示血條（BAR_SEC 秒的顯示過程），血條顯示完才能對 ANZU 造成傷害。
   *   barT = 開始顯示的時間（-1 = 還沒）；dmgOK = 可以受傷了
   */
  private barT = -1;
  private dmgOK = false;
  get barK() { return this.barT < 0 ? 0 : Math.min(1, (this.sim.time - this.barT) / BAR_SEC); }
  /**
   * 第 43.35 版（使用者指定）：各階段可以打（選得到、會受傷）的部件——
   *   第一階段 AA GUN、AAM、本體；第二階段再加 CIWS、副引擎、主引擎；第三階段 AA GUN、AAM、本體、副引擎、主引擎、加速核心；
   *   第四階段再加震盪束產生器；HP 歸零後（最後階段）全部都能打
   */
  partAllowed(p: BossPart) {
    if (this.hpZero) return true;
    const k = p.part, ph = this.phase;
    if (k === 'hull' || k === 'aagun' || k === 'sam') return true;
    if (ph === 2) return k === 'ciws' || k === 'engine' || k === 'mainEngine';
    if (ph >= 3) return k === 'engine' || k === 'mainEngine' || k === 'ciws' || (ph >= 4 && k === 'core');      // 第 44.65 版（使用者指定）：CIWS 第二階段起都打得壞（40% 修復後照樣可以打）      // 第 43.46 版【提案】：第四階段 CIWS 也打得壞（僚機會來拆）      // core = 震盪束產生器（第 43.35 版和加速核心合併；使用者指定第四階段才能打）
    return false;
  }
  /** 第 43.35 版（使用者指定）：第三階段全機恢復的時間（畫面：機身覆蓋藍白光 2 秒後淡出） */
  reviveFxT = -1;
  get coreAlive() { return !!this.core && this.core.alive; }
  damageMul(target: Aircraft) { if (target === this.raven) return 0; const bp = target as BossPart; if ((bp as any).bossPart && (!this.dmgOK || !this.partAllowed(bp.proxyOf || bp))) return 0; if ((bp as any).bossPart && this.sim.time < this.p3LockUntil) return 0; return target.faction === 'ally' && !target.isPlayer && this.bossHit ? 0.3 : 1; }
  /** 第 43.12 版：第二波的無人機先追 RAVEN 1（和我方交會之前） */
  /**
   * 追 RAVEN 1 的無人機。第 43.29 版（使用者指定）：一旦和主角們接戰（我方 6 km 內、被我方飛彈鎖定、或受到傷害）就不再追 RAVEN 1，
   *   之後交給一般的目標選擇（打最近的我方）
   */
  preferTarget(ac: Aircraft): Aircraft | null {
    const rv = this.raven;
    if (!rv || !rv.active || this.f.ravenPass || this.f.ravenFree || ac.def.id !== 'UAV' || ac.wave !== 90) return null;
    this.checkRavenTakeover();
    return this.f.ravenFree ? null : rv;
  }
  /**
   * 第 44.43 版（使用者指定、43.29 我做錯了）：追殺 RAVEN 1 的「那一群」（第二波的無人機＋戰機），只要我方接手——
   *   任何一架被我方 6 km 內接近、被我方飛彈鎖定（有飛彈飛向它）、或受傷——整群一起放掉 RAVEN 1，之後沒有任何敵機再以她為目標。
   *   （43.29 是一架一架各自判斷：沒被接近的那幾架照樣繼續追 RAVEN 1；戰機也會因為她是最近的我方而去追她）
   */
  private checkRavenTakeover() {
    if (this.f.ravenFree) return;
    const sim = this.sim;
    const group = sim.enemies.filter((x) => x.alive && (x.wave === 2 || x.wave === 90));
    const taken = group.some((ac) => ac.hp < ac.maxHp - 0.01 || sim.allies.some((a) => a.active && a.slot !== 'raven' && a.pos.distanceTo(ac.pos) < 6000) || sim.missiles.some((m) => m.alive && m.target === ac && m.owner.faction === 'ally'));
    if (!taken) return;
    this.f.ravenFree = true;
    const rv = this.raven;
    for (const ac of group) { (ac as any).leftRaven = true; if ((ac as any).holdBack) { (ac as any).holdBack = false; if (ac.ai) ac.ai.scriptGo = null; } if (ac.target === rv) { ac.target = null; ac.weapons.locks.length = 0; } if (ac.ai) ac.ai.retargetTimer = 0; }
  }
  /** 第 45.03 版：待命中的戰機跟在無人機群後方 15.24 km（同航向、同速度、各自錯開）；無人機全滅也放出來 */
  private updateHoldBack(drones: Aircraft[]) {
    const hold = this.sim.enemies.filter((x) => x.alive && (x as any).holdBack);
    if (!hold.length) return;
    if (!drones.length || this.f.ravenFree) { for (const a of hold) { (a as any).holdBack = false; if (a.ai) { a.ai.scriptGo = null; a.ai.retargetTimer = 0; } } return; }
    const c = _v.set(0, 0, 0), vel = new THREE.Vector3();
    for (const d of drones) { c.add(d.pos); vel.add(d.vel); }
    c.multiplyScalar(1 / drones.length); vel.multiplyScalar(1 / drones.length);
    const vh = Math.hypot(vel.x, vel.z), back = vh > 5 ? new THREE.Vector3(-vel.x / vh, 0, -vel.z / vh) : new THREE.Vector3(0, 0, 1);
    const side = new THREE.Vector3(-back.z, 0, back.x);
    hold.forEach((a, k) => {
      const ai = a.ai; if (!ai) return;
      a.target = null; a.weapons.locks.length = 0;
      const g = ai.scriptGo || (ai.scriptGo = { pos: new THREE.Vector3(), vel: new THREE.Vector3() });
      g.pos.copy(c).addScaledVector(back, HOLD_BACK + (k >> 1) * 600).addScaledVector(side, ((k & 1) ? 1 : -1) * (300 + (k >> 1) * 250));
      g.pos.y = Math.max(3000, c.y + 300);
      g.vel.copy(vel);
    });
  }
  /** 第 44.43 版：這架敵機還能不能以 RAVEN 1 為目標（我方接手之後、或她交接北飛之後，一律不行） */
  ravenOffLimits(h: Aircraft) { return h.slot === 'raven' && (!!this.f.ravenFree || !!this.f.ravenPass); }
  assist(_m: Aircraft) { return false; }
  onMissileEnd(_m: any) { /* 不需要 */ }

  // ---- 公開狀態（畫面、HUD、主程式讀）
  stage: 'intro' | 'wave1' | 'gap' | 'wave2' | 'raven' | 'search' | 'reveal' | 'boss' | 'end' = 'intro';
  /** 第 43.12 版：搜索階段（stage = 'search'）裡的細分：前往失聯點 → 搜索 → 假飛彈與航跡 → 靠近目視 → 近距離分析 → 識別 → 試射收集資料 */
  sub: 'travel' | 'search' | 'trails' | 'approach' | 'analyze' | 'ident' | 'probe' = 'travel';
  /** 近距離分析的進度（0～1，HUD 用） */
  get analyzing() { return this.stage === 'search' && this.sub === 'analyze'; }
  /** 本體的位置、姿態、速度（世界座標） */
  pos = new THREE.Vector3(); quat = new THREE.Quaternion(); fwd = new THREE.Vector3(0, 0, -1); vel = new THREE.Vector3();
  hull!: BossPart;
  parts: BossPart[] = [];
  private core!: BossPart;
  /** 迷彩：cloaked = 目前是否隱形；cloakK = 畫面用的平滑值（1 = 完全隱形） */
  cloaked = true; cloakK = 1;
  /** Boss 已經現形過（部件可以被攻擊） */
  revealed = false;
  phase = 0;
  seq: Seq = 'none'; seqT = 0;
  /** 雷達上的漣漪（世界座標 x、z；t = 出現的時間） */
  ripples: { x: number; z: number; t: number }[] = [];
  /** 干擾：on = 發作中；eye = 颱風眼的中心（本體位置） */
  jam = { on: false, until: 0, next: 30, count: 0 };
  /** 估計距離基地防空區（公里）；搜索開始前是 -1（不顯示） */
  distKm = -1;
  /** 震盪束 */
  beam = { aimPoint: new THREE.Vector3(), origin: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, -1), charge: 0, firing: false, shots: 0, dur: 0, fireDur: 0, t: 0, dirLocked: false };
  private beamAnchor = new THREE.Vector3();
  private beamRay = new THREE.Vector3();
  private beamHullDelta = new THREE.Vector3();
  private beamInverse = new THREE.Quaternion();
  /** Spoiler 的倒數（秒；null = 不顯示） */
  countdown: number | null = null;
  /** 玩家被震盪束打中：HUD 黑屏到這個時間 */
  blackoutUntil = -1;
  /** 現形前把雲推開的時間點（畫面用） */
  pushT = -99;
  /** 影武者（隱形的無人機）：只在雷達上以漣漪出現 */
  shadows: { pos: THREE.Vector3; a: number; cx: number; cz: number; r: number; alive: boolean }[] = [];
  /** CIWS 的雷射光束（畫面用） */
  lasers: { s: THREE.Vector3; e: THREE.Vector3; until: number; hit?: boolean; from?: BossPart; off?: THREE.Vector3 }[] = [];
  /** 沉沒中（勝利演出） */
  sinking = false;
  hpZero = false;

  private f: Record<string, boolean> = {};
  private t0: Record<string, number> = {};
  /** 第 42.14 版：漫遊航線的狀態（位置 x、z，航向 h：0 = +z、往 +x 為正；航點；邊界保護的轉向方向） */
  private wd = { x: 15800, z: -35300, h: Math.atan2(-0.808, 0.588), wx: 0, wz: 0, tw: 0, guard: 0, chk: 0, init: false };
  private alt = C.path.alt;
  private proxies: BossPart[] = [];
  private uavs: { ac: Aircraft; batch: number; deadT?: number; doomAt?: number; prevD?: number; pickT?: number }[] = [];
  private batch = 0;
  private uavWave = 0;
  private rippleNext = 0; private pend: { x: number; z: number; t: number }[] = [];
  private doubleRipples = 0;
  private resync = false;
  private decloaks = 0;
  private bossHit = false;
  private searchT = 0;
  private confirmT = 0;
  private nearOnce = false;
  private jamBlockedUntil = -1;
  private beamLockLeft = 1;
  /** 第 44.68 版：這一發用前置量（B）還是目標當下的位置（A） */
  beamLead = false;
  /** 瞄準用的點：A = 目標現在的位置；B = 目標現在的位置＋速度 ×（離發射還有幾秒）——照直線飛就會在發射那一刻撞進光束 */
  private beamAimPos(a: Aircraft, left: number, out: THREE.Vector3) {
    out.copy(a.pos); if (this.beamLead) out.addScaledVector(a.vel, Math.max(0, left));
    if (this.beamVesper && a === this.beamTarget) {      // 第 44.78 版（使用者指定）：第一發打在 Vesper 旁邊 800 m（水平、垂直於她的航向，偏右）
      const vx = a.vel.x, vz = a.vel.z, l = Math.hypot(vx, vz);
      if (l > 1) out.x += (-vz / l) * 800, out.z += (vx / l) * 800; else out.x += 800;
    }
    return out;
  }
  /** 第 44.78 版：這一發是第一發、瞄準 Vesper 旁邊（beam1 的「Vesper！」「擦過而已」只在這時說） */
  private beamVesper = false;
  /** 第 44.78 版：charge1（第一次充能的分析）真的講完了（10080 說完）；10085「兩次都一樣」要有這個前提 */
  private charge1Done = false;
  private charge1Run: Run | null = null;
  private beamHoldT = 0;
  /** 42.97：震盪束落點已鎖定（追蹤結束、方向不再改變）或正在發射；雷達紅線鎖定前閃爍、鎖定後常亮 */
  /** 第 43.28 版：這一發有沒有警告（第三階段第 warnFromShot 發起、第四階段每一發）：HUD 倒數、雷達紅線、警告語音都只在這幾發出現 */
  get beamWarned() { return this.warnGot; }      // 第 43.68 版（使用者指定）：Spoiler 講完 10090（把警告系統傳給各機）之後才有警告效果；之前一律沒有
  /** 第 43.68 版：取得震盪束警告了沒（10090 講完） */
  warnGot = false;
  /**
   * 第 44.00 版（使用者指定：震盪束的警告系統一定要等 Spoiler 真的講了「把識別特徵上傳給各位的機載系統」才有，之前只有 UNKNOWN 警告）：
   *   某句台詞真的講完時要做的事。原本接在對話流程裡，台詞被略過（例如排隊過期、講話的人不在）也會往下走、取得警告
   */
  private lineHooks: Record<string, () => void> = { 'M2-10090': () => { if (this.stage === 'boss') this.warnGot = true; }, 'M2-10080': () => { this.charge1Done = true; } };
  /**
   * 第 43.74 版（使用者指定）：還沒取得警告系統時，震盪束倒數最後 3 秒（瞄準玩家的那幾發）出現和飛彈來襲一樣的警告，字樣是 UNKNOWN；
   *   取得警告系統之後以警告系統為準（不再出現）
   */
  get unknownWarn() {
    const b = this.beam;
    return !this.warnGot && this.stage === 'boss' && this.seq === 'charge' && b.dur - b.t <= 3 && this.beamTarget === this.sim.player && this.sim.player.alive;
  }
  get beamLocked() { const b = this.beam; return b.firing || (b.charge > 0 && b.dur - b.t <= this.beamLockLeft); }
  private beamTarget: Aircraft | null = null;
  private beamOff = new THREE.Vector3();
  private beamHit = new Set<number>();
  private cdSaid = 0;
  private p4shots = 0;
  private kingPinT = -1;
  endT = -1;
  /** 第 42.14 版：擊墜後玩家按「.」才結算；回傳擊墜後經過幾秒（還不能結算時回傳 -1） */
  /**
   * 第 42.15 版（使用者指定）：擊落後等它真的墜毀才結算（拿掉按「.」結算）。
   *   落地：碰到地面就爆炸。落海：機體碰到海面（中心離海面 20 m）開始減速下沉，浪花越掀越大；沉到一半（中心到海面）才爆炸。
   *   最後的爆炸約核爆的 1/10（殺傷範圍 457 m 的大爆炸＋衝擊波），爆炸後 8 秒結算
   */
  sprayT = -1;
  seaT = -1; crashT = -1;
  private crashBoom() {
    const sim = this.sim; this.crashT = sim.time;
    sim.emit({ type: 'explosion', pos: this.pos.clone(), size: 6 * 1.3 * 0.8, missile: true, mpbm: (4572 / 10) * 1.3 * 0.8, owner: this.hull });      // 第 43.28 版（使用者指定）：最後的爆炸 80%
    sim.emit({ type: 's2crash', pos: this.pos.clone(), sea: this.seaT >= 0 });
  }
  private w1c = new THREE.Vector3(-25000, 0, 25000);
  private distStep = C.base.startKm;
  private revealT = -1;
  private bumpT = -1;
  private flickT = rnd(8, 15);
  private hideBatch = 0;
  private cleanT = 0;

  constructor(private sim: Sim) {}

  // ------------------------------------------------------------------ 小工具
  private once(k: string) { if (this.f[k]) return false; this.f[k] = true; return true; }
  /** 第 44.32 版（使用者指定）：ANZU 墜機動畫期間（含進場前 10 秒的鏡頭）音樂音量開到 1.0 */
  get musicFull() { return this.sinking && (this.crashRunIn || this.crashCameraActive); }
  /** 第 44.33 版：任何換曲都取消「戰鬥結束 20 秒後回巡航」的排程 */
  private setMusic(n: number, fade = 0) { this.cruiseAt = -1; if (this.music !== n) { this.music = n; this.sim.emit({ type: 'music', cue: n, fade }); } }
  /** 第 44.33 版（使用者的 BGM 規格 §2）：一波戰鬥結束，保留目前的曲子；20 秒後若沒有新的音樂事件，切回 04 */
  private cruiseAt = -1;
  private w1Music: Aircraft[] | null = null;
  private battleOver() { this.cruiseAt = this.sim.time + 20; }
  get wave2Active() { return this.stage === 'wave2'; }
  // ------------------------------------------------------------------ 第 43.12 版：v10 劇本的台詞播放器
  /**
   * 一段對話照順序播：數字 = 停頓秒數，字串 = 台詞（V 表的名稱或 4～5 位的編號；連續的字串一句接一句，由無線電照節奏接話），
   * 函式 = 等到它回傳 true 才繼續（例如「另一段對話播完了」）。每一組說完（或被略過）才接下一步。onEnd = 整段結束。
   */
  private runs: Run[] = [];
  private say(key: string | (string | number | (() => boolean | string))[], opt: { pr?: number; force?: boolean; onEnd?: () => void; clear?: boolean; cut?: boolean; lane?: string; ok?: () => boolean; onStart?: () => void; keep?: boolean } = {}) {
    const steps = typeof key === 'string' ? (V[key] || []) : key;
    if (opt.clear || opt.cut) { this.runs = this.runs.filter((x) => x.keep); this.sim.emit({ type: 'scene', ids: [], pr: 0, clear: true, cut: !!opt.cut }); }
    const r: Run = { steps, i: 0, wait: 0, busy: false, pr: opt.pr ?? 1, force: !!opt.force, lane: opt.lane || 'story', onEnd: opt.onEnd, ok: opt.ok, onStart: opt.onStart, keep: opt.keep };      // lane：同一條的對話一段接一段（劇情 story）；戰鬥中的反應（c）各自播
    this.runs.push(r);
    return r;
  }
  /** 從一組裡隨機挑一句（同一組 cool 秒內不重複播） */
  private sayOne(keys: string[], cool = 0, tag = '') {
    const t = this.sim.time, k = tag || keys.join('|');
    if (cool > 0 && (this.t0['say:' + k] ?? -1e9) > t - cool) return;
    this.t0['say:' + k] = t;
    this.say([keys[Math.floor(Math.random() * keys.length)]], { lane: 'c' });
  }
  private tickRuns(dt: number) {
    const lanes = new Set<string>();
    for (const r of this.runs.slice()) {
      if (r.lane !== 'c') { if (lanes.has(r.lane)) continue; lanes.add(r.lane); }      // 劇情對話：前一段還沒說完，後一段先等
      if (r.busy) continue;
      if (r.wait > 0) { r.wait -= dt; if (r.wait > 0) continue; }
      if (r.i >= r.steps.length || (r.ok && !r.ok())) { this.runs.splice(this.runs.indexOf(r), 1); if (r.onEnd) r.onEnd(); continue; }
      const st = r.steps[r.i];
      if (typeof st === 'number') { r.wait = st; r.i++; continue; }
      if (typeof st === 'function') { const v = st(); if (typeof v === 'string') r.steps[r.i] = v; else if (v) r.i++; continue; }      // 第 44.78 版：函式也可以回傳台詞編號（輪到它時才決定說哪一句）
      if (st === '08006?') { r.steps[r.i] = this.pickGlassLine(); continue; }      // 第 44.78 版（使用者指定）：Ace 前方那一塊——輪到它時才依 ANZU 相對玩家的方位選句
      const ids: string[] = [];
      // 第 43.28 版：有 ok 的對話一句一句送（中途戰況變了可以停）
      while (r.i < r.steps.length && typeof r.steps[r.i] === 'string') { if (r.ok && ids.length) break; const x = r.steps[r.i++] as string; if (V[x]) for (const y of V[x]) { if (typeof y === 'string') ids.push(M(y === '08006?' ? this.pickGlassLine() : y)); } else ids.push(x.startsWith('M2-') ? x : M(x)); }
      const names: Record<string, string> = {};
      for (const id of ids) if (OPEN_CH.has(id)) names[id] = 'LUGAL ・公開頻道';
      r.busy = true;
      const start = r.onStart; r.onStart = undefined;      // 第 43.39 版：第一句真的開口時通知（只通知一次）
      this.sim.emit({ type: 'scene', ids, pr: r.pr, names, force: r.force, ok: r.ok, start, lineDone: this.lineHooks, keep: r.keep, done: () => { r.busy = false; } });
    }
  }
  /** 第 44.78 版：08006 系列——ANZU 在玩家機鼻的左前、右前、正前方；都不是（側面、後方）就說不講方位的版本 */
  private pickGlassLine() {
    const pl = this.sim.player, f = pl.state.fwd;
    const dx = this.pos.x - pl.pos.x, dz = this.pos.z - pl.pos.z, fl = Math.hypot(f.x, f.z) || 1, dl = Math.hypot(dx, dz) || 1;
    const cos = (dx * f.x + dz * f.z) / (dl * fl), side = (f.x * dz - f.z * dx) / (dl * fl);      // side > 0：在右邊（three.js 右手座標、y 朝上，-z 為北）
    const ang = Math.acos(Math.max(-1, Math.min(1, cos))) / DEG;
    if (ang <= 15) return '08006C';
    if (ang <= 75) return side > 0 ? '08006' : '08006B';
    return '08006D';
  }
  /** 某段對話還在播（或還沒開始） */
  private talking(r: Run | null | undefined) { return !!r && this.runs.includes(r); }
  private objective(en: string, zh: string) { this.sim.emit({ type: 'objective', en, zh }); }
  private wing(slot: string) { const a = this.sim.aircraft.find((x) => x.slot === slot); return a && a.active ? a : null; }
  private get engines() { return this.parts.filter((p) => p.part === 'engine' || p.part === 'mainEngine'); }
  get enginesLeft() { let n = 0; for (const p of this.parts) if ((p.part === 'engine' || p.part === 'mainEngine') && p.alive) n++; return n; }
  /** 第 43.35 版：震盪束產生器 = 加速核心那個部件（合併） */
  private get emitter() { return this.core; }
  private alive(kind: PartKind) { return this.parts.filter((p) => p.part === kind && p.alive); }
  get collideCfg() { return C.collide; }
  get hullResist() { return C.hullResist; }
  get hpFrac() { return Math.max(0, this.hull.hp) / (this.hull.maxHp || C.hp); }      // 第 42.6 版：用本體實際的耐久上限（參數頁「部件耐久」改的就是它）
  /** 干擾現在是否有效（HUD 的鬼影框、雷達雪花、假警告） */
  get jamming() { return this.jam.on; }
  /**
   * 第 42.7 版（使用者指定）：干擾時，玩家（在颱風眼外）會收到 AAM 來襲警告，雷達上真的有 1～3 枚紅色飛彈朝自己飛來——都是假的：
   *   飛到很近（150 m）、干擾結束、或玩家進到颱風眼裡，就消失。
   */
  ghosts: { pos: THREE.Vector3; vel: THREE.Vector3 }[] = [];
  /** 第 42.11 版：對玩家的威脅（到這個時間為止）：aa = 防空砲正在對玩家掃射；laser = CIWS 正在照射玩家 */
  threat = { aa: -1, laser: -1 };
  /** 本體是否已經在場上、可以被看到（未隱形） */
  get visible() { return this.revealed && !this.cloaked; }

  // ------------------------------------------------------------------ 第 43.12 版：RAVEN 1（SF 37 偵察機，劇情控制飛行，不會被擊落）
  raven: Aircraft | null = null;
  private rv = { pos: new THREE.Vector3(), h: 0, spd: 230, tx: 0, tz: 0, ty: 0, follow: null as (() => THREE.Vector3) | null };
  /** RAVEN 1 失聯的位置（雷達上的標記；null = 沒有） */
  lostMark: THREE.Vector3 | null = null;
  private spawnRaven(x: number, z: number, yFt: number, headDeg: number) {
    const sim = this.sim;
    const lo = { ...newEnemyUnit(), slot: 'raven', callsign: 'RAVEN 1', std: 'MSL', sp1: null, sp2: null, aiStyle: 'formation', tgt: false } as any;
    const ac = new Aircraft(RAVEN_DEF, 'ally', lo);
    ac.ai = null;
    sim.place(ac, x, yFt * 0.3048, z, headDeg);
    ac.spawned = true;
    sim.aircraft.push(ac);
    sim.emit({ type: 'spawn', aircraft: ac });
    this.raven = ac;
    this.rv.pos.set(x, yFt * 0.3048, z); this.rv.h = headDeg * DEG; this.rv.tx = x; this.rv.tz = z; this.rv.ty = yFt * 0.3048; this.rv.follow = null;
  }
  /** 往 (x, z) 飛，高度 yFt，速度 spd（m/s）；follow = 每一刻重新取目標點（例如朝我方飛過來） */
  private ravenTo(x: number, z: number, yFt: number, spd: number, follow: (() => THREE.Vector3) | null = null) { const R = this.rv; R.tx = x; R.tz = z; R.ty = yFt * 0.3048; R.spd = spd; R.follow = follow; }
  /**
   * shot = 被擊落（lost2 講完、失聯那一刻）；否則是飛出北邊界、從雷達上消失。
   * 第 44.43 版（使用者指定）：重播畫面裡 RAVEN 1 被擊落後不再畫箭頭，擊落處畫一個叉——
   *   原本只把 alive 設成 false，重播的航跡沒有結束，箭頭一直停在最後的位置。現在兩種情況都結束航跡；被擊落再記一筆擊墜（沒有擊墜者、不算戰果）
   */
  private ravenLast: Aircraft | null = null;
  private ravenGone(shot = false) {
    const rv = this.raven, sim = this.sim;
    if (rv) { rv.alive = false; this.raven = null; this.ravenLast = rv; sim.rec.gone(sim, rv); }      // 不經過擊墜（沒有戰果、沒有台詞），從雷達上消失
    if (shot && this.ravenLast) {
      // 叉畫在劇情裡雷達標出「最後位置」的那一點（lossPoint，見 markLost），不是她飛出地圖的地方（使用者指定）
      sim.rec.kill(sim, this.ravenLast, null, 'LOST'); this.ravenLast = null;
      const k = sim.rec.kills[sim.rec.kills.length - 1], L = this.lossPoint;
      if (k && L) { k.x = L.x; k.y = 20000 * 0.3048; k.z = L.z; }      // 47.15：11,500 → 20,000 ft
      if (k) (k as any).hold = 360;      // 使用者指定：她的叉留 360 秒（其他擊墜 60 秒）
    }
  }
  /** Sim 在飛行計算之後呼叫：RAVEN 1 照劇情的路線飛（不用飛行物理，平順轉彎、爬升） */
  afterFlight(dt: number) {
    const ac = this.raven, R = this.rv; if (!ac || !ac.active || dt <= 0) return;
    if (R.follow) { const p = R.follow(); R.tx = p.x; R.tz = p.z; }
    const dx = R.tx - R.pos.x, dz = R.tz - R.pos.z, d = Math.hypot(dx, dz);
    // 到了就在附近繞圈（半徑 3 km）
    let want = Math.atan2(dx, -dz);
    if (d < 3000 && !R.follow) want = Math.atan2(dx, -dz) + Math.PI / 2;
    let da = want - R.h; da = Math.atan2(Math.sin(da), Math.cos(da));
    const turn = 4 * DEG * dt; R.h += Math.max(-turn, Math.min(turn, da));
    R.pos.x += Math.sin(R.h) * R.spd * dt; R.pos.z -= Math.cos(R.h) * R.spd * dt;
    R.pos.y += Math.max(-35 * dt, Math.min(35 * dt, R.ty - R.pos.y));
    const st = ac.state, bank = Math.max(-0.6, Math.min(0.6, da * 2));
    st.pos.copy(R.pos); st.vel.set(Math.sin(R.h) * R.spd, Math.max(-35, Math.min(35, (R.ty - R.pos.y) * 0.5)), -Math.cos(R.h) * R.spd); st.speed = R.spd;
    st.quat.setFromEuler(_e.set(0, -R.h, -bank, 'YXZ'));
    st.fwd.set(0, 0, -1).applyQuaternion(st.quat); st.up.set(0, 1, 0).applyQuaternion(st.quat); st.right.set(1, 0, 0).applyQuaternion(st.quat);
    st.throttle = 0.8; st.g = 1; ac.prevVel.copy(st.vel); ac.accel.set(0, 0, 0);
    if (this.f.ravenPass && R.pos.z < -ARENA_HALF - 6000) this.ravenGone();      // 第 43.35 版：飛出北邊界 6 km 就從雷達上消失
  }

  // ------------------------------------------------------------------ 建立
  setup() {
    const sim = this.sim;
    let i = 0;
    this.hull = new BossPart('hull', '', i++);
    this.hull.tgt = true;
    this.parts.push(this.hull);
    for (const s of STINGRAY_PARTS) {
      const p = new BossPart(s.kind, s.node, i++);
      p.local.set(s.p[0], s.p[1], s.p[2]);
      if (s.kind === 'core') this.core = p;
      if (s.kind === 'engine' || s.kind === 'mainEngine') p.tgt = true;      // 第 43.46 版（使用者指定）：主引擎、副引擎不管哪個階段，選得到就是 TGT
      if (s.ex) p.ex = new THREE.Vector3(s.ex[0], s.ex[1], s.ex[2]);
      this.parts.push(p);
    }
    for (const h of STINGRAY_HULL) {
      const p = new BossPart('hull', '', i++, h[3]); p.local.set(h[0], h[1], h[2]); p.proxyOf = this.hull;
      this.proxies.push(p);
    }
    sim.ground.push(...this.parts);
    sim.hitProxies.push(...this.proxies);
    this.place(0);
  }
  /** 沿航線前進，更新本體與所有部件的位置 */
  private wanderPick() {
    const W = this.wd, B = WANDER.box;
    for (let i = 0; i < 300; i++) {
      const px = rnd(-B, B), pz = rnd(-B, B);
      if (Math.hypot(px - W.x, pz - W.z) < 25000) continue;
      let da = Math.atan2(px - W.x, pz - W.z) - W.h; da = Math.atan2(Math.sin(da), Math.cos(da));
      if (Math.abs(da) < 1.75) { W.wx = px; W.wz = pz; W.tw = 0; return; }
    }
    W.wx = 0; W.wz = 0; W.tw = 0;
  }
  private wander(dt: number) {
    const W = this.wd, v = C.speed, w = v / WANDER.R;
    if (!W.init) { W.init = true; this.wanderPick(); }
    W.chk -= dt;
    if (W.guard) {
      let dd = Math.atan2(-W.x, -W.z) - W.h; dd = Math.atan2(Math.sin(dd), Math.cos(dd));
      if (Math.abs(dd) < 0.52) { W.guard = 0; this.wanderPick(); }
    }
    if (!W.guard && W.chk <= 0) {
      W.chk = 0.5;
      const ep = wanderExcursion(W.x, W.z, W.h, 1, v), em = wanderExcursion(W.x, W.z, W.h, -1, v);
      if (Math.min(ep, em) > WANDER.hard - 600) W.guard = ep < em ? 1 : -1;
    }
    if (W.guard) W.h += W.guard * w * dt;
    else { let da = Math.atan2(W.wx - W.x, W.wz - W.z) - W.h; da = Math.atan2(Math.sin(da), Math.cos(da)); W.h += Math.max(-w * dt, Math.min(w * dt, da)); }
    W.x += Math.sin(W.h) * v * dt; W.z += Math.cos(W.h) * v * dt; W.tw += dt;
    if (!W.guard && (Math.hypot(W.wx - W.x, W.wz - W.z) < 6000 || W.tw > 300)) this.wanderPick();
  }
  crashCloudBase = 2700;
  private crashPoint = new THREE.Vector3();
  /** 墜機動畫的時間軸起點（第 43.28 版：預設擊落後 11 秒；downA 還沒講完就停住時間軸，等講完 1 秒後才開始） */
  private crashStartT = 0;
  private crashClr = false;
  private downADone = false;
  /** 第 44.93 版：鏡頭導演（除錯）使用中：不結算任務 */
  directorHold = false;
  /** 第 44.93 版：鏡頭導演用：墜機動畫的座標系（落海點、航向） */
  get crashFrame() { return { o: this.crashPoint, h: this.crashHeading }; }
  /** 第 44.93 版：鏡頭導演用：墜機動畫從頭開始（時間軸歸零、ANZU 回到雲裡的起點；不等艦長的台詞） */
  crashRestart() {
    this.crashStartT = this.sim.time; this.downADone = true;
    this.seaT = this.sprayT = this.crashT = -1; this.crashClr = false;
    this.f.downMusicEnd = false; this.f.downC = false;
  }
  get crashElapsed() { return this.sim.time - this.crashStartT; }
  get crashRunIn() { return false; }      // 第 44.87 版（使用者指定的新墜機鏡頭）：拿掉 44.47 版前段 10 秒的固定鏡頭（滑翔替身），動畫一開始就是 ANZU 從雲底上方往下墜
  crashLeadPosition(out: THREE.Vector3) { return this.crashLeadAt(-this.crashElapsed, out); }
  /**
   * 墜機動畫前段（第 44.47 版，使用者指定：動畫前面多 10 秒）：ANZU 從高處滑翔下來、接上原本的墜落起點。
   *   remaining = 離原本墜落開始還有幾秒（10 → 0）。高度多一段 extra×(remaining/10)²：在 0 秒時高度與下降速度都和原本的墜落接得上
   */
  crashLeadAt(remaining: number, out: THREE.Vector3) {
    out.copy(this.crashPoint).addScaledVector(this.crashHeading, -1000 - remaining * (1000 / 20));
    // 第 44.54 版（使用者回報：前段掉得太陡）：拿掉 44.47 版另外加的高度，前段照原本墜落開始時的角度直線往回延伸（同一條下滑線，接到原本的墜落）
    const base = this.crashContactHeight + this.crashDropHeight;
    out.y = base + remaining * this.crashDropHeight * 0.32 / 20;
    return out;
  }
  private get crashContactHeight() { return -(STINGRAY_NOSE[1] * Math.cos(0.3) + STINGRAY_NOSE[2] * Math.sin(0.3)); }
  private get crashDropHeight() { return Math.max(55, Math.min(580, this.crashCloudBase - 300)); }
  /** 第 44.87 版：天氣的雲底（ft，由主程式依目前天氣設定）；墜機動畫從雲底上方 500 ft 開始 */
  crashCloudBaseFt = 2700;
  /** 動畫開始那一刻定下的總落差（m，機體中心從起點到碰海的高度差） */
  private crashDropH = 0;
  /** 墜機動畫：離海面的高度（m，以機腹碰海那一刻的機體中心高度為 0） */
  get crashAltitude() { return this.pos.y - this.crashContactHeight; }
  get crashFwd() { return CRASH_FWD; }
  get crashFlightHeading() { return this.crashHeading; }
  private crashHeading = new THREE.Vector3();
  get crashCameraActive() {
    return this.sinking && this.crashElapsed >= 0 &&      // 第 44.87 版：沒有前段 10 秒了
      (this.crashT < 0 || this.sim.time < this.crashT + BURN_SEC);      // 第 44.88 版：大爆炸後炸 15 秒就離開動畫
  }

  debugStage(next: 'search' | 'reveal' | 1 | 2 | 3 | 4 | 'end') {
    const sim = this.sim;
    if (!this.hull || sim.result || sim.freeFlight) return;
    if (next === 'end') {
      if (!this.hull.alive || this.sinking) return;
      this.revealed = true;
      sim.destroy(this.hull, sim.player, 'DEBUG');
      return;
    }

    this.beamStop();
    this.beam.shots = 0; this.warnGot = false;
    this.p4shots = 0;
    if (this.anzuScript === 'hold' || this.anzuScript === 'inbound') { this.wd.x = 15800; this.wd.z = -35300; } if (this.anzuScript) { this.anzuScript = ''; this.wd.init = false; }      // 第 43.28 版：除錯跳關：ANZU 從地圖裡開始漫遊
    this.place(0);      // 第 43.49 版：同上，馬上換到新位置
    this.p4LockUntil = this.jamBlockedUntil = this.blackoutUntil = -1; this.p3LockUntil = this.p3RestoreAt = this.p3UavAt = -1; this.p3NoBox = false; if (this.sim.cine && this.sim.cine.name === 'repair') this.sim.cine = null;
    this.barT = -1; this.dmgOK = false; this.hpZero = false; this.f.p1uav = false;
    this.jam.on = false;
    this.ghosts.length = this.ripples.length = this.pend.length = 0;
    this.sinking = false;
    this.endT = this.sprayT = this.seaT = this.crashT = -1;
    this.blastOffset.set(0, 0, 0);
    this.distKm = -1; this.distStep = C.base.startKm;      // 第 44.63 版（使用者指定的規則：09077 講完才開始倒數）：階段跳轉也一樣，不在這裡先開始
    this.confirmT = 0;
    this.phase = this.uavWave = this.hideBatch = 0;
    this.shadows.length = 0;
    for (const u of this.uavAlive()) sim.destroy(u.ac, null, 'DEBUG');
    for (const part of this.parts) {
      part.alive = true;
      part.hp = part.maxHp;
      part.destroyedAt = -1;
      part.spawned = false;
      part.tumble.set(0, 0, 0);
      part.blastDrift.set(0, 0, 0);
      sim.emit({ type: 's2revive', part });
    }
    this.revealed = false;
    if (next === 'search' || next === 'reveal') {
      // 第 43.12 版：「搜尋」= 從 RAVEN 1 失聯點的搜索開始（失聯點設在 ANZU 附近）；「現身」= 從試射收集資料開始（攔截資料已滿 10 次）
      this.runs.length = 0; sim.emit({ type: 'scene', ids: [], pr: 0, clear: true, cut: true });
      this.stage = 'search'; this.cloaked = true; this.decloaks = 0;
      for (const k of ['m0', 'brief', 'w1c', 'w1clear', 'rvIn', 'rvDr', 'w2clear', 'l1', 'l2']) this.f[k] = true;
      if (next === 'search') { this.lostMark = this.pos.clone(); this.sub = 'travel'; this.objective('INVESTIGATE', '前往 RAVEN 1 最後回報的位置'); }
      else { this.f.trails = true; this.f.g3 = true; this.f.outline = true; for (const k of ['ic4', 'ic6', 'ic8', 'ic10']) this.f[k] = true; this.intercepts = 10; this.startProbe(); this.say(['09058', '09016', '09017', '09018', '09019']); }
      return;
    }

    this.startBoss();
    if (next > 1) {
      // 第 43.35 版：除錯跳到第二～四階段：血條直接顯示、可以受傷（第一階段的無人機不放）
      this.hull.hp = this.hull.maxHp * C.phaseHp[next - 1];
      this.barT = sim.time - BAR_SEC; this.dmgOK = true; this.f.p1uav = true;
      this.cloakForced = true; this.partsLive = true; for (const p of this.parts) if (p.part !== 'emitter') p.spawned = true;
      this.runs.length = 0; sim.emit({ type: 'scene', ids: [], pr: 0, clear: true, cut: true });
      if (next === 2) this.enterP2();
      else if (next === 3) { this.phase = 2; this.enterP3(); }
      else { this.phase = 3; this.enterP4(); }
    }
  }

  /**
   * 第 44.98 版（使用者指定：碰海的瞬間會稍微擺動、翻轉、失去平衡，而不是穩穩地在海面滑翔停下來）【提案】的數值：
   * 第 44.99 版（使用者指定：擺動速度減到 25%，呈現重量感、巨大感）：擺盪、點頭、甩動的週期與衰減時間都 ×4（下面括號內是 44.98 的值），
   *   被打歪的時間 0.25 → 1 秒；角度大小不變；最後歪向右邊、機頭栽、偏右的慢慢變化照舊在 8 秒滑行內完成
   *   - 滾轉：碰海那一下被打歪，左右擺盪（最大約 11°，週期 1.8 秒，約 3 秒衰減一半多），同時慢慢歪向右邊、右翼吃水，最後停在右翼往下 8°
   *   - 俯仰：機頭上下點（最大約 4°，週期 1.3 秒，衰減較快），機頭越滑越往下栽（最後再低 4°）
   *   - 偏航：右翼拖在水裡，機頭慢慢偏右（最後 6°），外加小幅左右甩（最大 2°）
   *   移動的路線不變（只改姿態）；爆炸、下沉時保持滑停時的姿態。sideDown：正 = 右翼往下（浪花用）
   */
  private wob = { sd: 0, sdV: 0, nd: 0, ndV: 0 };
  get skimWobble(): { roll: number; pitch: number; yaw: number; sideDown: number; noseDown: number; s: number } | null {
    if (!this.sinking || this.seaT < 0) return null;
    const s = Math.max(0, Math.min(this.sim.time - this.seaT, this.crashT >= 0 ? this.crashT - this.seaT : 1e9));
    const D = Math.PI / 180, ss = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const kick = Math.min(1, s / 1);      // 碰海後 1 秒內被打歪（第 44.99 版：原本 0.25 秒）
    const sway = 11 * D * kick * Math.exp(-s / 11.2) * Math.sin(2 * Math.PI * s / 7.2);
    const sideDown = sway + 8 * D * ss(0.8, 6.5, s);
    const bob = 4 * D * kick * Math.exp(-s / 7.2) * Math.sin(2 * Math.PI * s / 5.2 + 0.6);
    const noseDown = bob + 4 * D * ss(1, 7.5, s);
    const yaw = -(6 * D * ss(1.5, 8, s) + 2 * D * kick * Math.exp(-s / 12) * Math.sin(2 * Math.PI * s / 9.6 + 1.1));      // 負 = 往右偏（航向角取負）
    return { roll: -sideDown, pitch: -noseDown, yaw, sideDown, noseDown, s };
  }
  private blastOffset = new THREE.Vector3();
  private place(dt: number) {
    const P = C.path;
    const splash = this.sinking && this.crashClr && this.crashElapsed >= 0 && this.crashAltitude < 1.5 * CRASH_FWD * Math.tan(CRASH_DIVE) && this.sprayT < 0;      // 第 44.87 版：碰海前 1.5 秒（原本固定在動畫第 18.5 秒）
    // 第 43.28 版：downA 還沒講完、動畫就快開始 → 時間軸停在開始前 0.5 秒等台詞（最多等到擊落後 30 秒）
    if (this.sinking && !this.downADone && this.crashElapsed > -0.5) this.crashStartT += dt;      // 第 44.47 版：等在新增的 10 秒前段之前（前段開始後不停）      // 第 43.68 版（使用者指定）：50 秒到了艦長還沒講完就一直等，講完才開始（不設上限）
    if (this.sinking) {
      const elapsed = this.crashElapsed;
      if (elapsed >= 0 && !this.crashClr) { this.crashClr = true; this.sim.clearForCine(); this.crashDropH = Math.max(60, CRASH_START_FT * 0.3048 - this.crashContactHeight); }      // 第 44.94 版（使用者指定）：固定從 CRASH_START_FT 開始墜      // 第 44.52 版：墜機動畫開始時，場上的武器全部拿掉
      if (elapsed < 0) {
        // 第 44.00 版（使用者指定）：擊落後、墜機動畫開始前，往下墜的角度加 10°（原本 0°，水平飛）：沿航向往下 10°、速度不變。
        //   墜機動畫有自己的位置與角度，不受影響。【提案】離海面 300 m 就不再往下（動畫還在等艦長講完時不會先撞進海裡）
        const hs = Math.hypot(this.vel.x, this.vel.z), sp = this.vel.length() || C.speed;
        if (hs > 1) { this.vel.x *= sp * Math.cos(SINK_DIVE) / hs; this.vel.z *= sp * Math.cos(SINK_DIVE) / hs; this.vel.y = -sp * Math.sin(SINK_DIVE); }
        if (this.pos.y <= 300 && this.vel.y < 0) this.vel.y = 0;
        this.pos.addScaledVector(this.vel, dt);
      } else {
        // 第 44.87 版（使用者指定）：從雲底上方 500 ft 開始，以 10° 的下墜角、原本動畫的前進速度（每秒 50 m）一路墜到海面
        const H0 = this.crashDropH, D = H0 / Math.tan(CRASH_DIVE), T = D / CRASH_FWD;
        const fall = Math.min(1, elapsed / T);
        this.pos.copy(this.crashPoint).addScaledVector(this.crashHeading, -D * (1 - fall));
        if (fall < 1) {
          this.pos.y = this.crashContactHeight + H0 * (1 - fall);
          this.vel.copy(this.crashHeading).multiplyScalar(CRASH_FWD).setY(-CRASH_FWD * Math.tan(CRASH_DIVE));
        } else {
          if (this.seaT < 0) {
            this.seaT = this.sim.time;

          }
          const skim = Math.min(8, this.sim.time - this.seaT);
          // 第 44.91 版（使用者指定）：貼海滑行時減速——沒入海面越深減速越多，8 秒剛好停下（減速度 ∝ 沒入的深度 ∝ 滑行時間）
          //   v(t) = v0 − k t²／2、k = 2 v0／8² → 前進距離 = v0 t − k t³／6
          const v0 = CRASH_FWD, kk = 2 * v0 / 64;
          this.pos.addScaledVector(this.crashHeading, v0 * skim - kk * skim * skim * skim / 6);
          this.pos.y = this.crashContactHeight * (1 - skim / 8);
          if (this.crashT < 0 && skim >= 8) this.crashBoom();
          const submerged = this.crashT < 0 ? 0 : Math.min(1, (this.sim.time - this.crashT) / 30);
          if (this.crashT >= 0) {
            this.pos.y = -100 * submerged;
            this.vel.set(0, -100 / 30, 0);
          } else {
            this.vel.copy(this.crashHeading).multiplyScalar(Math.max(0, CRASH_FWD - (CRASH_FWD / 32) * skim * skim)).setY(-this.crashContactHeight / 8);
          }
        }
      }
    }
    else {
      const W = this.wd;
      if (this.anzuScript === 'hold') {
        // 第 43.28 版：劇情前段在地圖北方 35 公里外盤旋（RAVEN 1 失聯之前，ANZU 不在戰場上）
        if (!this.holdInit) { this.holdInit = true; W.x = WANDER.R; W.z = -85000; W.h = 0; }
        W.h += (C.speed / WANDER.R) * dt; W.x += Math.sin(W.h) * C.speed * dt; W.z += Math.cos(W.h) * C.speed * dt;
      } else if (this.anzuScript === 'inbound' || this.anzuScript === 'east') {
        if (this.anzuScript === 'east') {
          const want = Math.atan2(Math.sin(95 * DEG), -Math.cos(95 * DEG));
          let d = want - W.h; d = Math.atan2(Math.sin(d), Math.cos(d));
          W.h += Math.sign(d) * Math.min(Math.abs(d), (C.speed / WANDER.R) * dt);
          if (W.x > 30000) { this.anzuScript = ''; W.init = false; }
        }
        W.x += Math.sin(W.h) * C.speed * dt; W.z += Math.cos(W.h) * C.speed * dt;
      }
      else this.wander(dt);
      const targetAlt = this.stage === 'reveal' || this.stage === 'boss' ? P.bossAlt : P.alt;
      this.alt += Math.sign(targetAlt - this.alt) * Math.min(Math.abs(targetAlt - this.alt), 60 * dt);      // 浮上雲頂：16 秒左右（現形前要已經在雲的上方）
      this.pos.set(W.x, this.alt, W.z);
      this.vel.set(Math.sin(W.h) * C.speed, 0, Math.cos(W.h) * C.speed);
    }
    const emp = this.hull ? this.sim.nukeInterference(this.hull) : 0;
    const gust = emp > 0 ? this.sim.nukeGust(this.hull, dt) : null;
    const disturbance = Math.sqrt(emp);
    if (this.hull && !this.sinking) {
      const drift = this.hull.blastDrift;
      this.blastOffset.multiplyScalar(Math.exp(-dt * 0.18)).addScaledVector(drift, dt);
      this.pos.add(this.blastOffset);
      this.vel.add(drift);
      drift.multiplyScalar(Math.exp(-dt * 1.35));
      if (gust) {
        this.pos.x += gust.y * disturbance * 16;
        this.pos.y += gust.x * disturbance * 12;
      }
    }
    const heading = this.sinking && this.crashElapsed >= 0 ? this.crashHeading : this.vel;
    const head = Math.atan2(heading.x, -heading.z);
    const pitch = this.sinking ? (this.crashElapsed < 0 ? (this.vel.y < 0 ? -SINK_DIVE : 0) : -0.3 * Math.min(1, Math.max(0, this.crashElapsed / Math.max(1, this.crashDropH / Math.tan(CRASH_DIVE) / CRASH_FWD)))) : 0;      // 第 44.87 版：機頭往下的角度照整段下墜的進度（原本固定 20 秒）      // 第 44.00 版：動畫前機頭跟著往下 10°
    const tumble = this.hull?.tumble;
    this.quat.setFromEuler(_e.set(
      pitch + (gust?.x ?? 0) * disturbance * 0.14 + (tumble?.x ?? 0) * 0.18,
      -head + (gust?.y ?? 0) * disturbance * 0.18 + (tumble?.y ?? 0) * 0.18,
      (gust?.z ?? 0) * disturbance * 0.27 + (tumble?.z ?? 0) * 0.25, 'YXZ'));
    if (this.sinking && this.crashElapsed >= 0) {
      const w = this.skimWobble;      // 第 44.98 版（使用者指定）：碰海的瞬間擺動、翻轉、失去平衡（不是穩穩滑停）
      this.quat.setFromEuler(_e.set(pitch + (w ? w.pitch : 0), -head + (w ? w.yaw : 0), w ? w.roll : 0, 'YXZ'));
      // 機翼拍到水（往下擺到最低點）、機頭栽到最低點的那一刻：發 s2slap（浪花、水聲用）
      const W = this.wob;
      if (w && this.crashT < 0 && dt > 0) {
        const sdV = (w.sideDown - W.sd) / dt, ndV = (w.noseDown - W.nd) / dt, D = Math.PI / 180;
        const slap = (side: number, amt: number) => {
          const p = new THREE.Vector3(side * 190 * STINGRAY_SIZE, 0, side === 0 ? STINGRAY_NOSE[2] : 45 * STINGRAY_SIZE).applyQuaternion(this.quat).add(this.pos).setY(0);
          const out = new THREE.Vector3(side, 0, side === 0 ? -1 : 0).applyQuaternion(this.quat).setY(0).normalize();
          this.sim.emit({ type: 's2slap', pos: p, out, amt, side, vel: this.vel.clone() });
        };
        if (W.sdV > 0 && sdV <= 0 && w.sideDown > 2 * D) slap(1, Math.min(1, w.sideDown / (16 * D)));
        if (W.sdV < 0 && sdV >= 0 && w.sideDown < -2 * D) slap(-1, Math.min(1, -w.sideDown / (16 * D)));
        if (W.ndV > 0 && ndV <= 0 && w.noseDown > 1.5 * D) slap(0, Math.min(1, w.noseDown / (8 * D)) * 0.7);
        W.sdV = sdV; W.ndV = ndV;
      }
      if (w) { W.sd = w.sideDown; W.nd = w.noseDown; } else { W.sd = W.sdV = W.nd = W.ndV = 0; }
    }
    if (splash) {
      this.sprayT = this.sim.time;
      const nose = new THREE.Vector3(...STINGRAY_NOSE).applyQuaternion(this.quat).add(this.pos).setY(0);
      this.sim.emit({ type: 's2splash', pos: nose });
    }
    this.fwd.set(0, 0, -1).applyQuaternion(this.quat);
    const set = (p: BossPart) => {
      p.state.pos.copy(p.local).applyQuaternion(this.quat).add(this.pos);
      p.state.vel.copy(this.vel); p.state.speed = C.speed; p.state.fwd.copy(this.fwd); p.state.quat.copy(this.quat);
    };
    for (const p of this.parts) set(p);
    for (const p of this.proxies) set(p);
  }

  /** 沿發射方向，取機體外加 150 ft 圓周的最外側交點。所有運算以機體當下的位置和姿態為準。 */
  /** 第 44.72 版：給重播用：停止發射後的淡出秒數 */
  get beamFadeSec() { return C.beam.fadeSec; }
  beamLineTo(point: THREE.Vector3, origin: THREE.Vector3, dir: THREE.Vector3) {
    origin.copy(this.core.local).applyQuaternion(this.quat).add(this.pos);
    dir.subVectors(point, origin).normalize();
    this.beamSource(dir, origin);
  }

  /** 第 44.77 版：方向 dir 固定，起點重新取 ANZU 發射口；aim（可省略）跟著起點一起平移 */
  beamShift(origin: THREE.Vector3, dir: THREE.Vector3, aim?: THREE.Vector3) {
    const ox = origin.x, oy = origin.y, oz = origin.z;
    this.beamSource(dir, origin);
    if (aim) aim.set(aim.x + origin.x - ox, aim.y + origin.y - oy, aim.z + origin.z - oz);
  }
  beamSource(direction: THREE.Vector3, out: THREE.Vector3) {
    const anchor = this.core.local;
    const ray = this.beamRay.copy(direction).applyQuaternion(this.beamInverse.copy(this.quat).invert());
    let distance = SHOCK_ORIGIN_CLEARANCE;
    for (const [x, y, z, radius] of BEAM_HULL) {
      const delta = this.beamHullDelta.set(x, y, z).sub(anchor);
      const along = delta.dot(ray);
      const clearance = radius + SHOCK_ORIGIN_CLEARANCE;
      const discriminant = clearance * clearance - (delta.lengthSq() - along * along);
      if (discriminant >= 0) distance = Math.max(distance, along + Math.sqrt(discriminant));
    }
    return out.copy(anchor).applyQuaternion(this.quat).add(this.pos).addScaledVector(direction, distance);
  }

  // ------------------------------------------------------------------ 每一幀
  update(dt: number) {
    S2STATE.hullY = this.pos.y;
    const sim = this.sim, t = sim.time;
    if (sim.freeFlight) return;
    this.place(dt);
    // 第 42.12 版（審查 C1）：光束方向固定在機體座標——Stingray 沿 14 km 的圓繞（約 1.1°/s），世界座標固定的方向在鎖定的 0.6 秒＋發射 3 秒＋淡出期間會偏掉、掃過天空。
    //   方向鎖定後跟著機體轉，從後方跟著它飛的玩家不會因為它在轉彎就被射偏
    // 第 44.47 版（使用者指定，撤回 44.46 版）：鎖定之後（含發射中）終點固定在鎖定那一刻的瞄準點，起點一定跟著 ANZU 的發射口
    // 第 44.77 版（使用者指定）：發射之後不再鎖終點——方向固定在射出那一刻的角度，起點跟著 ANZU 的發射口平移（偏移、不旋轉）；鎖定到發射之前仍然對準鎖定點
    if (this.beam.firing) this.beamShift(this.beam.origin, this.beam.dir, this.beam.aimPoint);
    else if (this.seq === 'charge') this.beamLineTo(this.beam.aimPoint, this.beam.origin, this.beam.dir);
    if (sim.result) return;
    if (this.cruiseAt > 0 && t >= this.cruiseAt) this.setMusic(1);
    if (this.w1Music && this.stage === 'wave1' && anyInHud(sim.player, this.w1Music)) { this.w1Music = null; this.setMusic(3); }      // 第 44.33 版：戰鬥結束 20 秒、沒有新的音樂事件 → 04
    const pl = sim.player;
    // 迷彩的顯示狀態：部件的框與鎖定
    const k = Math.min(1, dt / 0.9);
    const ck = this.cloaked ? 1 - this.partialReveal : 0;      // 第 43.12 版：迷彩隨冷卻座數失效，本體逐漸浮現
    this.cloakK += (ck - this.cloakK) * k;
    if (Math.abs(ck - this.cloakK) < 0.004) this.cloakK = ck;      // 第 42.15 版：收斂到底（不要永遠差一點點）
    for (const p of this.parts) {
      p.cloakT = this.cloaked || !this.revealed ? 1 : 0; p.hidden = this.cloaked || !this.revealed || !this.partAllowed(p);      // 第 43.35 版：這個階段打不到的部件也選不到      // 搜索階段的閃現只看得到，不能鎖定
      const showBox = this.revealed && !this.cloaked && !this.p3NoBox && this.partAllowed(p) && (p === this.hull || p === pl.target || p.pos.distanceToSquared(pl.pos) < 3600 * 3600);      // 部件的框：3.6 公里內才出現（遠看只有本體一個框）
      p.boxA += ((showBox ? 1 : 0) - p.boxA) * Math.min(1, dt / 0.35);
      if (p.boxA < 0.02) p.boxA = 0; if (p.boxA > 0.98) p.boxA = 1;
      p.arrowA = p.boxA;
    }
    // 第 45.03 版（使用者指定）：ANZU 不論能不能受傷的階段，甚至擊落後開始下降、還沒進墜機動畫之前，都保有碰撞（飛彈會在機身上爆炸、飛機撞上會受損）
    const solid = this.hull.spawned && (this.hull.alive || (this.sinking && !this.crashCameraActive));
    for (const p of this.proxies) { p.spawned = solid; p.hidden = !this.revealed; }      // hidden 只影響鎖定（現形前選不到）；第 45.15 版起飛彈照樣在機身上引爆（見 WeaponSystem 的近炸）
    if (this.lasers.length) this.lasers = this.lasers.filter((l) => l.until > t);
    for (const l of this.lasers) if (l.from && l.off) { if (!l.from.alive) { l.until = 0; continue; } l.s.copy(l.from.pos); l.e.copy(l.from.pos).add(l.off); }      // 持續中的光束跟著那一座 CIWS 移動
    // 墜毀超過 12 秒的無人機從名單移除（第三階段每個循環都放 5 架，不清的話一場下來上百筆殘骸拖慢所有走訪飛機的迴圈）
    if (t > this.cleanT) {
      this.cleanT = t + 5;
      for (let i = this.uavs.length - 1; i >= 0; i--) {
        const u = this.uavs[i];
        if (u.ac.alive) continue;
        if (!u.deadT) { u.deadT = t; continue; }
        if (t - u.deadT < 12) continue;
        const k = sim.aircraft.indexOf(u.ac); if (k >= 0) { sim.aircraft.splice(k, 1); sim.totalEnemies--; }
        this.uavs.splice(i, 1);
      }
    }

    this.driveWings();      // 第 43.39 版：試射的僚機飛往發射位置
    if (this.updateCine()) return;      // 第 43.08 版：登場演出中只照航線飛
    this.tickRuns(dt);
    switch (this.stage) {
      case 'intro': case 'wave1': case 'gap': case 'wave2': case 'raven': this.flowEarly(dt); break;
      case 'search': this.flowSearch(dt); break;
      case 'reveal': break;
      case 'boss': this.updateBoss(dt); break;
      case 'end':
        if (t >= (this.t0.downMusic ?? 1e9) && this.once('downMusic')) this.setMusic(12);
        if (this.crashT >= 0 && !this.crashCameraActive && this.once('downMusicEnd')) this.setMusic(1, 8);      // 第 44.34 版（使用者指定）：墜機動畫結束：13 漸漸淡出（8 秒）回到 04；音量同時漸漸退回設定值
        // 第 42.16 版（使用者指定）：砸到地面／海面後持續爆炸 30 秒，再焦黑消失。第 43.20 版：台詞跟著墜機動畫走，結算等最後一段對話講完
        if (this.crashT >= 0 && !this.crashCameraActive && this.once('downC')) this.say([1, 'downC'], { pr: 0, onEnd: () => { this.f.epilogue = true; this.t0.epilogue = this.sim.time; } });
        if (this.directorHold) { /* 第 44.93 版：鏡頭導演使用中不結算 */ }
        else if (this.crashT >= 0 && t >= this.crashT + 35 && this.f.epilogue && t >= (this.t0.epilogue ?? 0) + 3) sim.endMission('victory', 'Stingray 擊墜');
        else if (this.crashT >= 0 && t >= this.crashT + 150) sim.endMission('victory', 'Stingray 擊墜');      // 保險：對話卡住時最多等 150 秒
        break;
    }
    this.updateIntercept(dt);
    this.updateDefense(dt);
    this.updateUavGuard();
    this.updateUavDoom();
    this.updateShadowHits();
    // 第 42.12 版：撞上機體改由 Sim 統一處理（任何時候都有碰撞；舊的「現形時才撞、扣 40%」移除）
    // 玩家目標：隱形中的部件不能留著當目標
    if (pl.target && (pl.target as any).bossPart && this.cloaked) { pl.target = null; pl.weapons.locks.length = 0; }
    if (pl.target && (pl.target as any).bossPart && pl.pos.y < this.pos.y) { pl.target = null; pl.weapons.locks.length = 0; }      // 第 42.7 版：飛到本體下方，部件全在機背，目標框消失
  }

  // ------------------------------------------------------------------ 第 43.12 版：v10 的流程（場景 1～8）
  private dH(a: THREE.Vector3, b: THREE.Vector3) { return Math.hypot(a.x - b.x, a.z - b.z); }
  private nearAlly(p: THREE.Vector3) { let d = 1e9; for (const a of this.sim.allies) if (a.active && a.slot !== 'raven') d = Math.min(d, a.pos.distanceTo(p)); return d; }
  /** 玩家到 ANZU 機體表面的距離（用本體的命中判定球量） */
  private hullDist(a: Aircraft) { let d = 1e9; for (const h of this.proxies) d = Math.min(d, h.pos.distanceTo(a.pos) - h.radius); return Math.max(0, d); }
  /** 正在冷卻的雷射座數（已擊毀的算成一直在冷卻） */
  coolingCount() { const t = this.sim.time; let n = 0; for (const p of this.parts) if (p.part === 'ciws' && (!p.alive || p.icd > t)) n++; return n; }
  /** 迷彩隨冷卻座數失效：0～1 座不影響，2 座 25%、3 座 50%、4 座 75%（【提案】，劇本 9-2 節）；五座 = 完全現身（由流程解除迷彩） */
  private get partialReveal() { if (!this.cloaked || this.allCiwsDead() || (this.stage === 'boss' && !this.partsLive)) return 0; /* 第 43.63 版：開打前（10061 之前）CIWS 冷卻也不露出輪廓 */ const n = this.coolingCount(); return n >= 4 ? 0.75 : n === 3 ? 0.5 : n === 2 ? 0.25 : 0; }
  private allCiwsDead() { return !this.parts.some((p) => p.part === 'ciws' && p.alive); }
  private wings() { return ['wing1', 'wing2', 'wing3'].map((k) => this.wing(k)).filter((a): a is Aircraft => !!a); }
  /** 某架僚機對 ANZU 發射一枚飛彈（瞄準它的前置點；畫面上看得到飛彈飛出去）。僚機離太遠或在下方時，從 ANZU 上後方 3.5 km 處發射 */
  private wingShot(w: Aircraft | null, side = 0) {
    const sim = this.sim; if (!w || !w.active) return null;
    // 第 43.45 版（使用者指定：飛彈不能憑空出現）：一律從僚機自己的位置發射。原本僚機太遠或在下方時，改從 ANZU 上後方 3.5 km 處生成飛彈；
    //   現在由呼叫的地方先讓僚機飛到發射位置（stationOf／atStation），到位才射
    void side;
    const from = w.pos.clone().addScaledVector(w.state.fwd, 12);
    let aim = this.pos.clone();
    for (let k = 0; k < 3; k++) { const tt = aim.distanceTo(from) / 650; aim = this.pos.clone().addScaledVector(this.vel, tt); }
    aim.y += 40;
    const m = new Missile(WEAPONS.MSL, w, null, from, sim);
    m.dir.subVectors(aim, from).normalize(); m.speed = 600; sim.missiles.push(m);
    sim.emit({ type: 'launch', owner: w, missile: m, weapon: WEAPONS.MSL });
    return m;
  }
  /** 第 43.43 版：魔王戰中，各架飛機的飛彈被 CIWS 攔下的時間 */
  private icptOf = new Map<Aircraft, number[]>();
  /** 這架飛機最近 win 秒內有幾發飛彈被 CIWS 攔下 */
  recentIntercepts(a: Aircraft, win = 45) { const L = this.icptOf.get(a); if (!L) return 0; const t = this.sim.time; while (L.length && L[0] < t - win) L.shift(); return L.length; }
  /** 攔截資料：第 7 場景起，CIWS 每對一枚我方飛彈開火就算一次 */
  intercepts = 0;
  private lastIcptT = -1;
  private flowEarly(_dt: number) {
    const sim = this.sim, pl = sim.player, t = sim.time, T0 = this.t0;
    switch (this.stage) {
      case 'intro':
        if ((sim.roster.settings as any).d02Search && this.once('skip')) { this.skipToSearch(); return; }      // 第 42.6 版：測試用，直接開打
        if (this.once('m0')) this.setMusic(1);      // 第 43.35 版（使用者指定）：任務提示只剩五個（第一波、救援 RAVEN 1、前往失聯點、照準目標、擊落 ANZU）
        if (t > 4 && this.once('brief')) this.briefRun = this.say('brief');
        if (t > 40 && (!this.talking(this.briefRun) || t > 80)) this.startWave(0);      // 第 43.28 版：任務說明講完才出現（雷達接觸的報告才是當下的方位、距離）
        return;
      case 'wave1': {
        const w = sim.enemies.filter((e) => e.wave === 1);
        const live = w.filter((e) => e.alive);
        // 第 43.28 版（使用者：接戰距離太近才開始演出，後燃器全開衝過去已經開打了，大家還在「確認目標」）：
        //   進場 2 秒就報（30 公里外）；已經接戰（我方 9 公里內、有人開火）就略過還沒說的部分
        const fresh = () => !this.engaged(live, 9000);
        if (t - T0.wave > 2 && this.once('w1c')) this.say('w1Contact', { ok: fresh });
        if (live.length && Math.min(...live.map((e) => this.nearAlly(e.pos))) < 15000 && this.once('w115')) this.say('w1At15', { ok: () => !this.engaged(live, 8000) });
        if (live.length === 2 && this.once('w1two')) this.say('w1Two');
        if (w.length && !live.length && this.once('w1clear')) {
          this.stage = 'gap'; T0.e1 = t;
          this.say('e1');
          this.battleOver();      // 第 44.33 版：20 秒後才回 04（原本立刻換）
        }
        return;
      }
      case 'gap': {
        // 第 43.28 版（使用者指定的位置）：RAVEN 1 在地圖最北方的邊界外往東北偵察（只有無線電，雷達上看不到）；
        //   碰上第二波（東北方、玩家後燃器全開也到不了的地方）之後才往西南（地圖中央）逃，從那一刻起才出現在雷達上
        const e = t - T0.e1;
        if (e > 58 && this.once('rvIn')) this.say('ravenIn');
        if (e > 100 && this.once('rvDr')) {
          this.say(['03008', '03009', '03010B', () => { this.ravenChased(); return true; }, '03011', '03012', '03013D', '03014', '03015']);
        }
        return;
      }
      case 'wave2': {
        const rv = this.raven;
        const drones = this.uavs.filter((u) => u.ac.alive && u.ac.wave === 90).map((u) => u.ac);
        const dronesNear = () => drones.length ? Math.min(...drones.map((d) => this.nearAlly(d.pos))) : 1e9;
        const w2Live = () => sim.enemies.filter((x) => (x.wave === 2 || x.wave === 90) && x.alive);
        this.checkRavenTakeover();      // 第 44.43 版：每幀檢查；我方接手就整群放掉 RAVEN 1
        this.updateHoldBack(drones);
        // 無人機追上 RAVEN 1（6.5 公里內）才說「距離八公里、六公里」；我方已經接近 RAVEN 1（9 公里內）或已經跟無人機交火就不說了
        const gap = rv && drones.length ? Math.min(...drones.map((d) => d.pos.distanceTo(rv.pos))) : 1e9;
        if (rv && rv.active && !this.f.ravenPass && (gap < 6500 || t - T0.wave > 45) && this.once('rvCl')) {
          this.say('ravenClose', { ok: () => !this.f.ravenPass && !!this.raven && this.nearAlly(this.raven.pos) > 9000 && !this.engaged(w2Live(), 8000) });
          this.ravenTo(0, 0, 20000, 300, () => pl.pos);      // 47.15：14,500 → 20,000 ft
        }
        // 「前方無人機，八架左右」：我方離無人機 22 公里內才報；已經打起來（7 公里內）就略過
        if (drones.length && dronesNear() < 22000 && this.once('w2f')) {
          const w2Dead = () => sim.enemies.filter((x) => (x.wave === 2 || x.wave === 90) && !x.alive).length;
          this.say('w2Front', { ok: () => !this.engaged(w2Live(), 7000), onEnd: () => {
            const dead0 = w2Dead(), t1 = this.sim.time;
            this.say([8, 'w2FrontB'], { ok: () => w2Dead() === dead0 });      // 說完後等 8 秒；這段時間（以及之後排隊、說話中）擊落任何一架就作廢
            void t1;
          } });
        }
        if (rv && rv.active && !this.f.ravenPass && this.nearAlly(rv.pos) < 8000) {      // 第 43.35 版（使用者指定）：8 km 內就交接（原本 2.5 km）
          this.f.ravenPass = true; this.say('w2Pass');
          this.ravenNorth();      // 第 43.35 版：脫離後往北飛出地圖
          for (const u of this.uavs) if (u.ac.ai) u.ac.ai.retargetTimer = 0;
        }
        const fighters = sim.enemies.filter((x) => x.wave === 2 && x.alive), all = sim.enemies.filter((x) => (x.wave === 2 || x.wave === 90) && x.alive);
        if (this.f.w2f && fighters.length && Math.min(...fighters.map((x) => this.nearAlly(x.pos))) < 8000 && this.once('w2f8')) this.say('w2Fighters');
        if (all.length === 4 && this.once('w2four')) this.say('w2Four');
        if (!all.length && this.once('w2clear')) {
          this.stage = 'raven'; T0.e2 = t; this.say('e2'); this.battleOver();      // 第 44.33 版：20 秒後才回 04
          if (rv && !this.f.ravenPass) { this.f.ravenPass = true; this.ravenNorth(); }
          this.planRavenLoss();
        }
        return;
      }
      case 'raven': {
        // 第 43.35 版（使用者指定）：RAVEN 1 已經往北飛出地圖；ANZU 這時還不進地圖。lost2 講完 → 雜訊、失聯；
        //   失聯點的標記、任務提示、ANZU 進場都等 Spoiler 說到 05021C「最後位置……已標在雷達上」那一句才發生
        const e = t - T0.e2;
        if (e > 15 && this.once('l1')) this.say('lost1');
        if (e > 27 && this.once('l2')) {
          this.say('lost2', { onEnd: () => {
            this.sim.emit({ type: 's2static', sec: 2 });
            this.ravenGone(true);
            this.setMusic(10);      // 第 44.32 版（使用者指定）：RAVEN 1 被擊落 → BLACK BOX，直到 ANZU 現身動畫
            const steps: (string | number | (() => boolean))[] = [...V.lost3];
            steps.splice(steps.indexOf('05021D'), 0, () => { this.markLost(); return true; });
            this.say(steps);
            this.stage = 'search'; this.sub = 'travel'; this.cloaked = true; this.jam.next = 20;
          } });
        }
        return;
      }
    }
  }
  /** 第 43.35 版：RAVEN 1 交接後往北飛出地圖（出了北邊界 6 km 就從雷達上移除） */
  private ravenNorth() {
    const rv = this.raven; if (!rv) return;
    this.ravenTo(rv.pos.x * 0.5, -ARENA_HALF - 40000, 20000, 340);
  }
  /** 第 43.35 版：Spoiler 報出 RAVEN 1 的最後位置：標記失聯點、任務提示；ANZU 從這時才進地圖（在失聯點，之後慢慢轉向航向 095） */
  private markLost() {
    const L = this.lossPoint;
    this.lostMark = new THREE.Vector3(L.x, 20000 * 0.3048, L.z);      // 47.15：11,500 → 20,000 ft
    this.objective('INVESTIGATE', '前往 RAVEN 1 最後回報的位置');
    const W = this.wd, h = Math.atan2(Math.sin(160 * DEG), -Math.cos(160 * DEG));
    if (this.anzuScript === 'hold') { W.h = h; W.x = L.x; W.z = L.z; W.init = true; W.tw = 0; W.guard = 0; this.anzuScript = 'east'; }
  }
  /** 第 43.28 版：這群敵機已經和我方接戰了嗎（我方任一架在 range 公尺內、或雙方之間有飛彈在飛） */
  private engaged(list: Aircraft[], range: number) {
    if (!list.length) return false;
    const sim = this.sim;
    if (list.some((e) => this.nearAlly(e.pos) < range)) return true;
    return sim.missiles.some((m) => m.alive && ((m.owner.faction === 'enemy' && list.includes(m.owner) && !!m.target && m.target.slot !== 'raven') || (m.owner.faction === 'ally' && !!m.target && list.includes(m.target))));      // 追 RAVEN 1 的飛彈不算（我方還沒到）
  }
  /**
   * 第 43.29 版（使用者在地圖上標的位置 2）：RAVEN 1 在東邊界外（+53.6, −30.5） km 被第二波追殺，往西南（地圖中央、玩家那邊）逃；
   *   無人機在她後面 8 公里，戰機再後面 10 公里（startWave 1）。對應台詞 03013C「東邊界外」
   */
  private ravenChased() {
    const pl = this.sim.player;
    const x = D02_POS.chase.x, z = D02_POS.chase.z;
    const head = (Math.atan2(pl.pos.x - x, -(pl.pos.z - z)) / DEG + 360) % 360;
    this.spawnRaven(x, z, 20000, head);      // 47.15（導演：raven 1 在 20000ft）：30,000 → 20,000 ft
    this.ravenTo(0, 0, 20000, 300, () => pl.pos);      // 加速脫離（300 m/s；無人機 330 m/s，慢慢追上）
    this.startWave(1);
  }
  /** 第 43.29 版：RAVEN 1 的失聯點（使用者在地圖上標的位置 4）與 ANZU 從北方飛進來的航線 */
  private lossPoint = new THREE.Vector3(D02_POS.lost.x, 0, D02_POS.lost.z);
  private planRavenLoss() {
    this.lossPoint.set(D02_POS.lost.x, 0, D02_POS.lost.z);      // 第 43.35 版：ANZU 不再在第二波結束時飛進來（見 markLost）
  }
  private inboundDir = new THREE.Vector3(0, 0, 1);
  /** 第 43.28 版：ANZU 在劇情前段的動向：'hold' = 在地圖北方很遠的地方盤旋（看不到）；'inbound' = 照航線直飛進地圖；'' = 一般漫遊 */
  private anzuScript: '' | 'hold' | 'inbound' | 'east' = 'hold';
  private holdInit = false;
  private analyzeT = 0;
  private anLostN = 0;
  private flowSearch(dt: number) {
    const sim = this.sim, pl = sim.player, t = sim.time, S = C.search;
    this.updateJam(dt);
    if (this.distKm >= 0) this.updateDistance(dt);
    const dAnzu = pl.alive ? this.hullDist(pl) : 1e9;
    switch (this.sub) {
      case 'travel':
        if (this.jam.count > 0 && this.once('jam1')) this.say('jam1');
        if (this.lostMark && pl.alive && this.dH(pl.pos, this.lostMark) < 3000) { this.sub = 'search'; this.t0.search = t; this.say('arrive'); }
        if (dAnzu < TRAIL_SEE) this.startTrails();      // 還沒到失聯點就先碰上了
        return;
      case 'search': {
        const st = t - this.t0.search;
        if (st > 40 && dAnzu > TRAIL_SEE && this.once('s40')) this.say('search40', { ok: () => this.hullDist(this.sim.player) > TRAIL_SEE });
        if (st > 90 && dAnzu > TRAIL_SEE && this.once('s90')) this.say('search90', { ok: () => this.hullDist(this.sim.player) > TRAIL_SEE });
        if (dAnzu < TRAIL_SEE) this.startTrails();
        return;
      }
      case 'trails':
        if (this.f.trailsSaid && dAnzu < GLASS_SEE) this.startGlass();
        return;
      case 'approach': case 'ident': case 'probe':
        if (this.sub === 'probe') this.updateProbe(dt);
        return;
      case 'analyze': {
        // 近距離分析：機體表面 1,000 ft 內，而且它在 HUD 裡（離畫面中央 25° 內），累計 5 秒；中斷就歸零
        let nearest: BossPart | null = null, nd = 1e9;
        for (const h of this.proxies) { const d = h.pos.distanceTo(pl.pos) - h.radius; if (d < nd) { nd = d; nearest = h; } }
        const dir = sim.viewDir || pl.state.fwd;
        const inHud = !!nearest && _v.subVectors(nearest.pos, pl.pos).normalize().dot(dir) > Math.cos(25 * DEG);
        const ok = pl.alive && nd < 1000 * 0.3048 && inHud;
        if (ok && this.once('anIn')) this.say('anIn');
        if (ok) {
          this.analyzeT += dt;
          if (this.analyzeT >= ANALYZE_SEC / 2 && this.once('an50')) this.say('an50');
          if (this.analyzeT >= ANALYZE_SEC) { this.sub = 'ident'; this.say('anDone'); this.say('ident', { onEnd: () => this.startProbe() }); }
        } else if (this.analyzeT > 0.3) {
          this.analyzeT = 0;
          if (this.anLostN++ === 0) this.say('anLost1'); else if (Math.random() < 0.6) this.sayOne(Math.random() < 0.5 ? ['08022'] : ['08023'], 8, 'anLost');
        } else this.analyzeT = 0;
        return;
      }
    }
  }
  private gRun: Run | null = null;
  private briefRun: Run | null = null;
  /** 場景 7（第 44.31 版）：看見雲頂上的兩條尾雲 → 任務提示「接近航跡」 */
  private startTrails() {
    if (this.sub === 'trails' || !this.once('trails')) return;
    this.sub = 'trails';
    this.ghosts.length = 0;
    this.say('trails', { onEnd: () => { this.f.trailsSaid = true; this.objective('APPROACH TRAILS', '接近雲頂上的航跡'); } });
  }
  /**
   * 第 44.31 版（使用者指定）：接近之後看見巨大的半透明物體 → King 手癢打一發，被雷射攔截 → Bishop 也打一發，被攔截後迷彩減弱
   *   → 回報 Spoiler → 主角靠近收集資料。King、Bishop 在「玻璃」那段對話一開始就以主角＋0.5 馬赫飛往發射位置（ANZU 後上方 3 km），
   *   到位才射；每一發都等 CIWS 攔截之後才接下一句（照 43.68 的規則，不設時間上限）
   */
  private startGlass() {
    if (!this.once('glass')) return;
    const king = this.wing('wing2') || this.wing('wing1') || this.wing('wing3');
    const bishop = [this.wing('wing1'), this.wing('wing3'), this.wing('wing2')].find((w) => w && w !== king) || null;
    const task: Record<string, number> = {};
    if (king) task[king.slot] = 0;
    if (bishop) task[bishop.slot] = -1;
    this.trailTask = task;
    const gone = (ms: (Missile | null)[]) => () => ms.every((m) => !m || !m.alive);
    this.say(['glass', () => !king || this.atStation(king), '07023'], { onEnd: () => {
      const m1 = this.scriptShot(king);
      this.say([gone([m1]), 'shot1', () => !bishop || this.atStation(bishop), '07025'], { onEnd: () => {
        const m2 = this.scriptShot(bishop, -1);
        this.say([gone([m2]), 'shot2'], { onEnd: () => {
          this.trailTask = null;      // 試射完：回到編隊（玩家要靠近分析）
          this.sub = 'approach'; this.f.g3 = true;
          this.say('collect', { onEnd: () => { this.sub = 'analyze'; this.analyzeT = 0; this.objective('TRACK TARGET', '照準目標：1,000 ft 內讓目標留在 HUD 10 秒'); } });
        } });
      } });
    } });
  }
  // ---- 第 43.39 版：試射的發射位置。ANZU 正後方往兩側各轉一個角度、水平 3 km、高 450 m，跟著 ANZU 移動 ----
  private trailTask: Record<string, number> | null = null;      // 航跡段：僚機 → 哪一側（+1 右、−1 左、0 正後）
  private probeAng: Record<string, number> = {};               // 試探階段：每架僚機目前的發射方位（相對 ANZU 正後方，弧度）
  private rollProbeAng(slot: string) { this.probeAng[slot] = (slot === 'wing1' ? 1 : slot === 'wing2' ? -1 : 0) * rnd(35, 100) * DEG + (slot === 'wing3' ? rnd(-30, 30) * DEG : 0); }
  private _st = new THREE.Vector3();
  private stationOf(w: Aircraft): THREE.Vector3 | null {
    let ang: number | null = null;
    if (this.stage === 'search' && this.sub === 'trails' && this.trailTask && w.slot in this.trailTask) ang = this.trailTask[w.slot] * 40 * DEG;
    else if (this.stage === 'search' && this.sub === 'probe') { if (!(w.slot in this.probeAng)) this.rollProbeAng(w.slot); ang = this.probeAng[w.slot]; }
    else if (this.stage === 'boss' && !this.sinking && this.baitHelp.has(w)) { if (!(w.slot in this.probeAng)) this.rollProbeAng(w.slot); ang = this.probeAng[w.slot]; }      // 第 43.75 版：魔王戰中過來幫忙觸發 CIWS 冷卻的僚機
    if (ang === null) {
      // 第 43.46 版（使用者指定）：最後階段接到「拆 CIWS」任務的僚機：飛到那一座的後上方 1.5 km 發射
      const task = this.ciwsTask.get(w);
      if (this.stage === 'boss' && this.phase >= 4 && !this.sinking && task && task.ciws.alive) {
        const up = _u.set(0, 1, 0).applyQuaternion(this.quat);
        return this._st.copy(task.ciws.pos).addScaledVector(this.fwd, -1500).addScaledVector(up, 300);
      }
      return null;
    }
    const bx = -this.fwd.x, bz = -this.fwd.z, l = Math.hypot(bx, bz) || 1, c = Math.cos(ang), sn = Math.sin(ang);
    const dx = (bx * c - bz * sn) / l, dz = (bx * sn + bz * c) / l;
    return this._st.set(this.pos.x + dx * 3000, this.pos.y + 450, this.pos.z + dz * 3000);
  }
  /** 僚機飛到發射位置了嗎（也要在 7 km 內、比 ANZU 高：wingShot 才會從它自己的位置發射） */
  private atStation(w: Aircraft) {
    const st = this.stationOf(w); if (!st) return false;
    return w.pos.distanceTo(st) < 1000 && w.pos.y > this.pos.y + 100 && w.pos.distanceTo(this.pos) < 7000;
  }
  /** 每幀：把發射位置交給僚機的 AI（沒有任務的回到編隊） */
  private driveWings() {
    for (const k of ['wing1', 'wing2', 'wing3']) {
      const w = this.wing(k); const ai = w?.ai as any; if (!ai) continue;
      const st = this.stationOf(w!);
      if (!st) { ai.scriptGo = null; continue; }
      const g = ai.scriptGo || (ai.scriptGo = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), look: new THREE.Vector3() });
      g.pos.copy(st); g.vel.copy(this.vel);
      // 第 43.68 版（使用者指定）：劇情試射（航跡段、試探階段）趕往發射位置時，速度＝主角＋0.5 馬赫（約 170 m/s），一定比主角先到；到位（射出）後恢復一般速度
      if (this.stage === 'search' && (this.sub === 'trails' || this.sub === 'probe') && w!.pos.distanceTo(st) > 1200) {
        const v = this.sim.player.state.speed + 170;
        if (w!.state.speed < v) { w!.state.speed = v; w!.state.vel.copy(w!.state.fwd).multiplyScalar(v); }
      }
      const task = this.ciwsTask.get(w!);
      g.look.copy(task ? task.ciws.pos : this.pos); g.gun = null;
    }
  }
  /** 第 43.35 版：劇情安排的試射（搜索階段只有這幾發會被雷射攔截，一定攔下） */
  private scriptShot(w: Aircraft | null, side = 0) { const m = this.wingShot(w, side); if (m) (m as any).s2Script = true; return m; }
  /** 場景 9：任務變更，開始距離倒數；ANZU 仍然 100% 匿蹤、只攔飛彈，要試射收集攔截資料 */
  private startProbe() {
    this.sub = 'probe'; this.t0.probe = this.sim.time; this.lastIcptT = this.sim.time;
    // 第 44.31 版（使用者指定）：任務變更「擊落 ANZU」與距離倒數移到 LUGAL 現身放話之後（missionChange）
    this.objective('STOP ANZU', '阻止 ANZU：讓雷射攔截飛彈，削弱光學迷彩');
    this.say('probe');      // 第 44.32 版：配樂不換（RAVEN 1 被擊落的曲子一直播到 ANZU 現身動畫）
    for (const k of ['wing1', 'wing2', 'wing3']) this.t0['ws:' + k] = this.sim.time + rnd(12, 22);
  }
  private outlineRun: Run | null = null;
  private updateProbe(_dt: number) {
    const sim = this.sim, t = sim.time, n = this.intercepts;
    // 僚機輪流從不同方向發射（各自 15～25 秒一發）；攔截資料滿 10 次後改成跟著玩家一起打
    for (const k of ['wing1', 'wing2', 'wing3']) {
      const w = this.wing(k); if (!w) continue;
      // 第 43.39 版：到了發射位置才射（最多多等 40 秒）；射完換下一個方位，飛過去準備下一發
      const due = this.t0['ws:' + k] ?? 0;
      if (n < 10 && t > due && this.atStation(w)) { this.t0['ws:' + k] = t + rnd(15, 25); this.wingShot(w, k === 'wing1' ? 1 : k === 'wing3' ? -1 : 0); this.rollProbeAng(k); }
    }
    if (n >= 10 && this.playerFired) { this.playerFired = false; const ws = this.wings(); ws.forEach((w, i) => { this.t0['vol:' + w.slot] = t + 1 + i * 0.9 + rnd(0, 0.6); }); }
    for (const w of this.wings()) { const at = this.t0['vol:' + w.slot]; if (at && t >= at && this.atStation(w)) { this.t0['vol:' + w.slot] = 0; this.wingShot(w, w.slot === 'wing1' ? 1 : w.slot === 'wing3' ? -1 : 0); } }
    if (n >= 4 && this.once('ic4')) this.say('ic4');
    if (n >= 6 && this.once('ic6')) this.say('ic6');
    if (n >= 8 && this.once('ic8')) this.say('ic8');
    if (this.coolingCount() >= 2 && this.f.g3 && this.once('outline')) this.outlineRun = this.say('outline');
    if (n >= 10 && this.once('ic10')) this.say('ic10', { onEnd: () => this.say([() => this.f.outline && !this.talking(this.outlineRun), 'ic10b'], { onEnd: () => { this.f.ic10done = true; } }) });
    if (n < 10 && t - this.lastIcptT > 120) { this.lastIcptT = t; this.sayOne(Math.random() < 0.5 ? ['09020'] : ['09021']); }
    this.updateEstimates();
    this.updateBait();
    if (this.coolingCount() >= 5 && this.f.ic10done) this.startBoss();      // 五座同時冷卻 → 迷彩解除、第一次現身（登場演出）。Bishop 想到「五座一起充電」之前迷彩撐得住（最多 75% 現身）
  }
  // ---- 第 43.17 版（使用者：ANZU 要五座雷射都冷卻才現身，隊友和 pilot AI 卻不射飛彈去誘發雷射）【提案】：
  //   原本攔截資料滿 10 次後，僚機只在「玩家剛射完」時跟一輪；玩家交給 pilot AI 時沒人起頭，全隊都不射。魔王戰中重新隱形後更是完全沒人誘發。
  //   現在：需要逼雷射冷卻時（探測階段 Bishop 講完「五座一起充電」之後、魔王戰每次重新隱形之後），僚機自動排一輪齊射：
  //   發數 = 還沒冷卻的座數 + 1，分不同方向、每發間隔 1.3～1.9 秒（雷射每次開火後隔 1～2 秒才輪到下一座，飛彈擠在一起會有幾發沒人攔）；
  //   一輪的飛彈都結束後若還沒湊滿五座，再排下一輪（雷射冷卻 30 秒，一輪約 6～10 秒內打完）。pilot AI 也看 baitWanted 一起打（見 AIController）
  /**
   * 第 43.19 版：自動飛行照劇本的目標（見 s2state.PilotGoal）。各階段對應 v10 劇本：巡邏 → 會合護送 RAVEN 1 → 前往失聯點 → 搜索 →
   *   觀察航跡 → 接近 → 1,000 ft 內分析 → 待命 → 從不同方向試射。魔王戰仍由 AIController 原本的邏輯處理
   */
  pilotGoal(): PilotGoal | null {
    const sim = this.sim, pl = sim.player, alt = sim.roster.settings.altitude, t = sim.time;
    const up = _u.set(0, 1, 0).applyQuaternion(this.quat);
    const behind = (dist: number, high: number) => ({ x: this.pos.x - this.fwd.x * dist + up.x * high, y: this.pos.y - this.fwd.y * dist + up.y * high, z: this.pos.z - this.fwd.z * dist + up.z * high });
    const vel = { x: this.vel.x, y: this.vel.y, z: this.vel.z };
    const rv = this.raven && this.raven.active ? this.raven : null;
    const escort = (): PilotGoal | null => {
      if (!rv) return null;
      const f = rv.state.fwd, r = _w.crossVectors(f, _v.set(0, 1, 0)).normalize();
      return { mode: 'shadow', pos: { x: rv.pos.x - f.x * 900 + r.x * 500, y: rv.pos.y + 150, z: rv.pos.z - f.z * 900 + r.z * 500 }, vel: { x: rv.vel.x, y: rv.vel.y, z: rv.vel.z }, note: 'ESCORT RAVEN 1' };
    };
    switch (this.stage) {
      case 'intro': return { mode: 'go', pos: { x: -30000, y: alt, z: 0 }, radius: 4000, note: 'PATROL EAST STRAIT' };
      case 'wave1': return { mode: 'go', pos: { x: this.w1c.x, y: alt, z: this.w1c.z }, radius: 4000, note: 'SWEEP' };
      case 'gap': return t - (this.t0.e1 ?? t) > 35 ? { mode: 'go', pos: { x: 0, y: alt, z: -ARENA_HALF * 0.5 }, radius: 5000, note: 'PATROL NORTH' } : { mode: 'go', pos: { x: pl.pos.x, y: alt, z: pl.pos.z }, radius: 4000, note: 'HOLD' };
      // 第 43.28 版：護送 RAVEN 1 時不跟出地圖（她在北邊界外）：目標點限制在邊界內 5 公里
      case 'wave2': { const g = escort(); if (g && g.pos) { const lim = ARENA_HALF - 5000; g.pos.x = Math.max(-lim, Math.min(lim, g.pos.x)); g.pos.z = Math.max(-lim, Math.min(lim, g.pos.z)); } return g; }
      case 'raven': return { mode: 'go', pos: { x: this.lossPoint.x - 15000, y: alt, z: this.lossPoint.z + 22000 }, radius: 5000, note: 'HOLD NORTH' };      // 失聯點西南方 27 km（不在 ANZU 飛進來的航線上）
      case 'search': {
        const lm = this.lostMark;
        if (this.sub === 'travel' && lm) { const k = Math.max(0, 1 - 1500 / Math.max(1, Math.hypot(lm.x, lm.z))); return { mode: 'go', pos: { x: lm.x * k, y: 20000 * 0.3048, z: lm.z * k }, radius: 1500, note: 'TO RAVEN 1 LAST POSITION' }; }      // 第 43.28 版：失聯點靠近邊界，目標點往中央收 1.5 km
        if (this.sub === 'search' && lm) {
          // 以失聯點為中心、半徑逐漸放大的螺旋搜索；30 秒後順著 Spoiler 給的線索（雷達漣漪、航跡）往 ANZU 那邊靠
          const st = t - (this.t0.search ?? t);
          if (st > 30) return { mode: 'shadow', pos: behind(4500, 400), vel, note: 'SEARCH: FOLLOW SPOILER CUE' };
          const a = st * 0.12, r = 2000 + st * 120;
          return { mode: 'go', pos: { x: lm.x + Math.sin(a) * r, y: 20000 * 0.3048, z: lm.z - Math.cos(a) * r }, radius: 400, note: 'SEARCH PATTERN' };
        }
        if (this.sub === 'trails' || this.sub === 'ident') return { mode: 'shadow', pos: behind(this.sub === 'ident' ? 1800 : this.f.trailsSaid ? 3000 : 8000, 400), vel, note: this.sub === 'ident' ? 'STAND BY' : this.f.trailsSaid ? 'APPROACH TRAILS' : 'OBSERVE TRAILS' };      // 第 44.31 版：尾雲那段講完 → 接近到 3 km（看見玻璃）
        if (this.sub === 'approach') return { mode: 'shadow', pos: behind(this.f.g3 ? 1100 : 2400, 250), vel, note: 'APPROACH' };
        if (this.sub === 'analyze') {
          // 機尾上後方：離最後面的那個機體球 200 m 左右，機頭對著它（HUD 中央 25° 內），和它同速
          let rear: BossPart | null = null, rd = 1e9;
          for (const h of this.proxies) { const d = _v.subVectors(h.pos, this.pos).dot(this.fwd); if (d < rd) { rd = d; rear = h; } }
          if (!rear) return null;
          const p = rear.pos, k = rear.radius + 200;
          return { mode: 'analyze', pos: { x: p.x - this.fwd.x * k + up.x * 45, y: p.y - this.fwd.y * k + up.y * 45, z: p.z - this.fwd.z * k + up.z * 45 }, vel, look: { x: p.x, y: p.y, z: p.z }, note: 'ANALYZE' };
        }
        if (this.sub === 'probe') {
          // 從不同方向試射：每發換 72° 方位，在 2.6 km 處朝 ANZU 的前置點發射一枚（不需要鎖定）
          // 第 45.16 版【提案】（使用者回報：現身前 AI pilot 亂飛）：原本每發換 72°（0、72、144、216、288），144°、216° 在 ANZU 的前方——
          //   ANZU 以 1,000 km/h 前進，自動飛行要從後面超車、繞到它前面再迴轉回來，實測在 216° 那一點來回穿過機體繞了 80～110 秒都射不出去。
          //   改成都在後半圈換方位（正後方、左右 60°、左右 110°），一樣每發換一個方向
          const BEAR = [0, 60, -60, 110, -110];
          const n = this.probeShots, a = Math.atan2(this.fwd.x, -this.fwd.z) + Math.PI + BEAR[n % 5] * DEG, d = 2600;
          const pos = { x: this.pos.x + Math.sin(a) * d, y: this.pos.y + 350, z: this.pos.z - Math.cos(a) * d };
          return { mode: 'probe', pos, vel, look: { x: this.pos.x, y: this.pos.y, z: this.pos.z }, note: 'PROBE FROM BEARING ' + BEAR[n % 5] };
        }
        return null;
      }
      default: return null;
    }
  }
  /** 自動飛行在試射階段射了幾發（換方位用；AIController 射出一發就加一） */
  probeShots = 0;
  /** 現在需要射飛彈誘發雷射冷卻嗎（給 AI 看） */
  get baitWanted() {
    if (!this.cloaked || this.allCiwsDead() || this.coolingCount() >= 5 || (this.stage === 'boss' && !this.partsLive)) return false;      // 第 43.63 版：開打前不需要誘發
    return (this.stage === 'search' && this.sub === 'probe' && !!this.f.ic10done) || (this.stage === 'boss' && this.seq === 'hid');
  }
  private baitNext = 0;
  /**
   * 第 43.35 版（使用者指定）：雷射還沒全部冷卻（ANZU 隱形中）時，僚機幫忙射飛彈去誘發：每隔 3～7 秒（隨機）一發，
   *   由離 ANZU 最近的僚機發射，一定瞄準 ANZU 本體（打得到的線上）
   */
  // ---- 第 43.46 版（使用者指定）：最後階段僚機拆 CIWS ----
  //   沒任務的僚機每 5 秒擲一次：沒在和無人機纏鬥 80%（第 43.48 版；原本 70%）、纏鬥中 50% → 接「拆 CIWS」任務（飛到那一座後上方 1.5 km）。
  //   到位就射一枚必中的飛彈（只看 CIWS 攔不攔得下）；射完：飛彈射程內有無人機 → 50% 回去打無人機、50% 接著打下一座；沒有無人機就接著打
  private ciwsTask = new Map<Aircraft, { ciws: BossPart; since: number; fireAt: number }>();
  private ciwsRoll = new Map<Aircraft, number>();
  private nearestCiws(w: Aircraft) {
    let best: BossPart | null = null, bd = 1e18;
    for (const p of this.parts) if (p.part === 'ciws' && p.alive) { const d = p.pos.distanceToSquared(w.pos); if (d < bd) { bd = d; best = p; } }
    return best;
  }
  private updateCiwsHelp() {
    const sim = this.sim, t = sim.time;
    if (this.stage !== 'boss' || this.phase < 4 || this.sinking || this.allCiwsDead()) { this.ciwsTask.clear(); return; }
    for (const w of this.wings()) {
      let task = this.ciwsTask.get(w);
      if (!task) {
        if (t < (this.ciwsRoll.get(w) ?? 0)) continue;
        this.ciwsRoll.set(w, t + 5);
        const tg = w.target, dog = !!tg && tg.active && !(tg as any).bossPart && tg.pos.distanceTo(w.pos) < 4000;
        if (Math.random() >= (dog ? 0.5 : 0.8)) continue;      // 第 43.48 版（使用者指定）：沒在纏鬥 80%（原本 70%）
        const c = this.nearestCiws(w); if (!c) continue;
        task = { ciws: c, since: t, fireAt: t }; this.ciwsTask.set(w, task);
      }
      if (!task.ciws.alive) { const c = this.nearestCiws(w); if (!c) { this.ciwsTask.delete(w); continue; } task.ciws = c; task.since = t; }
      // 第 43.68 版（使用者指定）：接了任務就一定飛到位，不放棄
      const st = this.stationOf(w);
      if (!st || t < task.fireAt || w.pos.distanceTo(st) > 600) continue;
      // 發射：必中飛彈，鎖定這一座 CIWS
      const m = new Missile(WEAPONS.MSL, w, task.ciws, w.pos.clone().addScaledVector(w.state.fwd, 12), sim);
      m.dir.subVectors(task.ciws.pos, m.pos).normalize(); m.speed = Math.max(600, w.state.speed + 200); m.sure = true;
      sim.missiles.push(m); sim.emit({ type: 'launch', owner: w, missile: m, weapon: WEAPONS.MSL });
      const lr = w.weapons.lockRange();
      const uav = this.uavAlive().some((u) => u.ac.active && u.ac.pos.distanceTo(w.pos) < lr);
      if (uav && Math.random() < 0.5) { this.ciwsTask.delete(w); this.ciwsRoll.set(w, t + 5); }
      else { const c = this.nearestCiws(w); if (c) { task.ciws = c; task.since = t; task.fireAt = t + 2.5; } else this.ciwsTask.delete(w); }
    }
  }
  /** 第 43.45 版：魔王戰中負責誘發雷射的僚機（飛到發射位置才射；射完換一架、換方位） */
  private updateBait() {
    const t = this.sim.time;
    if (!this.baitWanted) { this.baitNext = Math.max(this.baitNext, t + rnd(1, 3)); return; }
    if (this.stage === 'search') {
      // 試探階段：三架都在各自的發射位置待命，只讓已經到位的射（沒有就 1 秒後再看）
      if (t < this.baitNext) return;
      let w: Aircraft | null = null, wd = 1e18;
      for (const a of this.wings()) { if (!this.atStation(a)) continue; const d = a.pos.distanceToSquared(this.pos); if (d < wd) { wd = d; w = a; } }
      if (!w) { this.baitNext = t + 1; return; }
      this.baitNext = t + rnd(3, 7);
      this.wingShot(w, 0);
      return;
    }
    // 第 43.75 版（使用者指定）：魔王戰中 ANZU 在迷彩狀態、而且血條已出現時，每架沒任務的僚機每 5 秒【提案：間隔沿用最後階段的 5 秒】擲一次，
    //   80% 過來幫忙：飛到自己的試射位置，射一枚飛彈去觸發 CIWS 冷卻；射完任務結束、換方位，5 秒後再擲。ANZU 不在迷彩狀態就停止擲骰（取代原本「離 ANZU 最近的一架每 3～7 秒一發」）
  }
  private baitHelp = new Set<Aircraft>();
  private baitRoll = new Map<Aircraft, number>();
  private updateBaitHelp() {
    const t = this.sim.time;
    if (this.stage !== 'boss' || this.sinking || this.phase >= 4 || !this.partsLive || !this.cloaked || this.allCiwsDead()) { this.baitHelp.clear(); return; }
    for (const w of this.wings()) {
      if (!w.active) { this.baitHelp.delete(w); continue; }
      if (!this.baitHelp.has(w)) {
        if (t < (this.baitRoll.get(w) ?? 0)) continue;
        this.baitRoll.set(w, t + 5);
        if (Math.random() >= 0.8) continue;
        this.rollProbeAng(w.slot); this.baitHelp.add(w);
      }
      if (!this.atStation(w)) continue;      // 接了就一定飛到位
      this.wingShot(w, 0);
      this.baitHelp.delete(w); this.rollProbeAng(w.slot); this.baitRoll.set(w, t + 5);
    }
  }
  /** 玩家剛發射了一枚飛彈（攔截資料滿 10 次後，僚機跟著一起打） */
  private playerFired = false;
  // ---- Spoiler 的冷卻估計（第 9-3 節）：每座的恢復時間，Spoiler 心裡算的和實際差 −5～+5 秒（每次攔截重新抽）
  private est = new Map<BossPart, number>();
  private estPrev = 0; private actPrev = 0; private estSoonT = -99; private resetN = 0;
  /** 第 44.78 版：Spoiler 估計目前幾座在冷卻（被打掉的算在內）、最快恢復的還有幾秒 */
  private estCount() {
    const t = this.sim.time; let n = 0, soonest = 1e9;
    for (const p of this.parts) { if (p.part !== 'ciws') continue; if (!p.alive) { n++; continue; } const e = this.est.get(p) ?? -1; if (e > t) { n++; soonest = Math.min(soonest, e - t); } }
    return { n, soonest };
  }
  private updateEstimates() {
    const sim = this.sim, t = sim.time;
    if (this.intercepts < 10 || !this.cloaked || this.allCiwsDead()) { this.estPrev = 0; this.actPrev = this.coolingCount(); return; }
    let en = 0, soonest = 1e9;
    for (const p of this.parts) {
      if (p.part !== 'ciws') continue;
      if (!p.alive) { en++; continue; }
      const e = this.est.get(p) ?? -1;
      if (e > t) { en++; soonest = Math.min(soonest, e - t); }
      else if (e > 0 && t - e > 2 && p.icd > t && this.once('estLate')) this.say(['09027'], { lane: 'c' });      // 第 43.35 版：估計的時間過了 2 秒，那座還在冷卻 →「我估得太早」（一次）
    }
    // 第 44.78 版（使用者指定）：開口那一刻再檢查一次——估計的座數跟排進去時一樣、而且 ANZU 正在迷彩中；不符合就作廢
    if (en > this.estPrev && en >= 2 && en <= 4 && (this.t0['say:est' + en] ?? -1e9) <= t - 20) { this.t0['say:est' + en] = t; const n = en; this.say([n === 2 ? '09022' : n === 3 ? '09023' : '09024'], { lane: 'c', ok: () => this.cloaked && this.estCount().n === n }); }
    if (en >= 2 && en < 5 && soonest < 5 && t - this.estSoonT > 25) { this.estSoonT = t; this.say(['09025'], { lane: 'c', ok: () => { const e = this.estCount(); return this.cloaked && e.n >= 2 && e.n < 5 && e.soonest < 5; } }); }
    const act = this.coolingCount();
    if (this.actPrev >= 4 && act < 4 && act < 5) { if (this.resetN++ === 0) this.say(['09028'], { lane: 'c' }); else this.sayOne([['09029'], ['09030'], ['09031']][Math.floor(Math.random() * 3)], 20, 'reset'); }
    this.estPrev = en; this.actPrev = act;
  }
  /** CIWS 開火攔截飛彈時呼叫：記下 Spoiler 的估計、檢查估得準不準 */
  private onIntercept(by: BossPart) {
    const t = this.sim.time, prevEst = this.est.get(by) ?? -1;
    if (this.intercepts >= 10 && prevEst > t + 2 && this.once('estEarly')) this.say(['09026'], { lane: 'c' });      // 那座比我估的早恢復
    this.est.set(by, by.icd + rnd(-5, 5));
    this.intercepts++; this.lastIcptT = t;
  }
  // ------------------------------------------------------------------ 前兩波
  private startWave(i: number) {
    const sim = this.sim, pl = sim.player;
    // 第 43.12 版（v10）：第一波在地圖中間偏左 (−8, +8) km 出現、航向 260；第二波的無人機在 RAVEN 1 後方約 8 km 追它，戰機再後面約 10 km
    let c: THREE.Vector3, head: number;
    // 第 43.29 版（使用者在地圖上標的位置 1）：第一波在西南角（-43.5, +43） km；航向朝玩家（往北）。對應台詞 02001C「西南邊界附近」
    if (i === 0) {
      c = new THREE.Vector3(D02_POS.wave1.x, 20000 * 0.3048, D02_POS.wave1.z);      // 47.15（導演：敵機在 20000ft）：原本玩家高度 +200 m
      head = (Math.atan2(pl.pos.x - c.x, -(pl.pos.z - c.z)) / DEG + 360) % 360;
      this.w1c.copy(c);
    }
    else {
      // 第二波：在 RAVEN 1 後面（她在北方邊界外、玩家的東北方 55 公里）；可以在地圖外（追 RAVEN 1 的無人機一定在她後面）
      const rv = this.raven ? this.raven.pos : new THREE.Vector3(30000, pl.pos.y, -58000);
      head = (Math.atan2(pl.pos.x - rv.x, -(pl.pos.z - rv.z)) / DEG + 360) % 360;
      const back = _v.set(-Math.sin(head * DEG), 0, Math.cos(head * DEG));      // 往後（離我方更遠）
      const ud = rv.clone().addScaledVector(back, 8000); ud.y = 20000 * 0.3048;      // 47.15：原本 RAVEN 1 高度 -600 m
      this.spawnUavs(8, ud, head, 90);
      // 第 45.03 版（使用者指定）：無人機在前；Su-35／Su-30 在無人機群後方 50,000 ft（15.24 km）待命，我方跟無人機接戰之後才加入
      c = ud.clone().addScaledVector(back, HOLD_BACK); c.y = 20000 * 0.3048;      // 47.15：原本玩家高度 +300 m
    }
    const list = sim.spawnWave(i, c, head);
    if (i === 1) for (const a of list) { (a as any).holdBack = true; a.target = null; }
    if (i === 1) { for (const a of list) a.tgt = true; for (const u of this.uavs) if (u.ac.wave === 90) u.ac.tgt = true; }      // 第 43.35 版（使用者指定）：第二波全部標成 TGT
    sim.emit({ type: 'wave', wave: i + 1, count: list.length, reason: '劇情', dir: i === 0 ? 'east' : 'east', lead: null, last: i === 1 });
    this.stage = i === 0 ? 'wave1' : 'wave2'; this.t0.wave = sim.time;
    if (i === 0) this.w1Music = list; else this.setMusic(9);      // 第 44.37 版（使用者指定）：第一波的戰鬥曲等方框出現在 HUD 上才播；第二波（RAVEN 1 被追殺）立刻播救援曲      // 第 44.32 版（使用者指定）：第一波 REDLINE PARADOX；第二波（RAVEN 1 開始被追殺）救援曲，播完接 REDLINE PARADOX 一直重複
    if (i === 0) this.objective('DESTROY ALL HOSTILES', '擊落敵機'); else this.objective('RESCUE RAVEN 1', '救援 RAVEN 1：先清無人機');
  }
  onDestroyed(victim: Aircraft, killer: Aircraft | null) {
    const sim = this.sim;
    const bp = victim as BossPart;
    if (!(bp as any).bossPart) return;
    // 第 43.12 版（v10 第 10-2 節）：部件擊毀的台詞（取代「地面目標已摧毀」等通用台詞）
    const kind = bp.part, all = (k: PartKind) => !this.parts.some((p) => p.part === k && p.alive);
    if (kind === 'ciws') {
      if (all('ciws')) this.say(['10020'], { lane: 'c' });
      else { this.sayOne(KILL.ciws, 6, 'k:ciws'); if (this.once('kCiwsFc')) this.say([1.5, '10019'], { lane: 'c' }); }
    } else if (kind === 'sam') { if (all('sam')) this.say(['10023'], { lane: 'c' }); else this.sayOne(KILL.sam, 6, 'k:sam'); }
    else if (kind === 'aagun') { if (all('aagun')) this.say(['10027'], { lane: 'c' }); else this.sayOne(KILL.aagun, 6, 'k:aagun'); }
    if (bp.part === 'core') {      // 第 43.35 版：震盪束產生器（和加速核心合併）
      sim.emit({ type: 'explosion', pos: bp.pos.clone(), size: 6, missile: true, blue: true, anzu: true });      // 第 43.35 版（使用者指定）：巨大的藍白色爆炸
      if (this.countdown !== null || (this.cdSaid !== 0 && !this.cdDone)) sim.emit({ type: 's2cdAbort' } as any);      // 第 44.43 版：倒數中產生器被打掉 → 倒數語音中斷
      this.say('emDown', { force: true }); this.beamStop(); if (this.seq === 'charge' || this.seq === 'fire' || this.seq === 'post') { this.seq = 'vis'; this.seqT = 4; }
      sim.damage(this.hull, C.coreBonusDamage, killer, 'CORE');
      if (this.enginesLeft === 0 && this.hull.alive && this.hull.hp <= 0) sim.destroy(this.hull, killer, 'CORE');
    }
    if (bp.part === 'engine' || bp.part === 'mainEngine') {
      const left = this.enginesLeft;
      if (bp.part === 'mainEngine') { this.say(['10033'], { lane: 'c' }); if (this.once('mainEngFc')) this.say([1, '10034', '10035'], { lane: 'c' }); }
      else if (this.once('eng1')) this.say(['10028', '10029', '10030'], { lane: 'c' });
      else if (left === 0) this.say(['10032'], { lane: 'c' });      // 第 44.78 版（使用者指定）：最後一具（前面已經說過「最後一具」）不說「又一具引擎！」
      else this.sayOne(KILL.engine, 6, 'k:engine');
      if (left === 1 && this.once('lastEng')) this.say('lastEng', { ok: () => this.enginesLeft === 1 });      // 第 44.78 版：輪到它時已經剩 0 具就不說「最後一具」
      if (left === 0 && !this.core.alive && this.hull.alive && this.hull.hp <= 0) sim.destroy(this.hull, killer, 'ENGINE');
    }
    if (bp === this.hull) this.onBossDown();
  }
  onDamage(target: Aircraft, _source: Aircraft | null) {
    if ((target as any).bossPart) { /* 階段由 updateBoss 依 HP 判斷 */ }
  }
  /** 本體 HP 歸零但還有引擎：不擊毀（繼續飛、武器繼續運作） */
  vetoDestroy(target: Aircraft): boolean {
    if (target !== this.hull) return false;
    if (this.enginesLeft <= 0 && !this.core.alive) return false;      // 第 43.35 版（使用者指定）：副引擎、主引擎、加速核心都破壞，而且本體 HP 0，才算擊墜
    if (!this.hpZero) { this.hpZero = true; this.say(['10118', '10119']); this.say(['10120', '10121'], { ok: () => this.enginesLeft > 0 }); }      // 第 44.78 版：「引擎還在推」「主引擎在機尾中央」輪到時引擎已全毀就不說
    return true;
  }
  onResult(r: 'victory' | 'defeat', _reason: string) { if (r !== 'victory' || this.music !== 12) this.setMusic(1);      // 第 44.32 版：擊墜曲已經在播就不換；失敗等其他結尾【提案】非戰鬥曲
    this.beamStop(); this.lasers.length = 0; for (const p of this.parts) (p as any).beamRef = null; this.countdown = null; this.jam.on = false; this.ghosts.length = 0; }      // 第 42.7 版：任務結束時停掉震盪束（畫面開始淡出）、清掉假飛彈

  // ------------------------------------------------------------------ 無人機
  private spawnUavs(n: number, from: THREE.Vector3, headingDeg: number, wave: number, disperse = false) {
    const sim = this.sim;
    for (let i = 0; i < n; i++) {
      const lo = { ...newEnemyUnit(), slot: 'uav' + wave + '_' + this.uavs.length, callsign: 'UAV', std: 'MSL', sp1: null, sp2: null, aiStyle: 'aggressive', tgt: false, difficulty: Math.max(1, Math.min(4, Math.round(C.uav.skill))) as any };
      const ac = new Aircraft(UAV_DEF, 'enemy', lo);
      ac.wave = wave; ac.tgt = false;
      ac.ai = new AIController(ac, sim, i);
      ac.ai.accFix = rnd(C.uav.acc[0], C.uav.acc[1]); ac.ai.applyGroup();      // 第 42.13 版（使用者指定）：每架命中率 0.35～0.5 隨機；攻擊欲望在 AI 群組「第二關 UAV」（0.8）
      const col = (i % 5) - 2, row = Math.floor(i / 5);
      const lateral = n === 1 ? 0 : 2 * i / (n - 1) - 1;
      const heading = headingDeg * DEG;
      const fanHeading = headingDeg + lateral * 80 + rnd(-3, 3);
      const x = disperse ? from.x + Math.cos(heading) * lateral * 250 : from.x + col * 60 + rnd(-15, 15);
      const z = disperse ? from.z + Math.sin(heading) * lateral * 250 : from.z + row * 90 + rnd(-15, 15);
      const drop = disperse ? (i % 3) * 38 : row * 40;
      sim.place(ac, x, from.y - drop, z, disperse ? fanHeading : headingDeg + rnd(-25, 25));
      ac.state.speed = UAV_DEF.cruiseSpeed;
      if (disperse) {
        const exit = ac.state.fwd.clone().setY(-0.10 - (i % 3) * 0.045).normalize();
        ac.state.vel.copy(exit).multiplyScalar(ac.state.speed);
        ac.ai.launchDeparture = { direction: exit, until: sim.time + 2.4 };
      } else {
        ac.state.vel.copy(ac.state.fwd).multiplyScalar(ac.state.speed);
      }
      ac.spawned = true;
      sim.aircraft.push(ac); sim.totalEnemies++;
      this.uavs.push({ ac, batch: wave });
      sim.emit({ type: 'spawn', aircraft: ac });
    }
  }
  private releaseUavs(n: number, doomOld = true) {
    const head = (Math.atan2(this.vel.x, -this.vel.z) / DEG + 360) % 360;
    this.batch++;
    // 第 44.00 版（使用者指定）：放出新一批時，舊的那批（還活著的）啟動 20 秒自毀倒數（見 updateUavDoom）
    if (this.stage === 'boss' && doomOld) for (const u of this.uavs) if (u.ac.alive && u.doomAt === undefined && u.batch !== 100 + this.batch) {
      u.doomAt = this.sim.time + 20;
      // 第 44.02 版（使用者指定）：自毀階段的 UAV 轉彎性能 150%、速度 150%（極速、巡航、推力一起放大，幾秒內加速上去）
      const d = u.ac.def, k = 1.5;
      u.ac.def = { ...d, maxSpeed: d.maxSpeed * k, maxSpeedSL: d.maxSpeedSL && d.maxSpeedSL * k, milSpeed: d.milSpeed && d.milSpeed * k, milSpeedSL: d.milSpeedSL && d.milSpeedSL * k, cruiseSpeed: d.cruiseSpeed * k, acceleration: d.acceleration * k, afterburnerThrust: d.afterburnerThrust * k * k,
        pitchRate: d.pitchRate * k, rollRate: d.rollRate * k, yawRate: d.yawRate * k, maxG: d.maxG * k };
    }
    this.spawnUavs(n, _w.copy(this.pos).add(_v.set(0, -45, 0)).clone(), head, 100 + this.batch, true);
    return 100 + this.batch;
  }
  /**
   * 第 44.00 版（使用者指定）：舊一批 UAV 的自毀倒數（20 秒）：
   *   - 期間全速衝向最近的玩家或僚機（每秒重新挑最近的）
   *   - 近接引信和 SAAM 相同：100 ft 內、離目標最近的那一刻引爆；傷害和 SAAM 相同（直接撞上 46；擦過 50% → 100 ft 10%），對玩家照難度的倍率
   *   - 20 秒到了還沒撞上：原地引爆一個和 MPBM 一樣的爆炸（半徑 600 ft，爆心 80 → 邊緣 30，打所有我方飛機）
   */
  private updateUavDoom() {
    const sim = this.sim, t = sim.time, S = WEAPONS.SAAM, MP = WEAPONS.MPBM;
    for (const u of this.uavs) {
      if (u.doomAt === undefined || !u.ac.alive) continue;
      const ac = u.ac, ai = ac.ai;
      if (t >= u.doomAt) {      // 時間到：MPBM 級的爆炸
        const R = MP.burstRadius || 182.88, bd = [MP.damage, MP.burstDmg ? MP.burstDmg[1] : MP.damage * 0.4];
        sim.emit({ type: 'explosion', pos: ac.pos.clone(), size: 3, missile: true, mpbm: R, owner: ac });
        for (const a of sim.allies) { if (!a.active || a.slot === 'raven') continue; const d = Math.max(0, ac.pos.distanceTo(a.pos) - a.radius * 0.5); if (d <= R) sim.damage(a, bd[0] + (bd[1] - bd[0]) * Math.min(1, d / R), ac, 'UAV', 'burst'); }
        sim.destroy(ac, null, '自爆'); continue;
      }
      // 挑最近的目標（玩家或僚機）
      if (ai && (!ai.ram || !ai.ram.active || t >= (u.pickT ?? 0))) {
        u.pickT = t + 1;
        let best: Aircraft | null = null, bd2 = Infinity;
        for (const a of sim.allies) { if (!a.active || a.slot === 'raven') continue; const d2 = a.pos.distanceToSquared(ac.pos); if (d2 < bd2) { bd2 = d2; best = a; } }
        // 換目標只在別架明顯比較近（不到現在這架的 70%）時才換，避免一直換來換去、哪架都追不到
        const cur = ai.ram && ai.ram.active ? ai.ram.pos.distanceToSquared(ac.pos) : Infinity;
        if (best && best !== ai.ram && bd2 < cur * 0.49) { u.prevD = undefined; ai.ram = best; ac.target = best; }
        else if (!ai.ram || !ai.ram.active) { u.prevD = undefined; ai.ram = best; ac.target = best; }
      }
      const tg = ai?.ram; if (!tg) continue;
      const d = tg.pos.distanceTo(ac.pos), hitR = S.fuseRadius + tg.radius * 0.5, pr = S.proxRadius || 30.5;
      const closest = u.prevD !== undefined && d > u.prevD;      // 開始遠離 = 剛剛是最接近的那一刻
      if (d <= hitR || (d < pr && closest) || (u.prevD !== undefined && u.prevD < pr && closest)) {
        const dd = Math.min(d, u.prevD ?? d), pd = S.proxDmg || [0.5, 0.1];
        const mul = dd <= hitR ? 1 : pd[0] + (pd[1] - pd[0]) * Math.min(1, Math.max(0, (dd - hitR) / Math.max(1, pr - hitR)));
        sim.emit({ type: 'explosion', pos: ac.pos.clone(), size: 1.15, missile: true });
        sim.damage(tg, S.damage * mul, ac, 'UAV', 'prox');
        sim.destroy(ac, null, '自爆'); continue;
      }
      u.prevD = d;
    }
  }
  private uavAlive(batch?: number) { return this.uavs.filter((u) => u.ac.alive && (batch === undefined || u.batch === batch)); }
  private selfDestruct(batch: number) {
    const sim = this.sim; let any = false;
    for (const u of this.uavAlive(batch)) {
      any = true;
      sim.emit({ type: 'explosion', pos: u.ac.pos.clone(), size: 2.2, missile: true });
      for (const a of sim.allies) if (a.active && a.pos.distanceTo(u.ac.pos) < C.uav.selfDestructR) sim.damage(a, C.uav.selfDestructDmg, null, 'UAV');
      sim.destroy(u.ac, null, '自爆');
    }
    if (any && this.once('sd')) this.say([1, 'sd']);
  }

  // ------------------------------------------------------------------ 搜索
  private addShadow() {
    const P = C.path;
    for (let tries = 0; tries < 30; tries++) {
      const a = rnd(0, 6.28), d = rnd(9000, 22000);
      const cx = this.pos.x + Math.cos(a) * d, cz = this.pos.z + Math.sin(a) * d;
      if (arenaDist(cx, cz) > ARENA_HALF * 0.85) continue;
      if (this.shadows.some((s) => Math.hypot(s.cx - cx, s.cz - cz) < 7000)) continue;
      this.shadows.push({ pos: new THREE.Vector3(cx, P.alt, cz), a: rnd(0, 6.28), cx, cz, r: rnd(1500, 3000), alive: true });
      return;
    }
  }
  /** 漣漪：本體每 6～8 秒一次；影武者晚 0.4～0.6 秒複製。重新同步之後本體自己也隨機延後 0～0.8 秒 */
  private rippleTick(dt: number, _n: number) {
    const t = this.sim.time, S = C.search;
    for (const s of this.shadows) if (s.alive) { s.a += (60 / s.r) * dt; s.pos.set(s.cx + Math.cos(s.a) * s.r, s.pos.y, s.cz + Math.sin(s.a) * s.r); }
    this.ripples = this.ripples.filter((r) => t - r.t < S.rippleLife);
    for (let i = this.pend.length - 1; i >= 0; i--) if (this.pend[i].t <= t) { const p = this.pend[i]; this.ripples.push({ x: p.x, z: p.z, t }); this.pend.splice(i, 1); this.sim.emit({ type: 's2ripple' }); }
    this.rippleNext -= dt;
    if (this.rippleNext > 0) return;
    this.rippleNext = rnd(S.rippleGap[0], S.rippleGap[1]);
    const d0 = this.resync ? rnd(S.resync[0], S.resync[1]) : 0;
    this.pend.push({ x: this.pos.x + rnd(-S.jitter, S.jitter), z: this.pos.z + rnd(-S.jitter, S.jitter), t: t + d0 });
    const live = this.shadows.filter((s) => s.alive);
    for (const s of live) this.pend.push({ x: s.pos.x + rnd(-S.jitter, S.jitter), z: s.pos.z + rnd(-S.jitter, S.jitter), t: t + rnd(S.relay[0], S.relay[1]) });
    if (live.length) this.doubleRipples++;
  }
  /** 第 42.6 版（測試用，出擊設定的「關卡」選「從搜索階段開始」）：跳過開場與兩波護航機，JOKER 1～4 放在 Stingray 附近（水平約 3.5 km、雲頂上方），直接進入搜索 */
  private skipToSearch() {
    const sim = this.sim;
    if (this.anzuScript === 'hold' || this.anzuScript === 'inbound') { this.wd.x = 15800; this.wd.z = -35300; } if (this.anzuScript) { this.anzuScript = ''; this.wd.init = false; }      // 第 43.28 版：測試用的直接開打：ANZU 從地圖裡開始
    this.place(0);      // 第 43.49 版：馬上換到地圖裡的新位置——原本要到下一格才換，玩家和僚機照舊位置（地圖北方 37 km 外）擺放，動畫結束後僚機被邊界拉回場中央
    sim.totalEnemies -= sim.roster.waves.reduce((n, w) => n + w.units.length, 0);      // 護航機不會出現，不要算在剩餘敵機裡
    for (const k of ['m0', 'start', 'ping', 'w1clear', 'w2clear', 'decoy', 'orderHint', 'icpt1', 'fk']) this.f[k] = true;
    const back = _v.set(-this.fwd.x, 0, -this.fwd.z).normalize().clone();
    const right = new THREE.Vector3(-back.z, 0, back.x);
    const c = this.pos.clone().addScaledVector(back, 2500).addScaledVector(right, 2500);
    c.y = C.path.alt + 1500;
    const hd = (Math.atan2(this.pos.x - c.x, -(this.pos.z - c.z)) / DEG + 360) % 360;      // 機頭朝向 Stingray
    const r = new THREE.Vector3(Math.cos(hd * DEG), 0, Math.sin(hd * DEG)), b = new THREE.Vector3(-Math.sin(hd * DEG), 0, Math.cos(hd * DEG));
    const form = [[0, 0, 0], [95, -10, 120], [-95, -10, 120], [190, -20, 240]];
    sim.allies.forEach((ac, i) => { const f = form[i] || [0, 0, 300 + i * 120]; sim.place(ac, c.x + r.x * f[0] + b.x * f[2], c.y + f[1], c.z + r.z * f[0] + b.z * f[2], hd); });
    this.startFight();
  }
  /** 第 42.13 版：直接開打——不經過搜索、目視確認、浮上雲頂（機體在開打後自己慢慢升到 Boss 戰高度）；距離倒數從這裡開始 */
  private startFight() {
    this.distKm = -1; this.distStep = C.base.startKm;      // 第 44.63 版（使用者指定的規則）：「直接開打」也等 09077「任務變更：擊落 ANZU」講完才開始倒數（原本這裡就先開始，動畫一結束就在倒數）
    for (const sh of this.shadows) sh.alive = false;
    this.ghosts.length = 0;
    this.startBoss();
    // 第 43.44 版（使用者指定）：直接開打 = 從 ANZU 現身的第一階段開始：五座 CIWS 都在冷卻（ANZU 照「五座都在冷卻才現身」的規則保持現身），
    //   各自在登場動畫結束後 20～30 秒陸續恢復；第一座恢復時照原本的規則重新進入迷彩
    const t = this.sim.time + ANZU_CINE_SEC;
    for (const p of this.parts) if (p.part === 'ciws' && p.alive) p.icd = t + rnd(20, 30);
  }
  private updateDistance(dt: number) {
    if (this.distKm < 0) return;
    this.distKm = Math.max(0, this.distKm - (C.speed * dt) / 1000);      // 以巡航速度（1,000 km/h）倒數；起始 500 km
    // 第 43.12 版（v10 第 10-8 節）：「距離射擊位置」只在 400／300／200／100／50／40／30／20／10／5 km 播報
    // 第 44.78 版（使用者指定）：動畫中先等動畫結束才說；開口前再檢查距離——已經過了下一個播報點就作廢（由下一句接手）
    for (let i = 0; i < DIST_CALL.length; i++) { const [km, ids] = DIST_CALL[i]; if (this.distKm <= km && this.distStep > km) { this.distStep = km; const lo = i + 1 < DIST_CALL.length ? DIST_CALL[i + 1][0] : 0; this.say([() => !this.sim.cine, ...ids], { pr: 2, lane: 'c', ok: () => this.distKm <= km + 1 && this.distKm > lo && !this.sim.result }); break; } }
    if (this.distKm <= 0 && !this.f.dist0) { this.f.dist0 = true; this.sim.emit({ type: 'scene', ids: [M('10134')], pr: 0, force: true, clear: true }); this.sim.endMission('defeat', 'ANZU 抵達射擊位置'); }
  }
  private updateJam(dt: number) {
    const t = this.sim.time, J = this.jam, S = C.search;
    if (J.on && t >= J.until) J.on = false;
    if (t < this.jamBlockedUntil || this.repairing) { J.on = false; this.ghosts.length = 0; return; }      // 第 44.43 版：40% 修復期間也不干擾      // 充能與發射期間不干擾（第四階段的其餘時間照樣干擾）
    J.next -= dt;
    if (!J.on && J.next <= 0) {
      J.on = true; J.until = t + S.jamSec; J.next = rnd(S.jamGap[0], S.jamGap[1]); J.count++;
      this.sim.emit({ type: 's2jam', sec: S.jamSec });
    }
    // 假飛彈：朝玩家飛（會追），干擾結束或進颱風眼就消失
    const pl = this.sim.player;
    if (!pl.alive || this.sim.time > (this.t0.ghostEnd ?? 0)) this.ghosts.length = 0;      // 第 43.12 版：假飛彈只在劇情安排的時候出現（第 7 場景的八枚、第 10-9 節的假警報），約 6～7 秒後消失
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      const g = this.ghosts[i], sp = g.vel.length();
      _w.subVectors(pl.pos, g.pos).normalize().multiplyScalar(sp);
      g.vel.lerp(_w, Math.min(1, dt * 1.5)).setLength(sp);
      g.pos.addScaledVector(g.vel, dt);
      if (g.pos.distanceTo(pl.pos) < 150) this.ghosts.splice(i, 1);
    }
  }
  /** 近距離分析的進度（0～1，HUD 的進度弧） */
  get confirmK() { return this.analyzing ? Math.min(1, this.analyzeT / ANALYZE_SEC) : 0; }
  private updateIntercept(dt: number) {
    const sim = this.sim, t = sim.time, K = C.ciws;
    const fighting = this.stage === 'boss' && !this.sinking;
    const searching = this.stage === 'search' || this.stage === 'reveal';
    if (!fighting && !searching) return;
    const cs = this.alive('ciws');
    const low = this.pos.y - 10 * 0.3048;      // 第 42.7 版：比本體低 10 ft 以上的目標，CIWS 打不到（全部在機背）
    // 第 42.7 版（使用者指定）：五座不會同時開火——每次開火後隔 1～2 秒（隨機）才輪到下一座；
    //   上一座已經打中（飛彈被擊落）就不會再有人打它；沒打中的話，下一座（還沒對它開過火的）才補射。冷卻 30 秒照舊，所以省下來的那一座留給下一次防禦。
    for (const m of sim.missiles) {
      const M = m as any;
      if (!m.alive || m.owner.faction !== 'ally' || M.s2D0 !== undefined) continue;
      if (m.owner.isPlayer && this.sub === 'probe') this.playerFired = true;      // 第 43.12 版：攔截資料滿 10 次後，僚機跟著玩家一起打
      let d0 = 1e9; for (const p of this.parts) { const d = p.pos.distanceTo(m.pos); if (d < d0) d0 = d; } M.s2D0 = d0;      // 發射時離 Stingray 多遠（量到最近的部件）
    }
    let missileThreat = false;
    // 第 43.35 版（使用者指定）：照準（分析）之前的搜索階段，玩家的攻擊 ANZU 完全沒有反應——雷射只攔劇情安排的試射
    const scriptOnly = searching && this.sub !== 'probe';
    if (t >= this.ciwsNext) {
      let pm: Missile | null = null, by: BossPart | null = null, bd = K.range;
      for (const m of sim.missiles) {
        const M = m as any;
        if (!m.alive || m.owner.faction !== 'ally' || m.pos.y < low) continue;
        if (scriptOnly && !M.s2Script) continue;
        if (m.flown < 250 * 0.3048) continue;      // 第 43.74 版（使用者指定）：飛彈離開發射者（玩家或僚機）至少 250 ft 後才會被 CIWS 攔截
        for (const c of cs) {
          const d = c.pos.distanceTo(m.pos);
          if (d >= K.range) continue;
          missileThreat = true;
          if ((c.icd > t && c.laserT <= 0) || M.s2By?.includes(c)) continue;
          // 第 43.35 版（使用者指定）：飛彈進到 3,000 ft 內，每一座各擲一次 95%（劇情的試射一定攔）；開火就 100% 命中
          const rolls: Map<BossPart, boolean> = (M.s2Roll ||= new Map());
          if (!rolls.has(c)) rolls.set(c, !!M.s2Script || Math.random() < K.engage);
          if (!rolls.get(c)) continue;
          if (d < bd) { bd = d; by = c; pm = m; }
        }
      }
      if (pm && by) {
        const m = pm, M = m as any;
        (M.s2By ||= []).push(by);
        // An aircraft engagement gives way to missile interception.
        if (by.laserT > 0) {
          by.laserT = 0;
          by.laserTarget = null;
          if (by.beamRef) by.beamRef.until = t;
          by.gunCd = K.laserGap;
        }
        by.icd = t + K.cooldown;      // 開火就進冷卻，不管有沒有打中
        this.onIntercept(by);      // 第 43.12 版：攔截資料（v10 第 7～9 場景）
        this.ciwsNext = t + rnd(K.stagger[0], K.stagger[1]);
        sim.emit({ type: 's2laser', pos: by.pos.clone() });
        const hit = true;      // 第 43.35 版（使用者指定）：開火就命中（原本依發射距離查擊落率表）
        _v.copy(m.pos); if (!hit) _v.add(_w.set(rnd(-12, 12), rnd(-12, 12), rnd(-12, 12)));
        _v.sub(by.pos).normalize().multiplyScalar(K.beamLen);      // 第 42.7 版：光束穿過目標，一直延伸到長度極限（約 30,000 ft）
        this.lasers.push({ s: by.pos.clone(), e: by.pos.clone().add(_v), until: t + K.laserSec, hit, from: by, off: _v.clone() });
        if (hit) {
          m.alive = false; if (m.outcome === 'flying') m.outcome = 'miss';
          if (fighting) { const L = this.icptOf.get(m.owner) || []; L.push(t); this.icptOf.set(m.owner, L); }      // 第 43.43 版：誰的飛彈被攔（AI 看這個決定要不要先拆 CIWS）
          sim.emit({ type: 'explosion', pos: m.pos.clone(), size: 0.7, missile: true });
        }
        if (fighting && this.decloaks >= 1 && hit && this.once('icptV')) this.say('icpt1');      // 現身後第一次攔截我方飛彈
      }
    }
    // 第 42.7 版：所有持續中的光束（攔飛彈的、照射戰機沒瞄準的）都穿透到長度極限——途中碰到的我方飛機都會被燒到
    for (const L of this.lasers) {
      if (!fighting) break;      // 第 43.35 版：魔王戰之前 ANZU 不會傷到任何人
      if (L.until <= t || (L as any).track) continue;
      _u.subVectors(L.e, L.s); const len = _u.length(); if (len < 1) continue; _u.multiplyScalar(1 / len);
      for (const o of sim.allies) {
        if (!o.active) continue;
        _w.subVectors(o.pos, L.s); const al = _w.dot(_u);
        if (al < 0 || al > len) continue;
        if (_w.addScaledVector(_u, -al).lengthSq() < 36) { this.bossHit = true; sim.damage(o, K.laserDps * dt, L.from || null, 'TLS'); this.bossHit = false; }
      }
    }
    if (!fighting) return;
    // 第 42.11 版：拿掉「隱形時不照射戰機」——那是我自己加的規則（劇本沒有），讓玩家幾乎感受不到 CIWS 的威脅
    // 照射 2,000 ft 內的戰機
    for (const c of cs) {
      if (c.laserT > 0) {
        c.laserT -= dt;
        const a = c.laserTarget;
        if (!a || !a.active || a.pos.distanceTo(c.pos) > K.reach || a.pos.y < this.pos.y - 3.048) { c.laserT = 0; c.gunCd = K.laserGap; continue; }      // 鎖上之後，飛出光束的射程（6,000 ft）才斷
        // 每座只有一道光束：鎖上時建立一次，之後每幀只更新兩端（不重複推入、不每幀配置）
        let L = c.beamRef; if (!L || L.until < t) { L = c.beamRef = { s: new THREE.Vector3(), e: new THREE.Vector3(), until: 0, from: c }; this.lasers.push(L); }
        L.until = t + 0.1; L.s.copy(c.pos); L.hit = c.laserOn; (L as any).track = c.laserOn;
        if (c.laserOn) {
          // 10%：真的照在機體上，跟著目標；第 42.7 版：光束穿過目標延伸到長度極限，後面的我方飛機也會被燒到
          _v.subVectors(a.pos, c.pos).normalize();
          L.e.copy(c.pos).addScaledVector(_v, K.beamLen);
          this.bossHit = true; sim.damage(a, K.laserDps * dt, c, 'TLS'); this.bossHit = false;
          for (const o of sim.allies) {
            if (!o.active || o === a) continue;
            _w.subVectors(o.pos, c.pos); const al = _w.dot(_v);
            if (al < 0 || al > K.beamLen) continue;
            if (_w.addScaledVector(_v, -al).lengthSq() < 36) { this.bossHit = true; sim.damage(o, K.laserDps * dt, c, 'TLS'); this.bossHit = false; }
          }
        } else {
          // 其餘：鎖上的那一刻就把方向定住（瞄在目標旁邊 25～70 m），3 秒內不再跟——直飛會擦身而過，自己轉進光束（6 m 內）就會被燒到。
          // 第 42.7 版：光束一路延伸到長度極限（約 30,000 ft）；傷害由上面「穿透」那段統一處理
          L.e.copy(c.pos).addScaledVector(c.laserOff, K.beamLen);
        }
        if (c.laserT <= 0) c.gunCd = K.laserGap;
        continue;
      }
      c.gunCd -= dt;
      if (missileThreat || c.gunCd > 0 || c.icd > t || t < this.ciwsNext) continue;      // 和攔飛彈共用 30 秒冷卻；也和攔飛彈共用「每次開火隔 1～2 秒」
      // 第 43.35 版（使用者指定）：3,000 ft 內的玩家與僚機，每座每秒擲一次 5%；同一架飛機同時只會被一座照射；
      //   光束一半落在目標身邊 200 ft 內、一半落在 200～600 ft（偏離目標的距離），不會追著目標跑
      let best: Aircraft | null = null, bd = K.laserRange;
      for (const a of sim.allies) { if (!a.active || a.pos.y < low || a.slot === 'raven' || this.repairing) continue; const d = a.pos.distanceTo(c.pos); if (d >= bd) continue; if (cs.some((o) => o.laserT > 0 && o.laserTarget === a)) continue; bd = d; best = a; }
      if (!best) { c.gunCd = 0.3; continue; }
      if (Math.random() >= K.laserHit) { c.gunCd = 1; continue; }
      c.laserOn = false;
      const off = (Math.random() < 0.5 ? rnd(0, 200) : rnd(200, 600)) * 0.3048;
      _u.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)); _w.subVectors(best.pos, c.pos).normalize(); _u.addScaledVector(_w, -_u.dot(_w)); if (_u.lengthSq() < 1e-4) _u.set(0, 1, 0);
      c.laserOff.copy(_u.normalize().multiplyScalar(off)).add(best.pos).addScaledVector(best.state.vel, 0.4).sub(c.pos).normalize();
      if (best.isPlayer) this.threat.laser = t + K.laserSec;      // 第 42.11 版：被雷射照射時 HUD 警告＋警報聲
      if (this.once('laser1')) this.say('laser1');
      c.laserTarget = best; c.laserT = K.laserSec; c.icd = t + K.cooldown; this.ciwsNext = t + rnd(K.stagger[0], K.stagger[1]); sim.emit({ type: 's2laser', pos: c.pos.clone() });
    }
  }
  /**
   * 第 42.1 版（使用者指定）：AAM 與 AA GUN 由全機統一排程，不是每一座各打各的。
   *   AAM：每 8～20 秒發射 1～2 枚，隨機挑一座活著的；目標是射程內的玩家或僚機（隨機）。
   *   AA GUN：有我方飛機在任何一門砲的射程內時，每 3～5 秒擲一次骰，50% 掃射 2 秒（挑離目標最近的一門），命中率 20%。
   *   隱形時、沉沒時都不開火。
   */
  private aams: { m: Missile; from: THREE.Vector3 }[] = [];
  /** 第 42.7 版：下一次任何一座 CIWS 可以開火的時間（每次開火後隔 1～2 秒） */
  private ciwsNext = 0;
  private samT = 0; private nextAam = 0; private samRoll = 0; private gunRoll = 0; private gunT = 0; private gunBurst = 0; private gunCd = 0; private gunBy: BossPart | null = null; private gunAt: Aircraft | null = null;
  /** 第 43.83 版：AA GUN 正在掃射誰（給 pilot AI 閃避用）；沒有在掃射 = null */
  get aagunOn(): { gun: BossPart; at: Aircraft } | null { return this.gunBurst > 0 && this.gunBy && this.gunBy.alive && this.gunAt ? { gun: this.gunBy, at: this.gunAt } : null; }
  /** 第 43.83 版：這枚飛彈是不是 ANZU 的 AAM */
  isAam(m: Missile) { return this.aams.some((a) => a.m === m); }
  /** 第 42.12 版：給畫面用——正在掃射的那一座 AA GUN 與目標（砲塔轉向） */
  get gunAim(): { by: BossPart; at: Aircraft } | null { return this.gunBurst > 0 && this.gunBy && this.gunAt ? { by: this.gunBy, at: this.gunAt } : null; }
  /**
   * 第 42.7 版（使用者指定）：每一架 UAV 每 5 秒檢查一次，50% 機率去擋在 Stingray 與玩家之間 10 秒（用身體擋玩家打向 Stingray 的飛彈），
   * 沒在護衛時自由攻擊。只在 Stingray 現形之後（Boss 戰）；擋的位置在「玩家 → 玩家鎖定的部件（沒有就本體）」那條線上，每次護衛隨機取 35～65% 處，加一點左右上下的錯開。
   */
  private updateUavGuard() {
    const sim = this.sim, t = sim.time, pl = sim.player, G = C.uav;
    const on = this.revealed && this.stage !== 'end' && pl.alive && !sim.freeFlight;
    for (const ac of sim.enemies) {
      if (ac.def.id !== 'UAV' || !ac.ai) continue;
      const A = ac as any;
      if (ac.ai.ram) { A.s2Guard = false; ac.ai.guard = null; continue; }      // 第 44.00 版：自毀衝撞中不護衛
      if (!ac.alive || !on) { A.s2Guard = false; ac.ai.guard = null; continue; }
      if (A.s2GuardNext === undefined) A.s2GuardNext = t + rnd(0, G.guardCheck);
      if (A.s2Guard && t >= A.s2GuardUntil) { A.s2Guard = false; A.s2GuardNext = t + G.guardCheck; }
      if (!A.s2Guard && t >= A.s2GuardNext) {
        A.s2GuardNext = t + G.guardCheck;
        if (Math.random() < G.guardChance) { A.s2Guard = true; A.s2GuardUntil = t + G.guardSec; A.s2GuardF = rnd(0.35, 0.65); A.s2GuardOff = new THREE.Vector3(rnd(-80, 80), rnd(-40, 40), rnd(-80, 80)); }
      }
      if (!A.s2Guard) { ac.ai.guard = null; continue; }
      const tg = pl.target && (pl.target as any).bossPart && pl.target.active ? pl.target : this.hull;
      const g = (ac.ai.guard ||= new THREE.Vector3());
      g.copy(pl.pos).lerp(tg.pos, A.s2GuardF ?? 0.5); if (A.s2GuardOff) g.add(A.s2GuardOff); g.addScaledVector(pl.vel, 0.6);
      if (ac.target !== pl) ac.target = pl;
    }
  }
  /** 第 42.97 版：遊戲難度的等級（簡單 0、普通 1、困難 2、ACE 3），AAM／AA GUN 的攻擊欲望與命中率依此加成 */
  private difficultyLevel() { return Math.max(0, Object.values(DIFFICULTIES).indexOf(this.sim.diff)); }
  private updateDefense(dt: number) {
    const sim = this.sim;
    // 飛彈最多飛 20,000 ft：超過就自毀
    for (let i = this.aams.length - 1; i >= 0; i--) {
      const a = this.aams[i];
      if (!a.m.alive) { this.aams.splice(i, 1); continue; }
      if (a.m.pos.distanceToSquared(a.from) > C.aam.flight * C.aam.flight) { a.m.alive = false; if (a.m.outcome === 'flying') a.m.outcome = 'lost'; this.aams.splice(i, 1); }
    }
    if (this.stage !== 'boss' || this.sinking) { this.gunBurst = 0; return; }      // 第 42.11 版：隱形時照樣開火（原本隱形時 AAM／AA GUN 都停火，是我自己加的規則）
    // ---- AAM（第 42.97 版：全機共用冷卻 20 秒；冷卻結束後每秒擲一次攻擊欲望，擲中才由一座發射一枚，然後重新冷卻）
    const lv = this.difficultyLevel();
    this.samT -= dt;
    if (this.samT <= 0) {
      this.samRoll -= dt;
      if (this.samRoll <= 0) {
        this.samRoll = 1;
        const sams = this.alive('sam'), tg = sim.allies.filter((a) => a.active && a.pos.distanceTo(this.pos) < C.aam.range && !this.repairing && firePathClear(this.pos, a, 3));      // 第 44.61 版：路線會撞到山或海的目標不打      // 第 44.43 版：修復中誰都不打（原本只有不打玩家）
        if (sams.length && tg.length && Math.random() < Math.min(1, C.aam.desire + C.aam.desireStep * lv)) {
          const launcher = sams[this.nextAam % sams.length];
          this.nextAam++;
          const target = tg[Math.floor(Math.random() * tg.length)];
          const missile = launchSam(sim, launcher, target);
          launcher.aiAccuracy = Math.min(1, C.aam.accuracy + C.aam.accuracyStep * lv);
          this.aams.push({ m: missile, from: missile.pos.clone() });
          // 第 43.12 版（v10）：第一次發射 AAM（第 44.31 版：假飛彈警報拿掉了，「這次是真的」那段也一起拿掉）
          if (this.once('aam1')) this.say('aam1');
          this.samT = C.aam.cooldown; this.samRoll = 0;
        }
      }
    }
    // ---- AA GUN
    const R = C.aagun.range;
    if (this.gunBurst > 0) {
      const g = this.gunBy, a = this.gunAt;
      this.gunBurst -= dt;
      if (!g || !g.alive || !a || !a.active || this.repairing || a.pos.distanceTo(g.pos) > R * 1.3 || a.pos.y < this.pos.y - 3.048) { this.gunBurst = 0; return; }      // 第 42.13 版：目標飛到本體下方 10 ft 以上就停火（砲座在機背，打不到下方）
      this.gunCd -= dt;
      while (this.gunCd <= 0) {
        this.gunCd += 1 / C.aagun.rof; fireShell(sim, g, a, 0.95);      // 先照「打得中的那條線」開火（含前置量）
        const b = sim.bullets[sim.bullets.length - 1];
        if (b && b.owner === g) {
          (b as any).life = C.aagun.flight / GUN.bulletSpeed;
          if (Math.random() >= Math.min(1, C.aagun.accuracy + C.aagun.accuracyStep * lv)) {
            // 80%：把這一發偏開，讓它在目標的距離上從旁邊 15～45 m 擦過去
            const dist = Math.max(100, a.pos.distanceTo(g.pos)), sp = b.vel.length();
            _u.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)); _w.copy(b.vel).multiplyScalar(1 / sp); _u.addScaledVector(_w, -_u.dot(_w)); if (_u.lengthSq() < 1e-4) _u.set(0, 1, 0);
            b.vel.addScaledVector(_u.normalize(), sp * rnd(15, 45) / dist).setLength(sp);
          }
        }      // 砲彈最多飛 10,000 ft（一般機砲彈只飛 6,000 ft）
      }
      return;
    }
    // ---- AA GUN（第 42.97 版：全機共用冷卻 15 秒；冷卻結束後每秒擲一次攻擊欲望，擲中才由最近的一門掃射，掃射結束後重新冷卻）
    this.gunT -= dt;
    if (this.gunT > 0) return;
    this.gunRoll -= dt;
    if (this.gunRoll > 0) return;
    this.gunRoll = 1;
    const guns = this.alive('aagun'); if (!guns.length) return;
    const near: { a: Aircraft; g: BossPart }[] = [];
    for (const a of sim.allies) {
      if (this.repairing) continue;      // 第 44.43 版：修復中誰都不打
      if (!a.active || a.pos.y < this.pos.y - 3.048) continue;      // 第 42.13 版（使用者指定）：AA GUN 和 CIWS 一樣只打上方（不打比本體低 10 ft 以上的目標）
      let bg: BossPart | null = null, bd = R;
      for (const g of guns) { const d = g.pos.distanceTo(a.pos); if (d < bd) { bd = d; bg = g; } }
      if (bg) near.push({ a, g: bg });
    }
    if (!near.length || Math.random() >= Math.min(1, C.aagun.chance + C.aagun.desireStep * lv)) return;
    const pick = near[Math.floor(Math.random() * near.length)];
    this.gunBy = pick.g; this.gunAt = pick.a; this.gunBurst = C.aagun.burst; this.gunCd = 0;
    if (this.once('aagun1')) this.say('aagun1');      // 第 43.12 版：機背的砲第一次開火
    this.gunT = C.aagun.burst + C.aagun.cooldown; this.gunRoll = 0;      // 冷卻從這次掃射結束後起算
    if (pick.a.isPlayer) this.threat.aa = sim.time + C.aagun.burst;      // 第 42.11 版：被防空砲掃射時 HUD 警告＋警報聲
  }
  private updateShadowHits() {
    const sim = this.sim;
    if (!this.shadows.length) return;
    for (const m of sim.missiles) {
      if (!m.alive || m.owner.faction !== 'ally') continue;
      for (const s of this.shadows) {
        // 影武者看不到也鎖不到：只看水平距離（700 m 內）與大致的高度（上下 2,500 m），朝漣漪的位置盲射就打得到
        if (!s.alive || Math.hypot(m.pos.x - s.pos.x, m.pos.z - s.pos.z) > 700 || Math.abs(m.pos.y - s.pos.y) > 2500) continue;
        s.alive = false; m.alive = false; if (m.outcome === 'flying') m.outcome = 'hit';
        sim.emit({ type: 'explosion', pos: s.pos.clone(), size: 1.2, missile: true });
        sim.say('kill', `${m.owner.name} 擊毀影武者無人機`);
        break;
      }
    }
  }

  // ------------------------------------------------------------------ Boss 戰
  private startBoss() {
    const sim = this.sim;
    this.stage = 'boss'; this.revealed = true; this.phase = 1;
    // 第 43.63 版（使用者指定）：現身之後、火控官說「第一群無人機，發射」（10061）之前，ANZU 的部件與本體選不到、沒有框、打不到
    this.partsLive = false; this.cloakForced = false; this.revealTalkDone = false; this.revealRuns = [];
    for (const p of this.parts) p.spawned = false;
    const first = this.decloaks === 0;
    this.setCloak(false);
    this.seq = 'vis'; this.seqT = rnd(8, 11);
    this.sub = 'probe';
    if (this.distKm < 0 && !first) { this.distKm = C.base.startKm; this.distStep = 1e9; }      // 第一次現身：倒數等 LUGAL 放話、任務變更才開始（missionChange）
    this.t0.boss = sim.time;
    if (first) this.startCine();
    if (first) this.refillPlayer();      // 第 44.43 版（使用者指定）：ANZU 第一次現身 → 玩家所有彈藥補滿
    this.setMusic(11);      // 第 44.32 版（使用者指定）：現身動畫開始播 Anzu-1，之後和 Anzu-2 交叉淡換循環（也是戰鬥曲）
    this.jam.next = 20;
    void sim;
  }
  /** 第 44.43 版（使用者指定）：ANZU 現身後玩家身上所有彈藥補滿——飛彈、特殊兵裝、機砲、熱焰彈。正在裝填中的掛架照常裝填；機體耐久不變 */
  private refillPlayer() {
    const pl = this.sim.player; if (!pl || !pl.weapons) return;
    for (const s of pl.weapons.slots) s.ammo = s.maxAmmo;
    pl.weapons.gunAmmo = pl.def.gunAmmo;
    pl.flares = pl.def.flareCount;
  }
  // ------------------------------------------------------------------ 第 43.08 版：第一次解除迷彩的登場演出
  /**
   * 第一次解除迷彩：進入動畫模式 15 秒（第 43.29 版；原本 10 秒）（鏡頭繞著機體、畫面左下角 ANZU 徽章）。機身照全新、沒受傷的樣子畫（pristine）。
   * 演出開始 3 秒後艦長開始說話（boss_p1 裡艦長的台詞排到最前面）；輪到僚機（Bishop、King、Vesper）時先不講，等演出結束。
   * 演出期間 ANZU 照航線飛，其他一切（攻擊、迷彩循環、距離倒數）都暫停；其他飛機、飛彈由 Sim 暫停（sim.cine）
   */
  pristine = false;
  private cineEnd = -1;
  private startCine() {
    const sim = this.sim, t = sim.time;
    sim.cine = { name: 'anzu', target: [], logo: 'anzu', title: 'ANZU', t0: t, hold: ['J2', 'J3', 'J4'], sub: ['差納利斯王國　戰略打擊平台　安祖巨鳥', 'KINGDOM OF CHANARIS ・ STEALTH INTERCONTINENTAL STRIKE PLATFORM ・ SISP-01'] };      // 名稱下的兩行：【提案】
    // 第 43.51 版（使用者指定）：ANZU 現身演出（含直接開打）開始時，玩家搬到 ANZU 正後方 30,000 ft、同高度、機頭和 ANZU 同方向；
    //   僚機在玩家身邊排好隊形。演出結束後不再搬動任何人，直接從這個位置開打
    // 第 43.53 版（使用者指定）：演出開始時先把 ANZU 搬到地圖正中央（航向不變），再擺玩家與僚機
    this.anzuScript = ''; this.wd.x = 0; this.wd.z = 0; this.place(0);
    {
      const pl = sim.player;
      if (pl.alive) {
        const fx = this.fwd.x, fz = this.fwd.z, fl = Math.hypot(fx, fz) || 1, back = 70000 * 0.3048;      // 第 43.62 版（使用者指定）：70,000 ft（原本 30,000）
        const lim = ARENA_HALF - 3000;
        // 演出期間其他人都暫停、ANZU 照常飛 15 秒：以 ANZU 演出結束時的位置為準，結束那一刻剛好在它後方 30,000 ft
        const ex = this.pos.x + this.vel.x * ANZU_CINE_SEC, ez = this.pos.z + this.vel.z * ANZU_CINE_SEC;
        const x = ex - (fx / fl) * back, z = ez - (fz / fl) * back; void lim;      // 第 43.52 版（使用者指定）：不限制在邊界內
        const head = (Math.atan2(fx, -fz) / DEG + 360) % 360;
        sim.place(pl, x, this.pos.y, z, head);
        pl.prevVel.copy(pl.state.vel); pl.state.pitchRate = pl.state.rollRate = pl.state.yawRate = 0; pl.state.stalled = false;
        for (const m of sim.missiles) if (m.target === pl) m.alive = false;
      }
    }
    sim.formUpWingmen();
    this.cineEnd = t + ANZU_CINE_SEC; this.pristine = true;      // 第 43.29 版（使用者指定）：15 秒
    // 第 43.12 版（v10 第 9-4 節）：Spoiler「雷達上有東西了」→ 3 秒時 LUGAL 在公開頻道開口；之後輪到僚機就等演出結束，再照劇本接下去
    this.runs.length = 0;
    sim.emit({ type: 'scene', ids: [], pr: 0, clear: true, cut: true });
    sim.emit({ type: 'scene', ids: [M('09032')], pr: 0, delay: 0.5, force: true });
    sim.emit({ type: 'scene', ids: [M('09061'), ...V.revealAfter.map((x) => M(String(x)))], pr: 0, delay: 3, force: true, names: { [M('09061')]: 'LUGAL ・公開頻道', [M('09063')]: 'LUGAL ・公開頻道', [M('09066')]: 'LUGAL ・公開頻道', [M('09076')]: 'LUGAL ・公開頻道' }, done: () => this.missionChange() });      // 第 43.63 版：09039 講完 → 10001（迷彩啟動）→ 10060、10061（放出無人機、開打）
    void radioLinesJson;
  }
  /** 第 43.09 版（除錯面板）：直接看 ANZU 登場演出（從「戰鬥 I」開始，當作第一次解除迷彩） */
  debugAnzuCut() {
    if (this.sim.result) return false;
    if (this.sim.cine) { this.sim.cine = null; this.pristine = false; }
    this.decloaks = 0;
    this.debugStage(1);
    return !!this.sim.cine;
  }
  private updateCine() {
    const sim = this.sim;
    if (!sim.cine || sim.cine.name !== 'anzu') return false;
    if (sim.time >= this.cineEnd || sim.result || !sim.player.alive) { sim.cine = null; this.pristine = false; return false; }
    return true;
  }
  private setCloak(on: boolean) {
    if (this.cloaked === on) return;
    this.cloaked = on;
    this.sim.emit({ type: 's2cloak', on, pos: this.pos.clone() });
    if (!on) this.decloaks++;
  }
  /** 第 43.63 版：部件能不能被選、被打（火控官說 10061 之後） */
  partsLive = false;
  private cloakForced = false;
  /** 09039 講完：火控官「迷彩啟動」（10001 開口時強制恢復五座 CIWS、進入迷彩）→ 艦長「放出無人機」→ 火控官「第一群無人機，發射」（開口時開打） */
  private revealTalkDone = false;
  private revealRuns: (Run | null)[] = [];
  /** 第 44.31 版（使用者指定）：LUGAL 放話要直攻東岸基地 → 任務目標變更「擊落 ANZU」、開始距離倒數 → 之後照原本的開打流程 */
  private missionChange() {
    // 第 44.51 版（使用者指定）：空管說完 09077「……任務變更：擊落 ANZU」之後，距離倒數才開始（介面這時才出現）
    const [mc0, ...mcRest] = V.missionChg;
    this.say([() => { this.objective('DESTROY ANZU', '擊落 ANZU'); return true; }, mc0, () => { if (this.distKm < 0) { this.distKm = C.base.startKm; this.distStep = 1e9; } return true; }, ...mcRest], { onEnd: () => this.afterReveal() });
  }
  private afterReveal() {
    this.revealTalkDone = true;
    const r1 = this.say([...V.firstCloak], { onStart: () => this.forceCloak(), onEnd: () => {
      const r2 = this.say(['10060']);
      const r3 = this.say(['10061', 1, () => { this.goLive(); return true; }, '10062A', '10063', '10064']);      // 第 43.75 版（使用者指定）：10061「第一群無人機，發射」講完，隔 1 秒才放出無人機、展開血條（部件可選取也一起）
      this.revealRuns = [r2, r3];
    } });
    this.revealRuns = [r1];
  }
  /** 火控官「迷彩啟動」：五座 CIWS 不管還剩幾秒冷卻，全部強制恢復，進入迷彩 */
  private forceCloak() {
    if (this.cloakForced || this.stage !== 'boss' || this.phase >= 4) return;
    this.cloakForced = true; this.f.cloak1 = true;
    const t = this.sim.time;
    for (const p of this.parts) if (p.part === 'ciws' && p.alive) p.icd = t;
    if (!this.allCiwsDead()) { this.setCloak(true); this.seq = 'hid'; this.seqT = 0; }
  }
  /** 火控官「第一群無人機，發射」：放出無人機、血條出現、部件可以被選取與攻擊 */
  private goLive() {
    if (this.partsLive) return;
    this.partsLive = true;
    const t = this.sim.time;
    for (const p of this.parts) if (p.part !== 'emitter' && p.alive) p.spawned = true;
    if (this.barT < 0) this.barT = t;
    this.dmgOK = true;
    if (this.once('p1uav')) this.releaseUavs(C.uav.phase1);
  }
  private updateBoss(dt: number) {
    const sim = this.sim, t = sim.time;
    if (this.sinking) return;
    this.updateDistance(dt);
    this.updateJam(dt);
    if (this.cloaked) { this.resync = true; this.rippleTick(dt, 0); } else { this.ripples.length = 0; this.pend.length = 0; }
    if (this.p3RestoreAt >= 0 && t >= this.p3RestoreAt) { this.p3RestoreAt = -1; this.p3Restore(); }
    if (this.p3UavAt >= 0 && t >= this.p3UavAt) { this.p3UavAt = -1; this.releaseUavs(C.uav.phase3); this.sim.emit({ type: 'scene', ids: [M('10108') + '#3-3'], pr: 0, force: true, jump: true } as any); }      // 第 44.47 版（使用者指定）：10108 的第 3 段錄音（AWACS_M2-10108_3「無人機大量發射！」）等無人機真的放出來才講；前兩段在動畫裡講
    // 第 43.67 版（使用者指定）：開打只照劇本條件（10001 開口 → 迷彩、10061 開口 → 開打），不再有自己加的時間保險
    // ---- 階段（第 43.35 版，使用者指定）：80% 第二階段、40% 第三階段、20% 第四階段
    const hf = this.hpFrac;
    if (this.dmgOK) {
      if (this.phase < 2 && hf <= C.phaseHp[1]) this.enterP2();
      if (this.phase < 3 && hf <= C.phaseHp[2]) this.enterP3();
      if (this.phase < 4 && hf <= C.phaseHp[3]) this.enterP4();
    }
    // 第二階段：一開始 10 架，30 秒後還在第二階段再 10 架，再 30 秒再 10 架（共三批）
    if (this.phase === 2 && this.uavWave < C.uav.waves.length && t >= (this.t0.uavNext ?? 1e9)) {
      this.releaseUavs(C.uav.waves[this.uavWave]); this.uavWave++; this.t0.uavNext = t + C.uav.waveGap;
      if (this.uavWave === 2) this.say('uav3', { lane: 'phase' });
    }
    this.updatePinned();
    if (this.revealTalkDone && t - (this.t0.boss ?? t) > 60 && this.once('b60')) this.say('b60');      // 第 44.31 版：現身後的對話變長（LUGAL 放話、任務變更），等那段講完才說，不插在中間
    this.updateEstimates();
    this.updateBait();
    this.updateCiwsHelp();
    this.updateBaitHelp();
    // ---- 迷彩／震盪束的循環
    // 第 44.43 版（使用者指定）：40% 修復期間一直現形——當作五座 CIWS 都在冷卻（迷彩自然解除、不會再隱形）；
    //   每一格把冷卻設成「現在起 10 秒」，所以空管下達【擊墜 ANZU】、開放之後 10 秒內五座全部恢復 → 照原本規則重新進入迷彩，要再被觸發冷卻才會現形
    if (this.repairing) for (const p of this.parts) if (p.part === 'ciws' && p.alive) p.icd = Math.max(p.icd, t + 10);
    this.seqT -= dt;
    const B = C.beam;
    switch (this.seq) {
      case 'vis':
        // 第 43.12 版（v10）：每一次現身都要五座雷射同時冷卻；有一座恢復，迷彩就重新啟動（五座全毀後不再隱形）
        if (this.seqT <= 0 && this.phase < 4 && this.cloakForced && this.coolingCount() < 5 && !this.allCiwsDead()) { this.setCloak(true); this.seq = 'hid'; this.seqT = 0; if (this.once('cloak1')) this.say('firstCloak'); }
        else if (this.seqT <= 0 && this.phase >= 2 && (this.allCiwsDead() || this.phase >= 4) && this.emitter.alive) this.roll();      // 第 43.35 版：雷射全毀 = 震盪束連續發射；第四階段不再隱形，等一下再擲
        break;
      case 'hid':
        if (this.partsLive && (this.coolingCount() >= 5 || this.allCiwsDead())) {      // 第 43.63 版（使用者指定）：開打前 CIWS 照常攔截，但不會讓 ANZU 解除迷彩
          this.pushT = t; sim.emit({ type: 's2push', pos: this.pos.clone() });
          this.setCloak(false);
          if (this.decloaks === 4 && this.once('rhythm')) this.say('decloak4');
          if (this.phase >= 2) this.roll(); else { this.seq = 'vis'; this.seqT = 4; }      // 至少現身 4 秒；第二階段起每次現身都擲骰
        }
        break;
      case 'charge': this.updateCharge(dt); break;
      case 'fire': this.updateFire(dt); break;
      case 'post':
        if (this.seqT <= 0) this.roll();      // 第 43.68 版（使用者指定）：不等分析的對話，對話中發射也沒關係
        break;
      default: break;
    }
  }
  /**
   * 第 43.12 版（v10 第 10-3 節）：僚機被 2 架以上敵機或無人機在 3 km 內咬住超過 3 秒 → 被咬的台詞；同一架 40 秒內不重複。
   *   Bishop、Vesper 被咬時 King 去救（King 自己也被咬時請 Ace 幫忙）；Vesper 6 秒內自己甩掉 → 「處理掉了」；King 自己處理
   */
  private pin: Record<string, { t: number; on: number; said: boolean; kingBusy?: boolean; many?: boolean; long?: boolean }> = {};
  private updatePinned() {
    const sim = this.sim, t = sim.time, dt = sim.time - (this.t0.pinTick ?? t); this.t0.pinTick = t;
    // 第 43.89 版（使用者指定）：打 boss 的時候（魔王戰、ANZU 還沒擊毀）僚機不再提被咬、走不開、請 Ace 幫忙這些事——主角這時要專心打 boss。
    //   只是不講話；King 去救被咬的僚機照舊。boss 還沒出現、或已經擊毀，就照原本的規則講
    const quiet = this.stage === 'boss' && !this.sinking;
    const sayP = (ids: string[]) => { if (!quiet) this.say(ids, { lane: 'c' }); };
    const chasers = (w: Aircraft) => sim.enemies.filter((e) => e.active && e.target === w && e.pos.distanceTo(w.pos) < 3000).length;
    for (const k of ['wing1', 'wing2', 'wing3']) {
      const w = this.wing(k); const P = (this.pin[k] ||= { t: -99, on: 0, said: false });
      if (!w) { P.on = 0; continue; }
      const n = chasers(w);
      if (n >= 2) P.on += dt; else {
        if (P.said && P.on > 0) {
          const dur = t - P.t, D = PIN[k];
          if (k === 'wing3' && dur < 6 && D.self && !P.many) sayP(D.self);
          else if (k === 'wing2' && P.long && D.longClear) sayP(D.longClear);
          else if (P.many && D.manyClear) sayP(D.manyClear);
          else if (!P.kingBusy) sayP(D.clear);
        }
        P.on = 0; P.said = false; P.long = false; continue;
      }
      if (!P.said && P.on > 3 && t - P.t > 40) {
        P.said = true; P.t = t; P.many = false; P.kingBusy = false;
        const D = PIN[k], king = this.wing('wing2');
        if (k !== 'wing2' && king && chasers(king) >= 2) { P.kingBusy = true; sayP([k === 'wing1' ? '10058' : '10059']); continue; }
        if (k === 'wing3' && this.stage === 'boss' && n >= 3 && D.many) { P.many = true; sayP(D.many); }
        else sayP(D.on);
        if (k !== 'wing2' && king && !sim.wingOrdered) { const foe = sim.enemies.find((e) => e.active && e.target === w); if (foe && king.ai) { king.target = foe; king.ai.retargetTimer = 6; } }
      }
      if (k === 'wing2' && P.said && !P.long && t - P.t > 10) { P.long = true; const D = PIN[k]; if (D.long) sayP(D.long); }
    }
  }
  /** 第三階段：每次隱形結束擲一次骰——50% 放無人機後再隱形，50% 充能震盪束 */
  /** 第 42.13 版（使用者指定）：無人機還有 3 架以上時，隱形 8～20 秒、現身 3～5 秒（幾乎讓 CIWS 冷卻完），逼玩家先處理無人機 */
  get uavsAlive() { let n = 0; for (const u of this.uavs) if (u.ac.active) n++; return n; }
  private cloakSec(k: 'on' | 'off') {
    const many = this.uavsAlive >= C.cloak.uavN, r = k === 'on' ? (many ? C.cloak.uavOn : C.cloak.on) : (many ? C.cloak.uavOff : C.cloak.off);
    return rnd(r[0], r[1]);
  }
  /**
   * 第 43.35 版（使用者指定）：第二階段起，每次現身後 50% 充能震盪束；發射結束後再擲一次 50% 決定要不要再充能；
   *   沒有充能就回到光學迷彩的規則（有一座雷射恢復就隱形，等下一次五座全部冷卻）。雷射全被打掉 = 100% 連續發射
   */
  private roll() {
    if (this.phase < 2) return;
    if (this.repairing) { this.seq = 'vis'; this.seqT = 1; return; }      // 第 44.43 版：修復期間不擲震盪束（現形等著）
    const B = C.beam;
    if (this.emitter.alive && (this.allCiwsDead() || Math.random() < 0.5)) {
      this.beamStart(B.charge3, B.fire3);
      if (this.once('p3charge')) this.charge1Run = this.say([1, '10070', 'charge1'], { lane: 'phase', pr: 0 });      // 第 44.78 版：10070 移到這裡（充能期間一定不隱形）
    } else { this.seq = 'vis'; this.seqT = this.phase >= 4 ? 4 : 0; }
  }
  private enterP2() {
    const t = this.sim.time;
    this.phase = 2;
    this.say('p3', { lane: 'phase' });
    this.uavWave = 1; this.releaseUavs(C.uav.waves[0]); this.say('uav2', { lane: 'phase' }); this.t0.uavNext = t + C.uav.waveGap;
    if (!this.cloaked && this.seq === 'vis') this.roll();      // 現身中：這次不等下一次現身，直接擲骰
  }
  /** 第三階段（40%）：AA GUN、AAM、CIWS、副引擎、主引擎全部恢復（冒煙、爆炸、損傷都恢復）；放出 20 架 */
  /**
   * 第 43.64 版（使用者指定）：HP 40% → 鎖住（打不到、看得到格子但選不到也鎖不到）；身上的藍光跑完（3.2 秒）全部部件與貼圖恢復；再過 5 秒才開放傷害與鎖定
   *   （取代原本「本體鎖血 10 秒」）
   */
  p3LockUntil = -1;
  private p3RestoreAt = -1;
  get partsLocked() { return this.sim.time < this.p3LockUntil; }
  /** 第 44.63 版（使用者回報：pilot AI 在血條出現前一直對 ANZU 射飛彈）：現在打 ANZU 有沒有用——血條出現（部件上線、可受傷）、不在 40% 修復鎖定中 */
  get attackable() { return this.stage === 'boss' && this.partsLive && this.dmgOK && !this.partsLocked && !this.repairing && !this.sinking; }
  /** 第 44.00 版：40% 的藍白光修復中（10 秒）：不攻擊玩家 */
  /** 第 44.43 版：40% 鎖血到空管下達【擊墜 ANZU】為止：不攻擊、不反擊（任何目標；原本只有不打玩家），也不干擾 */
  get repairing() { return this.phase === 3 && this.sim.time < this.p3LockUntil; }
  /** 第 44.43 版：40% 到部件修復完成之前，ANZU 本體與部件都沒有方框 */
  p3NoBox = false;
  private enterP3() {
    const sim = this.sim, t = sim.time;
    this.phase = 3;
    // 第 44.43 版（使用者指定，取代 44.00 版「40% 立刻藍光 10 秒、修好就開放傷害」）：HP 40% 進入「奈米修復」動畫——
    //   1. 鎖血（本體與部件都不受傷）、沒有方框、選不到；ANZU 不攻擊、不反擊；場上所有 UAV 移除；玩家與僚機暫停（sim.cine）
    //   2. LUGAL「啟動奈米修復」→ 火控官發令（10135、10136、10137）；講完 3 秒後全身奈米修復 10 秒（震盪束集氣的藍光與光點覆蓋全身）
    //   3. 修復結束：所有部件恢復（冒煙停止）
    //   4. 僚機的反應（10138、10108 前兩段、10109、10139；10108 第 3 段「無人機大量發射」等無人機放出來才講）→ 空管下達任務目標【擊墜 ANZU】（10140）→ 講完 2 秒離開動畫
    //   5. 離開動畫：玩家與僚機搬到 ANZU 正後方 35,000 ft；開放方框、選取、攻擊、傷害，ANZU 開始反擊；再過 3 秒放出這個階段的第一批無人機
    //   整段的鏡頭繞著 ANZU 平順移動（main.ts cineCamera 的 'repair'）
    this.p3LockUntil = Infinity; this.p3NoBox = true; this.reviveFxT = -1; this.p3RestoreAt = -1; this.p3UavAt = -1;
    for (const u of this.uavs) if (u.ac.alive) { u.ac.alive = false; (u.ac as any).removed = true; }      // 不爆炸、不算擊墜，直接移除
    sim.cine = { name: 'repair', target: [], logo: '', title: '', t0: t, hold: [] };
    if (this.cloaked) { this.pushT = t; sim.emit({ type: 's2push', pos: this.pos.clone() }); this.setCloak(false); this.seq = 'vis'; this.seqT = 1; }      // 修復期間一直現形：迷彩中進入時立刻解除
    this.runs = this.runs.filter((x) => x.keep);
    sim.emit({ type: 'scene', ids: [], pr: 0, clear: true, cut: true });      // 排隊中的戰鬥對話清掉（動畫裡只講這一段）
    this.say(['10135', '10136', '10137', 3, () => { const now = this.sim.time; this.reviveFxT = now; this.p3RestoreAt = now + 10; return true; }], { lane: 'phase', pr: 0, keep: true, force: true });
    // 第 44.43 版：鎖血那一刻正在充能的震盪束，不論目標是誰都取消（原本【提案】只取消對玩家的）
    // 第 44.43 版（使用者回報：取消之後倒數面板還留在畫面上）：原本只把充能歸零，倒數沒有清掉（倒數只在充能中更新，之後就停在那個數字）。
    //   改成和其他取消一樣：停掉震盪束（倒數面板、雷達上的光束一起消失），倒數語音中斷、排著的數字清掉
    if (this.seq === 'charge' && !this.beam.firing) {
      if (this.countdown !== null || (this.cdSaid > 0 && !this.cdDone)) sim.emit({ type: 's2cdAbort' } as any);
      this.beamStop(); this.cdSaid = -1; this.cdDone = true;
      this.seq = 'post'; this.seqT = 6; this.beamTarget = null;
    }
    const pl = sim.player; if (pl.target && (pl.target as any).bossPart) { pl.target = null; pl.weapons.locks.length = 0; }
    this.f.lastEng = false;
  }
  /** 第 44.43 版：空管下達【擊墜 ANZU】→ 開放選取、鎖定、受傷，放出第三階段的無人機，25 秒後 LUGAL 的損管台詞 */
  private p3UavAt = -1;
  private p3Open() {
    if (this.phase !== 3 || this.p3LockUntil < 0) return;
    const sim = this.sim, pl = sim.player;
    // 離開動畫：玩家搬到 ANZU 正後方 35,000 ft、同高度、機頭和 ANZU 同方向；僚機在玩家身邊排好隊形
    if (sim.cine && sim.cine.name === 'repair') sim.cine = null;
    if (pl.alive) {
      const fx = this.fwd.x, fz = this.fwd.z, fl = Math.hypot(fx, fz) || 1, back = 35000 * 0.3048;
      sim.place(pl, this.pos.x - (fx / fl) * back, this.pos.y, this.pos.z - (fz / fl) * back, (Math.atan2(fx, -fz) / DEG + 360) % 360);
      pl.prevVel.copy(pl.state.vel); pl.state.pitchRate = pl.state.rollRate = pl.state.yawRate = 0; pl.state.stalled = false;
    }
    for (const m of sim.missiles) if (m.target && m.target.faction === 'ally') m.alive = false;
    sim.formUpWingmen();
    this.p3LockUntil = -1; this.p3NoBox = false;
    this.objective('DESTROY ANZU', '擊墜 ANZU');
    this.p3UavAt = sim.time + 3;      // 再過 3 秒放出這個階段的第一批無人機
    this.say([25, 'p4b'], { lane: 'phase' });
  }
  /** 藍光跑完：防空武器、CIWS、副引擎、主引擎全部恢復（冒煙、燒痕一起恢復） */
  private p3Restore() {
    const sim = this.sim;
    { const mx = this.hull.maxHp || C.hp; this.hull.hp = Math.min(mx, Math.max(0, this.hull.hp) + mx * C.repairHeal); }      // 47.12（導演指定）：奈米修復回復 20% HP，只有這一次（phase 已是 3，再打到 40% 不會再進修復）
    this.say(['10138', '10108#1-2', '10109', '10139', 1, '10140', 2, () => { this.p3Open(); return true; }], { lane: 'phase', pr: 0, keep: true });      // 10140 講完 2 秒離開動畫
    for (const p of this.parts) {
      if (p.part !== 'sam' && p.part !== 'aagun' && p.part !== 'engine' && p.part !== 'mainEngine' && p.part !== 'ciws') continue;      // 第 43.35 版（使用者補充）：CIWS 也恢復
      const dead = !p.alive;
      p.alive = true; p.hp = p.maxHp; p.destroyedAt = -1; p.tumble.set(0, 0, 0); p.blastDrift.set(0, 0, 0);
      if (this.partsLive) p.spawned = true;
      if (p.part === 'ciws') { p.icd = 0; p.laserT = 0; }
      if (dead) sim.emit({ type: 's2revive', part: p });
    }
  }
  /** 第四階段（20%）：震盪束產生器出現（可以打）；放出 20 架 */
  private enterP4() {
    this.phase = 4;
    // 第 43.35 版：解除迷彩（之後不再隱形）【提案】：震盪束照樣每次擲 50%，沒充能就等 4 秒再擲
    this.setCloak(false); this.say('p4', { lane: 'phase', pr: 0 });
    // 第 43.41 版（使用者指定）：最後階段，主引擎、副引擎、本體標成 TGT（第 43.46 版起引擎一開始就是 TGT，這裡保留以防萬一）
    for (const p of this.parts) if (p.part === 'engine' || p.part === 'mainEngine' || p === this.hull) p.tgt = true;
    if (this.seq === 'hid' || this.seq === 'vis') { this.seq = 'vis'; this.seqT = 2; }
    this.releaseUavs(C.uav.phase4, false);      // 第 44.69 版（使用者指定）：第四階段放出最後一批時，前一批（還活著的）不啟動自毀，繼續打
  }
  // ---- 震盪束
  private beamStart(charge: number, fire: number) {
    const sim = this.sim, b = this.beam;
    if (!this.emitter.alive) { this.seq = 'vis'; this.seqT = 4; return; }
    this.seq = 'charge'; b.dur = charge; b.fireDur = fire; b.t = 0; b.charge = 0; b.firing = false; b.dirLocked = false;
    this.cdSaid = 0; this.cdDone = false; this.beamHit.clear();
    // 第 44.71 版（使用者指定）：每一發各擲 50%——A：倒數 1 秒鎖定，打在目標當下的位置；B：倒數 2 秒鎖定，打在目標的前置量位置（照目前速度與方向預測到發射那一刻）
    this.beamLead = Math.random() < 0.5;
    this.beamLockLeft = this.beamLead ? 2 : 1;
    // 目標：玩家優先；玩家不在機首前方的可射範圍時改找在範圍內的僚機
    const cands = [sim.player, ...sim.wingmen].filter((a) => a.active && a.pos.distanceTo(this.pos) < C.beam.aim && !this.repairing);      // 瞄準範圍 60,000 ft 內才打（第 44.43 版：修復中誰都不打）
    if (!cands.length) { this.seq = 'post'; this.seqT = 6; b.charge = 0; return; }
    this.jamBlockedUntil = sim.time + charge + fire + C.beam.jamResume; this.jam.on = false;
    // 第 42.11 版：完全拿掉「機首圓錐」——使用者瀏覽器裡存的參數（cone = 40）會蓋掉程式的預設，42.8 只改預設值還是會朝前方空處射。玩家優先，不在範圍內才打僚機
    this.beamTarget = cands[0] || null;
    // 第 44.78 版（使用者指定）：第一發的瞄準點固定在 Vesper 旁邊 800 m（她不在場或不在瞄準範圍就照一般規則）
    const ves = b.shots === 0 ? sim.wingmen.find((w) => w.slot === 'wing3' && w.active && w.pos.distanceTo(this.pos) < C.beam.aim) : undefined;
    this.beamVesper = !!ves && !this.repairing; if (this.beamVesper) this.beamTarget = ves!;
    this.beamHoldT = 0;
    // 第 44.47 版（使用者指定）：拿掉 43.73 版的偏移（75% 偏開光束邊緣 200 ft）。只有一條規則：鎖定點 = 鎖定那一刻目標的位置
    this.beamOff.set(0, 0, 0);
    this.aimBeam(Math.PI, 1, -60 * DEG, true);      // 第 42.12 版：先對準一次（充能時間比鎖定時間短時，原本會沿用上一發的方向）
    sim.emit({ type: 's2beam', phase: 'charge', dur: charge });
  }
  private aimBeam(maxStep: number, tracking = 1, sweep = 0, scanning = false) {
    const b = this.beam, a = scanning && this.sim.player.active ? this.sim.player : this.beamTarget;
    if (!a || !a.active) return;
    // 瞄準點 = 目標 0.6 秒後會在的位置（前置量）；沒擲中的那 70% 再往旁邊偏開到光束邊緣外 25～120 m
    this.beamAnchor.copy(this.core.pos);
    _v.copy(a.pos).addScaledVector(a.state.vel, C.beam.aimFreeze).sub(this.beamAnchor);
    if (!scanning) _v.add(this.beamOff);
    const distance = _v.length();
    if (distance === 0) return;
    _v.multiplyScalar(1 / distance).applyAxisAngle(_u.set(0, 1, 0), sweep);
    const ang = b.dir.angleTo(_v);
    maxStep = Math.min(maxStep, ang * tracking);
    if (ang <= maxStep) b.dir.copy(_v); else { _u.crossVectors(b.dir, _v).normalize(); b.dir.applyQuaternion(_q.setFromAxisAngle(_u, maxStep)).normalize(); }
    b.aimPoint.copy(this.beamAnchor).addScaledVector(b.dir, distance);
    this.beamLineTo(b.aimPoint, b.origin, b.dir);
  }
  /**
   * 第 43.46 版（使用者指定）：倒數 3 秒起逐漸轉向目標，鎖定那一刻剛好對準「發射那一刻目標會在的位置」（現在位置＋速度 × 剩餘秒數）。
   *   每一格把剩下的角度差，照「這一格 ÷ 到鎖定還剩的時間」的比例轉過去——越接近鎖定轉得越乾脆，鎖定時角度差剛好歸零
   */
  private trackBeam(dt: number, left: number) {
    const b = this.beam, a = this.beamTarget && this.beamTarget.active ? this.beamTarget : this.sim.player.active ? this.sim.player : null;
    if (!a) return;
    this.beamAnchor.copy(this.core.pos);
    this.beamAimPos(a, left, _v).sub(this.beamAnchor);      // 第 44.68 版：A 對準目標現在的位置；B 對準預測位置（前置量）；鎖定那一刻剛好對準
    const distance = _v.length(); if (distance === 0) return;
    _v.multiplyScalar(1 / distance);
    const ang = b.dir.angleTo(_v), remain = left - this.beamLockLeft;
    const step = remain <= dt ? ang : ang * Math.min(1, dt / remain);
    if (step >= ang - 1e-6) b.dir.copy(_v); else { _u.crossVectors(b.dir, _v); if (_u.lengthSq() > 1e-12) { _u.normalize(); b.dir.applyQuaternion(_q.setFromAxisAngle(_u, step)).normalize(); } else b.dir.copy(_v); }
    b.aimPoint.copy(this.beamAnchor).addScaledVector(b.dir, distance);
    this.beamLineTo(b.aimPoint, b.origin, b.dir);
  }
  private updateCharge(dt: number) {
    const sim = this.sim, b = this.beam, B = C.beam;
    b.t += dt;
    // 第 44.78 版（使用者指定）：第一發要等 charge1（第一次充能的分析）講完才發射——講完之前停在倒數 2.5 秒（還在左右掃描），最多等 30 秒
    if (b.shots === 0 && this.talking(this.charge1Run) && b.dur - b.t < 2.5 && this.beamHoldT < 30) { this.beamHoldT += dt; b.t = b.dur - 2.5; }
    b.charge = Math.min(1, b.t / b.dur);
    const left = b.dur - b.t;
    const scanStart = Math.min(10, b.dur);
    const sweepDuration = Math.max(0.25, Math.min(3, scanStart - SWEEP_END));
    const scanAge = Math.max(0, scanStart - left);
    // 第 43.28 版（使用者回報：第一發就有系統警告）：原本這裡不分第幾發都設定倒數 → HUD 的 SHOCK WARNING 面板每一發都出現，
    //   Radio 也在倒數期間擋掉其他台詞（前三發空管分析的對白被壓住）。倒數只在有警告的那幾發才設定（見下面）
    this.countdown = null;
    if (left > SWEEP_END) {      // 第 44.71 版（使用者指定）：左右掃描（雷達上的擺動）到倒數 2 秒才停
      const pass = Math.min(1, scanAge / sweepDuration);
      const halfSector = 60 * DEG;
      const width = halfSector * Math.min(1, (left - SWEEP_END) / Math.max(0.25, scanStart - sweepDuration - SWEEP_END));
      const sweep = pass < 1 ? halfSector * (2 * pass - 1) :
        Math.cos((scanAge - sweepDuration) * 2.1) * width;
      this.aimBeam(Math.PI, 1, sweep, true);
    } else if (left > this.beamLockLeft) this.trackBeam(dt, left);
    else if (!b.dirLocked) {      // 第 44.47 版（使用者指定）：鎖定那一刻，瞄準點 = 目標當下的位置，之後不再改變
      b.dirLocked = true;
      const a = this.beamTarget && this.beamTarget.active ? this.beamTarget : this.sim.player.active ? this.sim.player : null;
      if (a) { this.beamAimPos(a, left, b.aimPoint); this.beamLineTo(b.aimPoint, b.origin, b.dir); }      // 第 44.68 版：A／B 各 50%
    }
    // 第 43.12 版（v10 第 10-5 節）：倒數改成座艙的警告系統（合成女聲）：充能開始「Shock warning!」→ 每過一個整秒報數 → 方向鎖定的那一刻「Incoming!」（數字到這裡停止）。
    //   第三階段第 4 發起、第四階段每一發都播；節奏固定不加快
    if (this.beamWarned) {
      this.countdown = left <= 10 ? Math.max(0, left) : null;
      const warn = (id: string) => this.sim.emit({ type: 'scene', ids: [M(id)], pr: 0, force: true, cut: true });      // 不清掉排隊的台詞：那些等「Incoming」之後再播（Radio 在倒數期間只讓警告系統說話）
      if (this.cdSaid === 0) { this.cdSaid = left > 10.8 ? 11 : 10; warn('10095'); }      // 充能不到 11 秒（第四階段）：「Shock warning」之後從 Nine 開始報
      const locked = left <= this.beamLockLeft;
      if (locked && this.cdSaid > 0) { this.cdSaid = -1; warn('10106'); sim.emit({ type: 's2lockTone' }); }
      this.cdDone = this.cdSaid < 0;
      const nx = Math.ceil(left);
      if (!locked && this.cdSaid > 0 && b.t >= 1.8 && nx <= 10 && nx >= 1 && nx < this.cdSaid) { this.cdSaid = nx; warn(String(10096 + (10 - nx))); }      // 「Shock warning! Shock warning!」約 1.8 秒，說完才開始報數
    }
    if (left <= 0) { this.seq = 'fire'; b.t = 0; b.firing = true; b.shots++; this.countdown = null; this.beamHitAny = false; sim.emit({ type: 's2beam', phase: 'fire', dur: b.fireDur, origin: b.origin.clone(), dir: b.dir.clone() }); }
  }
  /** 第 44.77 版（使用者指定）：震盪束打中玩家扣的耐久比例：依難度，取得警告系統前後不同 */
  beamPlayerDmg() {
    const B: any = C.beam, d = String(this.sim.roster.settings.difficulty || 'normal'), k = d === 'easy' ? 'Easy' : d === 'hard' ? 'Hard' : d === 'ace' ? 'Ace' : 'Normal';
    const v = Number(B[(this.warnGot ? 'hit' : 'hitPre') + k]);
    return isFinite(v) ? v : 0.2;
  }
  private beamHitAny = false;
  private beamTalk: Run | null = null;
  /** 倒數已經喊到「Incoming」（Radio：之後其他台詞可以接著說） */
  cdDone = false;
  private updateFire(dt: number) {
    const sim = this.sim, b = this.beam, B = C.beam;
    b.t += dt;
    // 第 42.2 版：發射中方向不再掃動——波是一條固定的線，沒瞄準的那幾發就是擦身而過（自己飛進去還是會中）
    // 命中：戰機到光束中心線的距離 < 100 ft＋機體半徑
    for (const a of sim.allies) {
      if (!a.active || this.beamHit.has(a.id)) continue;
      _v.subVectors(a.pos, b.origin);
      const along = _v.dot(b.dir);
      if (along < 0 || along > B.range) continue;
      const perp = _w.copy(_v).addScaledVector(b.dir, -along).length();
      if (perp > B.radius + a.radius * 0.5) continue;
      this.beamHit.add(a.id); this.beamHitAny = true;
      sim.emit({ type: 's2beamHit', target: a });
      if (a.isPlayer) { if (!sim.godMode && !sim.cheats.noDamage) { this.blackoutUntil = sim.time + B.blackout; sim.hurtPlayer(this.beamPlayerDmg(), '震盪束', this.hull); } }      // 第 43.68 版（使用者指定）：取得警告之前只扣 10 點
      else { a.hp -= a.maxHp * B.hitWing; a.lastHitTime = sim.time; a.lastHitBy = this.hull; sim.emit({ type: 'damage', target: a, amount: a.maxHp * B.hitWing, source: this.hull, cause: 'BEAM' }); if (a.hp <= 0) sim.destroy(a, this.hull, '震盪束'); }
    }
    if (b.t >= b.fireDur) {
      b.firing = false; b.charge = 0;
      sim.emit({ type: 's2beam', phase: 'end' });
      if (this.phase === 4) { this.p4shots++; if (this.p4shots === 2 && this.once('emHint')) this.say([1, 'emHint']); }
      {
        // 第 43.28 版（使用者：前三發要演出空管在分析）：分析的對話優先說（自己一條、優先度最高），講完才充能下一發
        // 第 44.78 版：「Vesper！」「擦過而已」只在第一發真的瞄準她旁邊時說；「兩次都一樣」要 charge1 真的講完
        if (b.shots === 1) this.beamTalk = this.beamVesper ? this.say([0.5, 'beam1'], { lane: 'beam', pr: 0, ok: () => !!this.wing('wing3') }) : this.say([0.5, '10083', 2, '10084'], { lane: 'beam', pr: 0 });
        else if (b.shots === 2) this.beamTalk = this.say(this.charge1Done ? [0.5, 'beam2'] : [0.5, '10086', '10087'], { lane: 'beam', pr: 0 });
        else if (b.shots === 3) this.beamTalk = this.say([0.5, ...V.beam3], { lane: 'beam', pr: 0, keep: true, force: true, ok: () => this.emitter.alive && !this.sinking && this.stage === 'boss' });      // 第 44.02 版（使用者指定）：這段絕對不略過（不會過期、講話的人不在也照講）；只有產生器先被打爆、或 ANZU 先被擊落才取消      // 第 44.00 版：警告系統在 10090 真的講完時才取得（見 lineHooks；原本台詞被略過或過期也會取得）
        else if (!this.beamHitAny && Math.random() < 0.35 && this.once('bmiss')) this.say([0.8, 'beamMiss']);
        this.seq = 'post'; this.seqT = B.jamResume; this.t0.beamPost = sim.time;
      }
    }
  }
  private beamStop() { const b = this.beam; if (b.firing || b.charge > 0) this.sim.emit({ type: 's2beam', phase: 'end' }); b.firing = false; b.charge = 0; b.dirLocked = false; this.countdown = null; }
  private onBossDown() {
    const sim = this.sim;
    this.crashHeading.copy(this.vel).setY(0);
    if (this.crashHeading.lengthSq() < 1) this.crashHeading.set(0, 0, -1);
    this.crashHeading.normalize();
    this.crashPoint.copy(this.pos).setY(0);
    // 第 45.16 版（使用者：墜機動畫沒有檢查落海位置有沒有島嶼）：原本只沿著機身中線檢查落海點前後幾個點是不是海。
    //   改成檢查整段：墜落的下滑線（從 CRASH_START_FT、10° 下墜角，落海點後方約 4.5 km 起）途中地形都要低於機腹，
    //   落海點與之後的滑行（約 300 m，再多留 1.5 km 給浪花與鏡頭）要全是海面，而且整個翼展寬度（左右各半個翼展＋200 m）都要檢查。
    //   找不到就換航向（原航向、±45°、±90°、±135°、180°）再找
    const fwd0 = this.crashHeading.clone();
    let half = 300;
    for (const h of this.proxies) { _v.subVectors(h.pos, this.pos); const side = Math.abs(_v.x * fwd0.z - _v.z * fwd0.x); half = Math.max(half, side + h.radius); }
    half += 200;
    const H0 = Math.max(60, CRASH_START_FT * 0.3048 - this.crashContactHeight), D = H0 / Math.tan(CRASH_DIVE);
    const siteOK = (x: number, z: number, hx: number, hz: number) => {
      const rx = -hz, rz = hx;
      for (let d = -D - 600; d <= 1800; d += 150) {
        const top = d >= -300 ? 0.5 : (this.crashContactHeight + H0 * Math.min(1, -d / D)) - 120;      // 落海前 300 m 起必須是海；更早的下滑段地形要比機腹低 120 m
        for (const l of [-1, -0.5, 0, 0.5, 1]) {
          const px = x + hx * d + rx * l * half, pz = z + hz * d + rz * l * half;
          if (terrainHeight(px, pz) > top) return false;
        }
      }
      return true;
    };
    const heads = [0, 45, -45, 90, -90, 135, -135, 180];
    search: for (const hd of heads) {
      const c = Math.cos(hd * DEG), sn = Math.sin(hd * DEG), hx = fwd0.x * c - fwd0.z * sn, hz = fwd0.x * sn + fwd0.z * c;
      for (let radius = 0; radius <= 24000; radius += 700) {
        for (let i = 0; i < (radius ? 16 : 1); i++) {
          const angle = i * Math.PI / 8;
          const x = this.pos.x + Math.cos(angle) * radius, z = this.pos.z + Math.sin(angle) * radius;
          if (siteOK(x, z, hx, hz)) { this.crashPoint.set(x, 0, z); this.crashHeading.set(hx, 0, hz).normalize(); break search; }
        }
      }
    }
    this.stage = 'end'; this.sinking = true; this.endT = sim.time; this.beamStop(); this.jam.on = false; this.ghosts.length = 0; this.cloaked = false;
    for (const p of this.parts) if (p !== this.hull) p.spawned = false;
    for (const u of this.uavAlive()) sim.destroy(u.ac, null, '失去控制');
    for (const m of sim.missiles) if (m.owner.faction === 'enemy') { m.alive = false; if (m.outcome === 'flying') m.outcome = 'miss'; }
    this.ripples.length = 0; this.distKm = Math.max(0.1, this.distKm);
    this.runs.length = 0; sim.emit({ type: 'scene', ids: [], pr: 0, clear: true, cut: true, purge: true } as any);      // 第 43.20 版：之前排好的劇情對話全部作廢（含延遲中、force 的）
    // 第 43.29 版：擊毀後等一段時間才播墜機動畫（艦長、火控官的話一定講得完）。第 43.46 版（使用者指定）：等 50 秒（43.43 我誤改成講完就進）
    this.crashStartT = sim.time + 50; this.crashClr = false; this.downADone = false; this.t0.downMusic = sim.time + 5; this.cruiseAt = -1; sim.emit({ type: 'music', cue: 0, hold: true });      // 擊墜：目前的 11／12 照常播，不再安排下一首      // 第 44.32 版（使用者指定）：擊墜 5 秒後開始播 Fall of ANZU
    this.say([10, 'downA'], { pr: 0, force: true, onEnd: () => { this.downADone = true; } });      // 第 44.00 版（使用者指定）：擊落後 10 秒艦長才開始講（原本 0.8 秒）
    sim.emit({ type: 's2down', pos: this.pos.clone() });
  }

  // ------------------------------------------------------------------ 補給
  onResupplyOut() { this.say('supOut', { clear: true }); }
  /** 補給完成：彈藥、機砲、熱焰彈、耐久全滿；回到離開點內側、朝向 Stingray。sp1／sp2 = 新選的特殊兵裝 */
  resupplyDone(sp1: string | null, sp2: string | null) {
    const sim = this.sim, pl = sim.player;
    pl.loadout = { ...pl.loadout, sp1, sp2 };      // 只改這一場（不寫回編成）
    const WS = pl.weapons.constructor as any;
    const inf = pl.weapons.infiniteGun;
    pl.weapons = new WS(pl, pl.loadout); pl.weapons.infiniteGun = inf;
    pl.hp = pl.maxHp; pl.flares = pl.def.flareCount; pl.flareCooldown = 0; pl.target = null;
    const out = pl.pos.clone();
    const lim = ARENA_HALF - 3500;
    const x = Math.max(-lim, Math.min(lim, pl.pos.x)), z = Math.max(-lim, Math.min(lim, pl.pos.z));
    // 第 43.43 版（使用者指定）：從離開的那一邊進場——機頭朝場內、垂直於飛出去的那條邊界（不再轉向 Stingray）
    const ex = Math.abs(pl.pos.x) >= Math.abs(pl.pos.z);
    const ix = ex ? -Math.sign(pl.pos.x || 1) : 0, iz = ex ? 0 : -Math.sign(pl.pos.z || 1);
    const head = (Math.atan2(ix, -iz) / DEG + 360) % 360;
    sim.place(pl, x, Math.max(pl.pos.y, 4500), z, head);
    pl.state.pitchRate = pl.state.rollRate = pl.state.yawRate = 0; pl.state.stalled = false;
    for (const m of sim.missiles) if (m.target === pl) m.alive = false;
    sim.resupply = false; sim.outOfAreaTimer = 0;
    // 第 44.66 版（使用者指定）：補給不花時間——離開前場上所有單位（含 ANZU）的位置原樣保留，回來後從原狀態繼續；ANZU 不前進、距離倒數不扣
    //   （原本算 30 秒：ANZU 前進約 8.3 km、倒數扣 8.3 km、正在充能的震盪束取消）
    console.info(`[resupply] out (${(out.x / 1000).toFixed(1)}, ${(out.z / 1000).toFixed(1)}) km → back (${(pl.pos.x / 1000).toFixed(1)}, ${(pl.pos.z / 1000).toFixed(1)}) km, heading ${head.toFixed(0)}°`);
    this.say([1, ['supInA', 'supInB', 'supInC'][Math.floor(Math.random() * 3)]]);
  }
}
