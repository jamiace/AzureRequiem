declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); r.settings.altitude = Math.round(15000 * 0.3048);
(r.settings as any).d02Search = true;
const sim = new Sim(r); sim.godMode = true;
sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings());
const s2: any = sim.s2!;
const DT = 1 / 30; let said = '';
let lastS = -1;
while (!sim.result && sim.time < Number(process.argv[2] || 400)) {
  sim.step(DT);
  if (sim.resupply) { (sim as any)._rsT = ((sim as any)._rsT || 0) + DT; if ((sim as any)._rsT > 3) { (sim as any)._rsT = 0; s2.resupplyDone(null, null); } }
  for (const e of sim.events) radio.onEvent(e, sim);
  sim.events.length = 0;
  radio.update(DT, sim);
  const cur = radio.current ? (radio as any).curItem?.id : ''; if (cur && cur !== said) console.log(`${sim.time.toFixed(0)}   ${cur} ${radio.current!.name}: ${radio.current!.zh}`); said = cur;
  const s = Math.floor(sim.time / 10); if (s !== lastS) { lastS = s; console.log(`${sim.time.toFixed(0)} ## p${s2.phase} seq ${s2.seq} cloak ${s2.cloaked} barT ${s2.barT.toFixed(0)} dmg ${s2.dmgOK} hp ${s2.hpFrac.toFixed(2)} uav ${s2.uavsAlive} runs ${s2.runs.map((x: any) => x.lane + ':' + x.steps.slice(x.i, x.i + 2).join(',')).join(' | ')} eng ${s2.enginesLeft} core ${s2.coreAlive} cool ${s2.coolingCount()}`); }
}
console.log('RESULT', sim.result, sim.time.toFixed(0));
