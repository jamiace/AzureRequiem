/**
 * UE5 移植（邏輯第一階段）：地形取樣（src/world/terrain.ts 第一、二關）與 src/core/math.ts 的參考值。
 *   雲端沒有 assets/terrain/*.bin：tools/ue/run-ts.mjs 換成決定性的合成資料（tools/ue/synthBin.js），
 *   這裡把同一份位元組寫到 <輸出資料夾>/islands.bin、islands_d02.bin，C++ 的 terrain_parity_test 讀同一份來比對取樣的數學。
 * 用法：node tools/ue/run-ts.mjs tools/ue/export-terrain.ts <輸出資料夾>
 */
import * as fs from 'fs';
import * as path from 'path';
import * as THREE from 'three';
import islandsBin from '../../assets/terrain/islands.bin';
import islandsBinD02 from '../../assets/terrain/islands_d02.bin';
import {
  setTerrainMap, ISLANDS, terrainHeightSigned, terrainHeight, groundHeight, terrainHeightAt, staticTopHeight, surfaceBelow, islandHeight,
  lineOfSight, groundDanger, arenaLimits, islandCoast, islandContours, radarContourLevel, visualHeight, arenaDist,
} from '../../src/world/terrain';
import { addNukeScar, resetNukeScars, craterDy } from '../../src/world/nukeCrater';
import { mulberry32, rotateToward, segmentSphere, headingOf, wrapAngle, damp, approach, smooth, invLerp, clamp } from '../../src/core/math';

const outDir = process.argv[2];
if (!outDir) { console.error('用法：node tools/ue/run-ts.mjs tools/ue/export-terrain.ts <輸出資料夾>'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'islands.bin'), islandsBin as unknown as Uint8Array);
fs.writeFileSync(path.join(outDir, 'islands_d02.bin'), islandsBinD02 as unknown as Uint8Array);

const R = mulberry32(20261220);
const U = (a: number, b: number) => a + R() * (b - a);
const out: any = { maps: {} };
for (const map of ['D01', 'D02'] as const) {
  setTerrainMap(map);
  resetNukeScars();
  const M: any = {};
  // 取樣點：全場隨機 ＋ 每座島的範圍內（海岸、山坡都會取到）＋ 正好在格點／邊界上的點
  const pts: number[][] = [];
  for (let i = 0; i < 3000; i++) pts.push([U(-62000, 62000), U(-62000, 62000), U(-50, 3500)]);
  for (const isl of ISLANDS) {
    const B = isl.r * 1.75;
    for (let i = 0; i < 600; i++) pts.push([isl.x + U(-B * 1.02, B * 1.02), isl.z + U(-B * 1.02, B * 1.02), U(-20, 900)]);
    pts.push([isl.x - B, isl.z - B, 10], [isl.x + B, isl.z + B, 10], [isl.x, isl.z, 10], [isl.x + B * 0.999999, isl.z - B * 0.5, 10]);
  }
  M.pts = pts;
  M.signed = pts.map(([x, z]) => terrainHeightSigned(x, z));
  M.height = pts.map(([x, z]) => terrainHeight(x, z));
  M.ground = pts.map(([x, z]) => groundHeight(x, z));
  M.at = pts.map(([x, z, y]) => terrainHeightAt(x, y, z));
  M.staticTop = pts.map(([x, z]) => staticTopHeight(x, z));
  M.below = pts.map(([x, z, y]) => surfaceBelow(x, y, z));
  M.visual = pts.map(([, , y]) => visualHeight(y - 100));
  M.arenaDist = pts.map(([x, z]) => arenaDist(x, z));
  M.islandHeight = ISLANDS.map((isl) => pts.slice(0, 600).map(([x, z]) => islandHeight(isl, isl.x + (x / 62000) * isl.r * 1.8, isl.z + (z / 62000) * isl.r * 1.8)));
  const los: number[][] = [];
  for (let i = 0; i < 3000; i++) {
    const isl = ISLANDS[i % ISLANDS.length], B = isl.r * 1.75;
    los.push([isl.x + U(-B, B), U(0, 700), isl.z + U(-B, B), isl.x + U(-B, B), U(0, i % 7 === 0 ? 4000 : 700), isl.z + U(-B, B)]);
  }
  M.losPairs = los;
  M.los = los.map((p) => lineOfSight(p[0], p[1], p[2], p[3], p[4], p[5]));
  const gd: number[][] = [];
  for (let i = 0; i < 2000; i++) { const isl = ISLANDS[i % ISLANDS.length]; gd.push([isl.x + U(-isl.r, isl.r), U(0, 500), isl.z + U(-isl.r, isl.r), U(-250, 250), U(-120, 60), U(-250, 250)]); }
  M.gdIn = gd;
  M.gd = gd.map((p) => groundDanger({ x: p[0], y: p[1], z: p[2] }, { x: p[3], y: p[4], z: p[5] }));
  M.arenaWide = arenaLimits(true); M.arena = arenaLimits(false);
  M.coast = ISLANDS.map((isl) => Array.from(islandCoast(isl)));
  M.contours = ISLANDS.map((isl, i) => ({ level0: islandContours(i, 0).map((l) => Array.from(l)), levelR: radarContourLevel(isl), levelRLoops: islandContours(i, radarContourLevel(isl)).map((l) => Array.from(l)) }));
  // 核爆彈坑
  const isl0 = ISLANDS[0];
  addNukeScar(isl0.x + 300, isl0.z - 200, 200, 1); addNukeScar(isl0.x - 900, isl0.z + 400, 1200, 2); addNukeScar(isl0.x + 5000, isl0.z, 400, 3);
  const cp = pts.slice(0, 400).map(([x, z]) => [isl0.x + (x / 62000) * 1800, isl0.z + (z / 62000) * 1800]);
  M.craterPts = cp;
  M.crater = cp.map(([x, z]) => craterDy(x, z));
  M.craterHeight = cp.map(([x, z]) => terrainHeight(x, z));
  resetNukeScars();
  out.maps[map] = M;
}

// ---- core/math.ts
const MA: any = {};
const m = mulberry32(12345); MA.mulberry = Array.from({ length: 2000 }, () => m());
MA.mulberrySeeds = [0, 1, 2 ** 31, 4294967295, 777].map((s) => { const g = mulberry32(s); return [s, g(), g(), g()]; });
const v3 = () => new THREE.Vector3(U(-1, 1), U(-1, 1), U(-1, 1)).normalize();
MA.rotate = Array.from({ length: 1500 }, (_, i) => {
  const d = v3(), t = i % 50 === 0 ? d.clone() : i % 51 === 0 ? d.clone().negate() : v3(), a = U(0, 3.5);
  const before = [d.x, d.y, d.z, t.x, t.y, t.z, a];
  const r = rotateToward(d, t, a);
  return [...before, r, d.x, d.y, d.z];
});
MA.segSphere = Array.from({ length: 2000 }, () => {
  const p0 = [U(-50, 50), U(-50, 50), U(-50, 50)], p1 = [U(-50, 50), U(-50, 50), U(-50, 50)], c = [U(-50, 50), U(-50, 50), U(-50, 50)], r = U(0, 40);
  return [...p0, ...p1, ...c, r, segmentSphere(new THREE.Vector3(...p0), new THREE.Vector3(...p1), new THREE.Vector3(...c), r) ? 1 : 0];
});
MA.heading = Array.from({ length: 500 }, () => { const f = v3(); return [f.x, f.y, f.z, headingOf(f)]; });
MA.scalar = Array.from({ length: 1000 }, () => { const a = U(-30, 30), b = U(-5, 5), c = U(0, 3), dt = U(0, 0.1); return [a, b, c, dt, wrapAngle(a), damp(a, b, c, dt), approach(a, b, c), smooth(c / 3), invLerp(b, a, c), clamp(a, b, c)]; });
// Math.hypot：先冷的（直譯器）再熱的（最佳化編譯後），兩種都要和 C++ 的 V8 算法一致
const hyIn = Array.from({ length: 4000 }, () => [U(-1e5, 1e5), U(-1e5, 1e5), U(-1e5, 1e5)]);
MA.hypotIn = hyIn;
MA.hypotCold = hyIn.map(([a, b, c]) => [Math.hypot(a, b), Math.hypot(a, b, c)]);
let acc = 0; for (let k = 0; k < 200; k++) for (const [a, b, c] of hyIn) acc += Math.hypot(a, b) + Math.hypot(a, b, c);
MA.hypotHot = hyIn.map(([a, b, c]) => [Math.hypot(a, b), Math.hypot(a, b, c)]); MA.hypotAcc = acc;
MA.toInt32 = [0.5, -0.5, 1.9, -1.9, 2 ** 31 + 0.5, -(2 ** 31) - 1.5, 2 ** 32 + 7, 123456789.9, -987654321.2].map((x) => [x, x | 0]);
MA.round = [0.5, 1.5, 2.5, -0.5, -1.5, -2.5, 0.49999999999999994, 3.7, -3.7, 1e16 + 1].map((x) => [x, Math.round(x)]);
out.math = MA;
fs.writeFileSync(path.join(outDir, 'terrain_golden.json'), JSON.stringify(out));
console.log('地形與數學參考值 → ' + outDir);
