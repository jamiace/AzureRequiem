declare const require: any; declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const seed = Number(process.argv[3] || 1); let s = seed; Math.random = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
const r = defaultRoster(); (r.settings as any).mission = 'D01';
const sim = new Sim(r); sim.godMode = process.argv[4] !== 'mortal';
sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings());
const DT = 1 / 30, AUD: string[] = []; let said = '';
const MAXT = Number(process.argv[2] || 1500);
while (!sim.result && sim.time < MAXT) {
  sim.step(DT);
  for (const e of sim.events) radio.onEvent(e, sim);
  sim.events.length = 0; radio.update(DT, sim);
  const cur = radio.current ? ((radio as any).curItem?.id || '') + '|' + radio.current.zh : '';
  if (cur && cur !== said) {
    const en = sim.enemies.filter((e: any) => e.active), ty: Record<string, number> = {}; for (const e of en) ty[(e as any).ground ? 'GND' : e.pilot === 'TYRANT' ? 'TYRANT' : e.def.id] = (ty[(e as any).ground ? 'GND' : e.pilot === 'TYRANT' ? 'TYRANT' : e.def.id] || 0) + 1;
    const w = sim.allies.filter((a: any) => a.active && !a.isPlayer).map((a: any) => a.slot + ':' + Math.round(a.hp / a.maxHp * 100)).join(',');
    const D: any = sim.story;
    const pl = sim.player; const near = en.filter((e: any) => !(e as any).ground).map((e: any) => e.pos.distanceTo(pl.pos)).sort((a, b) => a - b)[0];
    AUD.push(`${sim.time.toFixed(1)}\t${(radio as any).curItem?.id || '?'}\t${radio.current!.name}\t${radio.current!.zh}\twave=${sim.wave} en=${JSON.stringify(ty)} cerb=${D.cerberusAlive?.()} cine=${D.cine ? D.cine.name : '-'} pl=${Math.round(pl.hp / pl.maxHp * 100)}% alt=${(pl.pos.y / 0.3048).toFixed(0)} near=${near ? (near / 1000).toFixed(1) + 'k' : '-'} wing=${w} msl=${sim.missiles.filter((m: any) => m.active && m.target === pl).length}`);
  } said = cur;
}
require('fs').writeFileSync('/tmp/d01audit.tsv', AUD.join('\n')); console.log('RESULT', sim.result, sim.time.toFixed(0), AUD.length);
