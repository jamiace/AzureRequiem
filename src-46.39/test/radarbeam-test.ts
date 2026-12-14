// 第 44.47 版：雷達紅線 vs 畫面上的光束（照 StingrayView 的做法重算）
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true;
const s2: any = sim.s2;
s2.debugStage(4); s2.warnGot = true;
const V = { on: false, aim: new THREE.Vector3(), o: new THREE.Vector3(), d: new THREE.Vector3(), endAt: -1 };
let both = 0, worst = 0, n = 0;
for (let i = 0; i < 30 * 240; i++) {
  sim.cine = null;
  if (i % 30 === 0) sim.place(sim.player, s2.pos.x + 3000, s2.pos.y - 300, s2.pos.z + 6000, 0);
  sim.step(1 / 30);
  for (const e of sim.events as any[]) if (e.type === 's2beam') { if (e.phase === 'fire') { V.on = true; V.aim.copy(s2.beam.aimPoint); V.endAt = -1; } else if (e.phase === 'end' && V.on && V.endAt < 0) V.endAt = sim.time; }
  sim.events.length = 0;
  if (V.on) { s2.beamLineTo(V.aim, V.o, V.d); if (V.endAt >= 0 && sim.time - V.endAt > 8) V.on = false; }
  const radar = s2.beamWarned && (s2.beam.firing || (s2.countdown !== null && s2.beam.charge > 0));
  if (radar && V.on && V.endAt < 0) { both++; const a = Math.atan2(V.d.x, V.d.z) - Math.atan2(s2.beam.dir.x, s2.beam.dir.z); const deg = Math.abs(((a * 180 / Math.PI) + 540) % 360 - 180); worst = Math.max(worst, deg); if (deg > 5 && n++ < 8) console.log('t', sim.time.toFixed(1), 'seq', s2.seq, 'firing', s2.beam.firing, 'fadeAge', V.endAt < 0 ? 'firing' : (sim.time - V.endAt).toFixed(1), 'angle diff', deg.toFixed(1), 'locked', s2.beamLocked); }
}
console.log('frames both visible', both, 'worst deg', worst.toFixed(1));
console.log('rec beams', (sim as any).rec?.beams?.length, (sim as any).rec?.beams?.[0]?.t.length);
