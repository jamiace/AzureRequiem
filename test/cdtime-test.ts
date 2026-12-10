// 第 44.47 版：震盪束倒數語音的時間點（實際 Sim + Radio）
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true;
const st: any = loadSettings(); const radio = new Radio(st);
const s2: any = sim.s2;
const step = () => { sim.step(1 / 30); for (const e of sim.events) radio.onEvent(e, sim); sim.events.length = 0; radio.update(1 / 30, sim); };
s2.debugStage(2);
for (let i = 0; i < 30 * 200 && (sim.cine || !s2.dmgOK); i++) step();
for (let i = 0; i < 30 * 20; i++) step();
sim.place(sim.player, s2.pos.x, s2.pos.y + 500, s2.pos.z + 8000, 0);
for (let k = 0; k < 3; k++) {
  s2.warnGot = true; s2.beamTarget = sim.player; s2.beamStart(12, 3);
  let said = '';
  for (let i = 0; i < 30 * 16; i++) {
    step();
    if (i === 60 || i === 150) sim.emit({ type: 'scene', ids: ['M2-10013', 'M2-10014'], pr: 0 } as any);      // 倒數中途有劇情台詞排進來
    const cur = (radio as any).curItem?.id || '';
    const b = s2.beam;
    if (cur !== said && cur) console.log(k, 'left', (b.firing ? -b.t : b.dur - b.t).toFixed(2), 'say', cur, 'locked', s2.beamLocked);
    said = cur;
    if (!b.firing && s2.seq !== 'charge' && i > 30) break;
  }
  for (let i = 0; i < 30 * 8; i++) step();
}
