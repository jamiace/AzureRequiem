import { D03_RUNWAYS, D03_TAXIWAYS, D03_APRONS } from './d03Airports';
import { onAirportPavement } from './d03AirportMask';
/**
 * 46.13（ROG：桃園機場的滑行道、停機坪像沙丘一樣起伏——高程資料在機場裡有起伏，真實機場是平的）：
 * 地形高度格點在機場鋪面上（跑道、滑行道含路肩、停機坪）改成每座機場一個平面（鋪面上格點的最小平方平面），
 * 鋪面外 240 m 內平滑接回原地形。地形網格、碰撞、樹、建築全部用同一份高度（直接改高度格點）。
 */
const R = 240, G = 16;
interface Ap { cx: number; cz: number; bb: number[]; plane: number[] | null; df?: { x0: number; z0: number; nx: number; nz: number; d: Float32Array } }
let APS: Ap[] | null = null;
function airports(): Ap[] {
  if (APS) return APS;
  const list: Ap[] = [];
  const pts = (P: number[]) => { const o: [number, number][] = []; for (let k = 0; k < P.length; k += 2) o.push([P[k], P[k + 1]]); return o; };
  const all: [number, number][][] = [...D03_RUNWAYS.map((r) => pts(r.p)), ...D03_TAXIWAYS.map(pts), ...D03_APRONS.map(pts)];
  for (const r of D03_RUNWAYS) {
    const p = pts(r.p), cx = p.reduce((s, q) => s + q[0], 0) / p.length, cz = p.reduce((s, q) => s + q[1], 0) / p.length;
    let a = list.find((A) => Math.hypot(A.cx - cx, A.cz - cz) < 9000);
    if (!a) { a = { cx, cz, bb: [1e9, 1e9, -1e9, -1e9], plane: null }; list.push(a); }
  }
  for (const L of all) for (const [x, z] of L) {
    let best: Ap | null = null, bd = 14000;
    for (const A of list) { const d = Math.hypot(A.cx - x, A.cz - z); if (d < bd) { bd = d; best = A; } }
    if (best) { best.bb[0] = Math.min(best.bb[0], x); best.bb[1] = Math.min(best.bb[1], z); best.bb[2] = Math.max(best.bb[2], x); best.bb[3] = Math.max(best.bb[3], z); }
  }
  return (APS = list);
}
/** 鋪面距離場（16 m 格、兩趟 chamfer）：ROG 第三輪觀察到載入後 5 秒卡頓，原本每個格點各掃一次 31×31 格太慢 */
function distField(A: Ap) {
  if (A.df) return A.df;
  const x0 = A.bb[0] - R - G, z0 = A.bb[1] - R - G, nx = Math.ceil((A.bb[2] - A.bb[0] + 2 * R + 2 * G) / G) + 1, nz = Math.ceil((A.bb[3] - A.bb[1] + 2 * R + 2 * G) / G) + 1;
  const d = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) d[j * nx + i] = onAirportPavement(x0 + (i + 0.5) * G, z0 + (j + 0.5) * G) ? 0 : 1e9;
  const D1 = G, D2 = G * Math.SQRT2;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; let v = d[k];
    if (i > 0) v = Math.min(v, d[k - 1] + D1); if (j > 0) { v = Math.min(v, d[k - nx] + D1); if (i > 0) v = Math.min(v, d[k - nx - 1] + D2); if (i < nx - 1) v = Math.min(v, d[k - nx + 1] + D2); } d[k] = v; }
  for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; let v = d[k];
    if (i < nx - 1) v = Math.min(v, d[k + 1] + D1); if (j < nz - 1) { v = Math.min(v, d[k + nx] + D1); if (i < nx - 1) v = Math.min(v, d[k + nx + 1] + D2); if (i > 0) v = Math.min(v, d[k + nx - 1] + D2); } d[k] = v; }
  return (A.df = { x0, z0, nx, nz, d });
}
function dist(A: Ap, x: number, z: number): number {
  const F = distField(A), i = Math.floor((x - F.x0) / G), j = Math.floor((z - F.z0) / G);
  if (i < 0 || j < 0 || i >= F.nx || j >= F.nz) return 1e9;
  return F.d[j * F.nx + i];
}
/** 一組高度格點（x0、z0 起點、step 格距、nx × nz、列優先 z 一列）：get/set 讀寫遊戲高度 */
export function flattenAirports(x0: number, z0: number, step: number, nx: number, nz: number, get: (k: number) => number, set: (k: number, h: number) => void) {
  for (const A of airports()) {
    const bx0 = A.bb[0] - R, bz0 = A.bb[1] - R, bx1 = A.bb[2] + R, bz1 = A.bb[3] + R;
    const i0 = Math.max(0, Math.ceil((bx0 - x0) / step)), i1 = Math.min(nx - 1, Math.floor((bx1 - x0) / step));
    const j0 = Math.max(0, Math.ceil((bz0 - z0) / step)), j1 = Math.min(nz - 1, Math.floor((bz1 - z0) / step));
    if (i0 > i1 || j0 > j1) continue;
    const D: [number, number][] = [];
    // 最小平方平面 h = a + b·dx + c·dz（只用鋪面上的格點）；同一座機場跨兩組格點時沿用第一組的平面
    let s1 = 0, sx = 0, sz = 0, sxx = 0, sxz = 0, szz = 0, sh = 0, sxh = 0, szh = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = x0 + i * step, z = z0 + j * step, d = dist(A, x, z); if (d >= R) continue;
      const k = j * nx + i; D.push([k, d]);
      if (d === 0) { const h = get(k), dx = x - A.cx, dz = z - A.cz; s1++; sx += dx; sz += dz; sxx += dx * dx; sxz += dx * dz; szz += dz * dz; sh += h; sxh += dx * h; szh += dz * h; }
    }
    if (!A.plane && s1 >= 6) {
      const M = [[s1, sx, sz], [sx, sxx, sxz], [sz, sxz, szz]], v = [sh, sxh, szh];
      const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const dm = det(M);
      if (Math.abs(dm) > 1e-6) A.plane = [0, 1, 2].map((c) => det(M.map((row, r) => row.map((e, q) => (q === c ? v[r] : e)))) / dm);
    }
    if (!A.plane) continue;
    const [pa, pb, pc] = A.plane;
    for (const [k, d] of D) {
      const i = k % nx, j = (k - i) / nx, x = x0 + i * step, z = z0 + j * step;
      const t = d <= 0 ? 0 : Math.min(1, d / R), w = t * t * (3 - 2 * t);
      set(k, (pa + pb * (x - A.cx) + pc * (z - A.cz)) * (1 - w) + get(k) * w);
    }
  }
}
