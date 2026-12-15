declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
const mission = process.argv[2] || 'D01', N = Number(process.argv[3] || 6), patch = process.argv[4] || '';
const tot: Record<string, number[]> = {};
for (let k = 0; k < N; k++) {
  const r = defaultRoster(); (r.settings as any).mission = mission; if (mission === 'D02') r.waves = mission2Waves();
  if (patch) { const p = JSON.parse(patch); for (const a of r.allies) if (p[a.slot]) Object.assign(a, p[a.slot]); }
  const sim = new Sim(r); sim.godMode = true;
  if (!process.argv[5]) sim.player.ai = new AIController(sim.player, sim, 0, true); else { (sim as any).cheats.freezePlayer = true; }
  const by: Record<string, number> = {};
  const MAXT = mission === 'D02' ? 2600 : 1500;
  while (!sim.result && sim.time < MAXT) {
    sim.step(1 / 30);
    for (const e of sim.events) if (e.type === 'destroyed' && (e as any).killer) { const s = (e as any).killer.slot || 'enemy'; by[s] = (by[s] || 0) + 1; }
    sim.events.length = 0;
    if (mission === 'D02' && (sim as any).resupply) { ((sim as any).s2 as any).resupplyDone(null, null); }
  }
  for (const w of sim.aircraft.filter((a) => a.faction === 'ally')) { (tot[w.slot] ||= []).push(w.stats.kills); }
  console.log('run', k, sim.result, sim.time.toFixed(0), JSON.stringify(by), JSON.stringify(Object.fromEntries(sim.aircraft.filter((a) => a.faction === 'ally').map((w) => [w.slot + '/' + w.pilot, w.stats.kills]))));
}
console.log('TOTAL', JSON.stringify(Object.fromEntries(Object.entries(tot).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0)]))));
