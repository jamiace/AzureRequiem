// 第 44.43 版：headless 每幀計時（sim.step + radio），找敵機進入 40000/35000 ft、HUD 方框出現時的 CPU 尖峰；同時檢查第二關接手後還有沒有敵機以 RAVEN 1 為目標
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const M = process.argv[2] || 'D02';
const r = defaultRoster(); (r.settings as any).mission = M; if (M === 'D02') r.waves = mission2Waves(); r.settings.altitude = Math.round(15000 * 0.3048);
const sim = new Sim(r); sim.godMode = true;
sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings());
const s2: any = sim.s2;
const DT = 1 / 30, MAXT = Number(process.argv[3] || 900);
const ft = (m: number) => m / 0.3048;
let prevMin = 1e9, bad = 0, ravenBad = 0; const spikes: string[] = [];
while (!sim.result && sim.time < MAXT) {
  const t0 = performance.now();
  sim.step(DT);
  for (const e of sim.events) radio.onEvent(e, sim);
  const evs = sim.events.map((e: any) => e.type).join(',');
  sim.events.length = 0;
  radio.update(DT, sim);
  const ms = performance.now() - t0;
  const pl = sim.player;
  let mn = 1e9; for (const e of sim.enemies) if (e.active) mn = Math.min(mn, ft(e.pos.distanceTo(pl.pos)));
  const cross = [40000, 38000, 35000].filter((b) => prevMin > b && mn <= b);
  if (ms > 6 || cross.length) spikes.push(`${sim.time.toFixed(1)}s ${ms.toFixed(1)}ms min ${mn.toFixed(0)}ft ${cross.length ? 'CROSS ' + cross.join('/') : ''} [${evs}]`);
  prevMin = mn;
  if (s2 && (s2.f.ravenFree || s2.f.ravenPass)) for (const e of sim.enemies) if (e.alive && e.target && e.target.slot === 'raven') { ravenBad++; if (ravenBad < 5) console.log('RAVEN TARGETED after takeover', sim.time.toFixed(1), e.def.id, e.wave); }
  if (s2 && s2.f.ravenFree && !(globalThis as any).rf) { (globalThis as any).rf = 1; console.log('ravenFree at', sim.time.toFixed(1)); }
  if (sim.resupply) { s2.resupplyDone(null, null); }
  if (s2 && s2.stage === 'search' && !(globalThis as any).drain) { (globalThis as any).drain = 1; for (const x of sim.player.weapons.slots) x.ammo = 0; sim.player.weapons.gunAmmo = 3; sim.player.flares = 0; console.log('drained ammo at search', sim.time.toFixed(0)); }
  if (s2 && s2.stage === 'boss' && !(globalThis as any).bs) { (globalThis as any).bs = 1; const w = sim.player.weapons; console.log('boss start', sim.time.toFixed(0), w.slots.map((x: any) => x.def.id + ':' + x.ammo + '/' + x.maxAmmo).join(' '), 'gun', w.gunAmmo, 'flares', sim.player.flares); }
}
console.log(spikes.slice(0, 80).join('\n'));
console.log('frames>6ms', spikes.filter((s) => parseFloat(s.split(' ')[1]) > 6).length, 'ravenBad', ravenBad, 'end', sim.time.toFixed(0), sim.result);
