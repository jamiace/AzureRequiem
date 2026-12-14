declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const r = defaultRoster(); (r.settings as any).mission = 'D02';
const sim = new Sim(r); sim.godMode = true;
const radio = new Radio(loadSettings());
const DT = 1 / 60, log: string[] = []; let said = '', lc = '';
const p0 = sim.player.pos.clone();
while (sim.time < 70) {
  if (Math.abs(sim.time - Number(process.argv[2] || 20)) < DT / 2) { log.push(`${sim.time.toFixed(1)} debugAnzuCut ${sim.s2!.debugAnzuCut()}`); }
  const pp = sim.player.pos.clone();
  sim.step(DT);
  for (const e of sim.events) radio.onEvent(e, sim); sim.events.length = 0;
  radio.update(DT, sim);
  const c = sim.cine ? sim.cine.name : ''; if (c !== lc) { log.push(`${sim.time.toFixed(1)} CINE ${c || 'end'}  player moved this step ${sim.player.pos.distanceTo(pp).toFixed(2)}`); lc = c; }
  if (sim.cine && sim.player.pos.distanceTo(pp) > 0.001) log.push('PLAYER MOVED IN CINE');
  const cur = radio.current ? (radio as any).curItem?.id : ''; if (cur && cur !== said) log.push(`${sim.time.toFixed(1)}   say ${cur} (${radio.current!.who})`); said = cur;
}
console.log(log.slice(0, 60).join('\n'));
