// 無頭跑第二關（AI 代飛玩家、無敵），量 JS heap 與 GC：node --expose-gc --trace-gc
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
import { AIController } from '../src/ai/AIController';
const MISSION = (globalThis as any).process.env.M || 'D02', MIN = +((globalThis as any).process.env.MIN || 20);
const radio = new Radio(loadSettings());
const r = defaultRoster(); (r.settings as any).mission = MISSION; if (MISSION === 'D02') r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true;
sim.player.ai = new AIController(sim.player, sim, 0, true);
const g = (globalThis as any).gc;
const mb = () => (globalThis as any).process.memoryUsage().heapUsed / 1048576;
const steps = MIN * 60 * 60; let simMs = 0, maxStep = 0, evc = 0;
const t0 = performance.now();
for (let i = 0; i < steps; i++) {
  const a = performance.now();
  sim.step(1 / 60);
  for (const e of sim.events) { radio.onEvent(e, sim); evc++; } sim.events.length = 0; radio.update(1 / 60, sim);
  const d = performance.now() - a; simMs += d; if (d > maxStep) maxStep = d;
  if (sim.cine && (i % 60 === 0)) { /* 動畫照跑 */ }
  if (i % (60 * 60) === 0) {
    if (g) g();
    const ac = sim.aircraft.filter((x: any) => x.active).length;
    console.log(`t=${(sim.time / 60).toFixed(1)}min heap(after gc) ${mb().toFixed(1)} MB  active ac ${ac}  missiles ${(sim as any).missiles?.length ?? '?'}  rec units ${sim.rec.units.size} kills ${sim.rec.kills.length}  avg step ${(simMs / (i + 1)).toFixed(3)} ms max ${maxStep.toFixed(1)}`);
    maxStep = 0;
  }
  if ((sim as any).result || (sim as any).over) { console.log('mission end', sim.time); break; }
}
console.log('total wall', ((performance.now() - t0) / 1000).toFixed(1), 's', 'events', evc);
