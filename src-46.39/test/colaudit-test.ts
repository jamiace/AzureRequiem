// 45.81：建築／地標「畫面 vs 碰撞」自動比對。把第三關所有會畫出來的固定物件（城市建築、港口、橋、地標、會議中心）的每個三角形
//   依面積撒點，每點往面內縮 0.6 m，檢查 sim.solidTop(x, y, z) >= y（＝子彈、飛彈、飛機在這一點會撞到）。
//   依物件／部位統計「看得到但打不到」的面積比例，超過門檻就失敗。用法：node build.mjs 的 esbuild 方式打包後 node 執行。
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { CityBuildings, cityChunkKeys, PORT_TOP, VIADUCT_TOP, VIADUCT_NEAR } from '../src/render/Buildings';
import { Port03 } from '../src/render/Port03';
import { Viaducts } from '../src/render/Viaducts';
import { finishJob } from '../src/render/buildBudget';
import { ConferenceView } from '../src/render/ConferenceView';
import { M3_CENTER, M3_CENTER_YAW } from '../src/game/m3Geo';
import { groundHeight } from '../src/world/terrain';

const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
const sim = new Sim(r);
const noop = () => {};
let _t0 = performance.now();
const port = new Port03(noop); PORT_TOP.fn = (x, z, y) => port.obstacleTop(x, z, y);
const via = new Viaducts(noop); VIADUCT_TOP.fn = (x, z, y) => via.top(x, z, 0, y); VIADUCT_NEAR.fn = (x, z, m) => via.top(x, z, m);
console.log('建 Port03＋Viaducts（含模型碰撞）', (performance.now() - _t0).toFixed(0), 'ms', '模型碰撞格子', [...(port as any).cols, ...(via as any).cols.map((c: any) => ({ c }))].reduce((n: number, q: any) => n + q.c.nx * q.c.nz, 0));
via.prebuild(new THREE.Vector3(0, 0, 0), 1e7);
const city = new CityBuildings(noop);
// 城市建築：每一塊都建（近景版本；FAR=1 時遠景版本）
{
  const C: any = city; C.prebuild(new THREE.Vector3(0, 0, 0), 0);
  const keys: string[] = cityChunkKeys();
  for (const key of keys) { const [i, j] = key.split(',').map(Number); C.chunks.delete(key); finishJob(C.build(i, j, !!process.env.FAR)); }
}
const PARTS = (process.env.PARTS || '').split(',').filter(Boolean);
type Stat = { area: number; miss: number; worst: [number, number, number, number][] };
const stats = new Map<string, Stat>();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _n = new THREE.Vector3(), _p = new THREE.Vector3(), _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3();
const M = new THREE.Matrix4(), MI = new THREE.Matrix4();
let rnd = 12345; const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const DENS = +(process.env.DENS || 0.04);      // 每平方公尺幾個點
function sampleMesh(name: string, g: THREE.BufferGeometry, mat: THREE.Matrix4, keyOf: (tri: number) => string) {
  const P = g.getAttribute('position'); const idx = g.getIndex();
  const nt = idx ? idx.count / 3 : P.count / 3;
  for (let t = 0; t < nt; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    _a.fromBufferAttribute(P, i0).applyMatrix4(mat); _b.fromBufferAttribute(P, i1).applyMatrix4(mat); _c.fromBufferAttribute(P, i2).applyMatrix4(mat);
    _e1.subVectors(_b, _a); _e2.subVectors(_c, _a); _n.crossVectors(_e1, _e2);
    const area = _n.length() / 2; if (area < 0.5) continue;
    _n.normalize();
    const key = name + ':' + keyOf(t);
    let st = stats.get(key); if (!st) stats.set(key, (st = { area: 0, miss: 0, worst: [] }));
    const ns = Math.max(1, Math.min(40, Math.round(area * DENS)));
    for (let s = 0; s < ns; s++) {
      let u = rand(), v = rand(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      _p.copy(_a).addScaledVector(_e1, u).addScaledVector(_e2, v);
      // 面內 0.6 m（不知道法線朝內朝外：兩邊都試，任一邊是實心就算有碰撞）
      const y1 = _p.y - _n.y * 0.6, y2 = _p.y + _n.y * 0.6;
      const TOL = +(process.env.TOL ?? 1.0);      // 高度差 1 m 以內（欄杆比碰撞高一點）不算
      const ok = sim.solidTop(_p.x - _n.x * 0.6, y1, _p.z - _n.z * 0.6) >= y1 - TOL || sim.solidTop(_p.x + _n.x * 0.6, y2, _p.z + _n.z * 0.6) >= y2 - TOL;
      st.area += area / ns;
      if (!ok) { st.miss += area / ns; if (st.worst.length < 400) st.worst.push([+_p.x.toFixed(0), +_p.y.toFixed(0), +_p.z.toFixed(0), +sim.solidTop(_p.x, _p.y, _p.z).toFixed(0)]); }
    }
  }
}
function walk(root: THREE.Object3D, label: string) {
  root.updateMatrixWorld(true);
  root.traverse((o: any) => {
    if (!o.isMesh) return;
    const g: THREE.BufferGeometry = o.geometry; if (!g || !g.getAttribute('position')) return;
    const mat = o.material; if (mat && (mat.transparent && !mat.depthWrite)) return;      // 半透明、不寫深度的特效（索、燈）不算
    const nm = label + '/' + (o.name || 'mesh');
    if (o.isInstancedMesh) {
      for (let k = 0; k < o.count; k++) { o.getMatrixAt(k, M); MI.multiplyMatrices(o.matrixWorld, M); sampleMesh(nm, g, MI, () => 'inst'); }
    } else {
      const pa = g.getAttribute('aPart');
      sampleMesh(nm, g, o.matrixWorld, (t) => (pa ? 'p' + Math.round(pa.getX(t * 3)) : '-'));
    }
  });
}
{ const sc = new THREE.Scene(), cv: any = new ConferenceView(sc, {} as any); cv.build(); const gy = (sim as any).centerGround ?? groundHeight(M3_CENTER.x, M3_CENTER.z);
  sim.centerTop(0, 0); cv.root.position.set(M3_CENTER.x, (sim as any).centerGround, M3_CENTER.z); cv.root.rotation.y = -M3_CENTER_YAW; void gy; walk(cv.root, 'center'); }
walk(port.group, 'port');
walk(via.group, 'via');
walk(city.group, 'city');
const rows = [...stats.entries()].map(([k, s]) => ({ k, area: s.area, miss: s.miss, pct: s.miss / Math.max(1, s.area) * 100, w: s.worst }));
rows.sort((a, b) => b.miss - a.miss);
console.log('物件:部位'.padEnd(36), '面積 m²'.padStart(12), '打不到 m²'.padStart(12), '比例');
for (const r of rows) console.log(r.k.padEnd(36), r.area.toFixed(0).padStart(12), r.miss.toFixed(0).padStart(12), r.pct.toFixed(1) + '%');
if (process.env.WORST) for (const r of rows.filter((q) => q.k.includes(process.env.WORST))) console.log(r.k, JSON.stringify(r.w.slice(0, 40)));
// ---- 穿透測試：從 400 m 外水平朝每一棟建築（每 N 棟取一棟）、每個地標打機砲彈（相對速度 1,400 m/s、每秒 60 步），看子彈是不是停在建築上
import { d03Struct } from '../src/world/d03Geo';
if (process.env.NOSWEEP) (sim as any).sweepSolid = () => -1;      // 對照：舊的「只查終點」
const SD = d03Struct(); let shots = 0, stopped = 0; const miss: string[] = [];
const fire = (x: number, y: number, z: number, ang: number, R: number, label: string) => {
  const el = -(rand() * 40 - 5) * Math.PI / 180, ce = Math.cos(el), dx = Math.cos(ang) * ce, dz = Math.sin(ang) * ce, dy = Math.sin(el);      // 俯衝 −35°～仰 5°
  const pos = new THREE.Vector3(x - dx * 400, y - dy * 400, z - dz * 400), vel = new THREE.Vector3(dx * 1400, dy * 1400, dz * 1400);
  // 起點要在空中（不是在別棟建築裡）
  if (sim.solidTop(pos.x, pos.y, pos.z) >= pos.y) return;
  const b: any = { pos, prev: pos.clone(), vel, age: 0, owner: sim.player, alive: true };
  sim.bullets.length = 0; sim.bullets.push(b); shots++;
  for (let i = 0; i < 60 && b.alive; i++) { sim.stepProjectiles(1 / 60); sim.events.length = 0; }
  const along = ((b.pos.x - x) * dx + (b.pos.z - z) * dz) / Math.max(0.1, ce);
  if (!b.alive && along < R + 3) stopped++; else miss.push(label + ' along=' + along.toFixed(0) + ' alive=' + b.alive);
};
const STEPB = +(process.env.STEPB || 25);
for (let i = 0; i < SD.bCount.length; i += STEPB) {
  const o = SD.bStart[i] * 2, c = SD.bCount[i]; let cx = 0, cz = 0; for (let k = 0; k < c; k++) { cx += SD.bPts[o + k * 2]; cz += SD.bPts[o + k * 2 + 1]; } cx /= c; cz /= c;
  let R = 0; for (let k = 0; k < c; k++) R = Math.max(R, Math.hypot(SD.bPts[o + k * 2] - cx, SD.bPts[o + k * 2 + 1] - cz));
  if (sim.solidTop(cx, SD.bBase[i] + SD.bH[i] * 0.5, cz) < SD.bBase[i] + SD.bH[i] * 0.5) continue;      // 中心不在建築裡（L 形）
  const kk = Math.floor(rand() * c), f = 0.15 + rand() * 0.7, ax = cx + (SD.bPts[o + kk * 2] - cx) * f, az = cz + (SD.bPts[o + kk * 2 + 1] - cz) * f;
  const ay = SD.bBase[i] + SD.bH[i] * (0.2 + 0.75 * rand());
  if (sim.solidTop(ax, ay, az) < ay) continue;
  fire(ax, ay, az, rand() * 6.283, R * 2, 'b' + i);
}
const bShots = shots, bStop = stopped;
console.log(`穿透測試（城市建築，每 ${STEPB} 棟一棟）：${bShots} 發，擋下 ${bStop}（${(bStop / Math.max(1, bShots) * 100).toFixed(1)}%）`);
for (const m of miss.slice(0, 10)) console.log('  穿過：', m);
// 效能：低空線段（20 m）逐段查的耗時
{ const a = new THREE.Vector3(), b = new THREE.Vector3(), o = new THREE.Vector3(); let n = 0; const t0 = performance.now();
  for (let i = 0; i < 20000; i++) { const x = -8000 + rand() * 20000, z = -2000 + rand() * 30000; a.set(x, 60 + rand() * 40, z); b.set(x + 16, a.y - 8, z + 12); if (sim.sweepSolid(a, b, o) >= 0) n++; }
  console.log(`逐段查：20,000 條低空線段 ${(performance.now() - t0).toFixed(0)} ms（每條 ${((performance.now() - t0) / 20000 * 1000).toFixed(1)} µs），撞到 ${n}`); }
// 判定
const IGNORE = ['tunnel03:p43', 'craneLamps'];      // 隧道頂的噴流風機（隧道內部另有碰撞規則）、起重機燈（小燈）
const bad = rows.filter((q) => q.miss > 500 && q.pct > 5 && !IGNORE.some((k) => q.k.includes(k)));
const okShots = bStop / Math.max(1, bShots) >= 0.995;
console.log(bad.length ? 'FAIL 畫面有、碰撞沒有：' + bad.map((q) => q.k + ' ' + q.pct.toFixed(1) + '%').join('、') : 'PASS 每一類物件看得到的面積，打不到的都在 5% 以下（或小於 500 m²）');
console.log(okShots ? 'PASS 穿透測試' : 'FAIL 穿透測試');
process.exit(bad.length || !okShots ? 1 : 0);
