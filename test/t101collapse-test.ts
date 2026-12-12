// 46.79：台北 101 的倒塌（導演指定倒法，取代 46.77 的漸進式壓垮）。無畫面模擬（t101Fall.ts、CollapseFx 替身記錄）：
//   每種打法（不同方向、高度、核爆、空拍機模式的核爆）都跑完整個倒塌（到粉塵散完），每 1/30 秒：
//   1. 斷在塔高 1/3（±3%）；上段往被打的那一面傾斜；46.81：一開始傾斜就同時往下掉（t≈0），傾斜期間往下的速度只增不減（先慢後快）
//   2. 下段的頂只降不升（壓垮時越來越矮），最後留下殘段（幾十 m，不是全部不見）
//   3. 不穿模：上段的頂點落在下段外形（平面）裡的，都不低於下段目前的頂 2 m 以上
//   4. 上段落地後沉進地面、消失；碰撞包住畫面（每 0.5 秒）
//   5. 粉塵：地面粉塵雲的半徑擴散到約 457 m（1,500 ft，±15%），之後濃度降到 0、不再發粉塵；顏色 2 淺灰：1 中灰、不黑
//   6. 裙樓：自己的耐久，被打到耐久歸零才倒（一般建築倒塌：bldCollapse），101 不受影響
//   7. 46.80 壓垮：上段落地的地面範圍（由畫面頂點實測：倒向 × 上段長 × 上段寬，加 T101_FP.MARGIN）碰到的城市建築、地標（含裙樓）全部倒，
//      範圍外的一棟都不因 101 倒；每一棟在上段的底面降到它的頂（± 容許）那一刻倒；核爆：倒向 = 離開爆心（±5°）
//   用法：和 t101-test 一樣用 esbuild 打包後 node 執行。
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { PORT_TOP, buildingTop } from '../src/render/Buildings';
import { Port03, TAIPEI101, T101_SC, T101_POD_HP, t101PodInside } from '../src/render/Port03';
import { CollapseFx } from '../src/render/CollapseFx';
import { DESTRUCT } from '../src/world/destruct';
import { T101F, T101F_T, T101_SECS, T101_NSEC, T101_YB, T101_H, T101_BRK, T101_FP, t101Outline } from '../src/world/t101Fall';
import { groundHeight } from '../src/world/terrain';

let fails = 0;
const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; return c; };
const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
const sim = new Sim(r);
const port = new Port03(() => {}); PORT_TOP.fn = (x, z, y) => port.obstacleTop(x, z, y);
buildingTop(0, 0);
const X = TAIPEI101.x, Z = TAIPEI101.z, base = groundHeight(X, Z) - 1;
const slot = (DESTRUCT as any).t101Slot as number, pod = (DESTRUCT as any).t101PodSlot as number;
const mesh = port.group.children.find((o) => o.name === 'taipei101') as THREE.Mesh;
const pmesh = port.group.children.find((o) => o.name === 'taipei101Podium') as THREE.Mesh;
const G = mesh.geometry, PA = G.getAttribute('position'), SA = G.getAttribute('aSec');
ok(!!SA && !G.getAttribute('aDes'), '101 網格帶 aSec（分節），不用 aDes');
ok(pod >= 0 && pod !== slot && DESTRUCT.hp0[pod] === T101_POD_HP && !!pmesh && !!pmesh.geometry.getAttribute('aDes'), `裙樓自己一個槽 ${pod}（101 是 ${slot}）、耐久 ${DESTRUCT.hp0[pod]} 發、自己的網格帶 aDes（一般建築倒塌）`);
// 101 網格裡沒有裙樓：塔身外接正方形（62 m）外面沒有頂點
{ let out = 0; for (let i = 0; i < PA.count; i++) if (Math.max(Math.abs(PA.getX(i) - X), Math.abs(PA.getZ(i) - Z)) > 62.5) out++; ok(out === 0, `101 網格裡沒有裙樓的頂點（塔身外 ${out} 個）`); }
// 每節的頂點（去掉重複）
const secV: number[][] = Array.from({ length: T101_NSEC }, () => []);
{ const seen = new Set<string>(); for (let i = 0; i < PA.count; i++) { const k = PA.getX(i).toFixed(2) + ',' + PA.getY(i).toFixed(2) + ',' + PA.getZ(i).toFixed(2) + ',' + SA.getX(i); if (seen.has(k)) continue; seen.add(k); secV[Math.round(SA.getX(i)) - 2].push(PA.getX(i), PA.getY(i), PA.getZ(i)); } }
ok(secV.every((v) => v.length > 0), `${T101_NSEC} 節都有頂點：` + secV.map((v) => v.length / 3).join('/'));
{
  let bad = 0, worst = 0;
  for (let i = 0; i < T101_NSEC; i++) { const q = T101_SECS[i], v = secV[i]; for (let k = 0; k < v.length; k += 3) { const lx = v[k] - X, ly = v[k + 1] - base, lz = v[k + 2] - Z; const o = Math.max(Math.abs(lx) - q.hw, ly - (q.y0 + q.h), q.y0 - ly, Math.abs(lz - q.cz) - q.hd); if (o > 0.01) { bad++; worst = Math.max(worst, o); } } }
  ok(bad === 0, `每節的頂點都在該節的方塊（T101_SECS）裡：超出 ${bad} 個（最多 ${worst.toFixed(2)} m）`);
}
// 斷口：塔高的 1/3；下段最高的頂點、上段最低的頂點都在斷口
{
  let loTop = -Infinity, upBot = Infinity;
  for (let i = 0; i < T101_NSEC; i++) { const v = secV[i]; for (let k = 1; k < v.length; k += 3) { const y = v[k] - base; if (i < T101_BRK) loTop = Math.max(loTop, y); else upBot = Math.min(upBot, y); } }
  const fr = T101_YB / T101_H;
  ok(Math.abs(fr - 1 / 3) <= 0.03 / 3 && Math.abs(loTop - T101_YB) < 0.05 && Math.abs(upBot - T101_YB) < 0.05, `斷在塔高 ${(fr * 100).toFixed(1)}%（${T101_YB.toFixed(1)} / ${T101_H} m）：下段最高頂點 ${loTop.toFixed(1)} m、上段最低頂點 ${upBot.toFixed(1)} m`);
}
const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _o = new THREE.Vector3();
function eachV(i: number, f: (x: number, y: number, z: number) => void) { const v = secV[i], m = T101F.mats[i]; for (let k = 0; k < v.length; k += 3) { _v.set(v[k], v[k + 1], v[k + 2]).applyMatrix4(m); f(_v.x, _v.y, _v.z); } }
DESTRUCT.reset(); T101F.ensure();
ok(T101F.mats.every((m) => m.equals(new THREE.Matrix4())), `完好時 ${T101_NSEC} 個矩陣都是單位矩陣`);
// 下段外形（平面）：外形 × 62 m（基座最寬處；保守）
const OL = t101Outline().map(([x, z]) => [x * 62, z * 62]);
function inLower(lx: number, lz: number) { let c = false; for (let i = 0, j = OL.length - 1; i < OL.length; j = i++) { const [xi, zi] = OL[i], [xj, zj] = OL[j]; if ((zi > lz) !== (zj > lz) && lx < (xj - xi) * (lz - zi) / (zj - zi) + xi) c = !c; } return c; }

// ---- 特效替身（CollapseFx 用真的）
const fxLog: Record<string, number> = { explosion: 0, smoke: 0, skirt: 0, fire: 0 };
const col = { n: 0, light: 0, mid: 0, other: 0, min: 1 };
let skirtR = 0, skirtLast = -1, curEl = 0;
// 46.79：粒子的替身模擬（和 Effects 的 ParticlePool.update 同樣的運動、大小、透明度）：算地面粉塵的覆蓋率、估算效能
interface Pt { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; s0: number; s1: number; a: number; drag: number; rise: number; sk: boolean; tag: string }
/** 46.80：各段煙塵（CollapseFx 的 t1Tag）：開始／停止發射、最後一顆消失（秒）、最高（m，離地）、最遠（m，離塔中心；粒子半徑取大小 × 0.4）、最多同時幾顆 */
interface SegSt { e0: number; e1: number; gone: number; top: number; r: number; n: number; nMax: number }
const seg = new Map<string, SegSt>();
const segOf = (t: string) => { let q = seg.get(t); if (!q) seg.set(t, (q = { e0: Infinity, e1: -1, gone: -1, top: 0, r: 0, n: 0, nMax: 0 })); return q; };
const pts: Pt[] = [];
function stepPts(dt: number) {
  for (let i = pts.length - 1; i >= 0; i--) {
    const q = pts[i]; q.life -= dt; if (q.life <= 0) { pts[i] = pts[pts.length - 1]; pts.pop(); continue; }
    const k = Math.exp(-q.drag * dt); q.vx *= k; q.vy = q.vy * k + q.rise * dt; q.vz *= k; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
    const t = 1 - q.life / q.max, al = q.a * (1 - t) * (1 - t * 0.3) * Math.min(1, t * 12 + 0.25);
    if (al >= 0.05) { const st = segOf(q.tag), rr = (q.s0 + (q.s1 - q.s0) * (1 - (1 - t) * (1 - t))) * 0.4; st.gone = curEl; st.n++; st.top = Math.max(st.top, q.y + rr - base); st.r = Math.max(st.r, Math.hypot(q.x - X, q.z - Z) + rr); }
  }
  for (const st of seg.values()) { st.nMax = Math.max(st.nMax, st.n); st.n = 0; }
}
/** 半徑 R 內（20 m 格子）地面 0～60 m 這一層被粉塵蓋住（不透明度 ≥ 0.5）的比例。點精靈的有效半徑取大小 × 0.4，透明度往外圈遞減 */
const CG = 40, CN = 48, trans = new Float64Array(CN * CN);
function coverage(R: number) {
  trans.fill(1);
  for (const q of pts) {
    const t = 1 - q.life / q.max, tg = 1 - (1 - t) * (1 - t), size = q.s0 + (q.s1 - q.s0) * tg, rr = size * 0.4;
    const al = q.a * (1 - t) * (1 - t * 0.3) * Math.min(1, t * 12 + 0.25);
    if (al < 0.02 || q.y - rr > base + 120 || q.y + rr < base) continue;
    const gx0 = Math.max(0, Math.floor((q.x - X - rr) / CG + CN / 2)), gx1 = Math.min(CN - 1, Math.floor((q.x - X + rr) / CG + CN / 2));
    const gz0 = Math.max(0, Math.floor((q.z - Z - rr) / CG + CN / 2)), gz1 = Math.min(CN - 1, Math.floor((q.z - Z + rr) / CG + CN / 2));
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      const cx = X + (gx - CN / 2 + 0.5) * CG, cz = Z + (gz - CN / 2 + 0.5) * CG, d2 = ((cx - q.x) ** 2 + (cz - q.z) ** 2) / (rr * rr);
      if (d2 < 1) trans[gx * CN + gz] *= 1 - al * (1 - d2);
    }
  }
  let n = 0, c = 0;
  for (let gx = 0; gx < CN; gx++) for (let gz = 0; gz < CN; gz++) { const cx = (gx - CN / 2 + 0.5) * CG, cz = (gz - CN / 2 + 0.5) * CG; if (cx * cx + cz * cz > R * R) continue; n++; if (trans[gx * CN + gz] <= 0.5) c++; }
  return n ? c / n : 0;
}
const rec = (k: string) => function (p: THREE.Vector3, _vx: number, _vy: number, _vz: number, _l: number, _s0: number, _s1: number, r: number, g: number, b: number) {
  fxLog[k]++; if (k === 'fire') return;
  if (k === 'skirt') { skirtR = Math.max(skirtR, Math.hypot(p.x - X, p.z - Z)); skirtLast = curEl; }
  const a = arguments as any, tag = (fxStub.t1Tag || '?') + (k === 'skirt' ? '' : ''); { const st = segOf(tag); st.e0 = Math.min(st.e0, curEl); st.e1 = Math.max(st.e1, curEl); }
  pts.push({ tag, x: p.x, y: p.y, z: p.z, vx: _vx, vy: _vy, vz: _vz, life: _l, max: _l, s0: _s0, s1: _s1, a: a[10], drag: a[11] ?? 1.5, rise: a[12] ?? 0, sk: k === 'skirt' });
  col.n++; col.min = Math.min(col.min, r, g, b);
  if (g >= 0.695 && g <= 0.805) col.light++; else if (g >= 0.465 && g <= 0.555) col.mid++; else col.other++;
};
const fxStub: any = { softSmoke: false, bldSmoke: false, explosion: () => fxLog.explosion++, smoke: { emit: rec('smoke') }, skirt: { emit: rec('skirt') }, fire: { emit: rec('fire') } };
const cfx = new CollapseFx(new THREE.Scene(), fxStub);
const chunkN = () => (cfx as any).chunks.length as number;

/** 從 (fx0, fz0) 水平打向 (tx, tz) 的飛彈（逐步掃 sweepSolid，和 WeaponSystem 一樣），打到的點爆炸 */
function fire1(fx0: number, fz0: number, tx: number, tz: number, y: number, y1 = y): boolean {
  _a.set(fx0, y, fz0); _b.set(tx, y1, tz);
  let hit: THREE.Vector3 | null = null;
  for (let s = 0; s < 40 && !hit; s++) { const p0 = _a.clone().lerp(_b, s / 40), p1 = _a.clone().lerp(_b, (s + 1) / 40); if (sim.sweepSolid(p0, p1, _o) >= 0) hit = _o.clone(); else if (p1.y <= sim.solidTop(p1.x, p1.y, p1.z)) hit = p1.clone(); }
  if (!hit) return false;
  sim.emit({ type: 'explosion', pos: hit, size: 0.8, missile: true } as any);
  DESTRUCT.update(0.3);
  return true;
}
/** 10 發普通飛彈（第 10 發才倒） */
function shoot(dirs: [number, number][], hts: number[]) {
  for (let i = 0; i < 10; i++) { const [dx, dz] = dirs[i % dirs.length]; if (!fire1(X + dx * 400, Z + dz * 400, X, Z, base + hts[i % hts.length])) return false; if (i < 9 && DESTRUCT.t0[slot] >= 0) return false; }
  return DESTRUCT.t0[slot] >= 0;
}
function tiltOf(i: number) { const e = T101F.mats[i].elements, L = Math.hypot(e[4], e[5], e[6]); return Math.acos(Math.max(-1, Math.min(1, e[5] / L))); }
const rows: string[] = [];
// ---- 46.80：壓垮的檢查（獨立於 t101Fall 的計算：落地範圍取畫面頂點、建築外形和長方形的交集用頂點／邊相交判斷）
/** 101 附近 1.2 km 內的槽（城市建築：外形；地標：外框內取樣） */
interface Cand { s: number; name: string; poly: number[] | null; q: any; top: number }
let cands: Cand[] | null = null;
function candidates(): Cand[] {
  if (cands) return cands;
  cands = [];
  for (let s = 0; s < DESTRUCT.n; s++) {
    const b = DESTRUCT.slotB[s]; if (b < 0) continue;
    if (Math.hypot(DESTRUCT.at[s * 3] - X, DESTRUCT.at[s * 3 + 2] - Z) > 1200) continue;
    const f = DESTRUCT.cityFoot!(b); cands.push({ s, name: 'b' + b, poly: f.poly!, q: null, top: f.floor + f.h });
  }
  for (const q of DESTRUCT.regions) if (q.slot !== slot && Math.hypot(q.cx - X, q.cz - Z) < 3000) cands.push({ s: q.slot, name: q.name, poly: null, q, top: q.top });
  return cands;
}
/** 長方形 [u0, u1] × [v0, v1]（倒向 d）和建築外形有沒有重疊 */
function hitsRect(c: Cand, d: number[], R: number[]): boolean {
  const toU = (x: number, z: number) => (x - X) * d[0] + (z - Z) * d[1], toV = (x: number, z: number) => (z - Z) * d[0] - (x - X) * d[1];
  const inR = (u: number, v: number) => u >= R[0] && u <= R[1] && v >= R[2] && v <= R[3];
  if (c.q) {
    const q = c.q; for (let x = q.bb[0]; x <= q.bb[2]; x += 2) for (let z = q.bb[1]; z <= q.bb[3]; z += 2) if (inR(toU(x, z), toV(x, z)) && (!q.inside || q.inside(x, z))) return true;
    return false;
  }
  const P = c.poly!, n = P.length / 2, U: number[] = [], V: number[] = [];
  for (let k = 0; k < n; k++) { U.push(toU(P[k * 2], P[k * 2 + 1])); V.push(toV(P[k * 2], P[k * 2 + 1])); if (inR(U[k], V[k])) return true; }
  const cu = [R[0], R[1], R[1], R[0]], cv = [R[2], R[2], R[3], R[3]];
  for (let r = 0; r < 4; r++) { let inn = false; for (let i = 0, j = n - 1; i < n; j = i++) if ((V[i] > cv[r]) !== (V[j] > cv[r]) && cu[r] < (U[j] - U[i]) * (cv[r] - V[i]) / (V[j] - V[i]) + U[i]) inn = !inn; if (inn) return true; }
  const cr = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  for (let i = 0, j = n - 1; i < n; j = i++) for (let r = 0; r < 4; r++) {
    const r2 = (r + 1) % 4, a1 = cr(U[j], V[j], U[i], V[i], cu[r], cv[r]), a2 = cr(U[j], V[j], U[i], V[i], cu[r2], cv[r2]), b1 = cr(cu[r], cv[r], cu[r2], cv[r2], U[j], V[j]), b2 = cr(cu[r], cv[r], cu[r2], cv[r2], U[i], V[i]);
    if (a1 * a2 < 0 && b1 * b2 < 0) return true;
  }
  return false;
}
/** (x, z) 在這棟的外形裡 */
function inCand(c: Cand, x: number, z: number) {
  if (c.q) return x >= c.q.bb[0] && x <= c.q.bb[2] && z >= c.q.bb[1] && z <= c.q.bb[3] && (!c.q.inside || c.q.inside(x, z));
  const P = c.poly!, n = P.length / 2; let inn = false;
  for (let i = 0, j = n - 1; i < n; j = i++) { const xi = P[i * 2], zi = P[i * 2 + 1], xj = P[j * 2], zj = P[j * 2 + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inn = !inn; }
  return inn;
}
/** 上段（各節的方塊，每 ~8 m 一點）在這棟外形上方最低的點（世界 y）；沒有點在上方 → NaN */
function undersideOver(c: Cand, d: number[]): number {
  let m = Infinity, m2 = Infinity, ua = Infinity, ub = -Infinity;
  if (c.poly) for (let k = 0; k < c.poly.length; k += 2) { const u = (c.poly[k] - X) * d[0] + (c.poly[k + 1] - Z) * d[1]; ua = Math.min(ua, u); ub = Math.max(ub, u); }
  else { const q = c.q; for (const x of [q.bb[0], q.bb[2]]) for (const z of [q.bb[1], q.bb[3]]) { const u = (x - X) * d[0] + (z - Z) * d[1]; ua = Math.min(ua, u); ub = Math.max(ub, u); } }
  for (let i = T101_BRK; i < T101_NSEC; i++) {
    const q = T101_SECS[i], nx = Math.ceil(q.hw / 4), ny = Math.ceil(q.h / 8), nz = Math.ceil(q.hd / 4);
    for (let a = 0; a <= nx; a++) for (let b = 0; b <= ny; b++) for (let e = 0; e <= nz; e++) {
      T101F.local(i, -q.hw + 2 * q.hw * a / nx, -q.h / 2 + q.h * b / ny, -q.hd + 2 * q.hd * e / nz, _o);
      if (_o.y < m && inCand(c, _o.x, _o.z)) m = _o.y;
      if (_o.y < m2) { const u = (_o.x - X) * d[0] + (_o.z - Z) * d[1]; if (u >= ua && u <= ub) m2 = _o.y; }
    }
  }
  return m < Infinity ? m : m2 < Infinity ? m2 : NaN;      // 上段不在它正上方（只擦過邊）：取倒向範圍內上段最低的點
}
const crushRows: string[] = [];
let segPrinted = false;
/** 倒塌時帶 crush 旗標（被壓垮、不是被炸）的槽：核爆的衝擊波在空拍機模式還在往外掃，用這個分辨是不是 101 壓垮的 */
const crushed = new Set<number>();
{ const oc = DESTRUCT.onCollapse!; DESTRUCT.onCollapse = (s, x, y, z, sz) => { if (DESTRUCT.crushing) crushed.add(s); oc(s, x, y, z, sz); }; }
let gapMin = Infinity, gapMax = -Infinity;
function run(name: string, trigger: () => boolean, wantDir: [number, number] | null, drone = false, nukeAt: [number, number] | null = null) {
  seg.clear();
  DESTRUCT.reset(); cfx.clear(); for (const k in fxLog) fxLog[k] = 0; skirtR = 0; skirtLast = -1; pts.length = 0;
  if (!ok(trigger(), `${name}：開始倒塌`)) return null;
  const dt = 1 / 30, dir = [T101F.dx, T101F.dz];
  if (wantDir) ok(dir[0] * wantDir[0] + dir[1] * wantDir[1] > 0.95, `${name}：倒向（被打的那一面）(${dir[0].toFixed(2)}, ${dir[1].toFixed(2)})，應為 (${wantDir[0].toFixed(2)}, ${wantDir[1].toFixed(2)})`);
  if (nukeAt) { const ax = X - nukeAt[0], az = Z - nukeAt[1], L = Math.hypot(ax, az), ang = Math.acos(Math.max(-1, Math.min(1, (dir[0] * ax + dir[1] * az) / L))) * 180 / Math.PI; ok(ang <= 5, `${name}：倒向離開爆心（爆心 → 101 的方向差 ${ang.toFixed(2)}°，容許 5°）`); }
  crushed.clear();
  const t0s = DESTRUCT.t0.slice(), cand = candidates(), gapOf = new Map<number, number>();
  let fpMesh: number[] | null = null;
  let nan = 0, rise = 0, prevTop = Infinity, clip = 0, clipAt = '', thDrop = -1, tDrop = -1, t25 = -1, el0 = -1, pyPrev = NaN, vPrev = 0, vDec = 0, vN = 0, vAt25 = 0, tipToward = -Infinity, collMiss = 0, collN = 0, step = 0, fx05 = '', fxOk05 = false;
  let maxR = 0, dustZero = -1, stubEnd = 0, upGone = -1, chunkMax = 0, missAt = '';
  const tEnd = T101F.tDustEnd + T101F_T.DUST_LIFE + 3;
  let covFront = 1, covFull = 1, covEnd = -1, perfMs = 0, perfN = 0, skMax = 0; const covAt: string[] = [];
  while (DESTRUCT.time - DESTRUCT.t0[slot] < tEnd) {
    if (drone) sim.stepDrone(dt); else DESTRUCT.update(dt);
    const el = DESTRUCT.time - DESTRUCT.t0[slot]; curEl = el;
    const tp0 = performance.now();
    cfx.update(dt);
    stepPts(dt);
    { let n = 0; for (const q of pts) if (q.sk) n++; skMax = Math.max(skMax, n); const kk = new Uint32Array(n); for (let i = 0; i < n; i++) kk[i] = (Math.random() * 4e9) >>> 0; kk.sort(); }      // 排序（skirt 池每幀照距離排）的估算
    if (el > T101F.tG && el < T101F.tDustEnd) { perfMs += performance.now() - tp0; perfN++; }
    T101F.ensure();
    const I = T101F.info;
    // 46.80：剛被 101 壓垮的（這一幀倒的）：上段在它上方最低的點離它的頂多遠
    for (const c of T101F.crush) if (c.by101 && !gapOf.has(c.slot)) { const cd = cand.find((q) => q.s === c.slot); const m = cd ? undersideOver(cd, dir) : NaN; gapOf.set(c.slot, m - c.top); }
    // 落地那一刻：上段畫面頂點投影到地面的範圍
    if (!fpMesh && I.phase >= 3) { let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity; for (let i = T101_BRK; i < T101_NSEC; i++) eachV(i, (x, _y, z) => { const u = (x - X) * dir[0] + (z - Z) * dir[1], v = (z - Z) * dir[0] - (x - X) * dir[1]; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }); fpMesh = [u0, u1, v0, v1]; }
    if (T101F.mats.some((m) => m.elements.some((v) => !Number.isFinite(v)))) nan++;
    // 下段：目前的頂（看得見的頂點最高）只降不升
    let loTop = -Infinity; for (let i = 0; i < T101_BRK; i++) if (!T101F.hid[i]) eachV(i, (_x, y) => { if (y > loTop) loTop = y; });
    if (loTop > prevTop + 0.01) rise = Math.max(rise, loTop - prevTop);
    prevTop = loTop;
    // 開始往下掉的那一刻：傾角
    if (el0 < 0) el0 = el;      // 打中後第一次看到（飛彈打法：打中到這一幀已經過了一點時間）
    if (tDrop < 0 && I.py < T101F.oy + T101_YB - 1e-6) { tDrop = el; thDrop = tiltOf(12); }
    if (t25 < 0 && tiltOf(12) >= 25 * Math.PI / 180 - 1e-6) t25 = el;
    // 46.81：傾斜期間（0 → 25°）往下的速度只增不減
    if (I.phase <= 1 && !Number.isNaN(pyPrev)) { const v = (pyPrev - I.py) / dt; if (el <= T101F.t25) { vN++; if (v < vPrev - 1e-3) vDec = Math.max(vDec, vPrev - v); vAt25 = v; } vPrev = v; }
    pyPrev = I.py;
    // 不穿模：上段落在下段外形裡的頂點，不低於下段的頂 − 2 m
    if (I.phase < 4) for (let i = T101_BRK; i < T101_NSEC; i++) eachV(i, (x, y, z) => { if (inLower(x - X, z - Z) && y < loTop - 2) { const d = loTop - y; if (d > clip) { clip = d; clipAt = `${el.toFixed(2)} s 節 ${i}`; } } });
    // 上段的頂端往倒向
    if (I.phase === 2 || I.phase === 3) { T101F.local(13, 0, T101_SECS[13].h / 2, 0, _o); tipToward = Math.max(tipToward, (_o.x - X) * dir[0] + (_o.z - Z) * dir[1]); }
    if (upGone < 0 && I.phase === 4) upGone = el;
    // 碰撞包住畫面（每 0.5 秒；沉進地面以下的頂點不算）
    if (++step % 15 === 0) for (let i = 0; i < T101_NSEC; i++) if (!T101F.hid[i]) eachV(i, (x, y, z) => { if (y < groundHeight(x, z) + 1) return; collN++; if (port.obstacleTop(x, z, y) < y - 0.5) { collMiss++; if (process.env.DIAG && collMiss < 8) console.log('  miss', el.toFixed(2), 'ph', I.phase, 'sec', i, (x - X).toFixed(1), (y - base).toFixed(1), (z - Z).toFixed(1), 'top', (port.obstacleTop(x, z, y) - base).toFixed(1)); } });
    maxR = Math.max(maxR, I.dustR); chunkMax = Math.max(chunkMax, chunkN());
    if (step % 30 === 0 && el > T101F.tG) {
      const ag = el - T101F.tG;
      if (ag > 4 && el < T101F.tDustMax) covFront = Math.min(covFront, coverage(I.dustR));
      if (el >= T101F.tDustMax + 1 && el <= T101F.tG + T101F_T.DUST_HOLD) covFull = Math.min(covFull, coverage(914));
      if (Math.abs(el - 30) < 0.5 || Math.abs(el - 40) < 0.5 || Math.abs(el - 50) < 0.5 || Math.abs(el - 60) < 0.5 || Math.abs(el - 75) < 0.5 || Math.abs(el - 90) < 0.5) covAt.push(`${el.toFixed(0)} s ${(coverage(914) * 100).toFixed(0)}%`);
      if (el > T101F.tDustEnd + T101F_T.DUST_LIFE + 0.5) covEnd = coverage(914);
    }
    if (dustZero < 0 && el > T101F.tG && I.dustK <= 0) dustZero = el;
    if (!fx05 && el >= 0.5) { fx05 = `粉塵 ${fxLog.smoke}、碎塊 ${chunkN()}、火光 ${fxLog.fire}`; fxOk05 = fxLog.smoke >= 80 && chunkN() >= 50; }
    stubEnd = loTop - base;
  }
  ok(nan === 0, `${name}：矩陣沒有 NaN／Infinity（${nan} 幀）`);
  ok(T101F.tDrop === 0 && tDrop >= 0 && tDrop <= el0 + 0.001 && tDrop <= 0.4 && thDrop * 180 / Math.PI < 1 && vN > 100 && vDec === 0 && vAt25 > 5 && Math.abs(t25 - T101F_T.TILT) < 0.1,
    `${name}：一開始傾斜就往下掉：計畫 ${T101F.tDrop} s；第一次看到（${el0.toFixed(3)} s）就已經在往下（傾角 ${(thDrop * 180 / Math.PI).toFixed(2)}°）開始掉；傾斜期間 ${vN} 幀往下速度只增不減（最多減 ${vDec.toFixed(4)} m/s），到 25°（${t25.toFixed(2)} s）時 ${vAt25.toFixed(1)} m/s`);
  ok(rise === 0, `${name}：下段的頂只降不升（最多升 ${rise.toFixed(3)} m）`);
  ok(stubEnd > 40 && stubEnd < 100, `${name}：最後留下殘段 ${stubEnd.toFixed(1)} m（不是全部不見）`);
  ok(clip <= 2, `${name}：不穿模：上段頂點低於下段的頂最多 ${clip.toFixed(2)} m（容許 2）${clipAt ? '（' + clipAt + '）' : ''}`);
  ok(tipToward > 500, `${name}：上段往倒向倒下（塔尖離中心 ${tipToward.toFixed(0)} m）`);
  ok(upGone > 0 && T101F.hid.slice(T101_BRK).every((h) => h === 1), `${name}：上段落地後沉進地面、${upGone.toFixed(1)} s 消失`);
  ok(collMiss === 0, `${name}：碰撞包住畫面：${collN} 個頂點，凸出碰撞 0.5 m 以上 ${collMiss} 個`);
  ok(Math.abs(maxR - 914) <= 914 * 0.15 && Math.abs(skirtR - 914) <= 914 * 0.15, `${name}：粉塵擴散到 ${maxR.toFixed(0)} m（地面粉塵雲最遠 ${skirtR.toFixed(0)} m；目標 914 m ±15%）`);
  ok(dustZero > 0 && skirtLast < dustZero + 0.05 && T101F.info.dustK === 0, `${name}：粉塵濃度 ${dustZero.toFixed(1)} s 降到 0，之後不再發地面粉塵（最後一顆 ${skirtLast.toFixed(1)} s）`);
  ok(covFront >= 0.6 && covFull >= 0.6, `${name}：地面 0～120 m 被粉塵蓋住（不透明度 ≥ 0.5）的比例：粉塵牆推進中（外緣以內）最低 ${(covFront * 100).toFixed(0)}%、到 914 m 後（${T101F.tDustMax.toFixed(0)}～${(T101F.tG + T101F_T.DUST_HOLD).toFixed(0)} s，914 m 內）最低 ${(covFull * 100).toFixed(0)}%（≥ 60%）；914 m 內：${covAt.join('、')}`);
  ok(covEnd >= 0 && covEnd < 0.02 && pts.every((q) => !q.sk), `${name}：粉塵散完（${(T101F.tDustEnd + T101F_T.DUST_LIFE).toFixed(0)} s 後覆蓋 ${(covEnd * 100).toFixed(1)}%）`);
  ok(perfN > 0 && perfMs / perfN < 0.5 && skMax < 4000, `${name}：落地後的粉塵每幀 ${(perfMs / Math.max(1, perfN)).toFixed(3)} ms（CollapseFx ＋ 粒子運動 ＋ skirt 排序估算；≤ 0.5）；skirt 粒子最多 ${skMax}（池 4000）`);
  ok(fxOk05, `${name}：斷開 0.5 秒內：${fx05}`);
  ok(fxLog.smoke > 600 && fxLog.smoke < 9000 && fxLog.skirt > 2000 && fxLog.skirt < 9000 && chunkMax > 150, `${name}：特效 粉塵 ${fxLog.smoke}、塵土 ${fxLog.skirt}、火光 ${fxLog.fire}、碎塊（場上最多）${chunkMax}`);
  { _a.set(X + 400, base + 600, Z); _b.set(X - 400, base + 600, Z); ok(sim.sweepSolid(_a, _b, _o) < 0, `${name}：倒完 600 m 高飛彈穿過原本塔身`); }
  let pile = -Infinity; for (let x = -60; x <= 60; x += 5) for (let z = -60; z <= 60; z += 5) pile = Math.max(pile, T101F.top(X + x, Z + z) - base);
  ok(pile > 40 && pile < 100, `${name}：原址殘段的碰撞 ${pile.toFixed(0)} m`);
  // ---- 46.80：壓垮的建築
  {
    const M = T101_FP.MARGIN, TOL = 3, f = fpMesh!, fp = T101F.fp;
    ok(!!f && Math.abs(fp.u0 - (f[0] - M)) < TOL && Math.abs(fp.u1 - (f[1] + M)) < TOL && Math.abs(fp.v0 - (f[2] - M)) < TOL && Math.abs(fp.v1 - (f[3] + M)) < TOL,
      `${name}：落地範圍 倒向 ${fp.u0.toFixed(0)}～${fp.u1.toFixed(0)} m（長 ${(fp.u1 - fp.u0).toFixed(0)}）、側向 ${fp.v0.toFixed(0)}～${fp.v1.toFixed(0)} m（寬 ${(fp.v1 - fp.v0).toFixed(0)}）；畫面頂點實測 ${f[0].toFixed(0)}～${f[1].toFixed(0)} × ${f[2].toFixed(0)}～${f[3].toFixed(0)}（＋ 外擴 ${M} m，容許 ${TOL} m）`);
    const big = [f[0] - M - TOL, f[1] + M + TOL, f[2] - M - TOL, f[3] + M + TOL], small = [f[0] - M + TOL, f[1] + M - TOL, f[2] - M + TOL, f[3] + M - TOL];
    const by101 = new Set<number>(); for (let s = 0; s < DESTRUCT.t0.length; s++) if (t0s[s] < 0 && DESTRUCT.t0[s] >= 0 && s !== slot && (!drone || crushed.has(s))) by101.add(s);
    if (!drone) ok([...crushed].every((s) => by101.has(s)), `${name}：帶壓垮旗標的倒塌 ${crushed.size} 棟都是這次新倒的`);
    let outside = 0, missed = 0, inN = 0; const outL: string[] = [], missL: string[] = [];
    for (const s of by101) { const c = cand.find((q) => q.s === s); if (!c || !hitsRect(c, dir, big)) { outside++; if (outL.length < 5) outL.push(c ? c.name : 'slot ' + s); } }
    for (const c of cand) if (hitsRect(c, dir, small)) { inN++; if (DESTRUCT.t0[c.s] < 0) { missed++; if (missL.length < 5) missL.push(c.name); } }
    const lst = T101F.crush.filter((c) => c.by101);
    ok(outside === 0, `${name}：101 壓垮 ${by101.size} 棟，都在落地範圍裡（範圍外 ${outside}${outL.length ? '：' + outL.join('、') : ''}）`);
    ok(missed === 0, `${name}：落地範圍碰到的 ${inN} 棟全部倒了（沒倒 ${missed}${missL.length ? '：' + missL.join('、') : ''}；先前已倒 ${T101F.crush.length - lst.length}）`);
    ok(lst.length === by101.size, `${name}：壓垮清單 ${lst.length} 棟 = 實際新倒 ${by101.size} 棟`);
    const podIn = hitsRect(cand.find((q) => q.s === pod)!, dir, [f[0] - M, f[1] + M, f[2] - M, f[3] + M]);
    ok(nukeAt ? (!podIn || DESTRUCT.t0[pod] >= 0) : podIn === (DESTRUCT.t0[pod] >= 0) && podIn === lst.some((c) => c.slot === pod), `${name}：裙樓${podIn ? '在' : '不在'}落地範圍裡 → ${DESTRUCT.t0[pod] >= 0 ? '倒了' : '沒倒'}`);
    let gMin = Infinity, gMax = -Infinity, gN = 0;
    for (const c of lst) { const g = gapOf.get(c.slot); if (g === undefined || !Number.isFinite(g)) continue; gN++; gMin = Math.min(gMin, g); gMax = Math.max(gMax, g); }
    gapMin = Math.min(gapMin, gMin); gapMax = Math.max(gapMax, gMax);
    const tl = lst.map((c) => c.t);
    ok(lst.length === 0 || (gN === lst.length && gMin >= -25 && gMax <= 25 && Math.max(...tl) - Math.min(...tl) > (lst.length > 3 ? 1 : -1)),
      `${name}：倒的時刻 = 上段底面到達：倒的那一幀上段底面離建築頂 ${gMin.toFixed(1)}～${gMax.toFixed(1)} m（${gN}/${lst.length} 棟上方有上段；容許 ±25 m）；${lst.length ? Math.min(...tl).toFixed(1) + '～' + Math.max(...tl).toFixed(1) + ' s 陸續倒' : '沒有'}`);
    crushRows.push(`\n${name}：倒向 (${dir[0].toFixed(3)}, ${dir[1].toFixed(3)})，壓垮 ${lst.length} 棟` + (T101F.crush.length > lst.length ? `（範圍內先前已倒 ${T101F.crush.length - lst.length} 棟）` : ''));
    for (const c of lst) crushRows.push(`  ${c.name === 't101pod' ? '裙樓 t101pod' : c.name.padEnd(12)} 槽 ${String(c.slot).padStart(6)}  中心 (${c.x.toFixed(0)}, ${c.z.toFixed(0)})  倒向 ${c.u.toFixed(0).padStart(4)} m  側向 ${c.v.toFixed(0).padStart(4)} m  頂 ${(c.top - base).toFixed(0).padStart(3)} m  ${c.t.toFixed(1).padStart(5)} s（底面離頂 ${(gapOf.get(c.slot) ?? NaN).toFixed(1)} m）`);
  }
  { const c = seg.get('contact'), lo = seg.get('lower'), br = seg.get('break'), st = seg.get('stub'), T = T101F;
    ok(!!c && Math.abs(c.e0 - T.tFirst) < 0.15 && T.tFirst < T.tG - 1 && c.r > 800, `${name}：上段第一次碰到 ${T.tFirst.toFixed(1)} s 就開始噴觸地粉塵（${c ? c.e0.toFixed(1) : '-'} s），整根落地 ${T.tG.toFixed(1)} s；觸地粉塵最遠 ${c ? c.r.toFixed(0) : '-'} m`);
    ok(!!lo && !!br && !!st && lo.e1 >= T.tG + 4 + 9.5 && br.e1 >= T.tC + 1 + 9.5 && st.e1 >= T.tDustEnd - 0.5, `${name}：下節煙塵多持續 10 秒：斷口到 ${br?.e1.toFixed(1)} s、包住下段到 ${lo?.e1.toFixed(1)} s、殘段頂到 ${st?.e1.toFixed(1)} s`); }
  if (!segPrinted) {
    segPrinted = true;
    const NM: Record<string, string> = { break: '斷口（下段頂）', lower: '壓垮期間包住下段', stub: '殘段頂', pre: '落地前地面', contact: '觸地線（新）', land: '落地一長條＋一圈', wall: '落地粉塵牆＋牆內', col: '中心柱', sink: '上段沉沒', chunk: '碎塊拖煙' };
    console.log(`\n各段煙塵（${name}；上段第一次觸地 ${T101F.tFirst.toFixed(1)} s、整根落地 ${T101F.tG.toFixed(1)} s）：\n| 段 | 發射 s | 最後消失 s | 最高 m | 最遠 m | 同時最多 |`);
    for (const [k, st] of seg) console.log(`| ${NM[k] || k} | ${st.e0.toFixed(1)}～${st.e1.toFixed(1)} | ${st.gone.toFixed(1)} | ${st.top.toFixed(0)} | ${st.r.toFixed(0)} | ${st.nMax} |`);
    let all = -1; for (const st of seg.values()) all = Math.max(all, st.gone); console.log(`全部散完 ${all.toFixed(1)} s`);
  }
  const T = T101F;
  rows.push(`| ${name} | (${dir[0].toFixed(2)}, ${dir[1].toFixed(2)}) | ${T.tDrop.toFixed(2)} | ${t25.toFixed(1)} | ${T.tC.toFixed(1)} | ${T.tFirst.toFixed(1)} | ${T.tG.toFixed(1)} | ${(T.thG * 180 / Math.PI).toFixed(0)}° | ${upGone.toFixed(1)} | ${T.tDustMax.toFixed(1)} | ${dustZero.toFixed(1)} | ${(T.tDustEnd + T101F_T.DUST_LIFE).toFixed(1)} | ${stubEnd.toFixed(0)} | ${clip.toFixed(2)} |`);
  return true;
}

const E: [number, number] = [1, 0], S: [number, number] = [0, -1];
run('+x 側 600 m', () => shoot([E], [560, 600, 640, 580, 620]), E);
run('−z 側低處 250 m', () => shoot([S], [240, 260, 280, 250]), S);
run('−x 側高處 900 m', () => shoot([[-1, 0]], [880, 900, 920]), [-1, 0]);
run('+x、−z 兩面 450 m', () => shoot([E, S], [430, 470, 450]), [Math.SQRT1_2, -Math.SQRT1_2]);
run('+z 側（裙樓那一面）500 m', () => shoot([[0, 1]], [480, 520, 500]), [0, 1]);
run('核爆（+x 1.5 km、300 m 高）', () => { DESTRUCT.nukeRing(X + 1500, base + 300, Z, 0, 1e5, 8000); return DESTRUCT.t0[slot] >= 0; }, [-1, 0], false, [X + 1500, Z]);
run('空拍機模式核爆（−x +z 各 700 m）', () => { sim.nuke(new THREE.Vector3(X - 700, base + 500, Z + 700), null, 4572, null); for (let i = 0; i < 400 && DESTRUCT.t0[slot] < 0; i++) sim.stepDrone(0.05); return DESTRUCT.t0[slot] >= 0; }, [Math.SQRT1_2, -Math.SQRT1_2], true, [X - 700, Z + 700]);
(sim as any).nukeWaves.length = 0; (sim as any).mushrooms.length = 0;
run('核爆 −z 1.8 km（裙樓那一面的反方向：往 +z 倒）', () => { sim.nuke(new THREE.Vector3(X, base + 400, Z - 1800), null, 4572, null); for (let i = 0; i < 400 && DESTRUCT.t0[slot] < 0; i++) sim.stepDrone(0.05); return DESTRUCT.t0[slot] >= 0; }, [0, 1], true, [X, Z - 1800]);
(sim as any).nukeWaves.length = 0; (sim as any).mushrooms.length = 0;
// 2 km 全毀範圍外的核爆（先中 8 發飛彈，核爆補最後幾發）：也是離開爆心
run('先中 8 發（+x 面）再核爆 +z 2.6 km', () => { for (let i = 0; i < 8; i++) if (!fire1(X + 400, Z, X, Z, base + 600)) return false; DESTRUCT.nukeRing(X + 300, base + 600, Z + 2600, 0, 1e5, 8000); return DESTRUCT.t0[slot] >= 0 && !DESTRUCT.nuked[slot]; }, null, false, [X + 300, Z + 2600]);
(sim as any).nukeWaves.length = 0; (sim as any).mushrooms.length = 0;
{ const sh = col.light / Math.max(1, col.light + col.mid); ok(col.n > 1000 && col.other === 0 && col.min >= 0.45 && sh > 0.6 && sh < 0.73, `101 倒塌的煙、粉塵 ${col.n} 顆：淺灰 ${col.light}、中灰 ${col.mid}（淺灰占 ${(sh * 100).toFixed(1)}%）、其他 ${col.other}、最暗的色版 ${col.min.toFixed(3)}`); }

// ---- 裙樓：自己的耐久，被打才倒；101 不受影響
{
  DESTRUCT.reset();
  const ev0 = (sim as any).events.length;
  const yP = base + 40, pz = Z + 120;
  ok(t101PodInside(0, 120) && sim.solidTop(X, yP, pz) >= yP, `裙樓完好：(${X.toFixed(0)}, ${pz.toFixed(0)}) ${(yP - base).toFixed(0)} m 高有碰撞`);
  let n = 0, at = -1;
  for (; n < T101_POD_HP + 2 && at < 0; n++) { if (!fire1(X + (n % 3 - 1) * 60, pz + (n % 2) * 25, X + (n % 3 - 1) * 60, pz + (n % 2) * 25, base + 600, base + 20)) break; if (DESTRUCT.t0[pod] >= 0) at = n + 1; }
  ok(at === T101_POD_HP, `裙樓第 ${at} 發倒（耐久 ${T101_POD_HP} 發）`);
  ok(DESTRUCT.hp[slot] === DESTRUCT.hp0[slot] && DESTRUCT.t0[slot] < 0, `裙樓倒了 101 不受影響（耐久 ${DESTRUCT.hp[slot]} / ${DESTRUCT.hp0[slot]}）`);
  const ev = (sim as any).events.slice(ev0).filter((e: any) => e.type === 'bldCollapse' && e.slot === pod);
  ok(ev.length === 1, `裙樓倒塌發出 bldCollapse（一般建築倒塌：爆炸、灰煙、碎片）${ev.length} 個`);
  DESTRUCT.update(3);
  ok(DESTRUCT.K(pod) === 1 && sim.solidTop(X, yP, pz) < yP && sim.solidTop(X, base + 300, Z) >= base + 300, `裙樓倒完碰撞降下來（${(sim.solidTop(X, yP, pz) - base).toFixed(0)} m）、塔身照舊`);
  DESTRUCT.reset();
  ok(DESTRUCT.hp[pod] === T101_POD_HP && sim.solidTop(X, yP, pz) >= yP, 'reset：裙樓恢復');
}
// ---- reset
DESTRUCT.reset(); T101F.ensure(); T101_SC.update();
ok(!T101F.active() && T101F.mats.every((m) => m.equals(new THREE.Matrix4())) && T101F.U.uT101F.value === 0 && sim.solidTop(X, base + 600, Z) >= base + 600 && T101_SC.uT101Off.value === 0 && T101_SC.uT101Char.value === 0, 'reset：矩陣回到單位矩陣、碰撞恢復完好、燈恢復、不再焦黑');
// ---- 效能
{
  shoot([E], [600]);
  let t = performance.now(); for (let i = 0; i < 300; i++) { DESTRUCT.update(1 / 60); T101F.ensure(); for (let k = 0; k < 1000; k++) port.obstacleTop(X + (k % 40) * 20 - 400, Z + Math.floor(k / 40) * 20 - 250, base + 300); }
  const per = (performance.now() - t) / 300;
  t = performance.now(); for (let i = 0; i < 20; i++) T101F.start(1, 0.3, 500); const pl = (performance.now() - t) / 20;
  ok(per < 4 && pl < 40, `效能：每幀 ensure ＋ 1,000 次碰撞 ${per.toFixed(2)} ms；倒塌開始的計畫 ${pl.toFixed(1)} ms`);
  DESTRUCT.reset();
}
console.log(`\n時間（秒）：傾斜 0 → 25° 用 ${T101F_T.TILT} s；殘段 ${T101F_T.STUB} m；粉塵最遠 ${T101F_T.DUST_R} m`);
console.log('斷開 = 0 s。| 打法 | 倒向 | 開始往下掉 | 傾角到 25° | 壓到殘段 | 第一次觸地 | 整根落地 | 落地角 | 沉完消失 | 粉塵最大 | 停止補粉塵 | 粉塵散完 | 殘段 m | 最大穿模 m |');
for (const t of rows) console.log(t);
console.log(`\n46.80 被 101 上段壓垮的建築（落地範圍外擴 ${T101_FP.MARGIN} m；倒的那一幀上段底面離建築頂 ${gapMin.toFixed(1)}～${gapMax.toFixed(1)} m）：` + crushRows.join('\n'));
console.log(fails ? `FAIL ${fails} 項` : 'ALL PASS');
process.exit(fails ? 1 : 0);
