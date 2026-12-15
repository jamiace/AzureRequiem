// 第 44.63 版：每一條進入魔王戰的路，距離倒數都要等 09077 講完才開始
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const run = (label: string, setup: (sim: Sim, s2: any) => void, d02Search = false) => {
  const r = defaultRoster(); (r.settings as any).mission = 'D02'; (r.settings as any).d02Search = d02Search; r.waves = mission2Waves();
  const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2; const radio = new Radio(loadSettings());
  setup(sim, s2);
  let started = -1, said077 = -1, end077 = -1, lastLine = '', cineEnd = -1, wasCine = false;
  const ev: string[] = [];
  for (let i = 0; i < 30 * 400; i++) {
    sim.step(1 / 30);
    for (const e of sim.events as any[]) radio.onEvent(e, sim);
    radio.update(1 / 30, sim);
    const cur = (radio as any).curItem?.id || ''; if (cur.includes('09077') && said077 < 0) said077 = sim.time; if (said077 >= 0 && end077 < 0 && !cur.includes('09077')) end077 = sim.time;
    for (const e of sim.events as any[]) if (e.type === 'scene') for (const id of e.ids || []) { void id; }
    sim.events.length = 0;
    if (wasCine && !sim.cine && cineEnd < 0) cineEnd = sim.time; wasCine = !!sim.cine;
    if (started < 0 && s2.distKm >= 0) { started = sim.time; break; }
  }
  void radio; void lastLine; void ev;
  console.log(label.padEnd(24), 'stage', s2.stage, '| cine end', cineEnd.toFixed(1), '| 09077 spoken', said077.toFixed(1), '| 09077 ended', end077.toFixed(1), '| dist start', started.toFixed(1));
};
run('normal (from search)', (_sim, s2) => s2.debugStage('reveal'));
run('direct fight (D02S)', () => {}, true);
run('debug phase 1', (_sim, s2) => s2.debugStage(1));
run('debug phase 2', (_sim, s2) => s2.debugStage(2));
run('debug phase 4', (_sim, s2) => s2.debugStage(4));
