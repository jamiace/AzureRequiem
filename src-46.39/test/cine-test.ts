// 第 43 版演出測試（Node，Radio 也跑：只有字幕，沒有語音）
declare const process: any;
(globalThis as any).Image = class { onload: any; onerror: any; set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const DT = 1 / 60, FT = 0.3048;
const DEBUG = process.argv[2] === 'debug';
const sim = new Sim(defaultRoster());
sim.player.ai = new AIController(sim.player, sim, 0);
sim.godMode = true;
const radio = new Radio(loadSettings());
let lastCine = '', said = '';
const log: string[] = [];
let firstWave = -1, cineFxAt: number[] = [];
while (!sim.result && sim.time < (DEBUG ? 140 : 700)) {
  if (DEBUG && Math.abs(sim.time - (process.argv[3] ? Number(process.argv[3]) : 60)) < DT / 2) log.push(`${sim.time.toFixed(1)} DEBUG ${(sim.story as any).debugCerbCut()}`);
  const pp0 = sim.player.pos.clone(), wp0 = sim.allies.filter((a) => !a.isPlayer && a.active).map((a) => a.pos.clone()), mp0 = sim.missiles.map((m) => m.pos.clone());
  sim.step(DT);
  if (sim.cine && sim.cine.name === 'cerbCut') { const mv = Math.max(sim.player.pos.distanceTo(pp0), ...sim.allies.filter((a) => !a.isPlayer && a.active).map((a, i) => wp0[i] ? a.pos.distanceTo(wp0[i]) : 0), ...sim.missiles.map((m, i) => mp0[i] ? m.pos.distanceTo(mp0[i]) : 0)); (globalThis as any).mvMax = Math.max((globalThis as any).mvMax || 0, mv); }
  for (const e of sim.events) { radio.onEvent(e, sim); if (e.type === 'objective') log.push(`${sim.time.toFixed(1)} OBJ ${(e as any).zh}`); if (e.type === 'wave') { log.push(`${sim.time.toFixed(1)} WAVE ${e.wave}`); if (e.wave === 3) cineFxAt = sim.enemies.filter((x) => x.wave === 3).map((x) => x.cineFx); } }
  sim.events.length = 0;
  radio.update(DT, sim);
  const c = sim.cine ? sim.cine.name + ':' + sim.cine.target.length : '';
  if (c !== lastCine) { log.push(`${sim.time.toFixed(1)} CINE ${c || 'end'}`); lastCine = c; }
  const cur = radio.current ? (radio as any).curItem?.id || '?' : '';
  if (cur && cur !== said) { log.push(`${sim.time.toFixed(1)}   say ${cur}`); }
  said = cur;
  if (sim.wave >= 3 && sim.cine && sim.cine.name === 'cerbCut') { const d = Math.min(...sim.enemies.filter((x) => x.wave === 3 && x.active).map((x) => x.pos.distanceTo(sim.player.pos))) / FT; (globalThis as any).dCut = Math.round(d); const cb = sim.enemies.filter((x) => x.wave === 3 && x.active); const cx = cb.reduce((a, x) => a + x.pos.x, 0) / cb.length, cz = cb.reduce((a, x) => a + x.pos.z, 0) / cb.length; const sp = Math.max(...cb.map((x) => Math.hypot(x.pos.x - cx, x.pos.z - cz))); (globalThis as any).spMax = Math.max((globalThis as any).spMax || 0, sp); }
}
console.log(log.join('\n'));
console.log('result', sim.result, 't', sim.time.toFixed(0), 'cerb cineFx at spawn', cineFxAt, 'dist during cut ft', (globalThis as any).dCut, 'ally/missile max move per step during cut m', (globalThis as any).mvMax, 'max spread during cut m', Math.round((globalThis as any).spMax));
