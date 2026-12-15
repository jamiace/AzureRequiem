(globalThis as any).Image = class { set src(_v: string) {} };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
let seed = 4242; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const sim = new Sim(defaultRoster()); sim.godMode = true;
const pl = sim.player; pl.ai = new AIController(pl, sim, 0, true);
const notes: Record<string, number> = {}; let lastW = -1;
while (sim.time < 900 && !sim.result) {
  sim.step(1 / 30); sim.events.length = 0;
  const ai: any = pl.ai, k = ai.state + '/' + ai.note.replace(/[0-9]+/g, '');
  if (!sim.enemies.some((e) => e.active)) notes[k] = (notes[k] || 0) + 1 / 30;
  if (sim.time > 300) { const ai: any = pl.ai; const k = 'T:' + ai.state + '/' + ai.note.replace(/[0-9]+/g, '') + ' tgt ' + (pl.target?.name || '-'); notes[k] = (notes[k] || 0) + 1 / 30; }
  if (sim.time > 224 && Math.floor(sim.time) % 30 === 0 && Math.floor(sim.time) !== (globalThis as any).lp) { (globalThis as any).lp = Math.floor(sim.time); const ty = sim.enemies.find((e: any) => e.pilot === 'TYRANT'); const st: any = sim.story; if (ty) console.log(sim.time.toFixed(0), 'TY hp', ty.hp.toFixed(0), 'mul', st.damageMul(ty), 'plasma', (ty as any).plasmaOn, 'cerb alive', sim.enemies.filter((e) => e.active && e.wave === ty.wave).length, 'released', st.released, 'pl tgt', pl.target?.name, 'mslHits', pl.stats.mslHits, 'gun', pl.weapons.gunAmmo); }
  if (sim.wave !== lastW) { lastW = sim.wave; console.log(sim.time.toFixed(0), 'wave', sim.wave); }
}
for (const e of sim.enemies) if (e.active) console.log('alive', e.name, e.def.id, 'hp', e.hp.toFixed(0), '/', e.maxHp, 'dist', e.pos.distanceTo(pl.pos).toFixed(0));
console.log('result', sim.result, sim.time.toFixed(0));
console.log('seconds with no enemies, by activity:'); for (const [k, v] of Object.entries(notes).sort((a, b) => b[1] - a[1]).slice(0, 16)) console.log('  ', k, v.toFixed(0));
