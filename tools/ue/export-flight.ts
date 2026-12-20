/**
 * UE5 驗證：把網頁版「實際生效」的飛行數值與參考軌跡匯出給 UE 版的 C++ 飛控。
 *   1. 套用 data/default-tuning.json（跟遊戲開機時 TuningStore.init 一樣），再讀 AIRCRAFT 與 COMMON
 *      → ue/Source/AzureRequiem/Flight/AzrFlightData.generated.h（數值一字不改，由程式產生，不手抄）
 *   2. 用網頁版的 stepFlight 跑固定的操縱序列（每格 1/60 秒），記錄每格的輸入與狀態
 *      → <輸出資料夾>/flight_golden.csv，給 tools/ue/flight_parity_test.cpp 比對 C++ 版是否逐格一致
 * 用法：node tools/ue/run-export-flight.mjs <輸出資料夾>
 */
import * as fs from 'fs';
import * as path from 'path';
import { AIRCRAFT, HARD_CEILING_FT, AircraftDefinition } from '../../src/data/aircraft';
import { COMMON } from '../../src/data/common';
import { applyTuning } from '../../src/core/Tuning';
import { defaultSettings } from '../../src/core/settings';
import defaultTuning from '../../data/default-tuning.json';
import { AircraftState, ControlInput, neutralInput, stepFlight } from '../../src/flight/FlightPhysics';

const outDir = process.argv[2];
if (!outDir) { console.error('用法：node tools/ue/run-export-flight.mjs <輸出資料夾>'); process.exit(1); }
applyTuning(defaultSettings(), defaultTuning as any);

const num = (v: number) => {
  if (!Number.isFinite(v)) throw new Error('非有限數值：' + v);
  const s = v.toPrecision(17);
  return /[.eE]/.test(s) ? s : s + '.0';
};
const COMMON_KEYS = ['pitchMul', 'rollMul', 'yawMul', 'alphaSoft', 'alphaHard', 'alphaSoftHG', 'alphaHardHG', 'noseLead', 'noseLeadHG', 'kAlign',
  'coastPitch', 'coastRoll', 'coastYaw', 'altClimbCost', 'altPlateauFt', 'altBandFt', 'longK', 'accelK', 'altBandThrust', 'stallPitch', 'stallRoll', 'stallYaw',
  'diveRamp', 'diveMax', 'altBandPull', 'hgFullTime', 'hgSustain', 'hgRelease', 'turnDrag', 'aoaDrag', 'hgDrag', 'stallLoss', 'hgUpDeg', 'hgDownDeg', 'hgRecover', 'camVelWeight', 'camVelWeightHG', 'camDirTau', 'camRollTau', 'hgShake'] as const;

function header(): string {
  const L: string[] = [];
  L.push('// 由 tools/ue/export-flight.ts 產生，不要手改（數值＝網頁版套用 data/default-tuning.json 後實際生效的值）');
  L.push('#pragma once');
  L.push('#include "AzrFlightCore.h"');
  L.push('namespace azr {');
  L.push(`constexpr double kHardCeilingFt = ${num(HARD_CEILING_FT)};`);
  L.push('inline FlightCommon MakeFlightCommon() {');
  L.push('  FlightCommon c;');
  for (const k of COMMON_KEYS) L.push(`  c.${k} = ${num((COMMON as any)[k])};`);
  L.push('  return c;');
  L.push('}');
  L.push('inline int AircraftCount() { return ' + Object.keys(AIRCRAFT).length + '; }');
  L.push('inline AircraftDef MakeAircraft(int i) {');
  L.push('  AircraftDef d;');
  L.push('  switch (i) {');
  Object.values(AIRCRAFT).forEach((d, i) => {
    L.push(`  case ${i}:`);
    L.push(...acLines(d).map((s) => '    ' + s));
    L.push('    break;');
  });
  L.push('  default: break;');
  L.push('  }');
  L.push('  return d;');
  L.push('}');
  L.push('} // namespace azr');
  return L.join('\n') + '\n';
}
function acLines(d: AircraftDefinition): string[] {
  const o: string[] = [];
  o.push(`d.id = "${d.id}";`);
  const real = d.maxSpeedSL !== undefined;
  o.push(`d.realModel = ${real};`);
  for (const k of ['maxSpeed', 'cruiseSpeed', 'minControllableSpeed', 'acceleration', 'afterburnerThrust', 'pitchRate', 'rollRate', 'yawRate', 'maxG',
    'highGMultiplier', 'hgLag', 'speedDownerR', 'energyBleed', 'drag', 'lowSpeedHandling', 'ceilingFt'] as const) o.push(`d.${k} = ${num((d as any)[k])};`);
  if (real) o.push(`d.maxSpeedSL = ${num(d.maxSpeedSL!)};`);
  o.push(`d.hasMilSpeed = ${d.milSpeed !== undefined}; d.milSpeed = ${num(d.milSpeed ?? 0)};`);
  o.push(`d.hasMilSpeedSL = ${d.milSpeedSL !== undefined}; d.milSpeedSL = ${num(d.milSpeedSL ?? 0)};`);
  o.push(`d.respPitch[0] = ${num(d.response.pitch[0])}; d.respPitch[1] = ${num(d.response.pitch[1])};`);
  o.push(`d.respRoll[0] = ${num(d.response.roll[0])}; d.respRoll[1] = ${num(d.response.roll[1])};`);
  o.push(`d.respYaw[0] = ${num(d.response.yaw[0])}; d.respYaw[1] = ${num(d.response.yaw[1])};`);
  const sb = d.stallBehavior;
  o.push(`d.stallNoseDropRate = ${num(sb.noseDropRate)}; d.stallRecoveryFactor = ${num(sb.recoveryFactor)}; d.stallIntensity = ${num(sb.intensity)};`);
  o.push(`d.supportsPSM = ${d.supportsPSM && !!d.psm};`);
  if (d.psm) o.push(`d.psmKulbit = ${d.psm.type === 'kulbit'}; d.psmMaxEntrySpeed = ${num(d.psm.maxEntrySpeed)}; d.psmPitchRate = ${num(d.psm.pitchRate)}; d.psmMaxDuration = ${num(d.psm.maxDuration)}; d.psmDrag = ${num(d.psm.drag)};`);
  o.push(`d.variableSweep = ${d.wingAnimationType === 'variableSweep'};`);
  return o;
}

// ---------- 參考軌跡 ----------
// 每個情境：起始高度、速度、操縱序列（依秒數）。涵蓋：後燃器平飛加速、全拉桿、滾轉、High-G、減速板、俯衝、爬到升限、PSM、自動回正
type Scn = { name: string; alt: number; speed: number; pitchDeg?: number; secs: number; input: (t: number) => Partial<ControlInput> };
const SCN: Scn[] = [
  { name: 'ab_level', alt: 3000, speed: 200, secs: 20, input: () => ({ throttle: 1 }) },
  { name: 'pull_full', alt: 4000, speed: 260, secs: 12, input: (t) => ({ pitch: 1, throttle: t < 6 ? 0.6 : 1 }) },
  { name: 'roll_pull', alt: 5000, speed: 240, secs: 12, input: (t) => ({ roll: t < 1.5 ? 1 : t < 3 ? -1 : 0.3 * Math.sin(t), pitch: t > 2 ? 0.8 : 0, yaw: t > 8 ? 0.5 : 0, throttle: 0.7 }) },
  { name: 'highg', alt: 4000, speed: 230, secs: 12, input: (t) => ({ pitch: 1, highG: t > 1 && t < 7, throttle: 1, brake: t > 1 && t < 7 ? 1 : 0 }) },
  { name: 'brake_dive', alt: 6000, speed: 300, pitchDeg: -35, secs: 15, input: (t) => ({ brake: t < 5 ? 1 : 0, throttle: t > 9 ? 1 : 0 }) },
  { name: 'climb_ceiling', alt: 8500, speed: 330, pitchDeg: 25, secs: 40, input: (t) => ({ throttle: 1, pitch: t > 30 ? -0.3 : 0 }) },
  { name: 'slow_stall', alt: 3000, speed: 90, pitchDeg: 20, secs: 15, input: (t) => ({ pitch: t < 6 ? 1 : 0, throttle: t > 8 ? 1 : 0 }) },
  { name: 'psm', alt: 3000, speed: 130, secs: 10, input: (t) => ({ highG: t > 0.5 && t < 3.5, psm: t > 0.5 && t < 0.85, pitch: t > 0.5 && t < 0.85 ? 1 : 0, throttle: 0.6 }) },
  { name: 'autolevel', alt: 4000, speed: 250, pitchDeg: 30, secs: 10, input: (t) => ({ roll: t < 1.2 ? 1 : 0, autoLevel: t > 2 }) },
];
const DT = 1 / 60;
const rows: string[] = ['ac,scn,step,pitch,roll,yaw,throttle,brake,highG,autoLevel,psm,px,py,pz,qx,qy,qz,qw,vx,vy,vz,speed,pitchRate,rollRate,yawRate,stalled,psmPhase,hgPhase,hgGain,g,aoa,diveMul,pathRate,sweep'];
const PH: Record<string, number> = { none: 0, active: 1, recover: 2, entry: 3 };
for (const [ai, d] of Object.values(AIRCRAFT).entries()) {
  for (const [si, sc] of SCN.entries()) {
    const s = new AircraftState();
    s.pos.set(0, sc.alt, 0);
    s.setHeading(30, sc.pitchDeg ?? 0);
    s.vel.copy(s.fwd).multiplyScalar(sc.speed);
    s.speed = sc.speed;
    const n = Math.round(sc.secs / DT);
    for (let k = 0; k < n; k++) {
      const inp: ControlInput = { ...neutralInput(), ...sc.input(k * DT) };
      stepFlight(s, d, inp, DT);
      const b = (x: boolean) => (x ? 1 : 0);
      rows.push([ai, si, k, inp.pitch, inp.roll, inp.yaw, inp.throttle, inp.brake, b(inp.highG), b(inp.autoLevel), b(inp.psm),
        s.pos.x, s.pos.y, s.pos.z, s.quat.x, s.quat.y, s.quat.z, s.quat.w, s.vel.x, s.vel.y, s.vel.z, s.speed, s.pitchRate, s.rollRate, s.yawRate,
        b(s.stalled), PH[s.psm], PH[s.hgPhase], s.hgGain, s.g, s.aoa, s.diveMul, s.pathRate, s.sweep].map((v) => (typeof v === 'number' ? num(v) : v)).join(','));
    }
  }
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'flight_golden.csv'), rows.join('\n') + '\n');
fs.writeFileSync(path.join(outDir, 'flight_scenarios.csv'), 'scn,name,alt,speed,pitchDeg,headingDeg\n' + SCN.map((c, i) => [i, c.name, num(c.alt), num(c.speed), num(c.pitchDeg ?? 0), num(30)].join(',')).join('\n') + '\n');
const hdr = path.resolve(__dirname_hint(), 'ue/Source/AzureRequiem/Flight/AzrFlightData.generated.h');
fs.writeFileSync(hdr, header());
console.log(`機種 ${Object.keys(AIRCRAFT).length}、情境 ${SCN.length}、參考格數 ${rows.length - 1} → ${outDir}；資料標頭 → ${hdr}`);
function __dirname_hint() { return process.env.AZR_REPO || process.cwd(); }
