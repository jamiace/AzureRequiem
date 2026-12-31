// 第三關匯出：台64（觀音山隧道兩端各 5 公里實際距離）的高架線互相對齊。導演 12-30：「台64延伸出去5公里，要完整接好」
//   原本主線和匝道是一條一條各自算高度，並排合流的地方差 0.3～3 m，畫出來就是一層壓一層。這裡讓比較窄的那條在重疊的地方照比較寬的那條的高度，
//   離開之後 160 m 內慢慢回到自己的高度。往八里、往五股在北側洞口外的高低差也在這裡接上（guanyinPortals.ts 的 northDy）
import * as fs from 'fs';
import { MOVED, TRIM } from './portals';
import { D03_TUNNELS } from '../../../src/world/d03Tunnels';
import { setTerrainMap, terrainHeightSigned, visualHeight } from '../../../src/world/terrain';
/** 還沒為了橋面和路壓過的地形高（這時候畫面上的地面還沒建好，meshY 量不到） */
const raw0 = (x: number, z: number) => visualHeight(terrainHeightSigned(x, z));
import { UE_PORTALS, PORTALS, portalAt, portalLines } from '../../../src/world/guanyinPortals';
type L = { pts: Float32Array; kind: number; w: number; main: number; wall?: number; reach?: number; walls?: Uint8Array; a0?: number; land?: number[] };
const NEAR = 40, SAME = 3.6;
export function t64Path(): number[][] { return [0, 1].flatMap((d) => JSON.parse(fs.readFileSync(`tools/d03_roads/paths/_t64_path_dir${d}.json`, 'utf8')) as number[][]); }
export function corridor(m: number) { const s = new Set<string>(); for (const p of t64Path()) for (let a = -Math.ceil(m / 32); a <= Math.ceil(m / 32); a++) for (let b = -Math.ceil(m / 32); b <= Math.ceil(m / 32); b++) s.add(Math.floor(p[0] / 32 + a) + ',' + Math.floor(p[2] / 32 + b)); return (x: number, z: number) => s.has(Math.floor(x / 32) + ',' + Math.floor(z / 32)); }
/** 台64 兩個方向的縱斷面：原本的高度磨平小台階；兩個方向並排、路面重疊的地方抬到同一個高度（取高的那個，不會埋進地裡）；北側洞口外接新的洞口路面高 */
const SEP = 25.4, ENDS = [[660, 56832], [0, 56160]];      // ENDS：兩個方向的橋面從哪裡到哪裡（沿中心線幾 m）
interface Way { ox?: number[]; oz?: number[]; x: number[]; z: number[]; raw: number[]; y: number[]; s: number[] }
let WAYS: Way[] | null = null; const WG = new Map<string, [number, number][]>();
function ways(): Way[] {
  if (WAYS) return WAYS;
  const W = [0, 1].map((d) => { const P = JSON.parse(fs.readFileSync(`tools/d03_roads/paths/_t64_path_dir${d}.json`, 'utf8')) as number[][], w: Way = { x: [], z: [], raw: [], y: [], s: [] }; let s = 0; for (let i = 0; i + 1 < P.length; i++) { const l = Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][2] - P[i][2]), m = Math.max(1, Math.round(l / 6)); for (let k = 0; k < m; k++) { w.x.push(P[i][0] + (P[i + 1][0] - P[i][0]) * k / m); w.z.push(P[i][2] + (P[i + 1][2] - P[i][2]) * k / m); w.raw.push(P[i][1] + (P[i + 1][1] - P[i][1]) * k / m); w.s.push(s + l * k / m); } s += l; } return w; });
  const blur = (w: Way, v: number[], R: number) => v.map((_, i) => { let a = 0, b = 0; for (let k = i; k >= 0 && w.s[i] - w.s[k] <= R; k--) { const g = 1 - (w.s[i] - w.s[k]) / R; a += v[k] * g; b += g; } for (let k = i + 1; k < v.length && w.s[k] - w.s[i] <= R; k++) { const g = 1 - (w.s[k] - w.s[i]) / R; a += v[k] * g; b += g; } return a / b; });
  const find = (w: Way, x: number, z: number) => { let b = 1e9, k = 0; for (let i = 0; i < w.x.length; i++) { const d = (w.x[i] - x) ** 2 + (w.z[i] - z) ** 2; if (d < b) { b = d; k = i; } } return [Math.sqrt(b), k]; };
  // 兩個方向的中心線只隔 10～25 m，橋面各寬 25 m，原本會互相壓住、標線和護欄一段一段換邊：往兩側推開到剛好並排（每邊最多推 7.6 m，兩個端點 150 m 內不推，接回平面道路）
  const sh = W.map((w, d) => { const o = W[1 - d], n = w.x.length, end = w.s[n - 1]; let v = w.x.map((x, i) => { const [q] = find(o, x, w.z[i]); return q < SEP ? (SEP - q) / 2 : 0; }); v = v.map((_, i) => { let m = 0; for (let k = i; k >= 0 && w.s[i] - w.s[k] < 50; k--) m = Math.max(m, v[k]); for (let k = i; k < n && w.s[k] - w.s[i] < 50; k++) m = Math.max(m, v[k]); return m; });
    return blur(w, v, 50).map((q, i) => { const t = Math.max(0, Math.min(1, (Math.min(w.s[i] - ENDS[d][0], ENDS[d][1] - w.s[i])) / 150)); const [e, k] = find(o, w.x[i], w.z[i]); const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2), dx = w.x[b] - w.x[a], dz = w.z[b] - w.z[a], L = Math.hypot(dx, dz) || 1, sg = dx * (o.z[k] - w.z[i]) - dz * (o.x[k] - w.x[i]) > 0 ? -1 : 1; void end; void e; const g = q * t * t * (3 - 2 * t) * sg; return [-dz / L * g, dx / L * g]; }); });
  W.forEach((w, d) => { w.ox = w.x.slice(); w.oz = w.z.slice(); w.x = w.x.map((x, i) => x + sh[d][i][0]); w.z = w.z.map((z, i) => z + sh[d][i][1]); });
  const base = W.map((w) => { const v = blur(w, w.raw, 24).map((q, i) => Math.max(q, w.raw[i] - 0.06)), up = w.x.map((x, i) => { const e = raw0(x, w.z[i]) + 0.7 - v[i]; return e > 0 && e < 1.5 ? e : 0; }), m = up.map((_, i) => { let q = 0; for (let k = Math.max(0, i - 6); k <= Math.min(up.length - 1, i + 6); k++) q = Math.max(q, up[k]); return q; }), g = blur(w, m, 36); return v.map((q, i) => q + g[i]); });
  const cur = base.map((v) => v.slice()); for (let it = 0; it < 4; it++) W.forEach((w, d) => {
    const o = W[1 - d], up = w.x.map((x, i) => { const [q, k] = find(o, x, w.z[i]); const dy = cur[1 - d][k] - cur[d][i]; return q < 25 && Math.abs(dy) < 9 ? Math.max(0, dy) : 0; });
    let m = up.slice(); for (let i = 0; i < m.length; i++) for (let k = i; k < m.length && w.s[k] - w.s[i] < 100; k++) m[i] = Math.max(m[i], up[k]); const m2 = m.slice(); for (let i = 0; i < m.length; i++) for (let k = i; k >= 0 && w.s[i] - w.s[k] < 100; k--) m2[i] = Math.max(m2[i], m[k]); m = blur(w, blur(w, m2, 100), 100);
    cur[d] = cur[d].map((v, i) => v + m[i]);
  });
  W.forEach((w, d) => {
    const end = w.s[w.s.length - 1]; w.y = cur[d].map((v, i) => { const t = Math.min(1, Math.min(w.s[i], end - w.s[i]) / 120), k = t * t * (3 - 2 * t); return w.raw[i] + (v - w.raw[i]) * k; });      // 兩個端點接回原本的平面道路
    const P = PORTALS.find((p) => p.bi === d && p.north)!, l = portalLines()[PORTALS.indexOf(P)], [, k0] = find(w, l.x[0], l.z[0]), len = d ? 1300 : 1500, d0 = l.y[0] - w.y[k0], g0 = d ? 0.035 : -0.05, sg = d ? 1 : -1, near = find(w, l.x[5], l.z[5])[1] > k0 ? -1 : 1; void sg;
    for (let i = 0; i < w.y.length; i++) { const t = (w.s[i] - w.s[k0]) * near / len; if (t >= 0 && t < 1) w.y[i] += d0 * (2 * t * t * t - 3 * t * t + 1) + g0 * 0.6 * len * (t * t * t - 2 * t * t + t); }
    // 南側洞口：150 m 內接到洞口的路面高
    const Q = PORTALS.find((q) => q.bi === d && !q.north)!, lq = portalLines()[PORTALS.indexOf(Q)], [, k1] = find(w, lq.x[0], lq.z[0]), dq = lq.y[0] - w.y[k1], out = find(w, lq.x[5], lq.z[5])[1] > k1 ? -1 : 1;
    for (let i = 0; i < w.y.length; i++) { const t = 1 - (w.s[i] - w.s[k1]) * out / 150; if (t > 0 && t <= 1) w.y[i] += dq * t * t * (3 - 2 * t); }
  });
  WAYS = W; W.forEach((w, d) => w.x.forEach((x, i) => { const c = Math.floor(x / 32) + ',' + Math.floor(w.z[i] / 32); (WG.get(c) || WG.set(c, []).get(c)!).push([d, i]); })); return W;
}
/** 這一點旁邊的主線：[離中心線多遠, 主線路面高]（高差 12 m 以上的不算） */
function wayAt(x: number, z: number, y: number): [number, number] | null {
  const W = ways(); let b = 30, r: [number, number] | null = null; const a = Math.floor(x / 32), c = Math.floor(z / 32);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [d, k] of WG.get((a + i) + ',' + (c + j)) || []) { const w = W[d], q = Math.hypot(w.x[k] - x, w.z[k] - z); if (q < b && Math.abs(w.y[k] - y) < 12) { b = q; r = [q, w.y[k]]; } }
  return r;
}
/** 街道資料裡那份台64（中心線 24 m 內、和主線差不到 2.5 m 高）：主線自己有橋面，不要再畫一份從旁邊露出來 */
export function onMain(x: number, y: number, z: number): boolean {
  const W = ways(), a = Math.floor(x / 32), c = Math.floor(z / 32);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [d, k] of WG.get((a + i) + ',' + (c + j)) || []) { const w = W[d]; if (w.s[k] < ENDS[d][0] + 30 || w.s[k] > ENDS[d][1] - 30) continue; if (Math.hypot(w.x[k] - x, w.z[k] - z) < 24 && Math.abs(w.y[k] - y) < 5) return true; }
  return false;
}
/** 整條貼著主線走、又和橋面一樣高或更高的小路：街道資料裡那份台64 的邊，留著會疊在橋上【提案】 */
export function alongMain(p: Float32Array): boolean {
  let n = 0, on = 0; for (let k = 0; k + 3 < p.length; k += 2) { const L = Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]), m = Math.max(1, Math.round(L / 10)); for (let i = 0; i < m; i++) { const x = p[k] + (p[k + 2] - p[k]) * i / m, z = p[k + 1] + (p[k + 3] - p[k + 1]) * i / m; n++; const g = raw0(x, z), W = ways(), a = Math.floor(x / 32), c = Math.floor(z / 32); let hit = false; for (let q = -1; q <= 1; q++) for (let r = -1; r <= 1; r++) for (const [d, j] of WG.get((a + q) + ',' + (c + r)) || []) if (Math.hypot(W[d].x[j] - x, W[d].z[j] - z) < 28 && g > W[d].y[j] - 3 && W[d].s[j] > ENDS[d][0] && W[d].s[j] < ENDS[d][1]) hit = true; if (hit) on++; } }
  return n > 8 && on > 0.75 * n;
}
/** 主線上（離中心線 14 m 內、和原本的路面高差不多）的一點要加多少高 */
export function mainDy(x: number, z: number, y: number, tol: number, R = 14): number | null {
  const W = ways(); let b = 1e9, r: number | null = null; const a = Math.floor(x / 32), c = Math.floor(z / 32);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [d, k] of WG.get((a + i) + ',' + (c + j)) || []) { const w = W[d], q = Math.hypot(w.x[k] - x, w.z[k] - z), e = Math.abs(w.raw[k] - y); if (q > R || e > tol) continue; const v = q + e * 3; if (v < b) { b = v; const n = Math.min(w.x.length - 1, k + 1), p = Math.max(0, k - 1), dx = w.x[n] - w.x[p], dz = w.z[n] - w.z[p], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - w.x[p]) * dx + (z - w.z[p]) * dz) / L2)), f = (v2: number[]) => t < 0.5 ? v2[p] + (v2[k] - v2[p]) * t * 2 : v2[k] + (v2[n] - v2[k]) * (t * 2 - 1); r = tol > 2 ? f(w.y) - y : f(w.y) - f(w.raw); } }
  return r;
}
/** 主線以外的匝道：和地面上的主線重疊時墊在下面 6 公分，路面照樣要畫 */
const RAMP = new Set<unknown>();
/** 匝道落到平面路的端點 [x, z, 路面高] */
export const LAND: number[][] = [];
/** 高架路面這一點的柏油要多像街道（0～1）：匝道落地的 16 m 內 1，到 90 m 淡成 0 */
export function landTint(x: number, y: number, z: number): number { let t = 0; for (const q of LAND) { const d = Math.hypot(x - q[0], z - q[1]); if (d > 90 || Math.abs(y - q[2]) > 1.2 + d * 0.09) continue; const v = 1 - Math.max(0, Math.min(1, (d - 16) / 74)); t = Math.max(t, v * v * (3 - 2 * v)); } return t; }
let done = false;
export function levelT64(lines: L[]): string {
  if (done) return ''; done = true; setTerrainMap('D03');
  UE_PORTALS.main = (x, z, y) => { const q = wayAt(x, z, y); return !!q && q[0] < 11.5 && Math.abs(q[1] - y) < 1.5; };
  const said: string[] = [];
  const inC = corridor(NEAR), L0 = lines.filter((l) => l.main < 2 && l.kind !== 1 && (() => { for (let k = 0; k < l.pts.length; k += 4) if (inC(l.pts[k], l.pts[k + 1])) return true; return false; })());
  // 加點：走廊裡每 8 m 一點
  for (const l of L0) { const o: number[] = [], P = l.pts; for (let k = 0; k + 7 < P.length; k += 4) { const d = Math.hypot(P[k + 4] - P[k], P[k + 5] - P[k + 1]), m = inC(P[k], P[k + 1]) || inC(P[k + 4], P[k + 5]) ? Math.max(1, Math.ceil(d / 8)) : 1; for (let i = 0; i < m; i++) for (let c = 0; c < 4; c++) o.push(P[k + c] + (P[k + 4 + c] - P[k + c]) * i / m); } for (let c = 4; c > 0; c--) o.push(P[P.length - c]); l.pts = Float32Array.from(o); }
  // 哪些是台64 主線（兩個方向的真實中心線 14 m 內佔七成以上）；不是主線、又疊在主線上方的匝道往外推到不重疊
  const T64 = [0, 1].map((d) => JSON.parse(fs.readFileSync(`tools/d03_roads/paths/_t64_path_dir${d}.json`, 'utf8')) as number[][]), pg = new Map<string, number[][]>();
  for (const T of T64) for (let i = 0; i + 1 < T.length; i++) { const c = Math.floor(T[i][0] / 64) + ',' + Math.floor(T[i][2] / 64); (pg.get(c) || pg.set(c, []).get(c)!).push([T[i][0], T[i][2], T[i][1], T[i + 1][0], T[i + 1][2], T[i + 1][1]]); }
  const near = (x: number, z: number) => { let b = [1e9, 0, 0, 0]; for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) for (const q of pg.get((Math.floor(x / 64) + a) + ',' + (Math.floor(z / 64) + c)) || []) { const dx = q[3] - q[0], dz = q[4] - q[1], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - q[0]) * dx + (z - q[1]) * dz) / L2)), ex = x - q[0] - dx * t, ez = z - q[1] - dz * t, d = Math.hypot(ex, ez); if (d < b[0]) b = [d, q[2] + (q[5] - q[2]) * t, ex / (d || 1), ez / (d || 1)]; } return b; };
  const isMain = L0.map((l) => { let n = 0, m = 0; for (let k = 0; k < l.pts.length; k += 4) { n++; if (near(l.pts[k], l.pts[k + 1])[0] < 14) m++; } return m / n > 0.7; }); 
  L0.forEach((l, a) => { if (isMain[a] || l.w > 26) return; const P = l.pts, n = P.length / 4, O = new Float64Array(n), ux = new Float64Array(n), uz = new Float64Array(n); let any = 0;
    for (let k = 0; k < n; k++) { const q = near(P[k * 4], P[k * 4 + 1]), dy = Math.abs(P[k * 4 + 2] - q[1]), i = Math.min(n - 2, k) * 4, dx = P[i + 4] - P[i], dz = P[i + 5] - P[i + 1], L = Math.hypot(dx, dz) || 1, along = Math.abs((dx * q[2] + dz * q[3]) / L); ux[k] = -dz / L; uz[k] = dx / L; if (ux[k] * q[2] + uz[k] * q[3] < 0) { ux[k] *= -1; uz[k] *= -1; } if (dy > 2.5 && dy < 9 && q[0] < 25 && q[0] > 3 && along < 0.4) { O[k] = 25.5 - q[0]; any++; } }
    if (any < 3) return; for (let i = 0; i < 60; i++) { const Q = O.slice(); for (let k = 1; k + 1 < n; k++) O[k] = Math.max((Q[k - 1] + 2 * Q[k] + Q[k + 1]) / 4, i < 40 ? Q[k] * 0.995 : 0); } O[0] = O[n - 1] = 0; for (let i = 0; i < 12; i++) for (let k = 1; k + 1 < n; k++) O[k] = (O[k - 1] + 2 * O[k] + O[k + 1]) / 4;
    for (let k = 1; k < n; k++) if (ux[k] * ux[k - 1] + uz[k] * uz[k - 1] < 0) { ux[k] *= -1; uz[k] *= -1; } let sg = 0; for (let k = 0; k < n; k++) if (O[k] > 8) { const q = near(P[k * 4], P[k * 4 + 1]); sg += ux[k] * q[2] + uz[k] * q[3]; } const g = sg < 0 ? -1 : 1;
    for (let k = 0; k < n; k++) { P[k * 4] += ux[k] * O[k] * g; P[k * 4 + 1] += uz[k] * O[k] * g; } said.push(`第 ${lines.indexOf(l)} 條匝道往外推最多 ${Math.max(...O).toFixed(0)} m`); });
  // 全部一起解：不離原本的高度太遠、縱向平順、重疊的地方一樣高（最小平方，共軛梯度）
  // 主線照新的縱斷面，後面匝道去配合它
  L0.forEach((l, a) => { if (isMain[a]) for (let k = 0; k < l.pts.length; k += 4) { const v = mainDy(l.pts[k], l.pts[k + 1], l.pts[k + 2], 6, 20); if (v !== null) l.pts[k + 2] = Math.max(l.pts[k + 2] + v, l.pts[k + 3] + 0.1); } });
  // 匝道還蓋在主線上面的地方：差 3 m 以內的貼到主線的高度（併進主線）；差 3～11.4 m 的抬到 11.8 m（扣掉橋身，底下還有 9 m）（飛機過得去），前後 140 m 內接回原本的高度
  L0.forEach((l, a) => { if (!isMain[a]) RAMP.add(l); });
  const PIN = new Map<(typeof L0)[0], Uint8Array>();
  L0.forEach((l, a) => { if (isMain[a]) return; const P = l.pts, n = P.length / 4, D = new Float64Array(n), fix = new Uint8Array(n); let any = 0;
    for (let k = 0; k < n; k++) { const q = wayAt(P[k * 4], P[k * 4 + 1], P[k * 4 + 2]); if (!q || q[0] > (l.w + 25) / 2 - 1) continue; const e = P[k * 4 + 2] - q[1]; if (e < -2.6 || e >= 11.4) continue; D[k] = e; fix[k] = 1; any++; }
    for (let k = 0; k < n; k++) if (fix[k]) { let j = k, lo = 1e9; while (j < n && fix[j]) lo = Math.min(lo, D[j++]); for (let i = k; i < j; i++) D[i] = lo < 3 ? -D[i] - 0.06 : 11.8 - D[i]; k = j; }
    if (!any) return; const T = Float64Array.from(D), B = new Float64Array(n).fill(1e9), S = [0]; for (let k = 1; k < n; k++) S.push(S[k - 1] + Math.hypot(P[k * 4] - P[k * 4 - 4], P[k * 4 + 1] - P[k * 4 - 3]));
    for (const dir of [1, -1]) { let last = -1; for (let i = 0; i < n; i++) { const k = dir > 0 ? i : n - 1 - i; if (fix[k]) last = k; else if (last >= 0) { const d = Math.abs(S[k] - S[last]); if (d < 140 && d < B[k]) { B[k] = d; const t = d / 140; T[k] = D[last] * (1 - t * t * (3 - 2 * t)); } } } }
    for (let i = 0; i < 6; i++) { const Q = T.slice(); for (let k = 1; k + 1 < n; k++) if (!fix[k] || Math.abs(Q[k - 1] - Q[k + 1]) > 0.8) T[k] = (Q[k - 1] + 2 * Q[k] + Q[k + 1]) / 4; }
    for (let k = 0; k < n; k++) P[k * 4 + 2] += T[k]; PIN.set(l, fix); });
  const st: number[] = []; let N = 0; for (const l of L0) { st.push(N); N += l.pts.length / 4; }
  const y0 = new Float64Array(N), X = new Float64Array(N), Z = new Float64Array(N), DX = new Float64Array(N), DZ = new Float64Array(N), own = new Int32Array(N), wf = new Float64Array(N).fill(0.012), eq: [number, number, number, number, number][] = [], tie = new Uint8Array(N);
  L0.forEach((l, a) => { const P = l.pts, n = P.length / 4; for (let k = 0; k < n; k++) { const i = st[a] + k, p = Math.max(0, k - 1) * 4, q = Math.min(n - 1, k + 1) * 4, dx = P[q] - P[p], dz = P[q + 1] - P[p + 1], L = Math.hypot(dx, dz) || 1; X[i] = P[k * 4]; Z[i] = P[k * 4 + 1]; y0[i] = P[k * 4 + 2]; DX[i] = dx / L; DZ[i] = dz / L; own[i] = a; } });
  const grid = new Map<string, number[]>(); for (let i = 0; i < N; i++) { if (i + 1 >= N || own[i + 1] !== own[i]) continue; const c = Math.floor((X[i] + X[i + 1]) / 128) + ',' + Math.floor((Z[i] + Z[i + 1]) / 128); (grid.get(c) || grid.set(c, []).get(c)!).push(i); }
  for (let i = 0; i < N; i++) { const best = new Map<number, [number, number, number]>(), cx = Math.floor(X[i] / 64), cz = Math.floor(Z[i] / 64);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const k of grid.get((cx + a) + ',' + (cz + b)) || []) { if (own[k] === own[i]) continue; const dx = X[k + 1] - X[k], dz = Z[k + 1] - Z[k], t = Math.max(0, Math.min(1, ((X[i] - X[k]) * dx + (Z[i] - Z[k]) * dz) / (dx * dx + dz * dz || 1))), d = Math.hypot(X[i] - X[k] - dx * t, Z[i] - Z[k] - dz * t); if (d > 60) continue; const o = best.get(own[k]); if (!o || d < o[0]) best.set(own[k], [d, k, t]); }
    for (const [m, [d, k, t]] of best) { const y = y0[k] + (y0[k + 1] - y0[k]) * t, cos = Math.abs(DX[i] * DX[k] + DZ[i] * DZ[k]); if (Math.abs(y - y0[i]) > (d < L0[m].w / 2 ? SAME : 2) || (isMain[own[i]] && isMain[m]) || d > (L0[own[i]].w + L0[m].w) / 2 - 0.5 || (cos < 0.86 && d > 2)) continue; eq.push([i, k, t, d < 2 ? 6 : 2, 0]); tie[i] = 1; } }
  L0.forEach((l, a) => { const n = l.pts.length / 4; for (const k of [st[a], st[a] + n - 1]) if (!tie[k]) wf[k] = 5; if (isMain[a]) for (let k = 0; k < n; k++) wf[st[a] + k] = 200; const pin = PIN.get(l); if (pin) for (let k = 0; k < n; k++) if (pin[k]) wf[st[a] + k] = 60; for (let k = 0; k < n; k++) if (!inC(l.pts[k * 4], l.pts[k * 4 + 1])) wf[st[a] + k] = 5; });
  const S1 = new Float64Array(N); for (let i = 1; i < N; i++) S1[i] = own[i] === own[i - 1] ? Math.max(0.5, Math.hypot(X[i] - X[i - 1], Z[i] - Z[i - 1])) : 0;
  const mul = (v: Float64Array) => { const r = new Float64Array(N); for (let i = 0; i < N; i++) r[i] = wf[i] * v[i]; for (let i = 1; i + 1 < N; i++) if (S1[i] && S1[i + 1]) { const a = 1 / S1[i], b = 1 / S1[i + 1], c = 250 * (v[i - 1] * a - v[i] * (a + b) + v[i + 1] * b); r[i - 1] += c * a; r[i] -= c * (a + b); r[i + 1] += c * b; } for (const [i, k, t, w] of eq) { const e = w * (v[i] - v[k] * (1 - t) - v[k + 1] * t); r[i] += e; r[k] -= e * (1 - t); r[k + 1] -= e * t; } return r; };
  // 解「要加多少」：目標是原本的高度加上重疊處的高差，平順只要求加的量平順（原本縱斷面的坡度照舊）
  const rhs = new Float64Array(N); for (const [i, k, t, w] of eq) { const e = -w * (y0[i] - y0[k] * (1 - t) - y0[k + 1] * t); rhs[i] += e; rhs[k] -= e * (1 - t); rhs[k + 1] -= e * t; }
  const x = new Float64Array(N); let r = rhs.slice(), p = r.slice(), rr = r.reduce((a, v) => a + v * v, 0); const r0 = rr; let it = 0; for (; it < 6000 && rr > r0 * 1e-12; it++) { const A = mul(p); let pa = 0; for (let i = 0; i < N; i++) pa += p[i] * A[i]; const al = rr / pa; let n2 = 0; for (let i = 0; i < N; i++) { x[i] += al * p[i]; r[i] -= al * A[i]; n2 += r[i] * r[i]; } const be = n2 / rr; rr = n2; for (let i = 0; i < N; i++) p[i] = r[i] + be * p[i]; }
  let big = 0, moved = 0, left = 0, over = 0; for (let i = 0; i < N; i++) { big = Math.max(big, Math.abs(x[i])); if (Math.abs(x[i]) > 0.02) moved++; } for (const [i, k, t] of eq) { const e = Math.abs(y0[i] + x[i] - (y0[k] + x[k]) * (1 - t) - (y0[k + 1] + x[k + 1]) * t); left = Math.max(left, e); if (e > 0.1) over++; }
  L0.forEach((l, a) => { for (let k = 0; k < l.pts.length / 4; k++) l.pts[k * 4 + 2] += x[st[a] + k]; }); said.push(`重疊 ${eq.length} 處，還差 0.1 m 以上的 ${over} 處、最多 ${left.toFixed(2)} m，解 ${it} 次`);
  said.push(joinT64(lines, L0.filter((_, a) => isMain[a])));
  return `台64：${L0.length} 條線，${moved} 點調過高度，最多 ${big.toFixed(2)} m；` + said.join('、');
}
/** 地面上多畫的那份台64（主線現在自己有橋面）：roads.py 沿著這幾條線擦 */
export const T64_ERASE: { p: number[]; r: number; t64?: number; all?: number }[] = [];
/** 台64 主線：原本切成二十幾段，中間三段落到地面（最長 890 m）；換成每個方向、隧道南北各一條連續的線。離地 5 m 內做擋土牆，再高做橋墩 */
function joinT64(lines: L[], main: L[]): string {
  const W = ways(), said: string[] = [], PL = portalLines();
  W.forEach((w, d) => {
    const at = (x: number, z: number) => { let b = 1e9, k = 0; for (let i = 0; i < w.x.length; i++) { const q = Math.min((w.x[i] - x) ** 2 + (w.z[i] - z) ** 2, (w.ox![i] - x) ** 2 + (w.oz![i] - z) ** 2); if (q < b) { b = q; k = i; } } return [Math.sqrt(b), k]; };
    const T = D03_TUNNELS[d].pts, h = Math.floor(T.length / 6) * 3, mid = w.s[at(T[h], T[h + 1])[1]];      // 隧道中段：南北各接各的
    const span: { a: number; b: number; pa: number[]; pb: number[] }[] = [];
    for (const l of main) { const n = l.pts.length / 4, K: number[] = []; let far = 0, tail = n; for (let k = 0; k < n; k++) { const [q, i] = at(l.pts[k * 4], l.pts[k * 4 + 1]); K.push(i); if (q > 4 && tail === n) tail = k; if (q > 4) far++; }
      if (tail < n && !(tail > 40 && far === n - tail && far < 12)) continue;      // 匝道：不是這個方向的主線
      const P = Array.from(l.pts), a = K[0], b = K[tail - 1]; if (a > b) throw new Error('方向相反'); span.push({ a, b, pa: P.slice(0, 4), pb: P.slice(tail * 4 - 4, tail * 4) });
      if (tail < n) l.pts = Float32Array.from(P.slice(tail * 4 - 4)); else lines.splice(lines.indexOf(l), 1); }
    const side = [span.filter((q) => w.s[q.b] < mid), span.filter((q) => w.s[q.b] >= mid)];
    for (const S of side) { if (!S.length) continue; S.sort((p, q) => p.a - q.a); const A = S[0], B = S.reduce((p, q) => q.b > p.b ? q : p), Q: number[][] = [];
      for (let i = A.a; i <= B.b; i += 1) { if (i !== A.a && i !== B.b && (i - A.a) % 2) continue; let y = w.y[i]; for (const l of PL) if (l.p.bi === d) { const q = portalAt(l, w.x[i], w.z[i]); if (q && Math.abs(q[1]) < 8 && q[0] > 0) y = q[2]; } Q.push([w.x[i], w.z[i], y, Math.min(raw0(w.x[i], w.z[i]), y - 0.7)]); }
      Q[0] = [A.pa[0], A.pa[1], A.pa[2], Math.min(A.pa[3], A.pa[2] - 0.7)]; Q[Q.length - 1] = [B.pb[0], B.pb[1], B.pb[2], Math.min(B.pb[3], B.pb[2] - 0.7)];
      // 兩端的第一點對到原本的路，後面的點是推開過的中心線，差幾公尺就是一個折角：120 m 內慢慢接過去（洞口那一端下面另外接）
      for (const [e, i] of [[0, A.a], [Q.length - 1, B.b]]) { const dx = Q[e][0] - w.x[i], dz = Q[e][1] - w.z[i], dy = Q[e][2] - w.y[i], O = Q.map((q) => [q[0], q[1]]), st = e ? -1 : 1; if (Math.hypot(dx, dz) > 8 || Math.abs(dy) > 3 || PL.some((l) => l.p.bi === d && Math.hypot(Q[e][0] - l.x[0], Q[e][1] - l.z[0]) < 2)) continue; let c = 0; for (let k = e + st; k > 0 && k + 1 < Q.length; k += st) { c += Math.hypot(O[k][0] - O[k - st][0], O[k][1] - O[k - st][1]); if (c >= 120) break; const v = c / 120, h = 1 - v * v * (3 - 2 * v); Q[k][0] += dx * h; Q[k][1] += dz * h; Q[k][2] += dy * h; Q[k][3] = Math.min(Q[k][3], Q[k][2] - 0.7); } said.push(`端點折角 ${Math.hypot(dx, dz).toFixed(2)} m 用 120 m 接順`); }
      // 接洞口那一端：最後一小段照洞口引道的方向，兩邊路面的邊才對得齊；標線、燈光的起點也對到洞口那段
      const gate = PL.find((l) => l.p.bi === d && [Q[0], Q[Q.length - 1]].some((q) => Math.hypot(q[0] - l.x[0], q[1] - l.z[0]) < 2)), last = !!gate && Math.hypot(Q[0][0] - gate.x[0], Q[0][1] - gate.z[0]) > 2;
      if (gate) { const e = last ? Q.length - 1 : 0, f = last ? e - 1 : 1, L = Math.hypot(gate.x[1] - gate.x[0], gate.z[1] - gate.z[0]), D = Math.hypot(Q[f][0] - Q[e][0], Q[f][1] - Q[e][1]), X = Q[e][0] - (gate.x[1] - gate.x[0]) / L * D, Z = Q[e][1] - (gate.z[1] - gate.z[0]) / L * D, off = Math.hypot(X - Q[f][0], Z - Q[f][1]); if (off < 2) { const ux = (X - Q[e][0]) / D, uz = (Z - Q[e][1]) / D, O = Q.map((q) => q.slice()); let c = 0; for (let k = f, j = e; k >= 0 && k < Q.length; j = k, k += f - e) { c += Math.hypot(O[k][0] - O[j][0], O[k][1] - O[j][1]); if (c >= 70) break; const v = c / 70, w = 1 - v * v * (3 - 2 * v); Q[k][0] += (O[e][0] + ux * c - O[k][0]) * w; Q[k][1] += (O[e][1] + uz * c - O[k][1]) * w; } }      // 70 m 內慢慢轉回來，只轉一個點白線會有折角
      said.push(`洞口接點方向差 ${off.toFixed(2)} m（最大折角 ${(() => { let m = 0; for (let i = 1; i + 1 < Q.length; i++) { const k = last ? Q.length - 1 - i : i; if (i > 12) break; const a = Math.atan2(Q[k][1] - Q[k - 1][1], Q[k][0] - Q[k - 1][0]), b = Math.atan2(Q[k + 1][1] - Q[k][1], Q[k + 1][0] - Q[k][0]); m = Math.max(m, Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)))); } return (m * 180 / Math.PI).toFixed(1); })()} 度）、高差 ${(Q[e][2] - gate.y[0]).toFixed(2)} m`); } else said.push('這一段沒有接洞口！');
      if (gate) { const e = last ? Q.length - 1 : 0, dy = gate.y[0] - Q[e][2]; let c = 0; for (let i = 0; i < Q.length && c < 150; i++) { const k = last ? e - i : i; if (i) c += Math.hypot(Q[k][0] - Q[last ? k + 1 : k - 1][0], Q[k][1] - Q[last ? k + 1 : k - 1][1]); const t = Math.max(0, 1 - c / 150); Q[k][2] += dy * t * t * (3 - 2 * t); Q[k][3] = Math.min(Q[k][3], Q[k][2] - 0.7); } }      // 高度在 150 m 內接到洞口的路面
      { const c0 = !gate || last ? 1 : 13, c1 = Q.length - (gate && last ? 14 : 2); for (let it = 0; it < 12; it++) { const o = Q.map((q) => q[2]); for (let k = c0; k <= c1; k++) Q[k][2] = (o[k - 1] + 2 * o[k] + o[k + 1]) / 4; } for (const q of Q) q[3] = Math.min(q[3], q[2] - 0.7); }      // 坡度轉折磨圓
      if (gate) { let c = 0; for (let i = 0; i + 1 < Q.length && c < 70; i++) { const k = last ? Q.length - 1 - i : i, m = last ? k - 1 : k + 1, d = Math.hypot(Q[m][0] - Q[k][0], Q[m][1] - Q[k][1]), n = Math.ceil(d); for (let j = 0; j < n; j++) TRIM.push([0, 1, 2].map((v) => Q[k][v] + (Q[m][v] - Q[k][v]) * j / n)); c += d; } }
      let len = 0; for (let k = 1; k < Q.length; k++) len += Math.hypot(Q[k][0] - Q[k - 1][0], Q[k][1] - Q[k - 1][1]);
      const low = Q.map((q) => q[2] - q[3] < 5 ? 1 : 0), run = (v: number, n: number) => { for (let i = 0; i < low.length;) { let j = i; while (j < low.length && low[j] === low[i]) j++; if (low[i] === v && j - i < n && i && j < low.length) low.fill(1 - v, i, j); i = j; } }; run(1, 5); run(0, 5);
      lines.unshift({ pts: Float32Array.from(Q.flat()), kind: 2, w: 25, main: 0, wall: 0, walls: Uint8Array.from(low), a0: last ? 64 * Math.ceil(len / 64) - len : 0, reach: 45 });      // 排最前面：和匝道一樣寬、疊在一起時主線在上
      said.push(`${d ? '往八里' : '往五股'} ${w.s[A.a].toFixed(0)}～${w.s[B.b].toFixed(0)} m：${S.length} 段併成一條（${(len / 1000).toFixed(1)} km，擋土牆佔 ${(100 * low.filter(Boolean).length / low.length).toFixed(0)}%）`); }
  });
  // 五股端的匝道原本接到地面上多畫的那條台64，主線在它上面十幾公尺；那條擦掉之後匝道會斷在草地上：沿著主線旁邊爬上來，最後併進主線（坡度 7% 以內）【提案】
  const S = lines.filter((l) => l.walls && l.pts[0] > 2000), ends: number[][] = []; for (const l of lines) if (l.kind !== 1) for (const k of [0, l.pts.length - 4]) ends.push([l.pts[k], l.pts[k + 1]]);
  for (const l of lines) { if (!RAMP.has(l)) continue; for (const last of [false, true]) {
    const P = l.pts, n = P.length / 4, e = last ? n - 1 : 0, x = P[e * 4], z = P[e * 4 + 1], y = P[e * 4 + 2]; if (x < 2600 || x > 6000 || z < 14600 || z > 16200 || ends.filter((q) => Math.hypot(q[0] - x, q[1] - z) < 6).length > 1) continue;
    let b = 1e9, m = S[0], k = 0; for (const q of S) for (let i = 0; i < q.pts.length / 4; i++) { const d = Math.hypot(q.pts[i * 4] - x, q.pts[i * 4 + 1] - z); if (d < b) { b = d; m = q; k = i; } }
    const M = m.pts, dy = M[k * 4 + 2] - y; if (b < 14 || b > 45 || dy < -0.5 || dy > 40) continue;
    const f = last ? n - 2 : 1, ox = x - P[f * 4], oz = z - P[f * 4 + 1], T = (i: number) => { const a = Math.max(0, i - 1) * 4, c = Math.min(M.length / 4 - 1, i + 1) * 4, dx = M[c] - M[a], dz = M[c + 1] - M[a + 1], L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L]; }, t0 = T(k), dir = ox * t0[0] + oz * t0[1] > 0 ? 1 : -1, off0 = -(x - M[k * 4]) * t0[1] + (z - M[k * 4 + 1]) * t0[0], sg = Math.sign(off0);
    // 沿主線走多遠才爬得上去
    const D: number[] = [0], K: number[] = [k]; let need = -1; for (let i = k + dir; i >= 0 && i < M.length / 4; i += dir) { D.push(D[D.length - 1] + Math.hypot(M[i * 4] - M[(i - dir) * 4], M[i * 4 + 1] - M[(i - dir) * 4 + 1])); K.push(i); if (need < 0 && Math.abs(M[i * 4 + 2] - y) / Math.max(1, D[D.length - 1] - 20) < 0.062) need = D[D.length - 1]; if (need >= 0 && D[D.length - 1] > need + 270) break; }
    if (need < 0) { said.push(`匝道 (${x.toFixed(0)}, ${z.toFixed(0)}) 爬不上主線`); continue; } if (Math.abs(dy) < 0.5) need = 0;
    const s3 = (v: number) => { v = Math.max(0, Math.min(1, v)); return v * v * (3 - 2 * v); }, add: number[][] = [], yE = M[K[K.length - 1] * 4 + 2]; void yE; let hy = 0;
    for (let i = 1; i < K.length; i++) { const t = T(K[i]), u = D[i], c = K[i] * 4, o = sg * (Math.abs(off0) + (Math.max(27, Math.abs(off0)) - Math.abs(off0)) * s3(u / 60) - Math.max(27, Math.abs(off0)) * s3((u - need) / 260)), v = need ? Math.min(1, u / need) : 1, e2 = 0.12, w = v < e2 ? v * v / (2 * e2) : v > 1 - e2 ? 1 - e2 - (1 - v) * (1 - v) / (2 * e2) : v - e2 / 2, h = w / (1 - e2), X = M[c] - t[1] * o, Z = M[c + 1] + t[0] * o, yy = y + (M[c + 2] - 0.06 - y) * h; hy = Math.max(hy, yy - raw0(X, Z)); add.push([X, Z, yy, Math.min(raw0(X, Z), yy - 0.7)]); }
    const A = Array.from(P), F = add.flat(); if (last) l.pts = Float32Array.from([...A, ...F]); else l.pts = Float32Array.from([...add.reverse().flat(), ...A]); l.reach = 75;
    said.push(`匝道 (${x.toFixed(0)}, ${z.toFixed(0)}) 往前接 ${D[D.length - 1].toFixed(0)} m 併進主線（爬 ${dy.toFixed(0)} m，離地最高 ${hy.toFixed(0)} m）`); }
  }
  // 被當成主線、卻沒有接進那四條的零碎路段：整段都貼在主線路面上的不要（重複）；其他的當匝道，頭尾接到的路比它高（低）1 m 以上時照兩頭的高度重排
  { const M = lines.filter((l) => l.walls), near = (x: number, z: number) => { let b = 1e9, y = 0; for (const m of M) for (let i = 0; i < m.pts.length; i += 4) { const d = Math.hypot(m.pts[i] - x, m.pts[i + 1] - z); if (d < b) { b = d; y = m.pts[i + 2]; } } return [b, y]; };
    for (let li = lines.length - 1; li >= 0; li--) { const l = lines[li], P = l.pts, n = P.length / 4; if (l.kind === 1 || l.walls || l.main >= 2 || RAMP.has(l) || Math.abs(l.w - 25) > 0.1 || near(P[0], P[1])[0] > 60) continue;
      let dup = true; for (let k = 0; k < P.length && dup; k += 4) { const q = near(P[k], P[k + 1]); if (q[0] > 16 || Math.abs(q[1] - P[k + 2]) > 0.8) dup = false; }
      const join = [0, P.length - 4].map((e) => { for (const o of lines) if (o !== l && !o.walls && o.kind !== 1) for (const f of [0, o.pts.length - 4]) if (Math.hypot(o.pts[f] - P[e], o.pts[f + 1] - P[e + 1]) < 3) return o.pts[f + 2]; return NaN; });
      if (dup && join.every((v) => !(Math.abs(v) >= 0))) { lines.splice(li, 1); said.push(`重複的一小段拿掉 (${P[0].toFixed(0)}, ${P[1].toFixed(0)})～(${P[P.length - 4].toFixed(0)}, ${P[P.length - 3].toFixed(0)})`); continue; }
      RAMP.add(l); const ya = join[0] >= -1e9 ? join[0] : P[2], yb = join[1] >= -1e9 ? join[1] : P[P.length - 2]; if (Math.max(Math.abs(ya - P[2]), Math.abs(yb - P[P.length - 2])) < 1) continue;
      // 沿著主線重排：先往外讓到不壓主線，等主線爬到一樣高，再慢慢收進去【提案】
      const last = Math.abs(yb - P[P.length - 2]) >= 1, a0 = last ? P.length - 4 : 0, z0 = last ? 0 : P.length - 4, y0 = last ? yb : ya, x0 = P[a0], zz0 = P[a0 + 1]; let b = 1e9, m = M[0], k0 = 0; for (const q of M) for (let i = 0; i < q.pts.length / 4; i++) { const d = Math.hypot(q.pts[i * 4] - x0, q.pts[i * 4 + 1] - zz0); if (d < b) { b = d; m = q; k0 = i; } }
      const Q = m.pts, N = Q.length / 4, T = (i: number) => { const a = Math.max(0, i - 1) * 4, c = Math.min(N - 1, i + 1) * 4, dx = Q[c] - Q[a], dz = Q[c + 1] - Q[a + 1], L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L]; }, t0 = T(k0), off = -(x0 - Q[k0 * 4]) * t0[1] + (zz0 - Q[k0 * 4 + 1]) * t0[0], dir = (P[z0] - x0) * t0[0] + (P[z0 + 1] - zz0) * t0[1] > 0 ? 1 : -1, sg = Math.sign(off), W = Math.max(27, Math.abs(off)), sm = (v: number) => { v = Math.max(0, Math.min(1, v)); return v * v * (3 - 2 * v); };
      const o2: number[][] = [[x0, zz0, y0, Math.min(raw0(x0, zz0), y0 - 0.7)]]; let u = 0, meet = -1; const g0 = Math.sign(y0 - Q[k0 * 4 + 2]);
      for (let i = k0 + dir; i >= 0 && i < N; i += dir) { const c1 = i * 4, c0 = (i - dir) * 4, q = T(i); u += Math.hypot(Q[c1] - Q[c0], Q[c1 + 1] - Q[c0 + 1]); if (meet < 0 && (y0 - Q[c1 + 2]) * g0 <= 0.1) meet = u; const o = sg * (Math.abs(off) + (W - Math.abs(off)) * sm(u / 130) - (meet < 0 ? 0 : W * sm((u - meet) / 240))), X = Q[c1] - q[1] * o, Z = Q[c1 + 1] + q[0] * o, Y = meet < 0 ? y0 : Q[c1 + 2] - 0.08; o2.push([X, Z, Y, Math.min(raw0(X, Z), Y - 0.7)]); if (meet >= 0 && u > meet + 240 || u > 1500) break; }
      for (let it = 0; it < 6; it++) { const y = o2.map((q) => q[2]); for (let i = 1; i < o2.length - 1; i++) if (o2[i][2] !== o2[o2.length - 1][2]) o2[i][2] = (y[i - 1] + 2 * y[i] + y[i + 1]) / 4; }
      l.pts = Float32Array.from((last ? o2.reverse() : o2).flat()); said.push(`匝道 (${x0.toFixed(0)}, ${zz0.toFixed(0)}) 照接到的那條的高度 ${y0.toFixed(1)} 重排：走 ${meet.toFixed(0)} m 和主線一樣高，再 240 m 收進主線`); } }
  // 匝道的頭尾停在主線旁邊、路面一樣高，可是中心線還差幾公尺：平平切斷，露出一塊方頭。沿著主線慢慢收進去，收到完全在主線下面【提案】
  { const M = lines.filter((l) => l.walls), all: number[][] = []; for (const l of lines) if (l.kind !== 1 && !l.walls) for (const e of [0, l.pts.length - 4]) all.push([l.pts[e], l.pts[e + 1], l.pts[e + 2]]);
    for (const l of lines) { if (!RAMP.has(l)) continue; for (const last of [false, true]) {
      const P = l.pts, n = P.length / 4, e = last ? n - 1 : 0, x = P[e * 4], z = P[e * 4 + 1], y = P[e * 4 + 2]; if (n < 3 || all.filter((q) => Math.hypot(q[0] - x, q[1] - z) < 3 && Math.abs(q[2] - y) < 3).length > 1) continue;
      let b = 21, m: L | null = null, k = 0; for (const q of M) for (let i = 0; i < q.pts.length; i += 4) { const d = Math.hypot(q.pts[i] - x, q.pts[i + 1] - z); if (d < b && Math.abs(q.pts[i + 2] - y) < 0.6) { b = d; m = q; k = i / 4; } }
      if (!m || b < 1.5) continue; const Q = m.pts, N = Q.length / 4, T = (i: number) => { const a = Math.max(0, i - 1) * 4, c = Math.min(N - 1, i + 1) * 4, dx = Q[c] - Q[a], dz = Q[c + 1] - Q[a + 1], L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L]; };
      // 尾端最後一小段常常已經朝主線折過去：先退回 60 m，從方向還順的地方開始收
      //   還在往主線靠的話再往回退，退到離主線最遠的地方（最多 150 m），不然收一半又往外凸一下
      const away = (j: number) => { let v = 1e9; for (let i = 0; i < N; i++) v = Math.min(v, Math.hypot(Q[i * 4] - P[j * 4], Q[i * 4 + 1] - P[j * 4 + 1])); return Math.abs(P[j * 4 + 2] - y) < 5 ? v : 0; };
      const O0 = P.slice(); let f = e, c = 0; const st = last ? -1 : 1; while (f + st >= 0 && f + st < n && (c < 60 || c < 150 && away(f + st) > away(f) + 0.02) && n - Math.abs(f - e) > 4) { c += Math.hypot(P[(f + st) * 4] - P[f * 4], P[(f + st) * 4 + 1] - P[f * 4 + 1]); f += st; }
      // 五股端 (8700, 17150) 兩條：離開主線後 130 m 內就掉 12 m、又往主線底下縮，從橋上看是橋邊突然被切掉。改成最陡 5.5% 慢慢下去，還沒低過主線橋身以前留在主線外側【提案】
      if (Math.hypot(x - 8700, z - 17150) < 120) { let c = 0; const cap = 0.055, R0 = 90; for (let j = f; j >= 0 && j < n && c < 520; j += st) { if (j !== f) c += Math.hypot(O0[j * 4] - O0[(j - st) * 4], O0[j * 4 + 1] - O0[(j - st) * 4 + 1]);
        let d1 = 1e9, q = 0; for (let i = 0; i < N; i++) { const d = Math.hypot(Q[i * 4] - O0[j * 4], Q[i * 4 + 1] - O0[j * 4 + 1]); if (d < d1) { d1 = d; q = i; } } const t = T(q), o = -(O0[j * 4] - Q[q * 4]) * t[1] + (O0[j * 4 + 1] - Q[q * 4 + 1]) * t[0], al = (O0[j * 4] - Q[q * 4]) * t[0] + (O0[j * 4 + 1] - Q[q * 4 + 1]) * t[1];
        const drop = c < R0 ? cap * c * c / (2 * R0) : cap * (c - R0 / 2), y1 = Q[q * 4 + 2] - 0.08 - drop, w = 1 - Math.max(0, Math.min(1, (c - 230) / 200)), h = w * w * (3 - 2 * w), o1 = Math.sign(o) * (Math.abs(o) + Math.max(0, 26.5 - Math.abs(o)) * h);
        P[j * 4] = Q[q * 4] + t[0] * al - t[1] * o1; P[j * 4 + 1] = Q[q * 4 + 1] + t[1] * al + t[0] * o1; const y0 = O0[j * 4 + 2], m1 = y1 - y0, sm = 1.5; P[j * 4 + 2] = m1 > sm ? y1 : m1 < -sm ? y0 : y0 + (m1 + sm) * (m1 + sm) / (4 * sm); P[j * 4 + 3] = Math.min(O0[j * 4 + 3], P[j * 4 + 2] - 0.7); } }
      const X = P[f * 4], Z = P[f * 4 + 1]; let b2 = 1e9, k2 = k; for (let i = 0; i < N; i++) { const d = Math.hypot(Q[i * 4] - X, Q[i * 4 + 1] - Z); if (d < b2) { b2 = d; k2 = i; } } if (b2 > 60) continue;
      const t0 = T(k2), off = -(X - Q[k2 * 4]) * t0[1] + (Z - Q[k2 * 4 + 1]) * t0[0], dir = k === k2 ? 1 : Math.sign(k - k2), len = Math.max(90, Math.min(460, Math.abs(off) * 22)), near1 = Math.min(len, 90), dy = P[f * 4 + 2] - Q[k2 * 4 + 2], add: number[][] = []; let u = 0;
      const t1 = f * 4, g = (f + st) * 4, ang = g >= 0 && g < P.length ? (() => { const ax = P[t1] - P[g], az = P[t1 + 1] - P[g + 1], L = Math.hypot(ax, az) || 1; return Math.max(-0.35, Math.min(0.35, (-ax * t0[1] + az * t0[0]) / L)); })() : 0;      // 原本就有的靠近速度，接得順
      for (let i = k2 + dir; i >= 0 && i < N; i += dir) { const c0 = (i - dir) * 4, c1 = i * 4; u += Math.hypot(Q[c1] - Q[c0], Q[c1 + 1] - Q[c0 + 1]); const v = Math.min(1, u / len), h = v * v * (3 - 2 * v), a1 = Math.min(1, u / near1), o = off * (1 - h) + ang * near1 * a1 * (1 - a1) * (1 - a1), t = T(i), xx = Q[c1] - t[1] * o, zz = Q[c1 + 1] + t[0] * o, yy = Q[c1 + 2] - 0.08 + dy * Math.pow(1 - Math.min(1, u / 60), 2); add.push([xx, zz, yy, Math.min(raw0(xx, zz), yy - 0.7)]); if (v >= 1) break; }
      if (add.length < 4) continue; const keep = Array.from(last ? P.slice(0, f * 4 + 4) : P.slice(f * 4)); l.pts = Float32Array.from(last ? [...keep, ...add.flat()] : [...add.reverse().flat(), ...keep]);
      said.push(`匝道${last ? '尾' : '頭'} (${x.toFixed(0)}, ${z.toFixed(0)}) 差 ${b.toFixed(1)} m，用 ${u.toFixed(0)} m 收進主線`); } } }
  // 匝道壓在主線上的地方：主線最後磨圓過，匝道再貼一次（低 8 公分；取最近那一段的內插高度，不取最近點，不然坡上會差到 6 公分、匝道標線浮在主線上）
  { const g = new Map<string, number[]>(), A = lines.filter((l) => l.walls); A.forEach((m, a) => { for (let i = 0; i < m.pts.length; i += 4) { const c = Math.floor(m.pts[i] / 32) + ',' + Math.floor(m.pts[i + 1] / 32); (g.get(c) || g.set(c, []).get(c)!).push(a, i); } }); let n = 0;
    for (const l of lines) if (RAMP.has(l)) for (let k = 0; k < l.pts.length; k += 4) { const x = l.pts[k], z = l.pts[k + 1]; let b = 28, y = NaN; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const c = g.get((Math.floor(x / 32) + i) + ',' + (Math.floor(z / 32) + j)) || []; for (let q = 0; q < c.length; q += 2) { const P = A[c[q]].pts, e = c[q + 1], d = Math.hypot(P[e] - x, P[e + 1] - z); if (d < b) { b = d; y = P[e + 2]; for (const f of [e - 4, e + 4]) if (f >= 0 && f < P.length) { const u = P[f] - P[e], v = P[f + 1] - P[e + 1], t = ((x - P[e]) * u + (z - P[e + 1]) * v) / (u * u + v * v || 1); if (t > 0 && t <= 1) y = P[e + 2] + (P[f + 2] - P[e + 2]) * t; } } } }
      const dy = Math.abs(y - l.pts[k + 2]); if (dy < 1.3) { const t = Math.min(1, (1.3 - dy) / 0.6); l.pts[k + 2] += (y - 0.08 - l.pts[k + 2]) * t; n++; } } said.push(`匝道貼主線 ${n} 點`); }
  // 接長過的匝道會先把地面往下挖；沒接長的那一段記的還是挖之前的地面高，Viaducts 會照它把橋面抬起來，挖到哪裡就突然掉 3.7 m：一律照路面高往下算
  { let n = 0; for (const l of lines) if (RAMP.has(l) && l.reach === 75) for (let k = 0; k < l.pts.length; k += 4) if (l.pts[k + 3] > l.pts[k + 2] - 0.1 && raw0(l.pts[k], l.pts[k + 1]) - l.pts[k + 2] < 6) { l.pts[k + 3] = l.pts[k + 2] - 0.7; n++; } said.push(`匝道照路面高算地面 ${n} 點`); }
  // 匝道斜著收進主線：路面的角照主線那一點的高度壓低（Viaducts 每個角問一次），不然匝道的邊線會從主線路面穿出來
  { const g = new Map<string, number[][]>(); for (const l of lines) if (l.walls) for (let i = 0; i + 7 < l.pts.length; i += 4) { const q = Array.from(l.pts.slice(i, i + 8)); for (let a = Math.floor((Math.min(q[0], q[4]) - 14) / 32); a <= Math.floor((Math.max(q[0], q[4]) + 14) / 32); a++) for (let b = Math.floor((Math.min(q[1], q[5]) - 14) / 32); b <= Math.floor((Math.max(q[1], q[5]) + 14) / 32); b++) { const c = a + ',' + b; (g.get(c) || g.set(c, []).get(c)!).push(q); } }
    UE_PORTALS.top = (x, z, y) => { let b = 14, r: number | null = null; for (const q of g.get(Math.floor(x / 32) + ',' + Math.floor(z / 32)) || []) { const dx = q[4] - q[0], dz = q[5] - q[1], t = Math.max(0, Math.min(1, ((x - q[0]) * dx + (z - q[1]) * dz) / (dx * dx + dz * dz || 1))), d = Math.hypot(x - q[0] - dx * t, z - q[1] - dz * t), h = q[2] + (q[6] - q[2]) * t; if (d < b && Math.abs(h - y) < 0.6) { b = d; r = h; } } return r; }; }
  // 兩條匝道自己也會疊在一起（交流道合流前那幾百公尺），高度差幾公分，一段露這條、一段露那條，夜裡看是一道一道橫的亮帶：排後面的貼到排前面的下面 8 公分
  { const g = new Map<string, number[]>(), A = lines.filter((l) => RAMP.has(l)); let n = 0; A.forEach((l, a) => { const P = l.pts, R0 = P.slice();
    for (let k = 0; k < P.length; k += 4) { const x = P[k], z = P[k + 1]; let b = 27, y = NaN; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const c = g.get((Math.floor(x / 32) + i) + ',' + (Math.floor(z / 32) + j)) || []; for (let q = 0; q < c.length; q += 2) { const Q = A[c[q]].pts, e = c[q + 1]; for (const f of [e - 4, e + 4]) { if (f < 0 || f >= Q.length) continue; const u = Q[f] - Q[e], v = Q[f + 1] - Q[e + 1], t = Math.max(0, Math.min(1, ((x - Q[e]) * u + (z - Q[e + 1]) * v) / (u * u + v * v || 1))), d = Math.hypot(Q[e] + u * t - x, Q[e + 1] + v * t - z); if (d < b && Math.abs(Q[e + 2] + (Q[f + 2] - Q[e + 2]) * t - R0[k + 2]) < 1.5) { b = d; y = Q[e + 2] + (Q[f + 2] - Q[e + 2]) * t; } } } }
      if (y === y) { const dy = Math.abs(y - R0[k + 2]), t = Math.min(1, (1.5 - dy) / 0.6) * Math.min(1, (27 - b) / 6); P[k + 2] += (y - 0.08 - P[k + 2]) * t; P[k + 3] = Math.min(P[k + 3], P[k + 2] - 0.7); n++; } }
    for (let i = 0; i < P.length; i += 4) { const c = Math.floor(P[i] / 32) + ',' + Math.floor(P[i + 1] / 32); (g.get(c) || g.set(c, []).get(c)!).push(a, i); } }); said.push(`匝道互相疊住的 ${n} 點排好上下`); }
  // 匝道落到平面路的那一頭：前 16 m 的橋面在街道路面下面，護欄卻站在路中間；護欄從那裡起 24 m 內慢慢長高，柏油的顏色 90 m 內從街道的淡進高架的【提案】
  { const E: number[][] = []; for (const l of lines) if (l.kind !== 1) for (const e of [0, l.pts.length - 4]) E.push([l.pts[e], l.pts[e + 1]]); const M = lines.filter((l) => l.walls);
    for (const l of lines) if (RAMP.has(l)) { const P = l.pts, f = [0, P.length - 4].map((e) => { const x = P[e], z = P[e + 1], y = P[e + 2]; if (y - P[e + 3] > 1.2 || E.filter((q) => Math.hypot(q[0] - x, q[1] - z) < 4).length > 1) return 0; for (const m of M) for (let i = 0; i < m.pts.length; i += 4) if (Math.abs(m.pts[i + 2] - y) < 3 && Math.hypot(m.pts[i] - x, m.pts[i + 1] - z) < 24) return 0; LAND.push([x, z, y]); return 1; }); if (f[0] || f[1]) l.land = [f[0], f[1]]; }
    said.push(`匝道落地 ${LAND.length} 頭：` + LAND.filter((q) => Math.hypot(q[0] - 3000, q[1] - 12000) < 9000).map((q) => q.map((v) => v.toFixed(0)).join(',')).join(' ')); }
  for (const l of S) { const p: number[] = []; let c = 0; for (let i = 0; i < l.pts.length / 4; i++) { const j = l.pts[0] > 10000 ? l.pts.length / 4 - 1 - i : i; if (p.length) c += Math.hypot(l.pts[j * 4] - p[p.length - 2], l.pts[j * 4 + 1] - p[p.length - 1]); if (c > 5600) break; p.push(l.pts[j * 4], l.pts[j * 4 + 1]); } T64_ERASE.push({ p, r: 45, t64: 1 }); }
  // 五股端 5.6 km 內：原本照地面那條台64 整平地形，現在由橋面和匝道自己壓
  const cell = new Set<string>(); for (const l of S) for (let i = 0; i < l.pts.length; i += 4) if (l.pts[i] < 7600) for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) if (Math.hypot(a, b) < 3.3) cell.add((Math.floor(l.pts[i] / 24) + a) + ',' + (Math.floor(l.pts[i + 1] / 24) + b));
  UE_PORTALS.noGrade = (x, z) => cell.has(Math.floor(x / 24) + ',' + Math.floor(z / 24));
  { const p: number[] = [], P = S[0].pts; for (let i = 0; i < P.length; i += 4) if (P[i] > 2690 && P[i] < 3700) p.push(P[i], P[i + 1]); T64_ERASE.push({ p, r: 85, all: 1 }); const q: number[] = []; for (let i = 0; i < P.length; i += 4) if (P[i] > 3150 && P[i] < 3690) q.push(P[i], P[i + 1]); T64_ERASE.push({ p: q, r: 122, all: 1 }); }      // 南邊匝道外側還會露出一條（3150～3690），再擦寬一點；這一段的台64 和兩邊的匝道在地面上畫成一大片，附近沒有別的路，整片擦掉
  return '主線：' + said.join('；') + '。';
}
/** 原本接在「地面上多畫的那條台64」上的小路，那條擦掉以後會斷頭：接到真的有的路上【提案】
    end＝那條小路斷頭的那一點，via＝往前接的點；LINK＝接進匝道的地方（onDeck 要認得那條匝道，小路才會墊在它下面） */
const JOIN: { end: number[]; via: number[][] }[] = [{ end: [4321, 15690], via: [[4320.5, 15678], [4320, 15667]] }, { end: [4586, 15701], via: [[4597, 15695], [4609, 15689], [4622, 15684], [4636, 15680], [4650, 15677]] }];
const LINK = [[4646, 15674]];
export function joinStreets(lines: { p: Float32Array; jn?: Float32Array }[]): string {
  let n = 0; for (const J of JOIN) for (const l of lines) for (const e of [0, 1]) { const P = l.p, k = e ? P.length - 2 : 0; if (Math.hypot(P[k] - J.end[0], P[k + 1] - J.end[1]) > 3) continue; n++; MOVED.push({ p: Float32Array.from([...J.end, ...J.via.flat()]), hw: (l as { hw?: number }).hw }); if (l.jn) l.jn[e * 2] = l.jn[e * 2 + 1] = NaN; l.p = Float32Array.from(e ? [...P, ...J.via.flat()] : [...J.via.slice().reverse().flat(), ...P]); }
  return `斷頭的小路接回去 ${n} 條`;
}
/** 五股環狀匝道落地的地方：兩條匝道的尾巴和北邊那條街之間只有畫在地面上的一大片（8 m 一格），夜裡一塊一塊的。改成兩條真的路面，地上那片擦掉【提案】 */
const ADD = [[3990, 15405, 4040, 15404, 4100, 15402, 4180, 15400], [3988, 15426, 4040, 15426, 4100, 15425, 4186, 15424], [4182, 15374, 4185, 15403], [4342, 15667, 4341, 15695]], ADD_HW = [12.5, 12.5, 25, 8];      // 第三、四條：補路口中間沒有路面的洞、兩條路中間的黑色尖角
export function addStreets(R: { lines: { p: Float32Array; hw: number; one: number }[]; chunks: Map<number, unknown>; index(): void }): string {
  const like = R.lines.find((l) => { const n = l.p.length; return Math.hypot(l.p[n - 2] - 4321, l.p[n - 1] - 15690) < 3; }); if (!like) return '找不到五股那條街，匝道落地的路面沒有加！';
  for (const [ai, a] of ADD.entries()) { const o: number[] = []; for (let k = 0; k + 3 < a.length; k += 2) { const m = Math.ceil(Math.hypot(a[k + 2] - a[k], a[k + 3] - a[k + 1]) / 10); for (let i = 0; i < m; i++) o.push(a[k] + (a[k + 2] - a[k]) * i / m, a[k + 1] + (a[k + 3] - a[k + 1]) * i / m); } o.push(...a.slice(-2)); const l = { ...like, p: Float32Array.from(o), hw: ADD_HW[ai], one: 1, j0: -1, j1: -1, bridge: false } as typeof like & { jn?: unknown; jw?: unknown; an?: unknown; prof?: unknown }; delete l.jn; delete l.jw; delete l.an; delete l.prof; R.lines.push(l); MOVED.push(l); }
  T64_ERASE.push({ p: [3965, 15416, 4146, 15414], r: 42, all: 1 }, { p: [4034, 15440, 4014, 15545], r: 44, all: 1 }, { p: [4152, 15456, 4173, 15459], r: 16, all: 1 }, { p: [4060, 15468, 4068, 15470], r: 14, all: 1 });
  R.chunks.clear(); R.index(); return '五股環狀匝道落地：加兩條路面接到北邊那條街';
}
/** (x, y, z) 在台64 走廊裡某條高架線的路面上（高差 1.8 m 內）就回那個路面的高，不在就 null：重疊的地面道路不畫，只壓到一部分的把壓到的那幾個角墊到橋面下 */
export function onDeck(lines: L[]) {
  const inC = corridor(NEAR), cells = new Map<string, number[][]>();
  for (const l of lines) { if (l.kind === 1 || l.main >= 2 || RAMP.has(l) && !l.pts.some((v, k) => k % 4 === 0 && LINK.some((q) => Math.hypot(q[0] - v, q[1] - l.pts[k + 1]) < 6))) continue; const P = l.pts; for (let k = 0; k + 7 < P.length; k += 4) { if (!inC(P[k], P[k + 1])) continue; if (RAMP.has(l) && !LINK.some((q) => Math.hypot(q[0] - P[k], q[1] - P[k + 1]) < 80)) continue; const s = [P[k], P[k + 1], P[k + 2], P[k + 4], P[k + 5], P[k + 6], l.w / 2]; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const q = Math.floor((P[k] + P[k + 4]) / 64 + a) + ',' + Math.floor((P[k + 1] + P[k + 5]) / 64 + b); (cells.get(q) || cells.set(q, []).get(q)!).push(s); } } }
  return (x: number, y: number, z: number) => { for (const s of cells.get(Math.floor(x / 32) + ',' + Math.floor(z / 32)) || []) { const dx = s[3] - s[0], dz = s[4] - s[1], t = Math.max(0, Math.min(1, ((x - s[0]) * dx + (z - s[1]) * dz) / (dx * dx + dz * dz || 1))); const u = ((x - s[0]) * dx + (z - s[1]) * dz) / (dx * dx + dz * dz || 1); if (u >= 0 && u <= 1 && Math.hypot(x - s[0] - dx * t, z - s[1] - dz * t) < s[6] - 0.3 && Math.abs(s[2] + (s[5] - s[2]) * t - y) < 1.8) return s[2] + (s[5] - s[2]) * t; } return null; };
}
/** 台64 兩個方向的中心線現在的路面高（t64_check.py 用） */
/** 台64 主線和匝道的橋面（房子照這個讓開） */
export function t64Decks(lines: L[]): { pts: number[]; w: number }[] { return [...ways().map((w) => ({ w: 25, pts: w.x.flatMap((x, i) => [x, w.z[i], w.y[i], 0]) })), ...lines.filter((l) => RAMP.has(l)).map((l) => ({ w: l.w, pts: Array.from(l.pts) }))]; }
export function saveDesign(file: string) { const PL = portalLines(); fs.writeFileSync(file, JSON.stringify(ways().map((w, d) => w.x.map((x, i) => { let y = w.y[i]; for (const l of PL) if (l.p.bi === d) { const a = portalAt(l, x, w.z[i]); if (a && Math.abs(a[1]) < 8 && a[0] > 0) y = a[2]; } return [+x.toFixed(2), +y.toFixed(3), +w.z[i].toFixed(2)]; })))); }
