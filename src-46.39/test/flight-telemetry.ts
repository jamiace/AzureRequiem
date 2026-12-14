/**
 * 飛行遙測：依研究文件的量測方式，對每種機型量出一般轉彎與 High-G 的航跡轉向率、比值、進入延遲、攻角與掉速。
 * 條件仿 AC7 玩家量測：高度約 1,900 m、550 kt 水平飛行，滾轉 90 度後全拉桿。
 *   以 esbuild 打包成 node 程式後執行（例：esbuild test/flight-telemetry.ts --bundle --platform=node --loader:.glb=binary --loader:.mp3=base64 --loader:.jpg=dataurl --outfile=dist/flight-telemetry.cjs）
 */
import * as THREE from 'three';
import { AIRCRAFT } from '../src/data/aircraft';
import { AircraftState, stepFlight, ControlInput } from '../src/flight/FlightPhysics';

const DT = 1 / 120, KT = 0.514444, DEG = Math.PI / 180;
const inp = (o: Partial<ControlInput>): ControlInput => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0.5, brake: 0, highG: false, autoLevel: false, psm: false, ...o } as ControlInput);

function setup(id: string) {
  const s = new AircraftState();
  s.pos.set(0, 1900, 0); s.setHeading(0, 0);
  s.vel.copy(s.fwd).multiplyScalar(550 * KT); s.speed = 550 * KT;
  // 先壓 90 度坡度（直接設定姿態，避免滾轉過程影響量測）
  s.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2)); s.updateAxes();
  return s;
}
/** 全拉桿 T 秒，記錄每一步的航跡方向、機鼻方向、速度 */
function run(id: string, highG: boolean, T: number) {
  const def = AIRCRAFT[id], s = setup(id);
  const rows: { t: number; path: THREE.Vector3; nose: THREE.Vector3; v: number; aoa: number; hg: boolean }[] = [];
  for (let t = 0; t <= T + 1e-9; t += DT) {
    stepFlight(s, def, inp({ pitch: 1, throttle: highG ? 1 : 0.5, brake: highG ? 1 : 0, highG }), DT);
    rows.push({ t, path: s.vel.clone().normalize(), nose: s.fwd.clone(), v: s.speed, aoa: s.aoa, hg: s.highG });
  }
  return rows;
}
const rate = (rows: ReturnType<typeof run>, t0: number, t1: number, key: 'path' | 'nose') => {
  const a = rows.find((r) => r.t >= t0)!, b = rows.find((r) => r.t >= t1)!;
  return Math.acos(Math.min(1, a[key].dot(b[key]))) / DEG / (b.t - a.t);
};
const out: string[] = [];
out.push('| 機型 | 一般 航跡°/s | 一般 等效一圈 s | High-G 航跡°/s | High-G 等效一圈 s | 比值 | 一般 攻角° | High-G 攻角° | High-G 達到 90% 的時間 s | 3 秒後速度 kt（一般／High-G） |');
out.push('|---|---|---|---|---|---|---|---|---|---|');
for (const id of Object.keys(AIRCRAFT)) {
  const n = run(id, false, 3), h = run(id, true, 3);
  const wn = rate(n, 0.6, 1.4, 'path'), wh = rate(h, 0.6, 1.4, 'path');
  // 進入延遲：High-G 的航跡轉向率（0.1 秒窗口）第一次超過「一般 + 90% 增益」的時間
  let lag = NaN;
  for (const r of h) { if (r.t < 0.1) continue; const w = rate(h, r.t - 0.1, r.t, 'path'); if (w >= wn + 0.9 * (wh - wn)) { lag = r.t; break; } }
  const aN = Math.max(...n.filter((r) => r.t > 0.5 && r.t < 1.5).map((r) => r.aoa)) / DEG, aH = Math.max(...h.filter((r) => r.t > 0.5 && r.t < 1.5).map((r) => r.aoa)) / DEG;
  const v3 = (rows: typeof n) => rows[rows.length - 1].v / KT;
  out.push(`| ${id} | ${wn.toFixed(1)} | ${(360 / wn).toFixed(2)} | ${wh.toFixed(1)} | ${(360 / wh).toFixed(2)} | ${(wh / wn).toFixed(2)} | ${aN.toFixed(1)} | ${aH.toFixed(1)} | ${lag.toFixed(2)} | ${v3(n).toFixed(0)}／${v3(h).toFixed(0)} |`);
}
console.log(out.join('\n'));

// ---- 不同空速的一般轉彎（AC7 第 4 節：多數機型 350～550 kt 幾乎持平）
function runAt(id: string, kt: number, highG: boolean) {
  const def = AIRCRAFT[id], s = setup(id);
  s.vel.copy(s.fwd).multiplyScalar(kt * KT); s.speed = kt * KT;
  const rows: { t: number; path: THREE.Vector3; nose: THREE.Vector3; v: number; aoa: number; hg: boolean }[] = [];
  for (let t = 0; t <= 1.6; t += DT) {
    stepFlight(s, def, inp({ pitch: 1, throttle: highG ? 1 : 0.5, brake: highG ? 1 : 0, highG }), DT);
    rows.push({ t, path: s.vel.clone().normalize(), nose: s.fwd.clone(), v: s.speed, aoa: s.aoa, hg: s.highG });
  }
  return 360 / rate(rows, 0.6, 1.4, 'path');
}
console.log('\n| 機型 | 一般 350 kt | 450 kt | 550 kt | 650 kt | High-G 350 kt | 450 kt |\n|---|---|---|---|---|---|---|');
for (const id of Object.keys(AIRCRAFT)) console.log(`| ${id} | ${[350, 450, 550, 650].map((k) => runAt(id, k, false).toFixed(2)).join(' | ')} | ${[350, 450].map((k) => runAt(id, k, true).toFixed(2)).join(' | ')} |`);

// ---- PSM：從 240 kt 水平飛行觸發，記錄機鼻最大仰角、速度向量偏轉、結束時的速度
console.log('\n| 機型 | 類型 | 機鼻相對速度向量的最大角度 | 機鼻累計轉動 | 速度向量偏轉 | 作用時間 s | 結束後 1 秒速度 kt |\n|---|---|---|---|---|---|---|');
for (const id of Object.keys(AIRCRAFT)) {
  const def = AIRCRAFT[id];
  if (!def.psm) continue;
  const s = new AircraftState(); s.pos.set(0, 3000, 0); s.setHeading(0, 0); s.vel.copy(s.fwd).multiplyScalar(240 * KT); s.speed = 240 * KT;
  const v0 = s.vel.clone().normalize();
  let maxA = 0, t = 0, act = 0, ended = -1;
  for (; t < 6; t += DT) {
    const hold = ended < 0;
    stepFlight(s, def, inp({ pitch: hold ? 1 : 0, throttle: 1, brake: 1, highG: hold, psm: t < 0.1 }), DT);
    if (s.psm === 'active') { act += DT; maxA = Math.max(maxA, s.aoa); }
    if (s.psm !== 'active' && act > 0 && ended < 0) ended = t;
    if (ended >= 0 && t > ended + 1) break;
  }
  const vdev = Math.acos(Math.min(1, v0.dot(s.vel.clone().normalize()))) / DEG;
  console.log(`| ${id} | ${def.psm.type} | ${(maxA / DEG).toFixed(0)}° | ${(s.psmAngle / DEG).toFixed(0)}° | ${vdev.toFixed(0)}° | ${act.toFixed(2)} | ${(s.speed / KT).toFixed(0)} |`);
}

// ---- 高度限制：駕駛維持指定爬升角（速度太低時改平飛，模擬一般玩家），記錄高度／速度／爬升率與狀態
const stTag = (s: AircraftState) => (s.ceilingStall ? '(高度失速)' : s.stalled ? '(失控)' : s.stallWarn ? '(STALL)' : s.altBand > 0 ? '(失速帶)' : '');
function climbRun(id: string, h0ft: number, kt: number, gammaDeg: number, T: number, every: number, smart: boolean) {
  const def = AIRCRAFT[id], s = new AircraftState();
  s.pos.set(0, h0ft * 0.3048, 0); s.setHeading(0, gammaDeg); s.vel.copy(s.fwd).multiplyScalar(kt * KT); s.speed = kt * KT;
  const out: string[] = []; let maxH = 0, firstStall = -1;
  for (let t = 0; t <= T + 1e-9; t += DT) {
    const gamma = Math.asin(Math.max(-1, Math.min(1, s.vel.y / Math.max(1, s.speed))));
    const want = smart && s.speed < def.minControllableSpeed * 1.25 * 1.55 ? 0 : gammaDeg * DEG;
    stepFlight(s, def, inp({ pitch: s.stalled ? 0 : Math.max(-1, Math.min(1, (want - gamma) * 4)), throttle: 1 }), DT);
    maxH = Math.max(maxH, s.pos.y);
    if (s.ceilingStall && firstStall < 0) firstStall = t;
    if (Math.abs(t / every - Math.round(t / every)) < DT / 30) out.push(`${Math.round(t)}s ${Math.round(s.pos.y / 0.3048)}/${Math.round(s.speed / KT)}/${Math.round(s.vel.y * 196.85)}${stTag(s)}`);
  }
  return { out, maxH: maxH / 0.3048, firstStall };
}
console.log('\n高度限制：時間 s → 高度 ft／速度 kt／爬升率 ft/min（狀態）');
for (const id of ['F-22', 'F/A-18']) {
  const def = AIRCRAFT[id];
  console.log(`\n${id}：失速帶 ${def.ceilingFt - 3281}～${def.ceilingFt} ft，絕對天花板 33,500 ft`);
  const a = climbRun(id, 15000, 480, 15, 150, 15, true);
  console.log(`- 一般爬升（15 度，速度不足就改平飛）：${a.out.join('，')}`);
  const b = climbRun(id, 22000, 600, 15, 90, 5, false);
  console.log(`- 硬爬（一直維持 15 度、失控時放桿）：${b.out.join('，')}；最高 ${Math.round(b.maxH)} ft`);
  const c = climbRun(id, 26000, 900, 70, 40, 2, false);
  console.log(`- AC7 情境：900 kt 以 70 度高速衝高：${c.out.join('，')}；最高 ${Math.round(c.maxH)} ft，${c.firstStall >= 0 ? c.firstStall.toFixed(1) + ' 秒時高度失速' : '沒有高度失速'}`);
}

// ---- 失速強度：在強制失速高度觸發高度失速後，機鼻多快、多低地被拉下
console.log('\n| 機型 | 失速強度 | 機鼻降到 -20 度所需時間 | 機鼻最低角度 |\n|---|---|---|---|');
for (const id of Object.keys(AIRCRAFT)) {
  const def = AIRCRAFT[id], s = new AircraftState();
  s.pos.set(0, def.ceilingFt * 0.3048 + 5, 0); s.setHeading(0, 10); s.vel.copy(s.fwd).multiplyScalar(300 * KT); s.speed = 300 * KT;
  let t20 = -1, minP = 90;
  for (let t = 0; t < 6; t += DT) {
    stepFlight(s, def, inp({ throttle: 1 }), DT);
    const pa = s.pitchAngle / DEG; minP = Math.min(minP, pa);
    if (t20 < 0 && pa <= -20) t20 = t;
  }
  console.log(`| ${id} | ${def.stallBehavior.intensity} | ${t20 < 0 ? '—' : t20.toFixed(2) + ' s'} | ${minP.toFixed(0)}° |`);
}

// ---- AC7 情境：在強制失速高度附近發動 PSM，機鼻被拉下但速度向量鎖住，會繼續上升到絕對天花板
console.log('\nPSM 穿越強制失速高度（Kulbit／Cobra，從強制失速高度下方 300 ft、240 kt、30 度爬升發動）：');
for (const id of ['F-22', 'Su-57', 'F-35']) {
  const def = AIRCRAFT[id], s = new AircraftState();
  s.pos.set(0, def.ceilingFt * 0.3048 - 90, 0); s.setHeading(0, 30); s.vel.copy(s.fwd).multiplyScalar(240 * KT); s.speed = 240 * KT;
  let maxH = 0, psmAboveFull = false, stallAfter = false;
  for (let t = 0; t < 6; t += DT) {
    const act = s.psm === 'active';
    stepFlight(s, def, inp({ pitch: 1, throttle: 1, brake: 1, highG: true, psm: t < 0.1 }), DT);
    maxH = Math.max(maxH, s.pos.y);
    if (act && s.pos.y >= def.ceilingFt * 0.3048) psmAboveFull = true;
    if (s.psm === 'none' && s.ceilingStall) stallAfter = true;
  }
  console.log(`- ${id}（${def.psm!.type}）：最高 ${Math.round(maxH / 0.3048)} ft，PSM 中${psmAboveFull ? '有' : '沒有'}超過強制失速高度，PSM 結束後${stallAfter ? '立即高度失速' : '沒有高度失速'}`);
}

// ---- 操縱慣性：450 kt 全滾轉 1 秒後放開，量放開後多轉了幾度；以及放開瞬間反向操作 0.1 秒的情況
console.log('\n| 機型 | 滾轉：放開後多轉 | 反向修正後多轉 | 俯仰：放開後多轉 | 反向修正後多轉 |\n|---|---|---|---|---|');
for (const id of Object.keys(AIRCRAFT)) {
  const def = AIRCRAFT[id];
  const one = (axis: 'roll' | 'pitch', counter: boolean) => {
    const s = new AircraftState(); s.pos.set(0, 3000, 0); s.setHeading(0, 0); s.vel.copy(s.fwd).multiplyScalar(450 * KT); s.speed = 450 * KT;
    for (let t = 0; t < 1; t += DT) stepFlight(s, def, inp({ [axis]: 1 }), DT);
    let ang = 0;
    for (let t = 0; t < 2; t += DT) {
      const rate = axis === 'roll' ? s.rollRate : s.pitchRate;
      stepFlight(s, def, inp({ [axis]: counter && t < 0.1 ? -1 : 0 }), DT);
      ang += (axis === 'roll' ? s.rollRate : s.pitchRate) * DT;
      if (Math.abs(rate) < 0.5 * DEG && t > 0.15) break;
    }
    return (ang / DEG).toFixed(0) + '°';
  };
  console.log(`| ${id} | ${one('roll', false)} | ${one('roll', true)} | ${one('pitch', false)} | ${one('pitch', true)} |`);
}


// ---- 俯衝加速（AC7／AC8 的 SpeedDownerR）：15,000 ft、450 kt、軍用推力，維持 -10 度俯衝
console.log('\n| 機型 | SpeedDownerR | 俯衝 4 秒後 kt | 8 秒後 kt | 重力倍率 |\n|---|---|---|---|---|');
for (const id of ['F/A-18', 'F-22', 'Su-57']) {
  const def = AIRCRAFT[id], s = new AircraftState();
  s.pos.set(0, 15000 * 0.3048, 0); s.setHeading(0, -10); s.vel.copy(s.fwd).multiplyScalar(450 * KT); s.speed = 450 * KT;
  const rec: number[] = [];
  for (let t = 0; t <= 8 + 1e-9; t += DT) {
    const gamma = Math.asin(Math.max(-1, Math.min(1, s.vel.y / Math.max(1, s.speed))));
    stepFlight(s, def, inp({ pitch: Math.max(-1, Math.min(1, (-10 * DEG - gamma) * 4)), throttle: 0.85 }), DT);
    if (Math.abs(t - 4) < DT / 2 || Math.abs(t - 8) < DT / 2) rec.push(s.speed / KT);
  }
  console.log(`| ${id} | ${def.speedDownerR} | ${rec[0].toFixed(0)} | ${rec[1].toFixed(0)} | ${s.diveMul.toFixed(2)} |`);
}

// ---- 失速時的操縱能力：同樣的全量輸入，失控時與正常時的角速度比
console.log('\n| 機型 | 失控時俯仰 | 滾轉 | 偏航（相對於同速度的正常值） |\n|---|---|---|---|');
for (const id of ['F-22', 'F/A-18']) {
  const def = AIRCRAFT[id];
  const rate = (stall: boolean, axis: 'pitch' | 'roll' | 'yaw') => {
    const s = new AircraftState(); s.pos.set(0, 3000, 0); s.setHeading(0, 0); s.vel.copy(s.fwd).multiplyScalar(def.minControllableSpeed * 1.05); s.speed = s.vel.length();
    s.stalled = stall;
    let m = 0;
    for (let t = 0; t < 0.6; t += DT) {
      s.stalled = stall; s.vel.copy(s.fwd).multiplyScalar(def.minControllableSpeed * 1.05);
      stepFlight(s, def, inp({ [axis]: 1, throttle: 1 }), DT);
      if (stall) s.stalled = true;
      m = Math.max(m, Math.abs(axis === 'pitch' ? s.pitchRate : axis === 'roll' ? s.rollRate : s.yawRate));
    }
    return m;
  };
  const pct = (a: 'pitch' | 'roll' | 'yaw') => ((rate(true, a) / Math.max(1e-6, rate(false, a))) * 100).toFixed(0) + '%';
  console.log(`| ${id} | ${pct('pitch')} | ${pct('roll')} | ${pct('yaw')} |`);
}
