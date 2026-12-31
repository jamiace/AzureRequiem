// 第三關匯出：觀音山隧道的四個洞口（導演 12-30 給的南、北兩側照片）。山坡的公式在 src/world/guanyinPortals.ts，這裡把它變成網格：
//   山坡細分後照公式移動、洞口挖開；隧道管照坡面斜切；一圈白色混凝土；洞口外的路面、護欄、標誌
import { Mesh } from './out';
import { Solid } from './solid';
import { moundUp, portalLines, WALL, wallTop, portalAt, portalGrade, abovePortal, archAt, hatchW, HW, H } from '../../../src/world/guanyinPortals';
import { d03GroundY } from '../../../src/render/d03Ground';
const L = portalLines();
/** 離洞口多近要切多細（公尺）；0＝這裡不用動 */
function want(x: number, z: number): number {
  let r = 0;
  for (const l of L) { const a = portalAt(l, x, z); if (!a) continue; const [d, o] = a, v = d - l.p.F, ao = Math.abs(o); let q = 9;
    if (d > -50 && v < 90 && ao < 62) q = 4; if (v > -4 && v < 34 && ao < HW + 6) q = 1.2; if (l.p.north && !l.p.bi && v > -245 && v < 6 && a[1] > WALL - 3 && a[1] < WALL + 8) q = 1.5; if (d > 300 + l.p.F) continue; r = r ? Math.min(r, q) : q; }
  return r;
}
/** 在不在洞口的開口裡（山坡在這裡挖掉） */
function open(x: number, z: number): boolean { for (const l of L) { const a = portalAt(l, x, z); if (!a) continue; const v = a[0] - l.p.F, ao = Math.abs(a[1]); if (v > -0.5 && ao < HW + 1.1 && v * l.p.s < archAt(Math.min(HW, ao)) + 1.1) return true; } return false; }
const sm = (a: number, b: number, t: number) => { t = Math.min(1, Math.max(0, (t - a) / (b - a))); return t * t * (3 - 2 * t); };
/** 整理過的山坡長什麼（導演 12-30 的照片）：[南側的乾草坡, 北側的矮綠藤, 平台邊上的樹籬]，0～1，往外淡掉回到航照。南側的草淡得慢一點（一百多公尺），短了看起來像兩張地圖拼起來（12-31 複查） */
export function cover(x: number, z: number): number[] {
  const r = [0, 0, 0];
  for (const l of L) { const a = portalAt(l, x, z); if (!a) continue; const [d, o] = a, v = d - l.p.F, ao = Math.abs(o);
    if (!l.p.north) { r[0] = Math.max(r[0], (1 - sm(HW + 30, HW + 125, ao)) * (1 - sm(60, 150, v)) * sm(-65, Math.min(120, l.p.F * 0.7), d)); continue; }
    r[1] = Math.max(r[1], (1 - sm(HW + 70, HW + 170, ao)) * (1 - sm(110, 200, v)) * sm(-60, -10, d));
    const m = moundUp(l.p, v, o); if (v > 20 && m > -4 && m < 60 && ao < HW + 90) { const f = m - Math.floor((m + 4) / 26) * 26; if (f < 5) r[2] = 1; } }
  return r;
}
/** street：街道網格。切到 5 m 以下、貼著整理過的山坡，不會被坡面蓋住 */
/** 洞口引道接高架的那幾十公尺：[x, z, 路面高]（t64_level.ts 填）。整理過的山坡只管到引道的盡頭，過了那條線地面回到粗格子，草會冒上路面 */
export const TRIM: number[][] = [];
const trimmed = (x: number, z: number, y: number) => { let b = 24, t = 0; for (const q of TRIM) { const d = Math.hypot(q[0] - x, q[1] - z); if (d < b) { b = d; t = q[2]; } } return b < 24 && y - t < 6 ? Math.min(y, t - 0.7 + Math.max(0, b - 13.5) * 0.6) : y; };
export function gradeMesh(M: Mesh, street = false): number {
  // 地面的頂點色先全部設成 1（＝用航照）：原本帶的是網頁版的底色，留著會被當成草坡，整張地圖的航照都被蓋掉。下面只有洞口一帶改
  if (!street) for (let i = 0; i < M.nv; i++) M.v.a.fill(1, i * 16 + 12, i * 16 + 15);
  const V = () => M.v.a; let near = false; const x0 = M.cx, z0 = M.cz; for (const l of L) if (Math.abs((l.box[0] + l.box[2]) / 2 - x0) < 9000 && Math.abs((l.box[1] + l.box[3]) / 2 - z0) < 9000) near = true; if (!near) return 0;
  const old = M.tri, keep: number[] = [], ids = new Map<string, number>(); let n = 0;
  const at = (i: number) => Array.from(V().subarray(i * 16, i * 16 + 16)), mid = (a: number[], b: number[]) => a.map((v, k) => (v + b[k]) / 2);
  const hit = (T: number[][]) => { const a = Math.min(T[0][0], T[1][0], T[2][0]), b = Math.max(T[0][0], T[1][0], T[2][0]), c = Math.min(T[0][2], T[1][2], T[2][2]), e = Math.max(T[0][2], T[1][2], T[2][2]); return L.some((l) => a < l.box[2] && b > l.box[0] && c < l.box[3] && e > l.box[1]); };
  const need = (a: number[], b: number[]) => {
    if (a[0] > b[0] || (a[0] === b[0] && a[2] > b[2])) { const t = a; a = b; b = t; } const d = Math.hypot(a[0] - b[0], a[2] - b[2]); if (d < 1.2) return 0; let w = 0; for (const t of [0, 0.25, 0.5, 0.75, 1]) { const X = a[0] + (b[0] - a[0]) * t, Z = a[2] + (b[2] - a[2]) * t, q = street ? (L.some((l) => portalAt(l, X, Z)) ? 5 : 0) : want(X, Z); if (q) w = w ? Math.min(w, q) : q; } return w && d > w ? d : 0; };
  const nat = (x: number, z: number, y: number) => d03GroundY(x, z) ?? y;
  const put = (p: number[]) => {
    const k = p[0].toFixed(3) + ',' + p[2].toFixed(3) + ',' + p[1].toFixed(2); let i = ids.get(k); if (i !== undefined) return i;
    if (street) { const q = p.slice(); if (L.some((l) => portalAt(l, p[0], p[2]))) { let g = -1e9; for (const [x, z] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) g = Math.max(g, portalGrade(p[0] + x, p[2] + z, nat(p[0] + x, p[2] + z, p[1]))); if (g - p[1] < 4) q[1] = Math.max(q[1], g + 0.08); } M.v.put(q); i = M.nv++; ids.set(k, i); return i; }
    const q = p.slice(), y = trimmed(p[0], p[2], portalGrade(p[0], p[2], p[1])); q[1] = y; const e = 1.5, f = (x: number, z: number) => { const g = nat(x, z, p[1]); return [portalGrade(x, z, g), g]; }, a = f(p[0] + e, p[2]), b = f(p[0] - e, p[2]), c = f(p[0], p[2] + e), d = f(p[0], p[2] - e);
    if ([a, b, c, d].some((r) => Math.abs(r[0] - r[1]) > 0.02) || Math.abs(y - p[1]) > 0.02) { const nx = b[0] - a[0], nz = d[0] - c[0], ny = 2 * e, l = Math.hypot(nx, ny, nz); q[3] = nx / l; q[4] = ny / l; q[5] = nz / l; }
    if (q[15] < 0.5) { const c = cover(p[0], p[2]); q[12] = 1 - c[0]; q[13] = 1 - c[1]; q[14] = 1 - c[2]; }      // 頂點色：1＝航照，0＝整片草／藤／樹籬
    M.v.put(q); i = M.nv++; ids.set(k, i); return i;
  };
  const go = (T: number[][], dep = 0): void => {
    if (dep > 60) throw new Error('細分停不下來 ' + JSON.stringify(T.map((v) => v.slice(0, 3))));
    if (Math.abs((T[1][0] - T[0][0]) * (T[2][2] - T[0][2]) - (T[2][0] - T[0][0]) * (T[1][2] - T[0][2])) < 1e-6) return;
    const e = [0, 1, 2].map((k) => need(T[k], T[(k + 1) % 3])), m = Math.max(...e);
    if (m > 0) { const k = e.indexOf(m), a = T[k], b = T[(k + 1) % 3], c = T[(k + 2) % 3], q = a[0] < b[0] || (a[0] === b[0] && a[2] < b[2]) ? mid(a, b) : mid(b, a); go([a, q, c], dep + 1); go([q, b, c], dep + 1); return; }
    if (!street && open((T[0][0] + T[1][0] + T[2][0]) / 3, (T[0][2] + T[1][2] + T[2][2]) / 3)) return;
    keep.push(put(T[0]), put(T[1]), put(T[2])); n++;
  };
  for (let t = 0; t < old.length; t += 3) { const T = [at(old[t]), at(old[t + 1]), at(old[t + 2])]; if (hit(T)) go(T); else keep.push(old[t], old[t + 1], old[t + 2]); }
  M.tri = keep; return n;
}
type P3 = number[];
/** 隧道裡的三角形（第 bi 管）照坡面切：lc＝每個頂點的（沿隧道, 橫向, 離路面高）。回傳留下來的多邊形（每個點是三個頂點的權重） */
export function clipTube(bi: number, len: number, lc: number[][], whole: boolean): number[][][] {
  const d = lc.map((q) => abovePortal(bi, q[0], len, q[2])); const I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (d.every((v) => v <= 0)) return [I]; if (d.every((v) => v >= 0) || whole) return [];
  const o: number[][] = []; for (let k = 0; k < 3; k++) { const a = d[k], b = d[(k + 1) % 3]; if (a <= 0) o.push(I[k]); if ((a <= 0) !== (b <= 0)) { const f = a / (a - b); o.push(I[k].map((v, e) => v + (I[(k + 1) % 3][e] - v) * f)); } }
  const r: number[][][] = []; for (let k = 2; k < o.length; k++) r.push([o[0], o[k - 1], o[k]]); return r;
}
/** 顏色編號（材質 M_S3Tunnel 的零件 50）：0 白漆、1 黃漆、2 鍍鋅鋼、3 白色混凝土、4 混凝土、5 牌子背面、6 淺色鋼管、7 紅漆、8 擋土牆、9 路燈燈頭；零件 51＝牌子的圖（UV0） */
export const PAINT = 50, SIGN = 51;
/** 洞口外引道的燈桿（buildPortals 跑完才有）：燈頭中心 x y z、桿腳 x y z（網頁座標，公尺）。光暈由路燈那邊（detail.ts）加 */
export const LAMP_HEADS: number[][] = [];
const GIRDER = 3.8;
/** deck：洞口外的路面放進高架那一種網格，標線、路燈和外面的高架同一套（零件 0，寬 25 m） */
export function buildPortals(at: (x: number, z: number) => Mesh | null, solid: Solid, deck: (x: number, z: number) => Mesh | null) {
  let faces = 0;
  for (const l of L) {
    const p = l.p, F = p.F, u = (d: number) => { let k = 0; while (k < l.n - 2 && l.s[k + 1] < d) k++; const t = (d - l.s[k]) / (l.s[k + 1] - l.s[k]), D = (i: number) => { const a = Math.max(0, i - 1), b = Math.min(l.n - 1, i + 1), x = l.x[b] - l.x[a], z = l.z[b] - l.z[a], q = Math.hypot(x, z); return [x / q, z / q]; }, a = D(k), b = D(k + 1), tt = Math.max(0, Math.min(1, t)), dx = a[0] + (b[0] - a[0]) * tt, dz = a[1] + (b[1] - a[1]) * tt, q = Math.hypot(dx, dz); return { x: l.x[k] + (l.x[k + 1] - l.x[k]) * t, z: l.z[k] + (l.z[k + 1] - l.z[k]) * t, y: l.y[k] + (l.y[k + 1] - l.y[k]) * tt, dx: dx / q, dz: dz / q }; };
    const W = (d: number, o: number, h: number): P3 => { const q = u(d); return [q.x - q.dz * o, q.y + h, q.z + q.dx * o]; };
    /** 四邊形：hint＝大概朝哪邊；uv 給每個角的 UV0；part、col＝零件和顏色編號 */
    const quad = (a: P3, b: P3, c: P3, d: P3, hint: P3, part: number, uv: number[][], col = 0, hard = false) => {
      let n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])]; const q = Math.hypot(n[0], n[1], n[2]); if (q < 1e-9) { n = hint; } else n = n.map((v) => v / q); if (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) n = n.map((v) => -v);
      const road = part === 0, M = (road ? deck : at)((a[0] + c[0]) / 2, (a[2] + c[2]) / 2); if (!M) return; const id = [a, b, c, d].map((v, k) => road ? M.vert(v[0], v[1], v[2], n[0], n[1], n[2], [uv[k][0], uv[k][1], 0, col, 0, 0], 1, 1, 1, 0) : M.vert(v[0], v[1], v[2], n[0], n[1], n[2], [uv[k][0], uv[k][1], part, col, 0, 0], 0.5, 0.5, 0, 0));
      M.face(id[0], id[1], id[2]); M.face(id[0], id[2], id[3]); faces += 2; if (hard) { solid.tri(a, b, c, 0); solid.tri(a, c, d, 0); }
    };
    const O4 = [[0, 0], [0, 0], [0, 0], [0, 0]];
    const box = (d0: number, d1: number, o0: number, o1: number, h0: number, h1: number, col: number, part = PAINT, hard = false) => {
      const V = (d: number, o: number, h: number) => W(d, o, h), q = u((d0 + d1) / 2), A: P3 = [q.dx, 0, q.dz], S: P3 = [-q.dz, 0, q.dx], neg = (v: P3) => v.map((e) => -e), U4 = (w: number, h: number) => [[0, 0], [w, 0], [w, h], [0, h]], dd = d1 - d0, oo = o1 - o0, hh = h1 - h0;
      quad(V(d0, o0, h1), V(d1, o0, h1), V(d1, o1, h1), V(d0, o1, h1), [0, 1, 0], part, U4(dd, oo), col, hard); quad(V(d0, o0, h0), V(d1, o0, h0), V(d1, o1, h0), V(d0, o1, h0), [0, -1, 0], part, U4(dd, oo), col, hard);
      quad(V(d0, o0, h0), V(d1, o0, h0), V(d1, o0, h1), V(d0, o0, h1), neg(S), part, U4(dd, hh), col, hard); quad(V(d0, o1, h0), V(d1, o1, h0), V(d1, o1, h1), V(d0, o1, h1), S, part, U4(dd, hh), col, hard);
      quad(V(d0, o0, h0), V(d0, o1, h0), V(d0, o1, h1), V(d0, o0, h1), neg(A), part, U4(oo, hh), col, hard); quad(V(d1, o0, h0), V(d1, o1, h0), V(d1, o1, h1), V(d1, o0, h1), A, part, U4(oo, hh), col, hard);
    };
    // ---- 洞口一圈白色混凝土：內緣比洞壁凸出 0.6 m（和洞壁貼齊的話兩層面會互相穿插，出洞時露出白色三角），外緣再往外 2.2 m，貼著坡面往外 0.5 m，厚 1.6 m
    {
      const N = 40, R = (w: number, lift: number) => { const o: P3[] = [], hb = -0.8; const pt = (oo: number, h: number) => { const v = h / p.s, c = 1 / Math.hypot(1, p.s); o.push(W(F + v - lift * p.s * c, oo, h + lift * c)); }; pt(HW + w, hb); for (let j = 0; j <= N; j++) { const a = Math.PI * j / N; pt((HW + w) * Math.cos(a), H - HW + (HW + w) * Math.sin(a)); } pt(-(HW + w), hb); return o; };
      const I = R(-0.6, 0.5), E = R(2.2, 0.5), I2 = R(-0.6, -1.0), J2 = R(0.3, -1.0), E2 = R(2.2, -1.4), q = u(F), OUT: P3 = [-q.dx * p.s, 1, -q.dz * p.s], c = W(F + 8, 0, 8);
      for (let j = 0; j + 1 < I.length; j++) { quad(I[j], I[j + 1], E[j + 1], E[j], OUT, PAINT, O4, 3); quad(I[j], I[j + 1], I2[j + 1], I2[j], c.map((v, k) => v - I[j][k]), PAINT, O4, 3); quad(I2[j], I2[j + 1], J2[j + 1], J2[j], OUT.map((v) => -v), PAINT, O4, 3); quad(E[j], E[j + 1], E2[j + 1], E2[j], c.map((v, k) => E[j][k] - v), PAINT, O4, 3); }
    }
    // ---- 洞口外的路面：接到外面的高架或地面道路（寬 25 m），隧道裡是 31 m
    const right = (d: number) => { const t = Math.min(1, d / 90); return 12.5 + 3 * t * t * (3 - 2 * t) + hatchW(p, d - F); }, left = (d: number) => -(right(d) - hatchW(p, d - F)), UP: P3 = [0, 1, 0];
    const ds: number[] = []; for (let d = 0; d < F; d += 5) ds.push(d); ds.push(F); const sgn = p.e ? -1 : 1, sOf = (d: number) => p.e ? -d : d;      // 標線沿路的距離要和隧道裡同一個方向
    const fillOf = (d: number) => p.north && d < p.fill + 2;
    for (let i = 0; i + 1 < ds.length; i++) {
      const a = ds[i], b = ds[i + 1], cut = (o: number) => [-10.95, -7, 7, 10.95].map((v) => v).concat([o]);
      const La = left(a), Lb = left(b), Ra = right(a), Rb = right(b), A = [La, -11.4, 0, 11.4, Ra], B = [Lb, -11.4, 0, 11.4, Rb]; void cut;
      for (let k = 0; k < 4; k++) quad(W(a, A[k], 0), W(b, B[k], 0), W(b, B[k + 1], 0), W(a, A[k + 1], 0), UP, 0, [[A[k] * sgn, sOf(a)], [B[k] * sgn, sOf(b)], [B[k + 1] * sgn, sOf(b)], [A[k + 1] * sgn, sOf(a)]].map(([x, y]) => [Math.abs(x) > 12.4 ? Math.sign(x) * 12.4 : x, y]), 0.25);
      const br = fillOf(a);
      for (const sg of [-1, 1]) {
        const ea = sg < 0 ? La : Ra, eb = sg < 0 ? Lb : Rb, q = u(a), S: P3 = [-q.dz * sg, 0, q.dx * sg], IN = S.map((v) => -v);
        if (p.north) {      // 混凝土護欄加鋼管欄杆（北側照片）
          const ez = (d: number) => { const t = Math.min(1, d / 25); return t * t * (3 - 2 * t); }, TA = ez(a), TB = ez(b);      // 接高架那一端：從高架護欄的位置、厚度、高度（1.1 m）慢慢長成這裡的（1.6 m），鋼管從護欄裡升起來
          const at = (t: number, o: number) => -0.35 * (1 - t) + o * (0.5 + 0.5 * t), top = (t: number) => 1.1 + 0.5 * t, pipe = (t: number) => 0.8 + 1.75 * t;
          for (const [o0, o1, h0, h1, hint] of [[0, 0.25, 0, 1, IN], [0.9, 0.9, 1, -1, S], [0.25, 0.9, 1, 1, UP]] as [number, number, number, number, P3][]) { const y = (t: number, h: number) => h > 0 ? top(t) : h * 1.6; quad(W(a, ea + sg * at(TA, o0), y(TA, h0)), W(b, eb + sg * at(TB, o0), y(TB, h0)), W(b, eb + sg * at(TB, o1), y(TB, h1)), W(a, ea + sg * at(TA, o1), y(TA, h1)), hint, PAINT, O4, 3, true); }      // 矮的白色混凝土護欄；外側往下接成橋的白邊
          const C8 = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => [Math.cos(k * Math.PI / 4) * 0.3, Math.sin(k * Math.PI / 4) * 0.24]);      // 一根粗的圓管
          for (let k = 0; k < 8; k++) { const [x0, y0] = C8[k], [x1, y1] = C8[k + 1], m = [(x0 + x1) / 2 / 0.3, (y0 + y1) / 2 / 0.24], c = (t: number, x: number) => at(t, 0.6) + x * (0.6 + 0.4 * t); quad(W(a, ea + sg * c(TA, x0), pipe(TA) + y0), W(b, eb + sg * c(TB, x0), pipe(TB) + y0), W(b, eb + sg * c(TB, x1), pipe(TB) + y1), W(a, ea + sg * c(TA, x1), pipe(TA) + y1), [S[0] * m[0], m[1], S[2] * m[0]], PAINT, O4, 6); }
          if (pipe(TA) - 0.15 > top(TA)) { const m = ea + sg * at(TA, 0.6); box(a - 0.22, a + 0.22, m - 0.2, m + 0.2, top(TA), pipe(TA) - 0.15, 6); }
        } else {      // 路肩、W 形鋼護欄（南側照片）
          for (const [o0, h0, o1, h1, n] of [[0, 0, 2, -0.05, UP], [2, -0.05, 2.15, -0.5, S], [2.15, -0.5, 3.75, -0.5, UP], [3.75, -0.5, 3.9, 0.1, IN], [3.9, 0.1, 4.4, 0.1, UP], [4.4, 0.1, 4.4, -1.2, S]] as [number, number, number, number, P3][]) quad(W(a, ea + sg * o0, h0), W(b, eb + sg * o0, h0), W(b, eb + sg * o1, h1), W(a, ea + sg * o1, h1), n, PAINT, O4, 4);      // 路肩、水泥排水溝（南側照片護欄後面）
          const gAt = (d: number) => { const t = Math.min(1, d / 25); return -0.35 + 1.25 * t * t * (3 - 2 * t); }, g = gAt(a), gb = gAt(b);      // 接高架那一端收進來，對到高架護欄，不會前後錯開
          for (const [x0, y0, x1, y1, n] of [[0, 0.95, 0.14, 1.12, IN], [0.14, 1.12, 0.02, 1.27, IN], [0.02, 1.27, 0.14, 1.42, IN], [0.14, 1.42, 0, 1.6, IN]] as [number, number, number, number, P3][]) quad(W(a, ea + sg * (g + x0), y0), W(b, eb + sg * (gb + x0), y0), W(b, eb + sg * (gb + x1), y1), W(a, ea + sg * (g + x1), y1), n, PAINT, O4, 2, true);
          box(a - 0.12, a + 0.12, ea + sg * (g + 0.14) - 0.12, ea + sg * (g + 0.14) + 0.12, -0.8, 1.5, 2);
        }
      }
      if (br) { for (const [x0, y0, x1, y1] of [[-0.9, -1.6, 4.2, -2.1], [4.2, -2.1, 7, -GIRDER]]) for (const sg of [-1, 1]) { const ea = sg < 0 ? La : Ra, eb = sg < 0 ? Lb : Rb; quad(W(a, ea - sg * x0, y0), W(b, eb - sg * x0, y0), W(b, eb - sg * x1, y1), W(a, ea - sg * x1, y1), [0, -1, 0], PAINT, O4, 4, true); }      // 箱形梁：外側薄、往中間厚
        quad(W(a, La + 7, -GIRDER), W(b, Lb + 7, -GIRDER), W(b, Rb - 7, -GIRDER), W(a, Ra - 7, -GIRDER), [0, -1, 0], PAINT, O4, 4, true); quad(W(a, La, -0.3), W(b, Lb, -0.3), W(b, Rb, -0.3), W(a, Ra, -0.3), UP, 1, O4, 0, true); }
    }
    // 北側的護欄比洞壁窄 2～3 m：最後補一道矮牆，從護欄接到洞口的白邊，不會斷在半路
    if (p.north) for (const sg of [-1, 1]) { const e = sg < 0 ? left(F) : right(F), a = e, b = sg * (HW + 0.4); box(F - 0.9, F + 0.3, Math.min(a, b), Math.max(a, b), -0.8, 1.6, 3, PAINT, true); }
    // 往八里那條在路堤盡頭接成高架：每 40 m 一座寬的方形橋墩（北側照片）
    if (p.north) for (let d = 20; d < p.fill; d += 40) { const g = Math.min(...[-7, 0, 7].map((o) => { const q = W(d, o, 0); return portalGrade(q[0], q[2], d03GroundY(q[0], q[2]) ?? 0) - q[1]; })); if (g < -GIRDER - 1.5) { box(d - 2.4, d + 2.4, -7.2, 7.2, g - 1.5, -GIRDER - 1.1, 4, PAINT, true); box(d - 2.8, d + 2.8, -7.6, 7.6, -GIRDER - 1.1, -GIRDER, 4, PAINT); } }
    // ---- 標線：左邊黃線、右邊白線由路面材質畫；南側往八里的右邊畫斜紋
    if (!p.north && p.bi === 1) for (let d = F - 170; d < F - 8; d += 5) {
      const o0 = 11.6, K = 0.47, end = (e: number) => { let t = 0; while (t < 40 && o0 + K * t < right(e - t) - 0.9) t += 0.25; return t; }, A = end(d), B = end(d + 2.4); if (A < 2 || B < 2) continue;      // 照片上斜紋和行車方向只差二十幾度
      for (let k = 0; k < 4; k++) { const f = k / 4, g = (k + 1) / 4; quad(W(d - A * f, o0 + K * A * f, 0.05), W(d + 2.4 - B * f, o0 + K * B * f, 0.05), W(d + 2.4 - B * g, o0 + K * B * g, 0.05), W(d - A * g, o0 + K * A * g, 0.05), UP, PAINT, O4, 0); }
    }
    if (p.e === 0) for (let i = 0; i + 1 < ds.length; i++) quad(W(ds[i], -10.95, 0.05), W(ds[i + 1], -10.95, 0.05), W(ds[i + 1], -10.45, 0.05), W(ds[i], -10.45, 0.05), UP, PAINT, O4, 1);
    // ---- 牌子（圖在 S3_Signs.png：512 × 512，四格）。[u0, v0, u1, v1]
    const board = (d: number, o0: number, o1: number, h0: number, h1: number, uv: number[], legs: number[]) => {
      const q = u(d), OUT: P3 = [-q.dx, 0, -q.dz], g = (o: number) => { const c = W(d, o, 0); return portalGrade(c[0], c[2], d03GroundY(c[0], c[2]) ?? 0) - c[1] - 0.5; };
      quad(W(d - 0.08, o0, h0), W(d - 0.08, o1, h0), W(d - 0.08, o1, h1), W(d - 0.08, o0, h1), OUT, SIGN, [[uv[0], uv[3]], [uv[2], uv[3]], [uv[2], uv[1]], [uv[0], uv[1]]], 0, true);      // 從外面看：右邊是 o 大的那一側
      quad(W(d + 0.08, o0, h0), W(d + 0.08, o1, h0), W(d + 0.08, o1, h1), W(d + 0.08, o0, h1), [q.dx, 0, q.dz], PAINT, O4, 5); for (const o of legs) box(d + 0.1, d + 0.4, o - 0.16, o + 0.16, Math.min(-0.5, g(o)), h0 + 0.4, 2, PAINT, true);
    };
    if (!p.north && p.bi === 1) { const o = HW + 5.2; board(F - 6, o, o + 7.4, 6.8, 13.6, [0, 0, 0.5, 0.5], [o + 1, o + 6.4]); 
      const c = HW + 3.2, h = 8, r = 1.7, q = u(F - 9), n = 28; box(F - 8.9, F - 8.65, c - 0.13, c + 0.13, -0.5, h, 2, PAINT, true);      // 速限 80：圓牌
      for (let j = 0; j < n; j++) { const a = j / n * 2 * Math.PI, b = (j + 1) / n * 2 * Math.PI, m = (a + b) / 2, P = (t: number, k: number) => W(F - 9, c + Math.cos(t) * r * k, h + Math.sin(t) * r * k), T = (t: number, k: number) => [0.75 + Math.cos(t) * 0.232 * k, 0.25 - Math.sin(t) * 0.232 * k]; quad(P(a, 0), P(a, 1), P(b, 1), P(m, 0.5), [-q.dx, 0, -q.dz], SIGN, [T(a, 0), T(a, 1), T(b, 1), T(m, 0.5)], 0, true); }
      const hy = right(F - 26) + 3; for (const [r, h0, h1] of [[0.42, 0, 1.5], [0.55, 0.15, 0.3], [0.5, 1.5, 1.75], [0.25, 1.75, 2]]) box(F - 26 - r, F - 26 + r, hy - r, hy + r, h0 - 0.05, h1, 7); box(F - 26.2, F - 25.8, hy - 0.75, hy + 0.75, 0.95, 1.3, 7); }      // 紅色消防栓
    // ---- 路燈：位置照高架路面的光圈（沿路 64 m 一盞、左右錯開，離護欄 1.5 m），18 m 桿，和其他高架的燈桿同一個樣子
    for (const sg of [1, -1]) for (let s = -Math.ceil(F / 64) - 1; s <= F / 64 + 1; s++) {
      const d = (s * 64 + (sg * sgn > 0 ? 32 : 0)) * (p.e ? -1 : 1); if (d < 4 || d > F - 6) continue; const e = sg > 0 ? right(d) + 1.3 : left(d) - 1.3, y = 17.9;      // 立在護欄外側
     
      box(d - 0.18, d + 0.18, e - 0.18, e + 0.18, -1.4, y, 5, PAINT, true); box(d - 0.08, d + 0.08, Math.min(e, e - sg * 2.8), Math.max(e, e - sg * 2.8), y - 0.1, y + 0.06, 5); box(d - 0.35, d + 0.35, e - sg * 2.7 - 0.65, e - sg * 2.7 + 0.65, y - 0.12, y + 0.12, 9); LAMP_HEADS.push([...W(d, e - sg * 2.7, y), ...W(d, e, -1.4)]);
    }
    // ---- 北側右邊半坡上的擋土牆（北側照片）：牆面、牆頂壓邊
    if (p.north && p.bi === 0) for (let v = -236; v < -4; v += 4) {
      const g = (v: number) => { const q = W(F + v, WALL - 0.6, 0); return portalGrade(q[0], q[2], d03GroundY(q[0], q[2]) ?? 0) - q[1] - 1; }, a = F + v, b = a + 4, ga = g(v), gb = g(v + 4), ta = wallTop(v) + 0.3, tb = wallTop(v + 4) + 0.3; if (ta < ga + 1 && tb < gb + 1) continue;
      const q = u(a), IN: P3 = [q.dz, 0.05, -q.dx], A = Math.max(ta, ga), B = Math.max(tb, gb); quad(W(a, WALL, ga), W(b, WALL, gb), W(b, WALL + 0.5, B), W(a, WALL + 0.5, A), IN, PAINT, [[a, ga], [b, gb], [b, B], [a, A]], 8, true); quad(W(a, WALL + 0.5, A), W(b, WALL + 0.5, B), W(b, WALL + 3.6, B - 0.1), W(a, WALL + 3.6, A - 0.1), UP, PAINT, O4, 4, true);
    }
    if (p.north && p.bi === 0) {
      const g = F - 60, r = 17.6; for (const o of [-r, r]) box(g - 0.35, g + 0.35, o - 0.35, o + 0.35, -1, 17.5, 2, PAINT, true); for (const h of [15.4, 17.2]) box(g - 0.25, g + 0.25, -r, r, h, h + 0.35, 2, PAINT, true); for (let o = -r + 2.2; o < r; o += 4.4) box(g - 0.1, g + 0.1, o - 0.12, o + 0.12, 15.5, 17.4, 2);      // 門架
      board(F - 150, 18, 28, 6, 16.5, [0, 0.5, 0.5, 1], [20, 26]); board(F - 151, 25.2, 27.2, 7, 12, [0.5, 0.5, 0.7, 1], [26.2]); board(F - 40, 16.8, 18.8, 5, 10, [0.5, 0.5, 0.7, 1], [17.8]);
    }
  }
  return faces;
}

/** 貼在地上的路（街巷）跟著山坡走；落在新洞口、洞口外路面範圍裡的不畫（回傳 null） */
export function onSlope(x: number, y: number, z: number): number | null {
  let any = false; for (const l of L) { const a = portalAt(l, x, z); if (!a) continue; any = true; const [d, o] = a; if (d > -2 && d < l.p.F + 30 && Math.abs(o) < HW + 4 + (o > 0 ? hatchW(l.p, d - l.p.F) : 0)) return null; }
  if (!any) return y; const g = d03GroundY(x, z); if (g === null) return y; return y + portalGrade(x, z, g) - g;
}

/** 南側有一條小路原本橫過兩條台64（路面上面只有 6～9 m）：改成從兩管隧道上方的山坡繞過去。兩側離得夠遠的地方不動 */
/** 改過位置的路（樹不可以種在上面） */
export const MOVED: { p: Float32Array; hw?: number }[] = [];
/** 樹：洞口外的路面、洞口上方的草坡、改道的小路上不種（回傳 null）；其他的跟著整理過的山坡走。南側照片洞口四周是草坡，北側是矮的綠坡 */
export function treeAt(x: number, y: number, z: number): number | null {
  let any = false;
  for (const l of L) { const a = portalAt(l, x, z); if (!a) continue; any = true; const [d, o] = a, v = d - l.p.F, w = HW + (l.p.north ? 16 : 34); if (d > -12 && v < 6 && Math.abs(o) < HW + 9 + (o > 0 ? hatchW(l.p, v) : 0)) return null; if (v > -70 && v < 62 && Math.abs(o) < w) return null; if (l.p.north && d > -12 && v < 78 && o > (l.p.bi && v < 0 ? -HW - 16 : -HW - 45) && o < HW + 45) return null; }      // 北側照片：洞口上方的階梯坡、右邊的擋土牆上下都是矮的綠藤
  for (const m of MOVED) { const P = m.p, r = ((m.hw ?? 10) + 7) ** 2; for (let k = 0; k + 3 < P.length; k += 2) { const dx = P[k + 2] - P[k], dz = P[k + 3] - P[k + 1], t = Math.max(0, Math.min(1, ((x - P[k]) * dx + (z - P[k + 1]) * dz) / (dx * dx + dz * dz || 1))); if ((x - P[k] - dx * t) ** 2 + (z - P[k + 1] - dz * t) ** 2 < r) return null; } }      // 改道的路上不種樹（改道的地方可能離洞口很遠，所以先查這個）
  if (!any) return y;
  const g = d03GroundY(x, z) ?? y, r = y + portalGrade(x, z, g) - g;
  for (const l of L) { const a = portalAt(l, x, z); if (a && a[0] > l.p.F && Math.abs(a[1]) < HW + 14 && r - a[2] < archAt(Math.min(HW, Math.max(0, Math.abs(a[1]) - 12))) + 6) return null; }      // 土只蓋薄薄一層的地方：樹根、旁邊的樹冠會穿進隧道裡
  return r;
}
/** 旁邊那條路往外讓開（sd＝1 右邊、−1 左邊；clear＝離中心線至少多遠）：右邊讓開加寬的斜紋區，左邊讓開挖低的草坡，不會忽高忽低 */
function aside(l: { p: Float32Array; hw?: number }, B: (typeof L)[0], sd = 1, clear = HW + 15, far = HW + 40) {
  const P = l.p, w = (l.hw ?? 10) + 3; let any = false; for (let k = 0; k < P.length; k += 2) { const b = portalAt(B, P[k], P[k + 1]); if (b && b[0] > -20 && b[0] < B.p.F && b[1] * sd > HW && b[1] * sd < far) any = true; } if (!any) return;
  const o: number[] = []; for (let k = 0; k + 3 < P.length; k += 2) { const d = Math.hypot(P[k + 2] - P[k], P[k + 3] - P[k + 1]), m = portalAt(B, P[k], P[k + 1]) ? Math.max(1, Math.ceil(d / 8)) : 1; for (let i = 0; i < m; i++) o.push(P[k] + (P[k + 2] - P[k]) * i / m, P[k + 1] + (P[k + 3] - P[k + 1]) * i / m); } o.push(P[P.length - 2], P[P.length - 1]);
  const n = o.length / 2, S = new Float64Array(n); for (let k = 0; k < n; k++) { const b = portalAt(B, o[k * 2], o[k * 2 + 1]); if (b && b[0] > -40 && b[0] < B.p.F + 10 && b[1] * sd > HW) S[k] = Math.max(0, clear + w - b[1] * sd); }
  for (let i = 0; i < 40; i++) { const Q = S.slice(); for (let k = 1; k + 1 < n; k++) S[k] = Math.max(Q[k], (Q[k - 1] + Q[k + 1]) / 2 * 0.97); }
  const ux = -(B.z[10] - B.z[0]) * sd, uz = (B.x[10] - B.x[0]) * sd, q = Math.hypot(ux, uz); for (let k = 0; k < n; k++) { o[k * 2] += ux / q * S[k]; o[k * 2 + 1] += uz / q * S[k]; } l.p = Float32Array.from(o); MOVED.push(l);
}
/** 北側洞口外的山路：原本貼地橫過台64，新的引道和填土把它切成兩截（路端斜斜斷在草地上）。改成往北 110 m，從兩座高架底下穿過去（離橋墩 26 m 以上），再接回西邊原來的路。
    from、to＝原本那條路上換掉的那一段的兩端；ERASED＝原本畫在地面上的那一段，roads.py 把它從道路圖裡擦掉（<輸出>/roads_erase.json） */
const REROUTE = [{ from: [-1403, 11037], to: [-1600, 11088], via: [-1427, 11034, -1455, 11040, -1492, 11064, -1530, 11085, -1566, 11091] }];
export const ERASED: { p: number[]; r: number; all?: number }[] = [];
function reroute(lines: { p: Float32Array; hw?: number }[]): number {
  let n = 0;
  for (const R of REROUTE) for (const l of lines) {
    const P = l.p, at = (q: number[]) => { let b = 25, i = -1; for (let k = 0; k < P.length; k += 2) { const d = Math.hypot(P[k] - q[0], P[k + 1] - q[1]); if (d < b) { b = d; i = k / 2; } } return i; }, a = at(R.from), b = at(R.to); if (a < 0 || b < 0 || a >= b) continue;
    const o = [P[a * 2], P[a * 2 + 1], ...R.via, P[b * 2], P[b * 2 + 1]]; for (let i = 0; i < 3; i++) { const q = o.slice(0, 2); for (let k = 0; k + 3 < o.length; k += 2) for (const t of [0.25, 0.75]) q.push(o[k] + (o[k + 2] - o[k]) * t, o[k + 1] + (o[k + 3] - o[k + 1]) * t); q.push(o[o.length - 2], o[o.length - 1]); o.splice(0, o.length, ...q); }
    ERASED.push({ p: Array.from(P.slice(a * 2, b * 2 + 2)), r: (l.hw ?? 10) + 8 }); l.p = Float32Array.from([...P.slice(0, a * 2), ...o, ...P.slice(b * 2 + 2)]); MOVED.push(l); n++;
  }
  return n;
}
export function detour(lines: { p: Float32Array }[]): string {
  const A = L.find((l) => l.p.bi === 0 && l.p.e === 1)!, B = L.find((l) => l.p.bi === 1 && l.p.e === 0)!, B0 = B, need = (c: number[]) => Math.max(A.p.F + 66 - c[4], B0.p.F + 66 - c[5]); let n = 0; const nr = reroute(lines);
  const loc = (x: number, z: number) => { const a = portalAt(A, x, z), b = portalAt(B, x, z); return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, a[1], b[1], a[0], b[0]] : null; };
  for (const l of lines) {
    const P = l.p; let cross = false; for (let k = 0; k < P.length; k += 2) { const c = loc(P[k], P[k + 1]); if (c && c[0] > 0 && c[0] < B.p.F && (Math.abs(c[2]) < HW || Math.abs(c[3]) < HW)) cross = true; } if (!cross) { aside(l, B); aside(l, A, -1, HW + 62, HW + 90); continue; } n++; let UP = 0; for (let k = 0; k < P.length; k += 2) { const c = loc(P[k], P[k + 1]); if (c && c[0] > -60 && (Math.abs(c[2]) < HW + 24 || Math.abs(c[3]) < HW + 24)) UP = Math.max(UP, need(c)); }
    const o: number[] = []; for (let k = 0; k + 3 < P.length; k += 2) { const d = Math.hypot(P[k + 2] - P[k], P[k + 3] - P[k + 1]), m = loc(P[k], P[k + 1]) ? Math.max(1, Math.ceil(d / 8)) : 1; for (let i = 0; i < m; i++) o.push(P[k] + (P[k + 2] - P[k]) * i / m, P[k + 1] + (P[k + 3] - P[k + 1]) * i / m); } o.push(P[P.length - 2], P[P.length - 1]);
    const q = B, ux = (q.x[20] - q.x[0]) / Math.hypot(q.x[20] - q.x[0], q.z[20] - q.z[0]), uz = (q.z[20] - q.z[0]) / Math.hypot(q.x[20] - q.x[0], q.z[20] - q.z[0]);
    for (let k = 0; k < o.length; k += 2) { const c = loc(o[k], o[k + 1]); if (!c) continue; const t = Math.min(1, Math.max(0, (135 - Math.abs(c[1])) / 70)), w = t * t * (3 - 2 * t) * UP; o[k] += ux * w; o[k + 1] += uz * w; }
    for (let i = 0; i < 24; i++) { const q = o.slice(); for (let k = 2; k + 3 < o.length; k += 2) if (loc(q[k], q[k + 1])) { o[k] = (q[k - 2] + 2 * q[k] + q[k + 2]) / 4; o[k + 1] = (q[k - 1] + 2 * q[k + 1] + q[k + 3]) / 4; } }      // 轉角磨圓
    l.p = Float32Array.from(o); MOVED.push(l); aside(l, B); aside(l, A, -1, HW + 62, HW + 90);
    // 讓開之後會留下折角：再磨圓；原本畫在地面上、離新路 8 m 以上的那一段擦掉（不然山坡上還有一條被台64 切斷的舊路）
    const v: number[] = [], Z = l.p; let left = 0; for (let k = 0; k + 3 < Z.length; k += 2) { const d = Math.hypot(Z[k + 2] - Z[k], Z[k + 3] - Z[k + 1]); if (!loc(Z[k], Z[k + 1])) { v.push(Z[k], Z[k + 1]); left = 0; continue; } for (; left < d; left += 6) v.push(Z[k] + (Z[k + 2] - Z[k]) * left / d, Z[k + 1] + (Z[k + 3] - Z[k + 1]) * left / d); left -= d; } v.push(Z[Z.length - 2], Z[Z.length - 1]);
    for (let i = 0; i < 24; i++) { const q = v.slice(); for (let k = 2; k + 3 < v.length; k += 2) if (loc(q[k], q[k + 1])) { v[k] = (q[k - 2] + 2 * q[k] + q[k + 2]) / 4; v[k + 1] = (q[k - 1] + 2 * q[k + 1] + q[k + 3]) / 4; } } l.p = Float32Array.from(v);
    const far = (x: number, z: number) => { let b = 1e9; for (let k = 0; k + 3 < v.length; k += 2) { const dx = v[k + 2] - v[k], dz = v[k + 3] - v[k + 1], t = Math.max(0, Math.min(1, ((x - v[k]) * dx + (z - v[k + 1]) * dz) / (dx * dx + dz * dz || 1))); b = Math.min(b, Math.hypot(x - v[k] - dx * t, z - v[k + 1] - dz * t)); } return b; }, gone: number[] = [];
    for (let k = 0; k + 3 < P.length; k += 2) { const n = Math.max(1, Math.ceil(Math.hypot(P[k + 2] - P[k], P[k + 3] - P[k + 1]) / 2)); for (let i = 0; i < n; i++) { const x = P[k] + (P[k + 2] - P[k]) * i / n, z = P[k + 1] + (P[k + 3] - P[k + 1]) * i / n; if (far(x, z) > 8) gone.push(x, z); } }
    if (gone.length > 4) ERASED.push({ p: gone, r: ((l as any).hw ?? 10) + 8, all: 1 });
  }
  return `南側橫過洞口的小路改道 ${n} 條；北側從高架底下穿過去 ${nr} 條`;
}
