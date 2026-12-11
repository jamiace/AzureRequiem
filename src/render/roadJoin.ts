import { d03Struct } from '../world/d03Geo';
import { D03_TUNNELS, D03_TUNNEL_GY } from '../world/d03Tunnels';
import { groundHeight } from '../world/terrain';
import { d03GroundY } from './d03Ground';
import { mainApproachY } from '../world/d03MainProfile';

/**
 * 46.55（導演：七條主要道路全程接好，不要有台階、斷頭）：地面立體路面（OuterRoads）接到高架／隧道／洞口引道（Viaducts）時，
 *   接點的路面高要和對方一樣。這裡用和 Viaducts 相同的算法算對方的路面高，OuterRoads 在路的兩端 30～60 m 內漸變過去。
 *   tools/d03_roads/audit_main_roads.ts 也用這幾個函式（檢查與畫面同一套）。
 */
const gy = (x: number, z: number, fb: number) => { const g = d03GroundY(x, z); return g === null ? fb : g; };
/** 46.55：高架線第 k 段是否已落地（兩端離地 < 0.6 m：Viaducts.line 畫成貼地路面） */
export function structHug(P: ArrayLike<number>, k: number): boolean {
  const n = P.length / 4; if (k < 0 || k >= n - 1) return false;
  return P[k * 4 + 2] - P[k * 4 + 3] < 0.6 && P[k * 4 + 6] - P[k * 4 + 7] < 0.6;
}
/** 46.55：高架線第 k 點的左右方向（相鄰兩點的方向，同 Viaducts.line） */
function structSide(P: ArrayLike<number>, k: number): [number, number] {
  const n = P.length / 4, a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
  let dx = P[b * 4] - P[a * 4], dz = P[b * 4 + 1] - P[a * 4 + 1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
  return [-dz, dx];
}
/** 46.55：貼地段在第 k 點的路面高。接架高段的那一點用架高段的高（原本貼地段照地面 + 0.06、架高段照橋面，交界差 0.3～0.5 m） */
export function structHugVertexY(P: ArrayLike<number>, w: number, k: number, seg: number): number {
  const other = k === seg ? seg - 1 : seg + 1, n = P.length / 4;
  if (other >= 0 && other < n - 1 && !structHug(P, other)) return Math.max(P[k * 4 + 2], P[k * 4 + 3] + 0.1);
  const [sx, sz] = structSide(P, k), x = P[k * 4], z = P[k * 4 + 1], g = P[k * 4 + 3], hw = w / 2;
  // 46.55：線的頭尾（接地面道路、畫在地形上的路的地方）：路面中心貼地面中心（兩側取平均在凹形斷面上會比接著的路高 0.3～0.4 m）
  if (k === 0 || k === n - 1) return Math.max(g, gy(x, z, g)) + 0.06;
  return (Math.max(g, gy(x + sx * hw, z + sz * hw, g)) + Math.max(g, gy(x - sx * hw, z - sz * hw, g))) / 2 + 0.06;
}
/** 46.55：高架線第 i 段、段內比例 t 的路面中心高（同 Viaducts.line） */
export function structSurfaceY(P: ArrayLike<number>, w: number, i: number, t: number): number {
  const n = P.length / 4; i = Math.max(0, Math.min(i, n - 2));
  if (structHug(P, i)) { const a = structHugVertexY(P, w, i, i), b = structHugVertexY(P, w, i + 1, i); return a + (b - a) * t; }
  const a = Math.max(P[i * 4 + 2], P[i * 4 + 3] + 0.1), b = Math.max(P[i * 4 + 6], P[i * 4 + 7] + 0.1);
  return a + (b - a) * t;
}
/** 46.55：大條隧道洞口外的引道（Viaducts.buildTunnel 的 ap）：離洞口 d 公尺、總長 tot 處的路面中心高 */
export function approachY(bi: number, e: number, x: number, z: number, d: number, tot: number): number {
  const T = D03_TUNNELS[bi], P = T.pts, n = P.length / 3, yP = P[(e ? n - 1 : 0) * 3 + 2];
  const g = (d03GroundY(x, z) ?? groundHeight(x, z)) + 0.3;      // 46.55：中心線上：挖開段與一般段的地面取法相同
  const k = d >= 60 ? 1 : (1 - Math.cos((d / 60) * Math.PI)) / 2;
  let y = yP + (g - yP) * k; if (d > 8) y = Math.max(y, g);
  const md = mainApproachY(bi, e, d, y, tot); if (md !== null) return md;      // 46.xx：主要道路的設計縱斷面（d03MainProfile.ts）
  return y - 0.7 * Math.max(0, Math.min(1, (d - (tot - 16)) / 16));
}

// ------------------------------------------------------------ 接點查詢
type Seg = { k: 0 | 1 | 2; o: number; i: number; ax: number; az: number; bx: number; bz: number; hw: number };      // 46.55：k：0 高架、1 隧道、2 引道（o = 線號或隧道號×2+端）
let IDX: Map<number, Seg[]> | null = null;
const G = 64, key = (a: number, b: number) => (a + 5000) * 10000 + (b + 5000);
let AP: { bi: number; e: number; q: number[]; cum: number[] }[] = [];
/** 46.55：工具用：高架資料改過之後重建索引 */
export function structJoinReset() { IDX = null; AP = []; }
function index() {
  if (IDX) return IDX;
  const M = new Map<number, Seg[]>();
  const add = (s: Seg) => { const r = s.hw + 8;
    for (let a = Math.floor((Math.min(s.ax, s.bx) - r) / G); a <= Math.floor((Math.max(s.ax, s.bx) + r) / G); a++) for (let b = Math.floor((Math.min(s.az, s.bz) - r) / G); b <= Math.floor((Math.max(s.az, s.bz) + r) / G); b++) { const k = key(a, b); let l = M.get(k); if (!l) M.set(k, (l = [])); l.push(s); } };
  d03Struct().lines.forEach((l, li) => { const P = l.pts, n = P.length / 4; if (l.kind === 1) return;
    for (let i = 0; i + 1 < n; i++) add({ k: 0, o: li, i, ax: P[i * 4], az: P[i * 4 + 1], bx: P[i * 4 + 4], bz: P[i * 4 + 5], hw: l.w / 2 }); });
  D03_TUNNELS.forEach((T, bi) => { const P = T.pts, n = P.length / 3;
    for (let i = 0; i + 1 < n; i++) add({ k: 1, o: bi, i, ax: P[i * 3], az: P[i * 3 + 1], bx: P[i * 3 + 3], bz: P[i * 3 + 4], hw: T.w / 2 });
    const ap = (T as { ap?: number[][] }).ap;
    if (bi >= D03_TUNNEL_GY && ap) for (const e of [0, 1]) { const Q = ap[e]; if (!Q || Q.length < 4) continue;
      const cum = [0]; for (let i = 2; i < Q.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(Q[i] - Q[i - 2], Q[i + 1] - Q[i - 1]));
      if (cum[cum.length - 1] < 10) continue;
      const ai = AP.length; AP.push({ bi, e, q: Q, cum });
      for (let i = 0; i + 3 < Q.length; i += 2) add({ k: 2, o: ai, i: i / 2, ax: Q[i], az: Q[i + 1], bx: Q[i + 2], bz: Q[i + 3], hw: T.w / 2 }); } });
  IDX = M; return M;
}
function surf(s: Seg, t: number): number {
  if (s.k === 0) { const l = d03Struct().lines[s.o]; return structSurfaceY(l.pts, l.w, s.i, t); }
  if (s.k === 1) { const P = D03_TUNNELS[s.o].pts; return P[s.i * 3 + 2] + (P[s.i * 3 + 5] - P[s.i * 3 + 2]) * t; }
  const A = AP[s.o], d = A.cum[s.i] + (A.cum[s.i + 1] - A.cum[s.i]) * t;
  return approachY(A.bi, A.e, s.ax + (s.bx - s.ax) * t, s.az + (s.bz - s.az) * t, d, A.cum[A.cum.length - 1]);
}
/** 46.55：這個段落是不是所屬那條線的頭或尾（t = 0 / 1 那一端），是的話回傳端點座標 */
function segEnd(s: Seg, end: 0 | 1): [number, number] | null {
  const last = s.k === 0 ? d03Struct().lines[s.o].pts.length / 4 - 2 : s.k === 1 ? D03_TUNNELS[s.o].pts.length / 3 - 2 : AP[s.o].cum.length - 2;
  if (end === 0 && s.i === 0) return [s.ax, s.az];
  if (end === 1 && s.i === last) return [s.bx, s.bz];
  return null;
}
/**
 * 地面路面的端點 (x, z)（路面半寬 hw、目前路面中心高 y0）接到的高架／隧道／引道路面高：
 *   對方的端點在 3.5 m 內（頭尾相接，高差 maxDyEnd 內），或這一點落在對方的路面上（半寬內，高差 maxDy 內）。沒有回傳 null。
 */
export function structAnchorY(x: number, z: number, y0: number, maxDy = 3.5, maxDyEnd = 10): number | null {
  const l = index().get(key(Math.floor(x / G), Math.floor(z / G))); if (!l) return null;
  let best: number | null = null, bd = Infinity;
  for (const s of l) {
    for (const e of [0, 1] as const) { const p = segEnd(s, e); if (!p) continue; const d = Math.hypot(p[0] - x, p[1] - z); if (d > 3.5) continue;
      const y = surf(s, e), dy = Math.abs(y - y0); if (dy <= maxDyEnd && d * 0.5 + dy < bd) { bd = d * 0.5 + dy; best = y; } }
    const dx = s.bx - s.ax, dz = s.bz - s.az, L2 = dx * dx + dz * dz || 1e-9, rt = ((x - s.ax) * dx + (z - s.az) * dz) / L2, t = Math.max(0, Math.min(1, rt));
    if ((rt < 0 && !segEnd(s, 0)) || (rt > 1 && !segEnd(s, 1))) continue;      // 46.55：投影落在這一段外面：由前後那一段算（不用夾到段端的高度）
    const d = Math.hypot(s.ax + dx * t - x, s.az + dz * t - z); if (d > s.hw - 0.3) continue;
    const y = surf(s, t), dy = Math.abs(y - y0); if (dy <= maxDy && 2 + dy < bd) { bd = 2 + dy; best = y; }
  }
  return best;
}
