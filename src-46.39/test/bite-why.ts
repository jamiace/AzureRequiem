declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
const SEEDS = Number(process.argv[2] || 3), T = Number(process.argv[3] || 300);
const H: Record<string, number> = {}; const add = (k: string) => { H[k] = (H[k] || 0) + 1 / 60; };
const _v = new THREE.Vector3();
for (let sd = 0; sd < SEEDS; sd++) {
  let seed = 991 + sd * 131; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const r = defaultRoster(); const p = r.allies.find((a: any) => a.slot === 'player')!; (p as any).sp1 = process.argv[4] || 'TLS'; (p as any).sp2 = process.argv[5] || 'QAAM';
  const sim = new Sim(r); sim.godMode = true; const pl = sim.player; pl.ai = new AIController(pl, sim, 0, true); const ai: any = pl.ai;
  while (sim.time < T && !sim.result) {
    sim.step(1 / 60); sim.events.length = 0;
    const t = pl.target;
    if (!t || !t.active || !sim.enemies.some((e) => e.active)) { add('no enemy / no target'); continue; }
    const R = t.pos.distanceTo(pl.pos); _v.subVectors(t.pos, pl.pos).normalize();
    const AA = Math.acos(Math.max(-1, Math.min(1, _v.dot(t.state.fwd)))), ATA = Math.acos(Math.max(-1, Math.min(1, _v.dot(pl.state.fwd)))), G = Math.abs(t.state.g);
    const band = R < 1100 ? 'R<1.1' : R < 3600 ? 'R1.1-3.6' : R < 8000 ? 'R3.6-8' : 'R>8';
    let k = band + ' ' + ai.state + '/' + ai.note.replace('RESCUE ', '');
    if (band === 'R1.1-3.6') k += ' sel' + pl.weapons.current.def.id + (pl.weapons.readyRails() > 0 ? '' : '(cool)') + (pl.weapons.hasLock(t) ? ' LOCK' : ' nolock');
    if (band === 'R1.1-3.6') k += (ATA > 0.35 ? ' ATA>20' : '') + (AA > 1.75 ? ' frontAspect' : AA < 0.8 ? (R > 2300 ? ' tail>2.3' : ' tailOK') : (R < 1800 ? ' side<1.8' : R > 3000 ? ' side>3' : ' sideOK')) + (G >= 6 ? ' G6+' : '');
    add(k);
  }
}
for (const [k, v] of Object.entries(H).sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(v.toFixed(0).padStart(6), k);
