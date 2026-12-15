declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { gunLeadPoint } from '../src/combat/WeaponSystem';
import { GUN } from '../src/data/weapons';
let seed = 4242; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const sim = new Sim(defaultRoster()); sim.godMode = true;
const pl = sim.player; pl.ai = new AIController(pl, sim, 0, true); const ai: any = pl.ai;
let opp = 0, gunFrames = 0, oppFired = 0; const lead = new THREE.Vector3(), v = new THREE.Vector3(); const why: Record<string, number> = {};
const T = Number(process.argv[2] || 600);
console.log('GUN.range', GUN.range, 'gunSkill', ai.skill.gunSkill, 'aggr', ai.grp.aggression, 'infinite', pl.weapons.infiniteGun);
while (sim.time < T && !sim.result) {
  sim.step(1 / 60); sim.events.length = 0;
  if (pl.cmdGun) gunFrames++;
  const t = pl.target; if (!t || !t.active || (t as any).ground) continue;
  const R = t.pos.distanceTo(pl.pos); if (R > 900) continue;
  gunLeadPoint(pl, t, lead); v.subVectors(lead, pl.pos).normalize();
  const a = Math.acos(Math.max(-1, Math.min(1, v.dot(pl.state.fwd))));
  { const d = a * 57.3; const b = d < 1 ? '<1' : d < 2 ? '1-2' : d < 4 ? '2-4' : d < 8 ? '4-8' : d < 20 ? '8-20' : '>20'; ((globalThis as any).H ||= {})[b] = ((globalThis as any).H[b] || 0) + 1; }
  if (a < t.radius / R + 0.012) { opp++; if (pl.cmdGun) oppFired++; else { const gr = GUN.range * (0.35 + 0.35 * ai.skill.gunSkill) * Math.max(0.4, Math.min(1.3, 0.5 + 0.5 * ai.grp.aggression)); const k = R >= gr ? `R ${Math.round(R / 100) * 100} >= gunRange ${gr.toFixed(0)}` : ai.gunRest > 0 ? 'gunRest' : 'other ' + ai.state + '/' + ai.note; why[k] = (why[k] || 0) + 1; } }
}
console.log('lead-angle dist (deg) when R<900:', JSON.stringify((globalThis as any).H)); console.log('gun-firing frames', gunFrames, 'gun opportunities (lead on target, <900 m)', opp, 'fired in them', oppFired);
for (const [k, n] of Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log('  ', k, n);
