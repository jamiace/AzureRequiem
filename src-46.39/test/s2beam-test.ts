// 第 43.28 版：震盪束的警告（第三階段第 4 發起才有倒數／警告語音／雷達紅線）與墜機演出的台詞順序（棄艦台詞講完才進動畫、動畫播完才輪到主角）
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); r.settings.altitude = Math.round(15000 * 0.3048);
const sim = new Sim(r); sim.godMode = true;
const radio = new Radio(loadSettings());
const s2: any = sim.s2!;
const DT = 1 / 30;
let said = '', cdOn = false, shotsSeen = -1, camOn = false;
const step = () => {
  { const pl = sim.player; if (pl.pos.distanceTo(s2.pos) > 9000) { const x = s2.pos.x + 6000, z = s2.pos.z; sim.place(pl, x, s2.pos.y + 600, z, 270); } }
  sim.step(DT);
  for (const e of sim.events) { radio.onEvent(e, sim); if (e.type === 's2beam' && (e as any).phase === 'fire') console.log(`${sim.time.toFixed(1)}s FIRE shot #${s2.beam.shots} (phase ${s2.phase})  warned=${s2.beamWarned}`); }
  sim.events.length = 0; radio.update(DT, sim);
  const cd = s2.countdown !== null; if (cd !== cdOn) { console.log(`${sim.time.toFixed(1)}s countdown ${cd ? 'ON' : 'off'}  (shots so far ${s2.beam.shots}, phase ${s2.phase})`); cdOn = cd; }
  if (s2.seq === 'charge' && s2.beam.shots !== shotsSeen) { shotsSeen = s2.beam.shots; console.log(`${sim.time.toFixed(1)}s CHARGE for shot #${s2.beam.shots + 1} (phase ${s2.phase}) warned=${s2.beamWarned}`); }
  if (s2.crashCameraActive !== camOn) { camOn = s2.crashCameraActive; console.log(`${sim.time.toFixed(1)}s CRASH CAMERA ${camOn ? 'START' : 'END'}`); }
  const cur = radio.current ? (radio as any).curItem?.id : '';
  if (cur && cur !== said) console.log(`${sim.time.toFixed(1)}s   ${cur} ${radio.current!.name}: ${radio.current!.zh}`);
  said = cur;
};
for (let i = 0; i < 30 * 5; i++) step();
s2.debugStage(3);
while (sim.time < 900 && s2.phase < 4 && s2.beam.shots < 5) step();
console.log('--- phase 4 reached at', sim.time.toFixed(0));
for (let i = 0; i < 30 * 40; i++) step();
console.log('--- killing ANZU');
s2.debugStage('end');
const t0 = sim.time;
while (sim.time < t0 + 160 && !sim.result) step();
console.log('RESULT', sim.result, (sim.time - t0).toFixed(0), 's after kill');
