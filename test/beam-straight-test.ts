declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); r.settings.altitude = Math.round(15000 * 0.3048);
(r.settings as any).d02Search = true;
const sim = new Sim(r); sim.godMode = true;
const s2: any = sim.s2!;
const DT = 1 / 30;
for (let i = 0; i < 30 * 20; i++) { sim.step(DT); sim.events.length = 0; }
sim.cine = null as any; s2.debugStage(4); sim.cine = null as any;
let shots = 0, hits = 0, seen = new Set<number>(), lockL: number[] = [];
const pl = sim.player;
const reset = () => { const b = s2.pos.clone().addScaledVector(s2.fwd, 6000); b.y = s2.pos.y + 300; const side = Math.random() < 0.5 ? 1 : -1; b.x += side * 4000; const hd = Math.random() * 360; sim.place(pl, b.x, b.y, b.z, hd); };
let lastShots = 0;
while (sim.time < 1200 && shots < 25) {
  if (s2.seq === 'charge' && s2.beam.t < DT * 1.5) { reset(); s2.beamTarget = pl; lockL.push(s2.beamLockLeft); }
  sim.step(DT);
  for (const e of sim.events as any[]) { if (e.type === 's2beamHit' && e.target === pl) hits++; }
  sim.events.length = 0;
  if (s2.beam.shots !== lastShots) { lastShots = s2.beam.shots; shots++; const b = s2.beam; const v = pl.pos.clone().sub(b.origin); const al = v.dot(b.dir); const perp = v.clone().addScaledVector(b.dir, -al).length(); console.log(`shot ${shots} tgt ${s2.beamTarget === pl ? 'PLAYER' : s2.beamTarget?.slot} perp ${perp.toFixed(0)} along ${al.toFixed(0)} radius ${(STINGRAY as any).beam.radius.toFixed(0)} plSpd ${pl.state.speed.toFixed(0)} alive ${pl.alive}`); }
  if (sim.result) break;
}
console.log('shots', shots, 'player hits', hits, 'lockLeft samples', [...new Set(lockL.map((x) => x.toFixed(1)))].sort().join(' '));
