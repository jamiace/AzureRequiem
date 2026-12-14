// 第 44.72 版：震盪束一開火就把玩家打下來（任務失敗），重播記錄裡要有這一發
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); const s2: any = sim.s2; s2.debugStage(2);
for (let i = 0; i < 30 * 30 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
sim.player.hp = 1; s2.warnGot = true;
const n0 = sim.rec.beams.length;
sim.place(sim.player, s2.pos.x + 9000, s2.pos.y + 300, s2.pos.z + 9000, 0);
s2.beamTarget = sim.player; s2.beamStart(8, 3); s2.beamLead = true;
let fireAt = -1;
for (let i = 0; i < 30 * 15 && !sim.result; i++) { sim.step(1 / 30); sim.events.length = 0; if (s2.beam.firing && fireAt < 0) fireAt = sim.time; }
const bm = sim.rec.beams[sim.rec.beams.length - 1];
console.log('result', sim.result, '| fired at', fireAt.toFixed(2), '| player died at', sim.time.toFixed(2), '| beams recorded', sim.rec.beams.length - n0, bm ? `samples ${bm.t.length} t0 ${bm.t[0].toFixed(2)} last ${bm.t[bm.t.length - 1].toFixed(2)} | rec duration ${sim.rec.duration.toFixed(2)}` : '');
