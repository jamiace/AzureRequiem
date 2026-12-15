import * as THREE from 'three';
import type { Sim } from './Sim';
import { Aircraft } from './Aircraft';
import { AIController } from '../ai/AIController';
import { Missile, predictDisp } from '../combat/WeaponSystem';
import { WEAPONS, type WeaponDefinition } from '../data/weapons';
import { SW_SPECS, FT, isSW } from '../data/specialWeapons';
import { UAV_DEF } from '../data/stingray';
import { newEnemyUnit } from '../data/roster';
import { terrainHeight, lineOfSight } from '../world/terrain';
import { DEG, clamp } from '../core/math';
import type { AircraftDefinition } from '../data/aircraft';

/**
 * 第 44.19 版（使用者指定：交接包的 26 款原創特殊兵裝全部實作，先給玩家與空拍機用）。
 *   規格：data/special-weapons.json（數值唯一來源）＋交接包的「開發實作規格.md」。
 *   - 發射：玩家在兵裝欄選到這些兵裝按發射 → WeaponSystem.fire 呼叫 activate；成功才扣一發、開始冷卻（失敗不耗彈）。
 *     空拍機：DroneArsenal 呼叫 activate（free：無限、不冷卻；位置與方向用空拍機的）。
 *   - 傷害一律走 sim.damage（核心保護、部位減傷照舊）；S = 發射機標準飛彈的基礎傷害。
 *   - 狀態效果（霜鎖、極限解放、神盾轉換、干擾…）用修正值集合：每幀由基礎機體數值重新算，同類取最強，不連乘。
 *   - 畫面：draw() 每一幀把要畫的東西（光暈、光束、線段、光源）交給 render/SWView.ts；這裡不碰 three.js 的場景。
 *   - 亂數：每次發動一個種子（mulberry32），判定只用它；種子記在 log。
 */

export type SWTex = 'glow' | 'plasma' | 'ring' | 'smoke' | 'spark' | 'vortex' | 'hex' | 'beam';
export interface SWDrawList {
  sprite(p: THREE.Vector3, size: number, color: number, alpha: number, tex?: SWTex, rot?: number): void;
  beam(a: THREE.Vector3, b: THREE.Vector3, radius: number, color: number, alpha: number, core?: number): void;
  line(pts: THREE.Vector3[], color: number, alpha: number, width?: number): void;
  light(p: THREE.Vector3, color: number, intensity: number, range: number): void;
  /**
   * 第 44.27 版（次世代特效）：面向鏡頭的四邊形。kind：fire = 火球序列影格（Blender 體積渲染，64 格；frame 0～1 播完一次）、
   *   plasma = 電漿序列影格（循環；frame 任意遞增）、disk = 吸積盤（程式產生的旋渦光環）、lens = 黑洞般的暗核（一般混合，會壓暗背景）、
   *   streak = 橫向的鏡頭光條、bloom = 很柔的大範圍光暈（模擬 HDR 輝光）。hot = 亮度（大於 1 時中心偏白、不會整片過曝成死白）
   */
  flip?(p: THREE.Vector3, size: number, kind: SWFlip, frame: number, color: number, alpha: number, rot?: number, hot?: number): void;
  /** 第 44.27 版：光柱（面向鏡頭的帶狀，白色核心＋染色外緣＋沿光柱流動的能量紋理） */
  ribbon?(a: THREE.Vector3, b: THREE.Vector3, halfW: number, color: number, alpha: number, core?: number, flow?: number, ends?: boolean): void;
  /** 第 44.27 版：畫面折射（後製）。R = 世界半徑（公尺），k = 強度 */
  wave?(p: THREE.Vector3, R: number, k: number): void;
  /** 第 44.27 版：沿線段的熱擾動（後製） */
  heat?(a: THREE.Vector3, b: THREE.Vector3, halfW: number, power: number): void;
}
export type SWFlip = 'fire' | 'plasma' | 'disk' | 'lens' | 'streak' | 'bloom' | 'orb';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
function mulberry(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const P = (id: string) => SW_SPECS[id].params as any;
const SP = (id: string) => SW_SPECS[id];
/** 點到線段的最近距離平方 */
function segDist2(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
  _d.subVectors(b, a); const L2 = _d.lengthSq();
  const t = L2 > 1e-9 ? clamp(_c.subVectors(p, a).dot(_d) / L2, 0, 1) : 0;
  return _c.copy(a).addScaledVector(_d, t).distanceToSquared(p);
}
/** 第 44.29 版（次世代特效）：鋸齒狀的電弧點列（a→b，n 段，振幅 = 距離 × amp；seed 每 1/30 秒換一次 → 閃爍跳動） */
const _jp: THREE.Vector3[] = Array.from({ length: 40 }, () => new THREE.Vector3());
function jag(a: THREE.Vector3, b: THREE.Vector3, n: number, amp: number, seed: number): THREE.Vector3[] {
  n = Math.min(n, 38); const L = a.distanceTo(b) * amp, out: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const q = _jp[i].copy(a).lerp(b, i / n);
    if (i > 0 && i < n) { const h = (k: number) => { const x = Math.sin(seed * 12.9898 + i * 78.233 + k * 37.719) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; }; const env = Math.sin(Math.PI * i / n); q.x += h(1) * L * env; q.y += h(2) * L * env; q.z += h(3) * L * env; }
    out.push(q);
  }
  return out;
}
/** 折線電弧：每一段一條光柱（白芯＋染色外緣），段與段之間不淡出 */
function arc(dl: SWDrawList, pts: THREE.Vector3[], halfW: number, color: number, alpha: number, core = 0xffffff) {
  if (!dl.ribbon) { dl.line(pts, color, alpha, 2); return; }
  for (let i = 0; i < pts.length - 1; i++) dl.ribbon(pts[i], pts[i + 1], halfW, color, alpha, core, 0.4, false);
}
function randUnit(rnd: () => number, out: THREE.Vector3) {
  const z = rnd() * 2 - 1, t = rnd() * Math.PI * 2, r = Math.sqrt(1 - z * z);
  return out.set(r * Math.cos(t), z, r * Math.sin(t));
}

/** 狀態修正（每架飛機一組）：thrust／turn 倍率、禁止後燃器／High-G、High-G 倍率、亂流（偏航輸入）、干擾（不能開火、鎖定變慢） */
interface Status { key: string; until: number; thrust?: number; turn?: number; noAB?: boolean; noHighG?: boolean; highG?: number; yaw?: number; jam?: boolean; gunRate?: number; reload?: number }

interface Effect {
  id: string; wid: string; owner: Aircraft; t0: number; alive: boolean; seed: number;
  update(dt: number): void;
  draw?(dl: SWDrawList, time: number): void;
  hud?(): string | null;
  /** 再按一次發射鍵（SERAPH 切換模式、AEGIS 提前轉換）：回傳 true = 已處理（不耗彈） */
  press?(): boolean;
  end?(): void;
}

export interface SWActivate { origin?: THREE.Vector3; dir?: THREE.Vector3; target?: Aircraft | null; free?: boolean }

export class SpecialWeapons {
  effects: Effect[] = [];
  log: string[] = [];
  private status = new Map<Aircraft, Status[]>();
  private defCache = new WeakMap<Aircraft, { base: AircraftDefinition; key: string; def: AircraftDefinition }>();
  private seq = 0;
  /** 拾遺的補給偏好（暫停選單可換） */
  static salvagePref: 'missile' | 'gun' | 'repair' | 'special' = ((): any => { try { return localStorage.getItem('azr.salvagePref') || 'missile'; } catch { return 'missile'; } })();
  constructor(private sim: Sim) {}

  // ================================================================ 共用
  /** S：發射機標準飛彈的基礎傷害 */
  S(o: Aircraft) { const s = o.weapons.slotOf('std'); return s ? s.def.damage : WEAPONS.MSL.damage; }
  /** 敵對、可受傷的東西（飛機、地面、艦艇、Stingray 部位） */
  foes(o: Aircraft): Aircraft[] { const L = this.sim.hitList.length ? this.sim.hitList : this.sim.aircraft; return L.filter((a) => a.active && a.faction !== o.faction && !this.sim.aceImmuneTo(a, o)); }
  /** 可以當目標的敵機（雷達上看得到的） */
  targets(o: Aircraft): Aircraft[] { return (o.isPlayer ? this.sim.targetsOf(o) : this.sim.hostilesOf(o)).filter((a) => a.active && !(o.isPlayer && a.hidden)); }
  hostileMissiles(o: Aircraft) { return this.sim.missiles.filter((m) => m.alive && m.owner.faction !== o.faction && !(m as any).swNoIntercept); }
  private dmg(t: Aircraft, amount: number, o: Aircraft, cause: string, part = 'sw') { if (amount > 0 && t.active) this.sim.damage(t, amount, o, cause, part); }
  private boom(p: THREE.Vector3, size: number) { this.sim.emit({ type: 'explosion', pos: p.clone(), size, missile: true } as any); }
  /** 音效（main 依位置播放既有的音效） */
  private snd(name: string, p: THREE.Vector3) { this.sim.emit({ type: 'swSound', name, pos: p.clone() } as any); }
  private newId(w: string) { return `${w}-${++this.seq}`; }
  active(wid: string, o: Aircraft) { return this.effects.filter((e) => e.alive && e.wid === wid && e.owner === o); }
  private addStatus(ac: Aircraft, s: Status) {
    let L = this.status.get(ac); if (!L) { L = []; this.status.set(ac, L); }
    const i = L.findIndex((x) => x.key === s.key);
    if (i >= 0) L[i] = s; else L.push(s);      // 同類：刷新時間、換成新的幅度（不疊乘）
  }
  private removeStatus(ac: Aircraft, key: string) { const L = this.status.get(ac); if (L) { const i = L.findIndex((x) => x.key === key); if (i >= 0) L.splice(i, 1); } }
  private statuses(ac: Aircraft) { const L = this.status.get(ac); if (!L) return null; const t = this.sim.time; for (let i = L.length - 1; i >= 0; i--) if (L[i].until <= t) L.splice(i, 1); return L.length ? L : null; }
  has(ac: Aircraft, key: string) { const L = this.statuses(ac); return !!L && L.some((s) => s.key === key); }

  // ================================================================ 給其他系統的掛鉤
  /** 飛行前：依狀態換算機體數值與輸入。沒有狀態時回傳 null（照原本） */
  flight(ac: Aircraft, input: any): { def: AircraftDefinition; input: any } | null {
    const L = this.statuses(ac); if (!L) return null;
    let thr = 1, thrUp = 1, turn = 1, turnUp = 1, hg = 1, noAB = false, noHG = false, yaw = 0;
    for (const s of L) {
      if (s.thrust !== undefined) { if (s.thrust < 1) thr = Math.min(thr, s.thrust); else thrUp = Math.max(thrUp, s.thrust); }
      if (s.turn !== undefined) { if (s.turn < 1) turn = Math.min(turn, s.turn); else turnUp = Math.max(turnUp, s.turn); }
      if (s.highG !== undefined) hg = Math.max(hg, s.highG);
      if (s.noAB) noAB = true; if (s.noHighG) noHG = true;
      if (s.yaw) yaw += s.yaw;
    }
    const T = thr * thrUp, R = turn * turnUp, key = `${T.toFixed(3)}|${R.toFixed(3)}|${hg.toFixed(3)}`;
    let c = this.defCache.get(ac);
    const base = c && c.def === ac.def ? c.base : ac.def;
    if (!c || c.base !== base || c.key !== key) {
      const d: any = { ...base, acceleration: base.acceleration * T, afterburnerThrust: base.afterburnerThrust * T, pitchRate: base.pitchRate * R, rollRate: base.rollRate * R, yawRate: base.yawRate * R, highGMultiplier: 1 + (base.highGMultiplier - 1) * hg };
      c = { base, key, def: d }; this.defCache.set(ac, c);
    }
    const inp = (noAB || noHG || yaw) ? { ...input, throttle: noAB ? Math.min(input.throttle, 0.88) : input.throttle, highG: noHG ? false : input.highG, psm: noHG ? false : input.psm, yaw: clamp(input.yaw + yaw, -1, 1) } : input;
    return { def: c.def, input: inp };
  }
  /** 飛行後：位移（重力井、VECTOR 的旋轉在各自的效果裡做） */
  afterFlight(ac: Aircraft, dt: number) { const h = (ac as any).swAfter as ((dt: number) => void)[] | undefined; if (h && h.length) for (const f of h) f(dt); }
  /** 受到傷害之前（神盾吸收） */
  absorb(target: Aircraft, amount: number): number {
    for (const e of this.effects) if (e.alive && e.wid === 'AEGIS' && e.owner === target) return (e as any).absorb(amount);
    return amount;
  }
  /** 鎖定時間倍率（o 正在鎖定 t） */
  lockTimeMul(o: Aircraft, t: Aircraft): number {
    let k = 1;
    for (const e of this.effects) {
      if (!e.alive) continue;
      if (e.wid === 'TEMPEST' && (e as any).inside(o.pos)) k = Math.max(k, P('TEMPEST').jamLockTimeMultiplier);
      if (e.wid === 'SERAPH' && (e as any).mode === 'SCREEN' && t === e.owner && o.faction !== t.faction) k = Math.max(k, P('SERAPH').screenLockTimeMultiplier);
    }
    return k;
  }
  /** 鎖不到（WRAITH：敵方的電子鎖定改去追假目標） */
  lockBlocked(o: Aircraft, t: Aircraft): boolean {
    if (o.faction === t.faction) return false;
    for (const e of this.effects) if (e.alive && e.wid === 'WRAITH' && e.owner === t) return true;
    return false;
  }
  /** 被干擾：不能開火 */
  jammed(o: Aircraft) { const L = this.statuses(o); return !!L && L.some((s) => s.jam); }
  gunRate(o: Aircraft) { const L = this.statuses(o); let k = 1; if (L) for (const s of L) if (s.gunRate) k = Math.max(k, s.gunRate); return k; }
  reloadRate(o: Aircraft) { const L = this.statuses(o); let k = 1; if (L) for (const s of L) if (s.reload) k = Math.max(k, s.reload); return k; }
  /** 鎖定的視角倍率（NEXUS：共享目標） */
  coneMul(o: Aircraft) { for (const e of this.effects) if (e.alive && e.wid === 'NEXUS' && e.owner === o) return 3; return 1; }
  /** 擊墜（SALVAGE 用） */
  onKill(victim: Aircraft, killer: Aircraft | null) { if (!killer) return; for (const e of this.effects) if (e.alive && e.wid === 'SALVAGE' && e.owner === killer && victim.faction !== killer.faction) (e as any).gain(); }
  /** 玩家 HUD 上要顯示的狀態 */
  hud(o: Aircraft): string[] { const out: string[] = []; for (const e of this.effects) if (e.alive && e.owner === o && e.hud) { const h = e.hud(); if (h) out.push(h); } return out; }
  /** 兵裝欄目前選的是 SPECTER：後向鎖定的進度（HUD 用） */
  rear: { o: Aircraft | null; target: Aircraft | null; p: number } = { o: null, target: null, p: 0 };

  // ================================================================ 每一步
  update(dt: number) {
    const sim = this.sim;
    // SPECTER 的後向鎖定（目前選著 SPECTER 時）
    const pl = sim.player;
    if (pl && pl.active && pl.weapons.current && pl.weapons.current.def.id === 'SPECTER') this.updateRearLock(pl, dt); else { this.rear.target = null; this.rear.p = 0; }
    for (const e of this.effects) if (e.alive) { try { e.update(dt); } catch (err) { console.warn('[特殊兵裝]', e.wid, err); e.alive = false; } }
    for (const e of this.effects) if (!e.alive && e.end) { const f = e.end; e.end = undefined; f.call(e); }
    if (this.effects.length > 64 || this.effects.some((e) => !e.alive)) this.effects = this.effects.filter((e) => e.alive);
  }
  draw(dl: SWDrawList, time: number) { for (const e of this.effects) if (e.alive && e.draw) e.draw(dl, time); }
  /** 任務重置、換關：全部清掉 */
  clear() { for (const e of this.effects) { e.alive = false; if (e.end) { const f = e.end; e.end = undefined; try { f.call(e); } catch { /* 略過 */ } } } this.effects.length = 0; this.status.clear(); }

  private updateRearLock(o: Aircraft, dt: number) {
    const R = (SP('SPECTER').rangeFt) * FT, cone = Math.cos(P('SPECTER').rearConeHalfAngleDeg * DEG);
    let best: Aircraft | null = null, bd = Infinity;
    for (const t of this.targets(o)) {
      _a.subVectors(t.pos, o.pos); const d = _a.length(); if (d > R || d < 30) continue;
      if (-_a.dot(o.state.fwd) / d < cone) continue;
      if (!lineOfSight(o.pos.x, o.pos.y, o.pos.z, t.pos.x, t.pos.y, t.pos.z)) continue;
      if (d < bd) { bd = d; best = t; }
    }
    if (best !== this.rear.target) { this.rear.target = best; this.rear.p = 0; }
    this.rear.o = o;
    if (best) { const was = this.rear.p >= 1; this.rear.p = Math.min(1, this.rear.p + dt / P('SPECTER').lockTimeSec); if (!was && this.rear.p >= 1) this.sim.emit({ type: 'lockOn', target: best } as any); }
  }

  // ================================================================ 發動
  /** 回傳 true = 成功發動（扣一發、開始冷卻）；false = 這次不能用（不耗彈） */
  activate(o: Aircraft, wid: string, opt: SWActivate = {}): boolean {
    if (!isSW(wid) || !o.alive) return false;
    // 已經在作用中、可以用「再按一次」處理的（SERAPH 切模式、AEGIS 提前轉換）
    for (const e of this.effects) if (e.alive && e.owner === o && e.wid === wid && e.press && e.press()) return false;
    const seed = (Math.random() * 2 ** 31) | 0, rnd = mulberry(seed);
    const origin = (opt.origin || o.pos).clone(), dir = (opt.dir || o.state.fwd).clone().normalize();
    const lockT = o.weapons.locks.find((l) => l.locked)?.target || null;
    let tgt = opt.target !== undefined ? opt.target : (lockT || (o.target && o.target.active ? o.target : null));
    // 第 44.31 版（使用者回報「打不到人」）：沒有鎖定時，原本直接拿「雷達選定的目標」，就算它在背後也照樣對它發射——飛彈一出去就失去目標。
    //   改成：選定的目標要在機鼻前方 max(鎖定錐, 30°) 內才用；否則改挑這個錐內最近的目標；都沒有就當作沒有目標（飛彈直射，部署型照前方）
    if (opt.target === undefined && !lockT && wid !== 'SPECTER') {
      const cone = Math.cos(Math.max(30, WEAPONS[wid]?.lockCone || 0) * DEG), rng = (WEAPONS[wid]?.lockRange || 6000) * 1.2;
      const ok = (t: Aircraft | null) => { if (!t || !t.active) return false; _a.subVectors(t.pos, origin); const d = _a.length(); return d < rng && _a.dot(dir) / d > cone; };
      if (!ok(tgt)) { tgt = null; let bd = Infinity; for (const t of this.targets(o)) if (ok(t)) { const d = t.pos.distanceTo(origin); if (d < bd) { bd = d; tgt = t; } } }
    }
    const fn = (this as any)['w_' + wid] as ((o: Aircraft, c: { seed: number; rnd: () => number; origin: THREE.Vector3; dir: THREE.Vector3; tgt: Aircraft | null; free: boolean }) => Effect | boolean | null) | undefined;
    if (!fn) return false;
    const r = fn.call(this, o, { seed, rnd, origin, dir, tgt, free: !!opt.free });
    if (!r) return false;
    if (typeof r === 'object') { r.seed = seed; this.effects.push(r); }
    this.log.push(`${this.sim.time.toFixed(2)} ${wid} seed=${seed} owner=${o.callsign || o.id}`); if (this.log.length > 200) this.log.shift();
    o.stats.mslFired++;
    return true;
  }

  private eff(o: Aircraft, wid: string, e: Partial<Effect> & { update(dt: number): void }): Effect {
    return Object.assign({ id: this.newId(wid), wid, owner: o, t0: this.sim.time, alive: true, seed: 0 }, e) as Effect;
  }
  /** 依兵裝建立一枚飛彈（共用飛彈的導引、命中、畫面與音效） */
  private missile(o: Aircraft, wid: string, damage: number, origin: THREE.Vector3, dir: THREE.Vector3, target: Aircraft | null, over: Partial<WeaponDefinition> = {}): Missile {
    const base = WEAPONS[wid];
    const def = { ...base, damage, ...over } as WeaponDefinition;
    const p0 = origin.clone().addScaledVector(dir, 4).addScaledVector(o.state.up, -1.5);
    const m = new Missile(def, o, target, p0, this.sim);
    m.dir.copy(dir); m.speed = Math.max(o.state.speed + 20, 200);
    (m as any).swWid = wid;
    this.sim.missiles.push(m);
    this.sim.emit({ type: 'launch', owner: o, missile: m, weapon: def } as any);
    return m;
  }
  /** 遠方部署點：有鎖定／選定的目標在射程內 → 目標位置；否則前方 dist 公尺 */
  private deployPoint(c: { origin: THREE.Vector3; dir: THREE.Vector3; tgt: Aircraft | null }, rangeM: number, dist: number) {
    if (c.tgt && c.tgt.active && c.tgt.pos.distanceTo(c.origin) <= rangeM) return c.tgt.pos.clone();
    const p = c.origin.clone().addScaledVector(c.dir, Math.min(rangeM, dist));
    p.y = Math.max(p.y, Math.max(0, terrainHeight(p.x, p.z)) + 150);
    return p;
  }
  /** 我方的浮游單元（SERAPH、SIREN）：用 UAV 的模型與飛行，藍白色光芒（SWView 畫） */
  private spawnUnit(o: Aircraft, pos: THREE.Vector3, headingDeg: number, name: string, hp: number): Aircraft {
    const sim = this.sim;
    const lo = { ...newEnemyUnit(), slot: 'sw_' + name + '_' + this.seq, callsign: name, std: 'MSL', sp1: null, sp2: null, aiStyle: 'aggressive', tgt: false, difficulty: 2 as any };
    const ac = new Aircraft(UAV_DEF, o.faction, lo);
    (ac as any).swUnit = true; ac.wave = 998; ac.tgt = false;
    ac.maxHp = ac.hp = Math.max(1, hp);
    ac.ai = new AIController(ac, sim, this.seq % 8);
    sim.place(ac, pos.x, pos.y, pos.z, headingDeg);
    ac.state.speed = Math.max(UAV_DEF.cruiseSpeed, o.state.speed * 0.9);
    ac.state.vel.copy(ac.state.fwd).multiplyScalar(ac.state.speed);
    ac.spawned = true;
    sim.aircraft.push(ac);
    sim.emit({ type: 'spawn', aircraft: ac } as any);
    return ac;
  }
  private removeUnit(ac: Aircraft, cause = '到期') { if (ac.alive) this.sim.destroy(ac, null, cause); }

  // ================================================================ 01 MIRROR 逆鏡
  w_MIRROR(o: Aircraft) {
    const p = P('MIRROR'), R = SP('MIRROR').radiusFt * FT, dur = SP('MIRROR').durationSec;
    let n = 0; const done = new Set<Missile>(); const flashes: { p: THREE.Vector3; t: number }[] = [];
    const e = this.eff(o, 'MIRROR', {
      update: () => {
        if (this.sim.time - e.t0 > dur || !o.active) { e.alive = false; return; }
        for (const m of this.sim.missiles) {
          if (n >= p.maxRedirect) break;
          if (!m.alive || done.has(m) || (m as any).swReflected || m.target !== o || m.owner.faction === o.faction) continue;
          if (m.pos.distanceTo(o.pos) > R) continue;
          const shooter = m.owner;
          (m as any).swReflected = true; done.add(m); n++;
          m.owner = o; m.decoy = null; m.feint = null;
          m.target = shooter.active ? shooter : null; m.firstTarget = m.target; m.guided = !!m.target;
          m.dir.multiplyScalar(-1);      // 轉頭（剩餘壽命不延長：age 照舊）
          (m as any).swTint = 0x7ff6ff;
          flashes.push({ p: m.pos.clone(), t: this.sim.time });
        }
      },
      draw: (dl, time) => {
        const k = clamp(1 - (time - e.t0) / dur, 0, 1);
        dl.sprite(o.pos, o.radius * 4.2, 0x9ffcff, 0.18 + 0.12 * Math.sin(time * 18), 'hex', time * 0.6);
        if (dl.flip) dl.flip(o.pos, o.radius * 5, 'bloom', 0, 0x6fe8ff, 0.18 + 0.06 * Math.sin(time * 9), 0, 1.2);      // 第 44.29 版：青白薄膜的柔光
        for (const f of flashes) { const a = 1 - (time - f.t) / 0.4; if (a <= 0) continue;
          if (dl.flip) { dl.flip(f.p, 46 * (0.6 + 0.4 * a), 'orb', 0, 0xcffcff, a, 0, 2); dl.flip(f.p, 160, 'streak', 0, 0x7ff0ff, 0.6 * a, 0, 1.5); if (dl.wave && a > 0.5) dl.wave(f.p, 30 + (1 - a) * 160, a * 0.5); }
          else dl.sprite(f.p, 40, 0xbfffff, a, 'glow'); }
        void k;
      },
      hud: () => `MIRROR ${n}/${p.maxRedirect}  ${Math.max(0, dur - (this.sim.time - e.t0)).toFixed(1)}s`,
    });
    return e;
  }

  // ================================================================ 02 WRAITH 幽影
  w_WRAITH(o: Aircraft) {
    const dur = SP('WRAITH').durationSec;
    // 第 44.31 版：假目標原本和真機同速同向，玩家直飛時兩者一直重疊，被引走的飛彈照樣打到真機（實測 45 發中 38 發）。
    //   【提案】假目標以 70% 速度沿原航跡前進並略為下沉，3 秒後就和真機拉開約 250 m
    const decoy = { pos: o.pos.clone(), vel: o.vel.clone().multiplyScalar(0.7).addScaledVector(o.state.up, -15), alive: true };
    const fired0 = o.stats.mslFired, gun0 = o.stats.gunFired;
    const e = this.eff(o, 'WRAITH', {
      update: (dt) => {
        decoy.pos.addScaledVector(decoy.vel, dt);
        if (decoy.pos.y < terrainHeight(decoy.pos.x, decoy.pos.z) + 30) decoy.vel.y = Math.abs(decoy.vel.y) * 0.2;
        const brk = this.sim.time - e.t0 > dur || !o.active || o.stats.mslFired > fired0 + 1 || o.stats.gunFired > gun0;      // +1：這次發動本身
        // 已經追著真機的敵彈：改追假目標
        for (const m of this.sim.missiles) if (m.alive && m.owner.faction !== o.faction && m.target === o && !m.decoy) { m.decoy = decoy as any; (m as any).swWraith = true; }
        // 假目標被打中（有飛彈在附近被誘爆）
        const hitDecoy = this.sim.missiles.some((m) => !m.alive && (m as any).swWraith && m.outcome === 'decoyed');
        if (brk || hitDecoy) { e.alive = false; }
      },
      end: () => { decoy.alive = false; for (const m of this.sim.missiles) if ((m as any).swWraith && m.decoy === (decoy as any)) { m.decoy = null; m.target = null; m.outcome = 'decoyed'; } },
      draw: (dl, time) => {
        const fl = 0.35 + 0.15 * Math.sin(time * 9);
        if (dl.flip) { dl.flip(decoy.pos, 30, 'bloom', 0, 0x2fb8ff, fl * 0.45, 0, 1.2); dl.flip(decoy.pos, 15, 'plasma', time * 20, 0x4fd8ff, (fl + 0.2) * 0.7, time * 2, 1.2); dl.flip(decoy.pos, 7, 'orb', 0, 0xbff4ff, 0.7, 0, 1.5); }      // 第 44.29 版：淡青的虛影光團
        else { dl.sprite(decoy.pos, 26, 0x8ff0ff, fl, 'glow'); dl.sprite(decoy.pos, 14, 0xdfffff, 0.5, 'spark'); }
      },
      hud: () => `WRAITH ${Math.max(0, dur - (this.sim.time - e.t0)).toFixed(1)}s`,
    });
    // 敵方的電子鎖定：鎖到一半的全部中斷
    for (const a of this.sim.aircraft) if (a.faction !== o.faction) { const i = a.weapons.locks.findIndex((l) => l.target === o); if (i >= 0) a.weapons.locks.splice(i, 1); }
    return e;
  }

  // ================================================================ 03 NEXUS 星鏈
  w_NEXUS(o: Aircraft) {
    const dur = SP('NEXUS').durationSec, R = SP('NEXUS').radiusFt * FT, p = P('NEXUS');
    let shared = 0, nextT = 0;
    const e = this.eff(o, 'NEXUS', {
      update: () => {
        if (this.sim.time - e.t0 > dur || !o.active) { e.alive = false; return; }
        if (this.sim.time < nextT) return; nextT = this.sim.time + 0.2;      // 5 Hz
        const mates = this.sim.aircraft.filter((a) => a.active && a.faction === o.faction && a !== o && !(a as any).swUnit && a.pos.distanceTo(o.pos) < R && a.ai);
        const foes = this.targets(o).filter((t) => t.pos.distanceTo(o.pos) < R).sort((a, b) => a.pos.distanceTo(o.pos) - b.pos.distanceTo(o.pos) || a.id - b.id).slice(0, p.maxSharedTargets);
        shared = foes.length;
        // 分配目標：每架僚機一個不同的目標（避免集火）
        const taken = new Set<Aircraft>(); if (o.target) taken.add(o.target);
        for (const m of mates) {
          const t = foes.find((f) => !taken.has(f) && f.pos.distanceTo(m.pos) < m.weapons.lockRange() * 1.5) || null;
          if (t) { taken.add(t); m.target = t; }
        }
      },
      hud: () => `NEXUS LINK ${shared}  ${Math.max(0, dur - (this.sim.time - e.t0)).toFixed(0)}s`,
    });
    return e;
  }

  // ================================================================ 04 SERAPH 熾天使
  w_SERAPH(o: Aircraft, c: any) {
    const sp = SP('SERAPH'), p = P('SERAPH'), dur = sp.durationSec, S = this.S(o);
    const units: Aircraft[] = [];
    const head = (Math.atan2(c.dir.x, -c.dir.z) / DEG + 360) % 360;
    for (let i = 0; i < p.units; i++) {
      const side = (i % 2 ? 1 : -1) * (14 + Math.floor(i / 2) * 12);
      const right = _a.set(c.dir.z, 0, -c.dir.x).normalize();
      const pos = c.origin.clone().addScaledVector(c.dir, -25 - i * 4).addScaledVector(right, side).add(_b.set(0, -6 + (i % 3) * 4, 0));
      units.push(this.spawnUnit(o, pos, head, 'SERAPH ' + (i + 1), p.unitHP_S * S));
    }
    const modes = ['GUARD', 'ASSAULT', 'SCREEN'] as const;
    let held = 0, heldUsed = false;
    const reserved = new Set<Missile>();
    const guardShots: { a: THREE.Vector3; b: THREE.Vector3; t: number }[] = [];
    const e: any = this.eff(o, 'SERAPH', {
      update: (dt: number) => {
        if (this.sim.time - e.t0 > dur || !o.alive) { e.alive = false; return; }
        // 按住 0.45 秒切換模式（不耗彈）
        if (o.cmdFireHeld && o.weapons.current?.def.id === 'SERAPH') { held += dt; if (held >= p.modeHoldSec && !heldUsed) { heldUsed = true; e.mode = modes[(modes.indexOf(e.mode) + 1) % modes.length]; this.sim.emit({ type: 'noFire', reason: 'SERAPH ' + e.mode } as any); } }
        else { held = 0; heldUsed = false; }
        const live = units.filter((u) => u.alive);
        if (!live.length) { e.alive = false; return; }
        for (let i = 0; i < live.length; i++) {
          const u = live[i], ai = u.ai!;
          u.cmdFire = false; u.cmdGun = false;
          // 隊形點：玩家後上方的一個弧
          const a = (i / Math.max(1, live.length - 1) - 0.5) * 2.2;
          const form = _a.copy(o.pos).addScaledVector(o.state.fwd, -60 - 25 * Math.abs(a)).addScaledVector(o.state.right, a * 55).addScaledVector(o.state.up, 18).addScaledVector(o.vel, 0.6);
          let goal: THREE.Vector3 | null = form.clone();
          if (e.mode === 'GUARD') {
            // 攔截：離玩家 2,000 ft 內追友軍的敵彈，每枚只派一架
            let best: Missile | null = (u as any).swM && (u as any).swM.alive ? (u as any).swM : null;
            if (!best) {
              let bd = Infinity;
              for (const m of this.hostileMissiles(o)) {
                if (reserved.has(m) || !m.target || m.target.faction !== o.faction) continue;
                const d = m.pos.distanceTo(o.pos); if (d > sp.radiusFt * FT || d > bd) continue;
                bd = d; best = m;
              }
              if (best) { reserved.add(best); (u as any).swM = best; }
            }
            if (best) {
              goal = best.pos.clone().addScaledVector(best.dir, Math.min(60, best.pos.distanceTo(u.pos) * 0.15));
              // 第 44.31 版：原本要飛到敵彈 45 m 內才算攔截；無人機追不上飛彈，實測 54 發 0 次攔截。
              //   改成：敵彈進到這架 900 m 內、而且看得到，就射一道攔截光束把它打掉（照規格「完成一次攔截即消耗」：這架收回）
              if (best.pos.distanceTo(u.pos) < 900 && lineOfSight(u.pos.x, u.pos.y, u.pos.z, best.pos.x, best.pos.y, best.pos.z)) {
                best.alive = false; best.outcome = 'lost'; this.boom(best.pos, 0.6); guardShots.push({ a: u.pos.clone(), b: best.pos.clone(), t: this.sim.time }); this.snd('eml', u.pos); this.removeUnit(u, '攔截'); continue;
              }
            }
            ai.ram = null;
          } else if (e.mode === 'ASSAULT') {
            const t = (o.weapons.locks.find((l) => l.locked)?.target) || (o.target && o.target.active ? o.target : null);
            if (t && t.pos.distanceTo(u.pos) < sp.rangeFt * FT) {
              // 第 44.31 版（使用者回報「不會打人」）：原本要整架撞上去（35 m 內）才算攻擊；無人機比戰機慢，實測追 15 秒都追不到、0 命中。
              //   改成：朝目標飛，進到 1,500 m 內、目標在機鼻 50° 內，就射出一枚小型飛彈（傷害 0.35S，照規格「完成一次攻擊即消耗」：射完這架就收回）
              ai.ram = t; u.target = t; goal = null;
              _a.subVectors(t.pos, u.pos); const dd = _a.length();
              if (dd < 1500 && _a.dot(u.state.fwd) / dd > Math.cos(50 * DEG)) {
                const mm = this.missile(o, 'SERAPH', 0.35 * S, u.pos, _a.clone().normalize(), t, { speed: 900, accel: 400, burnTime: 5, turnRate: 40, seekerFov: 90, life: 8, lockCone: 50, fuseRadius: 12 });
                mm.pos.copy(u.pos).addScaledVector(_a, 6 / dd); mm.speed = Math.max(u.state.speed + 60, 300);
                this.removeUnit(u, '突擊'); continue;
              }
            } else ai.ram = null;
          } else ai.ram = null;
          ai.guard = goal;
        }
      },
      end: () => { for (const u of units) this.removeUnit(u); },
      press: () => true,      // 已部署：短按不再耗彈（模式由按住切換）
      draw: (dl: SWDrawList, time: number) => {
        for (const g of guardShots) { const a = 1 - (time - g.t) / 0.3; if (a <= 0) continue; if (dl.ribbon && dl.flip) { dl.ribbon(g.a, g.b, 1, 0x3f8fff, a, 0xffffff, 1.4); dl.flip(g.b, 22 * a + 8, 'orb', 0, 0xcfe6ff, a, 0, 1.8); } else dl.beam(g.a, g.b, 0.6, 0x9fd0ff, a, 0xffffff); }
        for (const u of units) if (u.alive) {
          const pulse = 0.75 + 0.25 * Math.sin(time * 7 + u.id);
          if (dl.flip) {      // 第 44.29 版：藍白色的機身光芒＋尾焰光點＋細長的光條
            dl.flip(u.pos, 40, 'bloom', 0, 0x2f7dff, 0.6 * pulse, 0, 1.2);
            dl.flip(u.pos, 13, 'orb', 0, 0x8fc8ff, 0.95 * pulse, 0, 1.4);
            dl.flip(_b.copy(u.pos).addScaledVector(u.state.fwd, -2.4), 6, 'orb', 0, 0xbfe4ff, 0.9, 0, 2.2);
            dl.flip(u.pos, 46, 'streak', 0, 0x5fb0ff, 0.3 * pulse, 0, 1.3);
          } else {
            dl.sprite(u.pos, 9, 0xbfe9ff, 0.75 * pulse, 'glow');
            dl.sprite(u.pos, 22, 0x5fb8ff, 0.35 * pulse, 'glow');
            dl.sprite(_b.copy(u.pos).addScaledVector(u.state.fwd, -2.2), 5, 0xeaf7ff, 0.9, 'spark');
          }
        }
      },
      hud: () => `SERAPH ${e.mode} ×${units.filter((u) => u.alive).length}  ${Math.max(0, dur - (this.sim.time - e.t0)).toFixed(0)}s（按住 ○ 切換）`,
    });
    e.mode = 'ASSAULT';      // 第 44.31 版（使用者指定）：預設攻擊模式（按住切換 SCREEN → GUARD）
    return e as Effect;
  }

  // ================================================================ 05 RAIN 星雨
  w_RAIN(o: Aircraft, c: any) {
    const sp = SP('RAIN'), p = P('RAIN'), S = this.S(o), R = sp.radiusFt * FT;
    const carrier = this.missile(o, 'RAIN', 0.4 * S, c.origin, c.dir, c.tgt, { fuseRadius: 6 });
    (carrier as any).swNoProx = true;
    const e = this.eff(o, 'RAIN', {
      update: () => {
        if (!carrier.alive) { e.alive = false; return; }      // 母彈提前失效：不分裂
        const tp = carrier.target ? carrier.target.pos : null;
        const near = tp ? carrier.pos.distanceTo(tp) < Math.min(R * 0.5, 2200) : false;
        if (!near && carrier.age < 4.5) return;
        // 分裂
        carrier.alive = false; carrier.outcome = 'miss';
        const foes = this.targets(o).filter((t) => t.pos.distanceTo(carrier.pos) < R).sort((a, b) => a.pos.distanceTo(carrier.pos) - b.pos.distanceTo(carrier.pos) || a.id - b.id);
        this.boom(carrier.pos, 0.5);
        // 第 44.27 版（次世代特效）：分裂瞬間：白熱閃光、Blender 體積火球（主火球＋四團較小、稍晚的火球）、鏡頭光條、衝擊波折射
        { const c0 = carrier.pos.clone(), rnd = c.rnd as () => number;
          const subs = Array.from({ length: 4 }, () => ({ off: randUnit(rnd, new THREE.Vector3()).multiplyScalar(60 + 50 * rnd()), d: 0.05 + 0.12 * rnd(), s: 0.45 + 0.25 * rnd(), r: rnd() * 6.28 }));
          const fx = this.eff(o, 'RAIN_FX', {
            update: () => { if (this.sim.time - fx.t0 > 2.4) fx.alive = false; },
            draw: (dl, time) => {
              const age = time - fx.t0;
              if (!dl.flip) { dl.sprite(c0, 200 * (1 - age / 2.4), 0xffd8a8, 0.8 * (1 - age / 2.4), 'glow'); return; }
              const fl = clamp(1 - age / 0.28, 0, 1);
              if (fl > 0) { dl.flip(c0, 320 * (0.6 + 0.8 * (1 - fl)), 'bloom', 0, 0xfff1dc, fl, 0, 2.6); dl.flip(c0, 900, 'streak', 0, 0xffc890, fl * 0.8, 0, 2); }
              const hk = clamp(1 - age / 0.7, 0, 1);
              if (hk > 0) dl.flip(c0, 230 * (0.7 + 0.3 * hk), 'bloom', 0, 0xffc068, 0.8 * hk, 0, 1.8);      // 火球裡面的白熱核心（先亮後退）
              if (age < 0.5) dl.sprite(c0, 80 + age * 1500, 0xfff2e0, 0.55 * (1 - age / 0.5), 'ring', fx.seed);      // 衝擊波的亮環
              const k = age / 2.1;
              if (k < 1) dl.flip(c0, 150 + 120 * Math.sqrt(k), 'fire', k, 0xffffff, 1, fx.seed * 0.001, 1.5);
              for (const q of subs) { const kk = (age - q.d) / 1.7; if (kk > 0 && kk < 1) dl.flip(_a.copy(c0).add(q.off), (150 + 120 * Math.sqrt(kk)) * q.s, 'fire', kk, 0xffffff, 1, q.r, 1.4); }
              // 第 44.28 版（使用者指定）：核心加一顆黃白色光球（畫在火球上面；先亮後縮）
              const ok = clamp(1 - age / 0.9, 0, 1);
              if (ok > 0) dl.flip(c0, 150 * (0.55 + 0.45 * ok), 'orb', 0, 0xfff1b8, Math.min(1, ok * 1.4), 0, 2.2);
              if (dl.wave && age < 0.8) dl.wave(c0, 30 + age * 1300, (1 - age / 0.8) * 0.85);
              if (age < 0.6) dl.light(c0, 0xffb070, 6e7 * (1 - age / 0.6), 2400);
            },
          });
          (fx as any).pos = c0; this.effects.push(fx); }
        if (!foes.length && !p.allowUnguidedDeploy) { e.alive = false; return; }
        const cnt = new Map<Aircraft, number>();
        for (let i = 0; i < p.submunitions; i++) {
          let t: Aircraft | null = null;
          if (foes.length === 1) t = foes[0];
          else if (foes.length) { t = foes[i % foes.length]; if ((cnt.get(t) || 0) >= p.maxPerTargetIfMultiple) t = foes.find((f) => (cnt.get(f) || 0) < p.maxPerTargetIfMultiple) || null; }
          if (t) cnt.set(t, (cnt.get(t) || 0) + 1);
          const a = (i / p.submunitions) * Math.PI * 2;
          // 第 44.31 版：子彈原本一律往四周散開（偏 30° 左右，有的朝下），目標在側面或後方的一出去就超出尋標器視野、或直接撞海。
          //   改成：先朝自己分到的目標方向（加一點散開，畫面上還是一朵花），尋標視野放寬到 110°、轉向 40°/s
          const base = t ? _b.subVectors(t.pos, carrier.pos).normalize() : carrier.dir;
          const d = base.clone().add(_a.set(Math.cos(a), Math.sin(a) * 0.6, Math.sin(a)).multiplyScalar(0.22)).normalize();
          if (d.y < -0.35 && carrier.pos.y - Math.max(0, terrainHeight(carrier.pos.x, carrier.pos.z)) < 600) { d.y = -0.35; d.normalize(); }
          const ch = this.missile(o, 'RAIN', 0.4 * S, carrier.pos, d, t, { life: p.childLifetimeSec, burnTime: 4, speed: 900, accel: 380, turnRate: 40, seekerFov: 110 });
          ch.speed = carrier.speed;
        }
        e.alive = false;
      },
    });
    return e;
  }

  // ================================================================ 06 REAPER 死神
  w_REAPER(o: Aircraft, c: any) {
    const sp = SP('REAPER'), p = P('REAPER'), S = this.S(o), R = sp.radiusFt * FT;
    if (this.active('REAPER', o).length >= p.maxActive) return null;      // 第三枚拒絕發射（不耗彈）
    const center = this.deployPoint(c, sp.rangeFt * FT, 2500);
    const m = this.missile(o, 'REAPER', 1.2 * S, c.origin, c.dir, null, {});
    const lure = { pos: new THREE.Vector3(), alive: true };
    m.decoy = lure as any;
    let attempts = 0, attackT: Aircraft | null = null, waitUntil = this.sim.time + 1.5, prevD = Infinity, minD = Infinity, attackAt = 0, ang = c.rnd() * Math.PI * 2;
    const e = this.eff(o, 'REAPER', {
      update: (dt) => {
        if (!m.alive) { e.alive = false; return; }
        if (this.sim.time - e.t0 > sp.durationSec) { m.alive = false; m.outcome = 'miss'; this.boom(m.pos, 0.4); e.alive = false; return; }
        if (attackT) {
          if (!attackT.active || !m.target) { attackT = null; m.target = null; attempts++; waitUntil = this.sim.time + p.retryDelaySec; }
          else {
            const d = m.pos.distanceTo(attackT.pos);
            // 第 44.31 版：原本「距離一變大就算失手」——剛開始攻擊時飛彈還在繞圈、正背對目標，距離一定先變大，0.1 秒就判定失手（實測 9 次攻擊 0 命中）。
            //   改成：真的接近過（最近 < 250 m）又拉開 150 m 以上才算擦過去；或攻擊超過 8 秒還沒打到
            minD = Math.min(minD, d);
            if ((minD < 250 && d > minD + 150) || this.sim.time - attackAt > 8) { attempts++; attackT = null; m.target = null; waitUntil = this.sim.time + p.retryDelaySec; }      // 擦過去：這次失手
            prevD = d;
          }
          if (!attackT && attempts >= p.maxAttempts) { m.alive = false; m.outcome = 'miss'; this.boom(m.pos, 0.5); e.alive = false; return; }
        }
        if (!attackT) {
          // 巡弋：在空域中心周圍繞圈（引導點一直在前方 800 m 的圓上）
          ang += dt * (m.speed / Math.max(400, R * 0.35));
          lure.pos.set(center.x + Math.cos(ang) * R * 0.35, center.y, center.z + Math.sin(ang) * R * 0.35);
          if (lure.pos.distanceTo(m.pos) < 300) ang += 0.6;
          m.decoy = lure as any; m.target = null;
          if (this.sim.time >= waitUntil) {
            const t = this.targets(o).filter((x) => x.pos.distanceTo(center) < R).sort((a, b) => a.pos.distanceTo(m.pos) - b.pos.distanceTo(m.pos) || a.id - b.id)[0];
            if (t) { attackT = t; m.decoy = null; m.target = t; m.guided = true; m.firstTarget = t; prevD = Infinity; minD = Infinity; attackAt = this.sim.time; }
          }
        }
      },
      draw: (dl) => {
        if (!dl.flip) { if (!attackT) dl.sprite(m.pos, 10, 0xe8f0ff, 0.5, 'glow'); else dl.sprite(m.pos, 16, 0xffe0c0, 0.8, 'glow'); return; }
        if (!attackT) { dl.flip(m.pos, 7, 'orb', 0, 0xeef4ff, 0.6, 0, 1.4); dl.flip(m.pos, 24, 'bloom', 0, 0xbfd0ff, 0.25, 0, 1); }      // 第 44.29 版：巡弋時淡白
        else { dl.flip(m.pos, 12, 'orb', 0, 0xffe6c0, 1, 0, 2.2); dl.flip(m.pos, 50, 'bloom', 0, 0xff9a4a, 0.45, 0, 1.4); dl.flip(m.pos, 90, 'streak', 0, 0xffb070, 0.4, 0, 1.4); }      // 攻擊時尾焰加亮
      },
      hud: () => `REAPER ${attackT ? 'ATTACK' : 'LOITER'} ${attempts}/${p.maxAttempts}`,
    });
    (e as any).at = center;      // 第 44.29 版：特效瀏覽器用（作用位置）
    return e;
  }

  // ================================================================ 07 HALO 聖環
  w_HALO(o: Aircraft, c: any) {
    const sp = SP('HALO'), p = P('HALO'), S = this.S(o), Rmax = sp.radiusFt * FT, v = p.waveSpeedFtPerSec * FT;
    const center = c.origin.clone(); let r = 0, killed = 0; const hit = new Set<Aircraft>();
    this.snd('eml', center);
    const e = this.eff(o, 'HALO', {
      update: (dt) => {
        const r0 = r; r = Math.min(Rmax, r + v * dt);
        for (const m of this.hostileMissiles(o)) {
          if (killed >= p.maxMissiles) break;
          const d = m.pos.distanceTo(center), d0 = m.prev.distanceTo(center);
          if (d <= r || (d0 > r0 && d < r0) || Math.min(d, d0) <= r) { m.alive = false; m.outcome = 'lost'; killed++; this.boom(m.pos, 0.5); }
        }
        for (const a of this.foes(o)) {
          if (hit.has(a)) continue;
          if (a.pos.distanceTo(center) - a.radius * 0.5 <= r) {
            hit.add(a); this.dmg(a, 0.15 * S, o, 'HALO');
            if (!(a as any).bossPart && !(a as any).ground) this.addStatus(a, { key: 'stagger', until: this.sim.time + p.staggerSec, yaw: (c.rnd() - 0.5) * 1.2, jam: true });
          }
        }
        if (r >= Rmax) e.alive = false;
      },
      draw: (dl, time) => {
        const k = r / Rmax, a = (1 - k) * 0.9 + 0.1;
        dl.sprite(center, r * 2.05, 0xbff6ff, a * 0.85, 'ring', time);
        dl.sprite(center, r * 1.6, 0x7fdcff, a * 0.25, 'ring', -time);
        if (k < 0.15) dl.light(center, 0x9fe8ff, 4e6 * (1 - k / 0.15), 0);
        // 第 44.29 版：環上的折射（空氣被推開）、發動瞬間的白光
        if (dl.wave) dl.wave(center, r, 0.55 * a);
        if (dl.flip && k < 0.25) { const q = 1 - k / 0.25; dl.flip(center, 60 + 200 * k, 'orb', 0, 0xe8fbff, q, 0, 2); dl.flip(center, 420, 'streak', 0, 0x8fe6ff, 0.5 * q, 0, 1.5); }
      },
    });
    (e as any).at = center;      // 第 44.29 版：特效瀏覽器用（作用位置）
    return e;
  }

  // ================================================================ 08 FROST 霜鎖
  w_FROST(o: Aircraft, c: any) {
    const p = P('FROST'), S = this.S(o), dur = SP('FROST').durationSec;
    const m = this.missile(o, 'FROST', 0.25 * S, c.origin, c.dir, c.tgt);
    let victim: Aircraft | null = null, until = 0;
    const e = this.eff(o, 'FROST', {
      update: () => {
        if (!victim) {
          if (m.alive) return;
          const v = (m as any).hitAc as Aircraft | undefined;
          if (m.outcome !== 'hit' || !v || !v.active) { e.alive = false; return; }
          victim = v; until = this.sim.time + dur; (e as any).at = v.pos;
          const boss = !!(v as any).bossPart || v.boss;
          const k = boss ? p.bossStatusScale : 1;
          if (!(v as any).bossPart) this.addStatus(v, { key: 'frost', until, thrust: 1 - (1 - p.thrustMultiplier) * k, turn: 1 - (1 - p.turnMultiplier) * k, noAB: p.disableAfterburner && !boss, noHighG: p.disableHighG && !boss });
        }
        if (this.sim.time > until || !victim.active) e.alive = false;
      },
      draw: (dl, time) => {
        if (!victim || !victim.active) return;
        dl.sprite(victim.pos, victim.radius * 2.6, 0x8fd8ff, 0.22 + 0.1 * Math.sin(time * 20), 'glow');
        if (!dl.ribbon) { for (let i = 0; i < 3; i++) { const ph = time * 11 + i * 2.1; dl.sprite(_a.copy(victim.pos).add(_b.set(Math.sin(ph) * 6, Math.cos(ph * 1.3) * 3, Math.cos(ph) * 6)), 7, 0xcff4ff, 0.8, 'spark'); } return; }
        // 第 44.29 版：藍白電弧在機身周圍跳動（每 1/30 秒換一次形狀）
        const sd = Math.floor(time * 30), R0 = victim.radius * 1.3;
        for (let i = 0; i < 4; i++) {
          const ph = sd * 0.37 + i * 1.7;
          _a.copy(victim.pos).add(_c.set(Math.sin(ph * 2.1), Math.cos(ph * 1.3) * 0.5, Math.cos(ph * 1.7)).multiplyScalar(R0));
          _b.copy(victim.pos).add(_d.set(Math.sin(ph * 1.1 + 2), Math.sin(ph * 2.7) * 0.5, Math.cos(ph * 0.9 + 1)).multiplyScalar(R0));
          arc(dl, jag(_a, _b, 6, 0.25, sd + i * 13), 0.9, 0x1f6fff, 1, 0xe4f6ff);
        }
        if (dl.flip) { dl.flip(victim.pos, victim.radius * 3.2, 'plasma', time * 22, 0x2f86ff, 0.6, time, 1.2); dl.flip(victim.pos, victim.radius * 1.4, 'orb', 0, 0xbfe6ff, 0.5 + 0.2 * Math.sin(time * 17), 0, 1.4); }
      },
    });
    return e;
  }

  // ================================================================ 09 RIPPER 裂空
  w_RIPPER(o: Aircraft, c: any) {
    const sp = SP('RIPPER'), p = P('RIPPER'), S = this.S(o);
    if (this.active('RIPPER', o).length >= p.maxActiveTrails) return null;
    const m = this.missile(o, 'RIPPER', 0.5 * S, c.origin, c.dir, c.tgt);
    const pts: { p: THREE.Vector3; t: number }[] = [{ p: m.pos.clone(), t: this.sim.time }];
    const R = p.trailRadiusFt * FT, spacing = p.trailSampleSpacingFt * FT, life = p.trailLifetimeSec;
    const acc = new Map<Aircraft, number>(); let flushT = 0;
    const e = this.eff(o, 'RIPPER', {
      update: (dt) => {
        const t = this.sim.time;
        if (m.alive && m.pos.distanceTo(pts[pts.length - 1].p) >= spacing) pts.push({ p: m.pos.clone(), t });
        while (pts.length && t - pts[0].t > life) pts.shift();
        if (!pts.length || (pts.length < 2 && !m.alive)) { e.alive = false; return; }
        // 敵機碰到粒子帶：依接觸時間受傷（同一條帶子對同一架只算一次，不因分段重疊重複）
        for (const a of this.foes(o)) {
          const rr = R + a.radius * 0.5; let inside = false;
          for (let i = 1; i < pts.length && !inside; i++) if (segDist2(a.pos, pts[i - 1].p, pts[i].p) < rr * rr) inside = true;
          if (!inside) continue;
          acc.set(a, (acc.get(a) || 0) + 0.45 * S * dt);
          if (!(a as any).bossPart) this.addStatus(a, { key: 'ripjam', until: t + p.jamSec, jam: true, yaw: 0.25 * Math.sin(t * 9) });
        }
        flushT += dt; if (flushT >= 0.2) { flushT = 0; for (const [a, v] of acc) this.dmg(a, v, o, 'RIPPER'); acc.clear(); }
      },
      draw: (dl, time) => {
        if (pts.length < 2) return;
        const L: THREE.Vector3[] = pts.map((x) => x.p);
        const fade = clamp((life - (time - pts[0].t)) / 2, 0, 1);
        if (dl.ribbon && dl.flip) {      // 第 44.29 版：淡紫的能量絲帶（沿著流動）＋沿線跑的電弧脈衝
          const al = 0.55 * fade + 0.25;
          for (let i = 0; i < L.length - 1; i++) dl.ribbon(L[i], L[i + 1], 2.2, 0x9a6bff, al, 0xeadcff, 1.5, false);
          for (let i = 0; i < pts.length; i += 3) { const k = (Math.sin(time * 13 + i) + 1) * 0.5; if (k > 0.7) { const q = (k - 0.7) * 3.3; dl.flip(pts[i].p, 14, 'orb', 0, 0xf0e4ff, q, 0, 2); dl.flip(pts[i].p, 70, 'streak', 0, 0xb48cff, q * 0.5, 0, 1.4); } }
        } else {
          dl.line(L, 0xc89bff, 0.55 * fade + 0.25, 2);
          for (let i = 0; i < pts.length; i += 3) { const k = (Math.sin(time * 13 + i) + 1) * 0.5; if (k > 0.7) dl.sprite(pts[i].p, 22, 0xe4c8ff, (k - 0.7) * 2.5, 'spark'); }
        }
      },
    });
    return e;
  }

  // ================================================================ 10 PHANTOM 幻刃
  w_PHANTOM(o: Aircraft, c: any) {
    const p = P('PHANTOM'), S = this.S(o);
    const m = this.missile(o, 'PHANTOM', 1.15 * S, c.origin, c.dir, c.tgt);
    const reveal = p.revealDistanceFt * FT;
    (m as any).swStealth = true;
    let revealed = false;
    const e = this.eff(o, 'PHANTOM', {
      update: () => {
        if (!m.alive) { e.alive = false; return; }
        const t = m.target;
        if (!revealed && t) {
          const d = m.pos.distanceTo(t.pos), eta = d / Math.max(150, m.speed);
          if (d < reveal || eta < p.minWarningSec * 1.5) { revealed = true; (m as any).swStealth = false; m.def = { ...m.def, speed: m.def.speed * p.terminalSpeedMultiplier }; m.speed *= p.terminalSpeedMultiplier; }
        }
      },
      draw: (dl, time) => {
        if (!m.alive) return;
        if (!dl.flip) { if (!revealed) dl.sprite(m.pos, 6, 0xd8d0ff, 0.25, 'glow'); else dl.sprite(m.pos, 12, 0xcab8ff, 0.7, 'glow'); return; }
        if (!revealed) { if (dl.wave) dl.wave(m.pos, 14, 0.5); dl.flip(m.pos, 5, 'orb', 0, 0xd8d0ff, 0.35, 0, 1.2); }      // 第 44.29 版：前段只有微弱的折射
        else { dl.flip(m.pos, 11, 'orb', 0, 0xf0e8ff, 1, 0, 2.2); dl.flip(m.pos, 40, 'bloom', 0, 0x9c7cff, 0.5, 0, 1.4); dl.flip(m.pos, 80, 'streak', 0, 0xc6b0ff, 0.45 + 0.15 * Math.sin(time * 40), 0, 1.5); }      // 末段亮起銀紫
      },
    });
    return e;
  }

  // ================================================================ 11 BASTION 壁壘
  w_BASTION(o: Aircraft, c: any) {
    const sp = SP('BASTION'), p = P('BASTION'), R = sp.radiusFt * FT;
    if (this.active('BASTION', o).length >= p.maxActive) return null;
    const pos = c.origin.clone().addScaledVector(c.dir, Math.min(sp.rangeFt * FT, 600));
    pos.y = Math.max(pos.y, Math.max(0, terrainHeight(pos.x, pos.z)) + 80);
    let left = p.intercepts, cool = 0; const shots: { a: THREE.Vector3; b: THREE.Vector3; t: number }[] = [];
    const e = this.eff(o, 'BASTION', {
      update: (dt) => {
        if (this.sim.time - e.t0 > sp.durationSec || left <= 0) { e.alive = false; return; }
        cool -= dt; if (cool > 0) return;
        let best: Missile | null = null, bd = Infinity;
        for (const m of this.hostileMissiles(o)) {
          if ((m as any).swIntercepted || !m.target || m.target.faction !== o.faction) continue;
          const d = m.pos.distanceTo(pos); if (d < R && d < bd) { bd = d; best = m; }
        }
        if (best) { (best as any).swIntercepted = true; best.alive = false; best.outcome = 'lost'; this.boom(best.pos, 0.5); shots.push({ a: pos.clone(), b: best.pos.clone(), t: this.sim.time }); this.snd('eml', pos); left--; cool = p.interceptCooldownSec; }
      },
      draw: (dl, time) => {
        dl.sprite(pos, 40, 0x6fd0ff, 0.25 + 0.1 * Math.sin(time * 4), 'hex', time * 0.3);
        dl.sprite(pos, R * 2, 0x5fd8ff, 0.05, 'ring', time * 0.1);
        if (dl.flip && dl.ribbon) {      // 第 44.29 版：平台核心光球、攔截光束（白芯青邊）與命中點的閃光
          dl.flip(pos, 34, 'plasma', time * 16, 0x2fa8ff, 0.6, time * 0.5, 1.1); dl.flip(pos, 16, 'orb', 0, 0x7fe0ff, 0.95, 0, 1.3); dl.flip(pos, 60, 'bloom', 0, 0x2fb0ff, 0.35, 0, 1.2);      // 白天背後是白雲時，白色光球看不到：改成青色＋電漿外層
          for (const s of shots) { const a = 1 - (time - s.t) / 0.25; if (a <= 0) continue; dl.ribbon(s.a, s.b, 1.1, 0x4fd8ff, a, 0xffffff, 1.2); dl.flip(s.b, 30 * a + 10, 'orb', 0, 0xeaffff, a, 0, 2); dl.flip(s.a, 20, 'bloom', 0, 0x9ff2ff, a, 0, 1.6); }
        } else {
          dl.sprite(pos, 14, 0xbfeeff, 0.9, 'glow');
          for (const s of shots) { const a = 1 - (time - s.t) / 0.25; if (a > 0) dl.beam(s.a, s.b, 0.8, 0x9ff2ff, a, 0xffffff); }
        }
      },
      hud: () => `BASTION ${left}/${p.intercepts}  ${Math.max(0, sp.durationSec - (this.sim.time - e.t0)).toFixed(0)}s`,
    });
    (e as any).at = pos;      // 第 44.29 版：特效瀏覽器用（作用位置）
    return e;
  }

  // ================================================================ 12 DOMINO 連星
  w_DOMINO(o: Aircraft, c: any) {
    const sp = SP('DOMINO'), p = P('DOMINO'), S = this.S(o), range = sp.rangeFt * FT, hop = p.hopRadiusFt * FT;
    let first: Aircraft | null = c.tgt && c.tgt.active && c.tgt.pos.distanceTo(c.origin) < range ? c.tgt : null;
    if (!first) {
      let bs = Infinity;
      for (const t of this.targets(o)) { _a.subVectors(t.pos, c.origin); const d = _a.length(); if (d > range) continue; const ang = Math.acos(clamp(_a.dot(c.dir) / d, -1, 1)); if (ang > 30 * DEG) continue; const s = ang * 5000 + d; if (s < bs) { bs = s; first = t; } }
    }
    if (!first) return null;      // 沒有目標：不耗彈
    const chain: { a: THREE.Vector3; b: THREE.Vector3; t: number }[] = [];
    const hitIds = new Set<Aircraft>(); let cur: Aircraft = first, from = c.origin.clone().addScaledVector(c.dir, 25), k = 0, nextT = this.sim.time;      // 第 44.30 版：第一段從機鼻前方 25 公尺開始（從鏡頭旁邊開始的話，光帶的外圈在畫面上變成一大片白色楔形）
    const e = this.eff(o, 'DOMINO', {
      update: () => {
        if (this.sim.time < nextT) return;
        if (!cur || !cur.active || k >= p.maxTargets) { e.alive = this.sim.time - e.t0 < 0.6; return; }
        hitIds.add(cur);
        chain.push({ a: from.clone(), b: cur.pos.clone(), t: this.sim.time }); this.snd('eml', cur.pos);
        this.dmg(cur, S * Math.pow(p.damageDecay, k), o, 'DOMINO');
        if (!(cur as any).bossPart) this.addStatus(cur, { key: 'domjam', until: this.sim.time + p.jamSec, jam: true });
        from = cur.pos.clone(); k++;
        let nx: Aircraft | null = null, bd = hop;
        for (const t of this.foes(o)) { if (hitIds.has(t)) continue; const d = t.pos.distanceTo(from); if (d < bd) { bd = d; nx = t; } }
        if (!nx) { k = p.maxTargets; }
        cur = nx as Aircraft; nextT = this.sim.time + p.hopIntervalSec;
      },
      draw: (dl, time) => {
        for (const s of chain) {
          const a = 1 - (time - s.t) / 0.35; if (a <= 0) continue;
          const pts: THREE.Vector3[] = []; const n = 7;
          for (let i = 0; i <= n; i++) { const q = s.a.clone().lerp(s.b, i / n); if (i > 0 && i < n) q.add(_a.set(Math.sin(time * 90 + i * 7), Math.cos(time * 77 + i * 3), Math.sin(time * 61 + i)).multiplyScalar(s.a.distanceTo(s.b) * 0.035)); pts.push(q); }
          if (dl.flip && dl.ribbon) {      // 第 44.29 版：藍白折線放電（白芯光柱）、節點的白熱閃光與光條、照亮周圍的雲
            arc(dl, jag(s.a, s.b, 9, 0.06, Math.floor(time * 30) + s.t * 100), 2.5 + 3 * a, 0x2f6cff, a, 0xeef4ff);
            dl.flip(s.b, 26 * (0.5 + 0.5 * a), 'orb', 0, 0xdfeaff, a, 0, 2); dl.flip(s.b, 200, 'streak', 0, 0x6f9fff, 0.45 * a, 0, 1.4); dl.flip(s.b, 120, 'bloom', 0, 0x2f6fff, 0.3 * a, 0, 1);
            dl.light(s.b, 0x9fd0ff, 1.5e6 * a, 0);      // 太強會把玩家機身照成一片灰白
          } else { dl.line(pts, 0xbfe2ff, a, 3); dl.sprite(s.b, 35, 0xdff0ff, a, 'glow'); dl.light(s.b, 0x9fd0ff, 2e6 * a, 0); }
        }
      },
    });
    return e;
  }

  // ================================================================ 13 OVERCLOCK 極限解放
  w_OVERCLOCK(o: Aircraft) {
    const p = P('OVERCLOCK'), dur = SP('OVERCLOCK').durationSec;
    const t = this.sim.time;
    this.addStatus(o, { key: 'overclock', until: t + dur, thrust: p.thrustMultiplier, turn: p.turnMultiplier, highG: p.highGMultiplier, gunRate: p.gunRateMultiplier, reload: 1 / p.missileReloadMultiplier });
    const e = this.eff(o, 'OVERCLOCK', {
      update: () => {
        const el = this.sim.time - e.t0;
        if (el > dur && !(e as any).hot) { (e as any).hot = true; this.addStatus(o, { key: 'overheat', until: e.t0 + dur + p.recoverySec, noAB: true, noHighG: true }); }
        if (el > dur + p.recoverySec || !o.alive) e.alive = false;
      },
      end: () => { this.removeStatus(o, 'overclock'); this.removeStatus(o, 'overheat'); },
      draw: (dl, time) => {
        const el = time - e.t0; if (el >= dur) return;
        _a.copy(o.pos).addScaledVector(o.state.fwd, -o.radius * 0.8);
        if (!dl.flip) { dl.sprite(_a, o.radius * 1.6, 0xffb46a, 0.25 + 0.15 * Math.sin(time * 30), 'glow'); return; }
        const fl = 0.8 + 0.2 * Math.sin(time * 30);      // 第 44.29 版：後燃器更亮（白熱核心＋橘色光暈＋光條）、噴口後方的熱擾動
        dl.flip(_a, o.radius * 0.42, 'orb', 0, 0xffc080, 0.85 * fl, 0, 1.6);      // 鏡頭就在機尾後面：光球太大會把整架飛機洗白
        dl.flip(_a, o.radius * 1.6, 'bloom', 0, 0xff7a2a, 0.3 * fl, 0, 1.2);
        dl.flip(_a, o.radius * 4, 'streak', 0, 0xff9050, 0.3 * fl, 0, 1.2);
        if (dl.heat) dl.heat(_a, _b.copy(_a).addScaledVector(o.state.fwd, -60), o.radius * 0.6, 0.8);
      },
      hud: () => { const el = this.sim.time - e.t0; return el < dur ? `OVERCLOCK ${(dur - el).toFixed(1)}s` : `OVERHEAT ${(dur + p.recoverySec - el).toFixed(1)}s（禁止後燃器、High-G）`; },
    });
    return e;
  }

  // ================================================================ 14 PARADOX 悖論
  w_PARADOX(o: Aircraft, c: any) {
    const sp = SP('PARADOX'), p = P('PARADOX'), R = sp.radiusFt * FT;
    const list = this.hostileMissiles(o).filter((m) => m.pos.distanceTo(c.origin) < R).sort((a, b) => a.pos.distanceTo(c.origin) - b.pos.distanceTo(c.origin) || a.id - b.id).slice(0, p.maxSuspended);
    for (const m of list) (m as any).swSuspend = Math.max((m as any).swSuspend || 0, sp.durationSec);
    const center = c.origin.clone();
    const e = this.eff(o, 'PARADOX', {
      update: () => { if (this.sim.time - e.t0 > sp.durationSec) e.alive = false; },
      draw: (dl, time) => {
        const a = clamp(1 - (time - e.t0) / sp.durationSec, 0, 1);
        for (const m of list) if (m.alive) { dl.sprite(m.pos, 18, 0xc8a0ff, 0.5 * a + 0.2, 'hex', time); if (dl.flip) { dl.flip(m.pos, 8, 'orb', 0, 0xe6d6ff, 0.6, 0, 1.4); dl.flip(m.pos, 30, 'bloom', 0, 0x8a5cff, 0.35, 0, 1.2); } }      // 第 44.29 版：淡紫輪廓
        dl.sprite(center, R * 2, 0xb89cff, 0.06 * a, 'ring', time * 0.2);
        if (dl.flip) dl.flip(center, R * 1.6, 'disk', 0, 0x7a5cd8, 0.18 * a, time * 0.2, 1);
      },
      hud: () => `PARADOX ${list.filter((m) => m.alive).length}  ${Math.max(0, sp.durationSec - (this.sim.time - e.t0)).toFixed(1)}s`,
    });
    (e as any).at = center;      // 第 44.29 版：特效瀏覽器用（作用位置）
    return e;
  }

  // ================================================================ 15 VORTEX 渦獄
  w_VORTEX(o: Aircraft, c: any) {
    const sp = SP('VORTEX'), p = P('VORTEX'), S = this.S(o), R = sp.radiusFt * FT;
    const center = this.deployPoint(c, sp.rangeFt * FT, 2500);
    const acc = new Map<Aircraft, number>(); let flushT = 0;
    const e = this.eff(o, 'VORTEX', {
      update: (dt) => {
        const t = this.sim.time; if (t - e.t0 > sp.durationSec) { e.alive = false; return; }
        for (const a of this.sim.aircraft) {
          if (!a.active || (a as any).bossPart || (a as any).ground) continue;
          const d = a.pos.distanceTo(center); if (d > R) continue;
          const k = (1 - d / R) * (a.faction === o.faction ? p.friendlyMotionScale : 1);
          this.addStatus(a, { key: 'vortex', until: t + 0.15, yaw: 0.6 * k * Math.sign(Math.sin(t * 0.7 + a.id)) });
          if (a.faction !== o.faction) acc.set(a, (acc.get(a) || 0) + 0.15 * S * dt);
        }
        // 普通飛彈：繞著中心偏轉（最多 18°/s）
        for (const m of this.sim.missiles) {
          if (!m.alive) continue; const d = m.pos.distanceTo(center); if (d > R) continue;
          _q.setFromAxisAngle(UP, p.maxMissilePerturbDegPerSec * DEG * dt * (1 - d / R)); m.dir.applyQuaternion(_q);
        }
        flushT += dt; if (flushT >= 0.25) { flushT = 0; for (const [a, v] of acc) this.dmg(a, v, o, 'VORTEX'); acc.clear(); }
      },
      draw: (dl, time) => {
        const a = clamp(Math.min((time - e.t0) / 0.8, (sp.durationSec - (time - e.t0)) / 1.5), 0, 1);
        dl.sprite(center, R * 1.6, 0x5fd0ff, 0.12 * a, 'vortex', time * 0.9);
        dl.sprite(center, R * 1.0, 0x9fe6ff, 0.1 * a, 'vortex', -time * 1.4);
        if (dl.flip) { dl.flip(center, R * 1.5, 'disk', 0, 0x4fc8e8, 0.5 * a, time * 0.9, 1.1); dl.flip(center, R * 0.8, 'disk', 0, 0xa8f0ff, 0.4 * a, -time * 1.3, 1.3); }      // 第 44.29 版：螺旋氣流、中心的扭曲
        if (dl.wave) dl.wave(center, R * 0.35, 0.4 * a);
        for (let i = 0; i < 10; i++) { const ang = time * (0.8 + i * 0.05) + i * 0.63, rr = R * (0.15 + 0.08 * i); dl.sprite(_a.set(center.x + Math.cos(ang) * rr, center.y + Math.sin(time + i) * 60, center.z + Math.sin(ang) * rr), 60, 0xdff6ff, 0.12 * a, 'smoke', ang); }
      },
    });
    (e as any).at = center;      // 第 44.29 版：特效瀏覽器用（作用位置）
    return e;
  }

  // ================================================================ 16 AEGIS 神盾
  w_AEGIS(o: Aircraft) {
    const sp = SP('AEGIS'), p = P('AEGIS'), S = this.S(o), cap = p.capacityS * S;
    let energy = 0, converted = false; const hits: { t: number; p: THREE.Vector3 }[] = [];
    const convert = () => {
      if (converted) return; converted = true;
      if (energy >= p.minConvertS * S) { const k = clamp(energy / cap, 0, 1); this.addStatus(o, { key: 'aegisBuff', until: this.sim.time + p.buffDurationSec, thrust: 1 + p.maxThrustBonus * k, turn: 1 + p.maxTurnBonus * k }); (e as any).flash = this.sim.time; }
    };
    const e: any = this.eff(o, 'AEGIS', {
      update: () => { if (converted && this.sim.time - (e.flash || e.t0) > 0.5) { e.alive = false; return; } if (this.sim.time - e.t0 > sp.durationSec || !o.alive) { convert(); e.alive = false; } },
      press: () => { if (converted) return false; convert(); return true; },
      draw: (dl: SWDrawList, time: number) => {
        for (const h of hits) { const a = 1 - (time - h.t) / 0.35; if (a <= 0) continue; dl.sprite(h.p, o.radius * 2.2, 0x9ff0ff, a * 0.8, 'hex', time);
          if (dl.flip) { dl.flip(h.p, o.radius * (0.8 + 0.6 * (1 - a)), 'orb', 0, 0xdfffff, a, 0, 2); if (dl.wave && a > 0.4) dl.wave(h.p, o.radius * (1 + 2 * (1 - a)), a * 0.5); } }      // 第 44.29 版：命中點的白光與漣漪
        if (e.flash && time - e.flash < 0.4) { const q = 1 - (time - e.flash) / 0.4; dl.sprite(o.pos, o.radius * 4, 0xe0ffff, q, 'glow'); if (dl.flip) { dl.flip(o.pos, o.radius * 2.5, 'orb', 0, 0xeaffff, q, 0, 2.2); dl.flip(o.pos, o.radius * 12, 'streak', 0, 0x8ff0ff, q * 0.6, 0, 1.5); } }
      },
      hud: () => converted ? null : `AEGIS ${Math.round(energy / cap * 100)}%  ${Math.max(0, sp.durationSec - (this.sim.time - e.t0)).toFixed(1)}s（再按 ○ 轉換）`,
    });
    e.absorb = (amount: number) => {
      if (converted || energy >= cap) return amount;
      const take = Math.min(amount * p.absorbFraction, cap - energy);
      energy += take; hits.push({ t: this.sim.time, p: o.pos.clone().add(_a.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(o.radius)) });
      return amount - take;
    };
    return e as Effect;
  }

  // ================================================================ 17 ORBIT 巡星
  w_ORBIT(o: Aircraft, c: any) {
    const sp = SP('ORBIT'), p = P('ORBIT'), S = this.S(o), R = sp.radiusFt * FT;
    if (this.active('ORBIT', o).length >= p.maxActiveGroups) return null;
    const t0 = c.tgt; if (!t0 || !t0.active || t0.pos.distanceTo(c.origin) > sp.rangeFt * FT) return null;
    const units = Array.from({ length: p.units }, (_, i) => ({ ang: (i / p.units) * Math.PI * 2, tilt: (i % 2 ? 1 : -1) * 0.5, pos: c.origin.clone(), shot: -9, alive: true }));
    let lostAt = -1, nextPulse = this.sim.time + 0.3;
    const rOrbit = Math.min(R, Math.max(120, t0.radius * 8));
    const e = this.eff(o, 'ORBIT', {
      update: (dt) => {
        const t = this.sim.time;
        if (t - e.t0 > sp.durationSec) { e.alive = false; return; }
        if (!t0.active) { if (lostAt < 0) lostAt = t; if (t - lostAt > p.targetLossGraceSec) { e.alive = false; return; } }
        for (const u of units) {
          u.ang += dt * 1.6;
          _a.set(Math.cos(u.ang) * rOrbit, Math.sin(u.ang * 1.3) * rOrbit * 0.4 * u.tilt, Math.sin(u.ang) * rOrbit).add(t0.pos);
          u.pos.lerp(_a, Math.min(1, dt * 2.5));
        }
        if (t >= nextPulse && t0.active) {
          nextPulse = t + p.pulseIntervalSec;
          for (const u of units) if (u.alive && lineOfSight(u.pos.x, u.pos.y, u.pos.z, t0.pos.x, t0.pos.y, t0.pos.z)) { u.shot = t; this.dmg(t0, 0.10 * S * p.pulseIntervalSec, o, 'ORBIT'); }
        }
      },
      draw: (dl, time) => {
        for (const u of units) {
          const a = 1 - (time - u.shot) / 0.12;
          if (dl.flip && dl.ribbon) {      // 第 44.29 版：紫白光球單元、短促的紫白光束與命中閃光
            dl.flip(u.pos, 11, 'orb', 0, 0xc8a8ff, 0.95, 0, 1.5); dl.flip(u.pos, 36, 'bloom', 0, 0x7a4bff, 0.5, 0, 1.2);
            if (a > 0 && t0.active) { dl.ribbon(u.pos, t0.pos, 1.2, 0xa880ff, a, 0xffffff, 1.5); dl.flip(t0.pos, 16, 'orb', 0, 0xf4ecff, a, 0, 2); }
          } else { dl.sprite(u.pos, 7, 0xe6d6ff, 0.9, 'glow'); dl.sprite(u.pos, 18, 0xa78bff, 0.3, 'glow'); if (a > 0 && t0.active) dl.beam(u.pos, t0.pos, 0.5, 0xd8b8ff, a, 0xffffff); }
        }
      },
      hud: () => `ORBIT ×${units.length}  ${Math.max(0, sp.durationSec - (this.sim.time - e.t0)).toFixed(0)}s`,
    });
    return e;
  }

  // ================================================================ 18 SPECTER 背靈
  w_SPECTER(o: Aircraft, c: any) {
    const S = this.S(o);
    let t: Aircraft | null = null;
    if (c.free) {      // 空拍機：看的方向的反方向最近的目標
      let bd = Infinity; for (const x of this.targets(o)) { _a.subVectors(x.pos, c.origin); const d = _a.length(); if (d > SP('SPECTER').rangeFt * FT) continue; if (-_a.dot(c.dir) / d < Math.cos(80 * DEG)) continue; if (d < bd) { bd = d; t = x; } }
    } else if (this.rear.o === o && this.rear.p >= 1 && this.rear.target && this.rear.target.active) t = this.rear.target;
    if (!t) { if (o.isPlayer) this.sim.emit({ type: 'noFire', reason: 'NO REAR LOCK' } as any); return null; }
    const back = c.dir.clone().multiplyScalar(-1);
    const m = this.missile(o, 'SPECTER', S, c.origin.clone().addScaledVector(c.dir, -6), back, t);
    m.speed = Math.max(120, 300 - o.state.speed * 0.3);
    this.rear.p = 0;
    return true;
  }

  // ================================================================ 19 SIREN 海妖
  w_SIREN(o: Aircraft, c: any) {
    const sp = SP('SIREN'), p = P('SIREN'), S = this.S(o), R = sp.radiusFt * FT;
    if (this.active('SIREN', o).length >= p.maxActive) return null;
    const pos = c.origin.clone().addScaledVector(c.dir, Math.min(sp.rangeFt * FT, 1500)); pos.y = Math.max(pos.y, Math.max(0, terrainHeight(pos.x, pos.z)) + 200);
    const head = (Math.atan2(c.dir.x, -c.dir.z) / DEG + 360) % 360;
    const b = this.spawnUnit(o, pos, head, 'SIREN', p.beaconHP_S * S);
    const anchor = pos.clone(); let nextT = 0; const pulled = new Set<Aircraft>();
    const e = this.eff(o, 'SIREN', {
      update: () => {
        const t = this.sim.time;
        if (t - e.t0 > sp.durationSec || !b.alive) { e.alive = false; return; }
        b.ai!.guard = anchor; b.cmdFire = false; b.cmdGun = false; b.ai!.ram = null;
        if (t < nextT) return; nextT = t + 1;
        let n = 0;
        for (const a of this.sim.aircraft) {
          if (n >= p.maxInfluencedEnemies) break;
          if (!a.active || a.faction === o.faction || !a.ai || (a as any).ground || (a as any).bossPart || a.boss) continue;
          if (a.pos.distanceTo(b.pos) > R) continue;
          if (a.ace && Math.random() > p.aceInfluenceScale && !pulled.has(a)) continue;
          pulled.add(a); a.target = b; n++;
        }
      },
      end: () => { for (const a of pulled) if (a.target === b) a.target = null; this.removeUnit(b); },
      draw: (dl, time) => {
        if (!b.alive) return; const k = 0.6 + 0.4 * Math.sin(time * 5);
        dl.sprite(b.pos, 46, 0x6fe8ff, 0.3 * (1 - k) + 0.1, 'ring', time);
        if (dl.flip) { dl.flip(b.pos, 16, 'orb', 0, 0xffb860, Math.max(0.5, k), 0, 1.6); dl.flip(b.pos, 50, 'bloom', 0, 0xff8a30, 0.45 * k, 0, 1.3); dl.flip(b.pos, 100, 'streak', 0, 0xffb060, 0.35 * k, 0, 1.3);      // 第 44.29 版：橙青脈動信標
          const pk = (time * 0.8) % 1; dl.sprite(b.pos, 30 + pk * 220, 0x6fe8ff, 0.4 * (1 - pk), 'ring', time); }
        else dl.sprite(b.pos, 16, 0xffb060, 0.8 * k, 'glow');
      },
      hud: () => `SIREN ${b.alive ? Math.round(b.hp) : 0}HP  ${Math.max(0, sp.durationSec - (this.sim.time - e.t0)).toFixed(0)}s`,
    });
    (e as any).at = pos;      // 第 44.29 版：特效瀏覽器用（作用位置）
    return e;
  }

  // ================================================================ 20 TEMPEST 天怒
  w_TEMPEST(o: Aircraft, c: any) {
    const sp = SP('TEMPEST'), p = P('TEMPEST'), S = this.S(o), R = sp.radiusFt * FT;
    const center = this.deployPoint(c, sp.rangeFt * FT, 3000);
    const rnd = c.rnd as () => number;
    let next = this.sim.time + 1; const bolts: { pts: THREE.Vector3[]; t: number; p: THREE.Vector3 }[] = [];
    const e: any = this.eff(o, 'TEMPEST', {
      update: () => {
        const t = this.sim.time; if (t - e.t0 > sp.durationSec) { e.alive = false; return; }
        if (t < next) return;
        next = t + p.lightningIntervalSec[0] + rnd() * (p.lightningIntervalSec[1] - p.lightningIntervalSec[0]);
        // 放電：範圍內隨機挑一架（不分敵我），沒有就打在隨機一點
        const inside = this.sim.aircraft.filter((a) => a.active && !(a as any).ground && a.pos.distanceTo(center) < R);
        const tgt = inside.length ? inside[Math.floor(rnd() * inside.length)] : null;
        const hitP = tgt ? tgt.pos.clone().add(_a.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(120)) : center.clone().add(_a.set(rnd() - 0.5, (rnd() - 0.5) * 0.3, rnd() - 0.5).multiplyScalar(R * 1.6));
        const hr = p.lightningHitRadiusFt * FT;
        for (const a of this.sim.aircraft) if (a.active && a.pos.distanceTo(hitP) < hr + a.radius * 0.5 && (p.friendlyFire || a.faction !== o.faction)) this.dmg(a, 0.5 * S, o, 'TEMPEST');
        const top = hitP.clone().add(_a.set((rnd() - 0.5) * 400, 900 + rnd() * 500, (rnd() - 0.5) * 400));
        const pts: THREE.Vector3[] = []; const n = 10;
        for (let i = 0; i <= n; i++) { const q = top.clone().lerp(hitP, i / n); if (i > 0 && i < n) q.add(_a.set(rnd() - 0.5, (rnd() - 0.5) * 0.3, rnd() - 0.5).multiplyScalar(140)); pts.push(q); }
        bolts.push({ pts, t, p: hitP }); if (bolts.length > 6) bolts.shift();
        this.snd('explBig', hitP);
      },
      draw: (dl: SWDrawList, time: number) => {
        const a = clamp(Math.min((time - e.t0) / 2, (sp.durationSec - (time - e.t0)) / 2), 0, 1);
        e.bolts = bolts;
        for (let i = 0; i < 12; i++) { const ang = i * 0.52 + time * 0.03; _a.set(center.x + Math.cos(ang) * R * 0.6 * ((i % 3) / 3 + 0.4), center.y + 400 + (i % 4) * 90, center.z + Math.sin(ang) * R * 0.6 * ((i % 3) / 3 + 0.4));
          if (dl.flip) dl.flip(_a, R * 0.62, 'fire', 0.86 + 0.012 * i, 0x8e98ae, 0.9 * a, ang + time * 0.02, 0);      // 第 44.29 版：用火球序列尾段的濃煙（Blender 體積）當局部暗雲
          else dl.sprite(_a, R * 0.55, 0x303846, 0.38 * a, 'smoke', ang); }
        // 雲內的閃光（最近一道閃電剛打下時，整片暗雲裡面亮起來）
        if (dl.flip) { const lb = bolts[bolts.length - 1]; const k = lb ? 1 - (time - lb.t) / 0.35 : 0; if (k > 0) dl.flip(_a.set(center.x, center.y + 500, center.z), R * 1.4, 'bloom', 0, 0xaab8ff, 0.5 * k, 0, 1.2); }
        for (const b of bolts) { const k = 1 - (time - b.t) / 0.3; if (k <= 0) continue; dl.light(b.p, 0xbfd8ff, 3e7 * k, 0);
          if (dl.flip && dl.ribbon) {      // 第 44.29 版：閃電改成白芯光柱的折線（最亮的前 0.1 秒更粗）＋落點的白熱閃光、光條、雲內照亮
            const fl = k > 0.66 ? 1 : 0.55 + 0.45 * Math.sin(time * 90);
            arc(dl, b.pts, 6 + 10 * Math.max(0, k - 0.66) * 3, 0x9fb8ff, k * fl, 0xffffff);
            dl.flip(b.p, 140 * (0.6 + 0.4 * k), 'orb', 0, 0xf0f4ff, k, 0, 2.4); dl.flip(b.p, 600, 'streak', 0, 0xbfd0ff, 0.5 * k, 0, 1.4); dl.flip(b.p, 500, 'bloom', 0, 0x8fa8ff, 0.35 * k, 0, 1.2);
            if (b.pts.length) dl.flip(b.pts[0], 700, 'bloom', 0, 0xb8c8ff, 0.4 * k, 0, 1.2);
          } else { dl.line(b.pts, 0xe8f0ff, k, 3); dl.sprite(b.p, 120, 0xdfe8ff, k, 'glow'); } }
      },
      hud: () => `TEMPEST ${Math.max(0, sp.durationSec - (this.sim.time - e.t0)).toFixed(0)}s`,
    });
    e.inside = (p2: THREE.Vector3) => p2.distanceTo(center) < R;
    (e as any).at = center;      // 第 44.29 版：特效瀏覽器用（作用位置）
    return e as Effect;
  }

  // ================================================================ 21 SALVAGE 拾遺
  w_SALVAGE(o: Aircraft) {
    const sp = SP('SALVAGE'), p = P('SALVAGE');
    let pts = 0; const pref = SpecialWeapons.salvagePref; let flashT = -9;
    const e: any = this.eff(o, 'SALVAGE', {
      update: () => { if (this.sim.time - e.t0 > sp.durationSec || !o.alive) e.alive = false; },
      end: () => {
        if (!pts || !o.alive) return;
        const ws = o.weapons, std = ws.slotOf('std');
        if (pref === 'missile' && std) { const n = Math.floor(pts / p.costMissile); std.ammo = Math.min(std.maxAmmo, std.ammo + n); }
        else if (pref === 'gun') { const n = Math.floor(pts / p.costGunFraction05); ws.gunAmmo = Math.min(o.def.gunAmmo, ws.gunAmmo + Math.round(o.def.gunAmmo * 0.05 * n)); }
        else if (pref === 'repair') { const n = Math.floor(pts / p.costRepairFraction05); o.hp = Math.min(o.maxHp, o.hp + o.maxHp * 0.05 * n); }
        else if (pref === 'special') {
          const n = Math.min(p.specialAmmoCap, Math.floor(pts / p.costSpecialAmmo));
          const sl = ws.slots.find((s) => s.kind !== 'std' && s.def.id !== 'SALVAGE' && s.ammo < s.maxAmmo);
          if (sl && n > 0) sl.ammo = Math.min(sl.maxAmmo, sl.ammo + n);
        }
        if (o.isPlayer) this.sim.emit({ type: 'noFire', reason: `SALVAGE ${pts}P` } as any);
      },
      draw: (dl: SWDrawList, time: number) => {
        const a = 1 - (time - flashT) / 0.5; if (a <= 0) return;
        dl.sprite(o.pos, o.radius * 3, 0x8ff8e8, a * 0.6, 'glow');
        if (dl.flip) { dl.flip(o.pos, o.radius * 2, 'orb', 0, 0xd8fff4, a * 0.8, 0, 2); dl.flip(o.pos, o.radius * 10, 'streak', 0, 0x6ff0d0, a * 0.5, 0, 1.4); }      // 第 44.29 版：短青光
      },
      hud: () => `SALVAGE ${pts}/${p.maxPoints}P → ${({ missile: '飛彈', gun: '機砲', repair: '修復', special: '特殊兵裝' } as any)[pref]}  ${Math.max(0, sp.durationSec - (this.sim.time - e.t0)).toFixed(0)}s`,
    });
    e.gain = () => { pts = Math.min(p.maxPoints, pts + p.pointsPerKill); flashT = this.sim.time; };
    return e as Effect;
  }

  // ================================================================ 22 VECTOR 折翼瞬轉
  w_VECTOR(o: Aircraft, c: any) {
    const sp = SP('VECTOR'), p = P('VECTOR'), dur = sp.durationSec;
    if (c.free) return null;      // 空拍機沒有機體可以轉
    const s = o.state, inp = o.input;
    const sx = Math.abs(inp.roll) > 0.2 ? inp.roll : 0, sy = Math.abs(inp.pitch) > 0.2 ? inp.pitch : 0, mag = Math.min(1, Math.hypot(sx, sy));
    const boost = mag < 0.2;
    const ang = p.maxTurnDeg * DEG * mag;
    // 目標方向：機鼻方向依搖桿往上下（pitch）、左右（roll）轉
    const axis = _a.copy(s.right).multiplyScalar(sy).addScaledVector(s.up, -sx); if (axis.lengthSq() > 1e-6) axis.normalize();
    const qTot = boost ? new THREE.Quaternion() : new THREE.Quaternion().setFromAxisAngle(axis, ang);
    const newF = s.fwd.clone().applyQuaternion(qTot);
    // 地形安全：轉完之後 0.65 秒的位置要離地 350 ft 以上
    const pred = o.pos.clone().addScaledVector(newF, s.speed * dur);
    const clear = p.groundClearanceFt * FT;
    if (pred.y - Math.max(0, terrainHeight(pred.x, pred.z)) < clear && newF.y < s.fwd.y + 0.05) { if (o.isPlayer) this.sim.emit({ type: 'noFire', reason: 'TERRAIN' } as any); return null; }
    let done = 0; const sp0 = s.speed;
    const after = (dt: number) => {
      if (done >= 1) return;
      const k = Math.min(1 - done, dt / dur); done += k;
      if (boost) { s.speed = Math.min(o.def.maxSpeed * 1.15, s.speed * Math.pow(p.neutralBoostMultiplier, k)); }
      else {
        _q.copy(qTot); const full = 2 * Math.acos(clamp(_q.w, -1, 1));
        _q2.setFromAxisAngle(_b.set(_q.x, _q.y, _q.z).normalize(), full * k);
        s.quat.premultiply(_q2); s.vel.applyQuaternion(_q2); s.fwd.applyQuaternion(_q2); s.up.applyQuaternion(_q2); s.right.applyQuaternion(_q2);
        s.speed = Math.max(o.def.minControllableSpeed || 60, s.speed * Math.pow(p.speedRetention, k));
      }
      s.vel.copy(s.fwd).multiplyScalar(s.speed);
    };
    const list = ((o as any).swAfter ||= []) as ((dt: number) => void)[]; list.push(after);
    const e = this.eff(o, 'VECTOR', {
      update: () => { if (done >= 1 || !o.alive) e.alive = false; },
      end: () => { const i = list.indexOf(after); if (i >= 0) list.splice(i, 1); void sp0; },
      draw: (dl, time) => {
        const a = 1 - (time - e.t0) / dur; if (a <= 0) return;
        dl.sprite(_c.copy(o.pos).addScaledVector(o.state.fwd, -o.radius * 1.2), o.radius * 2.4, 0xe8f6ff, 0.5 * a, 'smoke', time * 3);
        _c.copy(o.pos).addScaledVector(o.state.fwd, -o.radius);
        if (dl.flip) { dl.flip(_c, o.radius * 1.1, 'orb', 0, 0xfff0d8, 0.9 * a, 0, 2.2); dl.flip(_c, o.radius * 7, 'streak', 0, 0xffc890, 0.45 * a, 0, 1.4); if (dl.wave && a > 0.5) dl.wave(o.pos, o.radius * (1.5 + 3 * (1 - a)), a * 0.5); if (dl.heat) dl.heat(_c, _d.copy(_c).addScaledVector(o.state.fwd, -50), o.radius * 0.7, a); }      // 第 44.29 版：尾焰脈衝、蒼白氣流的扭曲
        else dl.sprite(_c, o.radius, 0xffd8a8, 0.8 * a, 'glow');
      },
    });
    return e;
  }

  // ================================================================ 23 GRAVITY 重力井
  w_GRAVITY(o: Aircraft, c: any) {
    const sp = SP('GRAVITY'), p = P('GRAVITY'), S = this.S(o), R = sp.radiusFt * FT;
    const center = this.deployPoint(c, sp.rangeFt * FT, 2500);
    const small = (a: Aircraft) => a.def === UAV_DEF || a.def.id === UAV_DEF.id || a.radius < 5;
    const touched = new Set<Aircraft>(); const acc = new Map<Aircraft, number>(); let flushT = 0;
    const e = this.eff(o, 'GRAVITY', {
      update: (dt) => {
        if (this.sim.time - e.t0 > sp.durationSec) { e.alive = false; return; }
        for (const m of this.hostileMissiles(o)) {
          _a.subVectors(center, m.pos); const d = _a.length(); if (d > R || d < 1) continue;
          const turn = clamp((p.maxSmallPullFtPerSec2 * FT) * dt / Math.max(100, m.speed), 0, 0.2);
          m.dir.lerp(_a.multiplyScalar(1 / d), turn).normalize();
        }
        for (const a of this.sim.aircraft) {
          if (!a.active || a.faction === o.faction || (a as any).bossPart || (a as any).ground) continue;
          _a.subVectors(center, a.pos); const d = _a.length(); if (d > R || d < 1) continue;
          const sm = small(a), pull = (sm ? p.maxSmallPullFtPerSec2 : p.maxAircraftPullFtPerSec2) * FT * (0.4 + 0.6 * (1 - d / R));
          a.blastDrift.addScaledVector(_a.multiplyScalar(1 / d), pull * dt);
          if (a.blastDrift.length() > (sm ? 120 : 25)) a.blastDrift.setLength(sm ? 120 : 25);
          touched.add(a);
          if (sm) acc.set(a, (acc.get(a) || 0) + 0.15 * S * dt);
        }
        flushT += dt; if (flushT >= 0.25) { flushT = 0; for (const [a, v] of acc) this.dmg(a, v, o, 'GRAVITY'); acc.clear(); }
      },
      end: () => { for (const a of touched) if (a.active) { _a.subVectors(a.pos, center).normalize(); a.blastDrift.copy(_a.multiplyScalar(p.releaseImpulseFtPerSec * FT)); } },
      draw: (dl, time) => {
        const el = time - e.t0, a = clamp(Math.min(el / 0.6, (sp.durationSec - el) / 1), 0, 1);
        if (!dl.flip) {
          dl.sprite(center, 90, 0x1a2a6a, 0.85 * a, 'glow'); dl.sprite(center, 40, 0x8fb0ff, 0.6 * a, 'glow');
          dl.sprite(center, R * 0.55, 0x5f7fff, 0.25 * a, 'vortex', -time * 2);
          for (let i = 0; i < 3; i++) { const k = ((time * 0.6 + i / 3) % 1); dl.sprite(center, R * 2 * (1 - k), 0x9fb8ff, 0.18 * a * k, 'ring', time); }
          return;
        }
        // 第 44.27 版（次世代特效）：暗核（壓暗背景）＋被拉扯的光環、螺旋吸積盤、往中心捲入的光點、透鏡般的畫面折射
        const pop = clamp(el / 0.25, 0, 1), core = 190 * (0.4 + 0.6 * pop);
        dl.flip(center, R * 1.0, 'bloom', 0, 0x14246a, 0.22 * a, 0, 1);
        dl.flip(center, R * 0.8, 'disk', 0, 0x3a5ad0, 0.6 * a, time * 0.4, 1.1);
        dl.flip(center, R * 0.46, 'disk', 0, 0x7f9cff, 0.55 * a, -time * 0.9 + 1.3, 1.3);
        dl.flip(center, core * 2.4, 'lens', 0, 0x9fc0ff, a, 0, 1);
        dl.flip(center, core * 9, 'streak', 0, 0x6f90ff, 0.3 * a, 0.08, 1.2);
        if (pop < 1) dl.flip(center, R * 1.2 * pop, 'bloom', 0, 0xdde6ff, (1 - pop) * 0.6, 0, 1.6);
        // 往中心捲入的光點（每顆自己的軌道平面與相位；越接近中心越快、越亮，到中心就重新從外圈出發）
        for (let i = 0; i < 46; i++) {
          const h1 = Math.sin(i * 12.9898) * 43758.5453, r1 = h1 - Math.floor(h1), h2 = Math.sin(i * 78.233) * 12543.123, r2 = h2 - Math.floor(h2);
          const life = 2.2 + 1.8 * r1, ph = ((el + r2 * life) % life) / life;
          const rr = R * 0.62 * Math.pow(1 - ph, 1.6) + core * 0.6, an = r2 * 6.283 + Math.pow(ph, 2.2) * 9.5;
          const tilt = 0.25 + 0.5 * r1;
          _a.set(Math.cos(an) * rr, Math.sin(an) * rr * tilt * (i % 2 ? 1 : -1), Math.sin(an) * rr).add(center);
          const k = Math.sin(ph * Math.PI);
          dl.flip(_a, 12 + 24 * ph, 'bloom', 0, ph > 0.7 ? 0xe6eeff : 0x7fa2ff, 0.6 * k * a, 0, 1.4 + ph);
        }
        for (let i = 0; i < 3; i++) { const k = ((el * 0.55 + i / 3) % 1); dl.sprite(center, R * 1.8 * (1 - k), 0x8fb0ff, 0.12 * a * k, 'ring', time); }      // 往內收的細環
        if (dl.wave) dl.wave(center, R * 0.36, 0.45 * a);      // 透鏡（只扭曲暗核外圍的背景，暗核本身保持清楚的圓）      // 透鏡：暗核外圍強、整個重力井範圍弱
        dl.light(center, 0x4060ff, 3e7 * a, 1800);
      },
    });
    (e as any).center = center;
    (e as any).at = center;      // 第 44.29 版：特效瀏覽器用（作用位置）
    return e;
  }

  // ================================================================ 24 PANDORA 潘朵拉
  w_PANDORA(o: Aircraft, c: any) {
    const sp = SP('PANDORA'), p = P('PANDORA'), S = this.S(o);
    const mines = this.effects.filter((x) => x.alive && x.wid === 'PANDORA' && x.owner === o).reduce((n, x) => n + (x as any).mines.filter((m: any) => m.live).length, 0);
    if (mines + p.minesPerUse > p.maxActiveMines) return null;
    const back = c.dir.clone().multiplyScalar(-1);
    const list = Array.from({ length: p.minesPerUse }, (_, i) => { const q = c.origin.clone().addScaledVector(back, (i + 1) * p.mineSpacingFt * FT); q.y = Math.max(q.y, Math.max(0, terrainHeight(q.x, q.z)) + 60); return { p: q, live: true, armAt: this.sim.time + p.armingSec }; });
    const trig = p.triggerRadiusFt * FT, blast = p.blastRadiusFt * FT;
    const e: any = this.eff(o, 'PANDORA', {
      update: (dt: number) => {
        const t = this.sim.time; if (t - e.t0 > sp.durationSec || !list.some((m) => m.live)) { e.alive = false; return; }
        for (const m of list) {
          if (!m.live || t < m.armAt) continue;
          const foes = this.foes(o);
          // 第 44.31 版：原本敵機一進入觸發半徑（900 ft）就引爆，但爆炸半徑只有 450 ft——引爆當下敵機還在爆炸範圍外（實測 0 命中）；
          //   只改成「最接近點才引爆」也不夠：AI 追擊路線離空雷最近 120～200 m，剛好在 137 m 的爆炸半徑外。
          //   【提案】改成：進入觸發半徑後空雷「撲」向最近的那架（每秒 320 m，最多 2 秒），進到爆炸半徑一半以內、或時間到才引爆
          let tg: Aircraft | null = (m as any).tg && (m as any).tg.active ? (m as any).tg : null;
          if (!tg) { let dn = Infinity; for (const a of foes) if (!(a as any).ground) { const d = a.pos.distanceTo(m.p) - a.radius * 0.5; if (d < dn) { dn = d; tg = a; } } if (dn >= trig) continue; (m as any).tg = tg; (m as any).t1 = t; }
          const dd = tg!.pos.distanceTo(m.p) - tg!.radius * 0.5;
          if (dd > blast * 0.5 && t - (m as any).t1 < 2) { _a.subVectors(tg!.pos, m.p); m.p.addScaledVector(_a.normalize(), Math.min(dd, 320 * dt)); continue; }
          m.live = false; this.boom(m.p, 1.3);
          for (const a of foes) if (a.pos.distanceTo(m.p) - a.radius * 0.5 < blast) this.dmg(a, 0.8 * S, o, 'PANDORA', 'burst');
        }
      },
      draw: (dl: SWDrawList, time: number) => { for (const m of list) if (m.live) { const armed = time >= m.armAt, k = armed ? 0.7 + 0.3 * Math.sin(time * 6) : 0.3; dl.sprite(m.p, 20, 0xb08a3a, 0.2, 'hex', time);
        if (dl.flip) { dl.flip(m.p, 7, 'orb', 0, 0xffe2a0, k, 0, 1.8); dl.flip(m.p, 34, 'bloom', 0, 0xc8902a, 0.35 * k, 0, 1.2); }      // 第 44.29 版：暗金微光節點
        else dl.sprite(m.p, 8, 0xffcf6a, k, 'glow'); } },
      hud: () => `PANDORA ${list.filter((m) => m.live).length}`,
    });
    e.mines = list;
    return e as Effect;
  }

  // ================================================================ 25 OMEN 先兆
  w_OMEN(o: Aircraft) {
    const sp = SP('OMEN'), p = P('OMEN');
    let path: THREE.Vector3[] = [], next = 0, tg: Aircraft | null = null;
    const e = this.eff(o, 'OMEN', {
      update: () => {
        const t = this.sim.time; if (t - e.t0 > sp.durationSec || !o.alive) { e.alive = false; return; }
        if (t < next) return; next = t + 1 / p.refreshHz;
        tg = o.target && o.target.active && !(p.hideOnLostContact && o.target.hidden) && o.target.pos.distanceTo(o.pos) < sp.rangeFt * FT ? o.target : null;
        path = [];
        if (tg) for (let i = 0; i <= p.samples; i++) { const ti = (i / p.samples) * p.horizonSec; path.push(predictDisp(tg, ti, new THREE.Vector3()).add(tg.pos)); }
      },
      draw: (dl) => {
        if (!tg || path.length < 2) return;
        for (let i = 0; i < path.length - 1; i += 2) dl.line([path[i], path[i + 1]], 0x9ff2ff, 0.75, 2);      // 虛線
        for (let i = 2; i < path.length; i += 3) dl.sprite(path[i], 10 + i * 2, 0xbff8ff, 0.5, 'ring');
      },
      hud: () => `OMEN ${Math.max(0, sp.durationSec - (this.sim.time - e.t0)).toFixed(0)}s`,
    });
    return e;
  }

  // ================================================================ 26 REQUIEM 鎮魂曲
  w_REQUIEM(o: Aircraft, c: any) {
    const sp = SP('REQUIEM'), p = P('REQUIEM'), S = this.S(o), rnd = c.rnd as () => number;
    const burst = (p.burstDistanceFt[0] + rnd() * (p.burstDistanceFt[1] - p.burstDistanceFt[0])) * FT;
    const m = this.missile(o, 'REQUIEM', 0, c.origin, c.dir, null, { fuseRadius: 2 });
    (m as any).swNoHit = true;
    const det = p.detectionRadiusFt * FT, beamR = p.beamDiameterFt * FT / 2, beamL = p.beamLengthFt * FT;
    let core: THREE.Vector3 | null = null, coreT = 0, nextWave = 0, total = 0;
    type Beam = { dir: THREE.Vector3; axis: THREE.Vector3; rate: number; t: number; len: number; dmg: Map<Aircraft, number> };
    const beams: Beam[] = [];
    const e = this.eff(o, 'REQUIEM', {
      update: (dt) => {
        const t = this.sim.time;
        if (!core) {
          if (m.alive && m.flown < burst) return;
          core = m.pos.clone(); coreT = t; nextWave = t + p.firstWaveAtSec; (e as any).core = core; (e as any).beams = beams;
          if (m.alive) { m.alive = false; m.outcome = 'miss'; }
          this.snd('explBig', core);
        }
        const el = t - coreT;
        // 波次：每 1～2 秒 3 束，只在 10 秒內
        if (el < sp.durationSec && t >= nextWave && total < p.maxBeams) {
          nextWave = t + p.waveIntervalSec[0] + rnd() * (p.waveIntervalSec[1] - p.waveIntervalSec[0]);
          const foes = this.foes(o).filter((a) => a.pos.distanceTo(core!) < det).sort((a, b) => a.id - b.id);
          const tgt = foes.length ? foes[Math.floor(rnd() * foes.length)] : null;
          const d0 = (p.baseOffsetFt[0] + rnd() * (p.baseOffsetFt[1] - p.baseOffsetFt[0])) * FT;
          for (let i = 0; i < p.beamsPerWave && total < p.maxBeams; i++) {
            const dir = new THREE.Vector3();
            const tp = tgt ? tgt.pos.clone() : null;
            if (tp && tp.distanceTo(core) > 5) {
              const f = _a.subVectors(tp, core).normalize();
              const u = _b.set(0, 1, 0); if (Math.abs(f.dot(u)) > 0.95) u.set(1, 0, 0);
              const r1 = _c.crossVectors(f, u).normalize(), r2 = _d.crossVectors(f, r1).normalize();
              const az = rnd() * Math.PI * 2, off = d0 * p.offsetMultipliers[i];
              tp.addScaledVector(r1, Math.cos(az) * off).addScaledVector(r2, Math.sin(az) * off);
              dir.subVectors(tp, core).normalize();
            } else randUnit(rnd, dir);
            const axis = randUnit(rnd, new THREE.Vector3());
            const rate = (p.sweepDegPerSec[0] + rnd() * (p.sweepDegPerSec[1] - p.sweepDegPerSec[0])) * DEG * (rnd() < 0.5 ? -1 : 1);
            beams.push({ dir, axis, rate, t, len: beamL, dmg: new Map() }); total++;
          }
          (e as any).pulse = t; this.snd('tlsStart', core);
        }
        // 光柱：掃動、判定（3 秒傷害窗，之後 0.6 秒只淡出）
        const foesAll = this.foes(o);
        for (let i = beams.length - 1; i >= 0; i--) {
          const b = beams[i], age = t - b.t;
          if (age > p.beamDamageDurationSec + p.beamFadeSec) { beams.splice(i, 1); continue; }
          _q.setFromAxisAngle(b.axis, b.rate * dt); b.dir.applyQuaternion(_q).normalize();
          // 被地面、海面擋住：光柱截斷（每 400 m 粗找）
          let len = beamL;
          for (let s = 400; s < beamL; s += 400) { _a.copy(core).addScaledVector(b.dir, s); if (_a.y < Math.max(0, terrainHeight(_a.x, _a.z))) { len = s; break; } }
          b.len = len;
          if (age > p.beamDamageDurationSec) continue;
          _b.copy(core).addScaledVector(b.dir, len);
          for (const a of foesAll) {
            const rr = beamR + a.radius * 0.6;
            if (segDist2(a.pos, core, _b) < rr * rr) b.dmg.set(a, (b.dmg.get(a) || 0) + 0.8 * S * dt);
          }
          // 每 0.2 秒結算一次（同一束對同一目標最多 2.4S）
          if (Math.floor(age / 0.2) !== Math.floor((age - dt) / 0.2) || age + dt > p.beamDamageDurationSec) { for (const [a, v] of b.dmg) this.dmg(a, v, o, 'REQUIEM'); b.dmg.clear(); }
        }
        if (el > sp.durationSec && !beams.length) e.alive = false;
      },
      draw: (dl, time) => {
        // 第 44.27 版（次世代特效）：電漿序列影格的核心、白熱光暈、鏡頭光條、波次的衝擊波折射、帶能量流動的光柱與熱擾動
        if (!core) {
          if (m.alive) { dl.sprite(m.pos, 14, 0x9fc8ff, 0.8, 'glow'); if (dl.flip) { dl.flip(m.pos, 26, 'plasma', time * 24, 0x9fc4ff, 0.9, time * 3, 1.8); dl.flip(m.pos, 70, 'streak', 0, 0x4f8fff, 0.4, 0, 1.2); } }
          return;
        }
        const el = time - coreT, live = el < sp.durationSec;
        const pk = (e as any).pulse ? clamp(1 - (time - (e as any).pulse) / 0.35, 0, 1) : 0;
        const vr = 170 * FT * 1.8 * (1 + 0.25 * pk);
        if (live) {
          const fl = 0.85 + 0.15 * Math.sin(time * 37) + 0.1 * Math.sin(time * 23.7);
          const birth = clamp(el / 0.35, 0, 1), endK = clamp((sp.durationSec - el) / 0.8, 0, 1), ga = birth * endK;
          if (dl.flip) {
            dl.flip(core, vr * 10 * (0.9 + 0.1 * fl), 'bloom', 0, 0x2a62ff, 0.4 * ga, 0, 1.2);                // 大範圍的藍色輝光
            dl.flip(core, vr * 5.6 * fl, 'plasma', time * 18, 0x4a78ff, ga, time * 0.7, 1.35);          // 外層電漿（慢轉）
            dl.flip(core, vr * 3.9, 'plasma', time * 26 + 31, 0x7aa2ff, ga, -time * 1.3, 1.5);              // 內層電漿（反轉，另一個時間點）
            dl.flip(core, vr * 1.1 * (1 + 0.3 * pk), 'bloom', 0, 0xdfeaff, 0.8 * ga, 0, 1.8);                       // 白熱核心
            dl.flip(core, vr * 10, 'streak', 0, 0x4f8cff, (0.22 + 0.4 * pk) * ga, 0, 1.3);                   // 橫向鏡頭光條
            if (birth < 1) dl.flip(core, vr * 14 * birth, 'bloom', 0, 0xeaf2ff, (1 - birth) * 0.9, 0, 2);   // 爆開那一瞬間的閃光
          } else {
            dl.sprite(core, vr * 2.2 * fl, 0x368cff, 0.55, 'plasma', time * 1.3);
            dl.sprite(core, vr * 0.7, 0xeaf4ff, 0.95, 'glow');
          }
          dl.light(core, 0x368cff, (1.2e8 + 1.2e8 * pk) * fl, 8500 * FT);
          if (dl.wave) {
            if (el < 0.9) dl.wave(core, vr * 1.2 + el * 900, (1 - el / 0.9) * 0.9);                        // 爆開的衝擊波
            const pAge = (e as any).pulse ? time - (e as any).pulse : 9;
            if (pAge < 0.7) dl.wave(core, vr * 1.5 + pAge * 700, (1 - pAge / 0.7) * 0.6);                 // 每一波光柱射出時的脈衝
            dl.wave(core, vr * 1.3, 0.18 * ga);                                                              // 核心周圍持續的熱扭曲
          }
        }
        let nh = 0;
        for (const b of beams) {
          const age = time - b.t, fade = age > p.beamDamageDurationSec ? clamp(1 - (age - p.beamDamageDurationSec) / p.beamFadeSec, 0, 1) : clamp(age / 0.08, 0, 1);
          _a.copy(core).addScaledVector(b.dir, b.len);
          const thin = age > p.beamDamageDurationSec ? 0.35 + 0.65 * fade : 1 + 0.35 * clamp(1 - age / 0.25, 0, 1);      // 射出時先粗一點再穩定，淡出時變細
          if (dl.ribbon) {
            dl.ribbon(core, _a, beamR * thin, 0x2f6dff, fade, 0xeef4ff, 1);
            if (dl.heat && nh < 3 && fade > 0.3) { dl.heat(core, _a, beamR * 2.5, 0.9 * fade); nh++; }
          } else dl.beam(core, _a, beamR * (0.35 + 0.65 * fade), 0x5aa8ff, 0.55 * fade, 0xffffff);
        }
      },
      hud: () => core ? `REQUIEM ${total}/${p.maxBeams}  ${Math.max(0, sp.durationSec - (this.sim.time - coreT)).toFixed(1)}s` : 'REQUIEM ...',
    });
    return e;
  }
}
