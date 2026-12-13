import * as THREE from 'three';
import { SHIMEN, inShimen } from '../world/d03Shimen';
import { KEELUNG_R } from '../world/d03Keelung';
import { HSINCHU_R } from '../world/d03Hsinchu';
import roadsBin from '../../assets/terrain/lazy/d03_oroads.bin';
import bodyBin from '../../assets/terrain/lazy/d03_broads.bin';
import { d03GroundY } from './d03Ground';
import { setBodyStreets } from '../world/d03StreetMask';
import { OUTER, OUTER_HALF, OUTER_GRID, OUTER_N, OUTER_NSB, outerKey } from '../world/d03Outer';
import { terrainHeightSigned, visualHeight } from '../world/terrain';
import { U_D3LAMP, roadSdfAt } from './d03Tex';
import { D03_ROADS } from '../world/d03RoadsMeta';
import { PORTLIGHT_GLSL, portLightUniforms } from '../world/d03PortLight';
import { perfRun } from '../world/perfLog';
import { structAnchorY } from './roadJoin';
import { applyMainRoads, TAIL, profAt, profEnd, profFade, type MProf } from '../world/d03MainProfile';
import { burnGroundPatch } from '../world/treeBurn';

/**
 * 46.09（導演：全國 10 m 以上的道路都要做出來、要有標線、要連續）：第三關外圈（本體 ±64.8 km 以外）的立體路面。
 *   tools/d03_outer/outer_roads.py：Overture 道路（2026-11-18）三級路以上，約 2.3 萬段、遊戲 12,600 km。隧道段不畫（外圈沒有隧道模型）；
 *   橋段的路面高度在兩端之間直線內插（不貼著河谷往下掉）。
 *   路面貼著外圈地形網格（和地形用同一套三角形內插，抬高 0.35 m），2.4 km 一塊，鏡頭 10 km 內分幀建立。
 *   標線：兩側邊線、車道虛線（同高架道路的畫法）；路口附近（兩端的路口半徑內）不畫車道線；14 m 以上的路晚上有路燈光圈。
 */
const CH = 2400, R_VIS = 10000, R_DROP = 12500, STEP = 12;
export const LIFT = 0.35;      // 46.55：匯出給 tools/d03_roads/audit_main_roads.ts（同一套路面高度）
export interface RLine { p: Float32Array; hw: number; one: number; cls: number; j0: number; j1: number; bridge: boolean; prof?: Float32Array;
  /** 46.55：頭尾接到另一條路時，接點共用的左右方向（nx0, nz0, nx1, nz1；NaN = 沒有）與取地面高的半寬（兩條取寬的） */
  jn?: Float32Array; jw?: Float32Array;
  /** 46.55：兩端接到高架／隧道／引道時對方的路面高與自己原本的高（a0, n0, a1, n1；NaN = 沒有） */
  an?: Float32Array;
  /** 46.55：沿線累積長度、兩端的地面高（第一次用到時算） */
  cum?: Float32Array; yA?: number; yB?: number;
  /** 46.74：主要道路的設計縱斷面（d03MainProfile.ts）；dzd = 設計範圍兩端和原本路面高的差（範圍外漸變用） */
  dz?: MProf; dzd?: number[] }
const LOADS = new Map<unknown, Promise<RLine[] | null>>();
/** 46.13：同一套讀檔給外圈（d03_oroads）與大台北本體的街、巷（d03_broads） */
export function loadRoadLines(which: 'outer' | 'body'): Promise<RLine[] | null> {
  const key = which === 'outer' ? roadsBin : bodyBin;
  let pr = LOADS.get(key); if (pr) return pr;
  pr = (async () => {
    const src = key as unknown;
    if (typeof DecompressionStream !== 'function') return null;
    const st = src instanceof Uint8Array ? new Blob([src]).stream() : (await fetch(String(src))).body;
    if (!st) return null;
    const b = await new Response(st.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const dv = new DataView(b);
    if (dv.getUint32(0, true) !== 0x324c5a41) throw new Error('d03_oroads 格式不符');
    const n = dv.getInt32(4, true), out: RLine[] = [];
    let o = 8; const head: number[][] = [];
    for (let i = 0; i < n; i++) { head.push([dv.getInt32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true), dv.getFloat32(o + 12, true), dv.getFloat32(o + 16, true), dv.getFloat32(o + 20, true), dv.getFloat32(o + 24, true)]); o += 28; }
    for (const h of head) { const p = new Float32Array(b.slice(o, o + h[0] * 8)); o += h[0] * 8; out.push({ p, hw: h[1], one: h[2], cls: h[3], j0: h[4], j1: h[5], bridge: h[6] > 0.5 }); }
    applyMainRoads(out, which);      // 46.74：七條主要道路的設計縱斷面
    if (which === 'body') { await setBodyStreets(out); BODY.lines = out; }      // 46.15：分幀（原本一幀 520～560 ms）
    return out;
  })().catch((e) => { console.warn('[d03] 道路讀取失敗', which, e); return null; });
  LOADS.set(key, pr);
  return pr;
}

/** 46.12：長橋（>400 m，多半是高架橋）的橋面高度：沿線每 24 m 取地面，前後 120 m 取最高再平滑，加 18 m（真實約 9 m）淨高；
 *  兩端 200 m 內漸變到端點路面高度（接上地面道路）。短橋照舊在兩端之間直線內插。 */
const PSTEP = 24;
export function bridgeProfile(L: RLine, S: Float32Array): Float32Array {
  // 46.55：取樣點平均分布（原本每 24 m 一點、最後一點落在全長，profY 卻照 24 m 一格查，橋尾的高度查到中間值：和下一段路差 0.4～0.5 m）
  const len = S[S.length - 1], n = Math.max(2, Math.ceil(len / PSTEP) + 1), P = L.p, st = len / (n - 1);
  const at = (s: number) => { let k = 0; while (k < S.length - 2 && S[k + 1] < s) k++; const t = Math.min(1, Math.max(0, (s - S[k]) / Math.max(0.01, S[k + 1] - S[k]))); return [P[k * 2] + (P[k * 2 + 2] - P[k * 2]) * t, P[k * 2 + 1] + (P[k * 2 + 3] - P[k * 2 + 1]) * t]; };
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) { const [x, z] = at(Math.min(len, i * st)); g[i] = meshY(x, z); }
  const mx = new Float32Array(n), sm = new Float32Array(n), W = 5;
  for (let i = 0; i < n; i++) { let m = -1e9; for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) m = Math.max(m, g[k]); mx[i] = m; }
  for (let i = 0; i < n; i++) { let a = 0, c = 0; for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) { a += mx[k]; c++; } sm[i] = a / c + 18; }
  const yA = g[0], yB = g[n - 1];
  for (let i = 0; i < n; i++) { const s = Math.min(len, i * st), wa = Math.min(1, s / 200), wb = Math.min(1, (len - s) / 200);
    let y = yA + (sm[i] - yA) * wa; y = yB + (y - yB) * wb; sm[i] = Math.max(g[i], y); }
  return sm;
}
export function profY(pr: Float32Array, s: number, len: number): number { const f = s / Math.max(1e-6, len) * (pr.length - 1), i = Math.min(pr.length - 2, Math.floor(f)), t = Math.min(1, f - i); return pr[i] + (pr[i + 1] - pr[i]) * t; }

/**
 * 46.55（導演：主要道路全程接好）：路與路頭尾相接的地方（端點座標相同），兩條路在接點用同一個左右方向、同一個取樣半寬算路面高，
 *   接點兩側的路面高完全一樣（原本各用自己最後一段的方向、自己的寬度，山坡上差 0.3～1 m 的台階）。同一個端點有好幾條路時，挑最順的那條配對。
 */
export function roadJoints(lines: RLine[]) {
  const ends = new Map<string, number[]>();
  const k2 = (x: number, z: number) => Math.round(x * 2) + ',' + Math.round(z * 2);
  lines.forEach((L, li) => { const P = L.p, n = P.length / 2; if (n < 2) return;
    for (const e of [0, 1]) { const q = e ? n - 1 : 0, kk = k2(P[q * 2], P[q * 2 + 1]); let l = ends.get(kk); if (!l) ends.set(kk, (l = [])); l.push(li * 2 + e); } });
  const out = (li: number, e: number): [number, number] => { const P = lines[li].p, n = P.length / 2, q = e ? n - 1 : 0, r = e ? n - 2 : 1; const dx = P[q * 2] - P[r * 2], dz = P[q * 2 + 1] - P[r * 2 + 1], d = Math.hypot(dx, dz) || 1; return [dx / d, dz / d]; };
  for (const l of ends.values()) {
    if (l.length < 2) continue;
    // 46.55：接得順的（夾角 45° 內）兩兩配對、一端只配一次（最順的先配）：配對的兩端用同一個斷面，三岔路口多出來的那一端照自己的方向（高度由 roadAnchors 接到配好的那一對）
    const C: [number, number, number][] = [];
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) { const oa = out(l[i] >> 1, l[i] & 1), ob = out(l[j] >> 1, l[j] & 1), d = -(oa[0] * ob[0] + oa[1] * ob[1]); if (d > 0.7) C.push([d, l[i], l[j]]); }
    C.sort((p, q) => q[0] - p[0]);
    const used = new Set<number>();
    for (const [, a, b] of C) { if (used.has(a) || used.has(b)) continue; used.add(a); used.add(b);
      for (const [x, y] of [[a, b], [b, a]]) {
        const la = x >> 1, ea = x & 1, oa = out(la, ea), ob = out(y >> 1, y & 1); let ux = oa[0] - ob[0], uz = oa[1] - ob[1]; const ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;      // 46.55：從 x 穿過接點進入 y 的方向
        const dx = ea ? ux : -ux, dz = ea ? uz : -uz, L = lines[la];      // 46.55：x 自己點序的方向
        if (!L.jn) { L.jn = new Float32Array([NaN, NaN, NaN, NaN]); L.jw = new Float32Array([L.hw, L.hw]); }
        L.jn[ea * 2] = -dz; L.jn[ea * 2 + 1] = dx; L.jw![ea] = Math.max(L.hw, lines[y >> 1].hw);
      } }
  }
}
/** 46.55：線頭（e = 0）或線尾（e = 1）的路面中心高（用接點斷面，不含接點高漸變） */
export function roadEndY(L: RLine, e: number): number {
  roadPrep(L);
  const P = L.p, n = P.length / 2, q = e ? n - 1 : 0, len = L.cum![n - 1];
  let nx: number, nz: number, hw = L.hw;
  if (L.jn && L.jn[e * 2] === L.jn[e * 2]) { nx = L.jn[e * 2]; nz = L.jn[e * 2 + 1]; hw = L.jw![e]; }
  else { const i = e ? n - 2 : 0, dx = P[i * 2 + 2] - P[i * 2], dz = P[i * 2 + 3] - P[i * 2 + 1], d = Math.hypot(dx, dz) || 1; nx = -dz / d; nz = dx / d; }
  const x = P[q * 2], z = P[q * 2 + 1], s = e ? len : 0;
  return (roadSideY(L, x, z, nx, nz, s, len, L.yA!, L.yB!, -1, hw) + roadSideY(L, x, z, nx, nz, s, len, L.yA!, L.yB!, 1, hw)) / 2;
}
/** 46.55：路面一側（sd = ±1）在沿線距離 s 的高度（OuterRoads.build 與 tools/d03_roads/audit_main_roads.ts 共用） */
export function roadSideY(L: RLine, x: number, z: number, nx: number, nz: number, s: number, len: number, yA: number, yB: number, sd: number, hwS: number, off = 0, cw = 1): number {
  // 46.74：主要道路的設計縱斷面：範圍內就是設計高（橫向平）；範圍外原本的高度 + 兩端的差漸變到 0
  const D = L.dz;
  if (D) { const s1 = profEnd(D), ln = L.cum ? L.cum[L.cum.length - 1] : len; if (s >= D.s0 - (D.s0 <= TAIL ? 1e9 : 0.5) && s <= s1 + (ln - s1 <= TAIL ? 1e9 : 0.5)) return profAt(D, s);
    if (!L.dzd) L.dzd = [profAt(D, D.s0) - roadNatS(L, D.s0), profAt(D, s1) - roadNatS(L, s1)];
    L.dz = undefined; const y = roadSideY(L, x, z, nx, nz, s, len, yA, yB, sd, hwS, off, cw); L.dz = D;
    return y + (s < D.s0 ? L.dzd[0] : L.dzd[1]) * profFade(D, s, L.dzd[0], L.dzd[1], L.cum ? L.cum[L.cum.length - 1] : len); }
  const vx = x + nx * hwS * sd, vz = z + nz * hwS * sd, mm = Math.max(meshY(vx, vz), meshY(x, z));
  let y = mm + LIFT + L.cls * 0.03;
  if (L.bridge) y = L.prof ? Math.max(profY(L.prof, s, len) + LIFT + (y - mm - LIFT), y) : Math.max(yA + (yB - yA) * (s / Math.max(1, len)), y);
  // 46.55：接點漸變往下時不低於地面 + 0.05 m（不會埋進地形）；接點本身 12 m 內不限（隧道洞口、高架底下的地形另外挖開或壓低）
  return off ? Math.max(y + off, mm + 0.05 - (1 - cw) * 100) : y;
}
/** 46.55：離有接點高的那一端 12 m 內 0、24 m 外 1（roadSideY 的不埋進地形限制） */
export function roadAnchorClampW(L: RLine, s: number, len: number): number {
  const A = L.an; if (!A) return 1;
  let w = 1;
  for (const e of [0, 1]) { if (A[e * 2] !== A[e * 2]) continue; const d = e ? len - s : s, t = Math.max(0, Math.min(1, (d - 12) / 12)); w = Math.min(w, t * t * (3 - 2 * t)); }
  return w;
}
/** 46.55：路兩端接到高架／隧道／引道（roadJoin.structAnchorY）時往對方的路面高漸變（30～60 m，坡度不超過 6%）；s = 沿線距離 */
export function roadAnchorOff(L: RLine, s: number, len: number): number {
  const A = L.an; if (!A) return 0;
  let o = 0;
  for (const e of [0, 1]) { const a = A[e * 2]; if (a !== a) continue; const dy = a - A[e * 2 + 1], BL = Math.min(Math.max(30, Math.abs(dy) / 0.06), Math.max(8, len * (A[2 - e * 2] === A[2 - e * 2] ? 0.5 : 1)));
    const d = e ? len - s : s; if (d >= BL) continue; const t = d / BL; o += dy * (1 - t * t * (3 - 2 * t)); }
  return o;
}
/** 46.55：沿線長度、兩端地面高、長橋高度曲線 */
export function roadPrep(L: RLine) {
  if (L.cum) return;
  const P = L.p, n = P.length / 2, S = new Float32Array(n);
  for (let k = 1; k < n; k++) S[k] = S[k - 1] + Math.hypot(P[k * 2] - P[k * 2 - 2], P[k * 2 + 1] - P[k * 2 - 1]);
  L.cum = S; L.yA = meshY(P[0], P[1]); L.yB = meshY(P[n * 2 - 2], P[n * 2 - 1]);
  if (L.bridge && S[n - 1] > 400 && !L.prof) L.prof = bridgeProfile(L, S);
}
/** 46.74：這條線的 e 端在設計縱斷面範圍內 */
function dzIn(L: RLine, e: number): boolean {
  const D = L.dz; if (!D) return false; roadPrep(L); const len = L.cum![L.cum!.length - 1];
  return e ? len <= profEnd(D) + TAIL : D.s0 <= TAIL;
}
/** 46.74：沿線距離 s 的原本路面中心高（不含設計縱斷面、接點漸變） */
function roadNatS(L: RLine, s: number): number {
  roadPrep(L); const S = L.cum!, n = S.length; let i = 0; while (i < n - 2 && S[i + 1] < s) i++;
  const D = L.dz; L.dz = undefined; const y = roadNatY(L, i, Math.max(0, Math.min(1, (s - S[i]) / ((S[i + 1] - S[i]) || 1)))); L.dz = D; return y;
}
/** 46.55：第 i 段、段內比例 t 的路面中心高（不含兩端接點的漸變；方向用這一段的方向） */
export function roadNatY(L: RLine, i: number, t: number): number {
  roadPrep(L);
  const P = L.p, n = P.length / 2, S = L.cum!; i = Math.max(0, Math.min(i, n - 2));
  const ax = P[i * 2], az = P[i * 2 + 1], bx = P[i * 2 + 2], bz = P[i * 2 + 3], sl = Math.hypot(bx - ax, bz - az) || 1;
  const x = ax + (bx - ax) * t, z = az + (bz - az) * t, s = S[i] + sl * t, nx = -(bz - az) / sl, nz = (bx - ax) / sl, len = S[n - 1];
  return (roadSideY(L, x, z, nx, nz, s, len, L.yA!, L.yB!, -1, L.hw) + roadSideY(L, x, z, nx, nz, s, len, L.yA!, L.yB!, 1, L.hw)) / 2;
}
const GRIDS = new WeakMap<RLine[], Map<number, number[]>>();
/** 46.55：本體的街、巷（外圈的路在本體邊界接上時用） */
export const BODY: { lines: RLine[] | null } = { lines: null };
/** 46.55：工具用：線改過之後重建索引 */
export function roadGridReset(lines: RLine[]) { GRIDS.delete(lines); }
const gkey = (a: number, b: number) => (a + 5000) * 10000 + (b + 5000);
function roadGrid(lines: RLine[]): Map<number, number[]> {
  let g = GRIDS.get(lines); if (g) return g;
  g = new Map();
  lines.forEach((L, li) => { const P = L.p;
    for (let k = 0; k + 3 < P.length; k += 2) { const r = L.hw;
      const a0 = Math.floor((Math.min(P[k], P[k + 2]) - r) / 64), a1 = Math.floor((Math.max(P[k], P[k + 2]) + r) / 64), b0 = Math.floor((Math.min(P[k + 1], P[k + 3]) - r) / 64), b1 = Math.floor((Math.max(P[k + 1], P[k + 3]) + r) / 64);
      if ((a1 - a0 + 1) * (b1 - b0 + 1) > 400) continue;
      for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) { const kk = gkey(a, b); let l = g!.get(kk); if (!l) g!.set(kk, (l = [])); l.push(li, k >> 1); } } });
  GRIDS.set(lines, g); return g;
}
/** 46.55：高精緻範圍（roads.png 畫在地形上的路）的外框 */
const inFocus = (x: number, z: number) => x > D03_ROADS.x0 && z > D03_ROADS.z0 && x < D03_ROADS.x0 + D03_ROADS.nx * D03_ROADS.cell && z < D03_ROADS.z0 + D03_ROADS.nz * D03_ROADS.cell;
/**
 * 46.55：算這條路兩端的接點高（第一次建這條路時；要本體地形與高架資料都在）。依序：
 *   0. 好幾條路接在同一點：不是基準端的都接到基準端的路面高（基準端照下面 1～4 算）
 *   1. 接到高架／隧道／引道（roadJoin.structAnchorY）
 *   2. 外圈的路在本體邊界接本體的路：用本體那條的路面高
 *   3. 端點落在另一條地面路面上（匝道、併入車道）：用那條路的路面高
 *   4. 都沒有、在高精緻範圍裡、接著畫在地形上的路（paint）：收到地面上 0.05 m（和畫在地形上的路齊平）
 */
export function roadAnchors(L: RLine, lines: RLine[], paint: ((x: number, z: number) => boolean) | null, depth = 0) {
  roadPrep(L);
  const P = L.p, n = P.length / 2, len = L.cum![n - 1];
  const A = new Float32Array([NaN, NaN, NaN, NaN]), grid = roadGrid(lines), self = lines.indexOf(L);
  L.an = A;
  for (const e of [0, 1]) {
    if (dzIn(L, e)) continue;      // 46.74：設計範圍內的端點不接別人（別人接它的設計高）
    const q = e ? n - 1 : 0, r = e ? n - 2 : 1, x = P[q * 2], z = P[q * 2 + 1];
    let nx = L.jn ? L.jn[e * 2] : NaN, nz = L.jn ? L.jn[e * 2 + 1] : NaN;
    const joined = nx === nx;
    if (!joined) { const dx = (P[q * 2] - P[r * 2]) * (e ? 1 : -1), dz = (P[q * 2 + 1] - P[r * 2 + 1]) * (e ? 1 : -1), dl = Math.hypot(dx, dz) || 1; nx = -dz / dl; nz = dx / dl; }
    const hwS = L.jw ? L.jw[e] : L.hw, s = e ? len : 0;
    const y0 = (roadSideY(L, x, z, nx, nz, s, len, L.yA!, L.yB!, -1, hwS) + roadSideY(L, x, z, nx, nz, s, len, L.yA!, L.yB!, 1, hwS)) / 2;
    // 46.55：幾條路接在同一點：除了這一點的基準端（有配對的優先、序號最小），都接到基準端最後的路面高（斷面方向不同，在山坡上會差 1～2 m）
    let a: number | null = null, isRef = true;
    { const l = grid.get(gkey(Math.floor(x / 64), Math.floor(z / 64))); let ref = -1, refJ = false, refZ = false;
      if (l) for (let k = 0; k < l.length; k += 2) { const oi = l[k], Q = lines[oi].p, m = Q.length / 2;
        for (const oe of [0, 1]) { const oq = oe ? m - 1 : 0; if (Math.abs(Q[oq * 2] - x) > 0.3 || Math.abs(Q[oq * 2 + 1] - z) > 0.3) continue;
          const O = lines[oi], j = !!O.jn && O.jn[oe * 2] === O.jn[oe * 2], id = oi * 2 + oe, dz = dzIn(O, oe);      // 46.74：設計縱斷面的線優先當基準（設計範圍內的端點不受 an 影響，範圍外的接別人）
          if ((dz && !refZ) || (dz === refZ && ((j && !refJ) || (j === refJ && (ref < 0 || id < ref))))) { ref = id; refJ = j; refZ = dz; } } }
      if (ref >= 0 && ref !== self * 2 + e) {
        isRef = false;
        const R = lines[ref >> 1], re = ref & 1;
        if (!R.an && depth < 200) roadAnchors(R, lines, paint, depth + 1);      // 46.55：遞迴；正在算的那條 an 先放 NaN，不會繞圈
        const ra = R.an ? R.an[re * 2] : NaN; a = ra === ra ? ra : roadEndY(R, re);
      } }
    if (isRef) a = structAnchorY(x, z, y0, 3.5, 25);      // 46.74：高架端點最多差 25 m（設計縱斷面改過的高架）
    // 46.55：外圈的路在本體邊界接本體的路：用本體那條的路面高（兩邊的地形網格在邊界上不一定一樣高）
    if (isRef && a === null && lines !== BODY.lines && BODY.lines && Math.max(Math.abs(x), Math.abs(z)) > 64000) {
      const bl = BODY.lines, bg = roadGrid(bl), l = bg.get(gkey(Math.floor(x / 64), Math.floor(z / 64)));
      if (l) for (let k = 0; k < l.length && a === null; k += 2) { const O = bl[l[k]], Q = O.p, m = Q.length / 2;
        for (const oe of [0, 1]) { const oq = oe ? m - 1 : 0; if (Math.hypot(Q[oq * 2] - x, Q[oq * 2 + 1] - z) < 3.5) { a = roadNatY(O, oe ? m - 2 : 0, oe ? 1 : 0); break; } } }
    }
    if (isRef && a === null) {      // 46.55：端點落在另一條地面路面上（不含在這一點頭尾相接的路）
      const l = grid.get(gkey(Math.floor(x / 64), Math.floor(z / 64))); let bd = 3;
      if (l) for (let k = 0; k < l.length; k += 2) { if (l[k] === self) continue; const O = lines[l[k]], i = l[k + 1], Q = O.p, m = Q.length / 2;
        if (Math.hypot(Q[0] - x, Q[1] - z) < 1 || Math.hypot(Q[m * 2 - 2] - x, Q[m * 2 - 1] - z) < 1) continue;
        const ex = Q[i * 2 + 2] - Q[i * 2], ez = Q[i * 2 + 3] - Q[i * 2 + 1], l2 = ex * ex + ez * ez || 1e-9, t = Math.max(0, Math.min(1, ((x - Q[i * 2]) * ex + (z - Q[i * 2 + 1]) * ez) / l2));
        if (Math.hypot(Q[i * 2] + ex * t - x, Q[i * 2 + 1] + ez * t - z) > O.hw - 0.3) continue;
        let y = roadNatY(O, i, t);
        // 46.55：兩條路的端點互相落在對方路面上（併線的兩條車道）：兩邊都用平均，不會互換高度
        if ((i === 0 && t <= 0) || (i === m - 2 && t >= 1)) y = (y + y0) / 2;
        if (Math.abs(y - y0) < bd) { bd = Math.abs(y - y0); a = y; } }
    }
    if (isRef && a === null && paint && inFocus(x, z) && paint(x, z)) a = meshY(x, z) + 0.05;      // 46.55：頭尾相接的兩條在同一點算出同一個值
    if (a !== null && Math.abs(a - y0) > 0.05) { A[e * 2] = a; A[e * 2 + 1] = y0; }
  }
  L.an = A;
}

/** 外圈地形網格（72 m）上 (x, z) 的畫面高度：和 OuterTerrain 最精細那一級同一套三角形（對角線由右上到左下） */
export function meshY(x: number, z: number): number {
  if (SHIMEN.ready && inShimen(x, z)) return visualHeight(terrainHeightSigned(x, z));      // 46.22：石門細部區（8 m 格點）
  if (KEELUNG_R.d.ready && KEELUNG_R.inside(x, z)) return visualHeight(terrainHeightSigned(x, z));      // 46.29：基隆細部區
  if (HSINCHU_R.d.ready && HSINCHU_R.inside(x, z)) return visualHeight(terrainHeightSigned(x, z));      // 46.40：新竹細部區
  // 46.13：本體範圍內用畫面上的本體地形（d03GroundY，三角形精確內插）
  if (Math.abs(x) < 64800 && Math.abs(z) < 64800) { const b = d03GroundY(x, z); if (b !== null) return b; }
  const fx = (x + OUTER_HALF) / OUTER_GRID, fz = (z + OUTER_HALF) / OUTER_GRID;
  const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
  const g = (gx: number, gz: number) => {
    const wx = -OUTER_HALF + gx * OUTER_GRID, wz = -OUTER_HALF + gz * OUTER_GRID;
    if (Math.abs(wx) <= 64800 && Math.abs(wz) <= 64800) return visualHeight(terrainHeightSigned(wx, wz));      // 本體邊緣（外圈網格與本體的接縫）
    const i = Math.min(OUTER_NSB - 1, (gx / 600) | 0), j = Math.min(OUTER_NSB - 1, (gz / 600) | 0), d = OUTER.sb.get(outerKey(i, j));
    return visualHeight(d ? d[(gz - j * 600) * OUTER_N + (gx - i * 600)] * 0.5 : -60);
  };
  const a = g(ix, iz), b = g(ix + 1, iz), c = g(ix, iz + 1), d = g(ix + 1, iz + 1);
  return tx + tz <= 1 ? a + (b - a) * tx + (c - a) * tz : d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
}

export class OuterRoads {
  group = new THREE.Group();
  private mat: THREE.MeshLambertMaterial;
  private matB: THREE.MeshLambertMaterial;
  private chunks = new Map<number, number[]>();
  private meshes = new Map<number, THREE.Object3D | null>();
  private ready = false;
  private lines: RLine[] | null = null;
  constructor(prep: (m: THREE.Material) => void, private which: 'outer' | 'body' = 'outer') {
    this.group.name = 'outerRoads03';
    const m = this.mat = new THREE.MeshLambertMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uD3Lamp = U_D3LAMP; portLightUniforms(sh.uniforms);
      sh.vertexShader = 'attribute vec2 aUv; attribute vec3 aInfo; varying vec2 vRUv; varying vec3 vRInfo; varying vec3 vRW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vRUv = aUv; vRInfo = aInfo; vRW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = PORTLIGHT_GLSL + `uniform float uD3Lamp; varying vec2 vRUv; varying vec3 vRInfo; varying vec3 vRW;
        float rHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float rNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(rHash(i), rHash(i + vec2(1.0, 0.0)), f.x), mix(rHash(i + vec2(0.0, 1.0)), rHash(i + vec2(1.0, 1.0)), f.x), f.y); }
        float rCovF(float u, float c, float w, float fw) { fw = max(fw, 1e-4); float d = u - c; return clamp((min(d + fw * 0.5, w * 0.5) - max(d - fw * 0.5, -w * 0.5)) / fw, 0.0, 1.0); }
        float rDashW(float v, float on, float per, float fw) { fw = max(fw, 1e-4); return (floor((v + fw * 0.5) / per) * on + min(mod(v + fw * 0.5, per), on) - floor((v - fw * 0.5) / per) * on - min(mod(v - fw * 0.5, per), on)) / fw; }
        vec3 rLampE = vec3(0.0);
        ` + sh.fragmentShader.replace('#include <map_fragment>', `
          {
            float u = vRUv.x, v = vRUv.y, hw = vRInfo.x, jd = vRInfo.y;
            float fwU = fwidth(u), fwV = fwidth(v), pxm = (fwidth(vRW.x) + fwidth(vRW.z)) * 0.6;
            float n1 = mix(0.5, rNoise(vRW.xz * 0.35) * 0.5 + rNoise(vRW.xz * 0.06) * 0.5, 1.0 - smoothstep(0.6, 2.4, pxm));
            vec3 c = vec3(0.082, 0.083, 0.088) * (0.8 + 0.3 * n1);
            // 路緣 0.6 m 淡入（不是一刀切到草地）
            float lw = 2.0 * hw - 3.6, nl = max(1.0, floor(lw / 6.6));
            float line = max(rCovF(u, -hw + 1.8, 0.3, fwU), rCovF(u, hw - 1.8, 0.3, fwU)) * smoothstep(-7.0, -2.0, jd);
            float dsh = rDashW(v, 12.0, 30.0, fwV) * smoothstep(0.0, 6.0, jd);
            for (int k = 1; k < 5; k++) { if (float(k) >= nl) break; line = max(line, rCovF(u, -hw + 1.8 + float(k) * lw / nl, 0.3, fwU) * dsh); }
            // 46.10：雙向兩線道（三級路、10 m 小路）原本只有路緣線：補中心虛線
            if (nl < 1.5 && vRInfo.z < 0.5) line = max(line, rCovF(u, 0.0, 0.24, fwU) * dsh);
            c = mix(c, vec3(0.56, 0.56, 0.54), line);
            diffuseColor.rgb *= c;
            if (uD3Lamp > 0.0) {   // 46.11：小路也有路燈（間距 36 m、較暗），夜間燈光沿著道路；光圈收窄（ROG：原本光圈互相重疊，整條路均勻發亮）
              float big = step(13.9, hw), sp = mix(36.0, 48.0, big), sg = mix(60.0, 200.0, big);
              float sd = u >= 0.0 ? 1.0 : 0.0, al = (fract(v / sp - sd * 0.5 + 0.5) - 0.5) * sp, ac = hw - abs(u) - 1.5;
              // 46.25（ROG：夜間路面一格一格像棋盤）：光圈沿路方向拉長（相鄰路燈的光連成帶狀、只有輕微明暗起伏），橫向仍從路緣往路中央衰減
              float sa = sp * sp * 0.1, al2 = al - sign(al) * sp;
              float near = exp(-(al * al) / sa - (ac * ac) / sg) + exp(-(al2 * al2) / sa - (ac * ac) / sg);
              float pool = mix(near, exp(-(ac * ac) / sg) * sqrt(3.1416 * sa) / sp, smoothstep(sp * 0.4, sp * 1.25, fwV)) * 0.5 * mix(0.7, 1.0, big);
              rLampE = vec3(1.0, 0.6, 0.28) * pool * 1.2 * uD3Lamp;
            }
          }`).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += rLampE * diffuseColor.rgb * 9.0;\n if (uD3Lamp > 0.0) totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.9, 0.74) * d3PortLt(vRW.xz) * 0.85 * uD3Lamp;');      // 46.28：港區光圈
      burnGroundPatch(sh);      // 46.xx：核爆焦土（world/treeBurn.ts）
    };
    m.toneMapped = false;
    prep(m);
    // 出擊預熱時場景裡要有一個用這個材質的網格（ROG 實拍：路面材質在畫面開始後才編譯，late-compile）：地底下一個看不見的小三角形
    const g0 = new THREE.BufferGeometry();
    g0.setAttribute('position', new THREE.Float32BufferAttribute([0, -5000, 0, 1, -5000, 0, 0, -5000, 1], 3));
    g0.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g0.setAttribute('aUv', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 2));
    g0.setAttribute('aInfo', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
    const warm = new THREE.Mesh(g0, m); warm.frustumCulled = false; warm.name = 'outerRoadWarm'; this.group.add(warm);
    // 46.12：橋的結構（大梁側面＋橋墩），混凝土色
    this.matB = new THREE.MeshLambertMaterial({ color: 0x8a8984 });
    prep(this.matB);
    const wb = new THREE.Mesh(g0, this.matB); wb.frustumCulled = false; wb.name = 'outerBridgeWarm'; this.group.add(wb);
    loadRoadLines(this.which).then((l) => { this.lines = l; this.index(); });
  }
  private index() {
    if (!this.lines) return;
    roadJoints(this.lines);      // 46.55
    this.lines.forEach((L, li) => {
      const seen = new Set<number>();
      for (let k = 0; k < L.p.length; k += 2) {
        const key = Math.floor((L.p[k] + OUTER_HALF) / CH) * 1000 + Math.floor((L.p[k + 1] + OUTER_HALF) / CH);
        if (seen.has(key)) continue; seen.add(key);
        let l = this.chunks.get(key); if (!l) this.chunks.set(key, (l = [])); l.push(li);
      }
    });
    this.ready = true;
  }
  /** 一塊：每條路只畫起點落在這一塊裡的那幾段（相鄰塊不重複） */
  private build(key: number): THREE.Object3D | null {
    const cx = Math.floor(key / 1000), cz = key % 1000, x0 = -OUTER_HALF + cx * CH, z0 = -OUTER_HALF + cz * CH;
    const ox = x0 + CH / 2, oz = z0 + CH / 2;
    const pos: number[] = [], uv: number[] = [], inf: number[] = [], nor: number[] = [], idx: number[] = [];
    const inC = (x: number, z: number) => x >= x0 && x < x0 + CH && z >= z0 && z < z0 + CH;
    // 46.12（外圈的橋原本只有一片懸空路面）：橋面兩側 1.6 m 大梁、底面，每 40 m 一座橋墩（橋面離地 3 m 以上才放）
    const bp: number[] = [], bn: number[] = [];
    const quad = (a: number[], b: number[], c: number[], d: number[], nx: number, ny: number, nz: number) => {
      for (const v of [a, b, c, a, c, d]) { bp.push(v[0] - ox, v[1], v[2] - oz); bn.push(nx, ny, nz); }
    };
    const box = (cx: number, cz: number, ux: number, uz: number, hu: number, hv: number, y0: number, y1: number) => {
      const vx = -uz, vz = ux;   // ux,uz：沿路方向；v：橫向
      const P = (su: number, sv: number, y: number) => [cx + ux * su * hu + vx * sv * hv, y, cz + uz * su * hu + vz * sv * hv];
      quad(P(-1, -1, y0), P(1, -1, y0), P(1, -1, y1), P(-1, -1, y1), -vx, 0, -vz);
      quad(P(1, 1, y0), P(-1, 1, y0), P(-1, 1, y1), P(1, 1, y1), vx, 0, vz);
      quad(P(1, -1, y0), P(1, 1, y0), P(1, 1, y1), P(1, -1, y1), ux, 0, uz);
      quad(P(-1, 1, y0), P(-1, -1, y0), P(-1, -1, y1), P(-1, 1, y1), -ux, 0, -uz);
    };
    // 46.25（ROG：板橋大路口好幾條路的虛線疊在一起）：路面中心落在「別條路的路面」上的地方（路口、匝道交會）不畫標線
    const HG = 24, hs = new Map<number, number[]>(), lis = this.chunks.get(key) || [];
    const hk = (a: number, b: number) => a * 100003 + b;
    for (const li of lis) {
      const P = this.lines![li].p;
      for (let k = 0; k + 3 < P.length; k += 2) {
        const a0 = Math.floor(Math.min(P[k], P[k + 2]) / HG), a1 = Math.floor(Math.max(P[k], P[k + 2]) / HG), b0 = Math.floor(Math.min(P[k + 1], P[k + 3]) / HG), b1 = Math.floor(Math.max(P[k + 1], P[k + 3]) / HG);
        if ((a1 - a0 + 1) * (b1 - b0 + 1) > 400) continue;
        for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) { const h = hk(a, b); let l = hs.get(h); if (!l) hs.set(h, (l = [])); l.push(li, k); }
      }
    }
    const onOther = (x: number, z: number, self: number, inset = -1): boolean => {
      const a0 = Math.floor(x / HG), b0 = Math.floor(z / HG);
      for (let a = a0 - 1; a <= a0 + 1; a++) for (let b = b0 - 1; b <= b0 + 1; b++) {
        const l = hs.get(hk(a, b)); if (!l) continue;
        for (let q = 0; q < l.length; q += 2) {
          if (l[q] === self) continue;
          const O = this.lines![l[q]], P = O.p, k = l[q + 1];
          const ex = P[k + 2] - P[k], ez = P[k + 3] - P[k + 1], e2 = ex * ex + ez * ez;
          const t = e2 > 0 ? Math.max(0, Math.min(1, ((x - P[k]) * ex + (z - P[k + 1]) * ez) / e2)) : 0;
          const dx = x - P[k] - ex * t, dz = z - P[k + 1] - ez * t, r = O.hw - inset;
          if (dx * dx + dz * dz < r * r) return true;
        }
      }
      return false;
    };
    for (const li of lis) {
      const L = this.lines![li], P = L.p, n = P.length / 2;
      // 沿線長度
      const S = new Float32Array(n); for (let k = 1; k < n; k++) S[k] = S[k - 1] + Math.hypot(P[k * 2] - P[k * 2 - 2], P[k * 2 + 1] - P[k * 2 - 1]);
      const len = S[n - 1];
      const yA = meshY(P[0], P[1]), yB = meshY(P[n * 2 - 2], P[n * 2 - 1]);
      if (!L.an) roadAnchors(L, this.lines!, (x, z) => roadSdfAt(x, z) < 0.5);      // 46.55：兩端接高架／隧道／別條路／畫在地形上的路的高度
      for (let k = 0; k < n - 1; k++) {
        const ax = P[k * 2], az = P[k * 2 + 1], bx = P[k * 2 + 2], bz = P[k * 2 + 3];
        if (!inC(ax, az)) continue;
        const sl = Math.hypot(bx - ax, bz - az); if (sl < 0.01) continue;
        const m = Math.max(1, Math.ceil(sl / STEP));
        const base = pos.length / 3;
        let pL: number[] | null = null, pR: number[] | null = null, sPrev = -1;
        for (let j = 0; j <= m; j++) {
          const t = j / m, x = ax + (bx - ax) * t, z = az + (bz - az) * t, s = S[k] + sl * t;
          // 切線：段落端點用前後段的平均方向（轉彎處不留縫）
          let dx = bx - ax, dz = bz - az;
          if (j === 0 && k > 0) { dx = dx / sl + (ax - P[k * 2 - 2]) / Math.max(0.01, S[k] - S[k - 1]); dz = dz / sl + (az - P[k * 2 - 1]) / Math.max(0.01, S[k] - S[k - 1]); }
          if (j === m && k < n - 2) { const s2 = Math.max(0.01, S[k + 2] - S[k + 1]); dx = dx / sl + (P[k * 2 + 4] - bx) / s2; dz = dz / sl + (P[k * 2 + 5] - bz) / s2; }
          const dl = Math.hypot(dx, dz) || 1; let nx = -dz / dl, nz = dx / dl, hwS = L.hw;
          // 46.55：和另一條路頭尾相接的端點：用接點共用的方向與取樣半寬（兩條路在接點的路面高一樣）
          const je = j === 0 && k === 0 ? 0 : j === m && k === n - 2 ? 1 : -1;
          if (je >= 0 && L.jn && L.jn[je * 2] === L.jn[je * 2]) { nx = L.jn[je * 2]; nz = L.jn[je * 2 + 1]; hwS = L.jw![je]; }
          const aoff = roadAnchorOff(L, s, len), acw = roadAnchorClampW(L, s, len);
          let jd = Math.min(L.j0 < 0 ? 1e4 : s - Math.max(0, L.j0), L.j1 < 0 ? 1e4 : len - s - Math.max(0, L.j1));
          if (!L.bridge && onOther(x, z, li)) jd = -8;      // 別條路的路面上：標線全關（邊線也關）
          for (const sd of [-1, 1]) {
            const vx = x + nx * L.hw * sd, vz = z + nz * L.hw * sd;
            // 這一側的路緣伸進別條路面 2 m 以上（斜接的岔路、匝道）：這一側的標線也關
            const jdv = jd > -8 && !L.bridge && onOther(x + nx * (L.hw - 1.8) * sd, z + nz * (L.hw - 1.8) * sd, li, 2) ? -8 : jd;
            const y = roadSideY(L, x, z, nx, nz, s, len, yA, yB, sd, hwS, aoff, acw);
            pos.push(vx - ox, y, vz - oz); nor.push(0, 1, 0); uv.push(L.hw * sd, s); inf.push(L.hw, jdv, L.one);
          }
          if (L.bridge || L.dz) {
            const nL = pos.length / 3 - 2, cL = [pos[nL * 3] + ox, pos[nL * 3 + 1], pos[nL * 3 + 2] + oz], cR = [pos[nL * 3 + 3] + ox, pos[nL * 3 + 4], pos[nL * 3 + 5] + oz];
            const yc = (cL[1] + cR[1]) * 0.5, gy = meshY(x, z);
            // 46.74：設計縱斷面的線：離地 5 m 以上畫成橋（大梁＋橋墩），以下路面比地面高 0.3 m 的那一側畫擋土牆到地面下 1 m（路堤）
            const brg = !L.dz || yc - gy > 5;
            if (pL && pR) {
              if (brg) {
                const dn = (v: number[]) => [v[0], v[1] - 1.6, v[2]];
                quad(dn(pL), dn(cL), cL, pL, -nx, 0, -nz);
                quad(dn(cR), dn(pR), pR, cR, nx, 0, nz);
                quad(dn(pL), dn(pR), dn(cR), dn(cL), 0, -1, 0);
              } else {
                const wb = (v: number[]) => { const g = meshY(v[0], v[2]); return [v[0], Math.min(g, v[1]) - 1, v[2], v[1] - g]; };
                const a = wb(pL), b = wb(cL), c = wb(pR), d = wb(cR);
                if (a[3] > 0.3 || b[3] > 0.3) quad(a, b, cL, pL, -nx, 0, -nz);
                if (c[3] > 0.3 || d[3] > 0.3) quad(d, c, pR, cR, nx, 0, nz);
              }
            }
            if (brg && sPrev >= 0 && Math.floor(sPrev / 40) !== Math.floor(s / 40) && s > 15 && len - s > 15 && yc - gy > 3) {
              const ul = Math.hypot(dx, dz) || 1;
              box(x, z, dx / ul, dz / ul, 1.1, Math.max(1.5, L.hw * 0.55), gy - 2, yc - 1.6);
            }
            pL = cL; pR = cR; sPrev = s;
          }
        }
        for (let j = 0; j < m; j++) { const a = base + j * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
    }
    if (!idx.length) return null;
    const grp = new THREE.Group(); grp.name = 'outerRoadChunk';
    if (bp.length) {
      const gb = new THREE.BufferGeometry();
      gb.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
      gb.setAttribute('normal', new THREE.Float32BufferAttribute(bn, 3));
      gb.computeBoundingSphere();
      const mb = new THREE.Mesh(gb, this.matB); mb.position.set(ox, 0, oz); mb.matrixAutoUpdate = false; mb.updateMatrix(); mb.name = 'outerBridge';
      grp.add(mb);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(inf, 3));
    g.setIndex(idx); g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.mat);
    mesh.position.set(ox, 0, oz); mesh.matrixAutoUpdate = false; mesh.updateMatrix(); mesh.name = 'outerRoad';
    grp.add(mesh);
    return grp;
  }
  update(cam: THREE.Vector3, budgetMs = 3) {
    if (!this.ready || !OUTER.ready) return;
    const t0 = performance.now();
    const ci = Math.floor((cam.x + OUTER_HALF) / CH), cj = Math.floor((cam.z + OUTER_HALF) / CH), r = Math.ceil(R_VIS / CH);
    const want: [number, number][] = [];
    for (let a = ci - r; a <= ci + r; a++) for (let b = cj - r; b <= cj + r; b++) {
      const key = a * 1000 + b; if (!this.chunks.has(key) || this.meshes.has(key)) continue;
      const dx = Math.max(0, Math.abs(cam.x - (-OUTER_HALF + (a + 0.5) * CH)) - CH / 2), dz = Math.max(0, Math.abs(cam.z - (-OUTER_HALF + (b + 0.5) * CH)) - CH / 2);
      const d = Math.hypot(dx, dz); if (d < R_VIS) want.push([key, d]);
    }
    want.sort((p, q) => p[1] - q[1]);
    for (const [key] of want) {
      const m = this.build(key); this.meshes.set(key, m);
      if (m) this.group.add(m);
      if (performance.now() - t0 > budgetMs) break;
    }
    for (const [key, m] of this.meshes) {
      const a = Math.floor(key / 1000), b = key % 1000;
      const dx = Math.max(0, Math.abs(cam.x - (-OUTER_HALF + (a + 0.5) * CH)) - CH / 2), dz = Math.max(0, Math.abs(cam.z - (-OUTER_HALF + (b + 0.5) * CH)) - CH / 2);
      if (Math.hypot(dx, dz) > R_DROP) { if (m) { this.group.remove(m); m.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); }); } this.meshes.delete(key); }
    }
  }
  prebuild(cam: THREE.Vector3) { perfRun('roads.prebuild.' + this.which, () => this.update(cam, 1e9)); }
}
