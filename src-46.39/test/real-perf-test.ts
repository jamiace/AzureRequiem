// 第 45.63 版：真實性能速度模型的量測（Node）：各高度的後燃器極速、軍用推力極速、加速時間、巡航維持
declare const process: any;
import { AIRCRAFT } from '../src/data/aircraft';
import { AircraftState, neutralInput, stepFlight, vmaxAt, vmilAt } from '../src/flight/FlightPhysics';
const DT = 1 / 60, KT = 1.94384, FT = 0.3048;
let failed = 0;
const check = (n: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${info}`); if (!ok) failed++; };
function level(def: any, altFt: number, v0: number, thr: number, secs: number, until?: (s: AircraftState, t: number) => boolean) {
  const s = new AircraftState(); const h = altFt * FT; s.pos.set(0, h, 0); s.setHeading(0); s.vel.copy(s.fwd).multiplyScalar(v0);
  const inp = neutralInput(); inp.throttle = thr;
  let t = 0;
  for (; t < secs; t += DT) {
    stepFlight(s, def, inp, DT);
    s.pos.y = h; s.vel.y = 0; s.vel.setLength(s.speed); s.setHeading(Math.atan2(s.vel.x, -s.vel.z) * 180 / Math.PI);
    if (until && until(s, t)) break;
  }
  return { v: s.speed, t };
}
const rows: string[] = [];
for (const def of Object.values(AIRCRAFT)) {
  const r: string[] = [def.id.padEnd(7)];
  for (const ft of [0, 10000, 20000]) {
    const ab = level(def, ft, 200, 1, 400).v, mil = level(def, ft, 200, 0.89, 400).v;
    r.push(`${ft / 1000}k AB ${Math.round(ab * KT)}/${Math.round(vmaxAt(def, ft * FT) * KT)} MIL ${Math.round(mil * KT)}/${Math.round(vmilAt(def, ft * FT) * KT)}`);
    check(`${def.id} ${ft}ft 後燃器極速`, Math.abs(ab - vmaxAt(def, ft * FT)) / vmaxAt(def, ft * FT) < 0.03);
    check(`${def.id} ${ft}ft 軍用推力極速`, Math.abs(mil - vmilAt(def, ft * FT)) / vmilAt(def, ft * FT) < 0.03);
  }
  const acc = level(def, 0, 250 / KT, 1, 300, (s) => s.speed >= 500 / KT).t;
  const acc2 = level(def, 20000, 450 / KT, 1, 600, (s) => s.speed >= 800 / KT).t;
  const cr = level(def, 5000, def.cruiseSpeed * 0.8, 0, 60).v;
  r.push(`SL 250→500kt ${acc.toFixed(1)}s  20k 450→800kt ${acc2.toFixed(1)}s  cruise ${Math.round(def.cruiseSpeed * KT)}→${Math.round(cr * KT)}`);
  check(`${def.id} 巡航維持`, Math.abs(cr - def.cruiseSpeed) < 3);
  rows.push(r.join(' | '));
}
console.log(rows.join('\n'));
if (failed) { console.log(`${failed} 項失敗`); process.exit(1); }
