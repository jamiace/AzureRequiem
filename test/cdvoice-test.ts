// 第 44.47 版：有語音時震盪束倒數的時間點
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).window = globalThis;
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { Radio, voiceFile, splitLine } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
import LINES from '../data/radio-lines.json';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true;
const st: any = loadSettings(); st.voice = true; const radio: any = new Radio(st);
const DUR: Record<string, number> = { '10095': 1.7, '10106': 0.94 };
const live: { end: number; cb: () => void; stopped: boolean }[] = [];
radio.audio = { playVoice: (b: any, _v: number, cb: () => void) => { const o = { end: radio.time + b.duration, cb, stopped: false }; live.push(o); return { stop() { o.stopped = true; }, setPaused() {} }; }, decodeVoice: async () => null, radioStatic: () => null };
for (const id of Object.keys(LINES)) { const l: any = (LINES as any)[id]; const ps = splitLine(l.en, l.zh); ps.forEach((_: any, i: number) => radio.recorded.set(voiceFile(l.w, id, i, ps.length), { duration: l.w === 'WN' ? (DUR[id.slice(3)] || 0.75) : 3.5 })); }
const s2: any = sim.s2;
const step = () => { sim.step(1 / 30); for (const e of sim.events) radio.onEvent(e, sim); sim.events.length = 0; radio.update(1 / 30, sim); for (const o of live) if (!o.stopped && radio.time >= o.end) { o.stopped = true; o.cb(); } };
s2.debugStage(2);
for (let i = 0; i < 30 * 200 && (sim.cine || !s2.dmgOK); i++) step();
for (let i = 0; i < 30 * 20; i++) step();
sim.place(sim.player, s2.pos.x, s2.pos.y + 500, s2.pos.z + 8000, 0);
let worst = 0;
for (let k = 0; k < 4; k++) {
  s2.warnGot = true; s2.beamTarget = sim.player; s2.beamStart(12, 3);
  let said = ''; const want: Record<string, number> = {};
  for (let i = 0; i < 30 * 16; i++) {
    step();
    if (i === 30 * k + 20 || i === 150) sim.emit({ type: 'scene', ids: ['M2-10013', 'M2-10014'], pr: 0 } as any);
    const cur = radio.current ? (radio.curItem?.id || '') + ':' + radio.current.en : '';
    const b = s2.beam, left = b.firing ? -b.t : b.dur - b.t;
    if (cur !== said && cur) console.log(k, 'left', left.toFixed(2), 'say', cur.slice(0, 40), 'lockLeft', s2.beamLockLeft);
    said = cur;
    if (!b.firing && s2.seq !== 'charge' && i > 30) break;
  }
  for (let i = 0; i < 30 * 8; i++) step();
}
