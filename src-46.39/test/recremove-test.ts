(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2;
s2.debugStage(2); for (let i = 0; i < 900 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; } sim.cine = null;
s2.releaseUavs(8); for (let i = 0; i < 30 * 5; i++) { sim.step(1 / 30); sim.events.length = 0; }
const ids = s2.uavs.filter((u: any) => u.ac.alive).map((u: any) => u.ac.id); const tRm = sim.time;
s2.enterP3(); for (let i = 0; i < 30 * 20; i++) { sim.step(1 / 30); sim.events.length = 0; }
const us = ids.map((id: number) => sim.rec.units.get(id)).filter(Boolean);
console.log(`移除時間 ${tRm.toFixed(1)} | ${us.length} 架 UAV 的航跡結束時間：`, us.map((u: any) => u.end === Infinity ? '沒結束' : u.end.toFixed(1)).join(' '), '| 標成擊墜的', us.filter((u: any) => u.killed).length);
