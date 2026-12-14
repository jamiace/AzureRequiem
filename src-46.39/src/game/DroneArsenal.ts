import * as THREE from 'three';
import { WEAPONS, GUN, WeaponDefinition } from '../data/weapons';
import { Missile } from '../combat/WeaponSystem';
import { terrainHeight, TERRAIN } from '../world/terrain';
import { COMMON } from '../data/common';
import type { Sim } from './Sim';
import type { Aircraft } from './Aircraft';
import { SW_IDS, isSW } from '../data/specialWeapons';

/**
 * 第 41.37 版：空拍機的武器。空拍機模式（遊戲暫停、所有飛機凍結在空中）下，從空拍機的位置朝畫面中央發射：
 *   機砲、標準飛彈、高速飛彈、QAAM、4AAM、HVAA、SAAM、電磁砲、戰術雷射全部都有，□（R）依序切換；
 *   彈數無限、沒有冷卻。飛彈自動鎖定畫面中央 30° 內最靠近中央的目標（4AAM 最多 4 個）；沒有目標就直線飛出去。
 *   射出去的東西用的是遊戲本來的模擬（命中、傷害、擊墜、爆炸、音效都一樣），擊墜算在玩家身上。
 */
export const DRONE_ARSENAL = ['GUN', 'MSL', 'MSL_HS', 'QAAM', '4AAM', 'HVAA', 'SAAM', 'EML', 'TLS', 'MPBM', 'NUKE', ...SW_IDS];      // 第 44.19 版：加上 26 款原創特殊兵裝
const _d = new THREE.Vector3(), _p = new THREE.Vector3(), _v = new THREE.Vector3(), _q = new THREE.Vector3(), _bd = new THREE.Vector3();

export class DroneArsenal {
  index = 0;
  private gunT = 0;
  private burst: { left: number; t: number } | null = null;
  /** 雷射：按住照射 */
  beam = { on: false, power: 0, start: new THREE.Vector3(), end: new THREE.Vector3(), surf: '' as string, hit: null as Aircraft | null, dmg: 0, dmgT: 0 };
  get id() { return DRONE_ARSENAL[this.index]; }
  get name() { const id = this.id; return id === 'GUN' ? 'GUN' : (WEAPONS as any)[id]?.name || id; }
  /** 第 41.47 版：雷射和平常開飛機一樣——按一下就自動照射 burnTime 秒（不用按住）；換武器就停 */
  laserT = 0;
  cycle() { this.index = (this.index + 1) % DRONE_ARSENAL.length; this.burst = null; this.laserT = 0; }
  reset() { this.burst = null; this.beam.on = false; this.beam.power = 0; this.beam.hit = null; this.laserT = 0; }

  /** 畫面中央附近的目標（依角度與距離），最多 n 個 */
  pick(sim: Sim, pos: THREE.Vector3, dir: THREE.Vector3, def: WeaponDefinition | null, n: number): Aircraft[] {
    const pl = sim.player, out: { a: Aircraft; s: number }[] = [];
    for (const a of sim.targetsOf(pl)) {
      if (!a.active) continue;
      if (def && def.airOnly && (a as any).ground) continue;
      _v.subVectors(a.pos, pos); const dist = _v.length(); if (dist < 30) continue;
      const ang = Math.acos(Math.max(-1, Math.min(1, _v.dot(dir) / dist)));
      if (ang > 0.52) continue;
      out.push({ a, s: ang * 8000 + dist * 0.1 });
    }
    out.sort((x, y) => x.s - y.s);
    return out.slice(0, n).map((x) => x.a);
  }

  /** 每幀呼叫。pos／dir = 空拍機的位置與看的方向；gun = 機砲按住；fire = 發射鍵剛按下；fireHeld = 發射鍵按住 */
  update(dt: number, sim: Sim, pos: THREE.Vector3, dir: THREE.Vector3, gun: boolean, fire: boolean, fireHeld: boolean, sound: (name: string) => void) {
    const pl = sim.player, id = this.id;
    _d.copy(dir).normalize();
    const muzzle = _p.copy(pos).addScaledVector(_d, 4).add(_v.set(0, -1.5, 0));
    // ---- 機砲：按住連射（不論目前選的是什麼）
    if (gun) {
      this.gunT -= dt;
      while (this.gunT <= 0) {
        this.gunT += 1 / GUN.rof;
        const sp = GUN.spread, d = new THREE.Vector3(_d.x + (Math.random() * 2 - 1) * sp, _d.y + (Math.random() * 2 - 1) * sp, _d.z + (Math.random() * 2 - 1) * sp).normalize();
        const p0 = muzzle.clone();
        sim.bullets.push({ pos: p0, prev: p0.clone(), vel: d.multiplyScalar(GUN.bulletSpeed), age: 0, owner: pl, alive: true });
      }
      sound('gunFar');
    } else this.gunT = 0;
    // ---- 電磁砲：三連發
    if (this.burst) {
      this.burst.t -= dt;
      if (this.burst.t <= 0) { this.fireSlug(sim, muzzle); this.burst.left--; this.burst.t = 0.12; if (this.burst.left <= 0) this.burst = null; }
    }
    // ---- 雷射：按住照射
    const B = this.beam;
    if (id === 'TLS' && fire && this.laserT <= 0) this.laserT = ((WEAPONS as any).TLS as WeaponDefinition).burnTime || 6;
    if (id !== 'TLS') this.laserT = 0;
    const laserOn = this.laserT > 0;
    if (this.laserT > 0) this.laserT = Math.max(0, this.laserT - dt);
    if (laserOn && !B.on) { B.on = true; B.power = 0; sim.emit({ type: 'laserStart', owner: pl } as any); }
    if (!laserOn && B.on) { B.on = false; this.flushBeam(sim); sim.emit({ type: 'laserEnd', owner: pl } as any); }
    // 雷射從前下方 30 公尺射出（光束很粗：貼著鏡頭射出會變成占滿畫面的一大團）
    if (B.on) { _q.copy(pos).addScaledVector(_d, 30).add(_v.set(0, -7, 0)); _bd.copy(pos).addScaledVector(_d, 2500).sub(_q).normalize(); this.updateBeam(dt, sim, _q, _bd); }      // 往畫面中央（2.5 公里處）收過去
    else B.power = Math.max(0, B.power - dt * 4);
    if (!fire) return;
    // ---- 發射鍵（剛按下）
    if (id === 'GUN' || id === 'TLS') return;
    const def = (WEAPONS as any)[id] as WeaponDefinition;
    if (def.kind === 'rail') { this.burst = { left: def.burst || 3, t: 0 }; return; }
    // 第 44.19 版：原創特殊兵裝：從空拍機的位置朝畫面中央發動（無限、不冷卻）
    if (isSW(id)) { const tg = this.pick(sim, pos, _d, def, 1)[0] || null; sim.sw.activate(pl, id, { origin: muzzle.clone(), dir: _d.clone(), target: tg, free: true }); sound('click'); return; }
    const n = Math.max(1, def.multiLock || 1);
    const tg = this.pick(sim, pos, _d, def, n);
    const k = Math.max(1, tg.length);
    for (let i = 0; i < (tg.length ? k : 1); i++) {
      const t = tg[i] || null;
      // 多發時左右錯開一點
      const off = new THREE.Vector3((i - (k - 1) / 2) * 3, -2, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-_d.x, -_d.z));
      const m = new Missile(def, pl, t, muzzle.clone().add(off));
      m.dir.copy(_d); m.speed = Math.max(def.speed * 0.45, 220);
      sim.missiles.push(m);
      sim.emit({ type: 'launch', owner: pl, missile: m, weapon: def } as any);
    }
  }
  private fireSlug(sim: Sim, muzzle: THREE.Vector3) {
    const pl = sim.player, def = (WEAPONS as any).EML as WeaponDefinition;
    const p0 = muzzle.clone(), vel = _d.clone().multiplyScalar(def.speed);
    sim.slugs.push({ pos: p0, prev: p0.clone(), vel, age: 0, owner: pl, alive: true, def, start: p0.clone() });
    sim.emit({ type: 'rail', owner: pl, pos: p0.clone(), dir: _d.clone() } as any);
  }
  private flushBeam(sim: Sim) {
    const B = this.beam;
    if (B.hit && B.dmg > 0) sim.damage(B.hit, B.dmg, sim.player, 'TLS');
    B.dmg = 0; B.dmgT = 0; B.hit = null; B.surf = '';
  }
  private updateBeam(dt: number, sim: Sim, muzzle: THREE.Vector3, bd: THREE.Vector3) {
    const B = this.beam, def = (WEAPONS as any).TLS as WeaponDefinition, pl = sim.player;
    B.power = Math.min(1, B.power + dt / 0.35);
    B.start.copy(muzzle);
    const range = def.lockRange * 1.5;
    const surf = (t: number) => { _v.copy(B.start).addScaledVector(bd, t); return _v.y - Math.max(0, terrainHeight(_v.x, _v.z)); };
    let len = range, groundHit = false;
    for (let t = 40; t <= range; t += 40) {
      if (surf(t) < 0) { let lo = t - 40, hi = t; for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; if (surf(m) < 0) hi = m; else lo = m; } len = hi; groundHit = true; break; }
    }
    let hit: Aircraft | null = null, best = len;
    for (const ac of sim.targetsOf(pl)) {
      if (!ac.active) continue;
      _v.subVectors(ac.pos, B.start);
      const along = _v.dot(bd);
      if (along <= 0 || along >= best) continue;
      const perp2 = _v.lengthSq() - along * along, r = (ac.radius * 0.8 + def.fuseRadius + along * 0.004) * Math.sqrt(Math.max(0.01, COMMON.tlsArea));      // 和玩家的雷射一樣（第 41.45 版：面積倍率可調）
      if (perp2 < r * r) { best = along; hit = ac; }
    }
    B.end.copy(B.start).addScaledVector(bd, best);
    B.surf = hit ? 'air' : groundHit ? (TERRAIN.flat || terrainHeight(B.end.x, B.end.z) > 0.5 ? 'ground' : 'sea') : '';
    if (hit !== B.hit) { if (B.hit && B.dmg > 0) sim.damage(B.hit, B.dmg, pl, 'TLS'); B.dmg = 0; B.dmgT = 0; B.hit = hit; }
    if (hit) {
      B.dmg += def.damage * COMMON.tlsDamage * B.power * dt; B.dmgT += dt;
      if (B.dmgT >= 0.1) { sim.damage(hit, B.dmg, pl, 'TLS'); B.dmg = 0; B.dmgT = 0; if (!hit.active) B.hit = null; }
    }
  }
}
