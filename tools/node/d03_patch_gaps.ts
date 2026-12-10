// 45.99（使用者：剩下的短缺口也要接起來）：d03_road_gaps.ts 找到的非隧道缺口（橋段只做了一部分、或剛好落在兩段高架之間）
//   沿缺口的中心線補一段橋面：兩端如果落在原有的高架上就接在那個橋面高度，否則接地面；中間照兩端內插（不低於地面 + 0.3 m）。
//   結果接在 d03_struct.bin 的 lines 後面。用法：node d03_patch_gaps.cjs fix.json in.bin out.bin
import * as fs from 'fs';
import { setTerrainMap, terrainHeightSigned, visualHeight } from '../../src/world/terrain';
import { d03Struct } from '../../src/world/d03Geo';
setTerrainMap('D03');
const [fixPath, inPath, outPath] = process.argv.slice(2);
const W: Record<string, number> = { motorway: 25, trunk: 25, primary: 28, secondary: 22, tertiary: 18, unclassified: 14, residential: 12, living_street: 10, service: 10, pedestrian: 8, unknown: 10 };
const gnd = (x: number, z: number) => Math.max(0, visualHeight(terrainHeightSigned(x, z)));
const L = d03Struct().lines;
const deckAt = (x: number, z: number): number | null => {
  let best: number | null = null, bd = 1e9;
  for (const l of L) { const P = l.pts, n = P.length / 4; for (let k = 0; k + 1 < n; k++) { const ax = P[k * 4], az = P[k * 4 + 1], bx = P[k * 4 + 4], bz = P[k * 4 + 5]; if (Math.min(ax, bx) - 40 > x || Math.max(ax, bx) + 40 < x || Math.min(az, bz) - 40 > z || Math.max(az, bz) + 40 < z) continue; const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1; let t = ((x - ax) * dx + (z - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; const d = Math.hypot(ax + dx * t - x, az + dz * t - z); if (d <= l.w / 2 + 3 && d < bd) { bd = d; best = P[k * 4 + 2] + (P[k * 4 + 6] - P[k * 4 + 2]) * t; } } }
  return best;
};
const fix = JSON.parse(fs.readFileSync(fixPath, 'utf8')) as { c: string; pts: number[] }[];
const out: { w: number; pts: number[] }[] = [];
for (const f of fix) {
  const P = f.pts, n = P.length / 2; if (n < 2) continue;
  // 每 12 m 取一點
  const xs: number[] = [], zs: number[] = [];
  for (let k = 0; k < n; k++) { if (k && k < n - 1 && Math.hypot(P[k * 2] - xs[xs.length - 1], P[k * 2 + 1] - zs[zs.length - 1]) < 12) continue; xs.push(P[k * 2]); zs.push(P[k * 2 + 1]); }
  const m = xs.length; if (m < 2) continue;
  const ya = deckAt(xs[0], zs[0]) ?? gnd(xs[0], zs[0]), yb = deckAt(xs[m - 1], zs[m - 1]) ?? gnd(xs[m - 1], zs[m - 1]);
  const cum = [0]; for (let k = 1; k < m; k++) cum.push(cum[k - 1] + Math.hypot(xs[k] - xs[k - 1], zs[k] - zs[k - 1]));
  const pts: number[] = [];
  for (let k = 0; k < m; k++) { const g = gnd(xs[k], zs[k]), t = cum[k] / (cum[m - 1] || 1); let y = ya + (yb - ya) * t; if (k > 0 && k < m - 1) y = Math.max(y, g + 0.3); pts.push(xs[k], zs[k], y, g); }
  out.push({ w: W[f.c] ?? 12, pts });
}
const b = fs.readFileSync(inPath), u8 = new Uint8Array(b.byteLength); u8.set(b);
const h = new Int32Array(u8.buffer, 4, 4), [nb, nbp, nl, nlp] = [h[0], h[1], h[2], h[3]];
let o = 20 + nb * 4 + nb * 16 + nb * 8 + nbp * 4; o = (o + 3) & ~3;
const head = Buffer.from(u8.buffer.slice(0, o)), li = Buffer.from(u8.buffer.slice(o, o + nl * 16)), oldPts = Buffer.from(u8.buffer.slice(o + nl * 16));
const nli = new Float32Array(out.length * 4); out.forEach((l, i) => { nli[i * 4] = l.pts.length / 4; nli[i * 4 + 1] = 0; nli[i * 4 + 2] = l.w; nli[i * 4 + 3] = 0; });
const npts = new Float32Array(out.flatMap((l) => l.pts));
head.writeInt32LE(nl + out.length, 12); head.writeInt32LE(nlp + npts.length / 4, 16);
fs.writeFileSync(outPath, Buffer.concat([head, li, Buffer.from(nli.buffer), oldPts, Buffer.from(npts.buffer)]));
console.log('patch lines', out.length, 'pts', npts.length / 4);
