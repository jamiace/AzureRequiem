// 第三關匯出：地面高度格與離岸距離（AzrStage3Actor 用：飛機離地高度、撞地、海面的岸邊）。高度直接從畫出來的三角形取，和看到的地面同一份
import * as fs from 'fs';
import * as THREE from 'three';
import { Sdf, sdfAt } from './ground';
import { DESTRUCT } from '../../../src/world/destruct';
/** box：網頁座標 [x0, z0, x1, z1]。檔案格式見 AzrStage3Actor.cpp 的 LoadHeights */
export function saveHeights(ground: THREE.Mesh[], S: Sdf, box: number[], file: string, STEP = 24) {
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
/** 建築外形和屋頂高度（撞樓、掃射用）。檔案：'S3R2'、棟數、點數（int32）；每棟：北邊最小、東邊最小（float，m）、底、頂（float，m）、點的起點（int32）、點數（uint16）、塊內第幾棟（uint16）；點：離這兩個最小值多遠（uint16×2，0.05 m）；每棟的塊號 i、j（int8×2）；每棟在網頁版 d03 結構檔的編號（int32） */
export function saveRoofs(S: { bStart: Int32Array; bCount: Int32Array; bBase: Float32Array; bH: Float32Array; bPts: Float32Array }, list: Record<string, number[]>, file: string) {
  const slot: Int32Array = (DESTRUCT as any).bSlot, back = new Map<number, number>(); for (let i = 0; i < slot.length; i++) if (slot[i] >= 0) back.set(slot[i], i);
  const B: [number, number, number, number][] = []; let np = 0, lost = 0;
  for (const [tile, l] of Object.entries(list)) { const [i, j] = tile.replace(/m/g, '-').split('_').map(Number); l.forEach((s, k) => { const b = back.get(s); if (b === undefined) { lost++; return; } B.push([b, k + 1, i, j]); np += S.bCount[b]; }); }
  const out = Buffer.alloc(12 + B.length * 30 + np * 4), P0 = 12 + B.length * 24, T0 = P0 + np * 4, W0 = T0 + B.length * 2; out.write('S3R2', 0, 'latin1'); out.writeInt32LE(B.length, 4); out.writeInt32LE(np, 8); let o = 0, wide = 0;
  B.forEach(([b, id, ti, tj], n) => {
    const s = S.bStart[b] * 2, c = S.bCount[b]; let n0 = 1e9, e0 = 1e9; for (let k = 0; k < c; k++) { e0 = Math.min(e0, S.bPts[s + k * 2]); n0 = Math.min(n0, -S.bPts[s + k * 2 + 1]); }
    const q = 12 + n * 24; out.writeFloatLE(n0, q); out.writeFloatLE(e0, q + 4); out.writeFloatLE(S.bBase[b], q + 8); out.writeFloatLE(S.bBase[b] + S.bH[b], q + 12); out.writeInt32LE(o, q + 16); out.writeUInt16LE(c, q + 20); out.writeUInt16LE(id, q + 22);
    for (let k = 0; k < c; k++, o++) { const u = Math.round((-S.bPts[s + k * 2 + 1] - n0) * 20), v = Math.round((S.bPts[s + k * 2] - e0) * 20); if (u > 65535 || v > 65535) wide++; out.writeUInt16LE(Math.min(65535, u), P0 + o * 4); out.writeUInt16LE(Math.min(65535, v), P0 + o * 4 + 2); }
    out.writeInt8(ti, T0 + n * 2); out.writeInt8(tj, T0 + n * 2 + 1); out.writeInt32LE(b, W0 + n * 4);
  });
  fs.writeFileSync(file, out); return `屋頂資料 ${B.length} 棟、${np} 點、找不到 ${lost} 棟、太寬 ${wide} 點、${(out.length / 1e6).toFixed(1)} MB`;
}
