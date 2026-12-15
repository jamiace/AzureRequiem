// 第 44.43 版：震盪束倒數中進入 40% 階段 → 倒數清掉、倒數語音中斷
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true;
const s2: any = sim.s2;
s2.debugStage(2);
for (let i = 0; i < 60; i++) { sim.step(1 / 30); sim.events.length = 0; }
for (let i = 0; i < 30 * 30 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null; s2.warnGot = true; sim.place(sim.player, s2.pos.x, s2.pos.y + 500, s2.pos.z + 8000, 0); s2.beamTarget = sim.player; s2.beamStart(14, 3);
const ev: string[] = [];
for (let i = 0; i < 30 * 6; i++) { sim.step(1 / 30); if (i % 30 === 0) console.log("t", i / 30, s2.seq, s2.countdown, s2.beam.t.toFixed(1), sim.cine ? "cine" : "", s2.stage); for (const e of sim.events) if (e.type === 'scene' || e.type === 's2beam' || (e as any).type === 's2cdAbort') ev.push(e.type + ((e as any).ids ? ':' + (e as any).ids.join(',') : (e as any).phase ? ':' + (e as any).phase : '')); sim.events.length = 0; }
console.log('before: seq', s2.seq, 'countdown', s2.countdown, 'target is player', s2.beamTarget === sim.player);
s2.beamTarget = sim.player; s2.enterP3();
for (const e of sim.events) ev.push('P3 ' + e.type + ((e as any).phase ? ':' + (e as any).phase : ''));
sim.events.length = 0;
for (let i = 0; i < 30 * 3; i++) { sim.step(1 / 30); sim.events.length = 0; }
console.log(ev.filter((x) => /s2beam|s2cdAbort|M2-10/.test(x)).join('\n'));
console.log('after: seq', s2.seq, 'countdown', s2.countdown, 'charge', s2.beam.charge);
