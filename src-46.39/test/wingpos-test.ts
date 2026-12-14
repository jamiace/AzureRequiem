declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
const mode = process.argv[2] || 'D01';
const r = defaultRoster(); (r.settings as any).mission = mode.startsWith('D02') ? 'D02' : 'D01'; r.settings.story = true;
if (mode.startsWith('D02')) { r.waves = mission2Waves(); r.settings.altitude = Math.round(15000 * 0.3048); }
if (mode === 'D02skip') (r.settings as any).d02Search = true;
const sim = new Sim(r); sim.godMode = true;
sim.player.ai = new AIController(sim.player, sim, 0, true);
const DT = 1 / 30;
const rep = (tag: string) => console.log(tag.padEnd(14), 't', sim.time.toFixed(1), sim.wingmen.map((w: any) => `${w.slot}:${w.active ? Math.round(w.pos.distanceTo(sim.player.pos)) + 'm ' + w.ai.state + '/' + w.ai.note + ' tgt:' + (w.target ? ((w.target as any).part || w.target.def.id) : '-') + ' sg:' + (w.ai.scriptGo ? 1 : 0) : 'off'}`).join(' '), 'dANZUft', sim.s2 ? Math.round(sim.player.pos.distanceTo((sim.s2 as any).pos) / 0.3048) : '-', 'behind', sim.s2 ? (sim.player.pos.clone().sub((sim.s2 as any).pos).dot((sim.s2 as any).fwd) / 0.3048).toFixed(0) : '-', 'PLpos', Math.round(sim.player.pos.x), Math.round(sim.player.pos.z), 'w1pos', Math.round(sim.wingmen[0].pos.x), Math.round(sim.wingmen[0].pos.z), 'PL', sim.player.def.id, Math.round(sim.player.state.speed), 'ab', sim.player.state.afterburner ? 1 : 0, 'cine', sim.cine ? (sim.cine as any).name : '-');
let lastCine = '', marks = new Set([0.5, 3, 10, 15.2, 15.5, 16, 17, 18, 20, 25]);
const T = Number(process.argv[3] || 60);
rep('start');
while (sim.time < T && !sim.result) {
  if (mode === 'D01cerb' && !(globalThis as any).cc && sim.time > 12) { (globalThis as any).cc = 1; console.log('debugCerbCut', (sim.story as any).debugCerbCut?.()); }
  sim.step(DT); sim.events.length = 0;
  for (const m of marks) if (sim.time >= m) { rep('t=' + m); marks.delete(m); }
  const c = sim.cine ? (sim.cine as any).name : '';
  if (c !== lastCine) { rep(c ? 'CINE START ' + c : 'CINE END'); lastCine = c; }
}
