/** 用網頁版原本的函式算 F-14 舵面角度、後燃器、機翼水氣，給 tools/ue/jetbody_parity_test.cpp 比對。用法：node tools/ue/run-export-controls.mjs <輸出資料夾> export-jetbody */
import * as fs from 'fs';
import * as path from 'path';
import { rigAngle, nozzleClose } from '../../src/render/aircraftRig';
import { afterburnerParams } from '../../src/render/Afterburner';
import { vaporStrength } from '../../src/render/wingVapor';
let seed = 14; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
// 模型的行程與襟翼鎖定（f14.bin、rig_from_glb.mjs 量出來的）：角色、側、序、最小、最大
const PARTS: [string, number, number, number, number][] = [['stab', -1, 0, -33, 10], ['stab', 1, 0, -33, 10], ['flap', 1, 1, -20, 35], ['flap', 1, 2, -20, 35], ['flap', 1, 3, -20, 35], ['slat', 1, 1, 0, 17], ['rud', 1, 0, -30, 30], ['spoiler', -1, 1, 0, 55], ['spoiler', 1, 4, 0, 55], ['brake', 0, 0, 0, 60]];
const LOCK = [{ idx: 1, free: 0, lock: .09 }, { idx: 2, free: 8.89, lock: 11.39 }, { idx: 3, free: 31.1, lock: 36.61 }];
const rows: string[] = [];
for (let n = 0; n < 20000; n++) {
  const s = { pitch: rnd() * 2 - 1, roll: rnd() * 2 - 1, yaw: rnd() * 2 - 1, throttle: rnd(), ab: rnd() < .4 ? 0 : rnd(), brake: rnd(), alphaDeg: rnd() * 25 - 3, sweepDeg: rnd() * 48, speed: 60 + rnd() * 550, alt: rnd() * 14000, nG: rnd() * 11 - 1, night: rnd(), hum: .8 + rnd() * .45, highG: rnd() < .3 };
  const i: any = { ...s, tvc: 0, bay: 0 }, qn = Math.min(2.2, Math.exp(-s.alt / 8500) * (s.speed / 230) ** 2), b = afterburnerParams(.55, s);
  rows.push([s.pitch, s.roll, s.yaw, s.throttle, s.ab, s.brake, s.alphaDeg, s.sweepDeg, s.speed, s.alt, s.nG, s.night, s.hum, s.highG ? 1 : 0, ...PARTS.map((p) => rigAngle('f14', { role: p[0], side: p[1], idx: p[2], min: p[3], max: p[4] } as any, i, LOCK as any)), nozzleClose(i),
    vaporStrength({ ...s, nG: Math.abs(s.nG), maxG: 8, qn }), b.len, b.wide, b.core, b.mantle, b.dry, b.diaGain, b.diaSpace, b.diaCount, b.flow, b.halo, b.inner, b.heat, b.gain].map((v) => v.toPrecision(17)).join(','));
}
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'jetbody_golden.csv'), rows.join('\n') + '\n'); console.log(rows.length + ' 組');
