import { MOUTH_N, MOUTH_B64 } from './d03MouthPts';

/**
 * 46.50（導演：河保留河水色，河口往海漸變成海的藍，不要色差線）：內陸水面離海（沿水面量）≤ 1200 m 的點（tools/d03_water/mouth_blend.py）。
 *   mouthSea(x, z)：0（河水色）～ 1（海色）；只有和海連通的水體附近才有值。水面網格的頂點用它做 aSea 屬性。
 */
const CELL = 128, MAXD = 1200;
let HASH: Map<number, number[]> | null = null, PX: Int16Array, PD: Uint8Array;
function hash() {
  if (HASH) return HASH;
  const s = atob(MOUTH_B64), u = new Uint8Array(s.length); for (let k = 0; k < s.length; k++) u[k] = s.charCodeAt(k);
  PX = new Int16Array(u.buffer, 0, MOUTH_N * 2); PD = u.subarray(MOUTH_N * 4);
  HASH = new Map();
  for (let k = 0; k < MOUTH_N; k++) { const key = Math.floor(PX[k * 2] * 8 / CELL) * 65536 + Math.floor(PX[k * 2 + 1] * 8 / CELL); let a = HASH.get(key); if (!a) HASH.set(key, (a = [])); a.push(k); }
  return HASH;
}
/** 最近一點的「沿水面到海的距離」＋到那點的直線距離；附近（~250 m）沒有點回傳 Infinity */
function mouthDist(x: number, z: number): number {
  const H = hash(), ci = Math.floor(x / CELL), cj = Math.floor(z / CELL); let best = Infinity;
  for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
    const a = H.get((ci + di) * 65536 + cj + dj); if (!a) continue;
    for (const k of a) { const d = PD[k] * 8 + Math.hypot(PX[k * 2] * 8 - x, PX[k * 2 + 1] * 8 - z); if (d < best) best = d; }
  }
  return best;
}
export function mouthSea(x: number, z: number): number {
  const d = mouthDist(x, z); if (d >= MAXD) return 0;
  const t = d / MAXD; return 1 - t * t * (3 - 2 * t);
}
/** 方塊 (x0, z0)–(x1, z1) 裡有沒有河口漸變的點（水面網格要切細，漸變才平順） */
export function mouthIn(x0: number, z0: number, x1: number, z1: number): boolean {
  const H = hash();
  for (let cj = Math.floor(z0 / CELL); cj <= Math.floor(z1 / CELL); cj++) for (let ci = Math.floor(x0 / CELL); ci <= Math.floor(x1 / CELL); ci++) if (H.has(ci * 65536 + cj)) return true;
  return false;
}
/** 幾何的每個頂點算 aSea（一維屬性） */
export function seaAttr(pos: ArrayLike<number>): Float32Array {
  const n = pos.length / 3, a = new Float32Array(n);
  for (let k = 0; k < n; k++) a[k] = mouthSea(pos[k * 3], pos[k * 3 + 2]);
  return a;
}
