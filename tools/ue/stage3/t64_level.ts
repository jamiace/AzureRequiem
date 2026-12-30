// 第三關匯出：台64（觀音山隧道兩端各 5 公里實際距離）的高架線互相對齊。導演 12-30：「台64延伸出去5公里，要完整接好」
//   原本主線和匝道是一條一條各自算高度，並排合流的地方差 0.3～3 m，畫出來就是一層壓一層。這裡讓比較窄的那條在重疊的地方照比較寬的那條的高度，
//   離開之後 160 m 內慢慢回到自己的高度。往八里、往五股在北側洞口外的高低差也在這裡接上（guanyinPortals.ts 的 northDy）
import { meshY } from '../../../src/render/OuterRoads';
import * as fs from 'fs';
import { UE_PORTALS, PORTALS, portalAt, portalLines } from '../../../src/world/guanyinPortals';
type L = { pts: Float32Array; kind: number; w: number; main: number; wall?: number; reach?: number };
const NEAR = 40, SAME = 3.6;
export function t64Path(): number[][] { return [0, 1].flatMap((d) => JSON.parse(fs.readFileSync(`tools/d03_roads/paths/_t64_path_dir${d}.json`, 'utf8')) as number[][]); }
export function corridor(m: number) { const s = new Set<string>(); for (const p of t64Path()) for (let a = -Math.ceil(m / 32); a <= Math.ceil(m / 32); a++) for (let b = -Math.ceil(m / 32); b <= Math.ceil(m / 32); b++) s.add(Math.floor(p[0] / 32 + a) + ',' + Math.floor(p[2] / 32 + b)); return (x: number, z: number) => s.has(Math.floor(x / 32) + ',' + Math.floor(z / 32)); }
/** 台64 兩個方向的縱斷面：原本的高度磨平小台階；兩個方向並排、路面重疊的地方抬到同一個高度（取高的那個，不會埋進地裡）；北側洞口外接新的洞口路面高 */
interface Way { x: number[]; z: number[]; raw: number[]; y: number[]; s: number[] }
let WAYS: Way[] | null = null; const WG = new Map<string, [number, number][]>();
function ways(): Way[] {
  if (WAYS) return WAYS;
  const W = [0, 1].map((d) => { const P = JSON.parse(fs.readFileSync(`tools/d03_roads/paths/_t64_path_dir${d}.json`, 'utf8')) as number[][], w: Way = { x: [], z: [], raw: [], y: [], s: [] }; let s = 0; for (let i = 0; i + 1 < P.length; i++) { const l = Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][2] - P[i][2]), m = Math.max(1, Math.round(l / 6)); for (let k = 0; k < m; k++) { w.x.push(P[i][0] + (P[i + 1][0] - P[i][0]) * k / m); w.z.push(P[i][2] + (P[i + 1][2] - P[i][2]) * k / m); w.raw.push(P[i][1] + (P[i + 1][1] - P[i][1]) * k / m); w.s.push(s + l * k / m); } s += l; } return w; });
  const blur = (w: Way, v: number[], R: number) => v.map((_, i) => { let a = 0, b = 0; for (let k = i; k >= 0 && w.s[i] - w.s[k] <= R; k--) { const g = 1 - (w.s[i] - w.s[k]) / R; a += v[k] * g; b += g; } for (let k = i + 1; k < v.length && w.s[k] - w.s[i] <= R; k++) { const g = 1 - (w.s[k] - w.s[i]) / R; a += v[k] * g; b += g; } return a / b; });
  const find = (w: Way, x: number, z: number) => { let b = 1e9, k = 0; for (let i = 0; i < w.x.length; i++) { const d = (w.x[i] - x) ** 2 + (w.z[i] - z) ** 2; if (d < b) { b = d; k = i; } } return [Math.sqrt(b), k]; };
  const base = W.map((w) => { const v = blur(w, w.raw, 24).map((q, i) => Math.max(q, w.raw[i] - 0.06)), up = w.x.map((x, i) => { const e = meshY(x, w.z[i]) + 0.35 - v[i]; return e > 0 && e < 1.5 ? e : 0; }), m = up.map((_, i) => { let q = 0; for (let k = Math.max(0, i - 6); k <= Math.min(up.length - 1, i + 6); k++) q = Math.max(q, up[k]); return q; }), g = blur(w, m, 36); return v.map((q, i) => q + g[i]); });
  const cur = base.map((v) => v.slice()); for (let it = 0; it < 4; it++) W.forEach((w, d) => {
    const o = W[1 - d], up = w.x.map((x, i) => { const [q, k] = find(o, x, w.z[i]); const dy = cur[1 - d][k] - cur[d][i]; return q < 25 && Math.abs(dy) < 9 ? Math.max(0, dy) : 0; });
    let m = up.slice(); for (let i = 0; i < m.length; i++) for (let k = i; k < m.length && w.s[k] - w.s[i] < 100; k++) m[i] = Math.max(m[i], up[k]); const m2 = m.slice(); for (let i = 0; i < m.length; i++) for (let k = i; k >= 0 && w.s[i] - w.s[k] < 100; k--) m2[i] = Math.max(m2[i], m[k]); m = blur(w, blur(w, m2, 100), 100);
    cur[d] = cur[d].map((v, i) => v + m[i]);
  });
  W.forEach((w, d) => {
    const end = w.s[w.s.length - 1]; w.y = cur[d].map((v, i) => { const t = Math.min(1, Math.min(w.s[i], end - w.s[i]) / 120), k = t * t * (3 - 2 * t); return w.raw[i] + (v - w.raw[i]) * k; });      // 兩個端點接回原本的平面道路
    const P = PORTALS.find((p) => p.bi === d && p.north)!, l = portalLines()[PORTALS.indexOf(P)], [, k0] = find(w, l.x[0], l.z[0]), len = d ? 1300 : 1500, d0 = l.y[0] - w.y[k0], g0 = d ? 0.035 : -0.05, sg = d ? 1 : -1, near = find(w, l.x[5], l.z[5])[1] > k0 ? -1 : 1; void sg;
    for (let i = 0; i < w.y.length; i++) { const t = (w.s[i] - w.s[k0]) * near / len; if (t >= 0 && t < 1) w.y[i] += d0 * (2 * t * t * t - 3 * t * t + 1) + g0 * 0.6 * len * (t * t * t - 2 * t * t + t); }
  });
  WAYS = W; W.forEach((w, d) => w.x.forEach((x, i) => { const c = Math.floor(x / 32) + ',' + Math.floor(w.z[i] / 32); (WG.get(c) || WG.set(c, []).get(c)!).push([d, i]); })); return W;
}
/** 這一點旁邊的主線：[離中心線多遠, 主線路面高]（高差 12 m 以上的不算） */
function wayAt(x: number, z: number, y: number): [number, number] | null {
  const W = ways(); let b = 30, r: [number, number] | null = null; const a = Math.floor(x / 32), c = Math.floor(z / 32);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [d, k] of WG.get((a + i) + ',' + (c + j)) || []) { const w = W[d], q = Math.hypot(w.x[k] - x, w.z[k] - z); if (q < b && Math.abs(w.y[k] - y) < 12) { b = q; r = [q, w.y[k]]; } }
  return r;
}
/** 主線上（離中心線 14 m 內、和原本的路面高差不多）的一點要加多少高 */
export function mainDy(x: number, z: number, y: number, tol: number, R = 14): number | null {
  const W = ways(); let b = 1e9, r: number | null = null; const a = Math.floor(x / 32), c = Math.floor(z / 32);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [d, k] of WG.get((a + i) + ',' + (c + j)) || []) { const w = W[d], q = Math.hypot(w.x[k] - x, w.z[k] - z), e = Math.abs(w.raw[k] - y); if (q > R || e > tol) continue; const v = q + e * 3; if (v < b) { b = v; const n = Math.min(w.x.length - 1, k + 1), p = Math.max(0, k - 1), dx = w.x[n] - w.x[p], dz = w.z[n] - w.z[p], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - w.x[p]) * dx + (z - w.z[p]) * dz) / L2)), f = (v2: number[]) => t < 0.5 ? v2[p] + (v2[k] - v2[p]) * t * 2 : v2[k] + (v2[n] - v2[k]) * (t * 2 - 1); r = tol > 2 ? f(w.y) - y : f(w.y) - f(w.raw); } }
  return r;
}
/** 主線以外的匝道：和地面上的主線重疊時墊在下面 6 公分，路面照樣要畫 */
const RAMP = new Set<unknown>();
let done = false;
export function levelT64(lines: L[]): string {
  if (done) return ''; done = true;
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
  return `台64：${L0.length} 條線，${moved} 點調過高度，最多 ${big.toFixed(2)} m；` + said.join('、');
}
/** (x, y, z) 在台64 走廊裡某條高架線的路面上（高差 1.8 m 內）就回那個路面的高，不在就 null：重疊的地面道路不畫，只壓到一部分的把壓到的那幾個角墊到橋面下 */
export function onDeck(lines: L[]) {
  const inC = corridor(NEAR), cells = new Map<string, number[][]>();
  for (const l of lines) { if (l.kind === 1 || l.main >= 2 || RAMP.has(l)) continue; const P = l.pts; for (let k = 0; k + 7 < P.length; k += 4) { if (!inC(P[k], P[k + 1])) continue; const s = [P[k], P[k + 1], P[k + 2], P[k + 4], P[k + 5], P[k + 6], l.w / 2]; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const q = Math.floor((P[k] + P[k + 4]) / 64 + a) + ',' + Math.floor((P[k + 1] + P[k + 5]) / 64 + b); (cells.get(q) || cells.set(q, []).get(q)!).push(s); } } }
  return (x: number, y: number, z: number) => { for (const s of cells.get(Math.floor(x / 32) + ',' + Math.floor(z / 32)) || []) { const dx = s[3] - s[0], dz = s[4] - s[1], t = Math.max(0, Math.min(1, ((x - s[0]) * dx + (z - s[1]) * dz) / (dx * dx + dz * dz || 1))); const u = ((x - s[0]) * dx + (z - s[1]) * dz) / (dx * dx + dz * dz || 1); if (u >= 0 && u <= 1 && Math.hypot(x - s[0] - dx * t, z - s[1] - dz * t) < s[6] - 0.3 && Math.abs(s[2] + (s[5] - s[2]) * t - y) < 1.8) return s[2] + (s[5] - s[2]) * t; } return null; };
}
/** 台64 兩個方向的中心線現在的路面高（t64_check.py 用） */
export function saveDesign(file: string) { const PL = portalLines(); fs.writeFileSync(file, JSON.stringify(ways().map((w, d) => w.x.map((x, i) => { let y = w.y[i]; for (const l of PL) if (l.p.bi === d) { const a = portalAt(l, x, w.z[i]); if (a && Math.abs(a[1]) < 8 && a[0] > 0) y = a[2]; } return [+x.toFixed(2), +y.toFixed(3), +w.z[i].toFixed(2)]; })))); }
