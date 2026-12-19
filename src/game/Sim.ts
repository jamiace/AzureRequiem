import { addNukeScar, resetNukeScars } from '../world/nukeCrater';
import { PERF } from '../core/Perf';
import { COMMON } from '../data/common';
import * as THREE from 'three';
const _tmpV = new THREE.Vector3();
const _col = new THREE.Vector3();
const _sw = new THREE.Vector3(), _swA = new THREE.Vector3();
import { Aircraft, resetEntityIds } from './Aircraft';
import { AircraftRegistry, Faction, AircraftDefinition } from '../data/aircraft';
import { MissionRoster } from '../data/roster';
import { DIFFICULTIES, DifficultyDef, WingOrder, WINGMAN_STYLES } from '../data/aiProfiles';
import { stepFlight } from '../flight/FlightPhysics';
import { SpecialWeapons } from './SpecialWeapons';
import { Bullet, Flare, Missile, Slug, deployFlares } from '../combat/WeaponSystem';
import { GUN, WEAPONS } from '../data/weapons';
import { segmentSphere, DEG, clamp } from '../core/math';
import { terrainHeight, terrainHeightAt, groundHeight, terrainMap, ARENA_HALF, ARENA_HARD, arenaDist, arenaLimits, setTerrainMap, warmIslandContours } from '../world/terrain';
import { tunnelAt, tunnelCeil, tunnelOnBore } from '../world/tunnel';
import { DESTRUCT, NUKE_BLD } from '../world/destruct';
import { structMaxAlong, structAdd } from '../world/meshCollider';
import { TREE_BURN, BURN_SCORCH, NUKE_TREE } from '../world/treeBurn';
import { AIController } from '../ai/AIController';
import { Director } from './Director';
import { StingrayDirector } from './Stingray';
import { belowStingray } from './s2state';
import { GroundUnit, islandDefenses, ships, updateGround, placeShip } from './Ground';
import { d03Ground } from './D03';
import { HasturDirector } from './D03Mission';
import { M3_CENTER, m3CenterTop } from './m3Geo';
import { BLD_HK } from '../world/bldScale';
import { GROUND } from '../data/ground';
import { insideMushroom, nukeShockR } from './nukeShape';
import { AIR_BLAST, AIR_BLAST_DEFAULT, AIR_TUMBLE_GAIN, GROUND_BLAST, blastImpulse } from '../data/blast';
import { Recorder } from './Recorder';
import { perfRun } from '../world/perfLog';
import { traceSection } from '../debug/FrameTrace';

const _acc = new THREE.Vector3();
const S2_TARGET_RANK: Record<string, number> = { aagun: 0, sam: 1, ciws: 2, engine: 3, mainEngine: 4, core: 5, emitter: 5 };
const _tv = new THREE.Vector3();
export type SimEvent = { type: string; [k: string]: any };
const _bn = new THREE.Vector3(), _bh = new THREE.Vector3(), _br = new THREE.Vector3(), _bt = new THREE.Vector3(), _bq = new THREE.Quaternion();
export interface LogEntry { t: number; text: string; kind: 'kill' | 'loss' | 'radio' | 'warn' | 'info' }

/** 暫停選單的作弊功能（第 41.9 版） */
export interface Cheats {
  noDamage: boolean; noMslCooldown: boolean; infMissiles: boolean; infFlares: boolean; noFlareCooldown: boolean; autoGun: boolean;
  lockMul: number; mslSpeedMul: number; maneuverMul: number; speedMul: number;
  freezeEnemies: boolean; freezeAll: boolean;
  freezePlayer: boolean;      // 第 41.67 版：把玩家的飛機定在原地（位置與姿態都不動），測試畫面用
  /** 自由鏡頭（第 41.10f 版）：遊戲暫停，用空拍機的方式移動鏡頭。模擬本身不讀這個值（由 main 處理） */
  freeCam: boolean;
}
export const defaultCheats = (): Cheats => ({
  noDamage: false, noMslCooldown: false, infMissiles: false, infFlares: false, noFlareCooldown: false, autoGun: false,
  lockMul: 1, mslSpeedMul: 1, maneuverMul: 1, speedMul: 1, freezeEnemies: false, freezeAll: false, freezePlayer: false, freeCam: false,
});

export const WING_ORDER_LABEL: Record<string, string> = { attack: '集中攻擊', cover: '掩護玩家', free: '分散交戰', formation: '保持編隊' };

/**
 * Sim = GameState + MissionDirector：純邏輯的戰場模擬（不依賴 DOM / WebGL，可在 Node 中執行）。
 * 負責實體更新、碰撞、傷害、波次、勝敗。
 */
export class Sim {
  time = 0;
  aircraft: Aircraft[] = [];
  /** 地面與艦艇單位（第 41.6 版）：島上的防空砲與地對空飛彈（敵方）、三艘我方艦艇。不在 aircraft 裡（不跑飛行物理、不算在波次與勝利條件） */
  ground: GroundUnit[] = [];
  /** 自由飛行（第 41.6 版）：只有玩家，沒有僚機、敵機與敵方防空；不會結束 */
  freeFlight = false;
  /**
   * 46.67（導演：「第三關有分兩個：A 是關卡（有劇本關卡，也有自由飛行）、B 是完全沒敵人的版本；A 只要把戰場跟地圖限制在劇本的範圍內，B 則是整個擴展到半個北台灣地圖」）：
   *   作戰區域（脫離判定、雷達 AREA MAP）用大範圍。第三關：B＝地圖預覽（mission D03、d03Mission false，出擊或自由飛行都算）→ 整張地圖 ±194.4 km；
   *   A＝淡水河口保衛戰（D03M，出擊或自由飛行）→ 劇本的範圍（ARENA_HALF ±50 km，脫離 58 km）。第一、二關照舊：自由飛行才是大範圍
   */
  wideArea = false;
  missiles: Missile[] = [];
  bullets: Bullet[] = [];
  /** 電磁砲彈（EML，第 41.9 版） */
  slugs: Slug[] = [];
  flares: Flare[] = [];
  events: SimEvent[] = [];
  log: LogEntry[] = [];
  player: Aircraft;
  roster: MissionRoster;
  /**
   * 方向鍵下達的全隊命令。第 44.43 版（使用者指定）：關卡開始、還沒下達過命令時，自動設成 free（不播音效、僚機不回話）；
   *   wingOrderAuto = 這個 free 是自動設定的（劇情裡「玩家沒下令時僚機去幫忙」之類的判斷照舊當作沒下令，見 wingOrdered）
   */
  wingOrder: WingOrder | null = 'free';
  wingOrderAuto = true;
  /** 玩家真的下達過命令（自動設定的 free 不算） */
  get wingOrdered() { return !!this.wingOrder && !this.wingOrderAuto; }
  wingSpecial = false;                    // 僚機是否可用特殊兵裝（第 44.43 版使用者指定：初始不啟用）
  /** 戰鬥記錄（結算畫面的重播用） */
  rec = new Recorder();
  result: null | 'victory' | 'defeat' = null;
  resultTime = 0;
  resultReason = '';
  wave = 0;                 // 目前已進場到第幾波（0 = 第一波尚未出現）
  totalEnemies = 0;         // 所有波次的敵機總數
  /** 第 44.19 版：26 款原創特殊兵裝的效果 */
  sw = new SpecialWeapons(this);
  lastWaveTime = 0;
  firstWaveDelay = 10;      // 進入戰場後幾秒，第一波敵機才出現（劇情模式為 30 秒）
  /** 劇情導演：波次、戰術、台詞、配樂的統一節拍 */
  story!: Director;
  /** 第 42 版：第二關（雲海巨獸）的導演；其他關卡是 null。HUD、畫面、主程式讀它的狀態 */
  s2: StingrayDirector | null = null;
  /** 第 45.29 版：第三關任務「淡水河口保衛戰」的關卡導演（Hastur）；其他關卡 = null */
  m3: HasturDirector | null = null;
  /** 額外的命中判定球（Stingray 本體沿機身與兩翼排開的球）：算進 hitList，打到的傷害轉給它代表的單位 */
  hitProxies: Aircraft[] = [];
  /** 第 42 版：玩家飛出戰場 → 補給（只有第二關）。主程式看到後顯示補給畫面，選完呼叫 s2.resupplyDone() */
  resupply = false;
  get wave2Spawned() { return this.wave >= 2; }
  outOfAreaTimer = 0;
  godMode = false;
  /** 第 43 版：演出（動畫模式）。不是 null 時鏡頭切到 target 那幾架、戰鬥 HUD 隱藏、玩家的飛機自動改平不能操作（main.ts） */
  private _cine: { name: string; target: Aircraft[]; logo: string; title: string; t0: number; hold?: string[]; sub?: string[] } | null = null;      // hold = 演出中先不說話的角色（等演出結束）
  get cine() { return this._cine; }
  set cine(c) { const start = !!c && c !== this._cine && (!this._cine || this._cine.name !== c.name); this._cine = c; if (start) this.clearForCine(); }
  /**
   * 第 44.52 版（使用者指定：動畫不受任何預期外的東西影響）：進入動畫的那一刻，場上所有剛發射的武器全部拿掉——
   *   飛彈（敵我）、機砲彈、電磁砲彈、熱焰彈、TLS 照射、特殊兵裝的持續效果；主程式收到 cineClear 時同時切掉正在播的武器音效。
   *   拿掉的飛彈不算命中也不算閃過（不觸發劇情、無線電的「飛彈已脫鎖」）
   */
  clearForCine() {
    for (const m of this.missiles) { if (m.alive) { m.alive = false; if ((m as any).outcome === 'flying') (m as any).outcome = 'miss'; (m as any).cineCut = true; } }
    for (const b of this.bullets) b.alive = false;
    for (const b of this.slugs) b.alive = false;
    for (const f of this.flares) f.alive = false;
    for (const ac of this.aircraft) { const L = ac.weapons && (ac.weapons as any).laser; if (L && L.on) { L.on = false; L.power = 0; L.hit = null; L.dmg = 0; L.surf = ''; } if (ac.weapons) (ac.weapons as any).gunFiring = false; }
    try { this.sw.clear(); } catch { /* 略過 */ }
    this.extraBeams.length = 0;
    this.emit({ type: 'cineClear' } as any);
  }
  cheats: Cheats = defaultCheats();
  /** 這架飛機現在是否被凍結（作弊：停止敵機／停止所有物件） */
  frozen(ac: Aircraft) { if (this.cine && !this.cine.target.includes(ac)) return true;
    if (this.s2 && this.s2.crashCameraActive && ac.faction === 'ally') return true;      // 第 44.80 版（使用者指定）：ANZU 墜機動畫期間玩家與僚機停住（和其他演出一樣），動畫結束再接著飛      // 第 43.03 版：演出中只有被拍的那幾架在動，其他飛機（含玩家、僚機）全部暫停
    const c = this.cheats; return c.freezeAll ? !ac.isPlayer : c.freezeEnemies && ac.faction === 'enemy'; }
  private playerBaseDef: AircraftDefinition | null = null;
  /** 套用玩家的機動與速度倍率：玩家用一份放大過的機體資料（其他同機種的飛機不受影響） */
  applyPlayerPerf() {
    const pl = this.player, c = this.cheats;
    if (!this.playerBaseDef) this.playerBaseDef = pl.def;
    const b = this.playerBaseDef, m = c.maneuverMul, v = c.speedMul;
    if (m === 1 && v === 1) { pl.def = b; return; }
    pl.def = { ...b, pitchRate: b.pitchRate * m, rollRate: b.rollRate * m, yawRate: b.yawRate * m, maxSpeed: b.maxSpeed * v, maxSpeedSL: b.maxSpeedSL && b.maxSpeedSL * v, milSpeed: b.milSpeed && b.milSpeed * v, milSpeedSL: b.milSpeedSL && b.milSpeedSL * v, cruiseSpeed: b.cruiseSpeed * v, acceleration: b.acceleration * v, afterburnerThrust: b.afterburnerThrust * v };
  }
  /** 飛彈近炸、機砲命中檢查的對象（每幀更新）：飛機＋地面與艦艇 */
  hitList: Aircraft[] = [];
  diff: DifficultyDef;
  missileCapOnPlayer = 2;
  score = 0;

  constructor(roster: MissionRoster) {
    const T0 = performance.now();
    resetEntityIds();
    this.roster = roster;
    const st = roster.settings;
    const mapId = (st as any).mission === 'D02' ? 'D02' : (st as any).mission === 'D03' ? 'D03' : 'D01';
    perfRun('sim.setTerrainMap', () => setTerrainMap(mapId)); perfRun('sim.warmContours', () => warmIslandContours());      // 第 45.25 版：第三關（淡水・八里）      // 第 43.08 版：第二關用自己的地圖（開闊海域＋零星小島）
    // 45.31：第三關的可破壞建築：每一局全部回到完好；開始倒塌時發出 bldCollapse（畫面：爆炸、塵土、黑煙）
    this.destructOn = mapId === 'D03';
    TREE_BURN.reset();      // 45.82：燒掉的樹每一局恢復
    resetNukeScars();      // 45.97：核爆彈坑、焦土每一局恢復
    if (mapId === 'D03') perfRun('sim.d03struct', () => { structAdd(M3_CENTER.x - 200, M3_CENTER.z - 200, M3_CENTER.x + 200, M3_CENTER.z + 200, groundHeight(M3_CENTER.x, M3_CENTER.z) + 90 * BLD_HK); this.registerCenter(); DESTRUCT.reset(); DESTRUCT.onCollapse = (slot, x, y, z, size) => this.emit({ type: 'bldCollapse', pos: new THREE.Vector3(x, y, z), size, slot, crush: DESTRUCT.crushing } as any); });
    const diff = DIFFICULTIES[st.difficulty] || DIFFICULTIES.normal;
    this.diff = diff;
    this.missileCapOnPlayer = diff.missileCap;
    if ((st as any).mission === 'D02') { this.s2 = new StingrayDirector(this); this.story = this.s2 as unknown as Director; }
    else if ((st as any).mission === 'D03' && (st as any).d03Mission && !(st as any).freeFlight) { this.m3 = perfRun('sim.m3new', () => new HasturDirector(this)); this.story = this.m3 as unknown as Director; }      // 第 45.29 版
    else this.story = perfRun('sim.director', () => new Director(this));
    if (this.story.story) this.firstWaveDelay = this.story.firstWaveAt;      // 劇情模式：任務腳本 waves.firstAt（預設 30 秒）
    const alt = mapId === 'D03' ? 1200 : this.story.startAltitude;      // 第三關：低一點，看得到港口與市區【提案】
    void st;

    // ---- 我方：玩家 + 3 僚機，依編成實際生成對應機種／兵裝／AI ----
    // 第 43.05 版：出擊時就在僚機 AI 的編隊位置上（原本 120～240 m 的鬆散隊形，四號機要追好一陣子才到位，開場動畫裡會看到它落在很後面）
    const formation = [[0, 0, 0], [55, -3, 35], [-55, -3, 35], [110, -6, 70]];
    // 45.96（使用者：所有關卡的自由飛行模式，不要出現任何敵我單位）：自由飛行只有玩家自己一架（不帶僚機、不放地面與艦艇單位）
    const ffOnly = !!(st as any).freeFlight;
    perfRun('sim.aircraft', () => roster.allies.forEach((lo, i) => {
      if (ffOnly && i > 0) return;
      const ac = perfRun('sim.newAircraft', () => new Aircraft(AircraftRegistry.get(lo.aircraft), 'ally', lo));
      ac.isPlayer = i === 0; if (ac.isPlayer) (ac as any).__sim = this;      // 第 44.19 版：HUD 讀特殊兵裝的狀態用
      const f = formation[i];
      // Joker 中隊從地圖西側邊緣的中央進場，朝東飛（機頭朝 +X；右手邊是 +Z）
      // 第三關：從西邊海上 25 km、朝東飛，正對淡水河口（左前方是台北港）【提案】
      perfRun('sim.place', () => this.place(ac, (mapId === 'D03' ? -25000 : -ARENA_HALF * 0.95) - f[2], alt + f[1], f[0], 90));
      ac.spawned = true;
      if (!ac.isPlayer) ac.ai = new AIController(ac, this, i);
      this.aircraft.push(ac);
    }));
    this.player = this.aircraft[0];
    this.player.weapons.infiniteGun = !!diff.infiniteGun;
    this.freeFlight = !!(roster.settings as any).freeFlight;
    this.wideArea = mapId === 'D03' ? !(st as any).d03Mission : this.freeFlight;
    // ---- 地面與艦艇：我方艦艇三艘；島上的敵方防空陣地（自由飛行不放）
    this.ground = this.freeFlight ? []      // 45.96（使用者指定）：自由飛行沒有任何地面、艦艇單位（第三關的地圖預覽、任務照舊）
      : mapId === 'D03' ? perfRun('sim.d03Ground', () => d03Ground(0))      // 第 45.25 版：第三關：港內停泊與外海巡航的我方艦艇、我方防空陣地（自由飛行也放）
      : this.s2 && !this.freeFlight ? [] : [...ships(0), ...(this.freeFlight || (roster.settings as any).groundDefenses === false ? [] : islandDefenses(10))];
    for (const g of this.ground) if (g.path) placeShip(g, 0);
    if (this.s2 && !this.freeFlight) this.s2.setup();
    if (this.m3) perfRun('sim.m3setup', () => this.m3!.setup());
    perfRun('sim.formUp', () => this.formUpWingmen());      // 第 43.49 版：開場（第一關、第二關）僚機在玩家身邊的編隊位置

    // ---- 敵方：第 1 波在對面進場，其餘各波在戰鬥中依條件進場（進場時才建立實體）----
    this.totalEnemies = roster.waves.reduce((n, w) => n + w.units.length, 0);
    // 第一波不在開場時出現：進入戰場約 10 秒後才在前方遠處進場（見 step）
    { const d = performance.now() - T0; console.info('[perf] sim.ctorBody', Math.round(d), 'ms'); traceSection('sim.ctorBody', d); }
  }

  /**
   * 第 43.49 版（使用者指定）：把僚機（LUMEN 2、3、4；不含 RAVEN 1）直接搬到玩家身邊排成飛行隊形，速度、航向和玩家一樣。
   *   用在：第一關開場、地獄犬登場演出、第二關開場、直接開打、ANZU 現身演出。僚機的 AI 回到編隊、清掉目標
   */
  formUpWingmen() {
    const pl = this.player; if (!pl || !pl.alive) return;
    const slots = [[0, 0, 0], [55, -3, 35], [-55, -3, 35], [110, -6, 70]];      // 右、上、後（公尺），和僚機 AI 的編隊位置一樣
    const f = pl.state.fwd, fx = f.x, fz = f.z, fl = Math.hypot(fx, fz) || 1;
    const bx = -fx / fl, bz = -fz / fl, rx = -bz, rz = bx;      // 後方、右方（水平）
    const head = (Math.atan2(fx, -fz) / DEG + 360) % 360;
    this.wingmen.forEach((w) => {
      if (!w.active) return;
      const ai: any = w.ai, i = ai ? ai.index : 1, s = slots[i] || slots[1];
      this.place(w, pl.pos.x + rx * s[0] + bx * s[2], pl.pos.y + s[1], pl.pos.z + rz * s[0] + bz * s[2], head);
      w.state.speed = pl.state.speed; w.state.vel.copy(w.state.fwd).multiplyScalar(pl.state.speed); w.prevVel.copy(w.state.vel);
      w.state.pitchRate = w.state.rollRate = w.state.yawRate = 0; w.state.stalled = false;
      if (ai) { ai.scriptGo = null; ai.formPrevT = 0; w.target = null; w.weapons.locks.length = 0; ai.setState('formation'); }
    });
  }
  get allies() { return this.aircraft.filter((a) => a.faction === 'ally'); }
  get enemies() { return this.aircraft.filter((a) => a.faction === 'enemy'); }
  /** 第 43.78 版：自動飛行中，AI 決策完之後套用玩家的操作（見 main.control） */
  playerManual: ((pl: Aircraft) => void) | null = null;
  get wingmen() { return this.aircraft.filter((a) => a.faction === 'ally' && !a.isPlayer && a.slot !== 'raven' && !(a as any).swUnit); }      // 第 44.19 版：特殊兵裝放出來的單元（SERAPH、SIREN）不是僚機      // 第 43.12 版：RAVEN 1 不是僚機
  hostilesOf(ac: Aircraft) { return this.aircraft.filter((a) => a.faction !== ac.faction && a.active); }
  /** 可以當成目標的敵對單位：敵機＋敵方的地面與艦艇單位 */
  targetsOf(ac: Aircraft): Aircraft[] { const lockS2 = !!this.s2 && (this.s2 as any).partsLocked; return [...this.hostilesOf(ac), ...this.ground.filter((g) => g.faction !== ac.faction && g.active && (ac.isPlayer || !(g as any).bossPart) && !(lockS2 && (g as any).bossPart) && !(!ac.isPlayer && (g as any).ysTrueAlly))]; }      // 第 42 版：Stingray 的部件只有玩家會去打（僚機負責無人機與護航機）
  /** 飛機＋地面與艦艇（HUD、雷達用） */
  /** 第 41.37 版：不屬於任何飛機的雷射光束（空拍機的雷射），GameView 一起畫 */
  extraBeams: { s: THREE.Vector3; e: THREE.Vector3; surf: string; power: number }[] = [];
  get entities(): Aircraft[] { return [...this.aircraft, ...this.ground]; }
  /** 這個位置是否在我方艦艇的 ECM 範圍內 */
  inEcm(p: THREE.Vector3): boolean {
    const r2 = GROUND.ship.ecmRange * GROUND.ship.ecmRange;
    for (const g of this.ground) if (g.kind === 'ship' && g.active && (g.pos.x - p.x) ** 2 + (g.pos.z - p.z) ** 2 < r2) return true;
    return false;
  }
  /** 玩家可以選為目標的敵機（含地面目標）：在「可選擇目標距離」（預設 35,000 ft）以內；AI 不受此限 */
  /** 第 41.73 版：可選擇為目標的距離：一般 30,000 ft；目前兵裝的鎖定距離更遠時（NUKE 100,000 ft）跟著放大 */
  selectRange(ac: Aircraft) { const w = ac.weapons && ac.weapons.current; return Math.max(COMMON.targetRangeFt * 0.3048, w && w.def ? w.def.lockRange : 0); }
  selectableOf(ac: Aircraft) {
    const hs = ac.isPlayer ? this.targetsOf(ac) : this.hostilesOf(ac);
    if (!ac.isPlayer) return hs;
    const r2 = this.selectRange(ac) ** 2;
    const lockS2 = !!this.s2 && (this.s2 as any).partsLocked;      // 第 43.64 版：40% 階段恢復中，ANZU 的部件看得到格子但選不到
    return hs.filter((h) => h.pos.distanceToSquared(ac.pos) <= r2 && !h.hidden && !((h as any).bossPart && (lockS2 || belowStingray(ac.pos.y))));      // 第 42.7 版：在 Stingray 本體下方時選不到它的任何部位      // 第 41.45 版：匿蹤中、框已消失的目標不能選
  }
  friendsOf(ac: Aircraft) { return this.aircraft.filter((a) => a.faction === ac.faction && a.active && a !== ac); }
  /** 尚未擊墜的敵機數（含尚未進場的波次） */
  /** 敵方王牌要留給玩家：我方僚機的武器對王牌無效（看起來是差一點沒打中的佯攻） */
  /** 第 41.51 版：Tyrant 的隊員（CERBERUS 2～4）：就算是 ACE，僚機也照一般敵機的方式攻擊（只有 Tyrant 本人僚機會刻意不打） */
  isCerbEscort(ac: Aircraft) { return ac.faction === 'enemy' && ac.pilot !== 'TYRANT' && ac.wave > 0 && ac.wave === this.story.tyrantWave; }
  /** 僚機對這架敵機只做佯攻（飛彈擦身而過）：敵方 ACE，但 Tyrant 的隊員除外 */
  wingFeints(victim: Aircraft) { return victim.ace && victim.faction === 'enemy' && !this.isCerbEscort(victim); }
  /** 45.54（使用者指定）：第三關友軍（地面防空、艦艇、僚機）打 Hastur 一律打不中：飛彈正常追、最後接近時失去導引；砲彈近失；碰撞判定直接略過 */
  hasturDodges(victim: Aircraft, attacker: Aircraft | null) { const m = this.m3; return !!m && victim === m.hastur && !!attacker && attacker.faction === 'ally' && !attacker.isPlayer; }
  aceImmuneTo(victim: Aircraft, attacker: Aircraft | null) { return (this.wingFeints(victim) && victim.pilot !== 'TYRANT' && !!attacker && attacker.faction === 'ally' && !attacker.isPlayer) || this.hasturDodges(victim, attacker); }
  enemiesRemaining() { return this.totalEnemies - this.enemies.filter((e) => !e.alive && e.wave !== 999).length; }      // 第 44.18 版：除錯面板的測試 UAV（wave 999）不算
  enemiesOnField() { return this.enemies.filter((e) => e.alive && e.wave !== 999).length; }
  emit(e: SimEvent) {
    this.events.push(e);
    // 45.31：第三關的可破壞建築：爆炸（半徑 10 + 14 × 大小 m、中心傷害 90 × 大小【提案】；MPBM 照它的半徑）、核爆、機砲彈著
    if (this.destructOn) {
      const t = e.type as string, ev = e as any;
      // 45.44（導演指定）：地標與橋照「幾發飛彈」算：飛彈的爆炸（非 MPBM）一發算一發；直接命中任務線會議中心的飛彈由任務耐久計算，不重複算
      const skip = ev.hitUnit && (ev.hitUnit as any).m3Center ? this.centerSlot : -1;
      if (t === 'explosion' && !ev.noBlast) { const sz = ev.size ?? 1, r = ev.mpbm ? ev.mpbm : 10 + 14 * sz; DESTRUCT.blast(ev.pos.x, ev.pos.y, ev.pos.z, r, ev.mpbm ? 400 : 90 * sz, ev.missile && !ev.mpbm ? 1 : 0, skip); TREE_BURN.blast(ev.pos.x, ev.pos.y, ev.pos.z, r, ev.mpbm ? 'mpbm' : 'normal'); }      // 45.82：樹用同一個半徑（見 world/treeBurn.ts）
      // 45.82（導演：核爆要有相對的範圍與威力）：建築原本是引爆當下 1,800 m 內全倒，和單位的 15,000 ft（4,572 m）、衝擊波到達才受傷不一致；
      //   改成在 updateNukeWaves 裡跟著衝擊波一圈一圈算（nukeRing），範圍與單位相同。樹也照衝擊波到達的時間燒
      // 第 45.92 版（實測：核彈的建築最遠倒到約 3.6 km，樹卻燒到約 6.6 km，比單位的傷害半徑 4572 m 還遠）：樹的焦黑外緣（r × 1.25 × 最多 1.15）收在傷害半徑內，
      //   燃燒到約 0.8 R（和建築倒塌的範圍一樣）、炸毀約 0.3～0.4 R（建築全倒 0.4 R）
      else if (t === 'nuke') TREE_BURN.blast(ev.pos.x, ev.pos.y, ev.pos.z, NUKE_TREE.scorch / (BURN_SCORCH * 1.15), 'nuke');      // 45.97（使用者指定）：焦黑最遠 5,800 m、燒光 1,600 m（見 treeBurn.ts 的 NUKE_TREE）
      else if (t === 'splash' && ev.pos) DESTRUCT.blast(ev.pos.x, ev.pos.y, ev.pos.z, 4, 1.6);
    }
  }
  private destructOn = false;
  /** 第 45.42 版：地圖預覽、自由飛行時國際會議中心也照樣會撞。45.44：任務模式也用這裡；打塌之後照瓦礫堆的高度 */
  private centerGround: number | null = null;
  centerSlot = -1;
  centerTop(x: number, z: number) {
    if (!this.destructOn) return -Infinity;
    if (this.centerGround === null) this.centerGround = groundHeight(M3_CENTER.x, M3_CENTER.z);
    const t = m3CenterTop(x, z, this.centerGround);
    return t === -Infinity || this.centerSlot < 0 ? t : this.centerGround + (t - this.centerGround) * DESTRUCT.mul(this.centerSlot);
  }
  /** 地形＋橋＋建築＋國際會議中心的頂高（飛彈、子彈落點用） */
  solidTop(x: number, y: number, z: number) { const h = terrainHeightAt(x, y, z); return this.destructOn ? Math.max(h, this.centerTop(x, z)) : h; }
  /**
   * 45.81（導演回報：有些建築的碰撞會穿透，打不到）：線段 a → b 中間第一次撞到地面、建築、橋、地標的位置。
   *   原本只查每一步的終點：機砲彈一步飛 20 多公尺（1,100 m/s ＋ 機速、每秒 60 步）、飛彈 15～20 公尺，透天厝、橋墩、起重機的腳這些 10 m 上下的東西
   *   常常整個落在兩步之間，直接穿過去。現在線段經過的地方只要有固定物件比線段低處還高，就沿線段每 2.5 m 查一次（端點照舊由呼叫端查）。
   *   回傳碰到的比例 t（0～1），位置寫進 out；沒碰到回傳 -1。第三關以外（沒有建築）不查。
   */
  sweepSolid(a: THREE.Vector3, b: THREE.Vector3, out: THREE.Vector3): number {
    if (!this.destructOn) return -1;
    const top = structMaxAlong(a.x, a.z, b.x, b.z);
    if (Math.min(a.y, b.y) > top + 1) return -1;
    const L = a.distanceTo(b), n = Math.ceil(L / 2.5);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      out.lerpVectors(a, b, t);
      if (out.y <= this.solidTop(out.x, out.y, out.z)) return t;
    }
    return -1;
  }
  /**
   * 45.44（導演：不管有沒有任務，會受損的建築物就必須能夠受損；會議中心 10 發飛彈）：會議中心登記成可破壞的區域（只登記一次）。
   *   它的模型由 ConferenceView 畫（不參與 Viaducts 的分區）。任務模式中打塌 = 會議中心被摧毀（任務耐久歸零）【提案】
   */
  private registerCenter() {
    const D = DESTRUCT as any;
    if (D.centerSlot === undefined) {
      const g = groundHeight(M3_CENTER.x, M3_CENTER.z);
      let top = g;
      for (let x = -200; x <= 200; x += 10) for (let z = -200; z <= 200; z += 10) top = Math.max(top, m3CenterTop(M3_CENTER.x + x, M3_CENTER.z + z, g));
      D.centerSlot = DESTRUCT.register({ name: 'center', bb: [M3_CENTER.x - 200, M3_CENTER.z - 200, M3_CENTER.x + 200, M3_CENTER.z + 200],
        inside: (x: number, z: number) => m3CenterTop(x, z, 0) > -Infinity, floor: g, cx: M3_CENTER.x, cz: M3_CENTER.z, r: 130, top, noClassify: true,
        onHit: (_s: number, h: number) => D.onCenterHit?.(h), onCollapse: () => D.onCenterDown?.() }, 10);
    }
    this.centerSlot = D.centerSlot;
    D.onCenterHit = null;
    D.onCenterDown = () => { const m = this.m3; if (m && m.center && m.center.hp > 0.5) m.center.hp = 0.5; };
  }
  /** 第 41.56 版：核爆（劇情演出用的特殊兵器）。目前只有畫面與聲音，不造成傷害 */
  nuke(pos: THREE.Vector3, owner: Aircraft | null = null, waveR = 4572, def: import('../data/weapons').WeaponDefinition | null = null) {
    addNukeScar(pos.x, pos.z, pos.y - groundHeight(pos.x, pos.z), this.time);      // 45.97：彈坑＋焦土（保留到這一關重來）
    this.nukeWaves.push({ p: pos.clone(), t: 0, owner, def, radius: waveR || 4572, hit: new Set(), pushed: new Set() });
    this.emit({ type: 'nuke', pos: pos.clone(), r: waveR || 4572 } as any);
    this.rec.nukes.push({ t: this.time, x: pos.x, y: pos.y, z: pos.z, side: owner ? (owner.isPlayer ? 'player' : owner.faction === 'ally' ? 'ally' : 'enemy') : 'enemy', waveR });      // 第 42 版：重播畫蕈狀雲
    this.mushrooms.push({ p: pos.clone(), t: 0, next: 1, faction: owner ? owner.faction : 'ally', owner });
  }
  /** 第 41.78 版：蕈狀雲本身也有傷害：碰撞範圍 = 雲體（nukeShape.ts），每秒檢定一次，在雲裡面的敵方扣 50 */
  mushrooms: { p: THREE.Vector3; t: number; next: number; faction: string; owner: Aircraft | null }[] = [];
  private _mushHit = new Set<Aircraft>();
  private updateMushrooms(dt: number) {
    for (let i = this.mushrooms.length - 1; i >= 0; i--) {
      const m = this.mushrooms[i];
      m.t += dt;
      if (m.t > 46) { this.mushrooms.splice(i, 1); continue; }
      if (m.t < m.next) continue;
      m.next += 1;
      const done = this._mushHit; done.clear();
      for (const ac of this.hitList.length ? this.hitList : this.aircraft) {
        if (!ac.active || ac.faction === m.faction) continue;
        if (m.owner && this.aceImmuneTo(ac, m.owner)) continue;
        const who = (ac as any).proxyOf || ac; if (done.has(who)) continue;      // 第 42.21 版：Stingray 本體和它的命中判定球是同一個目標，每秒只算一次
        if (!this.nukeFreeze(ac) && insideMushroom(m.p.x, m.p.y, m.p.z, m.t, ac.pos.x, ac.pos.y, ac.pos.z)) { done.add(who); this.damage(ac, 50, m.owner, 'NUKE', 'cloud'); }
      }
    }
  }
  /** 第 41.73 版：核彈兵裝的傷害：衝擊波以和畫面相同的速度往外擴張，每個目標在衝擊波掃過的那一刻受傷一次 */
  nukeWaves: { p: THREE.Vector3; t: number; owner: Aircraft | null; def: import('../data/weapons').WeaponDefinition | null; radius: number; hit: Set<number>; pushed: Set<number> }[] = [];
  /** 第 41.74 版：正在翻滾／傾斜中的單位 */
  blasted = new Set<Aircraft>();
  nukeStrike(pos: THREE.Vector3, owner: Aircraft, def: import('../data/weapons').WeaponDefinition) {
    const p = pos.clone(); p.y = Math.max(p.y, terrainHeight(p.x, p.z) + 300);      // 太貼地時抬到 300 m（蕈狀雲從地面長出來）
    this.nuke(p, owner, def.burstRadius || 4572, def);
    this.say('warn', `${def.name} DETONATION`);
  }
  /** 第 41.74 版：衝擊波掃到一個單位：依重量、迎風面積、重心與壓力中心的力臂，給它速度與角速度 */
  private blastKnock(ac: Aircraft, c: THREE.Vector3, d: number) {
    const n = _bn.subVectors(ac.pos, c); if (n.lengthSq() < 1e-6) n.set(0, 1, 0); n.normalize();
    const strength = 1 - clamp(d / 65000, 0, 1);
    const imp = blastImpulse(d) * (1 + 2 * strength);
    const g = ac as any;
    if (g.bossPart && ac !== this.s2?.hull) return;
    if (g.ground) {
      const gu = g as GroundUnit, B = GROUND_BLAST[gu.kind];
      if (!B) return;
      // 只看水平分量：把單位往遠離爆心的方向推倒（翻轉軸 = 水平、垂直於爆心方向）
      _bh.set(n.x, 0, n.z); if (_bh.lengthSq() < 1e-6) _bh.set(1, 0, 0); _bh.normalize();
      const L = imp * B.area * B.cpH * Math.max(0.25, Math.hypot(n.x, n.z)), I = B.mass * B.gyr * B.gyr;
      const dw = 3 * L / I;
      // 原本就在傾斜：沿用原本的軸（投影到新軸上再加上去）
      gu.tiltAxis.set(_bh.z, 0, -_bh.x);      // 上方 × 推的方向：頂部往外倒
      gu.tiltV += dw;
      this.blasted.add(gu);
      return;
    }
    const B = AIR_BLAST[ac.def.id] || AIR_BLAST_DEFAULT, s = ac.state;
    const J = imp * B.area;
    const dv = Math.min(220, Math.max(J / B.mass, 75 * strength));
    ac.blastDrift.addScaledVector(n, 3 * dv);
    // 力臂：壓力中心在重心後方、上方 → 力矩 = 力臂 × 力的方向；多一點隨機（正對或背對爆心時也會翻）
    _br.copy(s.fwd).multiplyScalar(-B.cpBehind).addScaledVector(s.up, B.cpAbove).addScaledVector(s.right, (Math.random() - 0.5) * 0.6);
    _bt.crossVectors(_br, n).multiplyScalar(AIR_TUMBLE_GAIN * J / (B.mass * B.gyr * B.gyr));
    if (_bt.length() > 14) _bt.setLength(14);      // 每秒最多約 800°
    if (_bt.length() < 1.3 * strength) _bt.copy(s.fwd).multiplyScalar((n.dot(s.right) < 0 ? -1 : 1) * 1.3 * strength);
    ac.tumble.addScaledVector(_bt, 3);
    this.blasted.add(ac);
  }
  /** 第 41.74 版：翻滾與傾斜的運動（每一步） */
  private updateBlast(dt: number) {
    for (const ac of this.blasted) {
      const g = ac as any;
      if (g.ground) {
        const gu = g as GroundUnit, B = GROUND_BLAST[gu.kind];
        const I = B.mass * B.gyr * B.gyr, W = B.mass * 9.8;
        let tau = 0;
        if (gu.kind === 'ship') {
          if (!gu.flipped) {
            tau = -W * (B.gm || 1) * Math.sin(gu.tilt) - I * 0.15 * gu.tiltV;      // 扶正力矩（穩心高度）＋水的阻尼
            if (Math.abs(gu.tilt) > (B.capsize || 1.2)) { gu.flipped = true; this.capsized(gu); }
          } else { tau = Math.sign(gu.tilt || 1) * W * 0.4 - I * 0.5 * gu.tiltV; gu.sink = Math.min(30, gu.sink + dt * 0.9); }      // 翻覆：繼續翻到底朝天、慢慢沉下去
          gu.tiltV += (tau / I) * dt; gu.tilt += gu.tiltV * dt;
          if (gu.flipped && Math.abs(gu.tilt) >= Math.PI) { gu.tilt = Math.sign(gu.tilt) * Math.PI; gu.tiltV = 0; }
          if (!gu.flipped && Math.abs(gu.tilt) < 0.002 && Math.abs(gu.tiltV) < 0.002) { gu.tilt = 0; gu.tiltV = 0; this.blasted.delete(gu); }
        } else {
          const hw = B.halfW || 1.4, ch = B.cgH || 1.4, tip = Math.atan2(hw, ch), a = Math.abs(gu.tilt);
          // 重心還在底盤內側：重力把它拉回來；越過臨界角：重力把它拉倒
          const arm = Math.hypot(hw, ch) * Math.sin(tip - a);
          tau = -Math.sign(gu.tilt || 1) * W * arm - I * 0.8 * gu.tiltV;
          gu.tiltV += (tau / I) * dt; gu.tilt += gu.tiltV * dt;
          if (Math.abs(gu.tilt) >= Math.PI / 2) { gu.tilt = Math.sign(gu.tilt) * Math.PI / 2; gu.tiltV = 0; if (!gu.flipped) { gu.flipped = true; this.capsized(gu); } }
          if (gu.tilt < 0 && !gu.flipped) { gu.tilt = 0; gu.tiltV = 0; this.blasted.delete(gu); }      // 落回地面
        }
        continue;
      }
      if (!ac.active || this.nukeFreeze(ac)) {
        ac.tumble.set(0, 0, 0);
        ac.blastDrift.set(0, 0, 0);
        this.blasted.delete(ac);
        continue;
      }
      const w = ac.tumble.length();
      if (w >= 0.02) {
        _bq.setFromAxisAngle(_bt.copy(ac.tumble).multiplyScalar(1 / w), w * dt);
        ac.state.quat.premultiply(_bq).normalize();
        ac.state.updateAxes();
        ac.tumble.multiplyScalar(Math.exp(-dt * 0.9));
      }
      if (ac.blastDrift.lengthSq() < 0.01) ac.blastDrift.set(0, 0, 0);
      if (w < 0.02 && ac.blastDrift.lengthSq() === 0) {
        ac.tumble.set(0, 0, 0);
        this.blasted.delete(ac);
      }
    }
  }
  /** 翻覆的艦艇、翻倒的車輛：失去作用（直接擊毀） */
  private capsized(gu: GroundUnit) {
    if (!gu.alive) return;
    const src = this.nukeWaves.length ? this.nukeWaves[0].owner : null;
    gu.hp = Math.min(gu.hp, 0.0001);
    this.damage(gu, 1, src, 'NUKE', 'burst');
    this.say('warn', gu.kind === 'ship' ? `${gu.name || 'SHIP'} CAPSIZED` : `${gu.name || 'UNIT'} OVERTURNED`);
  }
  private nukeFreeze(ac: Aircraft) {
    return this.cheats.freeCam || this.cheats.freezeAll || (ac.isPlayer && this.cheats.freezePlayer) || this.frozen(ac);
  }

  nukeInterference(ac: Aircraft) {
    if (this.nukeFreeze(ac)) return 0;
    let strength = 0;
    for (const { p, t } of this.nukeWaves) {
      const proximity = Math.pow(clamp(1 - ac.pos.distanceTo(p) / 45000, 0, 1), 1.3);
      const envelope = t < 3 ? 1 : t < 45 ? 0.22 + 0.78 * Math.exp(-(t - 3) / 9) : Math.max(0, 0.22 * (51 - t) / 6);
      strength = Math.max(strength, proximity * envelope);
    }
    return strength;
  }

  private empPowerDropouts = new WeakMap<Aircraft, { until: number; next: number; channel: 'throttle' | 'brake' }>();
  private nukePowerDropout(ac: Aircraft, strength: number) {
    if (strength <= 0) {
      this.empPowerDropouts.delete(ac);
      return null;
    }
    let dropout = this.empPowerDropouts.get(ac);
    if (!dropout || this.time >= dropout.next) {
      const duration = 0.10 + Math.random() * 0.34 * strength;
      const recovery = 0.65 + Math.random() * 0.55 + (1 - strength) * 2.2;
      dropout = {
        until: this.time + duration,
        next: this.time + duration + recovery,
        channel: Math.random() < 0.5 ? 'throttle' : 'brake',
      };
      this.empPowerDropouts.set(ac, dropout);
    }
    return this.time < dropout.until ? dropout.channel : null;
  }

  private empGusts = new WeakMap<Aircraft, { end: number; current: THREE.Vector3; target: THREE.Vector3 }>();
  nukeGust(ac: Aircraft, dt: number) {
    let gust = this.empGusts.get(ac);
    if (!gust) {
      gust = { end: 0, current: new THREE.Vector3(), target: new THREE.Vector3() };
      this.empGusts.set(ac, gust);
    }
    if (this.time >= gust.end) {
      gust.end = this.time + 0.18 + Math.random() * 0.58;
      gust.target.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
    }
    return gust.current.lerp(gust.target, 1 - Math.exp(-dt * 21));
  }

  /**
   * 46.61（導演：「核爆中心怎麼有建築沒倒???」）：空拍機模式、打靶場（遊戲暫停，main.ts 只呼叫 stepProjectiles、不跑 step）裡引爆的核彈，
   *   衝擊波原本完全不前進：建築的 nukeRing 一次都沒跑（彈坑、焦土在 nuke() 當下就畫了），爆心 2 km 內一棟都沒倒，要回到正常飛行才開始倒。
   *   改成這兩個模式每一幀也讓衝擊波前進，只算建築、地標、橋（飛機照舊凍結：不受傷、不被吹動，和原本空拍機模式一樣）
   */
  stepDrone(dt: number) {
    if (this.nukeWaves.length) this.updateNukeWaves(dt, true);
    this.stepProjectiles(dt);
  }
  /** bldOnly：只推進衝擊波與建築受損（空拍機模式，見 stepDrone） */
  private updateNukeWaves(dt: number, bldOnly = false) {
    for (let i = this.nukeWaves.length - 1; i >= 0; i--) {
      const w = this.nukeWaves[i], { def, owner, radius } = w;
      const previous = nukeShockR(w.t);
      w.t += dt;
      if (previous > 65000) { this.nukeWaves.splice(i, 1); continue; }

      const front = nukeShockR(w.t);
      if (this.destructOn && previous <= NUKE_BLD.edge * 1.6) DESTRUCT.nukeRing(w.p.x, w.p.y, w.p.z, previous, front, NUKE_BLD.edge);      // 45.97：建築範圍改成 8 km（使用者指定），和單位的傷害半徑分開      // 45.82：建築跟著衝擊波受損      // 45.82：建築跟著衝擊波受損
      if (bldOnly) continue;
      if (previous <= radius && owner && def && !this.cheats.freeCam) {
        for (const ac of this.hitList.length ? this.hitList : this.aircraft) {
          const hid = ((ac as any).proxyOf || ac).id;
          if (!ac.active || ac.faction === owner.faction || w.hit.has(hid) || this.aceImmuneTo(ac, owner)) continue;
          const d = Math.max(0, ac.pos.distanceTo(w.p) - ac.radius * 0.5);
          if (d > radius || d > front) continue;
          w.hit.add(hid);
          if (this.nukeFreeze(ac)) continue;
          const edgeDamage = def.burstDmg?.[1] ?? def.damage * 0.1;
          this.damage(ac, def.damage + (edgeDamage - def.damage) * clamp(d / radius, 0, 1), owner, def.name, 'burst');
        }
      }
      for (const ac of this.entities) {
        if (!ac.active || w.pushed.has(ac.id)) continue;
        const d = ac.pos.distanceTo(w.p);
        if (d > 65000 || d > front) continue;
        w.pushed.add(ac.id);
        if (!this.nukeFreeze(ac)) this.blastKnock(ac, w.p, d);
      }
    }
  }
  say(kind: LogEntry['kind'], text: string) { this.log.push({ t: this.time, text, kind }); if (this.log.length > 60) this.log.shift(); }

  /**
   * 我方是否已經「接敵」：有敵機進入玩家可選擇目標的距離、玩家已經有目標、或有敵方飛彈在空中。
   * 在這之前，僚機一律跟著玩家編隊飛行。
   */
  contact = false;
  private updateContact() {
    const pl = this.player, r2 = (COMMON.targetRangeFt * 0.3048) ** 2;
    this.contact = (!!pl.target && pl.target.active) || this.missiles.some((m) => m.owner.faction === 'enemy')
      || this.aircraft.some((a) => a.faction === 'enemy' && a.active && a.pos.distanceToSquared(pl.pos) <= r2);
  }
  place(ac: Aircraft, x: number, y: number, z: number, headingDeg: number) {
    const ground = terrainHeight(x, z);
    ac.state.pos.set(x, Math.max(y, ground + 900), z);
    ac.state.setHeading(headingDeg);
    ac.state.speed = ac.def.cruiseSpeed;
    ac.state.vel.copy(ac.state.fwd).multiplyScalar(ac.def.cruiseSpeed);
  }

  /** 讓第 index 波（0 起算）進場：此時才依編成建立每架敵機的實體、兵裝與 AI */
  spawnWave(index: number, center: THREE.Vector3, headingDeg: number) {
    const def = this.roster.waves[index];
    const right = new THREE.Vector3(Math.cos(headingDeg * DEG), 0, Math.sin(headingDeg * DEG));
    const back = new THREE.Vector3(-Math.sin(headingDeg * DEG), 0, Math.cos(headingDeg * DEG));
    const list: Aircraft[] = [];
    def.units.forEach((lo, i) => {
      const ac = new Aircraft(AircraftRegistry.get(lo.aircraft), 'enemy', lo);
      ac.wave = index + 1;
      ac.ai = new AIController(ac, this, i);
      const col = (i % 4) - 1.5, row = Math.floor(i / 4);
      const p = center.clone().addScaledVector(right, col * 320).addScaledVector(back, row * 500 + Math.abs(col) * 140);
      this.place(ac, p.x, p.y + (i % 2) * 180, p.z, headingDeg);
      ac.spawned = true;
      this.aircraft.push(ac); list.push(ac);
      this.emit({ type: 'spawn', aircraft: ac });
    });
    this.wave = index + 1; this.lastWaveTime = this.time;
    return list;
  }

  /**
   * 各波敵機的固定進場點（第 41 版）：不再出現在玩家的正前方，而是地圖上固定的位置，一律朝西飛。
   *   第一波：地圖正中央；第二波：中央與東側邊緣的正中間；第三波以後：東側邊緣（最右邊）的中央。
   */
  waveEntry(index: number, alt: number) {
    const k = index <= 0 ? 0 : index === 1 ? 0.5 : 1;      // 第 41.50 版：地圖正中央、中央偏右（中間）、最右邊
    return { c: new THREE.Vector3(ARENA_HALF * k, alt, 0), heading: 270, dir: 'east' };
  }
  /** 下一波：不會憑空出現，而是從方形戰場的邊緣飛進來（挑離玩家夠遠的一側），由 AWACS 通報方位 */
  private nextWave(reason: string) {
    if (this.wave >= this.roster.waves.length) return;
    const e = this.waveEntry(this.wave, this.roster.settings.altitude + 600);
    const list = this.spawnWave(this.wave, e.c, e.heading);
    const lead = list.find((x) => x.ace);
    this.emit({ type: 'wave', wave: this.wave, count: list.length, reason, dir: e.dir, lead, last: this.wave >= this.roster.waves.length });
  }

  /** 方向鍵：僚機命令 */
  commandWingmen(order: WingOrder) {
    this.wingOrder = order; this.wingOrderAuto = false;
    const alive = this.wingmen.filter((w) => w.active);
    for (const w of alive) w.ai!.onOrder();
    const tgt = order === 'attack' && this.player.target ? ` → ${this.player.target.label}` : '';
    if (alive.length) this.say('radio', `${alive[0].name}：收到，${WING_ORDER_LABEL[order]}${tgt}`);
    else this.say('info', '沒有可接受命令的僚機');
    this.emit({ type: 'order', order, ok: alive.length > 0 });
  }
  toggleWingSpecial() {
    this.wingSpecial = !this.wingSpecial;
    const alive = this.wingmen.filter((w) => w.active);
    this.say('radio', alive.length ? `${alive[0].name}：特殊兵裝${this.wingSpecial ? '解除限制' : '停止使用'}` : `僚機特殊兵裝：${this.wingSpecial ? '允許' : '禁止'}`);
    this.emit({ type: 'order', order: 'special', ok: alive.length > 0 });
  }
  wingOrderOf(ac: Aircraft): WingOrder {
    return this.wingOrder || (WINGMAN_STYLES[ac.loadout.aiStyle] || WINGMAN_STYLES.free).order;
  }

  private recentTargets: Aircraft[] = [];
  private lastCycle = -99;
  /** 畫面中央的方向（鏡頭朝向，每幀由主程式更新）；沒有鏡頭時用機鼻 */
  viewDir: THREE.Vector3 | null = null;
  /**
   * 目標評分（越小越優先）。第 41.11 版：不分空中、海上、地面，一律先選「最靠近畫面中央」的；
   * 角度差不多時才看距離（10 公里約等於 3°）。
   */
  private targetScore(ac: Aircraft, h: Aircraft) {
    const dir = ac.isPlayer && this.viewDir ? this.viewDir : ac.state.fwd;
    _tv.copy(h.pos).sub(ac.pos); const d = _tv.length() || 1;
    const ang = Math.acos(Math.min(1, Math.max(-1, _tv.dot(dir) / d))) / DEG;
    // 第 41.20 版：依角度、距離、價值打分數（越小越優先）
    //   - 高價值（Tyrant 等王牌、任務目標 TGT）：即使遠一點也優先
    //   - 地面、海上目標：只有在 HUD 中央附近（10° 內）才和空中目標同等；否則排到後面
    //   - 都不在 HUD 範圍（約 30° 外）時：高價值 → 空中 → 地面
    const gnd = !!(h as any).ground, hv = !(h as any).bossPart && !!(h.ace || (h as any).boss);      // 第 43.46 版：ANZU 的部件不算高價值（部件之間不分先後，見下）      // 一般敵機預設都是 TGT，所以價值只看王牌／頭目
    let sc = ang + (d / 1000) * 0.8;
    if (hv) sc -= ang < 60 ? 22 : 14;
    if (gnd && ang > 10) sc += 35;
    if (ang > 30) sc += 30 + (gnd ? 60 : hv ? -15 : 0);
    // 第 42.7 版（使用者指定）：Stingray 的部件依序 AAGUN → AAM → CIWS → 副引擎 → 主引擎 → 核心 → 本體（本體永遠最後）。
    //   只是加分（每一級約 4°），偏離 HUD 中央太遠的照樣會被「和最好的目標差太多就略過」的規則跳過
    const bp = h as any;
    // 第 42.13 版（使用者指定：加一點隨機，不然要先打完 12 座 AAGUN 才輪到 CIWS）：AAGUN、AAM、CIWS 三種混在一起——
    //   每個部件一個固定的隨機值（0～11），三種交錯出現；之後才是副引擎、主引擎、核心、本體
    // 第 43.46 版（使用者指定）：ANZU 身上的目標只看離 HUD 中心多近，各部件（含本體）不再有重要性的排序
    void S2_TARGET_RANK;
    return sc;
  }
  /** 玩家用目前兵裝可以選的目標：在可選擇距離內，而且目前兵裝鎖得到這一類（QAAM、4AAM、HVAA 不能選地面、海上目標） */
  selectableFor(ac: Aircraft) { return this.selectableOf(ac).filter((h) => ac.weapons.canTarget(h)); }
  /** 依離畫面中央的角度（再加一點距離）排序，空中、海上、地面不分先後 */
  private sortTargets(ac: Aircraft, hs: Aircraft[]) {
    return hs.sort((a, b) => this.targetScore(ac, a) - this.targetScore(ac, b));
  }

  /** △：切換到下一個目標。挑「最靠近畫面中央」的（空中、地面不分），並略過最近已選過的，連按可輪流選到所有目標 */
  cycleTarget(ac: Aircraft) {
    const hs = this.selectableFor(ac);
    if (!hs.length) { if (ac.target && !ac.weapons.canTarget(ac.target)) ac.target = null; return; }
    const r = this.nextTargetOf(ac, hs);
    this.recentTargets = r.recent; this.lastCycle = this.time;
    ac.target = r.pick;
    this.recentTargets.push(r.pick);
    ac.weapons.locks.length = 0;
    this.emit({ type: 'targetChange', target: ac.target });
  }
  /** 第 42.27 版（HUD 的 NEXT 標籤）：按下 △ 會選到誰——只預覽、不改任何狀態；和 cycleTarget 用同一套規則 */
  peekNextTarget(ac: Aircraft): Aircraft | null {
    const hs = this.selectableFor(ac);
    if (!hs.length) return null;
    const p = this.nextTargetOf(ac, hs).pick;
    return p === ac.target ? null : p;
  }
  private nextTargetOf(ac: Aircraft, hs: Aircraft[]): { pick: Aircraft; recent: Aircraft[] } {
    let recent = this.time - this.lastCycle > 4 ? [] : this.recentTargets.slice();       // 隔一段時間後重新從最佳目標開始
    if (ac.target && !recent.includes(ac.target)) recent.push(ac.target);
    // 第 41.20 版：不是全部輪一圈——分數比最好的目標差太多的（例如背後遠處的地面目標）直接跳過
    this.sortTargets(ac, hs);
    const best = this.targetScore(ac, hs[0]);
    const pool = hs.filter((h) => this.targetScore(ac, h) <= best + 45);
    let cand = pool.filter((h) => !recent.includes(h));
    if (!cand.length) { recent = ac.target ? [ac.target] : []; cand = pool.filter((h) => h !== ac.target); if (!cand.length) cand = pool; }
    this.sortTargets(ac, cand);
    return { pick: cand[0], recent };
  }
  /** 換兵裝之後：目前的目標這個兵裝鎖不到（例如選著地面目標時換成 QAAM），就改選最好的可鎖目標；沒有可選的就維持原目標（框上打叉） */
  retargetForWeapon(ac: Aircraft) {
    if (!ac.target || ac.weapons.canTarget(ac.target)) return;
    const hs = this.sortTargets(ac, this.selectableFor(ac));
    if (!hs.length) return;
    ac.target = hs[0]; ac.weapons.locks.length = 0;
    this.recentTargets = [hs[0]]; this.lastCycle = this.time;
    this.emit({ type: 'targetChange', target: ac.target });
  }

  damage(target: Aircraft, amount: number, source: Aircraft | null, cause: string, part = '') {
    if (!target.alive) return;
    const rt = target as any; if (rt.rangeTarget) { if (rt.spawned) rt.onHit(amount, source, cause); return; }      // 第 41.45 版：打靶場的標靶（不扣血、不會被擊墜）
    if ((target as any).proxyOf) target = (target as any).proxyOf;      // 第 42 版：打到 Stingray 的命中判定球 = 打到本體
    if (!target.alive) return;
    if (target.isPlayer && this.time < target.invulUntil) return;      // 45.29：隧道撞擊後的 3 秒無敵
    if (source && source !== target && source.faction === 'ally' && target.faction === 'ally') return;      // 第 44.21 版（使用者指定）：我方所有兵裝都不會傷到友方（核彈、MPBM、TEMPEST 落雷、機砲…一律）
    amount = this.sw.absorb(target, amount);      // 第 44.19 版：AEGIS 吸收
    if ((target as any).bossPart) {
      const bp = target as any;
      if (this.s2 && !this.s2.revealed) return;      // 第 42.6 版：現形前打不到（搜索階段 CIWS 不再一律攔截，盲射的飛彈可能直接飛到機體）
      // 範圍傷害會同時掃到本體和它的每一顆命中判定球：同一瞬間只算一次；本體單次傷害上限 300（核彈不能一發帶走）
      // 第 42.21 版（使用者回報：Stingray 飛進蕈狀雲沒有傷害）：拿掉我自己加的「蕈狀雲對 Stingray 不算傷害」，照一般規則（每秒 50）
      if (part === 'burst') { if (bp.burstT === this.time) return; bp.burstT = this.time; }      // 範圍傷害會同時掃到本體和它的每一顆命中判定球：同一瞬間只算一次
      // 第 42.16 版（使用者回報：核彈在 1,000 ft 外爆炸，Stingray 完全沒事）：拿掉我自己加的上限（部件每次最多 40%、本體每次最多 300），範圍傷害照武器本身的數值
      if ((bp.isHull || bp.part === 'core') && part !== 'share') {      // 第 44.53 版（使用者指定）：震盪束產生器（core）的防禦和本體一樣，同樣的減傷      // 第 43.88 版（使用者指定）：部件受傷分給本體的那一份（share）和減傷無關，本體受到和部件一樣 100% 的傷害
        // 第 42.14 版（使用者指定）：本體對機砲、電磁砲、雷射的減傷（98%／80%／90%）；部件不受影響
        const rs = (this.s2 ? (this.s2 as any).hullResist : null) as Record<string, number> | null;
        if (rs && rs[cause] !== undefined) amount *= 1 - rs[cause];
      }
    }
    if (target.plasmaOn && !target.cloakManual) amount *= 0.1;      // 第 41.47 版：電漿匿蹤中，所有傷害減 90%
    if (target.isPlayer) {
      if (this.godMode || this.cheats.noDamage || (this.s2 && this.s2.stage === 'end')) return;      // 第二關：Stingray 擊沉後的結尾演出期間玩家不再受傷
      // 玩家耐久以「可承受幾發標準飛彈」定義：每發標準飛彈扣掉 1 / playerHits 的耐久，與所選機體無關
      // 第 41.28 版：敵機（Tyrant）的雷射對玩家：照滿 6 秒約等於 2 發標準飛彈（每秒 0.35 發）；稍微被掃到只會少一點耐久
      amount *= (target.maxHp / (Math.max(0.2, this.diff.playerHits) * WEAPONS.MSL.damage)) * 1.0001 * (cause === 'GUN' ? this.diff.gunVsPlayer : cause === 'TLS' ? 0.135 : 1);
    }
    amount *= this.m3 ? this.m3.damageMul(target, source, cause) : this.story.damageMul(target);      // 第 45.29 版：第三關任務要知道傷害來源（會議中心的承傷上限）。Tyrant：還有 Cerberus 僚機時戰鬥傷害只剩 25%
    target.hp -= amount;
    target.lastHitTime = this.time; target.lastHitBy = source;
    this.emit({ type: 'damage', target, amount, source, cause, part });
    // 第 43.73 版（使用者指定）：打到 ANZU 的部件時，本體也受到一樣的傷害（第 43.88 版：和本體減傷無關，部件受多少本體就受多少；部件這個階段打不壞時本體也不受傷）
    if ((target as any).bossPart && !(target as any).isHull && part !== 'share' && amount > 0 && this.s2) {
      const hull = (this.s2 as any).hull as Aircraft | undefined;
      if (hull && hull.alive) this.damage(hull, amount, source, cause, 'share');
    }
    this.story.onDamage(target, source);
    if (target.hp <= 0) { if (this.s2 && this.s2.vetoDestroy(target)) target.hp = 0; else this.destroy(target, source, cause); }
  }

  /** 玩家因撞擊損失一定比例的耐久（不受飛彈傷害倍率影響）。回傳是否因此被擊墜 */
  /**
   * 45.29（導演：隧道裡面撞機不要直接彈出山體外，要在隧道裡面反彈，有 3 秒無敵時間可以修正航行姿態）：
   *   玩家在隧道裡（洞口之間、山體內）撞到牆、拱頂或路面：位置推回斷面內，速度沿撞擊面反彈、再往隧道方向導正，
   *   機頭對齊新的速度；第一次撞擊照「空中相撞」的難度扣耐久，之後 3 秒內不再受任何傷害（invulUntil）。
   *   不在隧道裡回傳 false（照原本的撞地處理）。
   */
  private tunnelBounce(ac: Aircraft): boolean {
    if (terrainMap() !== 'D03') return false;
    const p = ac.pos;
    // 45.41（使用者回報：隧道裡撞機還是彈出隧道與山體外）：45.29 只認「離牆 4.5 m、離拱頂 3.5 m 以內」的撞擊；
    //   高速（或掉幀、一步 0.025 秒）撞牆、撞頂、撞路面時一步就穿出這個範圍，落到一般的撞地處理、被放到山頂上（地表 + 12 m）。
    //   改成：上一刻（0.5 秒內）還在隧道裡，就用那一管把機體拉回斷面內，不管這一步穿出去多遠
    const mem = ac.tunBore >= 0 && this.time - ac.tunT < 0.5 ? tunnelOnBore(p.x, p.z, ac.tunBore) : null;
    const t = mem && mem.out < 1 && Math.abs(mem.lat) < mem.hw + 60 && p.y > mem.deck - 60 && p.y < mem.ceil + 80 ? mem : tunnelAt(p.x, p.z, true, 4.5, 0);
    if (!t || t.open) return false;      // 46.04：露天段沒有拱頂，照一般撞地處理
    if (t !== mem && (p.y < t.deck - 2 || p.y > t.ceil + 3.5 || groundHeight(p.x, p.z) <= 60)) return false;
    // 45.45（隧道加高到 30 m，洞口附近拱頂露出山體）：剛才不在隧道裡、從外面撞上露出來的外殼（拱頂上、牆外）：照一般撞地處理（彈回空中），不要被拉進隧道
    if (t !== mem && groundHeight(p.x, p.z) < p.y + 1 && (Math.abs(t.lat) > t.hw || p.y > tunnelCeil(t) - 0.5)) return false;
    const st = ac.state, nx = -t.dz, nz = t.dx;      // 斷面的橫向（lat 增加的方向）
    const LM = t.hw - 3;      // 機體中心離牆至少 3 m【提案】
    _col.set(0, 0, 0);
    if (Math.abs(t.lat) > LM) { const sg = Math.sign(t.lat); const d = sg * LM - t.lat; p.x += nx * d; p.z += nz * d; _col.x -= sg * nx; _col.z -= sg * nz; }
    const lat = Math.max(-LM, Math.min(LM, t.lat)), top = tunnelCeil(t, lat) - 2.5, bot = t.deck + 2.5;
    if (p.y > top) { p.y = top; _col.y -= 1; } else if (p.y < bot) { p.y = bot; _col.y += 1; }
    if (_col.lengthSq() < 1e-6) _col.set(0, 1, 0); else _col.normalize();
    const v = st.vel, vn = v.dot(_col);
    if (vn < 0) v.addScaledVector(_col, -1.4 * vn);      // 沿撞擊面反彈
    const ax = Math.sign(v.x * t.dx + v.z * t.dz) || 1;      // 往原本前進的那一頭導正
    const spd = Math.max(ac.def.minControllableSpeed * 1.5, st.speed * 0.85);
    // 45.31（任務線測試回報：反彈後橫向速度太大，無敵時間內飄到對面牆、3 秒後再撞一次）：機頭直接對準隧道方向，
    //   只留一點點往中線的橫向速度（離中線 10 m 約 1.5°），不操作也會沿著隧道飛
    const lat2 = (p.x - t.cx) * nx + (p.z - t.cz) * nz, inw = Math.max(-0.03, Math.min(0.03, -lat2 * 0.0025));
    _acc.set(t.dx * ax + nx * inw, 0, t.dz * ax + nz * inw).normalize();
    const pitch = Math.max(-2, Math.min(2, ((t.deck + t.ceil) / 2 - p.y) * 0.3));      // 往斷面中間的高度微微抬／壓機頭（度）
    st.setHeading((Math.atan2(_acc.x, -_acc.z) / DEG + 360) % 360, pitch);
    st.vel.copy(st.fwd).multiplyScalar(spd); st.speed = spd;
    st.pitchRate = st.rollRate = st.yawRate = 0; st.stalled = false;
    if (this.time >= ac.invulUntil) {
      this.emit({ type: 'explosion', pos: p.clone(), size: 0.9 });
      this.hurtPlayer(this.diff.collideDamage, '墜毀');
      ac.invulUntil = this.time + 3;
    }
    ac.bumpCd = Math.max(ac.bumpCd, 0.5);
    return true;
  }
  hurtPlayer(frac: number, cause: string, other: Aircraft | null = null): boolean {
    const pl = this.player;
    if (!pl.alive || this.godMode || this.cheats.noDamage || this.time < pl.invulUntil) return false;
    pl.hp -= pl.maxHp * frac;
    pl.lastHitTime = this.time;
    this.emit({ type: 'damage', target: pl, amount: pl.maxHp * frac, source: other, cause: 'IMPACT' });
    if (pl.hp <= 0.01 || frac >= 1) { this.destroy(pl, other, cause); return true; }
    return false;
  }
  /** AI 機體因相撞受損 */
  private bump(ac: Aircraft, amount: number, other: Aircraft) {
    if (!ac.alive) return;
    amount *= this.story.damageMul(ac);
    ac.hp -= amount; ac.lastHitTime = this.time; ac.lastHitBy = other;
    this.emit({ type: 'damage', target: ac, amount, source: other, cause: 'IMPACT' });
    if (ac.hp <= 0) this.destroy(ac, other, '空中相撞');
  }

  destroy(victim: Aircraft, killer: Aircraft | null, cause: string) {
    if (!victim.alive) return;
    victim.alive = false; victim.hp = 0; victim.destroyedAt = this.time;
    victim.killedBy = killer ? killer.name : ''; victim.cause = cause;
    if (killer) { killer.stats.kills++; if (killer.isPlayer) this.score += this.valueOf(victim); }
    const who = killer ? `${killer.name} 以 ${cause} 擊墜 ${victim.callsign}${victim.pilot ? '「' + victim.pilot + '」' : ''}（${victim.def.shortName}）` : `${victim.callsign} ${cause}`;
    this.say(victim.faction === 'enemy' ? 'kill' : 'loss', who);
    this.emit({ type: 'destroyed', victim, killer, cause, pos: victim.pos.clone(), vel: victim.vel.clone() });
    this.rec.kill(this, victim, killer, cause);
    for (const a of this.aircraft) if (a.target === victim) { a.target = null; a.weapons.locks.length = 0; }
    for (const g of this.ground) if (g.target === victim) g.target = null;
    for (const m of this.missiles) if (m.target === victim) m.target = null;
    this.story.onDestroyed(victim, killer);
    this.sw.onKill(victim, killer);
  }

  /**
   * 第 44.59 版（使用者回報：機砲打 ANZU 的部件沒什麼傷害）：本體的命中判定球比實際機身鼓很多，
   *   瞄準背上部件的子彈常先碰到判定球、算成打到本體（機砲減傷 98%）。打到判定球時沿彈道往前看「判定球直徑」這麼遠，
   *   路上有活著、可被選取的部件就算打中那個部件（取最先碰到的）；沒有才算打到本體
   */
  private _pbDir = new THREE.Vector3(); private _pbEnd = new THREE.Vector3();
  private partBehindProxy(p0: THREE.Vector3, p1: THREE.Vector3, proxy: Aircraft, rOf: (q: Aircraft) => number): Aircraft | null {
    const d = this._pbDir.subVectors(p1, p0); const len = d.length(); if (len < 1e-6) return null; d.divideScalar(len);
    const reach = len + proxy.radius * 2, end = this._pbEnd.copy(p0).addScaledVector(d, reach);
    let best: Aircraft | null = null, bestT = 1e9;
    for (const q of this.ground) {
      const bq = q as any;
      if (!bq.bossPart || bq.isHull || !q.alive || !q.active) continue;
      if (this.s2 && (this.s2 as any).partAllowed && !(this.s2 as any).partAllowed(q)) continue;      // 這個階段打不壞的部件不擋子彈（照舊算打到本體）
      const r = rOf(q);
      if (!segmentSphere(p0, end, q.pos, r)) continue;
      const t = _tmpV.subVectors(q.pos, p0).dot(d);
      if (t < bestT) { bestT = t; best = q; }
    }
    return best;
  }

  /** 第 41.37 版：飛彈、機砲彈、電磁砲彈、熱焰彈的移動與命中（從 step 拆出來；空拍機模式時只跑這一段） */
  stepProjectiles(dt: number) {
    const ch = this.cheats;
    // 45.56（導演：房子打壞了沒有垮）：倒塌動畫移到這裡。原本在 step()，空拍機模式（遊戲暫停、武器可用）只跑 stepProjectiles，
    //   建築、橋耐久歸零了卻永遠停在倒塌進度 0（只有焦黑），要回到正常飛行才會倒
    if (this.destructOn) {
      DESTRUCT.update(dt); TREE_BURN.update(dt);
      // 45.31：可破壞建築：屋頂上的城市防空跟著倒塌的建築落到瓦礫堆上（不會浮在半空）。45.89：原本只在任務模式做，改成第三關每個模式都做
      for (const g of this.ground) { if (!(g as any).cityDef || !g.alive) continue; const top = terrainHeight(g.state.pos.x, g.state.pos.z) + (g.kind === 'sam' ? 3 : 2.5); if (g.state.pos.y > top + 0.5) g.state.pos.y = Math.max(top, g.state.pos.y - 40 * dt); }
    }
    // ---- 飛彈 ----
    this.hitList = this.ground.length || this.hitProxies.length ? [...this.aircraft, ...this.ground, ...this.hitProxies] : this.aircraft;      // 飛彈近炸與機砲命中：飛機＋地面與艦艇
    const hold = ch.freezeAll || !!this.cine;      // 第 43.03 版：演出中飛彈、機砲彈、電磁砲彈、熱焰彈也暫停
    if (!hold) for (const m of this.missiles) if (m.alive) m.update(dt, this);
    this.missiles = this.missiles.filter((m) => {
      if (m.alive) return true;
      this.emit({ type: 'missileEnd', missile: m });
      this.rec.missileEnd(this, m);
      if (!(m as any).cineCut) this.story.onMissileEnd(m);
      return false;
    });

    // ---- 機砲彈 ----
    if (!hold) for (const b of this.bullets) {
      b.age += dt;
      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      if (b.age > ((b as any).life ?? GUN.life)) { b.alive = false; continue; }
      for (const ac of this.hitList) {
        if (!ac.active || ac.faction === b.owner.faction || this.aceImmuneTo(ac, b.owner)) continue;
        if ((ac as any).bossPart && (ac as any).isHull && !(ac as any).proxyOf) continue;      // 第 44.59 版（使用者回報：機砲打部件沒傷害）：ANZU 本體那一顆 150 m 的大球會先把整架包住，子彈全算成打到本體（減傷 98%）；本體改由命中判定球（hitProxies）負責
        if (segmentSphere(b.prev, b.pos, ac.pos, ac.radius * 1.1 * (b.owner.isPlayer ? GUN.playerHitMul : 1))) {
          const hitAc = (ac as any).proxyOf ? this.partBehindProxy(b.prev, b.pos, ac, (q) => q.radius * 1.1 * (b.owner.isPlayer ? GUN.playerHitMul : 1)) || ac : ac;
          b.alive = false; b.owner.stats.gunHits++;
          this.emit({ type: 'gunHit', pos: b.pos.clone(), target: hitAc, owner: b.owner });
          this.damage(hitAc, GUN.damage * (b.owner.isPlayer ? GUN.playerDamageMul : 1), b.owner, 'GUN');
          break;
        }
      }
      if (b.alive && this.sweepSolid(b.prev, b.pos, _sw) >= 0) { b.pos.copy(_sw); b.alive = false; this.emit({ type: 'splash', pos: b.pos.clone() }); }      // 45.81：一步之間穿過的建築也擋
      if (b.alive && b.pos.y <= this.solidTop(b.pos.x, b.pos.y, b.pos.z)) { b.alive = false; this.emit({ type: 'splash', pos: b.pos.clone() }); }      // 45.44：會議中心也擋子彈
    }
    this.bullets = this.bullets.filter((b) => b.alive);

    // ---- 電磁砲彈：直線高速飛行，命中判定半徑 = fuseRadius + 機身半徑 ----
    if (!hold) for (const b of this.slugs) {
      b.age += dt;
      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      if (b.age > b.def.life) { b.alive = false; continue; }
      for (const ac of this.hitList) {
        if (!ac.active || ac.faction === b.owner.faction || this.aceImmuneTo(ac, b.owner)) continue;
        if ((ac as any).bossPart && (ac as any).isHull && !(ac as any).proxyOf) continue;      // 第 44.59 版：電磁砲同上（本體由命中判定球負責）
        if (segmentSphere(b.prev, b.pos, ac.pos, (b.def.fuseRadius + ac.radius * 0.6) * (b.owner.isPlayer ? Math.sqrt(Math.max(0.01, COMMON.emlArea)) : 1))) {      // 第 41.45 版：玩家的電磁砲命中面積倍率可調（預設 3 倍）
          const eR = b.owner.isPlayer ? Math.sqrt(Math.max(0.01, COMMON.emlArea)) : 1;
          const hitAc = (ac as any).proxyOf ? this.partBehindProxy(b.prev, b.pos, ac, (q) => (b.def.fuseRadius + q.radius * 0.6) * eR) || ac : ac;
          b.alive = false; b.owner.stats.mslHits++;
          this.emit({ type: 'railHit', pos: hitAc.pos.clone(), target: hitAc, owner: b.owner });
          this.emit({ type: 'explosion', pos: hitAc.pos.clone(), size: 0.8, missile: true });
          this.damage(hitAc, b.def.damage, b.owner, b.def.name);
          break;
        }
      }
      if (b.alive && this.sweepSolid(b.prev, b.pos, _sw) >= 0) { b.pos.copy(_sw); b.alive = false; this.emit({ type: 'explosion', pos: b.pos.clone(), size: 0.5, missile: true }); }      // 45.81
      if (b.alive && b.pos.y <= this.solidTop(b.pos.x, b.pos.y, b.pos.z)) { b.alive = false; this.emit({ type: 'explosion', pos: b.pos.clone(), size: 0.5, missile: true }); }
    }
    this.slugs = this.slugs.filter((b) => b.alive);

    if (!hold) for (const f of this.flares) f.update(dt);
    this.flares = this.flares.filter((f) => f.alive);
    if (!hold) this.sw.update(dt);      // 第 44.19 版：特殊兵裝（空拍機模式也會跑這一段）

  }
  step(dt: number) {
    this.time += dt;
    if (this.nukeWaves.length) this.updateNukeWaves(dt);
    if (this.mushrooms.length) this.updateMushrooms(dt);
    if (this.blasted.size) this.updateBlast(dt);
    const st = this.roster.settings;

    // ---- 劇情導演：劇情模式由它決定波次進場；另外負責台詞、戰術分工與配樂 ----
    PERF.pb('sim.story');
    if (!(this.cheats.freezeAll && this.s2)) this.story.update(dt);      // 第 42.15 版：「停止所有物件」時 Stingray（移動、部件、防空、震盪束）也停住
    // ---- MissionDirector（非劇情模式）：場上敵機夠少、或距上一波夠久，就讓下一波進場 ----
    if (this.story.story || this.freeFlight) { /* 波次由劇情導演生成，不會和舊規則重複生成；自由飛行沒有敵機 */ }
    else if (this.wave === 0) {
      if (this.time >= this.firstWaveDelay && !this.result) {
        const e = this.waveEntry(0, st.altitude);
        const list = this.spawnWave(0, e.c, e.heading);
        const brg = 90;
        this.emit({ type: 'wave', wave: 1, count: list.length, reason: '開場', first: true, dir: ['north', 'east', 'south', 'west'][Math.round(brg / 90) % 4], lead: list.find((x) => x.ace), last: this.roster.waves.length === 1 });
      }
    } else if (this.wave < this.roster.waves.length && !this.result) {
      if (this.enemiesOnField() <= st.nextWaveRemain) this.nextWave('場上敵機已減少');
      else if (st.waveInterval > 0 && this.time - this.lastWaveTime >= st.waveInterval) this.nextWave('時間已到');
    }

    PERF.pe('sim.story');
    this.updateStealth(dt);
    this.updateBooms(dt);
    // ---- AI 決策 ----
    PERF.pb('sim.ai');
    this.updateContact();
    for (const ac of this.aircraft) if (ac.active && ac.ai && !this.frozen(ac)) ac.ai.update(dt);
    PERF.pe('sim.ai');
    if (this.playerManual && this.player.ai && this.player.active && !this.frozen(this.player)) this.playerManual(this.player);      // 第 43.78 版：自動飛行中玩家的操作蓋在 AI 上面（玩家優先）
    PERF.pb('sim.ground'); if (!this.cheats.freezeAll && !this.cine) updateGround(this, dt); PERF.pe('sim.ground');      // 第 43.03 版：演出中地面與艦艇也暫停

    // ---- 玩家目標自動補選 ----
    const pl = this.player;
    // 選定的目標超出可選擇距離（35,000 ft）：立刻解除（不保留到 HUD 框的 38,000 ft），再依下面的規則補選
    //（AI 代飛玩家的機體時不套用：AI 會自己挑遠處的目標追過去）
    if (!pl.ai && pl.target && pl.target.active && pl.target.pos.distanceToSquared(pl.pos) > this.selectRange(pl) ** 2) { pl.target = null; pl.weapons.locks.length = 0; }
    if (pl.alive && !pl.ai && (!pl.target || !pl.target.active)) {
      pl.target = null;
      // 目標被擊墜、消失或超出距離：自動補選目前兵裝鎖得到的目標裡最靠近畫面中央的（空中、地面不分）
      const hs = this.sortTargets(pl, this.selectableFor(pl));
      if (hs.length) {
        pl.target = hs[0];
        this.emit({ type: 'targetChange', target: pl.target });
      }
    }

    // ---- 飛行、武器、反制 ----
    PERF.pb('sim.flight');
    const ch = this.cheats;
    for (const ac of this.aircraft) {
      if (!ac.active) continue;
      // 作弊：凍結在空中（不飛、不開火）。第 41.10 版：凍結期間速度當作 0（存起來，解凍時還原）——
      // 原本速度留著，飛彈與機砲的前置量照「還在飛」去算，瞄準目標前方幾百公尺，一發也打不中靜止的目標
      if (this.frozen(ac)) {
        const f = ac as Aircraft & { frozenVel?: THREE.Vector3; frozenSpeed?: number };
        if (!f.frozenVel) { f.frozenVel = ac.vel.clone(); f.frozenSpeed = ac.state.speed; }
        ac.vel.set(0, 0, 0); ac.prevVel.set(0, 0, 0); ac.accel.set(0, 0, 0);
        continue;
      } else if ((ac as any).frozenVel) {
        const f = ac as Aircraft & { frozenVel?: THREE.Vector3; frozenSpeed?: number };
        ac.vel.copy(f.frozenVel!); ac.prevVel.copy(f.frozenVel!); if (f.frozenSpeed !== undefined) ac.state.speed = f.frozenSpeed;
        f.frozenVel = undefined;
      }
      if (ac.isPlayer) {
        ac.weapons.lockMul = ch.lockMul; ac.weapons.mslSpeedMul = ch.mslSpeedMul;
        if (this.m3 && this.m3.fx.sensor > this.time) ac.weapons.lockMul = 0.001;      // 第 45.29 版：Hastur 的雷射打壞感測器：暫時無法鎖定
        if (ch.noMslCooldown) for (const sl of ac.weapons.slots) sl.rails.fill(0);
        if (ch.infMissiles) for (const sl of ac.weapons.slots) sl.ammo = Math.max(sl.ammo, sl.maxAmmo);
        if (ch.infFlares) ac.flares = Math.max(ac.flares, ac.def.flareCount);
        if (ch.noFlareCooldown) ac.flareCooldown = 0;
      }
      ac.prevVel.copy(ac.vel);
      const emp = this.nukeInterference(ac);
      const powerDropout = this.nukePowerDropout(ac, emp);
      const attitudeEmp = ac.def.flyByWire ? emp : 0;
      const response = 1 - 0.75 * attitudeEmp;
      const gust = attitudeEmp > 0 ? this.nukeGust(ac, dt) : null;
      const disturbance = Math.sqrt(attitudeEmp);
      const input = emp > 0 ? {
        ...ac.input,
        pitch: clamp(ac.input.pitch * response + (gust?.x ?? 0) * 1.5 * disturbance, -1, 1),
        roll: clamp(ac.input.roll * response + (gust?.z ?? 0) * 2.1 * disturbance, -1, 1),
        yaw: clamp(ac.input.yaw * response + (gust?.y ?? 0) * 1.8 * disturbance, -1, 1),
        autoLevel: ac.input.autoLevel && attitudeEmp < 0.08,
        throttle: ac.input.throttle * (powerDropout === 'throttle' ? 1 - 0.8 * emp : 1),
        brake: ac.input.brake * (powerDropout === 'brake' ? 1 - 0.8 * emp : 1),
      } : ac.input;
      { const fm = this.sw.flight(ac, input); if (fm) stepFlight(ac.state, fm.def, fm.input, dt); else stepFlight(ac.state, ac.def, input, dt); }      // 第 44.19 版：特殊兵裝的狀態（霜鎖、極限解放…）
      this.sw.afterFlight(ac, dt);
      if (ac.blastDrift.lengthSq() > 0) {
        ac.pos.addScaledVector(ac.blastDrift, dt);
        ac.blastDrift.multiplyScalar(Math.exp(-dt * 1.35));
      }
      // 加速度：由前後兩幀的速度差估計並平滑，讓機砲前置量能預測轉彎中的目標
      if (dt > 1e-5) { _acc.subVectors(ac.vel, ac.prevVel).multiplyScalar(1 / dt); ac.accel.lerp(_acc, Math.min(1, dt * 8)); }
      ac.flareCooldown = Math.max(0, ac.flareCooldown - dt);
      if (ac.cmdFlare) deployFlares(ac, this, ac.coverFor);
      ac.weapons.update(dt, this);
    }

    // ---- 第 43.02 版：演出前後的編隊鎖定（Director.afterFlight：Cerberus 在登場演出結束前維持隊形）----
    (this.story as any).afterFlight?.(dt);
    PERF.pe('sim.flight'); PERF.pb('sim.collide');
    // ---- 碰撞：地表／海面 ----
    for (const ac of this.aircraft) {
      if (!ac.active || this.frozen(ac)) continue;
      ac.bumpCd = Math.max(0, ac.bumpCd - dt);
      if ((ac as any).noTerrain) continue;      // 第 45.29 版：Hastur 由關卡導演避開地形（穿過隧道）
      const p = ac.pos;
      // 45.81：這一步之間穿過的建築、橋墩也算撞到（位置回到撞到的那一點）
      if (this.destructOn && !this.frozen(ac)) { _swA.copy(p).addScaledVector(ac.state.vel, -dt); if (this.sweepSolid(_swA, p, _sw) >= 0) p.copy(_sw); }
      const ground = this.solidTop(p.x, p.y, p.z);      // 45.28：橋照立體形狀（橋下、索之間穿得過）；第 45.29 版：國際會議中心（不在地形資料裡）也會撞
      if (ac.isPlayer && terrainMap() === 'D03') {      // 45.41：記住玩家這一刻在哪一管隧道裡（撞擊時用來拉回隧道）
        const tn = tunnelAt(p.x, p.z, true, 0, 0);
        if (tn && !tn.open && Math.abs(tn.lat) < tn.hw && p.y > tn.deck - 1 && p.y < tn.ceil) { ac.tunBore = tn.bore; ac.tunT = this.time; }
      }
      if (p.y > ground + 2) continue;      // 機體中心離地表 2 公尺（約 6 ft）以內才算撞上，可以貼著海面 30 ft 飛行
      if (ac.isPlayer && this.tunnelBounce(ac)) continue;      // 45.29（導演）：隧道裡撞牆、撞頂：在隧道裡反彈，3 秒無敵
      if (ac.isPlayer && this.diff.crashDamage < 1) {
        // 玩家撞地不一定直接墜毀：依難度扣耐久，並把機體彈回空中、機鼻抬起
        if (ac.bumpCd <= 0 && !this.hurtPlayer(this.diff.crashDamage, '墜毀')) {
          const st = ac.state, spd = Math.max(ac.def.minControllableSpeed * 1.5, st.speed * 0.8);
          st.setHeading((Math.atan2(st.vel.x, -st.vel.z) / DEG + 360) % 360, 14);
          st.vel.copy(st.fwd).multiplyScalar(spd); st.speed = spd;
          st.pitchRate = st.rollRate = st.yawRate = 0; st.stalled = false;
          ac.bumpCd = 1.5;
          this.emit({ type: 'explosion', pos: p.clone(), size: 0.9 });
        }
        if (ac.alive) p.y = ground + 12;
        continue;
      }
      this.emit({ type: 'explosion', pos: p.clone(), size: 2.2 });
      const forced = ac.lastHitBy && this.time - ac.lastHitTime < 6;
      this.destroy(ac, forced ? ac.lastHitBy : null, forced ? '迫使墜毀' : '墜毀');
    }
    // ---- 碰撞：機體互撞。同陣營互相穿透（玩家不會撞僚機、敵機不會撞敵機），只有敵我之間才會相撞 ----
    for (let i = 0; i < this.aircraft.length; i++) {
      const a = this.aircraft[i]; if (!a.active) continue;
      for (let j = i + 1; j < this.aircraft.length; j++) {
        const b = this.aircraft[j]; if (!b.active || a.faction === b.faction) continue;
        const r = a.bodyRadius + b.bodyRadius;
        if (a.pos.distanceToSquared(b.pos) >= r * r) continue;
        if (a.bumpCd > 0 || b.bumpCd > 0) continue;
        this.emit({ type: 'explosion', pos: a.pos.clone(), size: 1.4 });
        a.bumpCd = b.bumpCd = 1.2;
        for (const [x, y] of [[a, b], [b, a]] as [Aircraft, Aircraft][]) {
          if (x.isPlayer) this.hurtPlayer(this.diff.collideDamage, '空中相撞', y);        // 玩家：依難度受損
          else if (y.isPlayer) this.bump(x, x.maxHp * 0.6, y);                             // 被玩家撞到的敵機：重創但不一定墜毀
          else this.bump(x, Math.max(x.def.maxHP * 0.9, 80), y);                           // AI 之間（僚機對敵機）：以一般機體的耐久計算
        }
      }
    }

    // ---- 第 42.11 版：撞上 Stingray 本體（機身的命中判定球）：推回球面外；玩家依難度扣耐久，Stingray 本體也受撞擊傷害 ----
    if (this.s2 && this.hitProxies.length) {
      const S2C = this.s2.collideCfg;
      for (const ac of this.aircraft) {
        if (!ac.active || ac.faction === 'enemy' || this.frozen(ac)) continue;
        for (const h of this.hitProxies) {
          if (!h.active) continue;
          const r = h.radius + ac.bodyRadius, d2 = ac.pos.distanceToSquared(h.pos);
          if (d2 >= r * r) continue;
          const n = _col.subVectors(ac.pos, h.pos); const dn = Math.sqrt(d2);
          if (dn < 1e-3) n.set(0, 1, 0); else n.multiplyScalar(1 / dn);
          ac.pos.copy(h.pos).addScaledVector(n, r + 0.5);
          const st = ac.state, vn = st.vel.dot(n); if (vn < 0) st.vel.addScaledVector(n, -1.6 * vn);      // 速度沿法線反彈（往外）
          if (ac.bumpCd <= 0) {
            ac.bumpCd = 1.2;
            this.emit({ type: 'explosion', pos: ac.pos.clone(), size: 1.4 });
            if (ac.isPlayer) { if (this.s2.stage === 'end') { const pl = this.player; if (pl.alive && !this.godMode && !this.cheats.noDamage) { pl.hp = Math.max(pl.maxHp * 0.05, pl.hp - pl.maxHp * this.diff.collideDamage); pl.lastHitTime = this.time; this.emit({ type: 'damage', target: pl, amount: pl.maxHp * this.diff.collideDamage, source: this.s2.hull, cause: 'IMPACT' }); } } else this.hurtPlayer(this.diff.collideDamage, '撞上 Stingray', this.s2.hull);      // 【提案】擊落後的結尾：照樣受損，但不會因此墜毀（勝利後不變成任務失敗）
              if (this.s2.stage !== 'end' && this.s2.hull.alive) this.damage(this.s2.hull, S2C.hullDamage, ac, 'RAM'); }      // 第 45.03 版：擊落後撞上去，玩家一樣受損
          }
          break;
        }
      }
    }
    PERF.pe('sim.collide');
    PERF.pb('sim.projectiles'); this.stepProjectiles(dt); PERF.pe('sim.projectiles');

    // ---- 威脅資訊（HUD 警告與 AI 迴避用）----
    for (const ac of this.hitList) { ac.incoming.length = 0; ac.lockedBy = 0; ac.lockingBy = 0; }
    for (const m of this.missiles) if (m.target && m.alive && !(m as any).swStealth) m.target.incoming.push(m);      // 第 44.19 版：PHANTOM 前段偵測不到
    for (const ac of this.aircraft) {
      if (!ac.active) continue;
      for (const l of ac.weapons.locks) { if (l.locked) l.target.lockedBy++; else l.target.lockingBy++; }
    }

    // ---- 作戰區邊界（玩家）----
    if (pl.alive && !this.result) {
      const r = arenaDist(pl.pos.x, pl.pos.z);
      if (this.s2 && !this.freeFlight) { if (r > ARENA_HALF && !this.resupply && this.s2.stage !== 'end') { this.resupply = true; this.s2.onResupplyOut(); this.emit({ type: 'resupply' }); } }
      else if (r > arenaLimits(this.wideArea).hard) {
        this.outOfAreaTimer += dt;
        if (this.outOfAreaTimer > 15) { this.finish('defeat', '脫離作戰區域'); }
      } else this.outOfAreaTimer = 0;
    }

    // ---- 勝敗 ----
    if (!this.result) {
      if (!pl.alive && !(this.s2 && this.s2.stage === 'end')) this.finish('defeat', pl.cause === '墜毀' ? '玩家墜毀' : `玩家遭 ${pl.killedBy || '不明原因'} 擊墜`);
      else if (this.freeFlight || this.s2 || this.m3) { /* 自由飛行：不會結束；第二關、第三關任務：勝敗由關卡導演決定 */ }
      else if (this.wave >= this.roster.waves.length) {
        // 所有波次都已進場後：任務目標（TGT）全數擊墜即勝利；若完全沒有 TGT，則需全數擊墜
        const tg = this.enemies.filter((e) => e.tgt);
        if ((tg.length ? tg : this.enemies).every((e) => !e.alive)) this.finish('victory', tg.length && tg.length < this.enemies.length ? '任務目標全數擊墜' : '敵機全數擊墜');
      }
    }
    this.rec.update(this);
  }

  /** 音爆（第 41.45 版）：速度突破 boomMach（預設 1.0，音速以 340 m/s 計）的那一刻觸發一次；降回 boomReset 以下才重新準備 */
  private lastBooms: { t: number; p: THREE.Vector3 }[] = [];
  private updateBooms(dt: number) {
    for (const ac of this.aircraft) {
      ac.boomT += dt;
      if (!ac.active || (ac as any).bossPart) continue;      // 第 42.11 版：Stingray（部件與命中球）不套音爆
      const mach = ac.state.speed / 340;
      if (mach < COMMON.boomReset && ac.boomT > 20) ac.boomArmed = true;      // 第 42.14 版（使用者：音爆後面還有兩三次較弱的）：速度在音速上下擺動時會一直重新觸發——觸發後 20 秒內不再準備
      else if (ac.boomArmed && mach >= COMMON.boomMach) {
        ac.boomArmed = false; ac.boomT = 0;
        // 第 42.23 版（使用者：音爆後面的第二、第三爆要拿掉）：剩下的來源是僚機——編隊一起加速，玩家音爆後幾秒內僚機也各自突破音速，
        //   各炸一次（距離遠一點，所以聽起來是較弱的第二、第三爆）。6 秒內、4 km 內已經有一次音爆，就不再出聲、不再出現音爆雲
        //   玩家自己的音爆一定有；其他飛機在玩家 4 km 內、玩家也接近音速時（玩家馬上要炸、或剛炸過）也不出聲
        const pl = this.player, plNear = !ac.isPlayer && pl.active && pl.pos.distanceToSquared(ac.pos) < 4000 * 4000 && pl.state.speed / 340 >= COMMON.boomReset;
        const near = !ac.isPlayer && (plNear || this.lastBooms.some((b) => this.time - b.t < 6 && b.p.distanceToSquared(ac.pos) < 4000 * 4000));
        if (!near) { this.emit({ type: 'sonicBoom', ac, pos: ac.pos.clone(), dir: ac.state.fwd.clone(), vel: ac.state.vel.clone() }); this.lastBooms.push({ t: this.time, p: ac.pos.clone() }); }
        if (this.lastBooms.length > 8) this.lastBooms.shift();
      }
    }
  }
  /** 匿蹤機（第 41.45 版）：離玩家越遠，越容易從雷達上消失、消失得越久、判定得越頻繁（參數在 COMMON 的 stealth*） */
  isStealth(ac: Aircraft) { return ac.stealth || ac.pilot === 'TYRANT' || !!ac.def.stealth; }
  private updateStealth(dt: number) {
    const pl = this.player, C = COMMON;
    for (const ac of this.aircraft) {
      if (ac.cloakManual) continue;      // 第 42 版：由關卡導演控制
      if (!ac.active || ac.faction === pl.faction || !this.isStealth(ac)) { ac.cloakT = 0; continue; }
      const dft = ac.pos.distanceTo(pl.pos) * 3.28084;
      const t = clamp((dft - C.stealthNearFt) / Math.max(1, C.stealthFarFt - C.stealthNearFt), 0, 1);
      if (ac.cloakT > 0) {
        ac.cloakT -= dt;
        if (ac.cloakT <= 0) { ac.cloakT = 0; ac.cloakNext = C.stealthGapNear + (C.stealthGapFar - C.stealthGapNear) * t; this.emit({ type: 'decloak', ac }); }
        continue;
      }
      ac.cloakNext -= dt;
      if (ac.cloakNext > 0) continue;
      ac.cloakNext = C.stealthGapNear + (C.stealthGapFar - C.stealthGapNear) * t;
      if (dft > C.stealthNearFt && Math.random() < C.stealthChanceMin + (C.stealthChanceMax - C.stealthChanceMin) * t) {      // 第 41.48 版：最近～最遠的機率線性內插
        ac.cloakT = C.stealthDurMin + (C.stealthDurMax - C.stealthDurMin) * t;
        this.emit({ type: 'cloak', ac });
      }
    }
  }

  /** 第 42 版：關卡導演直接結束任務 */
  endMission(r: 'victory' | 'defeat', reason: string) { if (!this.result) this.finish(r, reason); }
  private finish(r: 'victory' | 'defeat', reason: string) {
    this.result = r; this.resultTime = this.time; this.resultReason = reason;
    this.rec.finish(this, r);
    this.emit({ type: 'result', result: r });
    this.story.onResult(r, reason);
  }

  /** 擊墜分數 */
  valueOf(ac: Aircraft) { if ((ac as any).ysTrueAlly) return 0;      // 第 45.29 版：Yellow Sigh 控制中的友軍不算戰果
    if ((ac as any).ground) return (ac as GroundUnit).kind === 'sam' ? 150 : (ac as GroundUnit).kind === 'aagun' ? 100 : 0; return Math.round((ac.def.maxSpeed * 0.6 + ac.def.pitchRate * 4) / 10) * 10 * (ac.ace ? 2 : 1); }

  /** 正在追蹤指定目標的飛彈數 */
  missilesOn(t: Aircraft) { let n = 0; for (const m of this.missiles) if (m.target === t) n++; return n; }
}
