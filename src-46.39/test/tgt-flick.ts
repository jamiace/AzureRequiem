declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); r.settings.altitude = Math.round(15000 * 0.3048);
const sim = new Sim(r); sim.godMode = true;
const demo = process.argv[2] === 'demo';
if (demo) sim.player.ai = new AIController(sim.player, sim, 0, true);
const s2: any = sim.s2!;
for (let i = 0; i < 60; i++) sim.step(1 / 30);
s2.debugAnzuCut ? s2.debugAnzuCut() : s2.debugStage('boss');
let n = 0;
while (sim.time < 200) { sim.step(1 / 30); if (!sim.cine) break; }
console.log('after cine', sim.time.toFixed(1), 'cloaked', s2.cloaked, 'seq', s2.seq, 'cool', s2.coolingCount());
const pl = sim.player; const head = (Math.atan2(s2.fwd.x, -s2.fwd.z) * 180 / Math.PI + 360) % 360;
sim.place(pl, s2.pos.x - s2.fwd.x * 2500, s2.pos.y + Number(process.argv[3] || 500), s2.pos.z - s2.fwd.z * 2500, head);
for (const p of s2.parts) if (p.part === 'ciws') p.icd = sim.time + 30;
pl.target = s2.parts.find((p: any) => p.part === 'ciws');
const ba: number[] = [];
let prev: any = pl.target, flips = 0; const log: string[] = [];
for (let i = 0; i < Number(process.argv[4] || 300); i++) {
  sim.step(1 / 60);
  for (const e of sim.events) if (e.type === 'target' || (e as any).type === 'select') log.push(`${sim.time.toFixed(2)} ev ${e.type}`);
  sim.events.length = 0;
  { const t: any = pl.target; if (t) ba.push(Math.round(t.boxA * 100), t.hidden ? 1 : 0); }
  if (pl.target !== prev) { flips++; if (log.length < 30) log.push(`${sim.time.toFixed(2)} target ${prev?.name}#${prev?.id} -> ${pl.target?.name}#${pl.target?.id} cloaked ${s2.cloaked}`); prev = pl.target; }
}
console.log('flips in 5s', flips, 'boxA/hidden', ba.slice(0, 80).join(',')); console.log(log.join('\n'));
