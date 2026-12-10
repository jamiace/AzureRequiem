// 45.98：build_d03_arena_viaducts.py 的中間步驟：節點（float32 x, z）→ 遊戲的地面高（同 d03_bld_merge.ts）＋ 是否落在原本的高架上
import * as fs from 'fs';
import { setTerrainMap, terrainHeightSigned, visualHeight } from '../../src/world/terrain';
import { d03Struct } from '../../src/world/d03Geo';
setTerrainMap('D03');
const dir = process.argv[2];
const b = fs.readFileSync(dir + '/nodes.f32'), P = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), n = P.length / 2;
const g = new Float32Array(n), cov = new Uint8Array(n), near = new Float32Array(n * 3).fill(1e9);      // near：到最近原有高架中心線的距離、它的寬、橋面高
const grid = new Map<number, number[][]>(), key = (i: number, j: number) => i * 100000 + j;
for (const l of d03Struct().lines) { const Q = l.pts, m = Q.length / 4; for (let k = 0; k + 1 < m; k++) { const s = [Q[k * 4], Q[k * 4 + 1], Q[k * 4 + 4], Q[k * 4 + 5], l.w / 2 + 24, l.w, Q[k * 4 + 2], Q[k * 4 + 6]]; const i0 = Math.floor((Math.min(s[0], s[2]) - s[4]) / 64), i1 = Math.floor((Math.max(s[0], s[2]) + s[4]) / 64), j0 = Math.floor((Math.min(s[1], s[3]) - s[4]) / 64), j1 = Math.floor((Math.max(s[1], s[3]) + s[4]) / 64); for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const kk = key(i, j); (grid.get(kk) || grid.set(kk, []).get(kk)!).push(s); } } }
for (let i = 0; i < n; i++) {
  const x = P[i * 2], z = P[i * 2 + 1];
  g[i] = Math.max(0, visualHeight(terrainHeightSigned(x, z)));
  const L = grid.get(key(Math.floor(x / 64), Math.floor(z / 64)));
  if (L) for (const s of L) { const dx = s[2] - s[0], dz = s[3] - s[1], l2 = dx * dx + dz * dz || 1; let t = ((x - s[0]) * dx + (z - s[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; const d = Math.hypot(s[0] + dx * t - x, s[1] + dz * t - z); if (d <= s[5] / 2 + 4) cov[i] = 1; if (d < near[i * 3]) { near[i * 3] = d; near[i * 3 + 1] = s[5]; near[i * 3 + 2] = s[6] + (s[7] - s[6]) * t; } }
}
fs.writeFileSync(dir + '/ground.f32', Buffer.from(g.buffer)); fs.writeFileSync(dir + '/cover.u8', Buffer.from(cov.buffer)); fs.writeFileSync(dir + '/near.f32', Buffer.from(near.buffer));
console.log('nodes', n, 'covered', cov.reduce((a, c) => a + c, 0));
