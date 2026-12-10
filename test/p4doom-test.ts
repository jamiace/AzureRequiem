// 第 44.69 版：第四階段放出最後一批時，前一批不啟動自毀
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2; s2.debugStage(3);
sim.cine = null; s2.p3LockUntil = -1; s2.releaseUavs(20); for (let i = 0; i < 30 * 3; i++) { sim.step(1 / 30); sim.events.length = 0; }
const before = s2.uavs.filter((u: any) => u.ac.alive);
console.log('phase', s2.phase, 'alive UAVs before P4', before.length, 'dooming', before.filter((u: any) => u.doomAt !== undefined).length);
s2.hull.hp = s2.hull.maxHp * 0.19;
for (let i = 0; i < 30 * 5; i++) { sim.step(1 / 30); sim.events.length = 0; }
const old = s2.uavs.filter((u: any) => before.includes(u));
console.log('phase', s2.phase, 'old batch alive', old.filter((u: any) => u.ac.alive).length, 'old dooming', old.filter((u: any) => u.doomAt !== undefined).length, '| new batch', s2.uavs.filter((u: any) => !before.includes(u) && u.ac.alive).length);
