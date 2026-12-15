import { COMMON } from '../data/common';
import * as THREE from 'three';
import { belowStingray, type PilotGoal } from '../game/s2state';
import { STINGRAY } from '../data/stingray';
import type { Aircraft } from '../game/Aircraft';
import type { Sim } from '../game/Sim';
import { AIStyle, ENEMY_STYLES, WINGMAN_STYLES, SKILLS, SkillLevel, DIFFICULTIES, WingOrder, AI_GROUPS, AIGroup, TYRANT_SKILL } from '../data/aiProfiles';
import { cornerSpeed, vmaxAt, dragAt, milThrustAt, longKOf } from '../flight/FlightPhysics';
import { gunLeadPoint, gunSolution, predictDisp, Missile, laserOrigin, laserHitRadius } from '../combat/WeaponSystem';
import { GUN } from '../data/weapons';
import { clamp, rand, randSign, UP, DEG, G, rotateToward } from '../core/math';
import { terrainHeight, lineOfSight, ARENA_RADIUS } from '../world/terrain';

export type AIState = 'formation' | 'ingress' | 'engage' | 'extend' | 'evade' | 'recover';
export const AI_STATE_LABEL: Record<string, string> = {
  formation: '編隊', ingress: '接敵', engage: '交戰', extend: '脫離重整', evade: '迴避飛彈', recover: '改出',
};

const _ew = new THREE.Vector3(), _eu = new THREE.Vector3(), _ex = new THREE.Vector3();      // 第 43.15 版：自動飛行閃避用
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _aim = new THREE.Vector3(), _loc = new THREE.Vector3(), _up = new THREE.Vector3();
const _laserOffset = new THREE.Vector3(), _laserTrack = new THREE.Vector3();
const _qi = new THREE.Quaternion(), _lead = new THREE.Vector3(), _rel = new THREE.Vector3();
const _q2 = new THREE.Quaternion(), _loc2 = new THREE.Vector3(), _m4 = new THREE.Matrix4();
/** 編隊位置（隊長的機體座標：x 右、y 上、z 後，公尺）。第 41.6 版：指尖隊形（finger-four），比原本緊兩倍；Vesper 是第二組的長機位置 */
const FORMATION_SLOTS = [[0, 0, 0], [55, -3, 35], [-55, -3, 35], [110, -6, 70]];
const COVER_SLOTS = [[0, 0, 0], [140, 20, 260], [-140, 20, 260], [0, 45, 420]];

/**
 * AIController（EnemyAI / WingmanAI 共用核心）。
 * AI 只能產生與玩家相同的 ControlInput，並透過同一套 FlightPhysics／WeaponSystem 行動，
 * 因此受相同的俯仰率、G、速度、鎖定時間、彈量與冷卻限制。
 */
const smooth01 = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
export class AIController {
  state: AIState = 'ingress';
  style: AIStyle;
  skill: SkillLevel;
  isWingman: boolean;
  /** 第 42.7 版：第二關 UAV 的護衛——有值時飛到這個點（擋在 Stingray 與玩家之間），不攻擊 */
  guard: THREE.Vector3 | null = null;
  launchDeparture: { direction: THREE.Vector3; until: number } | null = null;
  thinkTimer = rand(0, 0.5);
  stateTimer = 0;
  engageTimer = 0;
  retargetTimer = 0;
  fireDelay = -1;
  lastLaunch = -99;
  wantHighG = false;
  evadeSide = randSign();
  extendDir = new THREE.Vector3();
  extendTime = 6;
  noise = new THREE.Vector3();
  noiseTarget = new THREE.Vector3();
  noiseTimer = 0;
  flareDecided = new Set<number>();
  psmTimer = 0;
  gunBurst = 0;      // 目前這次點放已持續多久
  gunRest = 0;       // 點放後的停火時間
  threat: Missile | null = null;
  note = '';
  private grpBase!: AIGroup;
  /** 這架飛機的 AI 群組參數：群組的共通值，加上僚機在編隊中個別設定的值（耐久、積極度、命中率、閃躲） */
  get grp(): AIGroup {
    const b = this.grpBase, lo = this.ac.loadout;
    if (this.demo) return b;
    if (!this.isWingman) return this.override ? { ...b, ...this.override } : b;
    const g = { ...b, hp: lo.hpMul ?? b.hp, aggression: lo.aggression ?? b.aggression, accuracy: lo.accuracy ?? b.accuracy, evasion: lo.evasion ?? b.evasion };
    // 僚機對 Tyrant：積極度與命中率改用「僚機對 Tyrant」群組（預設 0.5、0.05：幾乎打不中，Tyrant 留給玩家）
    if (this.vsTyrant) { g.aggression = AI_GROUPS.wingVsTyrant.aggression; g.accuracy = AI_GROUPS.wingVsTyrant.accuracy; }
    if (this.vsStingray) { g.aggression = AI_GROUPS.wingVsStingray.aggression; g.accuracy = AI_GROUPS.wingVsStingray.accuracy; }      // 第 42.7 版

    return g;
  }
  /** 劇情指定的參數（例如 Tyrant 解放前後的積極度、命中率、閃躲）；null = 用群組的共通值 */
  override: Partial<AIGroup> | null = null;
  private vsTyrant = false;
  /** 第 42.7 版：僚機對 Stingray——每 10 秒以「攻擊欲望」的機率決定接下來 10 秒去打它的某個部件 */
  private vsStingray = false; private s2Until = 0; private s2Next = 0; private s2Part: Aircraft | null = null;
  private demoClose = 0;
  private cruiseCourse = 0;
  private cruiseAltitude = 0;
  private cruiseReturning = false;
  private cruiseTurnSide = 0;
  private cruiseLeg = 0;
  private cruisePitch = 0;
  private cruiseRudder = 0;
  private cruiseBank = 0;
  private cruiseElevator = 0;
  private abOn = false; private stateTimerAB = 0;
  private hgLast = false; private hgHold = 0;
  private dSpeed = 250; private dThr = 0.6; private dBrk = false;
  // 編隊飛行（第 41.6 版）：編隊位置的上一幀、平滑後的速度、要跟隨的坡度
  private formPrev = new THREE.Vector3(); private formPrevT = 0; private formVel = new THREE.Vector3(); private formFwd = new THREE.Vector3(1, 0, 0); private formQ = new THREE.Quaternion();
  /** 目前的編隊位置（測試與除錯用） */
  formSlot = new THREE.Vector3();
  /**
   * 第 43.39 版（使用者指定：第二關試探時僚機要真的飛到發射位置再射，不用和玩家保持編隊）：劇情指定的位置。
   *   有值時（而且沒有交戰、沒在閃飛彈）不跟編隊：遠的時候全速飛過去，到了就照 vel（ANZU 的速度）停在那裡，機頭略朝 look。每幀由 Stingray 更新
   */
  scriptGo: { pos: THREE.Vector3; vel: THREE.Vector3; look?: THREE.Vector3; gun?: Aircraft | null } | null = null;
  /** 第 44.00 版：ANZU 的舊一批 UAV 自毀倒數中：全速衝向這個目標（不開火、不迴避），由 Stingray 引爆 */
  ram: Aircraft | null = null;
  private formBank: number | null = null;
  private formDirect: { pitch: number; roll: number; yaw: number; thr: number; brake: number; hg: boolean } | null = null;
  private formAcc = new THREE.Vector3(); private formThrI = 0; private formAB = false; private formW = 0;
  /** 閃飛彈的飛行技巧 0～1（由閃躲倍率換算） */
  mastery = 0;
  private evadeCommitted = false;
  private evadePlan = new Map<number, 'cold' | 'beam'>();
  /**
   * 轉身全速逃離的話，這枚飛彈追不追得上（簡化成一條直線：飛彈的推進、減速與自毀條件照實際規則；
   * 我方先花時間轉身，再加速到極速）。
   */
  private canOutrun(m: Missile, dist: number): boolean {
    const ac = this.ac, s = ac.state, d = m.def;
    const away = _v.subVectors(ac.pos, m.pos).normalize();
    const turn = Math.acos(clamp(away.dot(s.fwd), -1, 1));        // 要轉多少才背對飛彈
    const tTurn = turn / 0.35;                                      // 約 20°/s
    let ms = m.speed, age = m.age, gap = dist, v = s.speed;
    const acc = (ac.def.acceleration + ac.def.afterburnerThrust) * 0.5 * COMMON.accelK * longKOf(ac.def),      // 46.xx：加減速倍率
      vTop = vmaxAt(ac.def, ac.pos.y);
    for (let t = 0; t < 30; t += 0.1) {
      if (age < d.burnTime) ms = Math.min(Math.max(d.speed, ms), ms + d.accel * 0.1); else ms -= (18 + 0.00004 * ms * ms) * 0.1;
      age += 0.1;
      const vAway = t < tTurn ? v * Math.cos(turn * (1 - t / tTurn)) : (v = Math.min(vTop, v + acc * 0.1));
      gap -= (ms - vAway) * 0.1;
      if (gap < 40) return false;
      if (age > d.life || (age > d.burnTime && ms < 230)) return true;
    }
    return true;
  }
  /** Tyrant 的援護（「閃開，我只幫這一次」）：先切進隊員與追擊者之間，再對追擊者開火 */
  assist: { until: number; member: Aircraft; foe: Aircraft } | null = null;

  /**
   * demo = 自動飛行展示（第 41.1 版）：把玩家的機體交給 AI。用的是王牌等級的技術（等級 4 加上王牌的反應與瞄準修正），
   * 行為和敵方王牌一樣是獨立獵殺（自己找目標、自己選兵裝，不是僚機的編隊邏輯）；積極度、命中率、閃躲、耐久的倍率全部是 1。
   */
  constructor(public ac: Aircraft, public sim: Sim, public index: number, public demo = false) {
    this.isWingman = ac.faction === 'ally' && !demo;
    const lo = ac.loadout;
    if (demo) {
      this.style = ENEMY_STYLES.balanced;
      const s = { ...SKILLS[4] };
      s.reaction *= 0.28; s.aimError *= 0.3; s.energy = Math.min(1, s.energy + 0.1);
      this.baseSkill = s;
      this.grpBase = { label: '自動飛行展示', aggression: 1, accuracy: 1, evasion: 1, hp: 1 };
      this.state = 'ingress';
    } else if (this.isWingman) {
      this.style = WINGMAN_STYLES[lo.aiStyle] || WINGMAN_STYLES.free;
      this.baseSkill = { ...SKILLS[lo.skill || 3] };      // 僚機個別的技術等級（預設 3）
      this.state = 'formation';
      this.grpBase = AI_GROUPS.wingman;
    } else {
      this.style = ENEMY_STYLES[lo.aiStyle] || ENEMY_STYLES.balanced;
      const base = DIFFICULTIES[sim.roster.settings.difficulty].baseSkill;
      let lv = lo.difficulty && lo.difficulty !== 'auto' ? Number(lo.difficulty) : base;
      if (lo.ace) lv += 2;        // ACE：比同場敵機高兩級
      const s = { ...SKILLS[clamp(lv, 1, 4)] };
      if (lo.ace) { s.reaction *= 0.28; s.aimError *= 0.3; s.energy = Math.min(1, s.energy + 0.1); }
      this.baseSkill = ac.pilot === 'TYRANT' ? { ...TYRANT_SKILL, missileDelay: [...TYRANT_SKILL.missileDelay] as [number, number] } : s;      // Tyrant：固定用自己的技術等級
      this.grpBase = ac.def.id === 'UAV' ? AI_GROUPS.uav : lo.ace ? (sim.isCerbEscort(ac) ? AI_GROUPS.cerbEscort : AI_GROUPS.ace) : AI_GROUPS.enemy;      // 第 41.53 版：地獄犬隊員用自己的群組
    }
    this.skill = { ...this.baseSkill };
    this.applyGroup();
    if (!ac.isPlayer) { ac.maxHp = ac.def.maxHP * Math.max(0.1, this.grp.hp || 1); ac.hp = ac.maxHp; }      // 耐久倍率（僚機預設 5 倍）
  }

  /** 套用群組倍率（積極度、命中率、閃躲）。出擊時與參數面板套用時呼叫 */
  /** 第 42.13 版：這一架自己的命中率（第二關無人機每架 0.35～0.5 隨機）；null = 用群組的 */
  accFix: number | null = null;
  applyGroup() {
    const g = this.accFix !== null ? { ...this.grp, accuracy: this.accFix } : this.grp, s = this.skill, b = this.baseSkill;
    s.aimError = b.aimError / Math.max(0.1, g.accuracy);
    s.gunSkill = clamp(b.gunSkill * g.accuracy, 0.05, 1);
    s.evadeSkill = clamp(b.evadeSkill * g.evasion, 0, 1);
    s.flareSkill = clamp(b.flareSkill * Math.sqrt(g.evasion), 0, 0.97);
    s.missileInterval = b.missileInterval / clamp(g.aggression, 0.15, 4);
    s.missileDelay = [b.missileDelay[0] / clamp(g.aggression, 0.3, 3), b.missileDelay[1] / clamp(g.aggression, 0.3, 3)];
    this.ac.aiAccuracy = g.accuracy; this.ac.aiEvasion = g.evasion;
    // 閃躲倍率超過 1 的部分 = 閃飛彈的飛行技巧（第 41.4 版）：1 → 0、5 以上 → 1（見 evade）
    this.mastery = this.demo ? 1 : clamp((g.evasion - 1) / 4, 0, 1);      // 自動飛行展示：閃飛彈的飛行技巧固定最高
  }
  private baseSkill!: SkillLevel;

  get order(): WingOrder { return this.sim.wingOrderOf(this.ac); }
  onOrder() { this.retargetTimer = 0; this.thinkTimer = rand(0.1, 0.4); this.engageTimer = 0; if (this.state === 'extend') this.setState('engage'); }
  setState(s: AIState) { if (this.state !== s) { this.state = s; this.stateTimer = 0; } }

  // ------------------------------------------------------------------ 決策
  private pilotMissileTime(m: Missile, distance: number, closing: number) {
    // A guided round can turn back in. Give nearby live rounds a conservative ETA.
    const guidedClosing = distance < 1600 ? m.speed * 0.46 : 0;
    return distance / Math.max(1, closing, guidedClosing);
  }

  private think() {
    const ac = this.ac, sim = this.sim;
    this.retargetTimer -= this.skill.reaction;
    // 威脅：來襲飛彈
    this.threat = null;
    let best = 1e9;
    for (const m of ac.incoming) {
      // 第 43.83 版（使用者回報：pilot AI 一直在閃根本打不中的 AAM）：自動飛行不為 ANZU 的 AAM 做迴避機動；快打到時照樣放熱焰彈（見 aamFlare）
      if (this.demo && ac.isPlayer && sim.s2 && sim.s2.isAam(m)) continue;
      const separation = _v.subVectors(ac.pos, m.pos);
      const distance = separation.length();
      const closing = _v2.copy(m.dir).multiplyScalar(m.speed).sub(ac.state.vel).dot(separation) / Math.max(1, distance);
      const tti = this.demo ? this.pilotMissileTime(m, distance, closing) : distance / Math.max(150, m.speed);
      if (tti < best) { best = tti; this.threat = m; }
    }
    // 技巧越好，越早察覺、越早把飛彈放到側面。自動飛行展示（第 41.5 版）：飛彈剩 4 秒才處理，之前照樣進攻（不為了遠方的飛彈放掉眼前的目標）
    const noticeTime = this.demo ? (sim.s2?.stage === 'boss' ? 3.2 : 4.5) : 1.2 + 4 * this.skill.evadeSkill + 1.5 * this.mastery;
    if (this.threat && best < noticeTime + (this.demo && this.state === 'evade' ? 0.65 : 0)) {
      if (this.state !== 'evade') { this.evadeSide = randSign(); this.setState('evade'); }
    } else if (this.state === 'evade') this.setState(ac.target ? 'engage' : 'ingress');

    // 目標
    if (!ac.target || !ac.target.active || this.retargetTimer <= 0) {
      this.pickTarget();
      this.retargetTimer = this.demo ? 0.26 : this.style.retarget * rand(0.8, 1.3);      // 展示 AI 隨時注意僚機有沒有被咬
    }
    if (this.state === 'evade') return;
    if (this.demo && sim.s2?.stage === 'boss' && (ac.target as any)?.bossPart) this.setState('engage');

    if (!ac.target) { this.setState(this.isWingman ? 'formation' : 'ingress'); return; }
    if (this.state === 'formation' || this.state === 'ingress') this.setState('engage');
    if (this.state === 'engage') {
      const corner = cornerSpeed(ac.def);
      this.wantHighG = Math.random() < this.style.highGUse * this.skill.highG && ac.state.speed > corner * 0.8;
      // 第 43.19 版（使用者回報：明明幾乎必中卻遲遲不開火，等敵機轉開才打）：自動飛行原本同時跑兩套選武器的邏輯——
      //   這裡的 chooseWeapon 沒滿足特殊條件就選回標準飛彈，demoWeapon 又在標準飛彈打不到時換成特殊兵裝，兩邊來回切；
      //   每換一次鎖定就歸零（實測 600 秒換 106 次；「幾乎必中」的時間裡有 1,400 多幀鎖定進度是 0）。自動飛行改成只用 demoWeapon
      if (!this.demo) this.chooseWeapon();
      // 被咬尾時，會 PSM 的機型／風格嘗試讓對手衝過頭
      if ((this.style.usePSM || ac.ace) && this.skill.level >= 3 && ac.def.supportsPSM && this.psmTimer <= 0 && ac.state.psmCooldown <= 0) {
        const chaser = sim.hostilesOf(ac).find((h) => h.target === ac && h.pos.distanceTo(ac.pos) < 900 &&
          _v.subVectors(ac.pos, h.pos).normalize().dot(h.state.fwd) > 0.9 && _v.dot(ac.state.fwd) > 0.5);
        if (chaser && ac.state.speed < ac.def.psm!.maxEntrySpeed && ac.state.speed > ac.def.minControllableSpeed * 1.15 &&
          ac.pos.y - terrainHeight(ac.pos.x, ac.pos.z) > 900 && Math.random() < 0.5) this.psmTimer = 1.5;
      }
      if (!this.demo && this.engageTimer > this.style.patience * (this.isWingman && sim.wingOrdered && sim.wingOrder !== 'free' ? 2.2 : 1)) this.startExtend();
    }
  }

  private startExtend() {
    const ac = this.ac, t = ac.target;
    this.extendDir.copy(ac.state.fwd).setY(0);
    if (t) {
      _v.subVectors(ac.pos, t.pos).setY(0).normalize();
      this.extendDir.normalize().multiplyScalar(0.6).add(_v);    // 以目前航向為主，稍微遠離目標
    }
    this.extendDir.setY(rand(-0.05, 0.25)).normalize();
    this.extendTime = rand(4.5, 7.5);
    this.engageTimer = 0;
    this.setState('extend');
  }

  private laserTarget: Aircraft | null = null;

  private nextLaserTargetAt = 0;

  private continueLaserAttack() {
    const ac = this.ac, sim = this.sim, ws = ac.weapons;
    if (!ws.laser.on) { this.nextLaserTargetAt = 0; return; }
    if (this.targetHeld()) return;      // 第 43.78 版：玩家選的目標優先
    if (this.returningToResupply || this.state === 'recover' || this.state === 'formation') return;      // 第 43.15 版：閃飛彈中也繼續照射同一個目標
    const rangeSquared = ws.lockRange() ** 2;
    const previous = this.laserTarget;
    if (previous?.active && !previous.hidden && previous.pos.distanceToSquared(ac.pos) <= rangeSquared) {
      ac.target = previous;
      return;
    }
    this.laserTarget = null;
    if (sim.time < this.nextLaserTargetAt) return;
    this.nextLaserTargetAt = sim.time + 0.12;
    const remaining = ws.current.def.burnTime - ws.laser.t;
    const origin = laserOrigin(ac, _laserOffset);
    let best: Aircraft | null = null, bestTime = remaining - 0.18;
    for (const candidate of sim.selectableOf(ac)) {
      if (sim.aceImmuneTo(candidate, ac)) continue;
      if (this.demo && this.hullResisted(candidate, 'TLS')) continue;      // 第 43.84 版：雷射不照本體
      const offset = _laserTrack.subVectors(candidate.pos, origin);
      const distanceSquared = offset.lengthSq();
      const minimum = (candidate as Aircraft & { bossPart?: boolean }).bossPart ? 1050 : 350;
      if (distanceSquared >= rangeSquared || distanceSquared < minimum ** 2) continue;
      const distance = Math.sqrt(distanceSquared);
      const angle = Math.acos(clamp(offset.dot(ac.state.fwd) / distance, -1, 1));
      // Score by time to put the nose on target, including a small distance penalty.
      const time = angle / 0.32 + 0.12 * distanceSquared / rangeSquared;
      if (time >= bestTime || angle > 0.85) continue;
      if (!lineOfSight(origin.x, origin.y, origin.z, candidate.pos.x, candidate.pos.y, candidate.pos.z)) continue;
      best = candidate;
      bestTime = time;
    }
    if (!best) return;
    this.laserTarget = ac.target = best;
    ws.locks.length = 0;
    this.fireDelay = -1;
    this.engageTimer = 0;
    if (this.state === 'ingress') this.setState('engage');
  }

  /**
   * 第 43.78 版（使用者指定）：自動飛行中玩家一樣能操作，而且優先：玩家切換的目標／兵裝，AI 不會換掉。
   *   目標保留到它被擊落、消失或不能再選；兵裝保留到那一種彈藥用完。
   *   第 43.79 版（使用者指定）：玩家 3 秒沒有任何輸入（右搖桿轉鏡頭、開暫停選單不算）就還給 AI
   */
  manualTarget: Aircraft | null = null;
  manualWeapon = -1;
  /** 玩家最後一次輸入的時間（main.control 寫入） */
  manualAt = -99;
  private manualIdle() { if (this.sim.time - this.manualAt <= 3) return false; this.manualTarget = null; this.manualWeapon = -1; return true; }
  /** 玩家選的兵裝還有效嗎（有效時 AI 不換兵裝） */
  private weaponHeld() {
    if (!this.demo || this.manualWeapon < 0 || this.manualIdle()) return false;
    const ws = this.ac.weapons, sl = ws.slots[this.manualWeapon];
    if (!sl || sl.ammo <= 0) { this.manualWeapon = -1; return false; }
    if (ws.selected !== this.manualWeapon) ws.select(this.manualWeapon);
    return true;
  }
  private targetHeld() {
    const m = this.manualTarget;
    if (!this.demo || !m || this.manualIdle()) return false;
    if (!m.active || !this.sim.selectableOf(this.ac).includes(m)) { this.manualTarget = null; return false; }
    if (this.ac.target !== m) { this.ac.target = m; this.ac.weapons.locks.length = 0; }
    return true;
  }
  private pickTarget() {
    const ac = this.ac, sim = this.sim;
    if (this.targetHeld()) return;
    // 第 41.28 版：自動飛行也打地面與海上目標（玩家能鎖定的目標都算）
    // 第 43.18 版（使用者回報：ANZU 現身後，CIWS 的選定框與左上角的 TARGET 文字一直閃）：飛在 ANZU 本體下方時，
    //   Stingray 每一步都清掉部位目標（部位全在機背，下方選不到），自動飛行挑目標卻沒套用同一條規則，下一步又選回來——
    //   實測 30 秒內來回 104 次。現在和玩家的選取規則一致：本體下方、或部位隱形中時，不挑 ANZU 的任何部位
    const hs = (this.demo ? sim.targetsOf(ac).filter((h) => !((h as any).bossPart && (h.hidden || belowStingray(ac.pos.y)))) : sim.hostilesOf(ac)).filter((h) => !this.unseen(h));      // 第 44.41 版：匿蹤中的敵機不挑
    if (this.demo && ac.weapons.laser.on && this.laserTarget?.active && hs.includes(this.laserTarget) &&
      this.laserTarget.pos.distanceTo(ac.pos) <= ac.weapons.lockRange()) return;
    if (!hs.length && !(this.isWingman && sim.s2 && sim.s2.revealed)) { ac.target = null; return; }      // 第 42.7 版：第二關沒有敵機時，僚機仍可能去打 Stingray
    const friends = sim.friendsOf(ac);
    const countOn = (h: Aircraft) => friends.reduce((n, f) => n + (f.target === h ? 1 : 0), 0);
    const baseScore = (h: Aircraft) => {
      const d = h.pos.distanceTo(ac.pos);
      _v.subVectors(h.pos, ac.pos).normalize();
      const off = Math.acos(clamp(_v.dot(ac.state.fwd), -1, 1));
      return d / 1000 + off * 0.9 - (h === ac.target ? 1.5 : 0) + h.damagePct * -0.01;
    };
    let pick: Aircraft | null = null;
    // 劇情指定的優先目標（玩家下過僚機命令時，以玩家的命令為準）
    const pref = this.isWingman && (sim.wingOrdered || !sim.contact) ? null : sim.story.preferTarget(ac);
    if (pref) pick = pref;
    else if (this.isWingman) {
      const pl = sim.player, order = this.order;
      // 尚未接敵（沒有敵機進入玩家可選目標的距離、玩家沒有目標、空中沒有敵方飛彈）：一律跟著玩家編隊
      const contact = sim.contact;
      // 自己正被打：任何命令下都可以先處理貼身的威脅
      const self = hs.filter((h) => h.target === ac && h.pos.distanceTo(ac.pos) < 2500).sort((a, b) => baseScore(a) - baseScore(b))[0] || null;
      if (order === 'attack') {
        // 集中攻擊：全隊打玩家選的目標；玩家沒有目標時等同分散交戰
        if (pl.target && pl.target.active) pick = pl.target;
      } else if (order === 'cover') {
        // 掩護：只處理威脅玩家的敵機（鎖定或追擊玩家、對玩家發射過飛彈、貼在玩家附近）；咬在玩家尾巴上的最優先。
        // 沒有威脅時不離開，回到玩家身邊的掩護位置。
        const tail = (h: Aircraft) => (_v.subVectors(h.pos, pl.pos).normalize().dot(pl.state.fwd) < -0.3 ? 1 : 0);
        const threats = hs.filter((h) => h.target === pl || pl.incoming.some((m) => m.owner === h) || h.pos.distanceTo(pl.pos) < 3500);
        threats.sort((a, b) => (a.pos.distanceTo(pl.pos) - tail(a) * 2500 + countOn(a) * 1200) - (b.pos.distanceTo(pl.pos) - tail(b) * 2500 + countOn(b) * 1200));
        pick = threats[0] || null;
      } else if (order === 'formation') {
        const near = hs.filter((h) => h.pos.distanceTo(ac.pos) < 2600 || (h.target === ac && h.pos.distanceTo(ac.pos) < 5000));
        near.sort((a, b) => baseScore(a) - baseScore(b));
        pick = near[0] || null;
      }
      if (!pick && (order === 'free' || order === 'attack') && contact) {
        // 分散交戰：避免全部追同一架（玩家的目標也算已有人處理）
        hs.sort((a, b) => (baseScore(a) + (countOn(a) + (pl.target === a ? 1 : 0)) * 3) - (baseScore(b) + (countOn(b) + (pl.target === b ? 1 : 0)) * 3));
        pick = hs[0] || null;
      }
      if (!contact && order !== 'attack') pick = null;
      if (!pick && self && contact) pick = self;
      // 第 42.7 版（使用者指定）：僚機對 Stingray 的攻擊欲望（預設 10%）與命中率（5%）：
      //   Stingray 現形、沒有隱形時，每 10 秒擲一次骰子，中了就在接下來 10 秒去打它一個活著的部件（不是本體）；自己被咬住時先處理貼身威脅
      const s2 = sim.s2;
      // 第 43.46 版：第四階段拆 CIWS 時，只有 1.2 km 內緊咬著的敵機才先處理（無人機很多，原本只要被追著就永遠輪不到）
      if (s2 && s2.revealed && s2.stage !== 'end' && !s2.cloaked && !self) {
        const now = sim.time;
        if (now >= this.s2Until && now >= this.s2Next) {
          this.s2Next = now + 10;
          if (Math.random() < AI_GROUPS.wingVsStingray.aggression) {
            const parts = s2.parts.filter((p) => p.active && !p.isHull && p.cloakT <= 0 && !p.hidden);      // 第 44.63 版：這個階段打不壞的部件（hidden）不挑
            this.s2Part = parts.length ? parts[Math.floor(Math.random() * parts.length)] : null;
            if (this.s2Part) this.s2Until = now + 10;
          }
        }
        if (now < this.s2Until && this.s2Part && this.s2Part.active) pick = this.s2Part;
        // 第 43.46 版：最後階段拆 CIWS 改由 Stingray 派任務（updateCiwsHelp：飛到位置、射必中飛彈），這裡不再挑 CIWS
      }
    } else {
      const bias = sim.diff.playerBias;   // 難度越高越愛找玩家；簡單時反而略偏好僚機
      if (this.style.followLead) {
        const lead = sim.enemies.find((e) => e.active && e !== ac && e.wave === ac.wave && !e.ai!.style.followLead);
        if (lead && lead.target && lead.target.active) pick = lead.target;
      }
      if (!pick) {
        if (this.demo) {
          const d = this.demoPick(hs);
          hs.length = 0; if (d) hs.push(d);      // 第 42.13 版：沒有適合的目標就是沒有（原本會沿用名單第一個，例如隱形中的 Stingray 本體）
        } else hs.sort((a, b) => (baseScore(a) + countOn(a) * 2 - (a.isPlayer ? bias : 0)) - (baseScore(b) + countOn(b) * 2 - (b.isPlayer ? bias : 0)));
        pick = hs[0] || null;
      }
    }
    if (pick !== ac.target) { ac.target = pick; ac.weapons.locks.length = 0; this.fireDelay = -1; this.engageTimer = 0; }
    const vt = this.isWingman && !!pick && pick.pilot === 'TYRANT';
    if (vt !== this.vsTyrant) { this.vsTyrant = vt; this.applyGroup(); }
    const vs = this.isWingman && !!pick && !!(pick as any).bossPart;

    if (vs !== this.vsStingray) { this.vsStingray = vs; this.applyGroup(); }
    // 掩護命令：對「正在攻擊玩家」的敵機，僚機的飛彈命中率加倍（對 Tyrant 例外），掩護才真的有用
    if (this.isWingman) this.ac.aiAccuracy = this.grp.accuracy * (!vt && !vs && this.order === 'cover' && !!pick && pick.target === this.sim.player ? 2 : 1);

  }

  /**
   * 自動飛行展示的選目標（第 41.5 版）：有目的地打，不亂換。
   *   1. 已經快把眼前的目標打下來（2.2 km 內、機鼻 20° 內）→ 先打完。
   *   2. 救援：咬在僚機尾巴上的敵機（3.5 km 內、機鼻對著僚機）最優先，僚機傷得越重越優先。
   *   3. 正在咬我的、拿飛彈打僚機的，其次。
   *   4. 其餘依「飛過去要多久」（距離＋要轉的角度）挑最快打得到的；不去碰還在減傷中的 Tyrant。
   *   換目標要明顯比現在的好（差 2.5 分以上）才換，避免在兩架之間來回擺頭。
   */
  rescueOf: Aircraft | null = null;
  private demoPick(hs: Aircraft[]): Aircraft | null {
    const ac = this.ac, sim = this.sim, s = ac.state;
    const cur = ac.target && ac.target.active ? ac.target : null;
    // 第 41.30 版：地圖上只要還有敵機（不論多遠），一律先飛去打敵機；地面／海上目標只有在沒有敵機時才打
    const airAny = hs.some((h) => !(h as any).ground && h.active && h.alive);
    if (cur && !(airAny && (cur as any).ground && !(cur as any).bossPart)) {
      const R = cur.pos.distanceTo(ac.pos), ata = Math.acos(clamp(_v.subVectors(cur.pos, ac.pos).normalize().dot(s.fwd), -1, 1));
      if (R < 2200 && ata < 0.35 && sim.story.damageMul(cur) >= 1 && !(cur as any).bossPart && !sim.s2?.revealed) return cur;
    }
    const friends = sim.friendsOf(ac).filter((f) => f !== ac && f.alive);
    let best: Aircraft | null = null, bestS = 1e9, curS = 1e9, resc: Aircraft | null = null;
    // 地面／海上目標：附近（9 公里內）還有敵機時排在後面；沒有空中威脅時照距離與方位挑
    //   空中的敵機是主要任務：20 公里內還有敵機時地面目標排在很後面（順路才打）
    const airNear = hs.some((h) => !(h as any).ground && h.pos.distanceTo(ac.pos) < 20000);
    // 第 42.13 版（使用者回報：自動飛行完全不會打第二關）：Stingray 的部件原本被當成地面目標——只要地圖上還有任何敵機（無人機一直補）就排到最後，
    //   永遠不去打 Stingray。改成：Stingray 現形、沒有隱形時，它的部件是主要目標（照玩家的順序：防空 → 引擎 → 核心 → 本體最後），
    //   只有 3 公里內正咬著我的敵機先處理；隱形中、在本體下方看不到的部件不選
    const s2 = sim.s2, s2On = !!(s2 && s2.revealed && !s2.cloaked && s2.stage === 'boss' && !s2.sinking);
    if (ac.isPlayer && s2?.stage === 'boss' && !s2.sinking) {
      if (s2.cloaked) {
        const nearby = hs.filter(h => !(h as any).ground && h.active &&
          h.pos.distanceToSquared(s2.pos) < 4200 ** 2 &&
          ac.weapons.inEnvelope(h));
        return nearby.sort((a, b) => a.pos.distanceToSquared(ac.pos) - b.pos.distanceToSquared(ac.pos))[0] ?? null;
      }
      const attackable = hs.filter(h => {
        const part = h as any;
        return part.bossPart && h.active && !h.hidden && !part.proxyOf &&
          (!part.isHull || s2!.hpFrac > 0) && sim.story.damageMul(h) > 0;
      });
      if (!attackable.length) return null;
      hs = attackable;
    }
    const chased = hs.some((h) => !(h as any).ground && h.target === ac && h.pos.distanceTo(ac.pos) < 3000);
    const uavMany = !!(s2 && s2.uavsAlive >= STINGRAY.cloak.uavN);      // 第 42.13 版：無人機還有 3 架以上時先清無人機（Stingray 這時大多在隱形）
    for (const h of hs) {
      const R = h.pos.distanceTo(ac.pos);
      const off = Math.acos(clamp(_v.subVectors(h.pos, ac.pos).normalize().dot(s.fwd), -1, 1));
      let sc = R / 1000 + off * 1.6 - h.damagePct * 0.02;
      const bp = h as any;
      if (bp.bossPart) {
        if (!s2On || h.hidden || !h.active || bp.proxyOf) continue;
        if (bp.isHull && (s2!.hpFrac <= 0 || sim.story.damageMul(h) <= 0)) continue;
        if (bp.isHull && !this.canHurtHull(h)) continue;      // 第 43.86 版：沒有任何武器能打時不選本體
        const rank = bp.isHull ? (s2!.enginesLeft === 0 ? -10 : s2!.phase === 2 ? -4 : 0) :
          bp.part === 'engine' || bp.part === 'mainEngine' ? -5 :
          bp.part === 'ciws' ? -7 : bp.part === 'core' ? (s2!.phase >= 4 ? (s2!.enginesLeft === 0 ? -16 : -7) : -2) : 4;      // 第 43.42 版：引擎全毀後只差產生器就能擊落（被攔截太多時仍先拆 CIWS，見下）
        sc = R / 1000 * 0.65 + off * 3 + rank - h.damagePct * 0.035 + (chased ? 5 : 0) + (uavMany ? 3 : 0);
        if (h.tgt && !bp.isHull && s2!.phase >= 4) sc -= 7;      // 第 43.42 版（使用者指定）：標成 TGT 的部件（最後階段的主引擎、副引擎）最優先
        // 第 43.43 版（使用者指定）：最近 45 秒自己的飛彈被 CIWS 攔下 3 發以上 → 先轉頭拆 CIWS（降低被攔截的機率、少浪費飛彈）
        //   第 43.46 版（使用者指定）：最後階段僚機會去拆 CIWS——還有僚機在的話，主角不轉頭，保留彈藥打 TGT
        const wingsHelp = s2!.phase >= 4 && sim.wingmen.some((w) => w.active);
        if (bp.part === 'ciws' && ac.isPlayer && !wingsHelp && (s2 as any).recentIntercepts(ac) >= 3) sc -= 20;
      } else if ((h as any).ground) sc += airAny ? 1000 : airNear ? 14 : 1.5 - ((h as any).kind === 'sam' ? 1 : 0);
      else if (s2On && h.target !== ac && !uavMany) sc += 12;      // Stingray 開打時，沒在咬我的無人機、護航機排在部件後面      // 有敵機時地面目標排到最後；SAM 威脅較大，先處理
      let saving: Aircraft | null = null;
      for (const f of friends) {
        if (h.target !== f) continue;
        const d = h.pos.distanceTo(f.pos);
        if (d < 3500 && _v.subVectors(f.pos, h.pos).normalize().dot(h.state.fwd) > 0.6) { sc -= 7 + f.damagePct * 0.04; saving = f; }
        else if (f.incoming.some((m) => m.owner === h)) sc -= 2;
      }
      if (h.target === ac && R < 3000) sc -= 3;
      if (sim.story.damageMul(h) < 1) sc += 40;          // Tyrant 減傷中：先清掉隊員
      if (h === cur) { sc -= 2.5; curS = sc; }
      if (sc < bestS) { bestS = sc; best = h; resc = saving; }
    }
    if (cur && curS < 1e8 && best !== cur && bestS > curS - 2.5) { best = cur; resc = null; }      // 第 42.13 版：目前的目標這一輪被排除了（例如 Stingray 隱形）就不要硬留著
    this.rescueOf = resc;
    return best;
  }

  /**
   * 自動飛行展示的空戰飛法（第 41.5 版重寫）：直接、果斷，每個動作都有目的。
   *   接近（3.5 km 外）：碰撞航線攔截，後燃器全開，高度對齊目標（略高一點），筆直飛過去。
   *   追擊（3.5 km 內）：前置追擊（瞄準目標轉彎後會到的位置，從彎道內側切進去），大角度時壓在最佳轉彎速度並拉滿；
   *                      角度收進來後速度跟著目標；太近、接近太快就改落後追擊並減速，不衝過頭。
   *   射擊：機鼻 20° 內、1.3 km 內改用機砲前置點精確瞄準；飛彈只在後半球 3 km 內或 1.4 km 內發射（命中率高的時候才打）。
   *   被咬：只有對方真的在 1 km 內、機鼻正對著我（快要開砲）才急轉 2.5 秒，否則繼續進攻（僚機會處理）；對方衝到前面就反咬。
   *   追擊方式有 1.2 秒的最短維持時間，不會在兩種飛法之間來回切。不做 Yo-Yo 之類的大動作。
   */
  private circleT = 0;
  private dHG = false;
  private bfm = { m: '' as '' | 'yoyo' | 'extend', since: 0, lastAt: -99 };
  private demoBreak = { until: -1, side: 1, from: null as Aircraft | null };
  private demoMode = { m: '', since: -99 };
  /** 第 43.28 版：這一幀用機砲追蹤控制的目標（demoEngage 設定，轉為操縱輸入時套用 gunSteer） */
  private gunTrack: Aircraft | null = null;
  private demoEngage(dt: number, t: Aircraft, corner: number): { speed: number; highG: boolean; brake: boolean } {
    const ac = this.ac, s = ac.state, sim = this.sim;
    _rel.subVectors(t.pos, ac.pos);
    const R = Math.max(1, _rel.length());
    const los = _v2.copy(_rel).multiplyScalar(1 / R);
    const ATA = Math.acos(clamp(los.dot(s.fwd), -1, 1));
    const AA = Math.acos(clamp(los.dot(t.state.fwd), -1, 1));      // 0 = 我在它正後方
    const closure = _v.subVectors(s.vel, t.vel).dot(los);
    let speed = corner * 1.1, highG = false, brake = false;
    // ---- 被咬：對方在 1 km 內、機鼻正對著我
    let att: Aircraft | null = null, attD = 1e9;
    for (const h of sim.hostilesOf(ac)) {
      if (h.target !== ac || !h.active) continue;
      const d = h.pos.distanceTo(ac.pos); if (d > 1000 || d >= attD) continue;
      _v.subVectors(ac.pos, h.pos).multiplyScalar(1 / Math.max(d, 1));
      if (_v.dot(h.state.fwd) > 0.94 && _v.dot(s.fwd) > 0.3) { att = h; attD = d; }
    }
    const shooting = R < 1300 && ATA < 0.25;
    if (att && !shooting && t !== att) {
      if (sim.time > this.demoBreak.until + 1.5 || this.demoBreak.from !== att) {
        const right = _v.crossVectors(s.fwd, UP).normalize();
        this.demoBreak = { until: sim.time + 2.5, side: Math.sign(_lead.subVectors(att.pos, ac.pos).dot(right)) || 1, from: att };
      }
      if (sim.time < this.demoBreak.until) {
        _aim.crossVectors(UP, _lead.subVectors(att.pos, ac.pos).normalize()).multiplyScalar(-this.demoBreak.side);
        _aim.addScaledVector(s.fwd, 0.3).setY(-0.05).normalize();
        highG = s.speed > corner * 0.85; speed = corner;
        this.note = 'BREAK';
        this.fireControl(dt, t, R, ATA);
        if (ac.cmdFire && !this.demoShotOk(R, AA)) { ac.cmdFire = false; this.lastLaunch = -99; }
        this.demoAfterFire(t, R, AA, ATA);
        return { speed, highG, brake };
      }
    }
    // ---- 第 41.13 版：近距離繞圈圈的僵局（BFM）
    // 1.6 公里內、機鼻一直對不到目標（偏離 17° 以上，機砲和飛彈都打不到）累積 7 秒 → 不再硬拚水平迴轉：
    //   1. 先做高 Yo-Yo：放鬆轉彎往上拉，用速度換高度，再從上方翻下來切入（縮短實際需要的迴轉半徑）
    //   2. 25 秒內又陷入僵局 → 拉開距離（卸載、略為俯衝加速，飛到 3 公里外），再回頭用迎頭的角度重新進攻（也有飛彈的射擊機會）
    // 第 41.16 版：3 秒就判斷是僵局（原本 7 秒）。選擇依能量：速度比對方快、或高度比對方高 → 高 Yo-Yo（用多出來的能量換位置）；
    //   能量不佔優，或 20 秒內剛做過 Yo-Yo 還是沒解開 → 拉開距離再迎頭重新進攻
    if (R < 1800 && ATA > 0.3 && !(t as any).ground) this.circleT += dt; else this.circleT = Math.max(0, this.circleT - dt * 1.5);
    const bf = this.bfm;
    // 第 41.16 版：有過失速機動能力的機體（F-22、F-35）在近距離繞圈 1.5 秒後，先把目標放進升力面，
    //   再用過失速機動把機鼻瞬間甩到目標上（同時開火），一招解掉僵局；不能用時才用 Yo-Yo／拉開
    if (!bf.m && this.circleT > 1.5 && ac.def.supportsPSM && ac.def.psm && this.psmTimer <= 0 && s.psmCooldown <= 0 && R < 1500 &&
        s.speed < ac.def.psm.maxEntrySpeed && s.speed > ac.def.minControllableSpeed * 1.15 && ac.pos.y - terrainHeight(ac.pos.x, ac.pos.z) > 900) {
      _qi.copy(s.quat).invert(); _loc.copy(los).applyQuaternion(_qi);
      const rollErr = Math.atan2(_loc.x, _loc.y);
      if (Math.abs(rollErr) < 0.25 && _loc.y > 0.35) { this.psmTimer = 1.4; this.circleT = 0; }
    }
    if (!bf.m && this.circleT > 3) {
      const eAdv = (s.speed - t.state.speed) + (ac.pos.y - t.pos.y) * 0.1;
      bf.m = sim.time - bf.lastAt < 20 || eAdv < -60 ? 'extend' : 'yoyo'; bf.since = sim.time; bf.lastAt = sim.time; this.circleT = 0;
    }
    if (bf.m === 'yoyo') {
      if (sim.time - bf.since > 3.5) bf.m = '';
      else {
        const pitchUp = sim.time - bf.since < 2.2;      // 前段往上拉，後段翻下來對準目標
        if (pitchUp) _aim.copy(los).multiplyScalar(0.35).addScaledVector(UP, 0.85).addScaledVector(t.state.fwd, -0.15).normalize();
        else { predictDisp(t, 1.2, _lead).add(t.pos); _aim.subVectors(_lead, ac.pos).normalize(); }
        this.note = 'HIGH YO-YO';
        this.fireControl(dt, t, R, ATA);
        if (ac.cmdFire && !this.demoShotOk(R, AA)) { ac.cmdFire = false; this.lastLaunch = -99; }
        this.demoAfterFire(t, R, AA, ATA);
        return { speed: ac.def.maxSpeed, highG: !pitchUp && ATA > 0.5 && s.speed > corner * 0.9, brake: false };
      }
    }
    if (bf.m === 'extend') {
      if (R > 2600 || sim.time - bf.since > 5.5) { bf.m = ''; this.demoMode.m = 'intercept'; this.demoMode.since = sim.time; }
      else {
        // 往遠離目標的方向（偏一點，不是正對著背後）卸載加速
        _aim.copy(los).setY(0).normalize().negate().addScaledVector(s.fwd, 0.6).setY(0).normalize();
        _aim.y = ac.pos.y > 1200 ? -0.08 : 0.02; _aim.normalize();
        this.note = 'EXTEND';
        return { speed: ac.def.maxSpeed, highG: false, brake: false };
      }
    }
    // ---- 進攻：選飛法（有最短維持時間）
    let want: string;
    if (R > 3500) want = 'intercept';
    else if (R < 1500 && ATA < 0.5 && closure < 160) want = 'gun';      // 第 43.28 版：機砲優先——1.5 km 內、機鼻 30° 內就進入機砲追蹤（原本 1.3 km、20°、接近率 90 以下）
    else if (R < 900 && closure > 50 && ATA < 1.2) want = 'lag';
    else want = 'pursuit';
    const m = this.demoMode;
    if (want !== m.m && (sim.time - m.since > 2.2 || want === 'gun' || m.m === '')) { m.m = want; m.since = sim.time; }
    const mode = m.m;
    if (mode === 'intercept') {
      // 碰撞航線：瞄準「照目前速度會相遇的點」
      // 第 41.26 版：相遇點用「平滑過的目標速度」（約 2.5 秒）來算，前置量最多是距離的 22%（約 12°）。
      //   原本直接拿目標當下的速度外推最多 20 秒：十幾公里外的敵機一轉彎，相遇點就橫移好幾公里，
      //   機鼻跟著甩二、三十度，甚至在十五公里外做一個桶滾去追那個點
      if (this.tvOf !== t) { this.tvOf = t; this.tvF.copy(t.vel); }
      this.tvF.lerp(t.vel, Math.min(1, dt / 2.5));
      const tl = clamp(R / Math.max(120, closure + 80), 0, 20);
      _lead.copy(this.tvF).multiplyScalar(tl);
      const lm = _lead.length(), lcap = R * 0.22;
      if (lm > lcap) _lead.multiplyScalar(lcap / lm);
      _lead.add(t.pos);
      _lead.y += clamp(t.pos.y - ac.pos.y, -1500, 1500) * 0.3 + 200;      // 高度對齊目標、略高一點（位能優勢）
      _aim.subVectors(_lead, ac.pos).normalize();
      speed = ac.def.maxSpeed;
      highG = ATA > 1.2 && s.speed > corner;
    } else if (mode === 'pursuit') {
      const tl = clamp(R / Math.max(s.speed, 150), 0.2, 2.5) * (ATA > 0.8 ? 0.9 : 0.65);
      predictDisp(t, tl, _lead).add(t.pos);
      _aim.subVectors(_lead, ac.pos).normalize();
      const w = t.state.speed + clamp((R - 600) * 0.15, -40, 160);
      speed = clamp(ATA > 0.6 ? Math.min(w, corner * 1.05) : w, corner * 0.85, ac.def.maxSpeed);
      // High-G 有遲滯：0.7 rad 以上才開、0.45 以下才關（原本在門檻附近一開一關，速度一掉一掉）
      this.dHG = this.dHG ? ATA > 0.45 : ATA > 0.7;
      highG = this.dHG && s.speed > corner * 0.92;
    } else if (mode === 'lag') {
      _lead.copy(t.state.fwd).multiplyScalar(-clamp(R * 0.45, 120, 320)).add(t.pos);
      _aim.subVectors(_lead, ac.pos).normalize();
      speed = Math.max(corner * 0.8, t.state.speed - 20);
      brake = closure > 80;
    } else {
      gunSolution(ac, t, _lead);
      _aim.subVectors(_lead, ac.pos).normalize();
      // 第 43.28 版：機砲距離控制在 400～700 m（命中率最高、又不會衝過頭）
      speed = clamp(t.state.speed + clamp((R - 550) * 0.22, -60, 110), corner * 0.75, ac.def.maxSpeed);
      brake = R < 500 && closure > 30;
      if (R > 220 && !(t as any).ground && Math.acos(clamp(_aim.dot(s.fwd), -1, 1)) < 0.4 && (closure < 140 || R > 650)) this.gunTrack = t;
    }
    this.note = (this.rescueOf ? 'RESCUE ' : '') + mode.toUpperCase();
    // 高度上限：和其他 AI 一樣，留在交戰高度附近
    const altFt = ac.pos.y / 0.3048, capFt = clamp(sim.roster.settings.altitude / 0.3048 + 10800, 16000, 26000);
    if (altFt > capFt && t.pos.y / 0.3048 < altFt + 1500) _aim.setY(_aim.y - clamp((altFt - capFt) / 6000, 0, 1) * 0.4).normalize();
    this.engageTimer += dt;
    this.demoTLS(t, R, ATA);
    this.fireControl(dt, t, R, ATA);
    if (ac.cmdFire && !ac.weapons.laser.on && ac.weapons.current.def.kind !== 'laser' && !this.demoShotOk(R, AA)) { ac.cmdFire = false; this.lastLaunch = -99; }
    this.demoAfterFire(t, R, AA, ATA);
    return { speed, highG, brake };
  }
  /**
   * 自動飛行也會對僚機下命令（第 41.22 版），像玩家一樣用方向鍵的四個命令，每 2 秒評估一次、同一個命令至少維持 15 秒：
   *   - 自己被咬住（1.5 公里內有敵機在正後方對著我）→ 掩護（COVER）
   *   - 選定的目標是王牌、頭目，而且 6 公里內 → 集中攻擊（ATTACK）
   *   - 其他 → 自由交戰（FREE）
   *   特殊兵裝：有王牌在場時允許、其餘時候也允許（只在被關掉時打開）
   */
  private cloakContact = new THREE.Vector3();
  private cloakVelocity = new THREE.Vector3();
  private cloakSeenAt = -Infinity;
  private cloakRippleAt = -Infinity;
  private cloakShotAt = -Infinity;

  private observeStingray() {
    const { ac, sim } = this, boss = sim.s2;
    const bait = !!boss && ac.isPlayer && boss.baitWanted;
    if (!ac.isPlayer || (boss?.stage !== 'boss' && !bait)) {
      this.cloakSeenAt = this.cloakRippleAt = -Infinity;
      return;
    }
    // 第 43.17 版【提案】：需要射飛彈誘發雷射冷卻時（Stingray.baitWanted），用 Spoiler 給的大概位置（真實位置 ±150 m，每 3 秒更新一次）
    //   飛過去、對準後射飛彈，和僚機一起湊滿五座冷卻。原本只在魔王戰、而且 14 秒內看過 ANZU 時才會打
    if (bait && !boss!.visible && sim.time - this.cloakSeenAt > 3) {
      this.cloakContact.copy(boss!.pos).add(_lead.set((Math.random() - 0.5) * 300, 0, (Math.random() - 0.5) * 300));
      this.cloakVelocity.copy(boss!.vel);
      this.cloakSeenAt = sim.time;
      return;
    }
    if (boss.visible && ac.pos.distanceToSquared(boss.pos) < 12000 ** 2) {
      this.cloakContact.copy(boss.pos);
      this.cloakVelocity.copy(boss.vel);
      this.cloakSeenAt = sim.time;
      return;
    }
    if (!boss.cloaked || sim.time - this.cloakSeenAt > 14) return;
    const estimate = _lead.copy(this.cloakContact).addScaledVector(this.cloakVelocity, sim.time - this.cloakSeenAt);
    for (const ripple of boss.ripples) {
      if (ripple.t <= this.cloakRippleAt || sim.time - ripple.t > 2) continue;
      if (Math.hypot(ripple.x - estimate.x, ripple.z - estimate.z) > 420) continue;
      this.cloakContact.set(estimate.x * 0.75 + ripple.x * 0.25, estimate.y, estimate.z * 0.75 + ripple.z * 0.25);
      this.cloakSeenAt = sim.time;
      this.cloakRippleAt = ripple.t;
      break;
    }
  }

  private aimAtCloakedStingray() {
    const { ac, sim } = this, ws = ac.weapons;
    const age = sim.time - this.cloakSeenAt;
    if (age > 12) return false;
    const contact = _rel.copy(this.cloakContact).addScaledVector(this.cloakVelocity, age);
    const distance = contact.distanceTo(ac.pos);
    if (distance < 750) return false;
    // 第 43.84 版：隱形中的 ANZU 打得到的幾乎都是本體——本體對電磁砲、雷射、機砲減傷，只用飛彈
    const slot = ws.slots.find(slot => slot.def.id === 'MSL' && slot.ammo > 0 && ws.readyRails(slot) > 0)
      ?? ws.slots.find(slot => slot.def.kind !== 'laser' && slot.def.kind !== 'rail' && slot.ammo > 0 && ws.readyRails(slot) > 0);
    if (!slot) return false;
    const direct = slot?.def.kind === 'laser' || slot?.def.kind === 'rail';
    // 第 43.83 版（使用者回報：pilot AI 自己不去觸發 CIWS 冷卻，都在等僚機）：要誘發 CIWS 時（baitWanted）只用飛彈——
    //   機砲不會被 CIWS 攔截，原本靠近到機砲射程內就改用機砲，等於沒在誘發
    const wantBait = !!sim.s2?.baitWanted;
    if (wantBait && !slot) return false;
    const gun = false;
    const flightTime = gun ? distance / 900 : direct ? 0 :
      distance / Math.max(220, Math.min(slot?.def.speed ?? 650, ac.state.speed + 190));
    _aim.copy(contact).addScaledVector(this.cloakVelocity, flightTime).sub(ac.pos).normalize();
    this.note = 'S2 CLOAK INTERCEPT';
    const tolerance = Math.min(0.045, 58 / distance);
    if (age > 7 || ac.state.fwd.angleTo(_aim) > tolerance || sim.time - this.cloakShotAt < 1.8) return true;
    if (gun) ac.cmdGun = true;
    else if (slot && (direct || distance < 3200)) {
      if (ws.laser.on) return true;
      if (!this.weaponHeld()) ws.select(ws.slots.indexOf(slot));
      ac.target = null;
      ws.locks.length = 0;
      ac.cmdFire = true;
      this.cloakShotAt = sim.time;
    }
    return true;
  }

  private returningToResupply = false;

  /** 第 43.42 版：飛彈打完後用機砲打的進度（多久沒有造成傷害） */
  private gunTry = { t0: -1, prog: 0 };
  private hullGunT = 0; private hullGunLast = -1;
  private updateResupplyIntent() {
    const { ac, sim } = this, G = this.gunTry;
    const s2 = sim.s2;
    if (!this.demo || !ac.isPlayer || sim.freeFlight || sim.result || s2?.stage !== 'boss') {
      this.returningToResupply = false; G.t0 = -1;
      return;
    }
    // 第 43.42 版（使用者指定）：飛彈（含特殊兵裝）全部打完才考慮補給；還有機砲就繼續用機砲打 ANZU 的部件，
    //   機砲也打完、或者用機砲一段時間（一般 45 秒、最後階段 75 秒）都沒有造成任何傷害（接近不了、隱形中打不到），才離開去補給
    const msl = ac.weapons.slots.reduce((sum, slot) => sum + slot.ammo, 0);
    if (msl > 0) { this.returningToResupply = false; G.t0 = -1; return; }
    if (ac.weapons.gunAmmo <= 0) { this.returningToResupply = true; return; }
    if (this.returningToResupply) return;      // 已經決定回去了：補給完（有飛彈）才會改回來
    const now = sim.time;
    if (G.t0 < 0) { G.t0 = now; G.prog = now; this.hullGunT = 0; }
    // 第 43.87 版（使用者指定）：只剩機砲、輪到要打本體時，先用機砲打 30 秒（累計對著本體的時間）；30 秒後還沒擊落就回去補給
    if ((ac.target as any)?.isHull && (ac.target as any).bossPart) {
      this.hullGunT += now - (this.hullGunLast >= 0 ? this.hullGunLast : now);
      this.hullGunLast = now;
      if (this.hullGunT >= 30) { this.returningToResupply = true; return; }
      G.prog = now;      // 打本體這段只看 30 秒的規則（不套用下面「45／75 秒沒打中部件」）
    } else this.hullGunLast = -1;
    // 有效傷害 = 我自己打中 ANZU 的部件（本體對機砲減傷 98%，打本體不算）
    for (const p of s2.parts) if (!p.isHull && p.lastHitBy === ac && p.lastHitTime > G.prog) G.prog = p.lastHitTime;
    this.returningToResupply = now - G.prog > (s2.phase >= 4 ? 75 : 45);
  }

  private orderT = 0; private orderAt = -99;
  private demoOrders(dt: number) {
    const sim = this.sim, ac = this.ac;
    this.orderT -= dt; if (this.orderT > 0) return; this.orderT = 2;
    if (sim.cine) return;      // 第 44.78 版（使用者指定）：代飛 AI 等動畫（含開場）結束才下命令；玩家在動畫中本來就不能下命令（main.ts control）
    if (sim.freeFlight || !sim.wingmen.some((w) => w.active)) return;
    let want: 'attack' | 'cover' | 'free' = 'free';
    const chased = sim.hostilesOf(ac).some((h) => {
      if (!h.active) return false;
      const d = h.pos.distanceTo(ac.pos); if (d > 1500) return false;
      _v.subVectors(ac.pos, h.pos).multiplyScalar(1 / Math.max(d, 1));
      return _v.dot(h.state.fwd) > 0.85 && _v.dot(ac.state.fwd) > 0.3;
    });
    const t = ac.target;
    if (this.returningToResupply || sim.s2?.stage === 'boss') want = 'cover';
    else if (chased) want = 'cover';
    else if (t && t.active && (t.ace || (t as any).boss) && t.pos.distanceTo(ac.pos) < 6000) want = 'attack';
    const cur = sim.wingOrder || 'free';
    if (want !== cur && (sim.time - this.orderAt > 15 || (want === 'cover' && sim.time - this.orderAt > 6))) {
      sim.commandWingmen(want); this.orderAt = sim.time;
    }
    if (!sim.wingSpecial && sim.time - this.orderAt > 3) sim.toggleWingSpecial();
  }

  /** 展示 AI 的飛彈時機：後半球 3 km 內，或 1.4 km 內（對頭的遠距離飛彈幾乎都會被閃掉，不浪費） */
  /** 目標相對於我的視線角速度（弧度／秒）：越小越容易用雷射持續照住 */
  private losRate(t: Aircraft) {
    const ac = this.ac;
    _v.subVectors(t.pos, ac.pos); const R = Math.max(1, _v.length()); _v.multiplyScalar(1 / R);
    _v2.subVectors(t.vel, ac.state.vel);
    return _v2.addScaledVector(_v, -_v2.dot(_v)).length() / R;
  }
  /**
   * 第 41.28 版：自動飛行的雷射（TLS）。機鼻對準（4° 內）、距離 3.6 公里內、目標相對角速度小（能持續照到）時改用雷射；
   * 地面與海上目標不會動，對準就用。照射中不換武器，機鼻一直對著目標（見 update）
   */
  private demoTLS(t: Aircraft, R: number, ATA: number) {
    const ws = this.ac.weapons;
    if (ws.laser.on) return;
    const i = ws.slots.findIndex((sl) => sl.def.kind === 'laser');
    if (i < 0) return;
    const sl = ws.slots[i];
    if (sl.ammo <= 0 || sl.rails[0] > 0) return;
    const gnd = !!(t as any).ground;
    // 第 43.28 版（使用者：明明能用機砲的時候去打 TLS，很浪費）：兵裝優先序 機砲 > 飛彈 > 特殊兵裝。
    //   空中目標：機砲距離（1.5 km）內不用 TLS；標準飛彈現在就能高命中率發射時也不用（雷射是最後的選擇）
    const m0 = ws.slots[0], mslUp = !!m0 && m0.ammo > 0 && ws.readyRails(m0) > 0;
    const airOk = !gnd && R > 1500 && !(mslUp && this.mslReadyHighPk(t));      // 標準飛彈現在就能高命中率發射 → 先用飛彈
    if (R < 3600 && R > 400 && ATA < 0.07 && (gnd ? true : airOk && this.losRate(t) < 0.09)) { if (ws.selected !== i && !this.weaponHeld()) ws.select(i); }
    else if (ws.selected === i && !ws.laser.on && (R > 4200 || ATA > 0.2)) this.demoWeapon(t);
  }
  /**
   * 第 41.28 版：自動飛行攻擊地面與海上目標。
   *   接近：在目標上空約 2,400 公尺的高度飛過去（不貼地，避開防空砲）
   *   俯衝：水平距離 7 公里內轉入約 15～20° 的淺俯衝，機鼻對準目標，發射飛彈／雷射，近了用機砲
   *   拉起：離地 1,150 公尺或距離 1.5 公里時拉起，偏 35° 脫離，爬回接近高度，再轉回來下一輪
   */
  private gnd = { phase: 'approach' as 'approach' | 'dive' | 'egress', since: -99, side: 1 };
  private demoGround(dt: number, t: Aircraft, corner: number): { speed: number; highG: boolean } {
    const ac = this.ac, s = ac.state, sim = this.sim, G = this.gnd;
    _rel.subVectors(t.pos, ac.pos);
    const R = Math.max(1, _rel.length()), horiz = Math.hypot(_rel.x, _rel.z);
    const ATA = Math.acos(clamp(_v2.copy(_rel).multiplyScalar(1 / R).dot(s.fwd), -1, 1));
    const gy = t.pos.y, agl = ac.pos.y - gy, cruiseAlt = gy + 2400;
    const set = (ph: typeof G.phase) => { if (G.phase !== ph) { G.phase = ph; G.since = sim.time; } };
    if (G.phase === 'approach' && horiz < 7000 && agl > 1500 && ATA < 0.6) set('dive');
    else if (G.phase === 'dive' && !ac.weapons.laser.on && (agl < 1150 || R < 1500 || (ATA > 0.7 && sim.time - G.since > 2.5))) { set('egress'); G.side = Math.random() < 0.5 ? -1 : 1; }
    else if (G.phase === 'dive' && ac.weapons.laser.on && agl < 800) { set('egress'); G.side = Math.random() < 0.5 ? -1 : 1; }
    else if (G.phase === 'egress' && sim.time - G.since > 5 && (horiz > 5500 || sim.time - G.since > 14) && agl > 1700) set('approach');
    let speed = corner * 1.15, highG = false;
    if (G.phase === 'approach') {
      _aim.set(_rel.x, 0, _rel.z).normalize();
      _aim.y = clamp((cruiseAlt - ac.pos.y) / 3000, -0.25, 0.3);
      speed = ac.def.cruiseSpeed * 1.1;
      this.note = 'GND APPROACH';
    } else if (G.phase === 'dive') {
      _aim.copy(_v2);
      speed = Math.min(corner * 1.15, ac.def.cruiseSpeed * 1.05);
      this.note = 'GND ATTACK';
      this.demoTLS(t, R, ATA);
      this.fireControl(dt, t, R, ATA);
      if (!ac.weapons.laser.on && !ac.cmdFire && this.salvoAt < 0 && ac.weapons.readyRails() <= 0) this.demoWeapon(t);
    } else {
      // 脫離：偏離目標方向 35°、往上爬
      const a = Math.atan2(_rel.x, _rel.z) + Math.PI + G.side * 0.6;
      _aim.set(Math.sin(a), 0, Math.cos(a));
      _aim.y = clamp((cruiseAlt + 300 - ac.pos.y) / 1500, 0.05, 0.45);
      speed = ac.def.maxSpeed;
      highG = sim.time - G.since < 1.5 && s.speed > corner;
      this.note = 'GND EGRESS';
    }
    _aim.normalize();
    this.engageTimer += dt;
    return { speed, highG };
  }
  /**
   * 第 42.13 版：自動飛行在第二關的保命動作（有需要時改寫 _aim，回傳 true）：
   *   1. 震盪束：倒數最後 4 秒與發射中，自己離光束的中心線不到「半徑＋350 m」就往垂直光束的方向全速脫離（往上方偏）
   *   2. Stingray 本體：離機身的判定球外緣不到 250 m、而且正朝它飛 → 往上拉開（部件都在機背，從上方離開）
   */
  /**
   * 第 42.13 版：自動飛行打 Stingray 的部件。
   *   CIWS 在遠距離幾乎一定攔得下飛彈（5,000 ft 外 95%），貼近才打得進去（1,000 ft 內 0%）：
   *   第 42.14 版：從部件的正後方略高處追上去（防空武器都在機身後緣），700 m 內才放飛彈，機砲在射程內就打；
   *   貼得太近（220 m 內）或掉到部件下方就往側面閃開 2.5 秒，再重新進入
   */
  private bossRun = { phase: 'in' as 'in' | 'out', since: 0, side: 1 };      // 第 42.14 版：拉開改成 2.5 秒、只有掉到部件下方才拉開
  private demoBoss(dt: number, t: Aircraft, corner: number): { speed: number; highG: boolean } {
    const ac = this.ac, s = ac.state, sim = this.sim, B = this.bossRun, s2 = sim.s2!;
    _rel.subVectors(t.pos, ac.pos);
    const R = Math.max(1, _rel.length());
    const ATA = Math.acos(clamp(_v2.copy(_rel).multiplyScalar(1 / R).dot(s.fwd), -1, 1));
    const up = _up.set(0, 1, 0).applyQuaternion(s2.quat);
    const rise = _v.subVectors(ac.pos, t.pos).dot(up);      // 自己在部件上方幾公尺
    const gunOnly = !ac.weapons.slots.some(slot => slot.ammo > 0);
    const standOff = gunOnly ? 380 : 1050;
    // 第 43.42 版（使用者指定：飛彈打完要用機砲拆）：只剩機砲時不能在 1.5 km 外就拉開（機砲約 1.1 km 才開火）——
    //   貼到 380 m 內、或高度幾乎和部件同高（30 m 內）而且在 700 m 內才拉開
    const tooLow = gunOnly ? rise < 30 && R < 700 : !ac.weapons.laser.on && R < 1500 && rise < 150;
    if (B.phase === 'in' && (R < standOff || tooLow)) { B.phase = 'out'; B.since = sim.time; B.side = _v.crossVectors(s2.fwd, up).dot(_rel) > 0 ? -1 : 1; }
    else if (B.phase === 'out' && sim.time - B.since > 3.5) B.phase = 'in';
    let speed = corner, highG = ATA > 0.55 && R < 3000;
    if (B.phase === 'out') {
      _aim.copy(up).multiplyScalar(0.85).add(_v.copy(s2.fwd).multiplyScalar(0.35)).addScaledVector(_lead.crossVectors(s2.fwd, up), B.side).normalize();      // 往側面略帶爬升地閃開（不再大幅拉高）
      speed = ac.def.maxSpeed; highG = sim.time - B.since < 1.2; this.note = 'S2 BREAK';
      return { speed, highG };
    }
    // 接近點：部件上方（遠的時候高 600 m、近的時候高 120 m），加上 Stingray 的速度前置
    // 1.5 km 內：機鼻直接對著部件（機砲前置點），從上方斜斜壓下去打
    // 第 42.14 版：防空武器都移到機身後緣（使用者的設計：讓攻擊接近正後方追擊，不必反覆爬升、俯衝）——
    //   接近點改成部件的正後方略高（後方 600 m、高 60 m），從後面平平地追上去打；1.5 km 內機鼻直接對著部件
    const ws = ac.weapons;
    this.demoWeapon(t);
    const clearance = clamp((600 - rise) * 1.1, 0, 620);
    if (R < 850 && ws.current.def.kind !== 'laser' && ws.current.def.kind !== 'rail') gunLeadPoint(ac, t, _lead);
    else _lead.copy(t.pos).addScaledVector(up, R > 1500 || (rise < 80 && !(gunOnly && R < 1200)) ? clearance : 0)
      .addScaledVector(t.state.vel, R > 1500 ? clamp((R - 1500) / 2800, 0, 1.2) : 0);
    _aim.subVectors(_lead, ac.pos).normalize();
    const closing = _v.subVectors(s.vel, t.state.vel).dot(_rel) / R;
    speed = R > 3000 ? ac.def.maxSpeed : Math.max(t.state.speed + clamp((R - 300) * 0.12, -40, 120), corner * 0.85);
    if (R < 1900 && closing > 65) speed = Math.max(t.state.speed * 0.9, ac.def.minControllableSpeed * 1.35);
    this.note = R > 3000 ? 'S2 APPROACH' : 'S2 ATTACK';
    // 開火：飛彈只在 500 m 內（CIWS 來不及攔）；機砲照一般的射控
    if (ws.inEnvelope(t) || R < 850) {
      this.fireControl(dt, t, R, ATA);
      const kind = ws.current.def.kind;
      if (ac.cmdFire && ws.readyRails() >= 2 && kind !== 'rail' && kind !== 'laser' && this.salvoAt < 0) {
        this.salvoAt = sim.time + 0.20;
        this.salvoTarget = t;
      }
    } else this.fireDelay = -1;
    this.engageTimer += dt;
    return { speed, highG };
  }
  private s2BeamAvoid(): boolean {
    const s2 = this.sim.s2, ac = this.ac;
    if (!s2 || s2.stage !== 'boss' || this.demo) return false;
    const uav = ac.def.id === 'UAV';
    if (!uav && (ac.faction !== 'ally' || ac.isPlayer || ac.slot === 'raven')) return false;
    const b = s2.beam, left = b.charge > 0 && !b.firing ? b.dur - b.t : 99;
    if (!b.firing && left > (uav ? 3 : 4)) return false;
    _v.subVectors(ac.pos, b.origin); const along = _v.dot(b.dir);
    if (along < -200) return false;
    _v.addScaledVector(b.dir, -along); const perp = _v.length();
    if (perp >= STINGRAY.beam.radius + (uav ? 30.48 + 120 : 350)) return false;
    if (perp < 1) _v.set(0, 1, 0); else _v.multiplyScalar(1 / perp);
    _aim.copy(_v); _aim.y = Math.max(0.18, _aim.y); _aim.normalize(); this.note = 'BEAM BREAK';
    return true;
  }
  /**
   * 第 43.85 版（使用者指定）：預測 ANZU 的 AA GUN 砲彈與 AAM 會不會打中自己，只有會打中才閃，而且動作越小越好：
   *   候選動作 = 不動，以及「垂直於速度的 8 個方向 × 0.5～最大 G」的固定側向加速度；把自己照這個動作的航跡往前推，
   *   砲彈直線飛、AAM 照它自己的導引規則（轉向率 × 追蹤力 × 命中率倍率、尋標器視角）一步一步模擬，算最接近的距離。
   *   全部都擦得過去（砲彈：機身判定半徑＋10 m；AAM：引信半徑＋15 m【提案：餘裕】）的動作裡，挑 G 最小的（同樣 G 時優先往機腹方向拉，少滾轉）。
   *   不動就打不中 → 回傳 null（不閃）。沒有一種閃得掉 → 用擦得最遠的那一種、AAM 剩 1.65 秒內放熱焰彈
   */
  private dodgeEvalT = -1;
  private dodgeCache: { dir: THREE.Vector3; a: number; sure: boolean; flare: boolean } | null = null;
  private s2PredictDodge() {
    const ac = this.ac, sim = this.sim, s2 = sim.s2 as any, s = ac.state;
    if (!s2 || s2.stage !== 'boss' || s2.sinking) { this.dodgeCache = null; return null; }
    if (sim.time - this.dodgeEvalT < 0.1) return this.dodgeCache;
    this.dodgeEvalT = sim.time;
    const r = ac.radius;
    const shells = sim.bullets.filter((b) => b.alive && (b.owner as any).bossPart && (b.owner as any).part === 'aagun');
    const aams = ac.incoming.filter((m) => m.alive && m.target === ac && s2.isAam(m));
    if (!shells.length && !aams.length) { this.dodgeCache = null; return null; }
    const P = new THREE.Vector3(), V = new THREE.Vector3(), Q = new THREE.Vector3();
    const path = (t: number, dir: THREE.Vector3, a: number, out: THREE.Vector3) => out.copy(ac.pos).addScaledVector(s.vel, t).addScaledVector(dir, 0.5 * a * t * t);
    // 砲彈：回傳最接近的距離減去判定半徑（< 0 = 打中）
    const shellGap = (dir: THREE.Vector3, a: number) => {
      let worst = 1e9;
      for (const b of shells) {
        const left = ((b as any).life ?? GUN.life) - b.age; if (left <= 0) continue;
        for (let t = 0; t <= left; t += 0.02) {
          Q.copy(b.pos).addScaledVector(b.vel, t); path(t, dir, a, P);
          const g = Q.distanceTo(P) - (r * 1.1 + 10);
          if (g < worst) worst = g;
          if (t > 0.1 && Q.distanceToSquared(P) > 4e6) break;
        }
      }
      return worst;
    };
    const mPos = new THREE.Vector3(), mDir = new THREE.Vector3(), aim = new THREE.Vector3(), los = new THREE.Vector3();
    const aamGap = (dir: THREE.Vector3, a: number) => {
      let worst = 1e9;
      for (const m of aams) {
        const d = m.def as any;
        let homing = sim.diff.homingVsPlayer * Math.pow(clamp(m.owner.aiAccuracy, 0.03, 1.6), 1.2);
        if (m.sure) homing = Math.max(homing, 3);
        const hitR = (d.proxRadius || (d.fuseRadius + r * 0.5)) + 15;
        mPos.copy(m.pos); mDir.copy(m.dir);
        let sp = m.speed, age = m.age, flown = m.flown, lost = false;
        for (let t = 0; t <= 8; t += 0.04) {
          path(t, dir, a, P);
          const g = mPos.distanceTo(P) - hitR; if (g < worst) worst = g;
          if (g < 0) break;
          if (age < d.burnTime) sp = Math.min(Math.max(d.speed, sp), sp + d.accel * 0.04); else sp -= (18 + 0.00004 * sp * sp) * 0.04;
          if (!lost) {
            los.subVectors(P, mPos); const dist = los.length(); los.multiplyScalar(1 / Math.max(dist, 0.01));
            if (age > 0.5 && Math.acos(clamp(los.dot(mDir), -1, 1)) > d.seekerFov * DEG) lost = true;
            else {
              const tgo = clamp(dist / Math.max(sp, 150), 0, 3.5);
              V.copy(s.vel).addScaledVector(dir, a * t);
              aim.copy(V).multiplyScalar(tgo * 0.92).add(P).sub(mPos).normalize();
              const auth = clamp(sp / d.speed, 0.5, 1) * (age < 0.3 ? 0.2 : 1);
              const turned = rotateToward(mDir, aim, d.turnRate * DEG * auth * homing * 0.04);
              sp -= turned * sp * 0.32 * clamp(30 / d.turnRate, 0.25, 1);
            }
          }
          mPos.addScaledVector(mDir, sp * 0.04); age += 0.04; flown += sp * 0.04;
          if (d.maxRange && flown >= d.maxRange) break;
          if (mPos.distanceTo(P) > 12000 || sp < 120) break;
        }
      }
      return worst;
    };
    const gap = (dir: THREE.Vector3, a: number) => Math.min(shellGap(dir, a), aamGap(dir, a));
    const zero = new THREE.Vector3();
    if (gap(zero, 0) >= 0) { this.dodgeCache = null; return null; }      // 照現在這樣飛就打不中：不閃
    const fwd = s.speed > 1 ? new THREE.Vector3().copy(s.vel).normalize() : s.fwd.clone();
    const up = new THREE.Vector3().copy(s.up).addScaledVector(fwd, -s.up.dot(fwd)).normalize();
    const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
    const aMax = Math.max(1, ac.def.maxG - 1) * G;
    const mags = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 7, 8, 9].map((g) => g * G).filter((x) => x < aMax).concat([aMax]);
    let best: { dir: THREE.Vector3; a: number; cost: number } | null = null, far = { dir: up.clone(), a: aMax, g: -1e9 };
    for (const a of mags) {
      for (let k = 0; k < 8; k++) {
        const ang = k * Math.PI / 4;
        const dir = new THREE.Vector3().copy(up).multiplyScalar(Math.cos(ang)).addScaledVector(right, Math.sin(ang));
        const g = gap(dir, a);
        if (g > far.g) far = { dir, a, g };
        if (g < 0) continue;
        const cost = a * (1 + 0.25 * (1 - Math.cos(ang)));      // 往機腹方向拉（正 G）最省事，越需要滾轉越貴
        if (!best || cost < best.cost) best = { dir, a, cost };
      }
      if (best) break;      // 這一級 G 就閃得掉：不用再試更大的
    }
    const soon = aams.some((m) => m.pos.distanceTo(ac.pos) / Math.max(150, m.speed) < 1.65);
    this.dodgeCache = best ? { dir: best.dir, a: best.a, sure: true, flare: false } : { dir: far.dir, a: far.a, sure: false, flare: soon && aams.length > 0 };
    return this.dodgeCache;
  }
  /**
   * 第 45.19 版（使用者：劇情演出時不要套用平常空戰那一套，接近分析 ANZU 時要以劇情為主、順利跑完）：
   *   自動飛行在第二關搜索階段的劇情段落（觀察尾雲、接近、近距離分析、識別）完全照劇情給的站位飛——
   *   不做撞上機體的閃避、不閃避其他飛機（45.03 讓現身前也有碰撞之後，這兩條規則一直把它從分析位置推開）
   */
  private storyScripted() {
    const s2 = this.sim.s2;
    return this.demo && this.ac.isPlayer && !!s2 && s2.stage === 'search' && (s2.sub === 'trails' || s2.sub === 'approach' || s2.sub === 'analyze' || s2.sub === 'ident');
  }
  private s2Dodge(): boolean {
    const sim = this.sim, s2 = sim.s2, ac = this.ac;
    if (!s2 || s2.stage === 'end') return false;
    const b = s2.beam;
    const left = b.charge > 0 && !b.firing ? b.dur - b.t : 99;
    if (this.demo && ac.isPlayer && left <= 4.5 && left > 1.0) {
      _v.crossVectors(b.dir, UP).normalize();
      if (_v.lengthSq() > 0.1) {
        if (_v.dot(ac.state.vel) < 0) _v.negate();
        _aim.copy(_v).setY(0.32).normalize();
        this.note = 'BEAM FLANK';
        return true;
      }
    }
    if (b.firing || left <= (ac.isPlayer ? 1.9 : 4)) {
      _v.subVectors(ac.pos, b.origin); const along = _v.dot(b.dir);
      if (along > -200) {
        _v.addScaledVector(b.dir, -along); const perp = _v.length();
        if (perp < STINGRAY.beam.radius + (ac.isPlayer ? 650 : 350)) {
          if (perp < 1) _v.set(0, 1, 0); else _v.multiplyScalar(1 / perp);
          _aim.copy(_v); _aim.y = Math.max(0.18, _aim.y); _aim.normalize(); this.note = 'BEAM BREAK'; return true;
        }
      }
    }
    if (!this.storyScripted()) for (const h of sim.hitProxies) {      // 第 45.19 版：劇情的接近／分析段落不套用（見 storyScripted）
      if (!h.active) continue;
      _v.subVectors(ac.pos, h.pos); const d = _v.length(), gap = d - h.radius;
      const closing = _v.dot(_lead.subVectors(ac.state.vel, h.state.vel)) / Math.max(1, d);
      // 第 45.16 版（使用者回報：ANZU 現身前 AI pilot 亂飛）：45.03 起現身前也有碰撞，命中判定球在搜索階段也存在，
      //   自動飛行照劇情要貼到機體 200～300 m 內做近距離分析，卻一直被 370 m 起跳的閃避距離推開 → 來回拉扯。搜索階段（還沒開打）閃避距離改小（110 m 起跳）
      const searching = !!this.sim.s2 && this.sim.s2.stage === 'search';      // 試射段落（繞到不同方位）：閃避距離小一點，劇情段落則完全不閃（storyScripted）
      const margin = ac.isPlayer ? (searching ? 260 + Math.max(0, -closing) * 1.2 : 370 + Math.max(0, -closing) * 2.1) : 250;
      if (gap < margin && closing < 0) {
        _aim.copy(_v).normalize().addScaledVector(_up.set(0, 1, 0), 1.2).normalize(); this.note = 'HULL AVOID'; return true;
      }
    }
    return false;
  }
  /**
   * 第 43.19 版：自動飛行的兵裝適不適合打這個目標（依實測的命中率）。5 場 × 300 秒的統計：4AAM 14%（轉向每秒 13°、尋標 32°，
   *   纏鬥中幾乎打不中，卻因為「特殊兵裝優先」用得最多）、標準飛彈 60%、QAAM 54%。4AAM 只在遠距、目標沒在大 G 機動、機鼻大致對準時用
   */
  private demoFits(id: string, t: Aircraft) {
    const ac = this.ac, R = t.pos.distanceTo(ac.pos), off = ac.weapons.angleTo(t);
    if ((t as any).ground) return true;
    if (id === '4AAM' || id === 'HVAA') { _v.subVectors(t.pos, ac.pos).normalize(); const AA = Math.acos(clamp(_v.dot(t.state.fwd), -1, 1)); return R > 3000 && Math.abs(t.state.g) < 3 && off < 0.3 && AA <= 1.2 && this.losRate(t) < 0.12; }      // 第 43.28 版：和發射條件一致（選了卻不能射，會一直抱著它不換）
    return true;
  }
  /** 打得中嗎：近距離（1,200 m 內）的飛彈只在目標後方、機鼻幾乎對準時才射（側面、迎頭的近距離射擊實測 14～21%，改用機砲） */
  private demoShotOk(R: number, AA: number) {
    const t = this.ac.target, ws = this.ac.weapons;
    const ATA = t ? ws.angleTo(t) : 0;
    // 第 43.28 版（使用者：要讓自己進到命中率 85～90% 以上的距離與角度才打）：空中目標依實測命中率決定能不能發射（8 場 × 300 秒，379 發）：
    //   標準飛彈：1.8～3.6 km、目標沒有在 5 G 以上機動 → 88%（同距離但目標大 G 機動 58%；1.5 km 內 39%，機砲的距離就用機砲）；
    //   目標幾乎沒在機動（3 G 以下）時 1.5～4 km 也可以。QAAM／4AAM 等特殊兵裝在標準飛彈冷卻中才用（見 demoWeapon），條件相同或更嚴
    if (t && !(t as any).ground && !(t as any).bossPart) {
      const G = Math.abs(t.state.g), id = ws.current.def.id, gunLeft = ws.gunAmmo > 0 || ws.infiniteGun;
      if (R < 1100 && gunLeft) return false;      // 機砲的距離就用機砲
      // 第 45.03 版（使用者：省飛彈，無人機用機砲）：無人機 2 km 內、而且沒有在急轉（機砲追得上）就不用飛彈，靠近用機砲
      if (gunLeft && (t.def.id === 'UAV' || t.callsign === 'UAV') && R < 2000 && G < 5) return false;
      if (ATA > 0.35) return false;
      if (id === '4AAM' || id === 'HVAA') return AA <= 1.2 && R > 3000 && R < 4500 && G < 3;      // 4AAM 轉向慢：只打遠、幾乎沒在機動的目標（實戰 12 發 6 中）
      return this.pkWindow(R, AA, G, id === 'QAAM');
    }
    if (R < 1200) return AA < 1.4 && ATA < 0.3;
    return (R < 3600 && AA < 2.3) || R < 1800;
  }
  /** 第 43.28 版：標準飛彈現在可以高命中率發射（有彈、掛架就緒、在高命中率的距離與角度內） */
  private mslReadyHighPk(t: Aircraft) {
    const ws = this.ac.weapons, sl = ws.slots[0];
    if (!sl || sl.ammo <= 0 || ws.readyRails(sl) <= 0 || !ws.canTarget(t, sl)) return false;
    const R = t.pos.distanceTo(this.ac.pos), G = Math.abs(t.state.g);
    _v.subVectors(t.pos, this.ac.pos).normalize();
    return this.pkWindow(R, Math.acos(clamp(_v.dot(t.state.fwd), -1, 1)), G, false);
  }
  /**
   * 第 43.28 版：飛彈的高命中率範圍（AA = 0 是我在目標正後方）。依控制變因的命中率表（test/pk-test.ts，每種 3,000 發）與實戰統計（test/bite-test.ts）：
   *   追尾（AA 45° 內）：1.1～2.3 km（命中率表 89～99%；實戰 2.5 km 以上常常差幾百公尺追不到）；
   *   側面（AA 45～100°）：1.8～3.0 km（命中率表 84～99%；1.5 km 內的側面射擊只有 27～50%，實戰 3.1 km 以上幾發擦身而過）；
   *   迎頭（AA 100° 以上）：2.2～3.4 km（命中率表 97～100%；更近的迎頭飛彈來不及轉）；
   *   目標正在 6 G 以上急轉時不打（命中率表 7 G 以上 81%；實戰統計 5 G 以上明顯變差）。QAAM 機動性高，側面可以近到 1.4 km
   */
  private pkWindow(R: number, AA: number, G: number, agile: boolean) {
    void G; void agile;
    if (AA < 0.8) return R <= 2500;      // 追尾：2.5 km 以上常常差幾百公尺追不到
    if (AA <= 2.3) return R <= 3600;     // 側面、斜前方
    return R >= 2200 && R <= 3600;       // 迎頭：太近的飛彈來不及轉
  }

  /** 兩發都很有機會命中：近、在目標後半球（或很近）、機鼻大致對著它 */
  private salvoOk(R: number, AA: number, ATA: number) { return ATA < 0.5 && ((R < 2400 && AA < 1.3) || R < 1200); }
  /** 展示 AI 開火之後：判斷能不能補第二發；兵裝在冷卻就立刻換別的兵裝 */
  private demoAfterFire(t: Aircraft, R: number, AA: number, ATA: number) {
    const ac = this.ac, ws = ac.weapons;
    if (ac.cmdFire && this.salvoAt < 0 && ws.readyRails() >= 2 && ws.current.def.id !== 'EML' && ws.current.def.kind !== 'laser' && this.salvoOk(R, AA, ATA)) { this.salvoAt = this.sim.time + 1.3; this.salvoTarget = t; }      // 第 43.28 版：第二發隔 1.3 秒——熱焰彈冷卻 5 秒，一次熱焰彈騙不走前後兩發（原本 0.3 秒，兩發常常被同一次熱焰彈一起騙走）
    if (!ac.cmdFire && this.salvoAt < 0 && ws.readyRails() <= 0) this.demoWeapon(t);
  }
  /** 展示 AI 的兵裝選擇：目前的兵裝在冷卻（或用完）就改用其他能打這個目標、而且在射程內的兵裝 */
  private demoWeapon(t: Aircraft) {
    if (this.weaponHeld()) return;      // 第 43.78 版：玩家選的兵裝優先
    const ws = this.ac.weapons;
    if (ws.laser.on) return;      // 雷射照射中：換武器會中斷照射
    const ok = (i: number) => { const sl = ws.slots[i]; return sl.ammo > 0 && ws.readyRails(sl) > 0 && ws.canTarget(t, sl) && ws.inEnvelope(t, sl) && !this.hullResisted(t, sl.def.id) && ((t as any).bossPart || this.demoFits(sl.def.id, t)); };
    if ((t as any).bossPart) {
      const special = ws.slots.findIndex((slot, i) => i > 0 && ok(i) && slot.def.kind !== 'laser');
      if (special >= 0) { if (special !== ws.selected) ws.select(special); return; }
    }
    // 第 43.28 版（使用者指定）：空中目標的兵裝優先序 機砲 > 飛彈 > 特殊兵裝——標準飛彈能用就用標準飛彈，冷卻中或打不到才換特殊兵裝
    const lk = ws.locks.find((l) => l.target === t);
    const locking = !!lk && lk.progress > 0.5 && ws.slots[ws.selected].ammo > 0 && ws.readyRails() > 0;
    if (ws.selected !== 0 && ok(0) && !(t as any).bossPart) { ws.select(0); return; }      // 標準飛彈能用就換回標準飛彈（特殊兵裝鎖到一半也一樣）
    if (ok(ws.selected)) return;
    // 第 43.19 版：目前的兵裝正在鎖這個目標（進度過半）、只是短暫偏出包絡：不換（換了就從頭鎖）
    if (locking) return;
    let pick = -1;
    for (let i = 0; i < ws.slots.length; i++) if (i !== ws.selected && ok(i)) { pick = i; break; }      // 標準飛彈優先，其次特殊兵裝
    if (pick >= 0) ws.select(pick);
  }

  /** 依距離、離軸角與目標數選擇兵裝（特殊兵裝有彈量與使用限制） */
  private chooseWeapon() {
    const ac = this.ac, ws = ac.weapons, t = ac.target;
    if (!t || ws.laser.on) return;
    const allowSp = !this.isWingman || this.sim.wingSpecial;      // 敵機、自動飛行展示一律會用特殊兵裝；僚機預設也會（方向鍵右可以要求停用）
    const d = t.pos.distanceTo(ac.pos);
    const off = ws.angleTo(t);
    let pick = 0;
    // 第 41.28 版：雷射優先（Tyrant）：機鼻對準、3.6 公里內、目標相對角速度小時先用雷射；不符合時才看其他特殊兵裝
    const li = allowSp ? ws.slots.findIndex((sl, i) => i > 0 && sl.def.kind === 'laser' && sl.ammo > 0 && sl.rails[0] <= 0) : -1;
    if (li > 0 && d > 400 && d < (this.demo ? ws.lockRange(ws.slots[li]) * 0.9 : 3600) && off < 0.25 && this.losRate(t) < 0.15) pick = li;
    if (allowSp && !pick) {
      for (let i = 1; i < ws.slots.length; i++) {
        const s = ws.slots[i];
        if (s.ammo <= 0 || ws.readyRails(s) <= 0) continue;
        const id = s.def.id;
        if (id === 'QAAM' && d < 2600 && off > 0.3) pick = i;
        else if (id === '4AAM' && (d > 3200 || this.sim.hostilesOf(ac).filter((h) => ws.inEnvelope(h, s)).length >= 2)) pick = i;
        else if (id === 'HVAA' && d > 4200 && off < 0.2) pick = i;
        else if (id === 'SAAM' && d > 900 && d < 3000 && off < 0.35) pick = i;
        else if (id === 'EML' && d > 600 && d < 4500 && off < 0.25) pick = i;
        if (pick) break;
      }
    }
    if (this.demo && pick > 0 && this.hullResisted(t, ws.slots[pick].def.id)) pick = 0;      // 第 43.84 版：本體減傷的武器不拿來打本體
    if (ws.slots[pick].ammo <= 0) pick = ws.slots.findIndex((s) => s.ammo > 0);
    if (pick >= 0 && pick !== ws.selected && this.fireDelay < 0 && !this.weaponHeld()) ws.select(pick);
  }

  // ------------------------------------------------------------------ 每幀控制
  /** 第 44.41 版（使用者指定）：匿蹤中的敵機（暴君等；ANZU 的部件另有規則）AI 看不見：僚機（AI）只要它消失中；代飛玩家的 AI 照玩家的 HUD（框已消失） */
  private unseen(h: Aircraft | null) { return !!h && h.faction !== this.ac.faction && (!!(this.ac as any).holdBack || ((this.sim.story as any).ravenOffLimits?.(h)) || (!(h as any).bossPart && (this.ac.isPlayer ? h.hidden : h.cloakT > 0))); }      // 第 44.43 版：我方接手後 RAVEN 1 也不能當目標
  update(dt: number) {
    if (this.unseen(this.ac.target)) { this.ac.target = null; this.ac.weapons.locks.length = 0; this.retargetTimer = 0; if (this.manualTarget && this.unseen(this.manualTarget)) this.manualTarget = null; }
    this.updateCore(dt);
    // 第 43.84 版（使用者指定）：pilot AI 知道 ANZU 本體對機砲／電磁砲／雷射減傷（hullResist）：不拿這些武器打本體（第 43.87 版：部件照常打；飛彈與特殊兵裝全部打完、只剩機砲時例外）
    if (this.demo && this.ac.isPlayer) {
      const ac = this.ac, t = ac.target;
      if (t && this.hullResisted(t, 'GUN')) ac.cmdGun = false;
      if (t && ac.cmdFire && this.hullResisted(t, ac.weapons.current.def.id)) { ac.cmdFire = false; this.demoWeapon(t); }
    }
  }
  /**
   * 第 43.87 版（使用者指定）：只有本體會減傷。本體減傷的武器（機砲、電磁砲、雷射：hullResist 有列的）不拿來打本體，部件照常打；
   *   例外：飛彈與特殊兵裝全部是 0、只剩機砲時，照原本的目標優先序打（輪到本體就用機砲打本體，見 updateResupplyIntent 的 30 秒）
   */
  private hullResisted(t: Aircraft | null, id: string) {
    const bp = t as any;
    if (!bp || !bp.bossPart || !(bp.isHull || bp.part === 'core')) return false;      // 第 44.53 版：震盪束產生器也減傷，一樣不拿這些武器打
    const rs = (this.sim.s2 as any)?.hullResist as Record<string, number> | undefined;
    if (!rs || !((rs[id] ?? 0) > 0)) return false;
    return !this.missilesOut();
  }
  /** 第 45.03 版：可以靠近用機砲打這個 ANZU 部件嗎：它是冷卻中的 CIWS，或 2.5 km 內沒有可以開火的 CIWS */
  private partGunSafe(t: Aircraft) {
    const s2 = this.sim.s2 as any; if (!s2 || !s2.parts) return false;
    const now = this.sim.time, bp = t as any;
    if (bp.part === 'ciws') return bp.icd > now + 1.5;
    for (const p of s2.parts) if (p.part === 'ciws' && p.alive && p.icd <= now + 1.0 && p.pos.distanceTo(t.pos) < 2500) return false;
    return true;
  }
  /** 飛彈與特殊兵裝全部打完了嗎（只剩機砲） */
  private missilesOut() { return !this.ac.weapons.slots.some((sl) => sl.ammo > 0); }
  /** 手上還有能拿來打本體的武器嗎（飛彈類還有，或飛彈打完後的減傷武器） */
  private canHurtHull(_t: Aircraft) {
    const ws = this.ac.weapons;
    return ws.slots.some((sl) => sl.ammo > 0) || ws.gunAmmo > 0 || ws.infiniteGun;
  }
  private updateCore(dt: number) {
    const ac = this.ac, s = ac.state, inp = ac.input, sim = this.sim;
    ac.cmdGun = false; ac.cmdFire = false; ac.cmdFlare = false; this.gunTrack = null;
    if (this.demo && sim.freeFlight) {
      this.flyFreeCruise(dt);
      return;
    }
    this.thinkTimer -= dt;
    if (this.thinkTimer <= 0) { this.think(); this.thinkTimer = this.skill.reaction * rand(0.8, 1.25); }
    this.stateTimer += dt;
    this.psmTimer = Math.max(0, this.psmTimer - dt);
    if (this.demo) { this.updateResupplyIntent(); this.observeStingray(); this.demoOrders(dt); this.continueLaserAttack(); }
    // 瞄準誤差：緩慢變化的雜訊
    this.noiseTimer -= dt;
    if (this.noiseTimer <= 0) { this.noiseTarget.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)); this.noiseTimer = rand(0.6, 1.6); }
    this.noise.lerp(this.noiseTarget, 1 - Math.exp(-2 * dt));

    let wantSpeed = ac.def.cruiseSpeed, highG = false, psm = false, hardBrake = false, calm = false;
    const corner = cornerSpeed(ac.def);
    const t = ac.target && ac.target.active ? ac.target : null;
    _aim.copy(s.fwd);
    this.note = '';
    this.formBank = null; this.formDirect = null;
    if (this.state !== 'formation') this.formPrevT = 0;
    // 第 43.45 版：劇情指定位置（試射、魔王戰誘發雷射）在交戰中也有效——只有閃飛彈、改出時先處理自己的安全
    // 第 45.03 版：敵機也可以被劇情指定位置（holdBack：第二關追殺 RAVEN 1 的戰機在無人機後方待命）
    const scripted = !!this.scriptGo && (this.isWingman || !!(ac as any).holdBack) && this.state !== 'evade' && this.state !== 'recover';

    const ramming = !!this.ram && this.ram.active;
    switch (ramming ? 'ram' as const : scripted ? 'formation' : this.state) {
      case 'ram': {
        // 第 44.00 版（使用者指定）：自毀倒數的 UAV 盡力接近目標：比例導引的攔截點，全速、拉滿
        const tg = this.ram!, rel = _v.subVectors(tg.pos, ac.pos), dist = rel.length();
        const closing = Math.max(80, s.speed - tg.vel.dot(rel) / Math.max(1, dist));
        _aim.copy(tg.pos).addScaledVector(tg.vel, clamp(dist / closing, 0, 6)).sub(ac.pos).normalize();
        wantSpeed = ac.def.maxSpeed; highG = _aim.dot(s.fwd) < 0.85; hardBrake = psm = calm = false; this.note = 'RAM';      // 只在需要大轉彎時拉 High-G（一直拉會掉速度）
        ac.cmdGun = false; ac.cmdFire = false;
        break;
      }
      case 'formation': {
        const sg = this.scriptGo;
        if (sg && (this.isWingman || (ac as any).holdBack)) {
          const err = _v.subVectors(sg.pos, ac.pos), dist = err.length();
          if (dist > 1200) {
            _aim.copy(sg.pos).addScaledVector(sg.vel, clamp(dist / 450, 0, 8)).sub(ac.pos).normalize();
            wantSpeed = ac.def.maxSpeed; this.note = 'SCRIPT MOVE';
          } else {
            _v2.copy(err).multiplyScalar(dist > 300 ? 0.45 : 0.3); if (_v2.length() > 220) _v2.setLength(220);
            const vc = _v2.add(sg.vel);
            _aim.copy(vc).normalize();
            if (sg.look && dist < 500) { _rel.subVectors(sg.look, ac.pos).normalize(); _aim.multiplyScalar(0.6).addScaledVector(_rel, 0.4).normalize(); }      // 到位後機頭稍微轉向 ANZU（飛彈才像是往前射出去）
            const vl = sg.vel.length(), ahead = vl > 1 ? err.dot(_rel.copy(sg.vel).multiplyScalar(1 / vl)) : 0;
            wantSpeed = clamp(vl + clamp(ahead * 0.7, -90, 220), ac.def.minControllableSpeed * 1.3, ac.def.maxSpeed);
            this.note = 'SCRIPT HOLD';
          }
          // 第 43.46 版：拆 CIWS：600 m 內機頭直接對著它的機砲前置點，準星壓上去就開火
          const gt = sg.gun;
          if (gt && gt.active && dist < 600) {
            gunLeadPoint(ac, gt, _lead);
            _aim.subVectors(_lead, ac.pos).normalize();
            const a = Math.acos(clamp(_aim.dot(s.fwd), -1, 1)), R = gt.pos.distanceTo(ac.pos);
            if (R < 1100 && a < gt.radius / Math.max(R, 1) + 0.02 && (ac.weapons.gunAmmo > 0 || ac.weapons.infiniteGun)) ac.cmdGun = true;
            this.note = 'SCRIPT GUN';
          }
          break;
        }
        const lead = sim.player;
        if (!lead.alive) { _aim.copy(s.fwd).setY(0).normalize(); break; }
        // 第 41.6 版：仿 Ace Combat 的編隊飛行。編隊位置跟著隊長的「整個姿態」轉（隊長壓坡度轉彎時，整個隊形一起傾斜，
        // 外側的僚機自然跑得比較快、內側比較慢），僚機用「位置誤差 → 速度指令」的方式貼住位置（不是追一個點），靠近後連坡度也跟隊長一致。
        // 隊長做很大的動作（翻滾、倒飛、急轉超過 60° 坡度）時，隊形改用只跟航向的水平座標，避免僚機被甩到隊長頭上或腳下。
        const cover = this.order === 'cover' && sim.contact;
        const f = (cover ? COVER_SLOTS[this.index] : FORMATION_SLOTS[this.index]) || FORMATION_SLOTS[1];
        const ls = lead.state;
        // 隊形的座標：航向與俯仰跟隊長一致，坡度跟七成（最多 ±60°），平滑地轉過去（隊長猛然滾轉時，外側僚機不會被甩出幾十公尺；實測比整個隊形跟著隊長傾斜更穩）
        {
          const fw = ls.fwd, rt = _v.crossVectors(fw, UP);
          if (rt.lengthSq() < 1e-3) rt.copy(this.formFwd); else rt.normalize();
          this.formFwd.copy(rt);
          const up0 = _v2.crossVectors(rt, fw).normalize();
          const b = clamp(ls.bank * 0.7, -1.05, 1.05), cb = Math.cos(b), sb = Math.sin(b);
          const r2 = _lead.copy(rt).multiplyScalar(cb).addScaledVector(up0, -sb);
          const u2 = up0.multiplyScalar(cb).addScaledVector(rt, sb);
          _m4.makeBasis(r2, u2, _rel.copy(fw).negate());
          _q2.setFromRotationMatrix(_m4);
          if (this.formPrevT === 0) this.formQ.copy(_q2); else this.formQ.slerp(_q2, 1 - Math.exp(-2.5 * dt));
        }
        _rel.set(f[0], f[1], f[2]).applyQuaternion(this.formQ);
        const slot = _lead.copy(lead.pos).add(_rel);
        this.formSlot.copy(slot);
        // 編隊位置的速度與加速度（含隊形轉動造成的差別）：用前後兩幀估計再平滑
        if (this.formPrevT > 0 && dt > 1e-4) {
          _v2.subVectors(slot, this.formPrev).multiplyScalar(1 / dt);
          if (_v2.length() < ac.def.maxSpeed * 1.6) {
            _loc2.copy(this.formVel);
            this.formVel.lerp(_v2, Math.min(1, dt * 10));
            _loc2.subVectors(this.formVel, _loc2).multiplyScalar(1 / dt);
            if (_loc2.length() < 900) this.formAcc.lerp(_loc2, Math.min(1, dt * 8));
          }
        } else { this.formVel.copy(lead.vel); this.formAcc.set(0, 0, 0); this.formThrI = 0; }
        this.formPrev.copy(slot); this.formPrevT = 1;
        const err = _v.subVectors(slot, ac.pos), dist = err.length();
        // 第 43.69 版（使用者選 B）：跟主角編隊時，速度上限是主角機種的極速（主角開後燃器也跟得住）；自己的引擎不夠時直接補速度，每秒最多 60 m/s
        const myTop = vmaxAt(ac.def, ac.pos.y), cap = Math.max(myTop, vmaxAt(lead.def, lead.pos.y));
        const assist = (want: number) => {
          if (want <= myTop * 0.95 || s.speed >= want) return;
          const drag = Math.max(0, s.speed - myTop) * 0.8 + 20;      // 抵掉超過極速後的額外阻力（FlightPhysics：每超過 1 m/s 多 0.8 m/s² 減速）
          const ns = Math.min(want, s.speed + (60 + drag) * dt), k = ns / Math.max(1, s.speed);
          s.vel.multiplyScalar(k); s.speed = ns;
        };
        if (dist > 2500) {
          // 離得很遠：先追上去（瞄準隊長前方會到的位置），全速
          _aim.copy(slot).addScaledVector(this.formVel, clamp(dist / 450, 1, 8)).sub(ac.pos).normalize();
          wantSpeed = cap; this.note = 'REJOIN'; assist(wantSpeed);
          break;
        }
        // 速度指令 = 編隊位置的速度 + 位置誤差 × 增益（越近增益越小，貼上去時不會來回晃）
        const kp = dist > 400 ? 0.3 : 0.45;
        _v2.copy(err).multiplyScalar(kp);
        if (_v2.length() > 140) _v2.setLength(140);
        const vc = _v2.add(this.formVel);
        _aim.copy(vc).normalize();
        const ahead = this.formVel.lengthSq() > 1 ? err.dot(_rel.copy(this.formVel).normalize()) : 0;      // 編隊位置在我前方多遠
        wantSpeed = clamp(this.formVel.length() + clamp(ahead * 0.55, -90, 160), ac.def.minControllableSpeed * 1.3, cap);
        assist(wantSpeed);
        // 貼近位置時：坡度跟著隊長（看起來像真的在編隊），遠一點只管飛過去
        this.formBank = dist < 180 ? ls.bank : null;
        // 400 公尺內：改用「加速度指令」直接算操縱輸入（第 41.6 版，像 Ace Combat 那樣黏在位置上）：
        //   位置誤差 → 想要的速度 → 想要的加速度（再加上編隊位置本身的加速度）→ 俯仰（升力方向）、方向舵（側向微調）、油門（前後）
        //   坡度直接跟隊長（加一點側向修正），隊長滾轉的速度也照抄，所以整個隊形一起壓坡度、一起改平
        if (dist < 400 && Math.abs(ls.bank) < 1.75 && Math.abs(ls.pitchAngle) < 1.2 && !ls.stalled && ls.psm !== 'active' && !s.stalled && s.psm === 'none') {
          const d = ac.def;
          const vcmd = _loc2.copy(err).multiplyScalar(0.5);
          if (vcmd.length() > 70) vcmd.setLength(70);
          vcmd.add(this.formVel);
          const acc = _v2.subVectors(vcmd, s.vel).multiplyScalar(1.6).add(this.formAcc);
          _q2.copy(s.quat).invert();
          acc.applyQuaternion(_q2);                                  // 自己的機體座標：x 右、y 上、z 後
          const V = Math.max(60, s.speed), kA = Math.max(1, COMMON.kAlign);
          // 俯仰：要的航跡轉率 → 機鼻該在航跡上方多少（攻角）→ 機鼻轉速 → 拉桿量（推桿的權限只有 55%）
          const gdot = clamp(acc.y / V, -0.7, 1.4);
          const wP = gdot + 6 * (gdot / kA - s.alpha);
          const pMax = Math.max(1e-3, d.pitchRate * DEG * COMMON.pitchMul * COMMON.noseLead);
          let pitch = wP / pMax; if (pitch < 0) pitch /= 0.55;
          // 方向舵：側向的小修正（同樣算出機鼻該偏多少）
          _loc.copy(s.vel).applyQuaternion(_q2);
          const betaN = Math.atan2(-_loc.x, Math.max(1, -_loc.z));       // 機鼻在航跡右邊多少
          const pdot = clamp(acc.x / V, -0.25, 0.25);
          const wY = pdot + 5 * (pdot / kA - betaN);
          const yMax = Math.max(1e-3, d.yawRate * DEG * COMMON.yawMul);
          // 滾轉：平常坡度 = 隊長的坡度 + 一點側向修正，隊長的滾轉速度直接照抄（前饋）；
          // 要修正的量很大時（例如隊長急反轉後外側僚機被甩開），改成「把升力方向轉到要去的方向再拉」，跟一般飛行一樣
          const rMax = Math.max(1e-3, d.rollRate * DEG * COMMON.rollMul);
          const axy = Math.hypot(acc.x, acc.y);
          this.formW += (clamp((dist - 20) / 30, 0, 1) * clamp((axy - 12) / 30, 0, 1) * clamp((Math.abs(acc.x) - 8) / 15, 0, 1) - this.formW) * Math.min(1, dt * 5);
          const w = this.formW;
          const phi = clamp(acc.y >= 0 ? Math.atan2(acc.x, acc.y) : Math.atan2(-acc.x, -acc.y), -1.6, 1.6);
          let lb = ls.bank - s.bank; if (lb > Math.PI) lb -= Math.PI * 2; else if (lb < -Math.PI) lb += Math.PI * 2;
          const phiB = clamp(phi, lb - 1.1, lb + 1.1);                // 跟隊長的坡度最多差約 63°，不會翻成倒飛
          let be = ls.bank + clamp(acc.x * 0.012, -0.25, 0.25) - s.bank; if (be > Math.PI) be -= Math.PI * 2; else if (be < -Math.PI) be += Math.PI * 2;
          be = be * (1 - w) + phiB * w;
          const roll = (ls.rollRate / rMax) * (1 - w) + be * 3 - (s.rollRate - ls.rollRate * (1 - w)) * 0.25;
          // 油門：要的推力 = 阻力 + 爬升時的重力分量 + 要的前後加速度（加一點積分，補機型差異與其他阻力）
          const af = -acc.z;
          this.formThrI = clamp(this.formThrI + af * 0.6 * dt, -25, 25);
          const vdy = s.vel.y / V;
          const treq = dragAt(d, V, ac.pos.y) + (G * vdy + af) / longKOf(ac.def) + this.formThrI,      // 46.xx：物理裡淨推力會乘 longK，要的量先除回來
            mil = milThrustAt(d, ac.pos.y);
          let thr = 0, brake = 0;
          if (this.formAB ? treq > mil * 0.92 : treq > mil * 1.08) { thr = 1; this.formAB = true; }
          else {
            this.formAB = false;
            if (treq >= mil * 0.35) thr = clamp(((treq / mil) - 0.35) / 0.65 * 0.9, 0.06, 0.89);
            else if (treq > 0) thr = 0.06;
            else brake = clamp(-treq / (d.drag * (6 + 22 * (V / d.cruiseSpeed) ** 2)), 0.06, 1);
          }
          this.formDirect = { pitch: clamp(pitch, -1, 1), roll: clamp(roll, -1, 1), yaw: clamp(wY / yMax, -1, 1), thr, brake, hg: (!!lead.input.highG && pitch > 0.5) };
        } else this.formThrI *= Math.exp(-dt);
        this.note = 'FORM';
        break;
      }
      case 'ingress': {
        if (this.demo) {
          this.demoCruise(); calm = true;
          if (this.goalSpeed > 0) { wantSpeed = this.goalSpeed; calm = false; }
          const boss = sim.s2;
          if (boss?.stage === 'boss') {
            const distance = ac.pos.distanceTo(boss.pos);
            wantSpeed = distance > 4400 ? ac.def.maxSpeed : clamp(boss.vel.length() + (distance - 2400) * 0.09, corner, ac.def.maxSpeed);
          }
          break;
        }
        // 沒有目標：朝戰場中心或最近敵機巡航
        const hs = sim.hostilesOf(ac);
        if (hs.length) { let n = hs[0]; if (this.demo) for (const h of hs) if (h.pos.distanceToSquared(ac.pos) < n.pos.distanceToSquared(ac.pos)) n = h; _aim.subVectors(n.pos, ac.pos).normalize(); }
        else _aim.set(-ac.pos.x, 0, -ac.pos.z).normalize();
        wantSpeed = ac.def.cruiseSpeed * 1.15;
        break;
      }
      case 'engage': {
        if (!t) { if (this.demo) { this.demoCruise(); calm = true; if (this.goalSpeed > 0) { wantSpeed = this.goalSpeed; calm = false; } } break; }      // 第 42.13 版：目標消失（Stingray 隱形）時不要原地不動
        if (this.demo && this.s2Dodge()) { wantSpeed = ac.def.maxSpeed; highG = true; hardBrake = false; break; }      // 第 42.13 版：第二關的閃避（震盪束、撞上機體）
        if (this.demo && ac.isPlayer && sim.s2?.stage === 'boss' && sim.s2.cloaked) {
          this.demoCruise();
          const distance = ac.pos.distanceTo(sim.s2.pos);
          wantSpeed = distance > 4400 ? ac.def.maxSpeed : clamp(sim.s2.vel.length() + (distance - 2400) * 0.09, corner, ac.def.maxSpeed);
          if (!(t as any).bossPart && ac.weapons.inEnvelope(t)) {
            const range = t.pos.distanceTo(ac.pos);
            const angle = _v.subVectors(t.pos, ac.pos).angleTo(s.fwd);
            this.fireControl(dt, t, range, angle);
          }
          break;
        }
        if (this.demo && (t as any).bossPart) { const r = this.demoBoss(dt, t, corner); wantSpeed = r.speed; highG = r.highG; hardBrake = false; break; }
        if (this.demo && (t as any).ground) { const r = this.demoGround(dt, t, corner); wantSpeed = r.speed; highG = r.highG; hardBrake = false; break; }
        if (this.demo) { const r = this.demoEngage(dt, t, corner); wantSpeed = r.speed; highG = r.highG; hardBrake = r.brake; if (this.psmTimer > 0) { psm = this.psmTimer > 1.0; highG = true; this.note = 'PSM SNAP'; } break; }
        _rel.subVectors(t.pos, ac.pos);
        const dist = _rel.length();
        const closure = _v.subVectors(s.vel, t.vel).dot(_rel) / Math.max(dist, 1);
        // 追擊點：近距離用機砲提前量，遠距離用部分前置追擊
        if (dist < 1500) gunLeadPoint(ac, t, _lead);
        else _lead.copy(t.vel).multiplyScalar(clamp(dist / 900, 0, 3) * 0.35).add(t.pos);
        _aim.subVectors(_lead, ac.pos).addScaledVector(this.noise, dist * this.skill.aimError).normalize();
        const off = Math.acos(clamp(_aim.dot(s.fwd), -1, 1));
        // 速度／能量管理
        const pref = corner * this.style.speedBias;
        if (dist > 3200) wantSpeed = ac.def.maxSpeed;
        else if (off > 0.45) wantSpeed = pref * (0.9 + 0.2 * (1 - this.skill.energy));
        else wantSpeed = Math.max(pref, t.state.speed + clamp((dist - 500) * 0.15, -60, 140));
        if (dist < 550 && closure > 45) hardBrake = true;        // 避免衝過頭
        // 高度（所有 AI，第 41.2 版）：纏鬥時兩邊互相往上拉，整場會一路爬到強制失速高度附近（實測常在 25,000 ft 以上打轉）。
        // 第 41.3 版：上限跟著編成的「交戰高度」走 = 交戰高度 + 10,800 ft（預設 2,500 m → 約 19,000 ft），介於 16,000～26,000 ft。
        // 超過上限、而且對手並不在更高的地方時，把追擊點往下帶，讓纏鬥留在交戰高度附近。
        { const altFt = ac.pos.y / 0.3048, tAltFt = t.pos.y / 0.3048;
          const capFt = clamp(sim.roster.settings.altitude / 0.3048 + 10800, 16000, 26000);
          if (altFt > capFt && tAltFt < altFt + 1500) _aim.setY(_aim.y - clamp((altFt - capFt) / 6000, 0, 1) * 0.4).normalize(); }
        highG = this.wantHighG && off > 0.55 && s.speed > corner * 0.8;
        if (this.psmTimer > 0) { highG = true; psm = this.psmTimer > 1.35; _aim.copy(s.up).multiplyScalar(0.9).add(s.fwd).normalize(); this.note = 'PSM'; }
        if (dist < 200) {   // 太近：側向脫離避免相撞
          _aim.crossVectors(_rel, UP).normalize().multiplyScalar(this.evadeSide).addScaledVector(UP, 0.35).normalize();
        }
        // Tyrant 援護：前幾秒先切進隊員與追擊者之間（逼對方放棄追擊），之後正常追擊並開火
        const as = this.assist;
        if (as && sim.time < as.until && as.member.active && as.foe.active && as.until - sim.time > 11) {
          _lead.copy(as.member.pos).add(as.foe.pos).multiplyScalar(0.5);
          if (_lead.distanceTo(ac.pos) > 350) { _aim.subVectors(_lead, ac.pos).normalize(); wantSpeed = ac.def.maxSpeed; this.note = 'ASSIST'; }
        } else if (as && (sim.time >= as.until || !as.foe.active)) this.assist = null;
        this.engageTimer += dt;
        this.fireControl(dt, t, dist, off);
        break;
      }
      case 'extend': {
        _aim.copy(this.extendDir);
        wantSpeed = ac.def.maxSpeed;
        const d = t ? t.pos.distanceTo(ac.pos) : 1e9;
        if (this.stateTimer > this.extendTime || (this.stateTimer > 2.5 && d > 4500)) { this.setState(t ? 'engage' : (this.isWingman ? 'formation' : 'ingress')); this.engageTimer = 0; }
        break;
      }
      case 'evade': {
        const m = this.threat;
        if (!m || !m.alive || m.target !== ac) { this.setState(t ? 'engage' : (this.isWingman ? 'formation' : 'ingress')); break; }
        _rel.subVectors(m.pos, ac.pos);
        const dist = _rel.length();
        const closing = -_v.copy(m.dir).multiplyScalar(m.speed).sub(s.vel).dot(_rel) / Math.max(1, dist);
        const tti = this.demo ? this.pilotMissileTime(m, dist, closing) : dist / Math.max(150, m.speed);
        _rel.multiplyScalar(1 / Math.max(dist, 1));
        const mk = this.mastery;
        const agl = ac.pos.y - terrainHeight(ac.pos.x, ac.pos.z);
        // ---- 閃飛彈的飛行技巧（第 41.4 版）。這個遊戲的飛彈轉向的橫向加速度是戰機的好幾倍，最後一刻硬轉甩不掉；
        //      真正有效的是：(a) 飛彈還追不上的距離就轉身全速逃離，讓它燒完推進、速度掉到自毀；
        //                    (b) 追得上時把它放到側面（beam），逼它一直轉向耗掉速度；(c) 在最有效的距離放熱焰彈。
        //      技巧（閃躲倍率換算）決定「看不看得出該用哪一招」以及時機準不準。技巧 0 = 原本的閃避方式。
        let plan = this.evadePlan.get(m.id);
        if (plan === undefined) {
          plan = this.demo ? 'beam' : mk > 0 && Math.random() < 0.3 + 0.7 * mk && this.canOutrun(m, dist) ? 'cold' : 'beam';      // 展示 AI 不轉身逃跑：側閃完繼續打
          this.evadePlan.set(m.id, plan);
        }
        if (this.demo) {
          // 第 43.15 版（使用者指定）：自動飛行的閃避「剛好閃過就好，動作不要太大」，而且閃避時照樣攻擊眼前的目標。
          //   飛彈的橫向加速度比戰機大很多，硬轉甩不掉；真正讓它打不中的是「最後一刻橫越它的航線」加上熱焰彈。
          //   所以：還早的時候機鼻照樣對著目標（只往飛彈的側面偏一點，讓它要多轉一些）；越接近越往側面帶；
          //   只在最後約 1 秒才做一次橫向急轉（坡度最多約 80°、不倒飛、不大幅爬升或俯衝），High-G 只在最後 0.7 秒、速度夠時才用。
          const noticeT = sim.s2?.stage === 'boss' ? 3.2 : 4.5;
          const beam = _v.crossVectors(_rel, UP).normalize();
          if (this.evadingMissileId !== m.id || sim.time - this.beamT > 1.4) {
            const tgtDir = t ? _ew.subVectors(t.pos, ac.pos).normalize() : s.fwd;
            this.beamSide = Math.sign(tgtDir.dot(beam) * 0.7 + s.fwd.dot(beam) * 0.3) || this.evadeSide;      // 往目標（和機鼻）那一側閃
          }
          this.evadingMissileId = m.id; this.beamT = sim.time;
          beam.multiplyScalar(this.beamSide);
          const u = clamp((noticeT - tti) / Math.max(0.5, noticeT - 1.1), 0, 1);      // 0 = 剛察覺，1 = 該急轉了
          const base = t ? _ew.subVectors(t.pos, ac.pos).normalize() : _ew.copy(s.fwd);
          base.y = clamp(base.y, -0.35, 0.35);
          if (tti > 1.1) {
            _aim.copy(base).multiplyScalar(1 - 0.55 * u).addScaledVector(beam, 0.55 * u).normalize();
            // 想去的方向最多偏離機頭約 35°：目標在側後方時不在閃飛彈的同時做滿 G 的大迴轉（實測 BEAM 階段 34% 的時間超過 9G、28% 坡度超過 100°）
            const lim = 0.6, ang = _aim.angleTo(s.fwd);
            if (ang > lim) { const ax = _eu.crossVectors(s.fwd, _aim); if (ax.lengthSq() > 1e-8) { ax.normalize(); _aim.copy(s.fwd).applyAxisAngle(ax, lim); } }
            highG = false; this.note = 'BEAM';
          } else {
            // 最後一刻：橫越飛彈航線的方向急轉一次（不往下鑽、不翻過來）
            _aim.copy(beam).addScaledVector(s.fwd, 0.35);
            _aim.y = clamp(_aim.y + (agl > 1500 ? -0.06 : 0.12), -0.15, 0.2);
            highG = tti < 0.7 && s.speed > corner * 0.85; this.note = 'BREAK';
          }
          _aim.normalize();
          wantSpeed = Math.max(corner * 1.05, Math.min(ac.def.maxSpeed, s.speed + 40));
          // 閃避中照樣開火：眼前有目標、鎖定了就打（閃飛彈和丟一發幾乎必中的飛彈可以同時做）
          if (t && t.active) {
            const dT = t.pos.distanceTo(ac.pos), dir = _eu.subVectors(t.pos, ac.pos).normalize(), offT = dir.angleTo(s.fwd);
            const aaT = Math.acos(clamp(dir.dot(t.state.fwd), -1, 1));
            this.fireControl(dt, t, dT, offT);
            if (ac.cmdFire && ac.weapons.current.def.kind !== 'laser' && !this.demoShotOk(dT, aaT)) { ac.cmdFire = false; this.lastLaunch = -99; }      // 和交戰中同一套「打得中」判斷
          }
        } else if (plan === 'cold' && tti > 1.3) {
          // (a) 轉身逃離：背對飛彈、後燃器全開、稍微往下（用高度換速度）
          _aim.copy(_rel).negate(); _aim.y = clamp(_aim.y, -0.3, 0.15) + (agl > 1500 ? -0.12 : 0.15);
          _aim.normalize(); wantSpeed = ac.def.maxSpeed; highG = false; this.note = 'DRAG';
        } else {
          // (b) 讓飛彈保持在側方（beam）。展示 AI：往目標那一側閃，閃完機鼻就差不多對著目標
          if (this.demo && t) _aim.subVectors(t.pos, ac.pos).normalize(); else _aim.copy(s.fwd);
          _aim.addScaledVector(_rel, -_aim.dot(_rel));
          if (_aim.lengthSq() < 0.05) _aim.crossVectors(_rel, UP).multiplyScalar(this.evadeSide);
          _aim.normalize();
          if (this.demo) {
            // 第 41.26 版：側閃的方向決定之後就固定（4 秒內再有飛彈來也沿用同一邊）。原本每一格都重新依「目標在哪一側」決定，
            //   目標方向和飛彈方向接近平行時，閃避方向會在左右兩邊跳來跳去，機體跟著全速左右滾
            _v.crossVectors(_rel, UP).normalize();
            if (this.evadingMissileId !== m.id || sim.time - this.beamT > 1.4) this.beamSide = Math.sign(s.fwd.dot(_v) + _aim.dot(_v) * 0.3) || this.evadeSide;
            this.evadingMissileId = m.id;
            this.beamT = sim.time;
            _aim.copy(_v).multiplyScalar(this.beamSide);
          }
          _aim.y += agl > 2500 ? -0.25 : 0.3;
          // 最後階段急轉，橫越飛彈的航線；技巧好的人轉向飛彈那一側（飛彈需要的轉向最多、耗能最多）並拉滿 High-G
          const breakAt = (1.0 + 1.6 * this.skill.evadeSkill) * (1 - mk) + 1.6 * mk;
          if (tti < breakAt) {
            if (mk > 0 && !this.evadeCommitted) {
              this.evadeCommitted = true;
              const side = _v.crossVectors(s.fwd, UP).normalize();
              const into = Math.sign(_rel.dot(side)) || this.evadeSide;
              if (Math.random() < 0.55 + 0.45 * mk) this.evadeSide = into;
            }
            _aim.crossVectors(_rel, UP).normalize().multiplyScalar(this.demo ? this.beamSide : this.evadeSide);
            _aim.y += agl > 1800 ? -0.45 : 0.5;
            highG = s.speed > corner * (0.75 - 0.25 * mk) && (this.skill.evadeSkill > 0.6 || mk > 0.3);
          } else this.evadeCommitted = false;
          _aim.normalize();
          wantSpeed = ac.def.maxSpeed;
          this.note = mk > 0 ? 'BEAM' : '';
        }
        // (c) 熱焰彈：技巧差的人憑感覺（剩 2.6 秒內）；技巧好的人等到飛彈進到約 1,100 公尺（誘騙機會最大的距離）才放
        const flareNow = this.demo ? tti < 1.65 && dist < 1550 : mk > 0 ? dist < 2000 - 900 * mk && dist > 260 : tti < 2.6 && dist < 1700;
        if (!this.flareDecided.has(m.id) && flareNow && (!this.demo || (ac.flares > 0 && ac.flareCooldown <= 0))) {
          this.flareDecided.add(m.id);
          if (this.demo || Math.random() < Math.min(0.98, this.skill.flareSkill + 0.25 * mk)) ac.cmdFlare = true;
        }
        break;
      }
    }

    // ---------------- 第 42.7 版：第二關 UAV 護衛 Stingray（擋在它和玩家之間；不攻擊） ----------------
    if (this.launchDeparture && sim.time >= this.launchDeparture.until) this.launchDeparture = null;
    if (this.launchDeparture && this.state !== 'evade' && this.state !== 'recover') {
      _aim.copy(this.launchDeparture.direction);
      wantSpeed = ac.def.maxSpeed;
      highG = psm = hardBrake = false;
      ac.cmdGun = ac.cmdFire = false;
      this.note = 'UAV DEPARTURE';
    } else if (this.guard && this.state !== 'evade') {
      const dg = this.guard.distanceTo(ac.pos);
      _aim.subVectors(this.guard, ac.pos).normalize();
      wantSpeed = dg > 700 ? ac.def.maxSpeed : clamp(ac.def.cruiseSpeed * 0.8, ac.def.minControllableSpeed * 1.4, ac.def.maxSpeed);
      highG = dg < 900; psm = false; hardBrake = false; calm = false;
      this.note = 'GUARD';
      ac.cmdGun = false; ac.cmdFire = false;
    }
    // ---------------- 掩護玩家：有飛彈追玩家時，切到飛彈與玩家之間並放熱焰彈 ----------------
    ac.coverFor = null;
    if (this.isWingman && this.order === 'cover' && this.state !== 'evade' && sim.player.alive) {
      const pl = sim.player; let m: Missile | null = null, tti = 1e9;
      for (const x of pl.incoming) { const tt = x.pos.distanceTo(pl.pos) / Math.max(150, x.speed); if (tt < tti) { tti = tt; m = x; } }
      const dPl = pl.pos.distanceTo(ac.pos);
      if (m && tti < 7 && dPl < 3500) {
        // 擋在飛彈來的方向上、離玩家約 200 公尺的位置
        _rel.subVectors(m.pos, pl.pos).normalize();
        _lead.copy(pl.pos).addScaledVector(_rel, 200).addScaledVector(pl.vel, 0.8);
        _aim.subVectors(_lead, ac.pos).normalize(); wantSpeed = ac.def.maxSpeed; highG = false; psm = false; hardBrake = false;
        this.note = 'COVER';
        ac.coverFor = pl;
        if (dPl < 2500 && tti < 3.5 && !this.flareDecided.has(m.id)) { this.flareDecided.add(m.id); ac.cmdFlare = true; }
      }
    }
    // ---------------- 安全覆寫：地形 > 失速 > 升限 > 邊界 ----------------
    const p = ac.pos, v = s.vel;
    if (this.demo && ac.isPlayer && ((sim.s2 as any)?.attackable || sim.s2?.baitWanted) && sim.s2.cloaked &&      // 第 44.63 版：血條出現前（或修復鎖定中）不盲射
     
      !this.returningToResupply && this.state !== 'evade' && !ac.cmdFire && !this.s2Dodge() &&
      this.aimAtCloakedStingray()) {
      wantSpeed = Math.max(corner, this.cloakVelocity.length() + 40);
      highG = _aim.dot(s.fwd) < 0.72;
      hardBrake = psm = calm = false;
    }
    // 第 43.85 版（使用者指定）：ANZU 的 AA GUN 砲彈與 AAM——先預測「照現在這樣飛會不會被打中」，會才閃，
    //   而且挑「動作最小又確定閃得掉」的那一種（見 s2PredictDodge）
    if (this.demo && ac.isPlayer && this.state !== 'recover' && !this.s2Dodge()) {
      const d = this.s2PredictDodge();
      if (d) {
        const v = s.speed > 1 ? _v.copy(s.vel).multiplyScalar(1 / s.speed) : _v.copy(s.fwd);
        const ang = Math.atan2(d.a * 1.0, Math.max(100, s.speed));      // 1 秒後速度方向要偏多少
        _aim.copy(v).multiplyScalar(Math.cos(ang)).addScaledVector(d.dir, Math.sin(ang)).normalize();
        highG = d.a > 0.8 * (ac.def.maxG - 1) * G;
        if (d.a > 3 * G) wantSpeed = Math.max(wantSpeed, corner);
        hardBrake = psm = calm = false;
        this.note = d.sure ? 'DODGE ' + (d.a / G).toFixed(1) + 'G' : 'DODGE MAX';
        if (d.flare && ac.flares > 0 && ac.flareCooldown <= 0) ac.cmdFlare = true;
      }
    }
    // 第 43.35 版（使用者指定）：僚機也會閃震盪束；ANZU 的 UAV 不會飛進光束路線附近（光束半徑＋100 ft）
    if (this.s2BeamAvoid()) { wantSpeed = ac.def.maxSpeed; highG = true; hardBrake = psm = calm = false; }
    if (this.returningToResupply && this.state !== 'evade' && !this.s2Dodge()) {
      const xEdge = Math.abs(p.x) >= Math.abs(p.z);
      _aim.set(xEdge ? Math.sign(p.x || s.fwd.x || 1) : 0,
        clamp((4500 - p.y) / 5500, -0.22, 0.32),
        xEdge ? 0 : Math.sign(p.z || s.fwd.z || 1)).normalize();
      wantSpeed = ac.def.maxSpeed;
      highG = _aim.dot(s.fwd) < 0.65;
      psm = hardBrake = calm = false;
      this.note = 'RESUPPLY RTB';
    }
    if (this.returningToResupply) {
      ac.cmdGun = ac.cmdFire = false;
      this.salvoAt = -1; this.salvoTarget = null;
    }
    const ws = ac.weapons;
    const laserTarget = ws.laser.on ? this.laserTarget : ac.target;
    // 第 43.15 版（使用者回報：TLS 照射開始後不去對準目標，光束掃向沒人的地方）：照射中機鼻一律跟著目標，閃飛彈時也一樣
    //   （閃飛彈靠熱焰彈；照射只有幾秒）。還沒照射時照原本的規則，只在交戰中、不在急轉閃避時才對準
    const laserAiming = this.demo && ws.current.def.kind === 'laser' && laserTarget?.active &&
      (ws.laser.on ? this.state === 'engage' || this.state === 'evade' : this.state === 'engage' && !this.note.includes('BREAK') && !this.note.startsWith('BEAM')) &&
      !this.returningToResupply && !psm &&
      this.note !== 'HULL AVOID' && this.note !== 'S2 CLOAK INTERCEPT' &&
      laserTarget.pos.distanceTo(p) < ws.lockRange();
    if (laserAiming) {
      const offset = _laserOffset.subVectors(laserTarget.pos, laserOrigin(ac, _laserTrack));
      const distance = offset.length();
      const relative = _laserTrack.subVectors(laserTarget.vel, s.vel);
      const closing = -relative.dot(offset) / Math.max(1, distance);
      // Compensate for steering response, then match closing speed to the remaining burn.
      relative.addScaledVector(offset, closing / Math.max(1, distance));
      _laserTrack.copy(offset.addScaledVector(relative, 0.13)).normalize();
      _aim.copy(_laserTrack);
      const remaining = ws.current.def.burnTime - (ws.laser.on ? ws.laser.t : 0);
      const safeClosing = Math.max(0, distance - ((laserTarget as any).bossPart ? 1450 : 650)) / Math.max(1, remaining);
      wantSpeed = clamp(s.speed + safeClosing - closing, ac.def.minControllableSpeed * 1.35, ac.def.maxSpeed);
      hardBrake = closing > safeClosing + 45;
      highG = false;
    } else if (this.demo && ws.current.def.kind === 'laser' && !ws.laser.on) {
      ac.cmdFire = false;
    }
    const ground = terrainHeight(p.x, p.z);
    const c1 = p.y + v.y * 2.2 - terrainHeight(p.x + v.x * 2.2, p.z + v.z * 2.2);
    const c2 = p.y + v.y * 5 - terrainHeight(p.x + v.x * 5, p.z + v.z * 5);
    const clearance = Math.min(p.y - ground, c1, c2);
    if (clearance < 420 + Math.max(0, -v.y) * 1.5) {
      _aim.copy(s.fwd).setY(0).normalize().multiplyScalar(0.7).addScaledVector(UP, clearance < 150 ? 1.6 : 1.0).normalize();
      wantSpeed = ac.def.maxSpeed; highG = clearance < 160 && s.speed > corner; psm = false; hardBrake = false;
      this.note = 'PULL UP';
    } else if (!s.stalled && p.y > (ac.def.ceilingFt - COMMON.altBandFt) * 0.3048 - 300 - Math.max(0, v.y) * 3) {      // 快到失速帶：不再往上追
      // 快到強制失速高度：不再往上追，壓低機頭
      _aim.setY(Math.min(_aim.y, p.y > (ac.def.ceilingFt - COMMON.altBandFt) * 0.3048 ? -0.25 : -0.05)).normalize();
      this.note = 'CEILING';
    } else if (s.stalled || s.speed < ac.def.minControllableSpeed * 1.2) {
      if (!s.stalled) _aim.setY(Math.min(_aim.y, 0.05)).normalize();
      else _aim.copy(v).normalize().setY(clearance > 900 ? -0.3 : 0).normalize();
      wantSpeed = ac.def.maxSpeed; highG = false; psm = false; hardBrake = false;
      this.note = 'STALL';
    } else if (p.y > 10500 && _aim.y > -0.05) {
      _aim.setY(-0.1).normalize();
    }
    const rr = Math.max(Math.abs(p.x), Math.abs(p.z));      // 方形戰場
    // 第 43.28 版：自動飛行可以到邊界內 2.5 km（第二關 RAVEN 1 的失聯點在北邊界內 3 km）；其他 AI 照舊 86%
    if (!this.returningToResupply && rr > ARENA_RADIUS * (this.demo ? 0.95 : 0.86) && (!t || this.state !== 'engage' || t.pos.distanceTo(p) > 2500 || rr > ARENA_RADIUS) && !(this.state === 'formation' && this.sim.player.alive && rr < ARENA_RADIUS * 1.05)) {
      _aim.set(-p.x, 0, -p.z).normalize().setY(clamp((this.sim.roster.settings.altitude - p.y) / 4000, -0.3, 0.3)).normalize();
      this.note = '返回戰場';
    }
    // 避免與其他飛機相撞：依接近速度放大警戒距離。
    // 雙方用同一條規則（ID 小的往連線右上方、ID 大的往左下方）決定閃避方向，對頭時才不會選到同一側。
    if (!this.storyScripted()) for (const o of sim.aircraft) {      // 第 45.19 版：劇情的接近／分析段落不閃避其他飛機
      if (o === ac || !o.active) continue;
      const d2 = o.pos.distanceToSquared(p);
      if (d2 > 2600 * 2600) continue;
      if (this.demo) {
        // 展示 AI（第 41.5 版）：只在真的會撞上時才閃（3 秒內最接近時小於 120 m），不為了附近有飛機就亂轉
        // 第 41.11 版：編隊中的僚機自己會保持間隔，不閃（原本僚機貼在 120 m 內，展示 AI 一直在「閃」它們，飛起來翻來翻去）
        if (o.faction === ac.faction && o.ai && (o.ai as any).state === 'formation') continue;
        _v.subVectors(o.pos, p); _v2.subVectors(o.vel, v);
        if (_v2.lengthSq() < 15 * 15) continue;      // 相對速度很小（並排飛）：不會突然撞上
        const vv = Math.max(1, _v2.lengthSq()), tc = clamp(-_v.dot(_v2) / vv, 0, 3);
        const miss = _lead.copy(_v).addScaledVector(_v2, tc).length();
        if (miss < 120 && (tc > 0 || _v.length() < 120)) {
          const w = 2.5 * (1 - miss / 120), sign = ac.id < o.id ? 1 : -1;
          _lead.copy(_v).normalize(); _v2.crossVectors(_lead, UP); if (_v2.lengthSq() < 0.01) _v2.set(1, 0, 0);
          _aim.addScaledVector(_v2.normalize(), sign * w).addScaledVector(UP, (clearance < 700 ? 1 : sign) * 0.5 * w).normalize();
        }
        continue;
      }
      // 第 45.03 版（使用者指定）：我方 AI（僚機）盡量不要主動撞上或穿過玩家的機體（彼此沒有碰撞，但穿模很穿幫）。
      //   預測 4 秒內的最接近距離；會擦過 70 m（編隊中）／140 m（其他）以內就提早往「錯開的那一側」與上下拉開
      if (o.isPlayer && ac.faction === 'ally') {
        _v.subVectors(o.pos, p); _v2.subVectors(o.vel, v);
        const vv = Math.max(1, _v2.lengthSq()), tc = clamp(-_v.dot(_v2) / vv, 0, 4);
        _lead.copy(_v).addScaledVector(_v2, tc);
        const miss = _lead.length(), R = this.state === 'formation' ? 70 : 140, dNow = _v.length();
        if (miss < R && (tc > 0.05 || dNow < R)) {
          const w = 3.4 * (1 - miss / R);
          if (miss > 1) _lead.multiplyScalar(-1 / miss); else _lead.crossVectors(_v2.lengthSq() > 1 ? _v2 : s.fwd, UP).normalize();      // 遠離「最接近時玩家所在的位置」
          const vert = o.pos.y > p.y ? -1 : 1;      // 已經在玩家下方就往下、上方就往上（不要穿過玩家的高度）
          _aim.addScaledVector(_lead, w).addScaledVector(UP, (clearance < 700 ? 1 : vert) * 0.7 * w).normalize();
          if (this.note === 'FORM') this.note = 'AVOID';
        }
        continue;
      }
      _v.subVectors(p, o.pos); const d = Math.sqrt(d2);
      const closing = Math.max(0, -_v2.subVectors(v, o.vel).dot(_v) / Math.max(d, 1));
      const ar = this.state === 'formation' ? 36 : 340 + closing * 2.8;      // 轉向變慢後要更早開始閃避
      if (d < ar) {
        const w = 3.2 * (1 - d / ar), sign = ac.id < o.id ? 1 : -1;
        _lead.copy(_v).multiplyScalar(-sign / Math.max(d, 1));          // ID 小 → ID 大 的連線方向（雙方算出來相同）
        _v2.crossVectors(_lead, UP);
        if (_v2.lengthSq() < 0.01) _v2.set(1, 0, 0);
        _v2.normalize();
        _aim.addScaledVector(_v2, sign * w).addScaledVector(UP, (clearance < 700 ? 1 : sign) * 0.6 * w).addScaledVector(_v, (0.5 * w) / Math.max(d, 1)).normalize();
        if (this.note === 'FORM') this.note = 'AVOID';      // 編隊中靠太近：這一幀改用閃避，不用編隊的直接操縱
      }
    }

    // ---------------- 轉為操縱輸入 ----------------
    // 第 41.28 版：雷射照射中，機鼻一直對著目標（光速，不需要前置量）；拉起避地、閃飛彈、編隊時不覆寫
    if (!this.demo && ac.weapons.laser.on && ac.target?.active && this.note !== 'PULL UP' && this.note !== 'FORM' && this.state !== 'evade') {
      _aim.subVectors(ac.target.pos, ac.pos).normalize();
    }
    if (laserAiming && _aim.dot(_laserTrack) < 0.9999 && !ac.weapons.laser.on) ac.cmdFire = false;
    if (calm && (this.note === '' || this.note === 'CRUISE' || this.note === '返回戰場')) this.calmSteer(_aim);
    else if (this.demo || this.isWingman) this.demoSteer(_aim, highG, dt);      // 第 41.47 版：僚機也用玩家 AI 的連續式操縱（平穩、不左右擺），戰術判斷維持僚機自己的
    else this.steer(_aim, highG);
    // 第 43.28 版：機砲追蹤：機鼻對準機砲前置點（跟 TLS 一樣用視線角速度前饋＋角度誤差的控制）；拉起避地、閃避時不覆寫
    const gt = this.gunTrack;
    if (this.demo && gt && gt.active && !ws.laser.on && this.state === 'engage' && this.note !== 'PULL UP' && this.note !== 'CEILING' && this.note !== 'STALL' && this.note !== 'AVOID') this.gunSteer(gt);
    // 第 43.15 版：TLS 照射中改用專用的追蹤控制（拉起避地時不覆寫）
    if (laserAiming && ws.laser.on && this.note !== 'PULL UP' && this.note !== 'CEILING' && this.note !== 'STALL') this.laserSteer(laserTarget!, dt);
    // 第 43.15 版：自動飛行閃飛彈還早的階段（BEAM）動作要小：拉桿最多 55%、坡度不超過約 80°（不倒飛）；最後的急轉（BREAK）不限制
    if (this.demo && this.state === 'evade' && this.note === 'BEAM' && !ws.laser.on) {
      inp.pitch = clamp(inp.pitch, -0.3, 0.55);
      const b = s.bank, over = Math.abs(b) - 80 * DEG;
      if (over > 0) inp.roll = clamp(-Math.sign(b) * Math.min(1, over / (25 * DEG)) - 0.3 * s.rollRate / Math.max(1e-3, ac.def.rollRate * DEG * COMMON.rollMul), -1, 1);
      else if (Math.abs(b) > 65 * DEG && Math.sign(inp.roll) === Math.sign(b)) inp.roll *= 1 - (Math.abs(b) - 65 * DEG) / (15 * DEG);
      this.sP = inp.pitch; this.sR = inp.roll;
    }
    const fd = this.note === 'FORM' ? this.formDirect : null;      // 緊密編隊：直接用編隊控制的輸入（安全覆寫、閃避相撞時不用）
    if (fd) { inp.pitch = fd.pitch; inp.roll = fd.roll; inp.yaw = fd.yaw; }
    // 第 41.17 版：展示 AI 的 High-G 至少維持 1.2 秒、關掉後 1 秒內不再開（F-14 的可變翼會跟著展開／後掠）
    if ((this.demo || this.isWingman) && !psm && this.note !== 'PULL UP') {
      this.hgHold += dt;
      if (highG !== this.hgLast && this.hgHold > (this.hgLast ? 1.2 : 1.0)) { this.hgLast = highG; this.hgHold = 0; }
      highG = this.hgLast;
    }
    inp.highG = fd ? fd.hg : highG; inp.psm = psm; inp.autoLevel = false;
    if (inp.pitch > 0 && this.note !== 'PULL UP' && !fd) inp.pitch *= this.skill.stick;     // 技術越低，拉桿越保守（不會每次都拉到極限）
    if (psm || this.psmTimer > 0) { inp.pitch = 1; inp.roll = 0; }
    // 油門。第 41.6 版：後燃器加上遲滯——點燃後至少維持 1.5 秒、速度差小於 8 m/s 才收；收掉後要差 30 m/s 以上才再點。
    // 原本速度差卡在門檻附近時，油門每一幀在 1 和 0.89 之間跳，後燃器一直重新點燃（啟動音效連成一長串）
    inp.throttle = 0; inp.brake = 0;
    const err = wantSpeed - s.speed;
    const abWant = highG || (this.abOn ? err > 8 || this.stateTimerAB < 1.5 : err > 30);
    if (abWant !== this.abOn) { this.abOn = abWant; this.stateTimerAB = 0; } else this.stateTimerAB += dt;
    if (fd) { inp.throttle = fd.thr; inp.brake = fd.brake; this.abOn = fd.thr >= 0.9; }
    else if ((this.demo || this.isWingman) && !hardBrake && !highG) {
      // 第 41.16 版：展示 AI 的油門是連續的——想要的速度先平滑（換飛法時不會一下子跳），
      // 油門依速度差比例調整、每秒最多變化 0.7；後燃器只是油門推到底，不再一下開一下關（原本加速一段一段的）
      this.dSpeed += (wantSpeed - this.dSpeed) * Math.min(1, dt * 0.9);
      const e2 = this.dSpeed - s.speed;
      const want = clamp(0.5 + e2 / 30, 0, 1);
      this.dThr += clamp(want - this.dThr, -0.7 * dt, 0.7 * dt);
      // 後燃器的遲滯：油門要推過 0.97 才點燃、降到 0.8 以下才收；中間的範圍停在 0.89（不點燃）或 1（點燃）
      if (this.abOn) { if (this.dThr < 0.8) this.abOn = false; } else if (this.dThr > 0.97) this.abOn = true;
      inp.throttle = this.abOn ? 1 : Math.min(this.dThr, 0.89);
      // 減速板也有遲滯：快了 60 m/s 才打開（固定 0.6），只剩 25 m/s 才收；不再一點一點地點（F-14 的可變翼會跟著一直抖）
      if (this.dBrk) { if (e2 > -25) this.dBrk = false; } else if (e2 < -60) this.dBrk = true;
      if (this.dBrk) { inp.brake = 0.6; inp.throttle = 0; this.dThr = Math.min(this.dThr, 0.3); this.abOn = false; }
    }
    else if (highG) { inp.throttle = 1; inp.brake = 1; if (this.demo || this.isWingman) { this.dThr = 1; this.dSpeed = s.speed; this.abOn = true; } }
    else if (hardBrake) { inp.brake = 1; this.abOn = false; }
    else if (this.abOn) inp.throttle = 1;
    else {
      if (err > 3) inp.throttle = clamp(0.3 + err / 45, 0.3, 0.89);
      else if (err < -12) inp.brake = clamp(-err / 50, 0.15, 1);
      else inp.throttle = 0.35;
    }
    // 展示 AI 的第二發（齊射）：判斷兩發都打得中時，隔一下再補一發
    // 第 43.15 版（使用者回報：敵人就在面前卻遲遲不打，顧著閃飛彈）：原本這裡在閃避狀態一律清掉開火指令，
    //   閃避分支裡射控已經決定要打也會被這一行吃掉（實測：閃避中已鎖定 340 幀、一發都沒射）。現在閃避中照樣開火，只取消齊射的第二發
    if (this.demo && (this.note.startsWith('BEAM ') || this.note === 'HULL AVOID' ||
      this.note === 'PULL UP' || this.note === 'STALL' || this.returningToResupply)) {
      ac.cmdFire = ac.cmdGun = false;
      this.salvoAt = -1; this.salvoTarget = null;
    } else if (this.demo && this.state === 'evade') { this.salvoAt = -1; this.salvoTarget = null; }
    if (this.salvoAt > 0 && sim.time >= this.salvoAt) {
      const tt = this.salvoTarget;
      this.salvoAt = -1; this.salvoTarget = null;
      const okNow = !this.demo || (() => { _v.subVectors(tt!.pos, ac.pos); const R = _v.length(); _v.normalize(); return this.demoShotOk(R, Math.acos(clamp(_v.dot(tt!.state.fwd), -1, 1))); })();
      if (tt && tt.active && tt === ac.target && ac.weapons.hasLock(tt) && ac.weapons.readyRails() > 0 && okNow) { ac.cmdFire = true; this.lastLaunch = sim.time; }
    }
  }

  // ---------------- 展示 AI：沒有目標時平穩巡航（第 41.11 版）
  private cruiseBack = false;
  private salvoAt = -1;
  private salvoTarget: Aircraft | null = null;
  /** 沒有目標：有敵人就朝最近的飛過去，沒有就在戰場中央附近直飛、飛遠了再大圈轉回來；高度維持在交戰高度 */
  /** 第 43.19 版：照劇本目標飛時想要的速度（0 = 沒有在照劇本飛） */
  private goalSpeed = 0;
  private probeShotAt = -99;
  /**
   * 第 43.19 版（使用者：pilot AI 要照劇本有目標地執行，不要漫無目的亂飛）：照關卡導演給的目標（PilotGoal）飛。
   *   go：飛過去，到了就在 radius 內盤旋；shadow：在移動的位置保持隊形（同速、前置 2.5 秒）；
   *   analyze：先保持隊形，進到 400 m 內就把機頭對著要分析的機體；probe：到試射位置後朝 look 的前置點發射一枚飛彈（不需要鎖定）
   */
  private probeCommitUntil = 0;
  private followGoal(g: PilotGoal) {
    const ac = this.ac, s = ac.state, p = ac.pos, sim = this.sim;
    const P = _lead.set(g.pos.x, g.pos.y, g.pos.z), corner = cornerSpeed(ac.def);
    this.note = g.note;
    if (g.mode === 'go') {
      const dh = Math.hypot(P.x - p.x, P.z - p.z), R = g.radius ?? 3000;
      if (dh > R) { _aim.set(P.x - p.x, 0, P.z - p.z).normalize(); this.goalSpeed = dh > 6000 ? ac.def.maxSpeed : Math.max(corner, ac.def.cruiseSpeed * 1.15); }
      else {
        // 盤旋待命：沿著以目標點為圓心、半徑約 R 的圓飛（順時針），不在原地亂轉
        _v.set(p.x - P.x, 0, p.z - P.z); const r = Math.max(1, _v.length()); _v.multiplyScalar(1 / r);
        _aim.crossVectors(UP, _v).multiplyScalar(-1).addScaledVector(_v, clamp((R * 0.8 - r) / R, -0.6, 0.6)).normalize();
        this.goalSpeed = Math.max(corner, ac.def.cruiseSpeed);
      }
      _aim.y = clamp((P.y - p.y) / 4000, -0.25, 0.25); _aim.normalize();
      return;
    }
    const V = _v2.set(g.vel?.x ?? 0, g.vel?.y ?? 0, g.vel?.z ?? 0), vs = V.length();
    const rel = _rel.subVectors(P, p), dist = rel.length();
    const vdir = vs > 1 ? _up.copy(V).multiplyScalar(1 / vs) : _up.copy(s.fwd);
    if (dist > 3000) { _aim.copy(P).addScaledVector(V, Math.min(20, dist / Math.max(150, s.speed))).sub(p).normalize(); this.goalSpeed = ac.def.maxSpeed; }
    else {
      _aim.copy(P).addScaledVector(V, 2.5).sub(p).normalize();
      const along = rel.dot(vdir);
      this.goalSpeed = clamp(vs + clamp(along * 0.25, -90, 160), ac.def.minControllableSpeed * 1.3, ac.def.maxSpeed);
    }
    const look = g.look ? _ew.set(g.look.x, g.look.y, g.look.z) : null;
    if (g.mode === 'analyze' && look && dist < 600) {
      // 在站位點和它同速並排飛：機頭沿著它的航向，只往機體那邊偏一點（讓它落在 HUD 中央 25° 內），不直接對著機體飛（會一路撞進去）
      const toLook = _eu.subVectors(look, p), dl = toLook.length(); toLook.multiplyScalar(1 / Math.max(1, dl));
      _aim.copy(vdir).addScaledVector(rel, 0.004).addScaledVector(toLook, 0.25).normalize();
      if (_aim.angleTo(toLook) > 18 * DEG) _aim.lerp(toLook, 0.35).normalize();
      this.goalSpeed = clamp(vs + clamp(rel.dot(vdir) * 0.3, -70, 90), ac.def.minControllableSpeed * 1.2, ac.def.maxSpeed);
      if (dl < 130) { _aim.copy(vdir).addScaledVector(toLook, -0.6).addScaledVector(UP, 0.5).normalize(); this.goalSpeed = vs - 30; }      // 太近：先拉開
    }
    // 第 45.16 版（使用者回報：ANZU 現身前 AI pilot 亂飛）：原本「離站位點 900 m 內才轉向 ANZU」，一轉過去就離開站位點 →
    //   又轉回站位點，機頭永遠對不準 3°，在同一個方位來回繞了一百秒都射不出去。改成：到站位點 1.5 km 內就鎖定「轉向並射擊」，
    //   最多 7 秒（或射出為止）都一直對著 ANZU 的前置點，容許 4°；射完才回去下一個方位
    const Rc = look ? look.distanceTo(p) : 1e9;
    // 第 45.16 版：往試射站位點飛的路線會直接穿過 ANZU（站位點在它另一側）——離中心 2.2 km 內往外、往上繞開，不貼著機體鑽過去
    if (g.mode === 'probe' && look && Rc < 2200) {
      _ex.subVectors(p, look); _ex.y = Math.max(0, _ex.y); if (_ex.lengthSq() < 1) _ex.set(0, 1, 0); _ex.normalize();
      _aim.addScaledVector(_ex, 1.6 * (1 - Rc / 2200)).addScaledVector(UP, 0.25 * (1 - Rc / 2200)).normalize();
    }
    //   站位點在 ANZU 前方的方位（例如 144°）時，到站時 ANZU 在背後，要整個迴轉回來才射得到——迴轉期間不能又被拉回站位點，所以鎖定最多 10 秒
    if (g.mode === 'probe' && look && Rc > 1150 && (dist < 1500 || sim.time < this.probeCommitUntil)) {      // 離 ANZU 中心 1.15 km 內不轉向（會衝進機體），先回站位點
      if (sim.time >= this.probeCommitUntil && sim.time - this.probeShotAt > 3) this.probeCommitUntil = sim.time + 10;
      const ws = ac.weapons, mi = ws.slots.findIndex((sl) => sl.def.kind !== 'laser' && sl.def.kind !== 'rail' && sl.ammo > 0 && ws.readyRails(sl) > 0);
      const R = Rc, tof = R / 650;
      _aim.copy(look).addScaledVector(V, tof).sub(p).normalize();
      this.goalSpeed = Math.max(corner, Math.min(ac.def.maxSpeed, vs + 40));
      if (mi >= 0 && _aim.dot(s.fwd) > Math.cos(5 * DEG) && sim.time - this.probeShotAt > 3) {
        this.probeCommitUntil = 0;
        if (ws.selected !== mi && !this.weaponHeld()) ws.select(mi);
        ac.target = null; ws.locks.length = 0;
        ac.cmdFire = true; this.probeShotAt = sim.time;
        if (sim.s2) sim.s2.probeShots++;
      }
    }
  }
  private demoCruise() {
    const ac = this.ac, sim = this.sim, p = ac.pos;
    this.goalSpeed = 0;
    if (ac.isPlayer) { const g = (sim.story as any)?.pilotGoal?.() as PilotGoal | null; if (g) { this.followGoal(g); return; } }
    // 第 42.13 版：第二關 Stingray 隱形中（選不到部件）：在它的上後方待命（後方 1.5 km、高 700 m），一現形就能馬上進入
    const s2 = sim.s2;
    if (s2 && s2.stage === 'boss' && !s2.sinking) {
      if (this.s2Dodge()) return;
      // 第 45.03 版（使用者：ANZU 匿蹤時不要發呆）：
      //   1) 附近（12 km 內）有無人機：先去清無人機（交給下面一般的目標選擇）
      //   2) 需要誘發 CIWS 冷卻（baitWanted）：機鼻對準 ANZU 本體的預測位置，1.6～4 km 內射標準飛彈去誘發（每 4 秒一發）
      //   3) 都沒有：照原本在上後方待命
      const uav = sim.hostilesOf(ac).some((h) => h.active && !h.hidden && (h.def.id === 'UAV' || h.callsign === 'UAV') && h.pos.distanceTo(p) < 12000);
      if (!uav && s2.baitWanted) {
        const ws = ac.weapons, mi = ws.slots.findIndex((sl) => sl.def.id === 'MSL' && sl.ammo > 0 && ws.readyRails(sl) > 0);
        const R = p.distanceTo(s2.pos), tof = R / 650;
        _lead.copy(s2.pos).addScaledVector(s2.vel, tof);
        if (R > 4000 || R < 1600) _lead.addScaledVector(s2.fwd, R < 1600 ? -2600 : 0).add(_up.set(0, R < 1600 ? 900 : 300, 0));      // 太近先拉開、太遠先靠近
        _aim.subVectors(_lead, p).normalize(); this.note = 'S2 BAIT';
        if (mi >= 0 && R > 1600 && R < 4000 && _aim.dot(ac.state.fwd) > Math.cos(3 * DEG) && sim.time - this.probeShotAt > 4) {
          if (ws.selected !== mi && !this.weaponHeld()) ws.select(mi);
          ac.target = null; ws.locks.length = 0; ac.cmdFire = true; this.probeShotAt = sim.time;
        }
        return;
      }
      if (!uav) {
      const up = _up.set(0, 1, 0).applyQuaternion(s2.quat);
      _lead.copy(s2.pos).addScaledVector(s2.vel, clamp(p.distanceTo(s2.pos) / Math.max(200, ac.state.speed), 2, 14)).addScaledVector(s2.fwd, -1900).addScaledVector(up, 800);
      _aim.subVectors(_lead, p).normalize(); this.note = 'S2 STANDBY';
      return;
      }
    }
    const hs = sim.hostilesOf(ac).filter((h) => h.active);
    const alt = sim.roster.settings.altitude;
    if (hs.length) {
      let n = hs[0]; for (const h of hs) if (h.pos.distanceToSquared(p) < n.pos.distanceToSquared(p)) n = h;
      _aim.subVectors(n.pos, p); _aim.y = 0; _aim.normalize();
      const ty = (n as any).ground ? Math.max(alt, n.pos.y + 1500) : n.pos.y;
      _aim.y = clamp((ty - p.y) / 4000, -0.2, 0.2);
    } else {
      const r = Math.hypot(p.x, p.z);
      if (r > 12000) this.cruiseBack = true; else if (r < 4000) this.cruiseBack = false;
      if (this.cruiseBack) _aim.set(-p.x, 0, -p.z).normalize(); else _aim.copy(ac.state.fwd).setY(0).normalize();
      _aim.y = clamp((alt - p.y) / 4000, -0.2, 0.2);
    }
    _aim.normalize();
    this.note = 'CRUISE';
  }
  private flyFreeCruise(dt: number) {
    const { pos, state, input } = this.ac;
    const course = Math.atan2(state.fwd.z, state.fwd.x);
    const speed = Math.max(90, state.speed);
    const arenaDistance = Math.max(Math.abs(pos.x), Math.abs(pos.z));
    const lookahead = clamp(speed * 26, 8500, 14500);
    const nearOutboundEdge = Math.max(
      Math.abs(pos.x + Math.cos(course) * lookahead),
      Math.abs(pos.z + Math.sin(course) * lookahead),
    ) > ARENA_RADIUS * 0.94;
    this.cruiseLeg -= dt;
    if (this.cruiseReturning && arenaDistance < ARENA_RADIUS * 0.66 && !nearOutboundEdge) {
      this.cruiseReturning = false;
    }

    // Commit to a course for the whole turn. Recomputing a blend between the waypoint
    // and the arena center as the nose moves can keep changing the requested turn.
    if (!this.cruiseReturning && nearOutboundEdge) {
      this.cruiseCourse = Math.atan2(-pos.z, -pos.x) + rand(-0.26, 0.26);
      this.cruiseReturning = true;
      this.cruiseTurnSide = 0;
      this.cruiseLeg = rand(58, 96);
    } else if (!this.cruiseReturning && this.cruiseLeg <= 0) {
      this.cruiseCourse = course + randSign() * rand(0.28, 0.86);
      this.cruiseAltitude = rand(2250, 5500);
      this.cruiseTurnSide = 0;
      this.cruiseLeg = rand(70, 112);
    }
    if (!this.cruiseAltitude) this.cruiseAltitude = clamp(pos.y, 2250, 5500);

    let floor = terrainHeight(pos.x, pos.z) + 600;
    for (const ahead of [1800, 3900, 6500, 9300]) {
      floor = Math.max(floor, terrainHeight(pos.x + state.fwd.x * ahead, pos.z + state.fwd.z * ahead) + 650);
    }
    const altitude = Math.max(floor, this.cruiseAltitude);
    const path = clamp((altitude - pos.y) / 24500, -0.062, floor > pos.y + 90 ? 0.16 : 0.076);
    this.cruisePitch += (path - this.cruisePitch) * (1 - Math.exp(-dt * (floor > pos.y ? 0.9 : 0.38)));
    this.steerFreeCruise(this.cruiseCourse - course, dt);
    input.highG = input.psm = input.autoLevel = false;
    input.throttle = input.brake = 0;
    this.note = 'CRUISE';
  }

  private steerFreeCruise(courseDelta: number, dt: number) {
    const { state, input, def } = this.ac;
    let error = Math.atan2(Math.sin(courseDelta), Math.cos(courseDelta));
    if (Math.abs(error) < 115 * DEG) this.cruiseTurnSide = 0;
    else if (!this.cruiseTurnSide && Math.abs(error) > 150 * DEG) this.cruiseTurnSide = Math.sign(error);
    if (this.cruiseTurnSide) error = Math.abs(error) * this.cruiseTurnSide;
    error = Math.sign(error) * Math.max(0, Math.abs(error) - 0.45 * DEG);

    const yawAuthority = Math.max(0.01, def.yawRate * DEG * COMMON.yawMul);
    const maxYaw = (this.cruiseReturning ? 5.5 : 3.7) * DEG;
    const desiredYaw = clamp(error * 0.27, -maxYaw, maxYaw);
    const rudderLimit = this.cruiseReturning ? 0.46 : 0.33;
    const rudder = clamp((desiredYaw * 1.4 - state.yawRate * 0.4) / yawAuthority, -rudderLimit, rudderLimit);
    this.cruiseRudder += (rudder - this.cruiseRudder) * (1 - Math.exp(-dt * 2.1));
    input.yaw = this.cruiseRudder;

    // Mild heading corrections use the rudder. A bank develops only for a sustained turn.
    const assist = smooth01((Math.abs(desiredYaw) - 1.8 * DEG) / (maxYaw - 1.8 * DEG));
    const desiredBank = Math.sign(desiredYaw) * assist * (this.cruiseReturning ? 8 : 5) * DEG;
    this.cruiseBank += (desiredBank - this.cruiseBank) * (1 - Math.exp(-dt * 0.9));
    const bankError = Math.atan2(Math.sin(this.cruiseBank - state.bank), Math.cos(this.cruiseBank - state.bank));
    const rollAuthority = Math.max(0.01, def.rollRate * DEG * COMMON.rollMul);
    input.roll = clamp((bankError * 1.45 - state.rollRate * 0.55) / rollAuthority, -0.58, 0.58);

    const path = Math.asin(clamp(state.vel.y / Math.max(60, state.speed), -1, 1));
    const pitchError = 0.72 * (this.cruisePitch - path) + 0.28 * (this.cruisePitch - state.pitchAngle);
    const elevator = clamp(pitchError * 1.65 - state.pitchRate * 0.42, -0.44, 0.44);
    this.cruiseElevator += (elevator - this.cruiseElevator) * (1 - Math.exp(-dt * 2.5));
    input.pitch = this.cruiseElevator;
  }

  private calmSteer(aim: THREE.Vector3) {
    const s = this.ac.state, inp = this.ac.input;
    const fh = _v.copy(s.fwd).setY(0); if (fh.lengthSq() < 1e-4) { this.steer(aim, false); return; }
    fh.normalize();
    const rh = _v2.crossVectors(fh, UP).normalize();
    const ah = _lead.copy(aim).setY(0); if (ah.lengthSq() < 1e-6) ah.copy(fh); ah.normalize();
    const hErr = Math.atan2(ah.dot(rh), ah.dot(fh));            // 正 = 目標在右邊
    if (Math.abs(s.bank) > 1.3 || Math.abs(s.pitchAngle) > 1.1) { this.steer(aim, false); return; }      // 姿態很怪（剛閃完飛彈等）：先用一般操縱恢復
    const bankWant = clamp(hErr * 1.6, -0.75, 0.75);
    let be = bankWant - s.bank; if (be > Math.PI) be -= Math.PI * 2; else if (be < -Math.PI) be += Math.PI * 2;
    inp.roll = clamp(be * 2.2 - s.rollRate * 0.35, -0.6, 0.6);
    const V = Math.max(60, s.speed);
    const gWant = Math.asin(clamp(aim.y, -0.25, 0.25)), gNow = Math.asin(clamp(s.vel.y / V, -1, 1));
    const pMax = Math.max(1e-3, this.ac.def.pitchRate * DEG * COMMON.pitchMul);
    const turn = (G * Math.abs(Math.sin(s.bank)) * Math.tan(Math.min(1.2, Math.abs(s.bank)))) / V;      // 協調轉彎要的俯仰角速度
    inp.pitch = clamp((gWant - gNow) * 3.5 + turn / pMax, -0.45, 0.6);
    inp.yaw = clamp(hErr * 0.8, -0.25, 0.25) * (Math.abs(hErr) < 0.15 ? 1 : 0.3);
  }

  /**
   * 展示 AI 的操縱（第 41.16 版）：用「角速度指令正比於角度誤差」的連續控制，取代一般 AI 的分段式（壓坡度 → 拉桿全有全無）。
   * 機體的操縱輸入就是角速度指令，所以誤差會平滑地以指數收斂，不會在目標附近一偏一偏地來回修正：
   *   - 偏差小（約 11° 內）：不滾轉，直接用俯仰、偏航對準；機翼慢慢回到水平
   *   - 偏差大：滾轉讓目標進入升力面（滾轉角速度正比於還差的角度），拉桿量隨「目標離升力面多遠」連續變化
   */
  private demoSteer(aim: THREE.Vector3, hard: boolean, dt: number) {
    const s = this.ac.state, inp = this.ac.input, def = this.ac.def;
    _qi.copy(s.quat).invert();
    _loc.copy(aim).applyQuaternion(_qi);         // x 右、y 上、-z 前
    const off = Math.acos(clamp(-_loc.z, -1, 1));
    const pMax = Math.max(1e-3, def.pitchRate * DEG * COMMON.pitchMul), rMax = Math.max(1e-3, def.rollRate * DEG * COMMON.rollMul), yMax = Math.max(1e-3, def.yawRate * DEG);
    const angY = Math.atan2(_loc.y, -_loc.z), angX = Math.atan2(_loc.x, -_loc.z);
    // 第 41.26 版：精細瞄準的範圍放大（約 11° 內完全用精細瞄準，26° 以上才完全用「滾轉到升力面再拉」），兩者之間的比例隨時間平滑變化。
    //   原本 7°～14° 就切換：目標在機鼻附近時，「升力面要轉到哪裡」對很小的偏差非常敏感（目標稍微偏到機鼻下方，就要求滾轉一百多度），
    //   追擊中每一秒多就全速左右滾一次
    const fineNow = 1 - smooth01((off - 0.2) / 0.25);
    this.sFine += (fineNow - this.sFine) * Math.min(1, dt / 0.35);
    const fine = this.sFine;
    // 精細瞄準：角速度 = 3 × 角度誤差
    // 第 41.26 版：加上角速度阻尼，並改成「協調轉彎」。原本只看角度誤差（沒有阻尼），又同時用方向舵和坡度去追同一個左右偏差：
    //   方向舵把機鼻偏過去（側滑有上限，放掉就彈回來）、坡度再把航向帶過去，兩個疊在一起就超過頭，機鼻每兩三秒左右、上下擺一次。
    //   現在：左右偏差主要靠小坡度轉過去（坡度正比於偏差，最多約 35°），方向舵只做小量、帶阻尼的修正；俯仰與滾轉都減去目前的角速度
    const pFine = clamp((3 * angY - 0.55 * s.pitchRate) / pMax, -1, 1), yFine = clamp((1.1 * angX - 0.6 * s.yawRate) / yMax, -1, 1);
    // 滾轉：目標偏右就往右滾（相對於目前的坡度，不是「坡度要等於多少」）。纏鬥中目標在升力面上（左右偏差是 0）時維持現在的坡度繼續拉；
    //   原本這裡會把機翼拉回水平，轉彎中的機體一對準就改平、目標又跑掉、再全速滾回去，來回不停。
    //   只有在幾乎對準（4° 內）而且沒有在拉桿（平飛追擊）時，才慢慢把機翼帶回水平
    const lvl = (1 - smooth01((off - 0.03) / 0.05)) * (1 - smooth01((Math.abs(s.pitchRate) - 0.04) / 0.06));
    const rFine = clamp((3.2 * angX - 1.3 * lvl * s.bank - 0.35 * s.rollRate) / rMax, -1, 1);
    // 大角度：滾轉到升力面，再拉
    const rollErr = Math.atan2(_loc.x, _loc.y);
    const rBig = clamp((4.0 * rollErr - 0.6 * s.rollRate) / rMax, -1, 1);
    const inPlane = Math.cos(clamp(rollErr, -Math.PI / 2, Math.PI / 2));      // 目標在升力面上 = 1
    const pBig = Math.max(0, inPlane) ** 2 * clamp((off * (hard ? 4 : 2.6)) / (pMax * 0.6), 0, 1);
    inp.roll = rFine * fine + rBig * (1 - fine);
    inp.pitch = pFine * fine + pBig * (1 - fine);
    inp.yaw = yFine * fine + clamp(_loc.x * 1.5, -1, 1) * 0.3 * (1 - fine);
    // 輸入本身再做一點平滑（約 0.06 秒），去掉逐幀的小抖動
    const k = Math.min(1, dt / (this.demo && !this.sim.freeFlight ? 0.027 : 0.06));
    this.sP += (inp.pitch - this.sP) * k; this.sR += (inp.roll - this.sR) * k; this.sY += (inp.yaw - this.sY) * k;
    inp.pitch = this.sP; inp.roll = this.sR; inp.yaw = this.sY;
  }
  /**
   * 第 43.15 版（使用者回報：TLS 照射後光束掃向沒人的地方，目標明明就在準心旁邊）：照射專用的追蹤控制。
   *   原本照射時也用一般的 demoSteer：左右偏差只靠方向舵和很小的坡度修，目標一接近、視線角速度變大，機頭就越落越後面
   *   （實測：開照時只差 0.1°，3 秒後差 5°，光束只有 12% 的時間在目標上）。
   *   現在：機頭要轉的角速度 = 目標視線角速度（前饋）＋ 4 × 角度誤差；滾轉讓這個轉向落在升力面上，再用俯仰拉，殘差用方向舵補
   */
  private laserSteer(t: Aircraft, dt: number) {
    const ac = this.ac, s = ac.state, inp = ac.input, def = ac.def;
    const origin = laserOrigin(ac, _ew);
    const los = _eu.subVectors(t.pos, origin); const d = Math.max(1, los.length()); los.divideScalar(d);
    const rel = _v.subVectors(t.vel, s.vel);
    const losDot = _v2.copy(rel).addScaledVector(los, -rel.dot(los)).divideScalar(d);      // 視線方向的變化率（世界座標）
    const m = losDot.addScaledVector(los, 4).addScaledVector(s.fwd, -4);      // 機頭方向要有的變化率
    _qi.copy(s.quat).invert();
    _loc.copy(m).applyQuaternion(_qi);         // x 右、y 上
    const mUp = _loc.y, mRight = _loc.x, mag = Math.hypot(mUp, mRight);
    const pMax = Math.max(1e-3, def.pitchRate * DEG * COMMON.pitchMul), rMax = Math.max(1e-3, def.rollRate * DEG * COMMON.rollMul), yMax = Math.max(1e-3, def.yawRate * DEG);
    // 升力面對準所需轉向：只在需要的轉向夠大時才滾（很小時滾轉方向不穩定），往下推的情況不翻 180°，改成負拉
    const w = smooth01((mag - 0.01) / 0.04);
    const rollErr = Math.atan2(mRight * Math.sign(mUp || 1), Math.abs(mUp));
    inp.roll = clamp((4 * rollErr * w - 0.45 * s.rollRate) / rMax, -1, 1);
    inp.pitch = clamp((mUp + 0.6 * (mUp - s.pitchRate)) / pMax, -1, 1);
    inp.yaw = clamp((mRight + 0.6 * (mRight - s.yawRate)) / yMax, -1, 1);
    this.sP = inp.pitch; this.sR = inp.roll; this.sY = inp.yaw;
    void dt;
  }
  /**
   * 第 43.28 版：機砲追蹤控制（使用者：要能提前判斷目標的前置量，有效地攻擊）。
   *   機鼻要指向的方向 = 機砲射擊解（含目標轉彎的預測，見 gunSolution）；機鼻的角速度 = 目標視線角速度（前饋）＋ 4 × 角度誤差，
   *   滾轉讓轉向落在升力面上、俯仰拉、殘差用方向舵（和 TLS 的追蹤相同）。原本機砲距離內一樣用一般的操縱，前置點一直落後：
   *   實測 600 秒裡 900 m 內前置角在 2° 內的只有 12 幀，機砲一發都沒有打
   */
  private gunSteer(t: Aircraft) {
    const ac = this.ac, s = ac.state, inp = ac.input, def = ac.def;
    gunSolution(ac, t, _ew);
    const dir = _ew.sub(ac.pos); const d = Math.max(1, dir.length()); dir.divideScalar(d);
    const rel = _v.subVectors(t.vel, s.vel);
    const losDot = _v2.copy(rel).addScaledVector(dir, -rel.dot(dir)).divideScalar(Math.max(1, t.pos.distanceTo(ac.pos)));
    const m = losDot.addScaledVector(dir, 4).addScaledVector(s.fwd, -4);
    _qi.copy(s.quat).invert();
    _loc.copy(m).applyQuaternion(_qi);
    const mUp = _loc.y, mRight = _loc.x, mag = Math.hypot(mUp, mRight);
    const pMax = Math.max(1e-3, def.pitchRate * DEG * COMMON.pitchMul), rMax = Math.max(1e-3, def.rollRate * DEG * COMMON.rollMul), yMax = Math.max(1e-3, def.yawRate * DEG);
    const w = smooth01((mag - 0.01) / 0.04);
    const rollErr = Math.atan2(mRight * Math.sign(mUp || 1), Math.abs(mUp));
    inp.roll = clamp((4 * rollErr * w - 0.45 * s.rollRate) / rMax, -1, 1);
    inp.pitch = clamp((mUp + 0.6 * (mUp - s.pitchRate)) / pMax, -1, 1);
    inp.yaw = clamp((mRight + 0.6 * (mRight - s.yawRate)) / yMax, -1, 1);
    this.sP = inp.pitch; this.sR = inp.roll; this.sY = inp.yaw;
  }
  private sP = 0; private sR = 0; private sY = 0; private sFine = 1;
  private tvF = new THREE.Vector3(); private tvOf: Aircraft | null = null;
  private evadingMissileId = -1;
  private beamSide = 1; private beamT = -99;

  /** 把「想去的方向」轉為俯仰／滾轉／偏航輸入：先滾轉讓目標進入升力面，再拉桿 */
  private steer(aim: THREE.Vector3, hard: boolean) {
    const s = this.ac.state, inp = this.ac.input;
    _qi.copy(s.quat).invert();
    _loc.copy(aim).applyQuaternion(_qi);         // x 右、y 上、-z 前
    const off = Math.acos(clamp(-_loc.z, -1, 1));
    if (off < 0.14) {
      inp.pitch = clamp(_loc.y * 9, -1, 1);
      inp.yaw = clamp(_loc.x * 9, -1, 1);
      // 小角度時順便把機翼帶回水平附近；編隊中則是對齊隊長的坡度
      const fb = this.formBank;
      inp.roll = fb !== null ? clamp(_loc.x * 2 - (s.bank - fb) * 1.4 - s.rollRate * 0.2, -1, 1) : clamp(_loc.x * 3 - s.bank * 0.4 - s.rollRate * 0.15, -1, 1);
    } else if (off < 0.4 && _loc.y < 0 && Math.abs(_loc.x) < 0.25) {
      inp.pitch = clamp(_loc.y * 5, -1, 1);
      inp.yaw = clamp(_loc.x * 5, -1, 1);
      inp.roll = clamp(-s.bank * 0.8, -1, 1);
    } else {
      const rollErr = Math.atan2(_loc.x, _loc.y);
      inp.roll = clamp(rollErr * 3.2 - s.rollRate * 0.22, -1, 1);
      const a = Math.abs(rollErr);
      const pull = a < 0.5 ? 1 : a < 1.2 ? 0.45 : 0.08;
      inp.pitch = pull * clamp(off * (hard ? 6 : 3.5), 0, 1);
      inp.yaw = clamp(_loc.x * 2, -1, 1) * 0.5;
    }
  }

  /** 射控：遵守鎖定、彈量、冷卻；有反應延遲與開火間隔 */
  private fireControl(dt: number, t: Aircraft, dist: number, off: number) {
    if (this.ram) return;      // 第 44.00 版：自毀衝撞中不開火
    const ac = this.ac, ws = ac.weapons, sim = this.sim;
    const locked = ws.hasLock();
    const kind = ws.current.def.kind;
    if (kind === 'rail' || kind === 'laser') {
      // 第 41.28 版：電磁砲與雷射不需要等鎖定：機鼻對準（電磁砲 4°、雷射 2.6°）、在射程內就開火
      const lim = kind === 'laser' ? 0.045 : 0.07;
      const rmax = this.demo && (kind === 'laser' || (t as any).bossPart) ? ws.lockRange() * 0.95 : kind === 'laser' ? 3600 : 4500;
      let aligned = off < lim && (kind !== 'laser' || (t as any).ground || this.losRate(t) < 0.15);
      if (this.demo && kind === 'laser' && !ws.laser.on && ws.readyRails() > 0 && dist < rmax && off < 0.12) {
        const offset = _laserOffset.subVectors(t.pos, laserOrigin(ac, _laserTrack));
        const along = offset.dot(ac.state.fwd);
        const radius = laserHitRadius(ac, t, ws.current.def, along);
        const closing = _laserTrack.subVectors(ac.state.vel, t.vel).dot(ac.state.fwd);
        const minimum = (t as any).bossPart ? 1450 : (t as any).ground ? 650 : 1400;      // 第 43.28 版：空中目標在機砲距離內不照射
        aligned = along > minimum && offset.lengthSq() - along * along < (radius * 0.65) ** 2 &&
          along - Math.max(0, closing - 45) * ws.current.def.burnTime > minimum &&
          ((t as any).ground || this.losRate(t) < 0.12);
      } else if (this.demo && kind === 'laser') aligned = false;
      if (!ws.laser.on && ws.readyRails() > 0 && aligned && dist < rmax && dist > 300 && sim.time - this.lastLaunch > (this.demo ? 0.32 : 1.5)) {
        if (this.demo && kind === 'laser') this.laserTarget = t;
        ac.cmdFire = true; this.lastLaunch = sim.time; this.fireDelay = -1;
      }
    } else if (locked && ws.readyRails() > 0) {
      if (this.fireDelay < 0) {
        const [a, b] = this.skill.missileDelay;
        this.fireDelay = this.demo ? rand(0.035, 0.085) : rand(a, b) * (1.35 - this.style.aggression * 0.6);      // 展示 AI：一鎖定就打
      } else {
        this.fireDelay -= dt;
        // 玩家下過「集中攻擊」或「掩護」：僚機開火間隔縮短四成（命令要看得出效果）；Tyrant 援護時幾乎一鎖定就打
        const ord = this.isWingman && sim.wingOrdered && (sim.wingOrder === 'attack' || sim.wingOrder === 'cover') ? 0.6 : 1;
        const interval = this.demo ? 0.32 : (this.assist ? 2.5 : this.skill.missileInterval * (1.4 - this.style.aggression * 0.6)) * ord * (this.isWingman ? 1 : sim.diff.fireIntervalMul);
        if (this.assist) this.fireDelay = Math.min(this.fireDelay, 0.3);
        const capOk = !t.isPlayer || sim.missilesOn(t) < sim.missileCapOnPlayer;
        if (this.fireDelay <= 0 && sim.time - this.lastLaunch > interval && capOk) {
          ac.cmdFire = true; this.lastLaunch = sim.time; this.fireDelay = -1; this.engageTimer = 0;
          if (this.style.extendAfterAttack && dist < 2600 && Math.random() < 0.6) this.engageTimer = this.style.patience - 1.2;
        }
      }
    } else this.fireDelay = -1;
    // 機砲：在射程內且提前量解在準星附近才開火
    // 第 43.28 版：自動飛行的機砲：1.1 km 內、用含目標轉彎預測的射擊解，準星壓在目標上就連續射擊（不點放）
    // 第 45.03 版（使用者：自動飛行要 ACE 等級，機砲的擊墜機會不要猶豫；無人機、ANZU 的部件用機砲、省飛彈）：
    //   準星的容許範圍放寬到「射擊解落在目標的外形內」（原本 1.2 倍半徑 + 0.34°，常常差一點就不開火）；
    //   ANZU 的部件（本體與產生器除外）也用機砲——CIWS 只在冷卻中（或附近的 CIWS 都在冷卻、已摧毀）才靠近打
    const partGun = this.demo && !!(t as any).bossPart && !(t as any).isHull && (t as any).part !== 'core' && this.partGunSafe(t);
    if (this.demo && !(t as any).ground && (!(t as any).bossPart || partGun) && dist < (partGun ? 1300 : 1150) && (ws.gunAmmo > 0 || ws.infiniteGun)) {
      gunSolution(ac, t, _lead);
      _v.subVectors(_lead, ac.pos).normalize();
      const a = Math.acos(clamp(_v.dot(ac.state.fwd), -1, 1));
      if (a < t.radius / Math.max(dist, 1) * 1.6 + 0.009) { ac.cmdGun = true; this.engageTimer = Math.max(0, this.engageTimer - dt * 2); this.note = partGun ? 'GUN PART' : 'GUN'; }
      return;
    }
    const gunRange = GUN.range * (0.35 + 0.35 * this.skill.gunSkill) * clamp(0.5 + 0.5 * this.grp.aggression, 0.4, 1.3);
    if (dist < gunRange && ws.gunAmmo > 0) {
      gunLeadPoint(ac, t, _lead);
      _v.subVectors(_lead, ac.pos).normalize();
      const a = Math.acos(clamp(_v.dot(ac.state.fwd), -1, 1));
      const tol = t.radius / Math.max(dist, 1) + 0.012 + 0.03 * (1 - this.skill.gunSkill);
      // AI 用點放：打一小段就停一下，不會像雷射一樣一路掃到擊墜
      this.gunRest = Math.max(0, this.gunRest - dt);
      if (a < tol && this.gunRest <= 0) {
        ac.cmdGun = true; this.gunBurst += dt; this.engageTimer = Math.max(0, this.engageTimer - dt * 2);
        if (this.gunBurst > 0.3 + 0.5 * this.skill.gunSkill) { this.gunBurst = 0; this.gunRest = 1.7 - this.skill.gunSkill; }
      } else if (a >= tol) this.gunBurst = 0;
    }
  }
}
