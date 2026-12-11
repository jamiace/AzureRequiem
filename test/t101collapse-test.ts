// 46.77：台北 101 漸進式壓垮（導演：「101 怎麼會在半空中一節一節斷開，像切蛋糕？」）。無畫面模擬（t101Fall.ts）：
//   每種打法（不同方向、高度、核爆、空拍機模式的核爆）都跑完整個倒塌，每 1/30 秒：
//   1. 沒有 NaN；整座塔的最高點只降不升；上段傾角 ≤ 0.4 rad（不會整根倒下）；塔尖最後才斜
//   2. 不會在半空中分開：每一節的底面中心都貼著下面那一節的頂面中心（上段在傾斜的座標裡、下段只看高度）
//   3. 每個頂點不低於地面（下段照完好時的基準）；下段由上往下、上段由下往上被壓
//   4. 碰撞（Port03.obstacleTop → T101F.top；terrainHeight 也走這裡）每 0.5 秒：每個頂點都在碰撞裡面；碰撞比畫面多出來的高度（3 m 格子）
//   5. 倒完：原址瓦礫堆高度、K = 1、600 m 高穿得過；reset 後恢復完好
//   6. 特效（CollapseFx，替身記錄）：開始 0.5 秒內就有大量粉塵、碎塊；總數；煙的顏色（2 淺灰：1 中灰、最暗 ≥ 0.45）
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
import { groundHeight, terrainHeight } from '../src/world/terrain';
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

// ---- 特效替身（CollapseFx 用真的）：記錄數量、煙的顏色、發射時間
const fxLog: Record<string, number> = { explosion: 0, smoke: 0, skirt: 0, fire: 0 };
const col = { n: 0, light: 0, mid: 0, other: 0, min: 1 };
const rec = (k: string) => (_p: any, _vx: number, _vy: number, _vz: number, _l: number, _s0: number, _s1: number, r: number, g: number, b: number) => {
  fxLog[k]++; if (k === 'fire') return;
  col.n++; col.min = Math.min(col.min, r, g, b);
  if (g >= 0.695 && g <= 0.805) col.light++; else if (g >= 0.465 && g <= 0.555) col.mid++; else col.other++;
};
const fxStub: any = { softSmoke: false, bldSmoke: false, explosion: () => fxLog.explosion++, smoke: { emit: rec('smoke') }, skirt: { emit: rec('skirt') }, fire: { emit: rec('fire') } };
const cfx = new CollapseFx(new THREE.Scene(), fxStub);
const chunkN = () => (cfx as any).chunks.length as number;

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
/** 第 i 節原本的（局部）點 (lx, ly, lz)（相對地面中心）→ 目前的世界座標 */
function secPt(i: number, lx: number, ly: number, lz: number, out: THREE.Vector3) { return out.set(X + lx, base + ly, Z + lz).applyMatrix4(T101F.mats[i]); }
/** 第 i 節目前的「上」軸和垂直的夾角 */
function tiltOf(i: number) { const e = T101F.mats[i].elements, L = Math.hypot(e[4], e[5], e[6]); return Math.acos(Math.max(-1, Math.min(1, e[5] / L))); }
const rows: string[] = [];
function run(name: string, trigger: () => boolean, wantDir: [number, number] | null, drone = false) {
  DESTRUCT.reset(); cfx.clear(); for (const k in fxLog) fxLog[k] = 0;
  const bld0 = countBld();
  if (!ok(trigger(), `${name}：開始倒塌`)) return null;
  const end = T101F.end, dt = 1 / 30, f = T101F.b;
  const dir = [T101F.dx, T101F.dz];
  if (wantDir) ok(dir[0] * wantDir[0] + dir[1] * wantDir[1] > 0.95, `${name}：倒向 (${dir[0].toFixed(2)}, ${dir[1].toFixed(2)})，應為 (${wantDir[0].toFixed(2)}, ${wantDir[1].toFixed(2)})（受損節 ${f}，${T101_SECS[f].y0.toFixed(0)}–${(T101_SECS[f].y0 + T101_SECS[f].h).toFixed(0)} m）`);
  ok(DESTRUCT.fallOf.get(slot) === end && end > 14 && end < 30, `${name}：倒塌時間 ${end.toFixed(1)} 秒（碰到底 ${T101F.tD.toFixed(1)} 秒；DESTRUCT.fallOf）`);
  const midAcc: { mean: number; p95: number; min: number; n: number }[] = [];
  let pen = 0, collMiss = 0, collMissN = 0, tStep = 0, nan = 0, rise = 0, prevTop = Infinity, thMax = 0, thMaxM = 0, gap = 0, gapLo = 0, spireEarly = 0, fx05 = '', fxOk05 = false;
  const topAt: string[] = [];
  while (DESTRUCT.time - DESTRUCT.t0[slot] < end + 2) {
    if (drone) sim.stepDrone(dt); else DESTRUCT.update(dt);
    cfx.update(dt);
    T101F.ensure();
    const el = DESTRUCT.time - DESTRUCT.t0[slot];
    if (T101F.mats.some((m) => m.elements.some((v) => !Number.isFinite(v)))) nan++;
    // 最高點只降不升、不低於地面
    let top = -Infinity;
    for (let i = 0; i < T101_NSEC; i++) eachV(i, (x, y, z) => { if (y > top) top = y; const d = y - groundHeight(x, z) - Math.min(0, clear0[i]); if (d < pen) pen = d; });
    if (top > prevTop + 0.05) rise = Math.max(rise, top - prevTop);
    prevTop = top;
    if (tStep % 60 === 0) topAt.push(`${el.toFixed(0)}s ${(top - base).toFixed(0)}`);
    // 傾角：上段（屋頂那一節）、塔尖在碰到底前不多斜
    thMax = Math.max(thMax, T101F.info.th); thMaxM = Math.max(thMaxM, tiltOf(12));
    if (el < T101F.tD - T101F_T.LEAN_PRE - 0.1 && tiltOf(13) > tiltOf(12) + 0.01) spireEarly++;
    // 不會在半空中分開：上段每一節的底面中心 = 下一節的頂面中心；下段只看高度
    for (let i = 2; i <= 13; i++) {
      const q = T101_SECS[i], p = T101_SECS[i - 1];
      secPt(i, 0, q.y0, q.cz, _a); secPt(i - 1, 0, p.y0 + p.h, p.cz, _b);
      if (i <= f) gapLo = Math.max(gapLo, Math.abs(_a.y - _b.y)); else if (i > f + 1) gap = Math.max(gap, _a.distanceTo(_b));
    }
    // 碰撞（每 0.5 秒）：每個頂點都在碰撞裡
    if (++tStep % 15 === 0) for (let i = 0; i < T101_NSEC; i++) eachV(i, (x, y, z) => { collMissN++; if (port.obstacleTop(x, z, y) < y - 0.5) { collMiss++; if (process.env.DIAG && collMiss < 6) console.log('  miss', name, 'el', el.toFixed(2), 'sec', i, 'v', x.toFixed(1), y.toFixed(1), z.toFixed(1), 'top', port.obstacleTop(x, z, y).toFixed(1)); } });
    if (tStep % 60 === 0) midAcc.push(excess());
    // 開始 0.5 秒：已經有大量粉塵、碎塊
    if (!fx05 && el >= 0.5) { fx05 = `粉塵 ${fxLog.smoke}、碎塊 ${chunkN()}、火光 ${fxLog.fire}`; fxOk05 = fxLog.smoke >= 100 && chunkN() >= 80; }
  }
  const midEx = { n: midAcc.reduce((a, e) => a + e.n, 0), mean: midAcc.reduce((a, e) => a + e.mean * e.n, 0) / Math.max(1, midAcc.reduce((a, e) => a + e.n, 0)), p95: Math.max(...midAcc.map((e) => e.p95)), min: Math.min(...midAcc.map((e) => e.min)) };
  ok(DESTRUCT.K(slot) === 1, `${name}：倒完 K = 1`);
  ok(nan === 0, `${name}：矩陣沒有 NaN／Infinity（${nan} 幀）`);
  ok(rise < 0.5, `${name}：整座塔的最高點只降不升（最多升 ${rise.toFixed(2)} m）：${topAt.join('、')} m`);
  ok(thMax <= 0.4 && thMaxM <= 0.4 && thMaxM > 0.2, `${name}：上段傾角最大 ${(thMaxM * 57.3).toFixed(1)}°（計畫 ${(thMax * 57.3).toFixed(1)}°，上限 23°；不會整根倒下）`);
  ok(spireEarly === 0, `${name}：塔尖碰到底前不多斜（${spireEarly} 幀）`);
  ok(gap < 1 && gapLo < 1, `${name}：沒有在半空中分開：上段相鄰兩節接縫最大 ${gap.toFixed(3)} m、下段高度差最大 ${gapLo.toFixed(3)} m`);
  ok(pen > -1.5, `${name}：全程不低於地面：最深 ${(-pen).toFixed(2)} m（容許 1.5）`);
  let lo = true, up = true; for (let i = 2; i < f; i++) if (!(T101F.crushT[i] <= T101F.crushT[i - 1])) lo = false; for (let i = f + 2; i <= 12; i++) if (!(T101F.crushT[i] >= T101F.crushT[i - 1])) up = false;
  ok(lo && up && T101F.crushT[f] === 0, `${name}：受損節先壓（0 s）；下段由上往下（${Array.from({ length: f - 1 }, (_, k) => T101F.crushT[f - 1 - k].toFixed(1)).join(' → ')} s）、上段由下往上（${Array.from({ length: 12 - f }, (_, k) => T101F.crushT[f + 1 + k].toFixed(1)).join(' → ')} s）`);
  ok(collMiss === 0, `${name}：碰撞包住畫面：每 0.5 秒 ${collMissN} 個頂點，凸出碰撞 0.5 m 以上 ${collMiss} 個`);
  const ex = excess();
  ok(ex.mean < 8 && ex.min > -3, `${name}：倒完碰撞比畫面（3 m 格子 ${ex.n} 格）高出平均 ${ex.mean.toFixed(1)} m、95% 在 ${ex.p95.toFixed(1)} m 以內、最低 ${ex.min.toFixed(1)} m`);
  ok(midEx.n > 0 && midEx.mean < 8 && midEx.min > -3, `${name}：倒塌中（每 2 秒）碰撞比畫面高出平均 ${midEx.mean.toFixed(1)} m、95% 在 ${midEx.p95.toFixed(1)} m 以內、最低 ${midEx.min.toFixed(1)} m（${midEx.n} 格）`);
  let pile = -Infinity; for (let x = -80; x <= 80; x += 5) for (let z = -80; z <= 80; z += 5) pile = Math.max(pile, port.obstacleTop(X + x, Z + z) - base);
  const th = terrainHeight(X, Z) - base;
  let visTop = -Infinity; for (let i = 0; i < T101_NSEC; i++) eachV(i, (_x, y) => { visTop = Math.max(visTop, y - base); });
  ok(pile > 50 && pile < 140, `${name}：原址（±80 m）瓦礫堆最高 ${pile.toFixed(0)} m（原塔 ${T101_TOP} m）；塔址 terrainHeight（__th）${th.toFixed(0)} m；畫面最高點（含斜躺的塔尖）${visTop.toFixed(0)} m`);
  ok(Math.abs(th - pile) < 40 || th <= pile + 1, `${name}：倒完 __th 和瓦礫堆一致（${th.toFixed(0)} / ${pile.toFixed(0)} m）`);
  const spT = tiltOf(13);
  ok(spT > 0.9 && spT < 1.45, `${name}：塔尖最後斜躺 ${(spT * 57.3).toFixed(0)}°`);
  ok(fxOk05, `${name}：開始 0.5 秒內：${fx05}`);
  const fx = `粉塵 ${fxLog.smoke}、塵土 ${fxLog.skirt}、火光 ${fxLog.fire}、爆炸 ${fxLog.explosion}、碎塊 ${chunkN()}（場上）`;
  ok(fxLog.smoke > 1500 && fxLog.skirt > 300 && chunkN() > 300 && fxLog.smoke < 9000 && fxLog.skirt < 1400, `${name}：特效 ${fx}`);
  { _a.set(X + 400, base + 600, Z); _b.set(X - 400, base + 600, Z); ok(sim.sweepSolid(_a, _b, _o) < 0, `${name}：倒完 600 m 高飛彈穿過原本塔身`); }
  rows.push(`| ${name} | ${f}（${T101_SECS[f].y0.toFixed(0)} m） | (${dir[0].toFixed(2)}, ${dir[1].toFixed(2)}) | ${(thMaxM * 57.3).toFixed(1)}° | ${T101F.tD.toFixed(1)} | ${end.toFixed(1)} | ${(-pen).toFixed(2)} | ${collMiss}/${collMissN} | ${ex.mean.toFixed(1)}/${ex.p95.toFixed(1)} | ${pile.toFixed(0)} | ${countBld() - bld0} | ${fx05} |`);
  return true;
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
// ---- 煙的顏色（46.77：建築不要黑煙；2 淺灰 0.70–0.80：1 中灰 0.47–0.55）
{ const sh = col.light / Math.max(1, col.light + col.mid); ok(col.n > 1000 && col.other === 0 && col.min >= 0.45 && sh > 0.6 && sh < 0.73, `101 倒塌的煙、粉塵 ${col.n} 顆：淺灰 ${col.light}、中灰 ${col.mid}（淺灰占 ${(sh * 100).toFixed(1)}%）、其他 ${col.other}、最暗的色版 ${col.min.toFixed(3)}`); }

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
console.log('\n| 打法 | 受損節 | 倒向 | 最大傾角 | 碰到底 s | 倒完 s | 最深入地 m | 頂點凸出碰撞 | 倒完碰撞多出 平均/95% m | 原址瓦礫 m | 壓垮城市建築 | 開始 0.5 秒 |');
for (const t of rows) console.log(t);
console.log(fails ? `FAIL ${fails} 項` : 'ALL PASS');
process.exit(fails ? 1 : 0);
