(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { TuningStore } from '../src/core/Tuning';
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { loadSettings } from '../src/core/settings';
try { (TuningStore as any).init(loadSettings()); } catch (e) { console.log('tuning init failed', String(e)); }
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); const s2: any = sim.s2;
const kinds: Record<string, { n: number; hp: number }> = {};
for (const p of s2.parts) { if (p.isHull) continue; const k = kinds[p.part] || (kinds[p.part] = { n: 0, hp: p.maxHp }); k.n++; }
console.log('hull hp', s2.hull.maxHp, JSON.stringify(kinds));
for (const ph of [1, 2, 3, 4]) {
  s2.phase = ph; s2.hpZero = false;
  const by: Record<string, number> = {}; let sum = 0;
  for (const p of s2.parts) if (!p.isHull && s2.partAllowed(p)) { by[p.part] = (by[p.part] || 0) + p.maxHp; sum += p.maxHp; }
  console.log('phase', ph, 'sum', sum, JSON.stringify(by));
}
let all = 0; for (const p of s2.parts) if (!p.isHull) all += p.maxHp; console.log('all parts', all);
