// 第 46.xx 版（導演：加減速性能 120%，最高／最低速度不變）：各機種加速、減速時間與極速的前後對照（Node）
//   改前 = COMMON.longK 1，改後 = COMMON.longK 預設值（1.2）；同一份程式切換倍率量測
declare const process: any;
import { AIRCRAFT } from '../src/data/aircraft';
import { COMMON } from '../src/data/common';
import { AircraftState, neutralInput, stepFlight, vmaxAt, vmilAt } from '../src/flight/FlightPhysics';
const DT = 1 / 60, KT = 1.94384, FT = 0.3048;
const C: any = COMMON;
const K_NEW: number = C.longK ?? 1;
let failed = 0;
const check = (n: string, ok: boolean, info = '') => { if (!ok) { console.log(`FAIL  ${n} ${info}`); failed++; } };
/** 平飛（每幀把高度與俯仰拉回水平）；until 成立就停，回傳最後速度與經過時間 */
function level(def: any, altFt: number, v0: number, thr: number, brake: number, secs: number, until?: (v: number) => boolean) {
  const s = new AircraftState(); const h = altFt * FT; s.pos.set(0, h, 0); s.setHeading(0); s.vel.copy(s.fwd).multiplyScalar(v0);
  const inp = neutralInput(); inp.throttle = thr; inp.brake = brake;
  let t = 0;
  for (; t < secs; t += DT) {
    stepFlight(s, def, inp, DT);
    s.pos.y = h; s.vel.y = 0; s.vel.setLength(s.speed); s.setHeading(Math.atan2(s.vel.x, -s.vel.z) * 180 / Math.PI);
    if (until && until(s.speed)) return { v: s.speed, t: t + DT };
  }
  return { v: s.speed, t: NaN };
}
function measure(def: any, ft: number) {
  const h = ft * FT, vm = vmaxAt(def, h);
  const vAB = level(def, ft, 200, 1, 0, 600).v, vMil = level(def, ft, 200, 0.89, 0, 600).v;
  const top = Math.min(vm, vAB);
  return {
    vAB, vMil,
    acc: level(def, ft, 300 / KT, 1, 0, 900, (v) => v >= vm * 0.95).t,                  // 後燃器 300 kt → 95% 極速
    brk: level(def, ft, top, 0, 1, 300, (v) => v <= 300 / KT).t,                        // 收油門＋減速板：極速 → 300 kt
    idle: level(def, ft, top, 0, 0, 300, (v) => v <= def.cruiseSpeed + 30 / KT).t,       // 只收油門（遊戲裡放開油門＝維持巡航）：極速 → 巡航 +30 kt
    low: level(def, ft, top, 0.06, 0, 300, (v) => v <= vMil * 0.75).t,                  // 最小油門（不收到底）：極速 → 75% 軍用極速
  };
}
const f1 = (x: number) => (isNaN(x) ? '  —  ' : x.toFixed(1).padStart(5));
const rows: string[] = ['機種    高度   | AB 極速 kt 前/後 | MIL 極速 kt 前/後 | 300→95%極速 s 前/後 比 | 極速→300 減速板 s 前/後 比 | 極速→巡航+30 放油門 s 前/後 比 | 極速→75%MIL 最小油門 s 前/後 比 | 最低可控 kt'];
for (const def of Object.values(AIRCRAFT)) {
  for (const ft of [0, 20000]) {
    C.longK = 1; const a = measure(def, ft);
    C.longK = K_NEW; const b = measure(def, ft);
    const r = (k: 'acc' | 'brk' | 'idle' | 'low') => `${f1(a[k])}/${f1(b[k])} ${(b[k] / a[k]).toFixed(3)}`;
    rows.push(`${def.id.padEnd(7)} ${String(ft / 1000).padStart(2)}k ft | ${Math.round(a.vAB * KT)}/${Math.round(b.vAB * KT)} | ${Math.round(a.vMil * KT)}/${Math.round(b.vMil * KT)} | ${r('acc')} | ${r('brk')} | ${r('idle')} | ${r('low')} | ${Math.round(def.minControllableSpeed * KT)}`);
    check(`${def.id} ${ft}ft AB 極速不變`, Math.abs(b.vAB - a.vAB) / a.vAB < 0.01, `${a.vAB} ${b.vAB}`);
    check(`${def.id} ${ft}ft MIL 極速不變`, Math.abs(b.vMil - a.vMil) / a.vMil < 0.01, `${a.vMil} ${b.vMil}`);
    check(`${def.id} ${ft}ft MIL 極速＝vmilAt`, Math.abs(b.vMil - vmilAt(def, ft * FT)) / vmilAt(def, ft * FT) < 0.03);
    for (const k of ['acc', 'brk', 'idle', 'low'] as const) check(`${def.id} ${ft}ft ${k} 時間比 ≈ 1/${K_NEW}`, Math.abs(b[k] / a[k] - 1 / K_NEW) < 0.03, `${a[k]} → ${b[k]}`);
  }
}
C.longK = K_NEW;
console.log(rows.join('\n'));
console.log(failed ? `${failed} 項失敗` : `全部通過（longK = ${K_NEW}）`);
if (failed) process.exit(1);
