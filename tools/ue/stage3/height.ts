// 第三關匯出：地面高度格與離岸距離（AzrStage3Actor 用：飛機離地高度、撞地、海面的岸邊）。高度直接從畫出來的三角形取，和看到的地面同一份
import * as fs from 'fs';
import * as THREE from 'three';
import { Sdf, sdfAt } from './ground';
const STEP = 24;
/** box：網頁座標 [x0, z0, x1, z1]。檔案格式見 AzrStage3Actor.cpp 的 LoadHeights */
export function saveHeights(ground: THREE.Mesh[], S: Sdf, box: number[], file: string) {
  const [x0, z0, x1, z1] = box, NN = Math.floor((z1 - z0) / STEP) + 1, NE = Math.floor((x1 - x0) / STEP) + 1, H = new Float32Array(NN * NE).fill(NaN);      // 列 j＝東、行 i＝北（北＝−z）
  for (const m of ground) {
    const g = m.geometry, P = g.getAttribute('position').array as Float32Array, I = g.getIndex()!.array, ox = m.position.x, oz = m.position.z;
    g.computeBoundingBox(); const b = g.boundingBox!; if (b.max.x + ox < x0 || b.min.x + ox > x1 || b.max.z + oz < z0 || b.min.z + oz > z1) continue;
    for (let t = 0; t < I.length; t += 3) {
      const [a, c, d] = [I[t] * 3, I[t + 1] * 3, I[t + 2] * 3], ax = P[a] + ox, az = P[a + 2] + oz, bx = P[c] + ox, bz = P[c + 2] + oz, cx = P[d] + ox, cz = P[d + 2] + oz, D = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(D) < 1e-6) continue;
      const j0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / STEP)), j1 = Math.min(NE - 1, Math.floor((Math.max(ax, bx, cx) - x0) / STEP));
      const i0 = Math.max(0, Math.ceil((z1 - Math.max(az, bz, cz)) / STEP)), i1 = Math.min(NN - 1, Math.floor((z1 - Math.min(az, bz, cz)) / STEP));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = x0 + j * STEP, z = z1 - i * STEP, u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / D, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / D, w = 1 - u - v;
        if (u < -1e-4 || v < -1e-4 || w < -1e-4) continue;
        const y = u * P[a + 1] + v * P[c + 1] + w * P[d + 1], o = j * NN + i; if (!(H[o] >= y)) H[o] = y;
      }
    }
  }
  // 離岸距離：|值| < 120 m 用原本的距離圖（1 m 一格），更遠的用格子算（兩趟掃描，誤差約 2%）
  const near = new Float32Array(NN * NE), F = new Float32Array(NN * NE).fill(1e9);
  for (let j = 0; j < NE; j++) for (let i = 0; i < NN; i++) { const o = j * NN + i, s = sdfAt(S, x0 + j * STEP, z1 - i * STEP); near[o] = s; if (Math.abs(s) < 120) F[o] = Math.abs(s); }
  const q = Math.SQRT2 * STEP, k5 = Math.sqrt(5) * STEP, off = [[-1, 0, STEP], [0, -1, STEP], [-1, -1, q], [1, -1, q], [-2, -1, k5], [2, -1, k5], [-1, -2, k5], [1, -2, k5]];
  for (const s of [1, -1]) for (let jj = 0; jj < NE; jj++) for (let ii = 0; ii < NN; ii++) {
    const j = s > 0 ? jj : NE - 1 - jj, i = s > 0 ? ii : NN - 1 - ii, o = j * NN + i;
    for (const [a, b, c] of off) { const y = j + b * s, x = i + a * s; if (y >= 0 && x >= 0 && y < NE && x < NN) F[o] = Math.min(F[o], F[y * NN + x] + c); }
  }
  const out = Buffer.alloc(36 + NN * NE * 4); out.write('S3H1', 0, 'latin1'); out.writeInt32LE(NN, 4); out.writeInt32LE(NE, 8); out.writeDoubleLE(-z1, 12); out.writeDoubleLE(x0, 20); out.writeDoubleLE(STEP, 28);
  let sea = 0, none = 0, top = 0;
  for (let o = 0; o < NN * NE; o++) {
    const land = near[o] > 0; if (!land) sea++; else if (Number.isNaN(H[o])) none++; else top = Math.max(top, H[o]);
    out.writeInt16LE(land && !Number.isNaN(H[o]) ? Math.round(H[o] * 10) : 0, 36 + o * 2);
    out.writeInt16LE(Math.round(Math.min(30000, F[o])) * (land ? -1 : 1), 36 + (NN * NE + o) * 2);
  }
  fs.writeFileSync(file, out); return `高度格 ${NN}×${NE}、水面 ${(100 * sea / NN / NE).toFixed(1)}%、陸地沒有高度 ${none} 格、最高 ${top.toFixed(0)} m`;
}
