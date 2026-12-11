// 46.55：tools/d03_roads 的共用模型：用遊戲的資料與同一套高度算法，重建「畫出來的路面」（高架 S、地面立體路面 G、隧道 T、洞口引道 A、
//   畫在地形上的路 P），給 audit_main_roads.ts（檢查）與 fix_main_roads.ts（修資料）用。本體地形網格照 WorldView 建地形塊的算法重算。
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
import * as fs from 'fs';
import * as zlib from 'zlib';
import { setTerrainMap, terrainHeightSigned, visualHeight, D03, groundHeight } from '../../src/world/terrain';
import { d03Struct, d03Coast } from '../../src/world/d03Geo';
import { D03_TUNNELS, D03_TUNNEL_GY } from '../../src/world/d03Tunnels';
import { D03_ROADS } from '../../src/world/d03RoadsMeta';
import { d03GroundRegister, d03GroundY } from '../../src/render/d03Ground';
import { loadRoadLines, meshY, roadJoints, roadSideY, roadAnchors, roadAnchorOff, roadAnchorClampW, roadPrep, roadGridReset, BODY, type RLine } from '../../src/render/OuterRoads';
import { structSurfaceY, approachY, structJoinReset } from '../../src/render/roadJoin';
import { SHIMEN_R } from '../../src/world/d03Shimen';
import { KEELUNG_R } from '../../src/world/d03Keelung';
import { HSINCHU_R } from '../../src/world/d03Hsinchu';
import { FEITSUI_R } from '../../src/world/d03Feitsui';
import { loadD03Outer } from '../../src/world/d03Outer';
import { mainPressGrid, mainGradeGrid } from '../../src/world/d03MainProfile';


// ------------------------------------------------------------ 本體地形網格（同 WorldView.buildIslands 的 D03 部分）
const D3_SHOALS = [[-4320, 5220], [2520, 2952]];
function d3DeepK(x: number, z: number): number { let k = 0; for (const p of D3_SHOALS) { const d = Math.hypot(x - p[0], z - p[1]); if (d < 200) k = Math.max(k, 1 - Math.max(0, d - 110) / 90); } return k; }
function d3Deep(x: number, z: number, h: number): number { const k = d3DeepK(x, z); return k > 0 ? Math.min(h, h + (-10 - h) * k) : h; }
export function ribbon() {
  const L = d03Struct().lines, segs: number[] = [], y: number[] = [], cells = new Map<number, number[]>();
  for (const l of L) { const P = l.pts, n = P.length / 4;
    for (let k = 0; k < n - 1; k++) {
      if (P[k * 4 + 2] - P[k * 4 + 3] < 0.6 && P[k * 4 + 6] - P[k * 4 + 7] < 0.6) continue;
      const si = y.length / 2, ax = P[k * 4], az = P[k * 4 + 1], bx = P[k * 4 + 4], bz = P[k * 4 + 5], rc = (l as { reach?: number }).reach || 15, m = l.w / 2 + rc + 1;      // 46.69 reach（d03T64Ends）
      segs.push(ax, az, bx, bz, l.w, rc); y.push(P[k * 4 + 2], P[k * 4 + 6]);
      for (let a = Math.floor((Math.min(ax, bx) - m) / 64); a <= Math.floor((Math.max(ax, bx) + m) / 64); a++) for (let b = Math.floor((Math.min(az, bz) - m) / 64); b <= Math.floor((Math.max(az, bz) + m) / 64); b++) { const key = a * 65536 + b; let c = cells.get(key); if (!c) cells.set(key, (c = [])); c.push(si); }
    } }
  return { segs, y, cells };
}
export function buildGround() {
  const C = d03Coast(), F = D03.fine, N1 = D03.nt * D03.tile + 1, R = ribbon(), FR = FEITSUI_R;
  const vert = (wx: number, wz: number, fine: boolean, st: number) => {
    const h = d3Deep(wx, wz, terrainHeightSigned(wx, wz)); let y = visualHeight(h);
    if (FR.d.ready) { const mg = st + 8; if (!(wx < FR.x0 + mg || wx > FR.x1 - mg || wz < FR.z0 + mg || wz > FR.z1 - mg)) { let mn = Infinity; for (let dz = -st; dz <= st; dz += st / 3) for (let dx = -st; dx <= st; dx += st / 3) { const v = FR.raw(wx + dx, wz + dz); if (v < mn) mn = v; } if (mn < Infinity) y = Math.min(y, visualHeight(mn) - 8); } }
    let v: number | undefined;
    if (fine) { const gx = Math.round((wx - F.x0) / F.step), gz = Math.round((wz - F.z0) / F.step); if (gx >= 0 && gz >= 0 && gx < F.nx && gz < F.nz) v = C.fine.get(gz * F.nx + gx); }
    else { const gx = Math.round((wx + D03.half) / D03.grid), gz = Math.round((wz + D03.half) / D03.grid); if (gx >= 0 && gz >= 0 && gx < N1 && gz < N1) v = C.coarse.get(gz * N1 + gx); }
    if (v !== undefined) y = v;
    if (d3DeepK(wx, wz) > 0) y = Math.min(y, visualHeight(h));
    const c = R.cells.get(Math.floor(wx / 64) * 65536 + Math.floor(wz / 64));
    if (c) for (const si of c) { const S = R.segs, o = si * 6, ax = S[o], az = S[o + 1], bx = S[o + 2], bz = S[o + 3], dx = bx - ax, dz = bz - az;
      const t = Math.max(0, Math.min(1, ((wx - ax) * dx + (wz - az) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(wx - ax - dx * t, wz - az - dz * t) - S[o + 4] / 2; if (d > S[o + 5]) continue;
      const top = R.y[si * 2] + (R.y[si * 2 + 1] - R.y[si * 2]) * t - 0.6 + Math.max(0, d - (S[o + 5] > 15 ? S[o + 5] - 15 : 3)) * 0.5; if (y > top) y = top; }      // 46.69：同 WorldView（reach 放大的線平的範圍是 reach − 15 m）
    { const X0 = fine ? F.x0 : -D03.half, Z0 = fine ? F.z0 : -D03.half, k = Math.round((wz - Z0) / st) * 100000 + Math.round((wx - X0) / st), gv = mainGradeGrid(X0, Z0, st).get(k), v = mainPressGrid(X0, Z0, st).get(k);
      if (v !== undefined && y > v) y = v; if (gv !== undefined) y = gv; }      // 46.74：同 WorldView（d03MainProfile 整平、壓地形）
    return y;
  };
  const seg = D03.tile, ext = D03.tile * D03.grid;
  for (let tx = 0; tx < D03.nt; tx++) for (let tz = 0; tz < D03.nt; tz++) {
    const x0 = -D03.half + tx * ext, z0 = -D03.half + tz * ext, yy = new Float32Array((seg + 1) * (seg + 1));
    for (let iz = 0; iz <= seg; iz++) for (let ix = 0; ix <= seg; ix++) yy[iz * (seg + 1) + ix] = vert(x0 + ix * D03.grid, z0 + iz * D03.grid, false, D03.grid);
    d03GroundRegister(false, x0, z0, D03.grid, seg, yy);
  }
  const b = (F.nx - 1) * F.step / 2, fseg = Math.round(2 * b / 36), fst = 2 * b / fseg, yy = new Float32Array((fseg + 1) * (fseg + 1));
  for (let iz = 0; iz <= fseg; iz++) for (let ix = 0; ix <= fseg; ix++) yy[iz * (fseg + 1) + ix] = vert(F.x0 + ix * fst, F.z0 + iz * fst, true, fst);
  d03GroundRegister(true, F.x0, F.z0, fst, fseg, yy);
}
/** 畫面上看到的地面頂：翡翠細部區裡是細部地形（本體網格在那裡不畫），其他地方同 meshY */
export function drawnTop(x: number, z: number): number {
  if (FEITSUI_R.d.ready && FEITSUI_R.inside(x, z) && FEITSUI_R.weight(x, z) > 0.99) return visualHeight(terrainHeightSigned(x, z));
  return meshY(x, z);
}

// ------------------------------------------------------------ roads.png（高精緻範圍，畫在地形上的路）
export function readPngR(file: string): { w: number; h: number; r: Uint8Array } {
  const b = fs.readFileSync(file); let o = 8; const w = b.readUInt32BE(16), h = b.readUInt32BE(20), ct = b[25], bpp = ct === 2 ? 3 : ct === 6 ? 4 : ct === 0 ? 1 : 2;
  const idat: Buffer[] = [];
  while (o < b.length) { const len = b.readUInt32BE(o), t = b.toString('latin1', o + 4, o + 8); if (t === 'IDAT') idat.push(b.subarray(o + 8, o + 8 + len)); o += 12 + len; }
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, out = new Uint8Array(w * h), prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) { const a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0; let v = row[i];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1; else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      cur[i] = v & 255; }
    for (let x = 0; x < w; x++) out[y * w + x] = cur[x * bpp];
    prev.set(cur);
  }
  return { w, h, r: out };
}
export const RP = readPngR('assets/terrain/d03/roads.png');      // 執行時的目前目錄 = 專案根目錄
export const painted = (x: number, z: number) => { const R = D03_ROADS, i = Math.floor((x - R.x0) / R.cell), j = Math.floor((z - R.z0) / R.cell); if (i < 0 || j < 0 || i >= R.nx || j >= R.nz) return false; return (RP.r[j * R.nx + i] - 128) / 8 < 0.5; };

// ------------------------------------------------------------ 畫出來的路段
export type El = { id: string; k: 'S' | 'G' | 'T' | 'A'; x: Float64Array; z: Float64Array; hw: number; len: number; cum: Float64Array; y: (i: number, t: number) => number; ext?: any };
export const EL: El[] = [];
export function mk(id: string, k: El['k'], xs: number[], zs: number[], hw: number, y: (i: number, t: number, e: El) => number, ext?: any): El {
  const n = xs.length, cum = new Float64Array(n); for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  const e: El = { id, k, x: Float64Array.from(xs), z: Float64Array.from(zs), hw, len: cum[n - 1], cum, y: null as any, ext };
  e.y = (i, t) => y(i, t, e); EL.push(e); return e;
}
const gy = (x: number, z: number, fb: number) => { const g = d03GroundY(x, z); return g === null ? fb : g; };
// ------------------------------------------------------------ 修改前（46.54）的路面高算法：AZR_BASELINE=1 時用，量「修改前」的斷點數
const BASELINE = !!process.env.AZR_BASELINE;
function oldProfile(L: RLine, S: Float32Array): Float32Array {
  const PSTEP = 24, len = S[S.length - 1], n = Math.max(2, Math.ceil(len / PSTEP) + 1), P = L.p;
  const at = (s: number) => { let k = 0; while (k < S.length - 2 && S[k + 1] < s) k++; const t = Math.min(1, Math.max(0, (s - S[k]) / Math.max(0.01, S[k + 1] - S[k]))); return [P[k * 2] + (P[k * 2 + 2] - P[k * 2]) * t, P[k * 2 + 1] + (P[k * 2 + 3] - P[k * 2 + 1]) * t]; };
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) { const [x, z] = at(Math.min(len, i * PSTEP)); g[i] = meshY(x, z); }
  const mx = new Float32Array(n), sm = new Float32Array(n), W = 5;
  for (let i = 0; i < n; i++) { let m = -1e9; for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) m = Math.max(m, g[k]); mx[i] = m; }
  for (let i = 0; i < n; i++) { let a = 0, c = 0; for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) { a += mx[k]; c++; } sm[i] = a / c + 18; }
  const yA = g[0], yB = g[n - 1];
  for (let i = 0; i < n; i++) { const s = Math.min(len, i * PSTEP), wa = Math.min(1, s / 200), wb = Math.min(1, (len - s) / 200);
    let y = yA + (sm[i] - yA) * wa; y = yB + (y - yB) * wb; sm[i] = Math.max(g[i], y); }
  return sm;
}
const oldProfY = (pr: Float32Array, s: number) => { const f = s / 24, i = Math.min(pr.length - 2, Math.floor(f)), t = Math.min(1, f - i); return pr[i] + (pr[i + 1] - pr[i]) * t; };
function oldStructY(P: Float32Array, w: number, i: number, t: number): number {
  const n = P.length / 4; i = Math.max(0, Math.min(i, n - 2));
  if (P[i * 4 + 2] - P[i * 4 + 3] < 0.6 && P[i * 4 + 6] - P[i * 4 + 7] < 0.6) {
    const v = (k: number) => { const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1); let dx = P[b * 4] - P[a * 4], dz = P[b * 4 + 1] - P[a * 4 + 1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
      const x = P[k * 4], z = P[k * 4 + 1], g = P[k * 4 + 3], hw = w / 2; return (Math.max(g, gy(x - dz * hw, z + dx * hw, g)) + Math.max(g, gy(x + dz * hw, z - dx * hw, g))) / 2 + 0.06; };
    return v(i) + (v(i + 1) - v(i)) * t;
  }
  const a = Math.max(P[i * 4 + 2], P[i * 4 + 3] + 0.1), b = Math.max(P[i * 4 + 6], P[i * 4 + 7] + 0.1); return a + (b - a) * t;
}
export function addStruct() {
  d03Struct().lines.forEach((l, li) => {
    const P = l.pts, n = P.length / 4, xs: number[] = [], zs: number[] = [];
    for (let k = 0; k < n; k++) { xs.push(P[k * 4]); zs.push(P[k * 4 + 1]); }
    if (n < 2) return;
    mk('S' + li, 'S', xs, zs, l.w / 2, (i, t) => (BASELINE ? oldStructY(P, l.w, i, t) : structSurfaceY(P, l.w, i, t)), { li, main: l.main, kind: l.kind, P, w: l.w });
  });
}
/** 地面立體路面：同 OuterRoads.build（接點共用方向、兩端接高架的漸變） */
export function addRoads(which: string, lines: RLine[]) {
  if (!BASELINE) roadJoints(lines);
  lines.forEach((L, li) => {
    const P = L.p, n = P.length / 2; if (n < 2) return;
    const xs: number[] = [], zs: number[] = []; for (let k = 0; k < n; k++) { xs.push(P[k * 2]); zs.push(P[k * 2 + 1]); }
    let S: Float32Array | null = null, yA = 0, yB = 0;
    mk(which + li, 'G', xs, zs, L.hw, (i, t, e) => {
      if (!S) { if (BASELINE) { S = new Float32Array(e.cum); yA = meshY(P[0], P[1]); yB = meshY(P[n * 2 - 2], P[n * 2 - 1]); } else { roadPrep(L); S = L.cum!; yA = L.yA!; yB = L.yB!; if (!L.an) roadAnchors(L, lines, which === 'B' ? painted : null); } }
      i = Math.max(0, Math.min(i, n - 2));
      const ax = P[i * 2], az = P[i * 2 + 1], bx = P[i * 2 + 2], bz = P[i * 2 + 3], sl = Math.hypot(bx - ax, bz - az) || 1;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t, s = S[i] + sl * t;
      let dx = bx - ax, dz = bz - az;
      if (t <= 0 && i > 0) { dx = dx / sl + (ax - P[i * 2 - 2]) / Math.max(0.01, S[i] - S[i - 1]); dz = dz / sl + (az - P[i * 2 - 1]) / Math.max(0.01, S[i] - S[i - 1]); }
      if (t >= 1 && i < n - 2) { const s2 = Math.max(0.01, S[i + 2] - S[i + 1]); dx = dx / sl + (P[i * 2 + 4] - bx) / s2; dz = dz / sl + (P[i * 2 + 5] - bz) / s2; }
      const dl = Math.hypot(dx, dz) || 1; let nx = -dz / dl, nz = dx / dl, hwS = L.hw;
      const je = t <= 0 && i === 0 ? 0 : t >= 1 && i === n - 2 ? 1 : -1;
      if (je >= 0 && L.jn && L.jn[je * 2] === L.jn[je * 2]) { nx = L.jn[je * 2]; nz = L.jn[je * 2 + 1]; hwS = L.jw![je]; }
      if (BASELINE) {
        if (L.bridge && e.len > 400 && !L.prof) L.prof = oldProfile(L, S);
        let acc = 0;
        for (const sd of [-1, 1]) { const vx = x + nx * L.hw * sd, vz = z + nz * L.hw * sd, mm = Math.max(meshY(vx, vz), meshY(x, z)); let y = mm + 0.35 + L.cls * 0.03;
          if (L.bridge) y = L.prof ? Math.max(oldProfY(L.prof, s) + 0.35 + (y - mm - 0.35), y) : Math.max(yA + (yB - yA) * (s / Math.max(1, e.len)), y); acc += y / 2; }
        return acc;
      }
      const off = roadAnchorOff(L, s, e.len), cw = roadAnchorClampW(L, s, e.len);
      const yl = roadSideY(L, x, z, nx, nz, s, e.len, yA, yB, -1, hwS, off, cw), yr = roadSideY(L, x, z, nx, nz, s, e.len, yA, yB, 1, hwS, off, cw);
      e.ext.ls = [yl, yr, nx, nz];      // 46.74：最後一次算的兩側路面高與左右方向（main_profile.ts 量傾斜路面與地形的間距）
      return (yl + yr) / 2;
    }, { bridge: L.bridge, cls: L.cls, L, which, li });
  });
}
export function addTunnels() {
  D03_TUNNELS.forEach((T: any, bi) => {
    const P: number[] = T.pts, n = P.length / 3, xs: number[] = [], zs: number[] = [];
    for (let k = 0; k < n; k++) { xs.push(P[k * 3]); zs.push(P[k * 3 + 1]); }
    mk('T' + bi, 'T', xs, zs, T.w / 2, (i, t) => { i = Math.min(i, n - 2); return P[i * 3 + 2] + (P[i * 3 + 5] - P[i * 3 + 2]) * t; }, { name: T.n || '' });
    // 引道（Viaducts.buildTunnel 的 ap）
    const ap: number[][] | undefined = T.ap;
    if (bi >= D03_TUNNEL_GY && ap) for (const e of [0, 1]) {
      const Q = ap[e]; if (!Q || Q.length < 4) continue;
      const m = Q.length / 2, qx: number[] = [], qz: number[] = []; for (let k = 0; k < m; k++) { qx.push(Q[k * 2]); qz.push(Q[k * 2 + 1]); }
      const el = mk('A' + bi + '.' + e, 'A', qx, qz, T.w / 2, (i, t, el2) => {
        i = Math.min(i, m - 2);
        const x = el2.x[i] + (el2.x[i + 1] - el2.x[i]) * t, z = el2.z[i] + (el2.z[i + 1] - el2.z[i]) * t, d = el2.cum[i] + (el2.cum[i + 1] - el2.cum[i]) * t;
        return approachY(bi, e, x, z, d, el2.len);
      }, { tunnel: bi, end: e });
      if (el.len < 10) EL.pop();
    }
  });
}

// ------------------------------------------------------------ 空間索引（64 m 格）
const GC = 64, grid = new Map<number, number[]>();
let MODEL: { body: RLine[]; outer: RLine[] } | null = null;
const gk = (a: number, b: number) => (a + 5000) * 10000 + (b + 5000);
export function indexAll() {
  EL.forEach((e, ei) => { for (let i = 0; i + 1 < e.x.length; i++) { const r = e.hw + 12;
    const a0 = Math.floor((Math.min(e.x[i], e.x[i + 1]) - r) / GC), a1 = Math.floor((Math.max(e.x[i], e.x[i + 1]) + r) / GC), b0 = Math.floor((Math.min(e.z[i], e.z[i + 1]) - r) / GC), b1 = Math.floor((Math.max(e.z[i], e.z[i + 1]) + r) / GC);
    if ((a1 - a0 + 1) * (b1 - b0 + 1) > 2000) continue;
    for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) { const k = gk(a, b); let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push(ei, i); } } });
}
export type Hit = { ei: number; i: number; t: number; d: number; px: number; pz: number; cos: number };
export function near(x: number, z: number, r: number, dx = 0, dz = 0): Hit[] {
  const l = grid.get(gk(Math.floor(x / GC), Math.floor(z / GC))); if (!l) return [];
  const best = new Map<number, Hit>();
  for (let q = 0; q < l.length; q += 2) {
    const ei = l[q], i = l[q + 1], e = EL[ei], ax = e.x[i], az = e.z[i], ex = e.x[i + 1] - ax, ez = e.z[i + 1] - az, l2 = ex * ex + ez * ez || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2)), px = ax + ex * t, pz = az + ez * t, d = Math.hypot(x - px, z - pz);
    if (d > r + e.hw) continue;
    const cos = dx || dz ? Math.abs(ex * dx + ez * dz) / (Math.sqrt(l2) * Math.hypot(dx, dz)) : 1;
    const o = best.get(ei); if (!o || d < o.d) best.set(ei, { ei, i, t, d, px, pz, cos });
  }
  return [...best.values()];
}


/** 讀入所有資料、建好模型（body / outer 可以換成修改過的線） */
export async function setupModel(opt: { body?: RLine[]; outer?: RLine[] } = {}) {
  setTerrainMap('D03');
  await Promise.all([SHIMEN_R.load(), KEELUNG_R.load(), HSINCHU_R.load(), FEITSUI_R.load()]);
  await loadD03Outer();
  buildGround();
  addStruct();
  const body = opt.body || (await loadRoadLines('body')) || [], outer = opt.outer || (await loadRoadLines('outer')) || [];
  MODEL = { body, outer }; BODY.lines = body;
  addRoads('B', body); addRoads('O', outer);
  addTunnels();
  indexAll();
  return MODEL;
}
/** fix_main_roads.ts：資料改過之後重建（地形網格的高架壓平、接點、索引都重算） */
export function rebuildModel() {
  const M = MODEL!;
  EL.length = 0; grid.clear(); structJoinReset();
  for (const L of [...M.body, ...M.outer]) { L.jn = L.jw = L.an = L.cum = L.prof = undefined; L.yA = L.yB = undefined; }
  roadGridReset(M.body); roadGridReset(M.outer);
  buildGround(); addStruct(); addRoads('B', M.body); addRoads('O', M.outer); addTunnels(); indexAll();
}
