// 自動飛行 TLS 量測：每次照射期間機頭偏離目標的角度（超過光束半徑 = 照空）、照射當下的 AI 狀態
declare const process: any;
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { laserOrigin, laserHitRadius } from '../src/combat/WeaponSystem';
const SEEDS = Number(process.argv[2] || 3), T = Number(process.argv[3] || 400);
let burns = 0, frames = 0, missFrames = 0, kills = 0; const byState: Record<string, [number, number]> = {}; const worst: string[] = [];
for (let sd = 0; sd < SEEDS; sd++) {
  let seed = 4421 + sd * 77; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const r = defaultRoster(); r.allies[0].sp1 = 'TLS'; r.allies[0].sp2 = '4AAM';
  const sim = new Sim(r); sim.godMode = true;
  const pl = sim.player; pl.ai = new AIController(pl, sim, 0, true);
  const ws = pl.weapons; let was = false, bMiss = 0, bN = 0, bStates = new Set<string>(), tgt: any = null;
  while (sim.time < T && !sim.result) {
    sim.step(1 / 60);
    for (const e of sim.events) if (e.type === 'destroyed' && (e as any).killer === pl && ws.current.def.kind === 'laser') kills++;
    sim.events.length = 0;
    const on = ws.laser.on, ai: any = pl.ai;
    if (on && !was) { burns++; bMiss = 0; bN = 0; bStates = new Set(); tgt = ai.laserTarget; }
    if (on && tgt?.active) {
      const o = laserOrigin(pl, new THREE.Vector3()); const off = new THREE.Vector3().subVectors(tgt.pos, o);
      const along = off.dot(pl.state.fwd), perp = Math.sqrt(Math.max(0, off.lengthSq() - along * along));
      const rad = laserHitRadius(pl, tgt, ws.current.def, along); const miss = along < 0 || perp > rad;
      const st = ai.state + (ai.note ? '/' + ai.note : ''); bStates.add(st);
      const k = byState[ai.state] || (byState[ai.state] = [0, 0]); k[0]++; if (miss) k[1]++;
      frames++; bN++; if (miss) { missFrames++; bMiss++; }
    }
    if (!on && was && bN) worst.push(`${(bMiss / bN * 100).toFixed(0)}% miss over ${bN}f [${[...bStates].join(', ')}]`);
    was = on;
  }
}
console.log(`burns ${burns}, laser kills ${kills}, beam-on-target ${((1 - missFrames / frames) * 100).toFixed(0)}%`);
for (const [s, [n, m]] of Object.entries(byState)) console.log(`  ${s}: ${n} frames, miss ${(m / n * 100).toFixed(0)}%`);
console.log(worst.filter((w) => !w.startsWith('0%')).slice(0, 15).join('\n'));
