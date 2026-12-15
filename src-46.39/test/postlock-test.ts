// 鎖定之後：瞄準點、起點、方向、雷達紅線（100,000 ft）遠端各動了多少
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2; s2.debugStage(2);
for (let i = 0; i < 30 * 30 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
const L = 100000 * 0.3048;
for (let k = 0; k < 4; k++) {
  sim.place(sim.player, s2.pos.x + 9000, s2.pos.y + 300, s2.pos.z + 9000, 0);
  s2.beamTarget = sim.player; s2.beamStart(8, 3);
  let a0: any = null, o0: any = null, d0: any = null, f0: any = null, mode = '';
  let maxA = 0, maxO = 0, maxAng = 0, maxF = 0;
  for (let i = 0; i < 30 * 13; i++) {
    sim.step(1 / 30); sim.events.length = 0;
    const b = s2.beam;
    if (s2.beamLocked && !a0) { mode = s2.beamLead ? 'B' : 'A'; a0 = b.aimPoint.clone(); o0 = b.origin.clone(); d0 = b.dir.clone(); f0 = b.origin.clone().addScaledVector(b.dir, L); }
    if (a0 && (b.firing || s2.seq === 'charge')) {
      maxA = Math.max(maxA, a0.distanceTo(b.aimPoint)); maxO = Math.max(maxO, o0.distanceTo(b.origin));
      maxAng = Math.max(maxAng, d0.angleTo(b.dir) * 180 / Math.PI); maxF = Math.max(maxF, f0.distanceTo(b.origin.clone().addScaledVector(b.dir, L)));
    }
    if (a0 && !b.firing && s2.seq !== 'charge') break;
  }
  console.log(`${mode}: after lock — aimPoint moved ${maxA.toFixed(1)} m | origin moved ${(maxO / 1000).toFixed(2)} km | direction turned ${maxAng.toFixed(2)}° | far end of radar line (100,000 ft) moved ${(maxF / 1000).toFixed(2)} km | aim distance ${(a0.distanceTo(o0) / 1000).toFixed(1)} km`);
  for (let i = 0; i < 30 * 8; i++) { sim.step(1 / 30); sim.events.length = 0; }
}
