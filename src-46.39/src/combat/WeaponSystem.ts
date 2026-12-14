import { COMMON } from '../data/common';
import * as THREE from 'three';
import { WeaponDefinition, WEAPONS, GUN, FLARE, HIT_ZONES } from '../data/weapons';
import { GROUND } from '../data/ground';
import { UnitLoadout } from '../data/roster';
import { DEG, clamp, rotateToward, segmentSphere, rand } from '../core/math';
import { terrainHeight, terrainHeightAt, groundHeight, lineOfSight, terrainMap } from '../world/terrain';
import { tunnelBlastDist } from '../world/tunnel';
import { nextEntityId } from '../game/Aircraft';
import type { Aircraft } from '../game/Aircraft';
import type { Sim } from '../game/Sim';
import { belowStingray } from '../game/s2state';

export function laserOrigin(owner: Aircraft, out: THREE.Vector3) {
  const nose = (owner.def as { noseTip?: number }).noseTip;
  if (nose) out.set(0, -0.35, nose - 0.3);
  else out.set(0, -1.15, -2.2).multiplyScalar(owner.def.scale);
  return out.applyQuaternion(owner.state.quat).add(owner.pos);
}

export function laserHitRadius(owner: Aircraft, target: Aircraft, weapon: WeaponDefinition, along: number) {
  return (target.radius * 0.8 + weapon.fuseRadius + along * 0.004) *
    (owner.isPlayer ? Math.sqrt(Math.max(0.01, COMMON.tlsArea)) : 1);
}

export interface WeaponSlot {
  kind: 'std' | 'sp1' | 'sp2';
  def: WeaponDefinition;
  ammo: number;
  maxAmmo: number;
  rails: number[];        // 各掛架剩餘裝填時間（0 = 就緒）
}
export interface LockState { target: Aircraft; progress: number; locked: boolean }

const _los = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _tmp = new THREE.Vector3(), _tmp2 = new THREE.Vector3();

/** WeaponSystem + TargetingSystem(鎖定)：每架飛機各一份，玩家與 AI 共用 */
export class WeaponSystem {
  owner: Aircraft;
  slots: WeaponSlot[] = [];
  selected = 0;
  locks: LockState[] = [];
  gunAmmo: number;
  gunTimer = 0;
  gunFiring = false;
  infiniteGun = false;      // 機砲無限（簡單、普通難度的玩家）
  railToggle = 0;

  constructor(owner: Aircraft, lo: UnitLoadout) {
    this.owner = owner;
    this.gunAmmo = owner.def.gunAmmo;
    const add = (kind: WeaponSlot['kind'], id: string | null) => {
      if (!id || !WEAPONS[id]) return;
      const def = WEAPONS[id];
      // 第 41.40 版：我方使用敵方機種（Su 系列）時，標準飛彈攜帶量拉到和我方機種同一個等級（至少 132 枚，原本 60～72）
      const baseStd = owner.faction === 'ally' && !owner.def.factionAvailability.includes('ally') ? Math.max(132, owner.def.standardMissiles.count) : owner.def.standardMissiles.count;
      const ammo = kind === 'std' ? Math.round(baseStd * (def.ammo / WEAPONS.MSL.ammo)) : def.ammo;
      this.slots.push({ kind, def, ammo, maxAmmo: ammo, rails: new Array(def.rails).fill(0) });
    };
    add('std', lo.std); add('sp1', lo.sp1); add('sp2', lo.sp2);
  }
  get current(): WeaponSlot { return this.slots[this.selected]; }
  slotOf(kind: string) { return this.slots.find((s) => s.kind === kind) || null; }
  cycle() { this.select((this.selected + 1) % this.slots.length); }
  select(i: number) {
    if (i === this.selected || !this.slots[i]) return;
    this.selected = i; this.locks.length = 0;
  }
  readyRails(slot = this.current) {
    let n = 0;
    for (const t of slot.rails) if (t <= 0) n++;
    return Math.min(n, slot.ammo);
  }
  hasLock(target?: Aircraft | null) {
    return this.locks.some((l) => l.locked && (!target || l.target === target));
  }
  /** 作弊倍率（只有玩家會設）：鎖定距離、飛彈速度 */
  lockMul = 1;
  mslSpeedMul = 1;
  coneMul = 1;
  lockRange(slot = this.current) { return slot.def.lockRange * this.owner.def.sensor.lockRangeMul * this.lockMul; }

  /** 這個兵裝能不能鎖定這個目標（QAAM、4AAM、HVAA 只能鎖定空中目標） */
  canTarget(t: Aircraft, slot = this.current): boolean { return !(slot.def.airOnly && (t as any).ground && !(t as any).bossPart); }      // 第 42 版：Stingray 是空中目標，對空飛彈也能鎖
  /** 目標是否在目前兵裝的鎖定包絡內 */
  inEnvelope(t: Aircraft, slot = this.current): boolean {
    if (!t.active || !this.canTarget(t, slot)) return false;
    const o = this.owner;
    if ((t as any).bossPart && belowStingray(o.pos.y)) return false;      // 第 42.7 版：在 Stingray 本體下方鎖不到它的任何部位
    _los.subVectors(t.pos, o.pos);
    const d = _los.length();
    if (d > this.lockRange(slot) || d < 1) return false;
    if (_los.dot(o.state.fwd) / d < Math.cos(Math.min(85, slot.def.lockCone * this.coneMul) * DEG)) return false;      // 第 44.19 版：coneMul = NEXUS 共享目標
    return lineOfSight(o.pos.x, o.pos.y, o.pos.z, t.pos.x, t.pos.y, t.pos.z);      // 被地形遮蔽就無法鎖定
  }

  update(dt: number, sim: Sim) {
    const o = this.owner;
    const rr = sim.sw ? sim.sw.reloadRate(o) : 1;      // 第 44.19 版：OVERCLOCK 的普通飛彈裝填加快（特殊兵裝的冷卻不受影響）
    for (const s of this.slots) { const k = s.def.kind === 'sw' ? 1 : rr; for (let i = 0; i < s.rails.length; i++) if (s.rails[i] > 0) s.rails[i] = Math.max(0, s.rails[i] - dt * k); }
    if (sim.sw && !o.isPlayer && sim.sw.jammed(o)) { o.cmdFire = false; o.cmdGun = false; }      // 第 44.19 版：被干擾（DOMINO、RIPPER、HALO）時不能開火
    const cur = this.current;
    this.coneMul = sim.sw ? sim.sw.coneMul(o) : 1;
    // ---- 鎖定 ----
    const cand: Aircraft[] = [];
    if (cur.ammo > 0) {
      if (cur.def.multiLock > 1) {
        const hs = (o.isPlayer ? sim.targetsOf(o) : sim.hostilesOf(o)).filter((h) => this.inEnvelope(h, cur));
        hs.sort((a, b) => this.angleTo(a) - this.angleTo(b));
        if (o.target && hs.includes(o.target)) { hs.splice(hs.indexOf(o.target), 1); hs.unshift(o.target); }
        cand.push(...hs.slice(0, cur.def.multiLock));
      } else if (o.target && this.inEnvelope(o.target, cur)) cand.push(o.target);
    }
    // 第 41.45 版：匿蹤機消失中（玩家：框已經消失；AI：只要消失中）鎖不到，鎖定進度開始流失
    for (let i = cand.length - 1; i >= 0; i--) if (o.isPlayer ? cand[i].hidden : cand[i].cloakT > 0) cand.splice(i, 1);
    if (sim.sw) for (let i = cand.length - 1; i >= 0; i--) if (sim.sw.lockBlocked(o, cand[i])) cand.splice(i, 1);      // 第 44.19 版：WRAITH
    const rate = 1 / (cur.def.lockTime * o.def.sensor.lockTimeMul);
    // 多目標兵裝：第一個目標鎖定之後，其餘目標用較短的鎖定時間（4AAM：1.2 秒 → 之後每個 0.5 秒）
    const rateNext = cur.def.lockTimeNext ? 1 / (cur.def.lockTimeNext * o.def.sensor.lockTimeMul) : rate;
    for (let i = this.locks.length - 1; i >= 0; i--) {
      const l = this.locks[i];
      if (!cand.includes(l.target)) {
        l.progress -= dt * 2.5; l.locked = false;
        if (l.progress <= 0 || !l.target.active) this.locks.splice(i, 1);
      }
    }
    // 多目標兵裝一次只推進一個鎖定（逐一鎖定）：先把進行中的那一個鎖完，再換下一個
    const prog = (t: Aircraft) => { const l = this.locks.find((x) => x.target === t); return l ? l.progress : 0; };
    if (cand.length > 1) cand.sort((a, b) => prog(b) - prog(a));
    let busy = false;
    for (const t of cand) {
      let l = this.locks.find((x) => x.target === t);
      if (!l) { l = { target: t, progress: 0, locked: false }; this.locks.push(l); }
      const lockMul = (t.isPlayer && o.faction === 'enemy' ? sim.diff.lockTimeVsPlayer : 1) * (sim.sw ? sim.sw.lockTimeMul(o, t) : 1);    // 低難度時敵機鎖定玩家較慢；第 44.19 版：TEMPEST 干擾、SERAPH 遮蔽
      if (l.progress < 1) { if (busy) continue; busy = true; }
      const r = this.locks.some((x) => x !== l && x.locked) ? rateNext : rate;
      l.progress = Math.min(1, l.progress + (dt * r) / lockMul);
      const was = l.locked;
      l.locked = l.progress >= 1;
      if (l.locked && !was && o.isPlayer) sim.emit({ type: 'lockOn', target: t });
    }
    // ---- 機砲 ----
    this.gunFiring = o.cmdGun && this.gunAmmo > 0;
    this.gunTimer -= dt;
    if (this.gunFiring) {
      let guard = 0;
      while (this.gunTimer <= 0 && this.gunAmmo > 0 && guard++ < 4) {
        this.spawnBullet(sim);
        this.gunTimer += 1 / (GUN.rof * (sim.sw ? sim.sw.gunRate(o) : 1));      // 第 44.19 版：OVERCLOCK 機砲射速
      }
    } else if (this.gunTimer < 0) this.gunTimer = 0;
    // ---- 飛彈 ----
    if (o.cmdFire) this.fire(sim);
    // ---- 戰術雷射 ----
    this.updateLaser(dt, sim);
    // ---- 電磁砲連發 ----
    if (this.burst) {
      this.burst.t -= dt;
      if (this.owner.plasmaOn) this.burst = null;
      while (this.burst && this.burst.t <= 0) {
        this.spawnSlug(sim, this.burst.slot);
        this.burst.left--; this.burst.t += this.burst.slot.def.burstGap || 0.1;
        if (this.burst.left <= 0 || this.burst.slot.ammo <= 0) this.burst = null;
      }
    }
  }

  angleTo(t: Aircraft) {
    _los.subVectors(t.pos, this.owner.pos).normalize();
    return Math.acos(clamp(_los.dot(this.owner.state.fwd), -1, 1));
  }

  private spawnBullet(sim: Sim) {
    const o = this.owner;
    if (!this.infiniteGun) this.gunAmmo--;
    o.stats.gunFired++;
    const g = o.def.visualEffectsAnchors.gun;
    const pos = new THREE.Vector3(g[0], g[1], g[2]).multiplyScalar(o.def.scale).applyQuaternion(o.state.quat).add(o.pos);
    const dir = _tmp.set(rand(-1, 1) * GUN.spread, rand(-1, 1) * GUN.spread, -1).normalize().applyQuaternion(o.state.quat);
    // 玩家瞄準輔助：準星已經很接近目標時，砲彈直接射向正確的前置點（仍保留散布）
    const tg = o.target, ga = o.gunAim;
    const aimTarget = o.isPlayer && tg && tg.active && !tg.plasmaOn ? tg : null;
    const distanceSq = aimTarget ? aimTarget.pos.distanceToSquared(o.pos) : Infinity;
    const inReticleRange = distanceSq < (GUN.range * GUN.reticleRange) ** 2;
    if (aimTarget && inReticleRange && GUN.track > 0 && ga.target === aimTarget && sim.time - ga.t < 0.25) {
      // 機砲追瞄：準星在前置點上 → 每一發都重新算一次前置點（目標的速度與加速度）射過去；準星貼在框邊 → 朝準星的方向射
      if (ga.on) { gunSolution(o, aimTarget, _aim); _los.subVectors(_aim, pos).normalize(); }
      else _los.copy(ga.local).applyQuaternion(o.state.quat).normalize();
      dir.set(rand(-1, 1) * GUN.spread, rand(-1, 1) * GUN.spread, 0).add(_los).normalize();
    } else if (aimTarget && inReticleRange && GUN.assistDeg > 0 && distanceSq < (GUN.range * 1.05) ** 2) {
      gunSolution(o, aimTarget, _aim);
      _los.subVectors(_aim, pos).normalize();
      if (Math.acos(clamp(_los.dot(o.state.fwd), -1, 1)) < GUN.assistDeg * DEG) dir.set(rand(-1, 1) * GUN.spread, rand(-1, 1) * GUN.spread, 0).add(_los).normalize();
    }
    const vel = dir.clone().multiplyScalar(GUN.bulletSpeed).add(o.vel);
    sim.bullets.push({ pos, prev: pos.clone(), vel, age: 0, owner: o, alive: true });
    sim.emit({ type: 'gun', owner: o });
  }

  /**
   * 戰術雷射（TLS，第 41.24 版重做，依 AC7 的 ADF-01 FALKEN）：按一下發射鍵就自動照射約 6 秒（不用按住），一次用掉一發（共 12 發）。
   * 照射期間光束跟著機鼻走（選定的目標在機鼻 3° 內時自動修正指向它）；前 0.35 秒是充能（光束由細變粗、傷害逐漸到滿）。
   * 照射結束後要冷卻（reload）才能再發。光束碰到地面、海面會停在那裡，畫面上留下燒灼的痕跡或冒出蒸氣。
   *   on／t：照射中、已照射秒數；power：0～1 的強度（充能與收尾）；start／end：光束起點與終點；
   *   hit：正在照射的目標；surf：光束終點打到什麼（'air' 目標、'ground' 地面、'sea' 海面、'' 什麼都沒打到）
   */
  laser = { on: false, t: 0, power: 0, start: new THREE.Vector3(), end: new THREE.Vector3(), hit: null as Aircraft | null, surf: '' as '' | 'air' | 'ground' | 'sea', dmg: 0, dmgT: 0 };
  private updateLaser(dt: number, sim: Sim) {
    const o = this.owner, L = this.laser, slot = this.current, d = slot ? slot.def : null;
    const stop = () => {
      if (L.on) { L.on = false; L.power = 0; sim.emit({ type: 'laserEnd', owner: o }); if (slot && d && d.kind === 'laser') slot.rails[0] = d.reload; }
      if (L.hit && L.dmg > 0) { sim.damage(L.hit, L.dmg, o, 'TLS'); L.dmg = 0; }
      L.hit = null; L.surf = '';
    };
    if (!d || d.kind !== 'laser' || !o.active || o.plasmaOn) { if (L.on) { const s0 = this.slots.find((x) => x.def.kind === 'laser'); if (s0) s0.rails[0] = s0.def.reload; } stop(); return; }
    // 按一下：開始照射（有彈、冷卻完畢）
    if (o.cmdFire && !L.on) {
      if (slot.ammo > 0 && slot.rails[0] <= 0) { slot.ammo--; o.stats.mslFired++; L.on = true; L.t = 0; L.dmg = 0; L.dmgT = 0; sim.emit({ type: 'laserStart', owner: o }); }
      else if (o.isPlayer) sim.emit({ type: 'noFire', reason: slot.ammo <= 0 ? 'EMPTY' : 'RELOADING' });
    }
    if (!L.on) return;
    L.t += dt;
    if (L.t >= d.burnTime) { stop(); return; }
    L.power = Math.min(1, L.t / 0.35) * Math.min(1, (d.burnTime - L.t) / 0.25);
    // 第 41.26 版：光束從機腹下方的中線（掛在機腹的雷射莢艙）筆直朝機體正前方射出。
    //   原本從機砲口（偏在機身一側）射出，又會自動偏向鎖定的目標，從機後看是一道歪斜的光
    // 第 41.37 版：從機鼻尖正前方射出（機身中線，略低於機鼻）；沒有量到機鼻位置時用舊的位置
    laserOrigin(o, L.start);
    const dir = _tmp.copy(o.state.fwd);
    const range = this.lockRange(slot);
    // 地面／海面：先每 40 公尺粗找，再二分法找到精確的落點
    const surf = (t: number) => { _aim.copy(L.start).addScaledVector(dir, t); return _aim.y - Math.max(0, terrainHeight(_aim.x, _aim.z)); };
    let len = range, groundHit = false;
    for (let t = 40; t <= range; t += 40) {
      if (surf(t) < 0) { let lo = t - 40, hi = t; for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; if (surf(m) < 0) hi = m; else lo = m; } len = hi; groundHit = true; break; }
    }
    // 命中：光束上最近的一個敵機或地面目標
    let hit: Aircraft | null = null, best = len;
    // 第 44.61 版（和 44.59 機砲同一個問題）：ANZU 本體那顆 150 m 的大球會把整架包住，背上的部件全被它搶走（算成打到本體、減傷 90%）。
    //   改成：本體用沿機身與兩翼排開的命中判定球（hitProxies）；光束先碰到判定球時，判定球直徑範圍內再往前有「這個階段打得壞」的部件，就算打中部件
    const cands = o.isPlayer ? [...sim.targetsOf(o), ...sim.hitProxies] : sim.hostilesOf(o);
    let proxyHit: Aircraft | null = null, proxyAlong = 0;
    for (const ac of cands) {
      if (!ac.active || sim.aceImmuneTo(ac, o) || ac.faction === o.faction) continue;
      if ((ac as any).bossPart && (ac as any).isHull && !(ac as any).proxyOf) continue;
      _aim.subVectors(ac.pos, L.start);
      const along = _aim.dot(dir);
      if (along <= 0 || along >= best) continue;
      const perp2 = _aim.lengthSq() - along * along, r = laserHitRadius(o, ac, d, along);
      if (perp2 < r * r) { best = along; hit = ac; }
    }
    if (hit && (hit as any).proxyOf) {
      proxyHit = hit; proxyAlong = best;
      const s2: any = sim.s2; let pb: Aircraft | null = null, pa = proxyAlong + proxyHit.radius * 2;
      for (const ac of sim.ground) {
        const bq = ac as any;
        if (!bq.bossPart || bq.isHull || !ac.alive || !ac.active) continue;
        if (s2 && s2.partAllowed && !s2.partAllowed(ac)) continue;
        _aim.subVectors(ac.pos, L.start);
        const along = _aim.dot(dir);
        if (along <= 0 || along >= pa) continue;
        const perp2 = _aim.lengthSq() - along * along, r = laserHitRadius(o, ac, d, along);
        if (perp2 < r * r) { pa = along; pb = ac; }
      }
      if (pb) { hit = pb; best = pa; }
    }
    void proxyHit;
    L.end.copy(L.start).addScaledVector(dir, best);
    L.surf = hit ? 'air' : groundHit ? (terrainHeight(L.end.x, L.end.z) > 0.5 ? 'ground' : 'sea') : '';
    if (hit !== L.hit) { if (L.hit && L.dmg > 0) sim.damage(L.hit, L.dmg, o, 'TLS'); L.dmg = 0; L.dmgT = 0; L.hit = hit; if (hit) o.stats.mslHits++; }
    if (hit) {
      // 傷害每 0.1 秒結算一次（不要每一幀都發出「受傷」事件）；充能中傷害較低
      L.dmg += d.damage * (o.isPlayer ? COMMON.tlsDamage : 1) * L.power * dt; L.dmgT += dt;      // 第 41.45 版：玩家 TLS 傷害倍率（預設 1.4）
      if (L.dmgT >= 0.1) { sim.damage(hit, L.dmg, o, 'TLS'); L.dmg = 0; L.dmgT = 0; if (!hit.active) L.hit = null; }
    }
  }

  /** 電磁砲連發中：還要射幾發、下一發的倒數 */
  private burst: { slot: WeaponSlot; left: number; t: number } | null = null;
  /** 電磁砲：射出一發（不導引）。選定的目標在機鼻 lockCone 內、射程內且看得到時，朝前置點射；否則沿機鼻 */
  private spawnSlug(sim: Sim, slot: WeaponSlot) {
    const o = this.owner, d = slot.def;
    if (slot.ammo <= 0) return;
    slot.ammo--; o.stats.mslFired++;
    const g = o.def.visualEffectsAnchors.gun;
    const pos = new THREE.Vector3(g[0], g[1] - 0.4, g[2] - 1).multiplyScalar(o.def.scale).applyQuaternion(o.state.quat).add(o.pos);
    const dir = o.state.fwd.clone();
    // 第 41.10 版：微量的自動瞄準（約 2 度）。前置點在機鼻 2 度內 → 直接射向前置點；2～4 度 → 往前置點修正 2 度；再遠就照機鼻直射。
    // 先看選定的目標，不在範圍內就找離機鼻最近的敵機。
    const ASSIST = 2 * DEG;
    const leadDir = (t: Aircraft, out: THREE.Vector3) => {
      _los.subVectors(t.pos, pos); const dist = _los.length();
      if (dist > this.lockRange(slot) || dist < 30) return Infinity;
      let tof = dist / (d.speed + 1e-3);
      _aim.copy(t.vel).sub(o.vel).multiplyScalar(tof).add(t.pos);
      tof = _aim.distanceTo(pos) / d.speed;
      _aim.copy(t.vel).sub(o.vel).multiplyScalar(tof).add(t.pos);
      out.subVectors(_aim, pos).normalize();
      return Math.acos(clamp(out.dot(o.state.fwd), -1, 1));
    };
    let best: Aircraft | null = null, bestA = 2 * ASSIST;
    const cand = o.target && o.target.active && this.canTarget(o.target, slot) ? [o.target, ...sim.hostilesOf(o)] : sim.hostilesOf(o);
    for (const t of cand) {
      if (!t.active || !this.canTarget(t, slot)) continue;
      const a = leadDir(t, _tmp2);
      if (a < bestA) { bestA = a; best = t; }
      if (t === o.target && best === t) break;      // 選定的目標在範圍內：優先
    }
    if (best && lineOfSight(pos.x, pos.y, pos.z, best.pos.x, best.pos.y, best.pos.z)) {
      leadDir(best, _tmp2);
      if (bestA <= ASSIST) dir.copy(_tmp2);
      else rotateToward(dir, _tmp2, ASSIST);
      if (!o.isPlayer) { const e = (0.25 + 0.6 / Math.max(0.2, o.aiAccuracy)) * DEG; dir.x += rand(-1, 1) * e; dir.y += rand(-1, 1) * e; dir.z += rand(-1, 1) * e; dir.normalize(); }
    }
    const vel = dir.multiplyScalar(d.speed * this.mslSpeedMul).add(o.vel);
    sim.slugs.push({ pos, prev: pos.clone(), vel, age: 0, owner: o, alive: true, def: d, start: pos.clone() });
    sim.emit({ type: 'rail', owner: o, pos: pos.clone(), dir: vel.clone().normalize() });
  }

  /** 發射目前選定兵裝。回傳實際發射數（0 = 無法發射） */
  fire(sim: Sim): number {
    const o = this.owner, cur = this.current;
    if (o.plasmaOn) return 0;      // 第 41.47 版：電漿匿蹤中只能用機砲（自己的雷達尋標也受干擾）
    if (cur.def.kind === 'laser') return 0;      // 戰術雷射由 updateLaser 處理（按住照射）
    // 第 44.19 版：26 款原創特殊兵裝（見 game/SpecialWeapons.ts）：成功發動才扣一發、開始冷卻；已部署的再按一次由兵裝自己處理（不耗彈）
    if (cur.def.kind === 'sw') {
      if (cur.ammo <= 0 || cur.rails[0] > 0) {
        if (sim.sw.effects.some((e) => e.alive && e.owner === o && e.wid === cur.def.id && e.press)) { sim.sw.activate(o, cur.def.id); return 0; }
        if (o.isPlayer) sim.emit({ type: 'noFire', reason: cur.ammo <= 0 ? 'EMPTY' : 'RELOADING' }); return 0;
      }
      if (!sim.sw.activate(o, cur.def.id)) return 0;
      cur.ammo--; cur.rails[0] = cur.def.reload;
      return 1;
    }
    let ready = this.readyRails(cur);
    if (ready <= 0) { if (o.isPlayer) sim.emit({ type: 'noFire', reason: cur.ammo <= 0 ? 'EMPTY' : 'RELOADING' }); return 0; }
    if (cur.def.kind === 'rail') {
      if (this.burst) return 0;
      const idx = this.nextReadyRail(cur); if (idx < 0) return 0;
      cur.rails[idx] = cur.def.reload;
      this.burst = { slot: cur, left: cur.def.burst || 1, t: 0 };
      return 1;
    }
    const locked = this.locks.filter((l) => l.locked).map((l) => l.target);
    const targets: (Aircraft | null)[] = cur.def.multiLock > 1 ? (locked.length ? locked.slice(0, ready) : [null]) : [locked[0] || null];
    let n = 0;
    for (const t of targets) {
      const idx = this.nextReadyRail(cur);
      if (idx < 0 || cur.ammo <= 0) break;
      cur.rails[idx] = cur.def.reload; cur.ammo--;
      const py = o.def.visualEffectsAnchors.pylons;
      const p = py[(this.railToggle++) % py.length];
      const pos = new THREE.Vector3(p[0], p[1] - 0.6, p[2]).multiplyScalar(o.def.scale).applyQuaternion(o.state.quat).add(o.pos);
      const def = this.mslSpeedMul !== 1 ? { ...cur.def, speed: cur.def.speed * this.mslSpeedMul, accel: cur.def.accel * this.mslSpeedMul } : cur.def;
      const m = new Missile(def, o, t, pos, sim);
      sim.missiles.push(m);
      o.stats.mslFired++;
      sim.emit({ type: 'launch', owner: o, missile: m, weapon: cur.def });
      n++;
    }
    return n;
  }
  private nextReadyRail(s: WeaponSlot) { for (let i = 0; i < s.rails.length; i++) if (s.rails[i] <= 0) return i; return -1; }
}

export interface Bullet { pos: THREE.Vector3; prev: THREE.Vector3; vel: THREE.Vector3; age: number; owner: Aircraft; alive: boolean }
/** 電磁砲彈 */
export interface Slug extends Bullet { def: WeaponDefinition; start: THREE.Vector3 }

export class Flare {
  id = nextEntityId();
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  age = 0; alive = true;
  constructor(public owner: Aircraft) {}
  update(dt: number) {
    this.age += dt;
    this.vel.multiplyScalar(Math.exp(-1.6 * dt));
    this.vel.y -= 9.81 * 0.7 * dt;
    this.pos.addScaledVector(this.vel, dt);
    if (this.age > FLARE.life || this.pos.y < terrainHeightAt(this.pos.x, this.pos.y, this.pos.z)) this.alive = false;
  }
}

/** CountermeasureSystem：施放熱焰彈，對追蹤自己的每枚飛彈各自判定是否被誘騙（不保證成功） */
export function deployFlares(ac: Aircraft, sim: Sim, protect: Aircraft | null = null): boolean {
  if (ac.flares <= 0 || ac.flareCooldown > 0 || !ac.active) return false;
  ac.flares--; ac.flareCooldown = FLARE.cooldown; ac.stats.flaresUsed++;
  const spawned: Flare[] = [];
  for (let i = 0; i < 4; i++) {
    const f = new Flare(ac);
    f.pos.copy(ac.pos).addScaledVector(ac.state.up, -2);
    const side = (i % 2 ? 1 : -1) * (30 + i * 12);
    f.vel.copy(ac.vel).multiplyScalar(0.55).addScaledVector(ac.state.right, side).addScaledVector(ac.state.up, -35 - i * 6);
    sim.flares.push(f); spawned.push(f);
  }
  for (const m of sim.missiles) {
    if (!m.alive) continue;
    // 掩護：僚機貼在被保護的飛機附近（1,500 公尺內）放熱焰彈，追那架飛機的飛彈也有機會被誘開（效果打八折）
    const cover = !!protect && m.target === protect && protect.active && ac.pos.distanceToSquared(protect.pos) < 2500 * 2500;
    if (m.target !== ac && !cover) continue;
    const d = m.pos.distanceTo(cover ? protect!.pos : ac.pos);
    let chance = FLARE.baseDecoyChance * (1 - m.def.flareResist) * (cover ? 0.8 : 1);
    if (m.owner.faction === 'ally' && sim.inEcm(ac.pos)) chance *= GROUND.ship.ecmFlare;      // 我方 ECM 範圍內：敵機的熱焰彈比較騙不走我方飛彈
    if (d < FLARE.tooLateDistance) chance *= 0.25;         // 太晚才放
    else if (d > 2200) chance *= 0.7;                      // 太早放，飛彈有機會重新辨識
    if (Math.random() < chance) {
      m.decoy = spawned[Math.floor(Math.random() * spawned.length)];
      m.target = null;
      if (m.owner.isPlayer || ac.isPlayer || cover) sim.emit({ type: 'decoyed', missile: m, by: ac, cover });
    }
  }
  sim.emit({ type: 'flare', owner: ac });
  return true;
}

/**
 * Missile + MissileGuidance：每枚飛彈有自己的世界座標、速度、轉向率、推進與追蹤狀態。
 * 可能追不上（轉向率、能量不足）、失鎖（超出尋標器視角）、被熱焰彈誘騙、撞地或擊中途中其他敵機。
 */
const _off = new THREE.Vector3(), _seg = new THREE.Vector3(), _swp = new THREE.Vector3();
export class Missile {
  id = nextEntityId();
  pos = new THREE.Vector3();
  prev = new THREE.Vector3();
  dir = new THREE.Vector3();
  speed: number;
  age = 0;
  alive = true;
  decoy: Flare | null = null;
  guided: boolean;
  outcome: 'flying' | 'hit' | 'miss' | 'decoyed' | 'lost' | 'ground' = 'flying';
  hitPart = '';       // 命中的部位：cockpit／fuselage／wing／tail
  firstTarget: Aircraft | null = null;      // 發射時的目標（被誘開後 target 會清掉）
  /**
   * 「被閃過」的飛彈（第 41.9 版）：僚機打敵方王牌的飛彈照常緊追，但瞄準目標旁邊十幾公尺的位置，
   * 最後從機身旁邊擦過去、不引爆，看起來像是被王牌閃掉。
   *   Tyrant：每一發依「僚機對 Tyrant」的命中率決定是不是真的會打中（預設 0.05）；其他敵方王牌一律擦過（留給玩家）。
   */
  feint: { side: THREE.Vector3; miss: number } | null = null;
  /** SAAM 近炸時的傷害比例（顯示用） */
  proxMul = 0;
  /** 已經飛了多遠（公尺） */
  flown = 0;
  /** 第 43.46 版：必中（導引不受 AI 命中率削弱，追得更緊） */
  sure = false;
  /** 45.54：第三關友軍打 Hastur：失去導引的距離（0 = 還沒決定） */
  dudR = 0;

  constructor(public def: WeaponDefinition, public owner: Aircraft, public target: Aircraft | null, pos: THREE.Vector3, sim?: Sim) {
    this.pos.copy(pos); this.prev.copy(pos);
    this.dir.copy(owner.state.fwd);
    this.speed = owner.state.speed + 20;
    this.guided = !!target; this.firstTarget = target;
    if (target && (sim ? sim.wingFeints(target) : target.ace && target.faction === 'enemy') && owner.faction === 'ally' && !owner.isPlayer) {
      const hitP = target.pilot === 'TYRANT' ? clamp(owner.aiAccuracy, 0, 1) : 0;
      if (Math.random() >= hitP) {
        const side = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
        if (side.lengthSq() < 1e-4) side.set(1, 0.3, 0);
        this.feint = { side: side.normalize(), miss: target.radius + 9 + Math.random() * 8 };
      }
    }
  }

  /** 第 41.68 版：MPBM 的廣域爆炸：半徑內所有敵對目標（飛機、地面、艦艇）依距離受傷；不傷自己與友軍 */
  private burst(sim: Sim, why: Missile['outcome']) {
    const d = this.def, R = d.burstRadius || 0, bd = [d.damage, d.burstDmg ? d.burstDmg[1] : d.damage * 0.4];      // 第 41.86 版：爆心傷害 = 參數面板的「傷害」（原本用固定的 burstDmg，面板改傷害沒有效果）
    this.alive = false;
    if (d.nuke) { sim.nukeStrike(this.pos, this.owner, d); this.outcome = why === 'hit' ? 'hit' : why; this.hitPart = 'burst'; return; }      // 第 41.73 版：核彈：傷害由衝擊波掃過時計算（Sim.nukeStrike）
    sim.emit({ type: 'explosion', pos: this.pos.clone(), size: 3, missile: true, mpbm: R, owner: this.owner });
    let hits = 0;
    for (const ac of sim.hitList.length ? sim.hitList : sim.aircraft) {
      if (!ac.active || ac.faction === this.owner.faction) continue;
      if (sim.aceImmuneTo(ac, this.owner)) continue;
      const dist = Math.max(0, this.pos.distanceTo(ac.pos) - ac.radius * 0.5);
      if (dist > R) continue;
      hits++;
      sim.damage(ac, bd[0] + (bd[1] - bd[0]) * clamp(dist / R, 0, 1), this.owner, d.name, 'burst');
    }
    if (hits) { this.outcome = 'hit'; this.hitPart = 'burst'; this.owner.stats.mslHits++; } else this.outcome = why === 'hit' ? 'miss' : why;
  }

  /** 第 44.19 版（特殊兵裝）：被 PARADOX 暫停的秒數；命中的對象（FROST 等命中後效果用） */
  swSuspend = 0;
  hitAc: Aircraft | null = null;
  update(dt: number, sim: Sim) {
    if (this.swSuspend > 0) { this.swSuspend -= dt; this.prev.copy(this.pos); return; }      // 暫停：移動、壽命、導引全部停住
    this.age += dt;
    const d = this.def;
    if (this.age < d.burnTime) this.speed = Math.min(Math.max(d.speed, this.speed), this.speed + d.accel * dt);
    else this.speed -= (18 + 0.00004 * this.speed * this.speed) * dt;

    // ---- 導引 ----
    if (this.target && !this.target.active) { this.target = null; this.outcome = 'lost'; }
    // 第 41.45 版：匿蹤機從雷達上消失（玩家的飛彈：HUD 框已消失；其他：消失中）→ 追蹤性武器失去目標，之後直線飛行
    const tg = this.target;
    if (tg && tg.faction !== this.owner.faction && (this.owner.isPlayer ? tg.hidden : tg.cloakT > 0) && !sim.hasturDodges(tg, this.owner)) { sim.emit({ type: 'missileLost', missile: this }); this.target = null; this.outcome = 'lost'; this.feint = null; }
    if (this.decoy && !this.decoy.alive) { this.decoy = null; this.outcome = 'decoyed'; }
    const tp = this.decoy ? this.decoy.pos : this.target ? this.target.pos : null;
    if (tp) {
      _los.subVectors(tp, this.pos);
      const dist = _los.length();
      _los.multiplyScalar(1 / Math.max(dist, 0.01));
      const off = Math.acos(clamp(_los.dot(this.dir), -1, 1));
      // 45.54（使用者指定）：第三關友軍打 Hastur 的飛彈：前段照常導引，接近到 dudR（140～360 m）時失去導引，偏開幾度後直線飛走（不引爆）
      const dodge = !!this.target && !this.decoy && sim.hasturDodges(this.target, this.owner);      // 一路緊追（不因視角／隱形提早失鎖），最後才失去導引
      if (dodge) {
        if (this.dudR === 0) this.dudR = 140 + Math.random() * 220;
        if (dist < this.dudR) {
          _off.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
          _off.addScaledVector(this.dir, -_off.dot(this.dir));
          if (_off.lengthSq() < 1e-6) _off.set(0, 1, 0);
          rotateToward(this.dir, _aim.copy(this.dir).addScaledVector(_off.normalize(), Math.tan((4 + Math.random() * 4) * DEG)).normalize(), 20 * DEG);
          this.target = null; this.outcome = 'lost';
        }
      }
      if (!this.target && !this.decoy) { /* 失去導引：直線飛行 */ }
      else if (this.age > 0.5 && off > d.seekerFov * DEG && !dodge) {
        // 目標離開尋標器視角 → 失鎖，之後直線飛行
        if (this.target) sim.emit({ type: 'missileLost', missile: this });
        this.target = null; this.decoy = null; this.outcome = 'lost';
      } else {
        if (this.target) {
          const tgo = clamp(dist / Math.max(this.speed, 150), 0, 3.5);
          _aim.copy(this.target.vel).multiplyScalar(tgo * 0.92).add(tp);
          if (this.feint && !this.decoy) {
            // 瞄準目標旁邊：取垂直於視線的偏移，擦身距離 = 機身半徑 + 9～17 公尺
            _off.copy(this.feint.side).addScaledVector(_los, -this.feint.side.dot(_los));
            if (_off.lengthSq() > 1e-6) _aim.addScaledVector(_off.normalize(), this.feint.miss);
          }
          _aim.sub(this.pos).normalize();
        } else _aim.copy(_los);
        const authority = clamp(this.speed / d.speed, 0.5, 1) * (this.age < 0.3 ? 0.2 : 1);
        let homing = this.target && this.target.isPlayer ? sim.diff.homingVsPlayer : 1;       // 低難度時追玩家的飛彈較遲鈍
        // AI 命中率倍率（打敵方王牌的僚機飛彈例外：照常緊追，命中與否由 feint 決定）
        const vsAce = !!this.firstTarget && sim.wingFeints(this.firstTarget) && this.owner.faction === 'ally';
        if (!this.owner.isPlayer && !vsAce && !this.sure) homing *= Math.pow(clamp(this.owner.aiAccuracy, 0.03, 1.6), 1.2);
        if (this.sure) homing = Math.max(homing, 3);
        if (dodge) homing = Math.max(homing, 2.5);      // 45.54：看起來是真的追得上，最後一刻才失去導引      // 第 43.46 版：必中（第二關最後階段僚機拆 CIWS：只看 CIWS 攔不攔得下）
        if (this.owner.faction === 'ally' && this.target && sim.inEcm(this.target.pos)) homing *= GROUND.ship.ecmHoming;      // 我方艦艇的 ECM 範圍內：我方飛彈追得更緊
        if (this.target && this.target.faction !== this.owner.faction && sim.isStealth(this.target)) homing *= COMMON.stealthHoming;      // 第 41.45 版：追匿蹤機的飛彈追蹤力下降（預設 -25%）
        // 第 41.4 版：閃躲倍率不再削弱追它的飛彈；改成 AI 閃飛彈的飛行技巧（AIController 的 evade）
        const turned = rotateToward(this.dir, _aim, d.turnRate * DEG * authority * homing * dt);
        this.speed -= turned * this.speed * 0.32 * clamp(30 / d.turnRate, 0.25, 1);   // 轉向耗能（高機動飛彈每度耗能較少）
      }
    }
    this.prev.copy(this.pos);
    this.pos.addScaledVector(this.dir, this.speed * dt);
    this.flown += this.speed * dt;
    if (d.maxRange && this.flown >= d.maxRange) { if (d.burstRadius) { this.burst(sim, this.outcome === 'flying' ? 'miss' : this.outcome); return; } this.alive = false; if (this.outcome === 'flying') this.outcome = 'miss'; sim.emit({ type: 'explosion', pos: this.pos.clone(), size: 0.35, missile: true }); return; }      // 第 41.74 版：最大飛行距離

    // ---- 近炸引信：對途中任何敵對飛機（與地面、艦艇單位）都有效 ----
    if (!(this as any).swNoHit) for (const ac of sim.hitList.length ? sim.hitList : sim.aircraft) {      // 第 44.19 版：swNoHit = 不會碰到東西就爆（REQUIEM 的母彈）
      if (!ac.active || ac.faction === this.owner.faction) continue;
      if (sim.aceImmuneTo(ac, this.owner)) continue;      // 僚機對敵方王牌只是佯攻：飛彈會擦身而過，不會引爆
      if (this.feint && ac === this.firstTarget) continue;      // 「被閃過」的飛彈：從目標旁邊擦過，不對它引爆
      // 第 42 版：鎖定 Stingray 的某個部件時，飛彈只對那個部件引爆（不會先撞上機身的命中判定球或旁邊的砲座，否則從後方永遠打不到機身中段的部件）
      { const tb = this.target as any; if (tb && tb.bossPart && !tb.isHull && tb.active && ac !== this.target && (ac as any).bossPart) continue; }
      // 第 45.15 版（使用者：ANZU 不論哪個階段都有碰撞，劇情迫使它現身之前飛彈也不能穿過去）：ANZU 的部件與命中判定球一律照實際碰撞引爆（隱形只影響鎖定）
      if (!(ac as any).bossPart && !ac.cloakManual && (this.owner.isPlayer ? ac.hidden : ac.cloakT > 0)) continue;      // 第 41.45 版（第 42 版：Stingray 隱形中鎖不到，但實際碰到照樣引爆）：從雷達上消失的匿蹤機，近炸引信也感應不到
      // 第 42.7 版：護衛中的 UAV 用身體擋飛彈——對瞄準 Stingray 的飛彈，感應範圍加大 60 m
      const tgB = (this.target || this.firstTarget) as any;      // 瞄準 Stingray 的飛彈（Stingray 隱形時目標會掉，仍算）
      const guardR = (ac as any).s2Guard && tgB && tgB.bossPart ? 120 : 0;
      if (segmentSphere(this.prev, this.pos, ac.pos, d.fuseRadius + ac.radius * 0.5 + guardR)) {
        if (d.burstRadius) { this.burst(sim, 'hit'); return; }
        this.alive = false; this.outcome = 'hit';
        this.owner.stats.mslHits++;
        sim.emit({ type: 'explosion', pos: this.pos.clone(), size: 1, missile: true, hitUnit: ac } as any);      // 45.44：hitUnit（打在任務線會議中心身上的不重複算建築損傷）
        // 命中部位決定傷害：機艙 100%（完全命中）、機身 70%、機尾 50%、機翼 35%
        this.hitPart = (ac as any).ground ? '' : hitZone(ac, this.prev, this.dir); this.hitAc = ac;
        sim.damage(ac, d.damage * (HIT_ZONES[this.hitPart] ?? 1) * (ac === this.target || !this.target ? 1 : 0.85), this.owner, d.name, this.hitPart);
        return;
      }
    }
    // ---- MPBM：沒有直接碰到，但這一步經過離目標最近的位置、而且在爆炸半徑內 → 在那一點引爆 ----
    if (d.burstRadius && this.target && this.target.active && !this.feint && this.age > 0.4) {
      _seg.subVectors(this.pos, this.prev);
      const L2 = _seg.lengthSq();
      const u = L2 > 1e-6 ? clamp(_off.subVectors(this.target.pos, this.prev).dot(_seg) / L2, 0, 1) : 1;
      if (u < 1) {
        _off.copy(this.prev).addScaledVector(_seg, u);
        if (_off.distanceTo(this.target.pos) < (d.nuke ? 150 : d.burstRadius) + this.target.radius * 0.5) { this.pos.copy(_off); this.burst(sim, 'hit'); return; }      // 核彈：在目標 150 m 內最接近的那一刻引爆
      }
    }
    // ---- 近炸破片（SAAM）：沒有直接命中，但這一步經過離目標最近的位置、而且在近炸半徑內 → 在那一點自爆 ----
    if (d.proxRadius && this.target && this.target.active && !this.feint && this.age > 0.4 && !sim.aceImmuneTo(this.target, this.owner)) {
      const tp2 = this.target.pos;
      _seg.subVectors(this.pos, this.prev);
      const L2 = _seg.lengthSq();
      const u = L2 > 1e-6 ? clamp(_off.subVectors(tp2, this.prev).dot(_seg) / L2, 0, 1) : 1;
      if (u < 1) {                                         // 最接近的點在這一步之內（不是還在接近中）
        _off.copy(this.prev).addScaledVector(_seg, u);
        const dist = _off.distanceTo(tp2);
        // 45.58：隔著山體（一邊在觀音山隧道裡、一邊在外面）不會近炸
        if (dist < d.proxRadius && (terrainMap() !== 'D03' || tunnelBlastDist(_off.x, _off.y, _off.z, tp2.x, tp2.y, tp2.z, true) < d.proxRadius * 1.5)) {
          const hitR = d.fuseRadius + this.target.radius * 0.5, pd = d.proxDmg || [0.5, 0.1];
          const f = clamp((dist - hitR) / Math.max(1, d.proxRadius - hitR), 0, 1);
          this.proxMul = pd[0] + (pd[1] - pd[0]) * f;
          this.pos.copy(_off); this.alive = false; this.outcome = 'hit'; this.hitPart = 'prox';
          this.owner.stats.mslHits++;
          sim.emit({ type: 'explosion', pos: this.pos.clone(), size: 1.15, missile: true, hitUnit: this.target } as any);
          this.hitAc = this.target; sim.damage(this.target, d.damage * this.proxMul, this.owner, d.name, 'prox');
          return;
        }
      }
    }
    if (this.decoy && this.pos.distanceToSquared(this.decoy.pos) < 40 * 40) {
      if (d.burstRadius) { this.burst(sim, 'decoyed'); return; }
      this.alive = false; this.outcome = 'decoyed';
      sim.emit({ type: 'explosion', pos: this.pos.clone(), size: 0.6, missile: true });
      return;
    }
    let topH = sim.solidTop(this.pos.x, this.pos.y, this.pos.z);      // 45.28：橋照立體形狀；45.44：國際會議中心也會撞
    // 45.81（導演回報：建築打不到）：一步之間穿過的建築、橋墩、起重機：在撞到的那一點爆炸
    if (this.pos.y > topH + 1 && sim.sweepSolid && sim.sweepSolid(this.prev, this.pos, _swp) >= 0) { this.pos.copy(_swp); topH = Math.max(this.pos.y - 1, sim.solidTop(this.pos.x, this.pos.y, this.pos.z)); }
    if (this.pos.y <= topH + 1) {
      // 第 45.28 版：從上方穿過屋頂／橋面 → 貼在頂端爆炸；從側面撞進建築、橋塔、斜張索 → 在飛彈實際的位置爆炸（原本一律搬到頂端）
      this.pos.y = this.prev.y >= topH - 1 ? topH + (d.burstRadius ? 2 : 1) : Math.max(this.pos.y, groundHeight(this.pos.x, this.pos.z) + (d.burstRadius ? 2 : 1));
      if (d.burstRadius) { this.burst(sim, 'ground'); return; }
      this.alive = false; this.outcome = 'ground';
      sim.emit({ type: 'explosion', pos: this.pos.clone(), size: 0.8, missile: true });
      return;
    }
    if (this.age > d.life || (this.age > d.burnTime && this.speed < 230)) {     // 推進結束後速度過低才自毀（低速發射不可立刻自毀）
      if (d.burstRadius) { this.burst(sim, this.outcome === 'flying' ? 'miss' : this.outcome); return; }
      this.alive = false; if (this.outcome === 'flying') this.outcome = 'miss';
      sim.emit({ type: 'explosion', pos: this.pos.clone(), size: 0.35, missile: true });
    }
  }
}

/** 機砲提前量：回傳應瞄準的世界座標（考慮彈速、飛行時間與相對運動） */
export function gunLeadPoint(shooter: Aircraft, target: Aircraft, out: THREE.Vector3): number {
  let t = 0;
  out.copy(target.pos);
  for (let i = 0; i < 3; i++) {
    t = out.distanceTo(shooter.pos) / GUN.bulletSpeed;
    out.copy(target.vel).sub(shooter.vel).multiplyScalar(t).add(target.pos);
  }
  return t;
}

const _g1 = new THREE.Vector3(), _g2 = new THREE.Vector3(), _pv = new THREE.Vector3(), _pw = new THREE.Vector3(), _pq = new THREE.Quaternion(), _ph = new THREE.Vector3();
/**
 * 目標 t 秒後的位移（第 41.3 版）。原本用「速度 × t + 加速度 × t² / 2」，目標在轉彎時，
 * 這個二次式在一秒以上就明顯偏到彎道外側（實測 1,400 m 的命中率只有三成多）。
 * 現在把加速度拆成「改變方向」（轉彎率）和「沿著航向的加減速」，照等速轉彎的圓弧推算，分 8 段積分。
 */
export function predictDisp(target: Aircraft, t: number, out: THREE.Vector3): THREE.Vector3 {
  const v = target.vel, a = target.accel, vv = v.lengthSq();
  if (vv < 25 || t <= 0) return out.copy(v).multiplyScalar(t).addScaledVector(a, 0.5 * t * t);
  _pw.crossVectors(v, a).multiplyScalar(1 / vv);                 // 角速度（rad/s，方向 = 轉軸）
  const w = _pw.length(), at = a.dot(v) / Math.sqrt(vv);         // 沿航向的加減速
  if (w > 1e-6) _pw.multiplyScalar(1 / w);
  const n = 8, h = t / n;
  out.set(0, 0, 0); _pv.copy(v);
  if (w > 1e-6) _pq.setFromAxisAngle(_pw, w * h);
  for (let i = 0; i < n; i++) {
    out.addScaledVector(_pv, h * 0.5);
    if (w > 1e-6) _pv.applyQuaternion(_pq);
    _ph.copy(_pv).normalize(); _pv.addScaledVector(_ph, at * h);
    out.addScaledVector(_pv, h * 0.5);
  }
  return out;
}
/**
 * 機砲射擊解（含目標加速度的二階預測）。
 * - lead：應該讓機鼻指向的世界座標（砲彈與目標會在這裡相遇）
 * - pip：機砲準星的世界座標。它代表「現在開火，砲彈飛到目標距離時，相對於目標會落在哪裡」；
 *        把準星壓在目標上就會命中（AC 系列的機砲準星用法）
 * 回傳砲彈飛行時間。
 */
export function gunSolution(shooter: Aircraft, target: Aircraft, lead: THREE.Vector3, pip?: THREE.Vector3): number {
  let t = target.pos.distanceTo(shooter.pos) / GUN.bulletSpeed;
  for (let i = 0; i < 4; i++) {
    predictDisp(target, t, lead);
    lead.addScaledVector(shooter.vel, -t).add(target.pos);
    t = lead.distanceTo(shooter.pos) / GUN.bulletSpeed;
  }
  if (pip) {
    // 砲彈在 t 秒後的位置（相對於射手慣性系）= 射手位置 + 機鼻方向 × 彈速 × t；減去目標在這段時間的位移，就是準星相對目前目標的位置
    _g1.copy(shooter.state.fwd).multiplyScalar(GUN.bulletSpeed * t).add(shooter.pos);       // 砲彈位置（已扣掉射手自身速度）
    _g2.subVectors(lead, target.pos);                                                        // 目標在 t 秒內的相對位移
    pip.copy(_g1).sub(_g2);
  }
  return t;
}

const _ho = new THREE.Vector3(), _hd = new THREE.Vector3(), _hq = new THREE.Quaternion();
/**
 * 判定飛彈打中機體的哪個部位。把機體近似成一個橢球（左右為翼展、前後為機身長），
 * 取飛彈航線最先碰到橢球的那一點（沒有穿過橢球的近炸，取航線上離機體最近的點），再依它在機體座標中的位置分類：
 * 橫向偏離機身 → 機翼；靠前 → 機艙；靠後 → 機尾；其餘 → 機身。
 * 因此從正後方追尾的飛彈多半打在機尾、對頭多半打在機艙、側面多半打在機翼。
 */
export function hitZone(ac: Aircraft, prev: THREE.Vector3, dir: THREE.Vector3): string {
  const R = ac.radius, ax = 0.78 * R, ay = 0.3 * R, az = R;
  _hq.copy(ac.state.quat).invert();
  _ho.subVectors(prev, ac.pos).applyQuaternion(_hq);      // 機體座標：x 右、y 上、z 向後
  _hd.copy(dir).applyQuaternion(_hq);
  const ox = _ho.x / ax, oy = _ho.y / ay, oz = _ho.z / az, dx = _hd.x / ax, dy = _hd.y / ay, dz = _hd.z / az;
  const a = dx * dx + dy * dy + dz * dz, b = 2 * (ox * dx + oy * dy + oz * dz), c = ox * ox + oy * oy + oz * oz - 1;
  const disc = b * b - 4 * a * c;
  const t = disc >= 0 ? Math.max(0, (-b - Math.sqrt(disc)) / (2 * a)) : Math.max(0, -b / (2 * a));
  const x = Math.abs(_ho.x + _hd.x * t) / R, z = (_ho.z + _hd.z * t) / R;
  if (x > 0.28) return 'wing';
  if (z < -0.25) return 'cockpit';
  if (z > 0.45) return 'tail';
  return 'fuselage';
}
