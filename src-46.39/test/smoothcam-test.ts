(globalThis as any).document = { createElement: () => ({}) };
import { keyStates, buildSmooth, sampleKeys } from '../src/ui/CamDirector';
import { CRASH_CAM_KEYS, CRASH_CAM_SHIFT } from '../src/data/crashCameraKeys';
import * as THREE from 'three';
console.log('shift', CRASH_CAM_SHIFT.toFixed(3));
const K = CRASH_CAM_KEYS.map((k) => ({ ...k, t: k.t + CRASH_CAM_SHIFT }));
const q = new THREE.Quaternion();
// 起點：用第一個關鍵點、初速 0（原本運鏡在這時還停著）
const sm = buildSmooth(keyStates(K), { f: 0, r: 0, u: 0, yaw: 0, pitch: 0 });
const speed = (fn: (t: number) => any, t: number) => { const a = fn(t - 0.05), b = fn(t + 0.05); return Math.hypot(b.f - a.f, b.r - a.r, b.u - a.u) / 0.1 * 3.6; };
const oldFn = (t: number) => sampleKeys(K, t, q)!; const newFn = (t: number) => sm(t, q);
for (const k of K) console.log(`t=${k.t.toFixed(2)}  舊：前 ${speed(oldFn, k.t - 0.1).toFixed(0)}→後 ${speed(oldFn, k.t + 0.1).toFixed(0)} km/h   新：前 ${speed(newFn, k.t - 0.1).toFixed(0)}→後 ${speed(newFn, k.t + 0.1).toFixed(0)} km/h`);
let minU = 1e9; for (let t = K[0].t; t <= K[K.length - 1].t; t += 0.05) minU = Math.min(minU, newFn(t).u);
console.log('最低高度 ft', (minU / 0.3048).toFixed(0));
let line = ''; for (let t = K[0].t; t <= K[K.length - 1].t; t += 2) line += `${t.toFixed(0)}s:${speed(newFn, t).toFixed(0)} `; console.log('新速度', line);
// 實際接手：原本運鏡在 26.9 s 停在 f = -828（比第一點前 418 m），速度 0
{
  const live = { ...K[0], f: K[0].f + 418 };
  const s2 = buildSmooth(keyStates([live, ...K.slice(1)]), { f: 0, r: 0, u: 0, yaw: 0, pitch: 0 });
  const fn = (t: number) => s2(t, q);
  let line = ''; for (let t = K[0].t; t <= K[K.length - 1].t; t += 1) line += `${t.toFixed(0)}:${speed(fn, t).toFixed(0)} `; console.log('實際接手速度', line);
  let amax = 0, at = 0; for (let t = K[0].t + 0.05; t <= K[K.length - 1].t - 0.05; t += 0.05) { const a = Math.abs(speed(fn, t + 0.05) - speed(fn, t - 0.05)) / 3.6 / 0.1; if (a > amax) { amax = a; at = t; } } console.log('最大加速度 m/s²', amax.toFixed(0), 'at', at.toFixed(1));
}
