// 46.68：台北 101 分節倒塌（導演：「101倒塌竟然是原地摺疊起來??? 你搞笑」）。無畫面模擬（t101Fall.ts）：
//   每種打法（不同方向、高度、核爆、空拍機模式的核爆）都跑完整個倒塌，每 1/30 秒：
//   1. 每一節的每個頂點（用和著色器同一組矩陣 T101F.mats 轉換）：不低於地面（groundHeight）超過容許值；下段照完好時的基準（基座本來就埋進地面 1 m）
//   2. 倒向 = 焦黑斑最多的一側（核爆：背向爆心）；上段往那邊倒、落點沿倒向散開；下段一節一節壓垮（時間由上往下）
//   3. 倒完：上段每節躺在地上（最低的頂點貼地），都在瓦礫範圍（T101F.area）裡；K = 1
//   4. 碰撞（Port03.obstacleTop → T101F.top）每 0.5 秒：每個頂點都在碰撞裡面（畫面不會凸出碰撞）；碰撞比畫面多出來的高度（6 m 格子）
//   5. 飛彈打得到半空中正在落下的節；倒完 600 m 高穿得過；reset 後恢復完好
//   6. 特效（CollapseFx，替身記錄）：粉塵、塵土、碎塊、爆炸的數量
//   用法：和 t101-test 一樣用 esbuild 打包後 node 執行。
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { PORT_TOP, buildingTop } from '../src/render/Buildings';
import { Port03, TAIPEI101, T101_SC, T101_TOP } from '../src/render/Port03';
import { CollapseFx } from '../src/render/CollapseFx';
import { DESTRUCT } from '../src/world/destruct';
import { T101F, T101F_T, T101_SECS, T101_NSEC } from '../src/world/t101Fall';
import { groundHeight } from '../src/world/terrain';
import { MeshCollider } from '../src/world/meshCollider';

let fails = 0;
const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; return c; };
const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
const sim = new Sim(r);
const port = new Port03(() => {}); PORT_TOP.fn = (x, z, y) => port.obstacleTop(x, z, y);
buildingTop(0, 0);      // 城市建築索引（落地壓垮建築用）
const X = TAIPEI101.x, Z = TAIPEI101.z, base = groundHeight(X, Z) - 1;
const slot = (DESTRUCT as any).t101Slot as number;
const mesh = port.group.children.find((o) => o.name === 'taipei101') as THREE.Mesh;
const G = mesh.geometry, PA = G.getAttribute('position'), SA = G.getAttribute('aSec');
ok(!!SA && !G.getAttribute('aDes'), '101 網格帶 aSec（分節），不再用 aDes（一般建築的往下壓）');
// 每節的頂點（去掉重複）
const secV: number[][] = Array.from({ length: T101_NSEC }, () => []);
{ const seen = new Set<string>(); for (let i = 0; i < PA.count; i++) { const k = PA.getX(i).toFixed(2) + ',' + PA.getY(i).toFixed(2) + ',' + PA.getZ(i).toFixed(2) + ',' + SA.getX(i); if (seen.has(k)) continue; seen.add(k); secV[Math.round(SA.getX(i)) - 2].push(PA.getX(i), PA.getY(i), PA.getZ(i)); } }
ok(secV.every((v) => v.length > 0), '14 節都有頂點：' + secV.map((v) => v.length / 3).join('/'));
// 每節的頂點都在 T101_SECS 的方塊裡（碰撞的 OBB 包得住畫面）
{
  let bad = 0, worst = 0;
  for (let i = 0; i < T101_NSEC; i++) { const q = T101_SECS[i], v = secV[i]; for (let k = 0; k < v.length; k += 3) { const lx = v[k] - X, ly = v[k + 1] - base, lz = v[k + 2] - Z; const o = Math.max(Math.abs(lx) - q.hw, ly - (q.y0 + q.h), q.y0 - ly, Math.abs(lz - q.cz) - q.hd); if (o > 0.01) { bad++; worst = Math.max(worst, o); } } }
  ok(bad === 0, `每節的頂點都在該節的方塊（T101_SECS）裡：超出 ${bad} 個（最多 ${worst.toFixed(2)} m）`);
}
const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _o = new THREE.Vector3();
/** 第 i 節頂點目前（T101F.mats）的世界座標，逐一呼叫 f */
function eachV(i: number, f: (x: number, y: number, z: number) => void) { const v = secV[i], m = T101F.mats[i]; for (let k = 0; k < v.length; k += 3) { _v.set(v[k], v[k + 1], v[k + 2]).applyMatrix4(m); f(_v.x, _v.y, _v.z); } }
// 完好時每節最低的頂點離地（下段的基準）
const clear0 = new Float64Array(T101_NSEC);
DESTRUCT.reset(); T101F.ensure();
for (let i = 0; i < T101_NSEC; i++) { let m = Infinity; eachV(i, (x, y, z) => { m = Math.min(m, y - groundHeight(x, z)); }); clear0[i] = m; }
ok(T101F.mats.every((m) => m.equals(new THREE.Matrix4())), '完好時 14 個矩陣都是單位矩陣（畫面和 46.58 一樣）');

// ---- 特效替身（CollapseFx 用真的）
const fxLog: Record<string, number> = { explosion: 0, smoke: 0, skirt: 0, fire: 0 };
const fxStub: any = { softSmoke: false, explosion: () => fxLog.explosion++, smoke: { emit: () => fxLog.smoke++ }, skirt: { emit: () => fxLog.skirt++ }, fire: { emit: () => fxLog.fire++ } };
const cfx = new CollapseFx(new THREE.Scene(), fxStub);

// ---- 打法：10 發普通飛彈（和 t101-test 一樣用 sweepSolid 找外牆）
function shoot(dirs: [number, number][], hts: number[]) {
  for (let i = 0; i < 10; i++) {
    const [dx, dz] = dirs[i % dirs.length], y = base + hts[i % hts.length];
    _a.set(X + dx * 400, y, Z + dz * 400); _b.set(X, y, Z);
    let hit: THREE.Vector3 | null = null;
    for (let s = 0; s < 40 && !hit; s++) { const p0 = _a.clone().lerp(_b, s / 40), p1 = _a.clone().lerp(_b, (s + 1) / 40); if (sim.sweepSolid(p0, p1, _o) >= 0) hit = _o.clone(); else if (p1.y <= sim.solidTop(p1.x, p1.y, p1.z)) hit = p1.clone(); }
    if (!hit) return false;
    sim.emit({ type: 'explosion', pos: hit, size: 0.8, missile: true } as any);
    DESTRUCT.update(0.3);
  }
  return DESTRUCT.t0[slot] >= 0;
}
interface Res { name: string; pen: number; penLo: number; restMin: number; restMax: number; outArea: number; collMiss: number; collMissN: number; excessMean: number; excessMax: number; end: number; land: number[]; dist: number[]; pile: number; crushOrder: boolean; dir: number[]; b: number; crushedBld: number; fx: string }
const rows: string[] = [];
function run(name: string, trigger: () => boolean, wantDir: [number, number] | null, drone = false): Res | null {
  DESTRUCT.reset(); cfx.clear(); for (const k in fxLog) fxLog[k] = 0;
  const bld0 = countBld();
  if (!ok(trigger(), `${name}：開始倒塌`)) return null;
  const T = T101F_T, end = T101F.end, dt = 1 / 30;
  const dir = [T101F.dx, T101F.dz];
  if (wantDir) ok(dir[0] * wantDir[0] + dir[1] * wantDir[1] > 0.95, `${name}：倒向 (${dir[0].toFixed(2)}, ${dir[1].toFixed(2)})，應為 (${wantDir[0].toFixed(2)}, ${wantDir[1].toFixed(2)})（斷裂在第 ${T101F.b} 節，${T101_SECS[T101F.b].y0.toFixed(0)} m）`);
  ok(DESTRUCT.fallOf.get(slot) === end && end > 14 && end < 30, `${name}：倒塌時間 ${end.toFixed(1)} 秒（DESTRUCT.fallOf）`);
  const midAcc: { mean: number; p95: number; min: number; n: number; edge: number }[] = [];
  let pen = 0, penLo = 0, collMiss = 0, collMissN = 0, tStep = 0, midHit = false, midTried = false;
  const tl = (i: number) => T.TILT + T101F.tauL[i];
  while (DESTRUCT.time - DESTRUCT.t0[slot] < end + 2) {
    if (drone) sim.stepDrone(dt); else DESTRUCT.update(dt);
    cfx.update(dt);
    T101F.ensure();
    const el = DESTRUCT.time - DESTRUCT.t0[slot];
    for (let i = 0; i < T101_NSEC; i++) {
      let m = Infinity; eachV(i, (x, y, z) => { const d = y - groundHeight(x, z); if (d < m) m = d; });
      if (i >= T101F.b) pen = Math.min(pen, m); else penLo = Math.min(penLo, m - Math.min(0, clear0[i]));
    }
    // 碰撞（每 0.5 秒）：每個頂點都在碰撞裡
    if (++tStep % 15 === 0) for (let i = 0; i < T101_NSEC; i++) eachV(i, (x, y, z) => { collMissN++; if (port.obstacleTop(x, z, y) < y - 0.5) { collMiss++; if (process.env.DIAG && collMiss < 6) console.log('  miss', name, 'el', el.toFixed(2), 'sec', i, 'v', x.toFixed(1), y.toFixed(1), z.toFixed(1), 'top', port.obstacleTop(x, z, y).toFixed(1), 'T101F.top', T101F.top(x, z, y).toFixed(1), 'box', Array.from(T101F.box(i)).map((v) => v.toFixed(0)).join(','), 'area', T101F.area.map((v) => v.toFixed(0)).join(',')); } });
    if (tStep % 60 === 0) { const e = excess(); midAcc.push(e); }
    // 半空中落下的節：飛彈水平飛過它的質心會撞到
    if (!midTried && el > T.TILT + 2) {
      const i = T101_NSEC - 3; if (el < tl(i) - 1) { midTried = true; T101F.center(i, _v); _a.set(_v.x - 300, _v.y, _v.z); _b.set(_v.x + 300, _v.y, _v.z); midHit = sim.sweepSolid(_a, _b, _o) >= 0 && Math.abs(_o.y - _v.y) < 1; }
    }
  }
  const midEx = { n: midAcc.reduce((a, e) => a + e.n, 0), mean: midAcc.reduce((a, e) => a + e.mean * e.n, 0) / Math.max(1, midAcc.reduce((a, e) => a + e.n, 0)), p95: Math.max(...midAcc.map((e) => e.p95)), min: Math.min(...midAcc.map((e) => e.min)) };
  ok(midTried && midHit, `${name}：飛彈打得到半空中落下的節（第 ${T101_NSEC - 3} 節）`);
  ok(DESTRUCT.K(slot) === 1, `${name}：倒完 K = 1`);
  // 倒完：上段每節躺在地上，在瓦礫範圍裡
  let restMin = Infinity, restMax = -Infinity, outArea = 0; const land: number[] = [], dist: number[] = [];
  const A = T101F.area;
  for (let i = T101F.b; i < T101_NSEC; i++) {
    let m = Infinity; eachV(i, (x, y, z) => { m = Math.min(m, y - groundHeight(x, z)); if (x < A[0] || x > A[2] || z < A[1] || z > A[3]) outArea++; });
    restMin = Math.min(restMin, m); restMax = Math.max(restMax, m); land.push(tl(i)); T101F.center(i, _v); dist.push(Math.hypot(_v.x - X, _v.z - Z));
  }
  // 下段：由上往下壓垮
  let crushOrder = true; for (let i = 2; i < T101F.b; i++) if (!(T101F.crushT[i] < T101F.crushT[i - 1])) crushOrder = false;
  // 碰撞比畫面多出多少：把倒完的網格（同一組矩陣）做成 MeshCollider（3 m 格子，每格畫面的最高點），和碰撞比
  const ex = excess(); const exS = ex.mean, exN = 1, exMax = ex.p95;
  let pile = -Infinity; for (let x = -80; x <= 80; x += 5) for (let z = -80; z <= 80; z += 5) pile = Math.max(pile, port.obstacleTop(X + x, Z + z) - base);
  const fx = `粉塵 ${fxLog.smoke}、塵土 ${fxLog.skirt}、火光 ${fxLog.fire}、爆炸 ${fxLog.explosion}、碎塊 ${(cfx as any).chunks.length}（場上）`;
  const res: Res = { name, pen, penLo, restMin, restMax, outArea, collMiss, collMissN, excessMean: exS / Math.max(1, exN), excessMax: exMax, end, land, dist, pile, crushOrder, dir, b: T101F.b, crushedBld: countBld() - bld0, fx };
  ok(pen > -1.5, `${name}：上段 ${T101_NSEC - T101F.b} 節全程不低於地面：最深 ${(-pen).toFixed(2)} m（容許 1.5）`);
  ok(penLo > -1.5, `${name}：下段 ${T101F.b} 節（含裙樓）全程不比完好時更深入地面：最多多 ${(-penLo).toFixed(2)} m`);
  ok(restMin > -1.5 && restMax < 4, `${name}：倒完上段每節貼地（最低頂點離地 ${restMin.toFixed(2)}～${restMax.toFixed(2)} m）`);
  ok(outArea === 0, `${name}：倒完的頂點都在瓦礫範圍（${((A[2] - A[0]) / 1000).toFixed(2)} × ${((A[3] - A[1]) / 1000).toFixed(2)} km）裡`);
  ok(crushOrder, `${name}：下段由上往下一節一節壓垮（${Array.from({ length: T101F.b - 1 }, (_, k) => T101F.crushT[T101F.b - 1 - k].toFixed(1)).join(' → ')} s）`);
  ok(collMiss === 0, `${name}：碰撞包住畫面：每 0.5 秒 ${collMissN} 個頂點，凸出碰撞 0.5 m 以上 ${collMiss} 個`);
  ok(res.excessMean < 8 && ex.min > -3, `${name}：倒完碰撞比畫面（3 m 格子 ${ex.n} 格）高出平均 ${res.excessMean.toFixed(1)} m、95% 在 ${exMax.toFixed(1)} m 以內、最低 ${ex.min.toFixed(1)} m`);
  ok(midEx.n > 0 && midEx.mean < 8 && midEx.min > -3, `${name}：倒塌中（每 2 秒）碰撞比畫面高出平均 ${midEx.mean.toFixed(1)} m、95% 在 ${midEx.p95.toFixed(1)} m 以內、最低 ${midEx.min.toFixed(1)} m（${midEx.n} 格）`);
  ok(pile < 140, `${name}：原址（±80 m）瓦礫堆最高 ${pile.toFixed(0)} m（原塔 ${T101_TOP} m）`);
  ok(fxLog.smoke > 500 && fxLog.skirt > 150 && (cfx as any).chunks.length > 150, `${name}：特效 ${fx}`);
  // 碰撞：原本塔身 600 m 高穿得過
  { _a.set(X + 400, base + 600, Z); _b.set(X - 400, base + 600, Z); ok(sim.sweepSolid(_a, _b, _o) < 0, `${name}：倒完 600 m 高飛彈穿過原本塔身`); }
  rows.push(`| ${name} | ${res.b}（${T101_SECS[res.b].y0.toFixed(0)} m） | (${dir[0].toFixed(2)}, ${dir[1].toFixed(2)}) | ${end.toFixed(1)} | ${land.map((t) => t.toFixed(1)).join('/')} | ${dist.map((d) => d.toFixed(0)).join('/')} | ${(-pen).toFixed(2)} | ${restMin.toFixed(2)}～${restMax.toFixed(2)} | ${collMiss}/${collMissN} | ${res.excessMean.toFixed(1)}/${exMax.toFixed(1)} | ${pile.toFixed(0)} | ${res.crushedBld} |`);
  return res;
}
/** 目前姿態的網格 → MeshCollider（畫面的頂高）；每格中心：碰撞 − 畫面。回傳平均、95 百分位 */
function excess() {
  const g = new THREE.BufferGeometry(), P = new Float32Array(PA.count * 3);
  for (let i = 0; i < PA.count; i++) { _v.set(PA.getX(i), PA.getY(i), PA.getZ(i)).applyMatrix4(T101F.mats[Math.round(SA.getX(i)) - 2]); P[i * 3] = _v.x; P[i * 3 + 1] = _v.y; P[i * 3 + 2] = _v.z; }
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  const mc = new MeshCollider([{ g }], 3), d: number[] = []; let edge = 0, dbg = 0, lowest = Infinity;
  for (let gx = 0; gx < mc.nx; gx++) for (let gz = 0; gz < mc.nz; gz++) { const x = mc.x0 + (gx + 0.5) * 3, z = mc.z0 + (gz + 0.5) * 3, v = mc.at(x, z); if (v === -Infinity) continue; let t3 = -Infinity; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) t3 = Math.max(t3, T101F.top(x + a * 1.45, z + b * 1.45)); if (t3 === -Infinity) { edge++; continue; } lowest = Math.min(lowest, t3 - v); const t = T101F.top(x, z); if (t === -Infinity) { edge++; continue; } if (!isFinite(t)) { if (dbg++ < 3) console.log('  INF', x, z, (DESTRUCT.time - DESTRUCT.t0[slot]).toFixed(2), T101F.top(x, z)); } d.push(t - v); if (process.env.DIAG && t - v > 50 && dbg++ < 4) { const who: string[] = []; for (let i = 0; i < T101_NSEC; i++) { const b = T101F.box(i); if (x >= b[0] && x <= b[1] && z >= b[4] && z <= b[5]) who.push(i + ':' + b[2].toFixed(0) + '-' + b[3].toFixed(0)); } console.log('  ex', (t - v).toFixed(1), 'at', x.toFixed(0), z.toFixed(0), 'vis', v.toFixed(1), 'col', t.toFixed(1), 'el', (DESTRUCT.time - DESTRUCT.t0[slot]).toFixed(1), who.join(' ')); } }
  d.sort((a, b) => a - b);
  return { mean: d.reduce((a, b) => a + b, 0) / Math.max(1, d.length), p95: d[Math.floor(d.length * 0.95)] ?? 0, min: lowest, n: d.length, edge };
}
function countBld() { let n = 0; for (let s = 0; s < DESTRUCT.n; s++) if (DESTRUCT.slotB[s] >= 0 && DESTRUCT.t0[s] >= 0) n++; return n; }

const E: [number, number] = [1, 0], S: [number, number] = [0, -1];
run('+x 側 600 m', () => shoot([E], [560, 600, 640, 580, 620]), E);
run('−z 側低處 250 m', () => shoot([S], [240, 260, 280, 250]), [0, -1]);
run('−x 側高處 900 m', () => shoot([[-1, 0]], [880, 900, 920]), [-1, 0]);
run('+x、−z 兩面 450 m', () => shoot([E, S], [430, 470, 450]), [Math.SQRT1_2, -Math.SQRT1_2]);
run('核爆（+x 1.5 km、300 m 高）', () => { DESTRUCT.nukeRing(X + 1500, base + 300, Z, 0, 1e5, 8000); return DESTRUCT.t0[slot] >= 0; }, [-1, 0]);
run('空拍機模式核爆（−x +z 各 700 m）', () => { sim.nuke(new THREE.Vector3(X - 700, base + 500, Z + 700), null, 4572, null); for (let i = 0; i < 400 && DESTRUCT.t0[slot] < 0; i++) sim.stepDrone(0.05); return DESTRUCT.t0[slot] >= 0; }, [Math.SQRT1_2, -Math.SQRT1_2], true);
(sim as any).nukeWaves.length = 0; (sim as any).mushrooms.length = 0;

// ---- reset
DESTRUCT.reset(); T101F.ensure(); T101_SC.update();
ok(!T101F.active() && T101F.mats.every((m) => m.equals(new THREE.Matrix4())) && T101F.U.uT101F.value === 0 && sim.solidTop(X, base + 600, Z) >= base + 600 && T101_SC.uT101Off.value === 0, 'reset：矩陣回到單位矩陣、碰撞恢復完好、燈恢復');
// ---- 效能：每一幀的 ensure（14 節）＋ 1,000 次碰撞查詢；倒塌開始的計畫
{
  shoot([E], [600]); for (let i = 0; i < 10 && DESTRUCT.t0[slot] < 0; i++) shoot([E], [600]);
  let t = performance.now(); for (let i = 0; i < 300; i++) { DESTRUCT.update(1 / 60); T101F.ensure(); for (let k = 0; k < 1000; k++) port.obstacleTop(X + (k % 40) * 20 - 400, Z + Math.floor(k / 40) * 20 - 250, base + 300); }
  const per = (performance.now() - t) / 300;
  t = performance.now(); for (let i = 0; i < 20; i++) T101F.start(1, 0.3, 500); const pl = (performance.now() - t) / 20;
  ok(per < 4 && pl < 30, `效能：每幀 ensure ＋ 1,000 次碰撞 ${per.toFixed(2)} ms；倒塌開始的計畫 ${pl.toFixed(1)} ms`);
  DESTRUCT.reset();
}
console.log('\n| 打法 | 斷裂節 | 倒向 | 倒完 s | 上段各節落地 s | 上段各節離塔址 m | 最深入地 m | 倒完貼地 m | 頂點凸出碰撞 | 倒完碰撞多出 平均/95% m | 原址瓦礫 m | 壓垮城市建築 |');
for (const t of rows) console.log(t);
console.log(fails ? `FAIL ${fails} 項` : 'ALL PASS');
process.exit(fails ? 1 : 0);
