// 自動飛行閃飛彈量測：每 7 秒從隨機方向（3～4 km）對玩家射一枚飛彈；統計命中率、閃避時的 G／坡度、閃避中有沒有開火
declare const process: any;
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Missile } from '../src/combat/WeaponSystem';
import { WEAPONS } from '../src/data/weapons';
const SEEDS = Number(process.argv[2] || 3), T = Number(process.argv[3] || 300);
const ph: Record<string, number[]> = {}; let inCone = 0, locked = 0, rails = 0, cur: Record<string, number> = {}; let shot = 0, hit = 0, evN = 0, gSum = 0, gMax = 0, bankSum = 0, bankMax = 0, offSum = 0, firedEv = 0;
for (let sd = 0; sd < SEEDS; sd++) {
  let seed = 991 + sd * 131; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const sim = new Sim(defaultRoster()); sim.godMode = true;
  const pl = sim.player; pl.ai = new AIController(pl, sim, 0, true);
  const DT = 1 / 60; let next = 45; const mine: Missile[] = [];
  while (sim.time < T && !sim.result) {
    sim.step(DT);
    const en = sim.enemies.filter((e) => e.active);
    if (sim.time > next && en.length) {
      next = sim.time + 7;
      const a = Math.random() * Math.PI * 2, d = 3000 + Math.random() * 1000;
      const from = pl.pos.clone().add(new THREE.Vector3(Math.sin(a) * d, (Math.random() - 0.5) * 600, -Math.cos(a) * d));
      const m = new Missile(WEAPONS.MSL, en[0], pl, from, sim); m.dir.subVectors(pl.pos, from).normalize(); m.speed = 300;
      sim.missiles.push(m); sim.emit({ type: 'launch', owner: en[0], missile: m, weapon: WEAPONS.MSL }); mine.push(m); shot++;
    }
    const ai: any = pl.ai;
    if (ai.state === 'evade') {
      { const a = ph[ai.note] || (ph[ai.note] = [0, 0, 0, 0]); a[0]++; a[1] += Math.abs(pl.state.g); if (Math.abs(pl.state.bank) > 100 / 57.3) a[2]++; if (Math.abs(pl.state.g) > 9) a[3]++; }
      evN++; const g = Math.abs(pl.state.g), b = Math.abs(pl.state.bank) * 57.3; gSum += g; gMax = Math.max(gMax, g); bankSum += b; bankMax = Math.max(bankMax, b);
      if (pl.target) { const o = new THREE.Vector3().subVectors(pl.target.pos, pl.pos); if (o.angleTo(pl.state.fwd) < 0.5 && o.length() < pl.weapons.lockRange()) { inCone++; if (pl.weapons.hasLock()) { locked++; if (false) console.log('dbg', ai.note, 'fd', ai.fireDelay?.toFixed(2), 'since', (sim.time - ai.lastLaunch).toFixed(2), 'cmd', pl.cmdFire, 'tgt', pl.target?.callsign, 'locks', pl.weapons.locks.map((l: any) => l.target?.callsign ?? l.callsign ?? '?').join('/'), 'rails', pl.weapons.readyRails(), 'cur', pl.weapons.current.def.id, 'salvo', ai.salvoAt); } if (pl.weapons.readyRails() > 0) rails++; cur[pl.weapons.current.def.id] = (cur[pl.weapons.current.def.id] || 0) + 1; } }
      if (pl.target) offSum += new THREE.Vector3().subVectors(pl.target.pos, pl.pos).normalize().angleTo(pl.state.fwd) * 57.3;
    }
    for (const e of sim.events) if (e.type === 'launch' && (e as any).owner === pl) { (globalThis as any).tot = ((globalThis as any).tot || 0) + 1; if (ai.state === 'evade') firedEv++; }
    sim.events.length = 0;
  }
  for (const m of mine) if (m.outcome === 'hit') hit++;
}
for (const [k, a] of Object.entries(ph)) console.log(k, a[0], 'avgG', (a[1] / a[0]).toFixed(1), 'bank>100°', (a[2] / a[0] * 100).toFixed(0) + '%', 'G>9', (a[3] / a[0] * 100).toFixed(0) + '%'); console.log('total player launches', (globalThis as any).tot); console.log('in cone', inCone, 'locked', locked, 'rails', rails, JSON.stringify(cur)); console.log(`missiles ${shot}, hit ${hit} (${(hit / shot * 100).toFixed(0)}%), evade frames ${evN}, avg G ${(gSum / evN).toFixed(1)} max ${gMax.toFixed(1)}, avg bank ${(bankSum / evN).toFixed(0)}° max ${bankMax.toFixed(0)}°, avg nose-off-target ${(offSum / evN).toFixed(0)}°, launches during evade ${firedEv}`);
