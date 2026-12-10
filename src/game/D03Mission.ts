import * as THREE from 'three';
import type { Sim } from './Sim';
import { Aircraft } from './Aircraft';
import { GroundUnit } from './Ground';
import { Missile } from '../combat/WeaponSystem';
import { WEAPONS } from '../data/weapons';
import { AIRCRAFT, AircraftDefinition } from '../data/aircraft';
import { newEnemyUnit } from '../data/roster';
import { terrainHeight, groundHeight } from '../world/terrain';
import { M3_TUNNEL, M3_CENTER, m3TunnelInside, m3CenterTop } from './m3Geo';
import type { PilotGoal } from './s2state';

/**
 * 第 45.29 版：第三關任務「淡水河口保衛戰 DEFENSE OF THE ESTUARY」的關卡導演（導演的規格《Azure_Requiem_Tamsui_Estuary_Defense.md》v1.0）。
 *
 * 整場只有一架敵機：UFO-NULL「Hastur」（超 AI、無人）。流程（missionPhase，固定順序，不會被傷害進度跳過）：
 *   contact 不明接觸 → ys1 Yellow Sigh 首輪（固定 45 秒，河口防衛部隊暫時攻擊玩家）→ chase 脫離、往南 → tunnel 觀音山隧道
 *   → ambush 出隧道後側面伏擊 → city 保護國際會議中心（城市 Yellow Sigh 反覆、能力逐段開放）→ down 擊墜 → end
 * 能力（abilityStage）由 Hastur 的累計損傷每 10% 解鎖一項（和 missionPhase 分開；規格 2.3）。
 *
 * Hastur 不用飛行物理：和第二關的 RAVEN 1 一樣由導演直接算位置（afterFlight），才能穿過 25 m 寬的隧道、做出 11G 與 Mach 6 脈衝。
 * 對外介面和 D01 的 Director 相同（Sim 把它當成 story 用）。純邏輯，不碰 DOM。
 * 標【提案】的數值是開發者定的（規格標【待定】的部分），導演可改。
 */

const DEG = Math.PI / 180, FT = 0.3048, G = 9.81, MACH = 340;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const M = (id: string) => 'M3-' + id;

/** 【提案】可調參數（規格標【待定】的數值） */
export const M3 = {
  hasturHp: 1300,            // Hastur 耐久（標準飛彈一發 46）
  preCityCap: 0.3,           // 城市防衛開始前最多能打掉 30%（規格 2.3：必經劇情前的損傷上限；超過的命中只有電漿閃光、不扣血）
  plasmaResist: 0.7,         // 電漿披覆中受到的傷害 -70%
  ys1Sec: 45,                // 首輪 Yellow Sigh（導演確定）
  ysReach: 2,                // 【提案】被控制的防空單位偵測與飛彈射程 ×2（原本 AA 砲 1,067 m／SAM 3,048 m 太近，玩家幾乎碰不到）
  ceilAGL: 2200,             // 【提案】Hastur 一般飛行的高度上限（離地 7,200 ft／2,200 m），追擊時不會飛到雲上
  ysCitySec: 20, ysCityGap: [40, 55] as [number, number], ysCityShare: 0.6,      // 城市 Yellow Sigh：每次 20 秒、間隔 40～55 秒、控制六成的城市防衛單位
  centerHp: 1000,            // 會議中心耐久（飛彈一發 46 → 約 4.6%；機砲一發另計）
  ysCenterCap: 0.12,         // 【提案】每輪 Yellow Sigh 對會議中心的傷害上限（耐久的 12%）
  centerGunMul: 0.15,        // 機砲彈打會議中心的傷害倍率
  evacSec: 300,              // 疏散完成所需秒數（城市防衛開始起算；只影響通訊與假語音 R093 的條件，不是勝利條件）
  cruise: 255, dance: 285, run: 330, maxG: 11, danceG: 6.5,
  tunnel: 250,               // 45.63：隧道裡的速度（原本 290 m/s = 564 kt）。戰機改成真實性能後海平面後燃器極速只有 700～800 kt，落後時追不回來，改成 486 kt（比各機巡航快、軍用推力就追得上）
  pulseMach: 6, pulseSec: 1.5,
  roundSec: [16, 22] as [number, number],        // 能力輪詢：每輪 16～22 秒，從已解鎖的能力挑 3～4 項
  // 45.51（導演指定）：聲音干擾 = 整個遊戲靜音（無線電、UI、音樂、音效），之後斷斷續續地恢復（不斷調整主音量）
  deafSilent: 3,             // 【提案】完全無聲的秒數
  deafRecover: 9,            // 【提案】斷斷續續恢復的秒數（之後回到正常音量）
  // 45.52（導演指定，取代 45.51 的「繞過隧道就失敗」）：鑽隧道這一段（Hastur 進隧道 → 玩家穿出隧道），
  //   Hastur 必須保持在 6,000 ft 以內、而且看得到（沒有山體、建築遮蔽）；超出距離或被遮蔽連續超過 15 秒任務失敗
  chaseDist: 6000 * FT,
  chaseLostSec: 15,
  chaseWarnSec: 4,           // 【提案】跟丟 4 秒時 Spoiler 提醒一次（照標記追回去）
  // 45.51（導演指定）：誤擊友方單位三次任務失敗
  ffLimit: 3,
  ffGap: 2,                  // 【提案】同一個友軍單位 2 秒內被連續打到（機砲一串、同一枚飛彈的爆炸）只算一次
  // 45.53（導演：那些看似合理的保護，到時候要成為玩家的噩夢）：拿掉 45.51 加的控制數量上限，友軍越多 Yellow Sigh 越可怕
  ys1Max: 9999,              // 首輪：離玩家 14 km 內全部
  ysCityMax: 9999,           // 城市：離會議中心 7 km 內的六成（ysCityShare）
  ysCityR: 7000,
  groundVsHastur: 0,      // 45.54（使用者指定）：友軍（地面、艦艇、僚機）打 Hastur 0 傷害，而且根本打不中（見 Sim.hasturDodges）
};

export type M3Phase = 'contact' | 'ys1' | 'chase' | 'tunnel' | 'ambush' | 'city' | 'down' | 'end';
export type M3Ability = 'hud' | 'radar' | 'gauge' | 'laser' | 'audio' | 'visual' | 'blind' | 'pulse' | 'voice';
const ABILITIES: M3Ability[] = ['hud', 'radar', 'gauge', 'laser', 'audio', 'visual', 'blind', 'pulse', 'voice'];

/** Hastur：HUD／雷達用黃色（頭目） */
class HasturAc extends Aircraft { get boss() { return true; } }
/** 國際會議中心：不畫模型（由 ConferenceView 畫建築）、不開火，只是被攻擊的目標 */
export class CenterUnit extends GroundUnit {
  readonly noModel = true;
  readonly m3Center = true;
  constructor(index: number) {
    super('boss', 'ally', index);
    this.def = { ...this.def, id: 'M3:center', displayName: 'CONFERENCE CENTER', shortName: 'CENTER', collisionShape: { type: 'sphere', radius: 95 }, maxHP: M3.centerHp };
    this.callsign = 'CONFERENCE CENTER';
    this.maxHp = this.hp = M3.centerHp;
  }
}

const HASTUR_DEF: AircraftDefinition = (() => {
  const b = JSON.parse(JSON.stringify(AIRCRAFT['Su-47']));
  return {
    ...b, id: 'UFO-NULL', displayName: 'UFO-NULL', shortName: '???', gltf: 'uav', scale: 2.1,      // 【暫代】機體造型另案：先用 UAV 模型放大 2.1 倍（翼展約 19 m，沒有座艙）
    collisionShape: { type: 'sphere', radius: 9 }, role: '超流體飛行器（超 AI、無人）',
    maxHP: M3.hasturHp, flareCount: 0, gunAmmo: 0, supportsPSM: false, psm: null,
    standardMissiles: { allowed: ['MSL'], count: 999 }, specialWeaponSlots: { slots: 0, allowed: [] },
    visualEffectsAnchors: { ...b.visualEffectsAnchors, engines: [[-1.4, 0.2, 3.3], [1.4, 0.2, 3.3]], wingtips: [[-4.4, 0.3, 0.6], [4.4, 0.3, 0.6]], pylons: [] },
  } as AircraftDefinition;
})();
export { HASTUR_DEF };

type Say = { pr?: number; force?: boolean; keep?: boolean; cut?: boolean; clear?: boolean; glitch?: boolean; delay?: number; names?: Record<string, string>; ok?: () => boolean; done?: () => void; jump?: boolean };

export class HasturDirector {
  // ---- 和 D01 導演相同的介面
  story = true;
  music = 0;
  muteKill = new Set<number>();
  S = { name: 'D03 DEFENSE OF THE ESTUARY' };
  get firstWaveAt() { return 1e9; }
  get startAltitude() { return 1200; }
  get tyrantWave() { return -1; }
  get assistChance() { return 0; }
  assist() { return false; }
  cerberusAlive() { return 0; }
  preferTarget(): Aircraft | null { return null; }
  pilotGoal(): PilotGoal | null { return null; }
  onMissileEnd(_m: any) { /* 不用 */ }

  // ---- 公開狀態（HUD、畫面、主程式讀）
  phase: M3Phase = 'contact';
  hastur!: Aircraft;
  center!: CenterUnit;
  centerGround = 0;
  /** 能力解鎖段數 0～9（每 10% 一段） */
  abilityStage = 0;
  identified = false;
  /** Yellow Sigh：正在作用中（null = 沒有）；left = 剩幾秒（遊戲時間，暫停時停止） */
  ys: { left: number; total: number; target: 'player' | 'center' | 'mix'; units: GroundUnit[]; first: boolean; centerHp0: number } | null = null;
  /** 黃金色標定光痕（畫面用）：發動那一刻起約 1.6 秒 */
  ysFlash = -99;
  ysCount = 0;
  evac = 0;                 // 疏散進度 0～1
  barK = 0;                 // 兩條耐久條的顯示（0～1 淡入）
  /** 感知干擾（HUD／畫面／音訊讀）：每項 = 結束的 sim.time；0 = 沒有 */
  fx = { hud: 0, radar: 0, gauge: 0, audio: 0, visual: 0, blind: 0, blindWarn: 0, sensor: 0 };
  /** 雷達假目標（相對 Hastur 的偏移，公尺） */
  fakes: THREE.Vector3[] = [];
  /** 儀表造假的偏移：速度（km/h）、高度（ft） */
  gaugeOff = { spd: 0, alt: 0 };
  /** 戰術雷射（畫面用）：起點、終點、結束時間 */
  laser: { s: THREE.Vector3; e: THREE.Vector3; until: number } | null = null;
  /** Mach 6 脈衝：結束時間 */
  pulseUntil = 0;
  /** 任務標記（HUD 的方向指引）：null = 不顯示 */
  marker: { pos: THREE.Vector3; label: string } | null = null;
  /** 玩家在隧道裡（主程式：鏡頭、亮度；HUD：不畫全盲） */
  playerInTunnel = false;
  /** 隧道裡無線電斷訊的程度 0～1 */
  radioLoss = 0;
  /** 45.51：聲音干擾的主音量倍率（0 = 完全無聲、1 = 正常）與悶住的程度（低通，0～1）；主程式每幀套用到音效、台詞、音樂 */
  deaf = 1;
  deafMuffle = 0;
  private deafSeg = 0; private deafOn = false; private deafLv = 1;
  /** 45.51：誤擊友軍的次數（到 M3.ffLimit 任務失敗）與最後一次的時間（HUD 閃示用） */
  ffCount = 0;
  ffAt = -99;
  private ffLast = new Map<Aircraft, number>();
  /** 45.52：隧道段看不到 Hastur（超出 6,000 ft 或被遮蔽）已經連續幾秒（HUD 倒數用；0 = 看得到） */
  lostT = 0;
  /** 45.52：隧道段的跟丟規則正在作用中（HUD 用） */
  get chaseRule() { return this.phase === 'tunnel' && !this.f.fail; }
  /** 播放記錄：每句台詞真正的來源（假語音的真值；規格 4.1） */
  log: { t: number; id: string; src: string }[] = [];

  private f: Record<string, boolean> = {};
  private t0: Record<string, number> = {};
  private ctl = { mode: 'goto' as 'goto' | 'dance' | 'path' | 'lurk' | 'run' | 'orbit', p: new THREE.Vector3(), spd: 255, g: 6.5, anchor: new THREE.Vector3(), r: 3500, ang: 0, dir: 1, alt: 1500, path: [] as THREE.Vector3[], pi: 0, chk: 0, breakT: 0, breakP: new THREE.Vector3() };
  private estuary: GroundUnit[] = [];
  private city: GroundUnit[] = [];
  private nextYs = 0;
  private nextShot = 0;
  private nextRun = 0;
  private runShots = 0;
  private runHp = 0;
  private plasmaNext = 6;
  private round: { list: M3Ability[]; next: number; end: number } | null = null;
  private lastRound: M3Ability[] = [];
  private spoofGroup = 0;
  private castFirst = new Set<M3Ability>();
  private tunnelState = { inside: false, passed: false, s: 0 };
  private lurk = new THREE.Vector3();
  private ambushSide = 1;
  private sawHit = false;

  constructor(private sim: Sim) {}

  // ------------------------------------------------------------------ 小工具
  private once(k: string) { if (this.f[k]) return false; this.f[k] = true; return true; }
  private get t() { return this.sim.time; }
  private say(ids: string[], o: Say = {}) {
    const list = ids.map(M);
    this.sim.emit({ type: 'scene', ids: list, pr: o.pr ?? 1, force: o.force ?? true, keep: o.keep, cut: o.cut, clear: o.clear, glitch: o.glitch, delay: o.delay, names: o.names ? Object.fromEntries(Object.entries(o.names).map(([k, v]) => [M(k), v])) : undefined, ok: o.ok, done: o.done, jump: o.jump } as any);
    for (const id of ids) this.log.push({ t: this.t, id: M(id), src: /^R0(8[79]|9[13])$/.test(id) || id === 'R041' || id === 'R066' ? 'HASTUR' : 'AUTHENTIC' });
  }
  private setMusic(n: number) { if (this.music !== n) { this.music = n; this.sim.emit({ type: 'music', cue: n }); } }
  private objective(en: string, zh: string) { this.sim.emit({ type: 'objective', en, zh }); }
  get hasturFrac() { return this.hastur ? clamp(this.hastur.hp / this.hastur.maxHp, 0, 1) : 1; }
  get centerFrac() { return this.center ? clamp(this.center.hp / this.center.maxHp, 0, 1) : 1; }
  get dmgPct() { return Math.round(100 * (1 - this.hasturFrac)); }
  active(k: keyof HasturDirector['fx']) { return this.fx[k] > this.t; }
  get ysLeft() { return this.ys ? Math.max(0, this.ys.left) : 0; }

  // ------------------------------------------------------------------ 建立
  setup() {
    const sim = this.sim;
    // 玩家與僚機：關渡上空、往西北飛向河口【提案】（規格的松山機場起飛演出先不做：沒有現成的起飛演出）
    const pl = sim.player, start = { x: 11500, z: 8200, y: 900 }, head = 300;
    const slots = [[0, 0, 0], [55, -3, 35], [-55, -3, 35], [110, -6, 70]];
    const hr = head * DEG, fx = Math.sin(hr), fz = -Math.cos(hr), rx = -fz, rz = fx;
    sim.aircraft.filter((a) => a.faction === 'ally').forEach((a) => {
      const i = a.isPlayer ? 0 : (a.ai as any)?.index ?? 1, s = slots[i] || slots[1];
      a.state.pos.set(start.x + rx * s[0] - fx * s[2], start.y + s[1], start.z + rz * s[0] - fz * s[2]);
      a.state.setHeading(head); a.state.speed = 230; a.state.vel.copy(a.state.fwd).multiplyScalar(230); a.prevVel.copy(a.state.vel);
    });
    void pl;
    // Hastur：西北方外海【提案】，先不出現在雷達上（起飛後的通訊講到才出現）
    const lo = { ...newEnemyUnit(), slot: 'hastur', callsign: 'UNKNOWN', pilot: '', std: 'MSL', sp1: null, sp2: null, aiStyle: 'balanced', tgt: true } as any;
    const h = new HasturAc({ ...HASTUR_DEF }, 'enemy', lo);
    h.ai = null; h.maxHp = h.hp = M3.hasturHp;
    h.plasma = true; h.cloakManual = true; h.stealth = true;
    (h as any).noTerrain = true;      // 由導演負責避開地形（穿過隧道時不能被當成撞山）
    h.state.pos.set(-30000, 2600, -26000); h.state.setHeading(135); h.state.speed = M3.cruise; h.state.vel.copy(h.state.fwd).multiplyScalar(M3.cruise);
    h.spawned = false;
    sim.aircraft.push(h);
    this.hastur = h;
    this.ctl.mode = 'goto'; this.ctl.p.set(-2500, 1500, -1500); this.ctl.spd = M3.cruise;
    // 會議中心與城市防衛
    const c = new CenterUnit(900);
    this.centerGround = groundHeight(M3_CENTER.x, M3_CENTER.z);
    c.state.pos.set(M3_CENTER.x, groundHeight(M3_CENTER.x, M3_CENTER.z) + 45, M3_CENTER.z);      // 命中球心：建築中段
    this.center = c;
    sim.ground.push(c);
    this.city = sim.ground.filter((g) => (g as any).cityDef);      // 45.89：城市防空改成地圖資料（D03.ts 的 d03Ground，三種模式同一份），任務只是拿來用
    // 河口防衛：第三關原有的防空陣地與艦艇（ESTUARY_DEFENSE）
    this.estuary = sim.ground.filter((g) => !this.city.includes(g) && g !== c && (g.kind === 'aagun' || g.kind === 'sam' || g.kind === 'ship'));
    for (const g of [...this.estuary, ...this.city]) (g as any).m3Home = g.callsign;
  }

  // ------------------------------------------------------------------ Sim 的回呼
  /** 國際會議中心的屋頂高（玩家撞建築用）；不在範圍內 = -Infinity */
  buildingTop(x: number, z: number) { return m3CenterTop(x, z, this.centerGround); }
  damageMul(target: Aircraft, source: Aircraft | null = null, cause = ''): number {
    if (target === this.hastur) {
      if (this.phase === 'down' || this.phase === 'end') return 1;
      let k = target.plasmaOn ? 1 - M3.plasmaResist : 1;
      if (source && source.faction === 'ally' && !source.isPlayer) k *= M3.groundVsHastur;
      // 規格 2.3：城市防衛前的損傷上限（超過的命中只有電漿閃光、不扣血）
      if (this.phase !== 'city') { const floor = target.maxHp * (1 - M3.preCityCap); if (target.hp <= floor + 0.01) { this.sim.emit({ type: 'm3Shield', pos: target.pos.clone() } as any); return 0; } }
      return k;
    }
    if (target === this.center) {
      if (this.phase !== 'city') return 0;
      let k = cause === 'GUN' ? M3.centerGunMul : 1;
      // 【提案】每一輪 Yellow Sigh 被控制的友軍最多打掉會議中心 ysCenterCap（避免一輪就把會議中心打掉一半）
      if (source && (source as any).ysTrueAlly && this.ys && this.center.hp <= this.ys.centerHp0 - this.center.maxHp * M3.ysCenterCap) k = 0;
      return k;
    }
    return 1;
  }
  onDamage(target: Aircraft, source: Aircraft | null) {
    const h = this.hastur;
    if (target === h) {
      if (this.phase !== 'city' && this.phase !== 'down' && this.phase !== 'end') { const floor = h.maxHp * (1 - M3.preCityCap); if (h.hp < floor) h.hp = floor; }
      if (source && source.isPlayer && !this.sawHit && this.phase === 'city') { this.sawHit = true; this.say(['R061'], { pr: 2 }); }
      if (this.phase === 'city' && this.hasturFrac < 0.75 && this.once('r062')) this.say(['R062'], { pr: 1 });
      if (this.phase === 'city' && this.hasturFrac < 0.08 && this.once('r100')) this.say(['R100'], { pr: 0.5, cut: false });
      this.abilityStage = clamp(Math.floor(this.dmgPct / 10), 0, 9);
    }
    // 45.51（導演指定）：誤擊友軍（被 Yellow Sigh 控制、暫時被標成敵方的友軍單位；我方武器本來就打不到一般友軍）三次任務失敗
    if (source && source.isPlayer && target !== source && ((target as any).ysTrueAlly || target.faction === 'ally') && this.phase !== 'down' && this.phase !== 'end') this.friendlyHit(target);
    if (target === this.center) {
      if (this.once('c1')) this.say(['R059'], { pr: 1 });
      if (source && (source as any).ysTrueAlly && this.ys) this.center.hp = Math.max(this.center.hp, this.ys.centerHp0 - this.center.maxHp * M3.ysCenterCap);
      if (this.centerFrac < 0.3 && this.once('c30')) this.say(['R060'], { pr: 0.5 });
      if (this.center.hp < 0.5) this.center.hp = 0.5;      // 歸零由 update 判定（同一幀 Hastur 也歸零時先比對真值，規格 Phase 6）
    }
  }
  onDestroyed(victim: Aircraft, _killer: Aircraft | null) {
    if (victim === this.hastur) this.hasturDown();
    if ((victim as any).m3Home) { const g = victim as GroundUnit; if (g.faction === 'enemy') g.faction = 'ally'; }
  }
  onResult(r: 'victory' | 'defeat', reason: string) {
    this.endYs(true);
    for (const k of Object.keys(this.fx) as (keyof HasturDirector['fx'])[]) this.fx[k] = 0;
    this.deaf = 1; this.deafMuffle = 0;
    if (r === 'defeat' && /玩家/.test(reason)) this.say(['R106', 'R107'], { pr: 0, clear: true });
  }

  private friendlyHit(target: Aircraft) {
    const last = this.ffLast.get(target);
    this.ffLast.set(target, this.t);
    if (last !== undefined && this.t - last < M3.ffGap) return;
    if (this.f.fail || this.sim.result) return;
    this.ffCount++; this.ffAt = this.t;
    if (this.ffCount === 1) this.say(['R119'], { pr: 0, jump: true, cut: true });
    else if (this.ffCount < M3.ffLimit) this.say(['R120'], { pr: 0, jump: true, cut: true });
    else this.fail('R121', '誤擊友軍三次');
  }
  /** 任務失敗（台詞講完結束；保險 12 秒） */
  private fail(line: string, reason: string) {
    if (!this.once('fail')) return;
    this.endYs(true);
    this.failReason = reason;
    this.say([line], { pr: 0, clear: true, jump: true, done: () => this.sim.endMission('defeat', reason) });
    this.t0.fail = this.t;
  }
  private failReason = '國際會議中心失守';
  /** 45.51：聲音干擾的音量包絡（遊戲時間）：先完全無聲，再一段一段忽有忽無、越來越常有聲、越來越大聲，最後回到正常 */
  private stepDeaf(dt: number) {
    const end = this.fx.audio, total = M3.deafSilent + M3.deafRecover;
    if (end <= this.t) { this.deaf = 1; this.deafMuffle = 0; return; }
    const el = total - (end - this.t);
    if (el < M3.deafSilent) { this.deaf = 0; this.deafMuffle = 1; this.deafSeg = 0; return; }
    const p = clamp((el - M3.deafSilent) / M3.deafRecover, 0, 1);
    this.deafSeg -= dt;
    if (this.deafSeg <= 0) {
      // 有聲、無聲輪流：越後面有聲的片段越長、無聲的空檔越短（開頭偶爾整段斷掉比較久）
      this.deafOn = !this.deafOn;
      this.deafSeg = this.deafOn ? rnd(0.05, 0.14 + 0.55 * p) : rnd(0.05, 0.08 + 0.5 * (1 - p)) * (p < 0.3 && Math.random() < 0.25 ? 3 : 1);
      this.deafLv = clamp((0.25 + 0.75 * p) * rnd(0.6, 1.1), 0, 1);
    }
    this.deaf = p > 0.88 ? Math.max(this.deafOn ? this.deafLv : 0, (p - 0.88) / 0.12) : this.deafOn ? this.deafLv : 0;
    this.deafMuffle = 1 - p;
  }

  // ------------------------------------------------------------------ 每一幀
  update(dt: number) {
    if (dt <= 0) return;
    const sim = this.sim, pl = sim.player, h = this.hastur;
    if (sim.result) return;
    // 黃昏起飛後的開場通訊
    if (this.once('intro')) { this.setMusic(1); this.say(['R001', 'R002', 'R003'], { pr: 1 }); this.objective('INVESTIGATE THE UNKNOWN CONTACT', '查明不明接觸'); this.t0.intro = this.t; }
    if (this.ys) this.stepYs(dt);
    this.stepDeaf(dt);
    this.updateEvac(dt);
    // 45.89：屋頂上的城市防空跟著倒塌建築落下，搬到 Sim（第三關每個模式都要）
    switch (this.phase) {
      case 'contact': this.flowContact(); break;
      case 'ys1': this.flowYs1(); break;
      case 'chase': this.flowChase(); break;
      case 'tunnel': this.flowTunnel(dt); break;
      case 'ambush': this.flowAmbush(); break;
      case 'city': this.flowCity(dt); break;
      case 'down': this.flowDown(); break;
    }
    if (h.active && this.phase !== 'down' && this.phase !== 'end') { this.updatePlasma(dt); if (this.phase === 'city') this.updateAbilities(); }
    this.barK = clamp(this.barK + (this.phase === 'city' || this.phase === 'down' ? dt / 1.6 : -dt), 0, 1);
    this.radioLoss = this.playerInTunnel ? 1 : Math.max(0, this.radioLoss - dt * 0.8);
    // 會議中心失守
    if (this.phase === 'city' && this.center.hp <= 0.5 && h.alive) this.fail('R105', '國際會議中心失守');
    if (this.f.fail && this.t - this.t0.fail > 12) sim.endMission('defeat', this.failReason);
    void pl;
  }

  /** Sim 在飛行計算之後呼叫：Hastur 的位置與姿態 */
  afterFlight(dt: number) {
    const h = this.hastur; if (!h || !h.active || dt <= 0) return;
    this.pilot(dt);
    this.checkTunnel();
  }

  // ------------------------------------------------------------------ 劇情流程
  private flowContact() {
    const sim = this.sim, pl = sim.player, h = this.hastur, t = this.t - (this.t0.intro ?? 0);
    if (t > 14 && this.once('r004')) {      // 起飛後的閒聊講完：Spoiler 捕捉到訊號，Hastur 出現在雷達上
      h.spawned = true; sim.emit({ type: 'spawn', aircraft: h });
      this.say(['R004', 'R005', 'R006', 'R007'], { pr: 1 });
      this.marker = null;
    }
    if (!h.spawned) return;
    const d = h.pos.distanceTo(pl.pos);
    if (this.ctl.mode === 'goto' && h.pos.distanceTo(this.ctl.p) < 3000) this.dance(new THREE.Vector3(-1500, 1400, -2000), 3200);
    if (d < 25000 && this.once('r008')) { this.setMusic(10); this.say(['R008'], { pr: 1 }); }      // 【暫用曲】SILENT CONTACT 還沒有，先用 10 BLACK BOX
    // 目視（規格：玩家接近、看得到之後才識別；停在遠處不會悄悄跳完）
    if (d < 7000 && this.once('r009')) {
      this.say(['R009', 'R010'], { pr: 0.8, done: () => { this.identify(); this.say(['R011', 'R012', 'R013', 'R014', 'R015'], { pr: 0.8, done: () => this.startYs1() }); } });
    }
    if (this.f.r004 && !this.f.r009 && t > 95 && d > 12000 && this.once('nudge')) this.say(['R108'], { pr: 2 });
  }
  private identify() {
    const h = this.hastur;
    this.identified = true; h.callsign = 'HASTUR'; h.def = { ...h.def, shortName: 'UFO-NULL' };
    this.objective('INTERCEPT UFO-NULL HASTUR', '攔截 UFO-NULL Hastur');
  }
  /** Phase 2：Yellow Sigh 首輪（固定 45 秒，目標 = 玩家） */
  private startYs1() {
    if (this.phase !== 'contact') return;
    this.phase = 'ys1';
    this.say(['R016'], { pr: 0, jump: true });
    const pl = this.sim.player;
    const byD = (a: GroundUnit, b: GroundUnit) => a.pos.distanceToSquared(pl.pos) - b.pos.distanceToSquared(pl.pos);
    const units = this.estuary.filter((g) => g.active && g.pos.distanceTo(pl.pos) < 14000).sort(byD).slice(0, M3.ys1Max);
    this.startYs(M3.ys1Sec, 'player', units.length ? units : this.estuary.filter((g) => g.active).sort(byD).slice(0, M3.ys1Max), true);
    this.setMusic(3);      // 【暫用曲】YELLOW SIGH 還沒有，先用 06 REDLINE PARADOX
    this.say(['R017', 'R018', 'R019', 'R020', 'R021', 'R022', 'R023', 'R024'], { pr: 0.6, delay: 1.2 });
    this.t0.ys1 = this.t;
  }
  private flowYs1() {
    const ys = this.ys, el = ys ? ys.total - ys.left : M3.ys1Sec;
    if (el > 16 && this.once('ys1b')) this.say(['R025', 'R026', 'R027', 'R028', 'R029'], { pr: 1.2, ok: () => !!this.ys && this.ys.left > 4 });
    if (el > 30 && this.once('ys1c')) { this.say(['R030'], { pr: 0.5, jump: true }); this.toward(new THREE.Vector3(-600, 900, 6500), M3.cruise); }      // 30 秒：開始往南移動（首輪不用 Mach 6）
    if (!this.ys && this.once('ys1end')) {
      this.say(['R031', 'R032', 'R114'], { pr: 0.5, jump: true });
      this.phase = 'chase'; this.t0.chase = this.t;
      this.objective('PURSUE HASTUR', '追擊 Hastur');
      this.goTunnel();
    }
  }
  /** Hastur 往觀音山隧道（八里端）飛，對準隧道方向後進去 */
  private goTunnel() {
    const T = M3_TUNNEL, a = T[0], b = T[1];
    _v.subVectors(a, b).setY(0).normalize();      // 隧道外往洞口的方向（反過來）
    const pre = a.clone().addScaledVector(_v, 2200); pre.y = a.y + 60;
    const pre2 = a.clone().addScaledVector(_v, 700); pre2.y = a.y + 8;
    this.ctl.mode = 'path'; this.ctl.path = [pre, pre2, ...T.map((p) => p.clone())]; this.ctl.pi = 0; this.ctl.spd = M3.cruise;
    this.marker = { pos: a.clone(), label: 'TUNNEL' };
  }
  private flowChase() {
    const sim = this.sim, pl = sim.player, h = this.hastur, T = M3_TUNNEL;
    if (h.pos.distanceTo(T[0]) < 4500 && this.once('r033')) this.say(['R033'], { pr: 1 });
    if (this.ctl.mode === 'path' && this.ctl.pi >= 2 && this.once('r034')) {
      this.phase = 'tunnel'; this.t0.tunnel = this.t;
      this.setMusic(10);      // 【暫用曲】INTO THE HOLLOW 還沒有：10 BLACK BOX
      this.say(['R034', 'R035', 'R036'], { pr: 0.8 }); if (this.once('r117')) this.say(['R117'], { pr: 0.8 });
      this.objective('FOLLOW HASTUR INTO THE TUNNEL', '追進隧道');
    }
    if (this.t - (this.t0.chase ?? 0) > 50 && h.pos.distanceTo(pl.pos) > 12000 && this.once('r109a')) this.say(['R109'], { pr: 1 });
  }
  /** 45.52：玩家看得到 Hastur：6,000 ft 以內，而且兩者之間每 20 m 取一點，都在地表（含建築）之上或在隧道裡面 */
  private seesHastur(): boolean {
    const pl = this.sim.player, h = this.hastur;
    if (!pl.alive || !h.active) return false;
    const d = pl.pos.distanceTo(h.pos);
    if (d > M3.chaseDist) return false;
    const n = Math.max(1, Math.ceil(d / 20));
    for (let i = 1; i < n; i++) {
      _u.copy(pl.pos).lerp(h.pos, i / n);
      if (_u.y > terrainHeight(_u.x, _u.z) + 1) continue;
      if (m3TunnelInside(_u)) continue;
      return false;
    }
    return true;
  }
  private flowTunnel(dt: number) {
    const sim = this.sim, pl = sim.player, h = this.hastur, T = M3_TUNNEL;
    const ts = this.tunnelState;
    const inT = () => this.phase === 'tunnel';      // 伏擊開始後還沒講到的隧道台詞就不講
    if (ts.inside && this.once('r037')) { this.say(['R039'], { pr: 0.8, glitch: true, ok: inT }); this.say(['R037', 'R038'], { pr: 0.9, delay: 2, ok: inT }); }
    if (ts.inside && ts.s > 0.35 && this.once('r040')) { this.say(['R040'], { pr: 1, glitch: true, ok: inT }); this.say(['R041'], { pr: 1, delay: 2.5, glitch: true, ok: inT, names: { R041: 'Lumen 4 Vesper ?' } }); this.say(['R042'], { pr: 1, delay: 5, ok: inT }); }
    // Hastur 出了隧道：繞到出口側面埋伏（不是傳送：連續飛過去，在玩家看不到的低空等）
    if (this.ctl.mode === 'path' && this.ctl.pi >= this.ctl.path.length - 1 && this.once('hexit')) {
      const a = T[T.length - 2], b = T[T.length - 1]; _v.subVectors(b, a).setY(0).normalize(); _w.set(-_v.z, 0, _v.x);      // 隧道方向、右手方向（45.51：隧道改成折線後 T[1] 不是出口，改用五股端洞口）
      this.ambushSide = Math.random() < 0.5 ? 1 : -1;
      this.lurk.copy(b).addScaledVector(_v, 2600).addScaledVector(_w, 3200 * this.ambushSide); this.lurk.y = terrainHeight(this.lurk.x, this.lurk.z) + 160;
      this.ctl.mode = 'lurk'; this.ctl.anchor.copy(this.lurk); this.ctl.r = 900; this.ctl.spd = 200;
      this.t0.hexit = this.t;
    }
    // 玩家穿過隧道（TUNNEL_TRANSIT_COMPLETE）。45.51（導演指定）：一定要鑽隧道，繞過去（翻山、沿河繞）就任務失敗
    if (ts.passed && this.f.hexit && this.once('transit')) { this.phase = 'ambush'; this.t0.ambush = this.t; this.marker = null; this.lostT = 0; return; }
    // 45.52（導演指定）：隧道段：Hastur 超出 6,000 ft 或被遮蔽，連續超過 15 秒任務失敗（看得到就歸零）
    if (this.seesHastur()) this.lostT = 0;
    else {
      this.lostT += dt;
      if (this.lostT > M3.chaseWarnSec && this.once('r109b')) this.say(['R109'], { pr: 0.4, jump: true });
      if (this.lostT > M3.chaseLostSec) { this.fail('R118', '隧道段跟丟 Hastur（超出 6,000 ft 或被遮蔽超過 15 秒）'); return; }
    }
    void h;
  }
  private flowAmbush() {
    const sim = this.sim, pl = sim.player, h = this.hastur, t = this.t - this.t0.ambush;
    if (this.once('r043')) this.say(['R043', 'R044'], { pr: 0.6, jump: true });
    // 側面現身：先有聲音、光影與警告，再有攻擊判定（規格 Phase 4）
    if (t > 3.5 && this.once('amb')) {
      _v.copy(pl.state.fwd).setY(0).normalize(); _w.set(-_v.z, 0, _v.x);
      const side = _u.subVectors(h.pos, pl.pos).dot(_w) >= 0 ? 1 : -1;
      this.ctl.mode = 'run'; this.ctl.p.copy(pl.pos); this.ctl.spd = M3.run; this.ctl.g = 8;
      this.say([side > 0 ? 'R045' : 'R045L'], { pr: 0, cut: true, jump: true });
      this.sim.emit({ type: 'm3Ambush', pos: h.pos.clone() } as any);
    }
    if (this.f.amb && this.ctl.mode === 'run') {
      this.ctl.p.copy(pl.pos).addScaledVector(pl.state.vel, 1.5);
      const d = h.pos.distanceTo(pl.pos);
      if (d < 3200 && this.once('ambShot')) {
        if (this.abilityStage >= 4) this.fireLaser(); else this.fireMissile(pl);
      }
      if ((this.f.ambShot && d < 900) || t > 22) { this.toward(M3_CENTER_V.clone().setY(M3_CENTER_V.y + 900), M3.run); }
    }
    if (this.f.ambShot && this.once('r046')) this.say(['R046', 'R047', 'R048', 'R049'], { pr: 0.8, delay: 2, done: () => this.startCity() });
    if (t > 40 && this.phase === 'ambush') this.startCity();
  }
  /** Phase 5：新北高譚市 */
  private startCity() {
    if (this.phase !== 'ambush') return;
    this.phase = 'city'; this.t0.city = this.t;
    this.objective('PROTECT THE CONFERENCE CENTER', '保護國際會議中心');
    this.setMusic(5);      // 【暫用曲】NEW GOTHAM 還沒有：Cerberus-2 ↔ Cerberus-1
    this.say(['R050', 'R051'], { pr: 0.8 });
    this.orbitCenter();
    this.nextYs = this.t + 28; this.nextRun = this.t + 14; this.nextShot = this.t + 10;
    this.round = null;
  }
  private orbitCenter() { const c = M3_CENTER_V; this.ctl.mode = 'orbit'; this.ctl.anchor.set(c.x, c.y + 800, c.z); this.ctl.r = rnd(2600, 3600); this.ctl.spd = M3.dance; this.ctl.g = M3.danceG; }
  private flowCity(_dt: number) {
    const sim = this.sim, pl = sim.player, h = this.hastur, t = this.t - this.t0.city;
    if (t > 10 && this.once('r052')) this.say(['R052', 'R053'], { pr: 1.2 });
    // 城市 Yellow Sigh
    if (!this.ys && this.t > this.nextYs && h.alive) {
      // 45.51：友軍大幅增加：從會議中心 7 km 內的友軍（城市防衛＋沿線部隊）隨機挑，最多 ysCityMax 個
      const near = [...this.city, ...this.estuary].filter((g) => g.active && g.kind !== 'ship' && Math.hypot(g.pos.x - M3_CENTER.x, g.pos.z - M3_CENTER.z) < M3.ysCityR).sort(() => Math.random() - 0.5);
      const take = near.slice(0, Math.max(1, Math.min(M3.ysCityMax, Math.round(near.length * M3.ysCityShare))));
      this.ysCount++;
      const tgt = this.ysCount % 3 === 2 ? 'player' : 'mix';
      this.say(['R054'], { pr: 0, jump: true });
      this.startYs(M3.ysCitySec, tgt, take, false);
      if (this.once('r055')) this.say(['R055', 'R056', 'R057', 'R058'], { pr: 0.6, delay: 1 });
      else this.say(['R055'], { pr: 1, delay: 1 });
      this.nextYs = this.t + M3.ysCitySec + rnd(M3.ysCityGap[0], M3.ysCityGap[1]);
    }
    // 對會議中心的攻擊航線（生存優先：途中被打掉 4% 以上就放棄這一次）
    if (this.ctl.mode === 'orbit' && this.t > this.nextRun && !this.pulsing) {
      this.ctl.mode = 'run'; this.ctl.p.copy(this.center.pos); this.ctl.p.y += 200; this.ctl.spd = M3.run; this.ctl.g = 7; this.runShots = 0; this.runHp = h.hp;
    }
    if (this.ctl.mode === 'run') {
      const d = h.pos.distanceTo(this.center.pos);
      if (d < 5200 && this.runShots < 2 && this.t > this.nextShot) { this.fireMissile(this.center); this.runShots++; this.nextShot = this.t + 1.2; }
      if (d < 1600 || h.hp < this.runHp - h.maxHp * 0.04 || this.runShots >= 2 && d < 3000) { this.orbitCenter(); this.nextRun = this.t + rnd(24, 34); if (h.hp < this.runHp - h.maxHp * 0.04 && this.once('r063')) this.say(['R063', 'R064'], { pr: 1.3 }); }
    }
    // 對玩家：低機率（玩家咬在後面、很近時回擊）
    if (this.ctl.mode === 'orbit' && this.t > this.nextShot && pl.alive) {
      const d = h.pos.distanceTo(pl.pos);
      if (d < 4500 && d > 900 && Math.random() < 0.004) { this.fireMissile(pl); this.nextShot = this.t + 14; }
    }
    if (this.evac > 0.33 && this.once('r065')) this.say(['R065'], { pr: 1.5 });
    if (this.abilityStage >= 2 && this.once('r066')) this.say(['R066', 'R067', 'R068'], { pr: 1.2, names: { R066: 'NEWS ・公開頻道' } });
    if (this.evac >= 1 && this.once('r111')) this.say(['R111'], { pr: 1 });
    // 終局（80% 以上）
    if (this.dmgPct >= 80 && this.once('final')) { this.setMusic(11); }      // 【暫用曲】NULL 還沒有：Anzu-1 ↔ Anzu-2
    if (this.dmgPct >= 90 && this.once('r095')) this.say(['R095'], { pr: 1, delay: 6 });
    if (this.dmgPct >= 93 && this.once('r096')) this.say(['R096', 'R097', 'R098', 'R099'], { pr: 1 });
  }
  private hasturDown() {
    if (this.phase === 'down' || this.phase === 'end') return;
    // 規格 Phase 6：先停止新的 Yellow Sigh 與發射；同一幀會議中心也歸零時以真值判定
    if (this.center.hp <= 0.5) return;
    this.phase = 'down'; this.t0.down = this.t;
    this.endYs(true);
    for (const k of Object.keys(this.fx) as (keyof HasturDirector['fx'])[]) this.fx[k] = 0;
    this.fakes.length = 0; this.marker = null; this.deaf = 1; this.deafMuffle = 0;
    this.sim.emit({ type: 'scene', ids: [], purge: true } as any);
    this.setMusic(0);
    this.sim.emit({ type: 'music', cue: 0 });
    this.say(['R102'], { pr: 0, delay: 3.5, keep: true });
    this.say(['R103', 'R104', 'R113', 'R116', 'R112'], { pr: 0, delay: 6, keep: true, done: () => { this.phase = 'end'; this.setMusic(1); this.sim.endMission('victory', 'UFO-NULL Hastur 擊墜，國際會議中心保全'); } });
  }
  private flowDown() { if (this.t - this.t0.down > 60) { this.phase = 'end'; this.sim.endMission('victory', 'UFO-NULL Hastur 擊墜，國際會議中心保全'); } }
  private updateEvac(dt: number) { if (this.phase === 'city' || this.phase === 'down') this.evac = Math.min(1, this.evac + dt / M3.evacSec); }

  // ------------------------------------------------------------------ Yellow Sigh
  private startYs(sec: number, target: 'player' | 'center' | 'mix', units: GroundUnit[], first: boolean) {
    this.endYs(false);
    const pl = this.sim.player;
    units.forEach((g, i) => {
      g.faction = 'enemy'; (g as any).ysTrueAlly = true; g.callsign = ((g as any).m3Home || g.callsign) + ' ・COMPROMISED';
      const tg = target === 'player' ? pl : target === 'center' ? this.center : (i % 3 === 0 ? pl : this.center);
      (g as any).forceTarget = tg; (g as any).ysReach = M3.ysReach; g.target = null; g.reactT = 1.2 + i * 0.25;
    });
    this.ys = { left: sec, total: sec, target, units, first, centerHp0: this.center ? this.center.hp : 0 };
    this.ysFlash = this.t;
    this.sim.emit({ type: 'm3Ys', on: true, first, pos: this.hastur.pos.clone() } as any);
  }
  private stepYs(dt: number) {
    const ys = this.ys!;
    ys.left -= dt;      // 遊戲時間（暫停時 dt = 0，倒數停止）
    if (ys.left <= 0) {
      const first = ys.first;
      this.endYs(false);
      if (!first && this.phase === 'city') this.say(['R110'], { pr: 1.2 });
    }
  }
  /** 結束：之後不再新增攻擊；已經發射的彈體照原本的系統自然結束 */
  private endYs(all: boolean) {
    const ys = this.ys; if (!ys) { if (!all) return; }
    for (const g of ys ? ys.units : []) this.release(g);
    if (all) for (const g of [...this.estuary, ...this.city]) if ((g as any).ysTrueAlly) this.release(g);
    if (ys) this.sim.emit({ type: 'm3Ys', on: false, first: ys.first } as any);
    this.ys = null;
  }
  private release(g: GroundUnit) {
    if (!(g as any).ysTrueAlly) return;
    g.faction = 'ally'; (g as any).ysTrueAlly = false; (g as any).forceTarget = null; g.target = null; g.callsign = (g as any).m3Home || g.callsign;
    g.burst = 0; g.samOut = null;
    for (const a of this.sim.aircraft) if (a.target === g) { a.target = null; a.weapons.locks.length = 0; }
  }

  // ------------------------------------------------------------------ 武器
  private fireMissile(t: Aircraft) {
    const h = this.hastur, sim = this.sim;
    if (!h.active || this.pulsing) return;
    if (t.isPlayer && sim.missilesOn(t) >= sim.missileCapOnPlayer) return;
    h.aiAccuracy = 0.8;
    const pos = h.pos.clone().addScaledVector(h.state.up, -2);
    const m = new Missile(WEAPONS.MSL, h, t, pos, sim);
    sim.missiles.push(m);
    sim.emit({ type: 'launch', owner: h, missile: m, weapon: WEAPONS.MSL });
  }
  /** 戰術雷射：最短約 0.1 秒照射，局部系統受損（規格：不是一擊必殺） */
  private fireLaser() {
    const sim = this.sim, pl = sim.player, h = this.hastur;
    if (!pl.alive || h.pos.distanceTo(pl.pos) > 4000) return false;
    this.laser = { s: h.pos.clone(), e: pl.pos.clone(), until: this.t + 0.35 };
    this.fx.sensor = this.t + 8;
    sim.damage(pl, WEAPONS.MSL.damage * 0.35, h, 'TLS');
    sim.emit({ type: 'm3Laser', from: h.pos.clone(), to: pl.pos.clone() } as any);
    if (this.once('r075')) this.say(['R075', 'R076'], { pr: 0.8 });
    return true;
  }

  // ------------------------------------------------------------------ 電漿披覆、能力
  private updatePlasma(dt: number) {
    const h = this.hastur;
    if (this.pulsing) { h.cloakT = 0; return; }
    if (h.cloakT > 0) { h.cloakT -= dt; if (h.cloakT <= 0) { h.cloakT = 0; this.sim.emit({ type: 'decloak', ac: h }); } return; }
    if (!this.identified || this.phase === 'tunnel') return;
    this.plasmaNext -= dt;
    if (this.plasmaNext <= 0) { h.cloakT = rnd(3.5, 6); this.plasmaNext = rnd(10, 18); this.sim.emit({ type: 'cloak', ac: h }); }      // 【提案】
  }
  get pulsing() { return this.pulseUntil > this.t; }
  /** 每輪從已解鎖的能力挑 3～4 項，交錯施放；下一輪換組（規格 2.2） */
  private updateAbilities() {
    const t = this.t;
    if (!this.round || t > this.round.end) {
      const unlocked = ABILITIES.slice(0, this.abilityStage);
      if (!unlocked.length) { this.round = { list: [], next: t + 5, end: t + 5 }; return; }
      const n = Math.min(unlocked.length, Math.random() < 0.5 ? 3 : 4);
      const pool = unlocked.filter((a) => !this.lastRound.includes(a));
      const pick: M3Ability[] = [];
      const take = (src: M3Ability[]) => { const s = [...src].sort(() => Math.random() - 0.5); for (const a of s) if (pick.length < n && !pick.includes(a)) pick.push(a); };
      if (this.abilityStage >= 9 && !this.castFirst.has('voice')) pick.push('voice');      // 90% 一解鎖就先上語音入侵
      take(pool); take(unlocked);
      const len = rnd(M3.roundSec[0], M3.roundSec[1]);
      this.round = { list: pick, next: t + rnd(1, 3), end: t + len };
      this.lastRound = pick;
    }
    const R = this.round;
    if (R.list.length && t > R.next) {
      const a = R.list.shift()!;
      this.cast(a);
      R.next = t + rnd(3.5, 6);
    }
  }
  private cast(a: M3Ability) {
    const t = this.t, sim = this.sim, pl = sim.player, first = !this.castFirst.has(a);
    // 相容限制：全盲不和強烈視覺干擾同時；隧道裡不全盲（規格 2.2）
    if (a === 'blind' && (this.active('visual') || this.playerInTunnel || this.active('blind'))) return;
    if (a === 'visual' && this.active('blind')) return;
    let did = true;
    switch (a) {
      case 'hud': this.fx.hud = t + 7; if (first) this.say(['R069', 'R070'], { pr: 1.2 }); break;
      case 'radar': this.fx.radar = t + 9; this.fakes = Array.from({ length: 4 }, () => new THREE.Vector3(rnd(-3500, 3500), rnd(-300, 300), rnd(-3500, 3500))); if (first) this.say(['R071', 'R072'], { pr: 1.2 }); break;
      case 'gauge': this.fx.gauge = t + 10; this.gaugeOff = { spd: rnd(-260, 260), alt: rnd(-2200, 2200) }; if (first) this.say(['R073', 'R074'], { pr: 1.2 }); break;
      case 'laser': did = this.fireLaser(); break;
      case 'audio': this.fx.audio = t + M3.deafSilent + M3.deafRecover; this.deafSeg = 0; if (first) this.say(['R077', 'R078'], { pr: 1.2 }); break;
      case 'visual': this.fx.visual = t + 10; if (first) this.say(['R079', 'R080'], { pr: 1.2 }); break;
      case 'blind': this.fx.blindWarn = t + 2.2; this.fx.blind = t + 2.2 + 2.6; this.say(['R081'], { pr: 0.4, jump: true }); if (first) this.say(['R082'], { pr: 1.2, delay: 5.5 }); break;
      case 'pulse': {
        if (!this.hastur.active) { did = false; break; }
        this.pulseUntil = t + M3.pulseSec; this.hastur.cloakT = 0;
        this.sim.emit({ type: 'm3Pulse', ac: this.hastur } as any);
        if (first) this.say(['R083', 'R084'], { pr: 1, delay: 0.5 });
        break;
      }
      case 'voice': did = this.spoof(); break;
    }
    if (did) this.castFirst.add(a);
    void pl;
  }
  /** 90%：語音頻道入侵。四組依序（每輪一組）；不符合當下狀態的組跳過（規格 4.7 真假台詞互斥） */
  private spoof(): boolean {
    if (this.once('r085')) { this.say(['R085', 'R086', 'R115'], { pr: 0.9 }); return true; }
    const groups: [string, string, () => boolean, Record<string, string>][] = [
      ['R087', 'R088', () => this.hastur.alive, { R087: 'Lumen 4 Vesper' }],
      ['R089', 'R090', () => this.hastur.alive, { R089: 'SPOILER' }],
      ['R091', 'R092', () => this.hastur.alive, { R091: 'Lumen 3 King' }],
      ['R093', 'R094', () => this.hastur.alive && this.evac < 1, { R093: 'CONFERENCE CENTER' }],
    ];
    for (let i = 0; i < groups.length; i++) {
      const g = groups[(this.spoofGroup + i) % groups.length];
      if (!g[2]()) continue;
      this.spoofGroup = (this.spoofGroup + i + 1) % groups.length;
      this.say([g[0]], { pr: 0.9, names: g[3], ok: g[2] });
      this.say([g[1]], { pr: 0.9, delay: 3.5, ok: g[2] });
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ Hastur 的飛行（不用飛行物理）
  private toward(p: THREE.Vector3, spd: number) { this.ctl.mode = 'goto'; this.ctl.p.copy(p); this.ctl.spd = spd; this.ctl.g = M3.danceG; }
  private dance(anchor: THREE.Vector3, r: number) { this.ctl.mode = 'dance'; this.ctl.anchor.copy(anchor); this.ctl.r = r; this.ctl.spd = M3.dance; this.ctl.g = M3.danceG; this.ctl.ang = Math.atan2(this.hastur.pos.z - anchor.z, this.hastur.pos.x - anchor.x); }
  private pilot(dt: number) {
    const h = this.hastur, st = h.state, C = this.ctl, sim = this.sim, pl = sim.player;
    let want = C.p;
    let spd = C.spd, gMax = C.g;
    const terrain = C.mode !== 'path';
    if (C.mode === 'dance' || C.mode === 'orbit' || C.mode === 'lurk') {
      // 繞著錨點飛：角速度 = 速度 / 半徑；高度上下起伏；玩家咬在後面很近時急轉脫離（生存優先）
      C.ang += (spd / C.r) * dt * C.dir;
      const a = C.ang + 0.5 * C.dir;
      want = _u.set(C.anchor.x + Math.cos(a) * C.r, C.anchor.y + Math.sin(this.t * 0.21) * (C.mode === 'lurk' ? 40 : 350), C.anchor.z + Math.sin(a) * C.r);
      if (C.mode === 'lurk') spd = 200;
      if (C.mode !== 'lurk' && pl.alive) {
        const rel = _w.subVectors(h.pos, pl.pos), d = rel.length();
        const behind = d < 2600 && rel.dot(pl.state.fwd) > d * 0.8 && st.fwd.dot(pl.state.fwd) > 0.5;
        const msl = sim.missiles.some((m) => m.alive && m.target === h && m.pos.distanceTo(h.pos) < 2200);
        if ((behind || msl) && this.t > C.breakT) { C.breakT = this.t + rnd(2.5, 4); C.dir = Math.random() < 0.5 ? 1 : -1; C.breakP.copy(h.pos).addScaledVector(st.right, C.dir * 3000).addScaledVector(st.fwd, 1200); C.breakP.y = clamp(h.pos.y + rnd(-400, 400), C.anchor.y - 500, C.anchor.y + 500); }
        if (this.t < C.breakT) { want = C.breakP; gMax = M3.maxG; spd = Math.max(spd, M3.run); }
      }
    } else if (C.mode === 'path') {
      // 沿折線（隧道中心線）飛：看前方 120 m 的點
      const P = C.path;
      // 45.52：已經越過目前這一點（沿下一段的方向投影 > 0）也算到了，避免轉彎半徑太大錯過 160 m 範圍、在洞口外一直繞圈
      while (C.pi < P.length - 1 && (h.pos.distanceTo(P[C.pi]) < 160 || (C.pi >= 1 && h.pos.distanceTo(P[C.pi]) < 1200 && _w.subVectors(P[C.pi + 1], P[C.pi]).dot(_v.subVectors(h.pos, P[C.pi])) > 0))) C.pi++;
      const nx = P[Math.min(C.pi, P.length - 1)];
      want = nx; gMax = M3.maxG;
      spd = C.pi >= 2 ? M3.tunnel : C.spd;
      // 隧道裡貼著中心線（避免轉彎外拋撞牆）：位置直接往線段拉
      if (C.pi >= 2) {      // 45.52：從洞口前 700 m 那一段就開始往中心線拉（之前只在隧道裡拉，常常沒對準洞口）
        const a = P[C.pi - 1], b = P[C.pi];
        // 45.52：只拉回橫向（離中心線的偏移），不沿著隧道方向拉（之前會把 Hastur 往前拖，5 km 隧道 5 秒就穿完）
        const ab = _w.subVectors(b, a), L = ab.length() || 1, s = _v.subVectors(h.pos, a).dot(ab) / (L * L);
        const on = _v.copy(a).addScaledVector(ab, s); on.y += 6;
        h.pos.lerp(on, clamp(dt * (C.pi >= 3 ? 6 : 2.5), 0, 1));
      }
      if (C.pi >= P.length - 1 && h.pos.distanceTo(P[P.length - 1]) < 200) { /* 出口：flowTunnel 接手 */ }
    } else if (C.mode === 'run') { gMax = Math.max(gMax, 7); }
    if (this.pulsing) { spd = M3.pulseMach * MACH; gMax = 2; }
    // 速度
    const acc = this.pulsing ? 2500 : 70;
    st.speed += clamp(spd - st.speed, -acc * dt * 1.5, acc * dt);
    if (!this.pulsing && st.speed > 900) st.speed = Math.max(900, st.speed - 1800 * dt);
    // 方向：以最大 G 轉向目標點
    const dir = _v.subVectors(want, h.pos); const dl = dir.length();
    if (dl > 1) dir.multiplyScalar(1 / dl); else dir.copy(st.fwd);
    // 高度上限（隧道、Mach 6 脈衝以外）：超過離地 ceilAGL 就壓下來
    if (terrain && !this.pulsing) {
      const top = Math.max(groundHeight(h.pos.x, h.pos.z), 0) + M3.ceilAGL;
      if (h.pos.y > top) dir.y = Math.min(dir.y, -clamp((h.pos.y - top) / 600, 0.1, 0.5)); else if (want.y > top) dir.y = Math.min(dir.y, 0);
      dir.normalize();
    }
    // 地形：預測 4 秒後的位置，離地低於 120 m 就往上拉
    if (terrain) {
      const look = _u.copy(h.pos).addScaledVector(st.fwd, Math.max(400, st.speed * 4));
      const gh = Math.max(terrainHeight(look.x, look.z), terrainHeight(h.pos.x, h.pos.z), 0);
      const need = gh + 140 - h.pos.y;
      if (need > 0) { dir.y = Math.max(dir.y, clamp(need / 400, 0.15, 0.85)); dir.normalize(); }
    }
    const maxTurn = (gMax * G / Math.max(60, st.speed)) * dt;
    const ang = Math.acos(clamp(st.fwd.dot(dir), -1, 1));
    const prev = _w.copy(st.fwd);
    if (ang > 1e-4) { const k = Math.min(1, maxTurn / ang); st.fwd.lerp(dir, k).normalize(); }
    // 姿態：機翼傾斜對準轉彎方向
    const turnVec = _u.subVectors(st.fwd, prev).multiplyScalar(1 / Math.max(1e-4, dt));
    const lat = turnVec.length() * st.speed;      // 側向加速度
    const upW = new THREE.Vector3(0, 1, 0).multiplyScalar(G).add(turnVec.multiplyScalar(st.speed));
    if (lat < 0.5) upW.set(0, 1, 0);
    upW.addScaledVector(st.fwd, -upW.dot(st.fwd)).normalize();
    st.up.lerp(upW, clamp(dt * 6, 0, 1)).normalize();
    st.right.crossVectors(st.fwd, st.up).normalize(); st.up.crossVectors(st.right, st.fwd).normalize();
    _m.makeBasis(st.right, st.up, _v.copy(st.fwd).negate()); st.quat.setFromRotationMatrix(_m);
    st.vel.copy(st.fwd).multiplyScalar(st.speed);
    h.pos.addScaledVector(st.vel, dt);
    st.g = 1 + lat / G; st.throttle = 0.85; st.afterburner = st.speed > 320; st.abVis = st.afterburner ? 1 : 0.4;
    h.prevVel.copy(st.vel); h.accel.set(0, 0, 0);
    void _q;
  }
  /** 玩家與 Hastur 在隧道裡的位置 */
  private checkTunnel() {
    const pl = this.sim.player, ts = this.tunnelState;
    const r = m3TunnelInside(pl.pos);
    this.playerInTunnel = !!r;
    if (r) { ts.inside = true; ts.s = r.s; }
    else if (ts.inside) { ts.inside = false; if (ts.s > 0.85) ts.passed = true; }
  }

  // ------------------------------------------------------------------ 測試用：直接跳到某個階段
  debugPhase(p: 'ys1' | 'tunnel' | 'city' | 'final') {
    const sim = this.sim, pl = sim.player, h = this.hastur;
    if (!h.spawned) { h.spawned = true; sim.emit({ type: 'spawn', aircraft: h }); }
    this.f.intro = this.f.r004 = this.f.r008 = this.f.r009 = true; this.identify();
    if (p === 'ys1') { h.state.pos.set(pl.pos.x - 3000, pl.pos.y + 300, pl.pos.z - 3000); this.dance(new THREE.Vector3(-1500, 1400, -2000), 3200); this.startYs1(); return; }
    this.endYs(true);
    if (p === 'tunnel') { this.phase = 'chase'; this.t0.chase = this.t; const a = M3_TUNNEL[0]; h.state.pos.set(a.x - 2500, a.y + 200, a.z - 2500); pl.state.pos.set(a.x - 4200, a.y + 260, a.z - 4200); this.goTunnel(); return; }
    this.phase = 'ambush'; this.f.amb = this.f.ambShot = this.f.r046 = this.f.r043 = true; this.t0.ambush = this.t;
    h.state.pos.set(M3_CENTER_V.x + 6000, M3_CENTER_V.y + 1200, M3_CENTER_V.z - 4000);
    pl.state.pos.set(M3_CENTER_V.x + 9000, M3_CENTER_V.y + 1500, M3_CENTER_V.z - 7000);
    this.startCity();
    if (p === 'final') { h.hp = h.maxHp * 0.15; this.abilityStage = 8; }
  }
}
const M3_CENTER_V = new THREE.Vector3(M3_CENTER.x, M3_CENTER.y, M3_CENTER.z);
