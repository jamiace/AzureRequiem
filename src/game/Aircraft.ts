import * as THREE from 'three';
import { AircraftDefinition, Faction } from '../data/aircraft';
import { AircraftState, ControlInput, neutralInput } from '../flight/FlightPhysics';
import { WeaponSystem, Missile } from '../combat/WeaponSystem';
import { UnitLoadout } from '../data/roster';
import { clamp } from '../core/math';
import type { AIController } from '../ai/AIController';

let NEXT_ID = 1;
export const resetEntityIds = () => { NEXT_ID = 1; };
export const nextEntityId = () => NEXT_ID++;

/** 戰場上的一架飛機實體：唯一 ID、呼號、機種、陣營、狀態、損傷、彈藥、AI */
export class Aircraft {
  id = nextEntityId();
  callsign: string;
  pilot: string;
  slot: string;
  def: AircraftDefinition;
  faction: Faction;
  isPlayer = false;
  loadout: UnitLoadout;
  state = new AircraftState();
  input: ControlInput = neutralInput();
  hp: number;
  accel = new THREE.Vector3();      // 加速度估計（機砲前置量用）
  prevVel = new THREE.Vector3();
  maxHp: number;      // 實際耐久上限（機體耐久 × AI 群組倍率）
  alive = true;
  spawned = false;
  wave = 1;
  /** 第 41.74 版：被核彈衝擊波打得翻滾的角速度（世界座標，rad/s），由空氣阻尼慢慢消退 */
  blastDrift = new THREE.Vector3();
  tumble = new THREE.Vector3();
  ace = false;
  tgt = false;        // 任務目標：全數擊墜即勝利
  /**
   * 第 41.45 版：匿蹤。stealth = 匿蹤機（機體設定 stealth 或 Tyrant 的座機）；cloakT = 這次「從雷達上消失」還剩幾秒；
   * cloakNext = 下一次判定的倒數；hidden = 對玩家來說框已經消失（消失中而且不在 HUD 中央框裡，由 HUD 每幀更新）；
   * boxA／arrowA = HUD 框與指引箭頭目前的不透明度（淡入淡出用）
   */
  stealth = false; cloakT = 0; cloakNext = 3; hidden = false; boxA = 1; arrowA = 1;
  /** 第 41.45 版：音爆。boomArmed = 速度降到 boomReset 以下後才能再觸發；boomT = 距上次音爆的秒數（音爆傘的淡出用） */
  boomArmed = false; boomT = 99;
  /**
   * 第 41.47 版：電漿匿蹤（Tyrant 解放後）。觸發機率與時機同一般匿蹤，但消失期間：HUD 框一律消失（不論在不在中央框）、
   * 機身泛白金色光（淡入淡出）、受到的傷害減 90%、自己的雷達尋標也受影響——只能用機砲
   */
  plasma = false;
  /** 第 43 版：演出用的特效（引擎凝結尾、翼尖尾跡）持續到這個時間（sim.time）；0 = 沒有 */
  cineFx = 0;
  get plasmaOn() { return this.plasma && this.cloakT > 0; }
  /** 第 42 版：匿蹤狀態由關卡導演直接控制（Stingray 與它的部件、影武者 UAV），不走一般匿蹤機的機率判定 */
  cloakManual = false;
  /** 第 41.55 版：頭目（Boss）＝ Tyrant。HUD、雷達、重播用黃色；其他王牌在 HUD／雷達和一般目標一樣是紅色 */
  get boss() { return this.pilot === 'TYRANT'; }
  aiAccuracy = 1;     // AI 命中率倍率（影響自己發射的飛彈追蹤力）
  aiEvasion = 1;
  /** 掩護命令下的僚機：放熱焰彈時也替這架飛機（玩家）誘開飛彈 */
  coverFor: Aircraft | null = null;      // AI 閃躲倍率（追它的飛彈較難命中）
  weapons: WeaponSystem;
  flares: number;
  flareCooldown = 0;
  ai: AIController | null = null;
  target: Aircraft | null = null;
  // 每幀由玩家控制器或 AI 設定的武器指令
  cmdGun = false;
  cmdFire = false;
  cmdFireHeld = false;      // 發射鍵按住中（戰術雷射用）
  cmdFlare = false;
  /**
   * 玩家的機砲追瞄（第 41.3 版，由 HUD 每一幀更新）：
   *   t = 更新時的模擬時間（太舊就不用）；on = 前置點在追瞄範圍內（準星壓在前置點上，砲彈射向前置點）；
   *   local = 準星的方向（機體座標）：前置點在範圍外、準星貼在中央框邊緣時，砲彈朝這個方向射出
   */
  gunAim = { target: null as Aircraft | null, t: -99, on: false, local: new THREE.Vector3(0, 0, -1) };
  // 威脅資訊（每幀由 Sim 更新）
  incoming: Missile[] = [];
  lockedBy = 0;       // 已完成鎖定我的敵機數
  lockingBy = 0;      // 正在鎖定我的敵機數
  lastHitTime = -99;
  bumpCd = 0;         // 撞擊後的短暫保護時間（避免同一次碰撞連續扣血）
  /** 45.29：這個時間（sim.time）之前不受傷害（隧道撞擊後 3 秒） */
  invulUntil = 0;
  /** 45.41：玩家最近一次在第幾管隧道裡（-1 = 沒有）、當時的 sim.time */
  tunBore = -1;
  tunT = -99;
  lastHitBy: Aircraft | null = null;
  destroyedAt = -1;
  killedBy = '';
  cause = '';
  stats = { kills: 0, gunFired: 0, gunHits: 0, mslFired: 0, mslHits: 0, flaresUsed: 0 };

  constructor(def: AircraftDefinition, faction: Faction, loadout: UnitLoadout) {
    this.def = def; this.faction = faction; this.loadout = loadout;
    this.callsign = loadout.callsign; this.slot = loadout.slot; this.pilot = loadout.pilot || '';
    this.hp = def.maxHP; this.maxHp = def.maxHP;
    this.flares = def.flareCount;
    this.weapons = new WeaponSystem(this, loadout);

    this.ace = !!loadout.ace;
    this.tgt = faction === 'enemy' && loadout.tgt !== false;
  }
  get pos(): THREE.Vector3 { return this.state.pos; }
  get vel(): THREE.Vector3 { return this.state.vel; }
  /** 武器的命中判定用：涵蓋整架飛機的大範圍 */
  get radius() { return this.def.collisionShape.radius * this.def.scale; }
  /** 機體互撞用：只算機身附近（約 3 公尺），不是整個翼展 */
  get bodyRadius() { return this.radius * 0.32; }
  /** DMG：0% 完好、100% 擊墜 */
  get damagePct() { return clamp(Math.round(100 * (1 - this.hp / this.maxHp)), 0, 100); }
  get active() { return this.alive && this.spawned; }
  get label() { return `${this.callsign}${this.pilot ? ' ' + this.pilot : ''} / ${this.def.shortName}`; }
  /** 無線電與 HUD 上顯示的名字：有飛行員名稱就用名稱，否則用呼號 */
  get name() { return this.pilot || this.callsign; }
}
