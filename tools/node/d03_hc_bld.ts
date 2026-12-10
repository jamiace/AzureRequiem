// 46.40：新竹細部區建築換新：d03_struct.bin 裡中心在新竹框內的舊建築（外圈 Overture 估計）拿掉，
//   換成 tools/d03_hsinchu/bld.py 的 newbld_hc.bin（底部高度用新竹細部地形算），其餘建築與高架線原樣保留。
//   用法：esbuild 打包後 node <out> <newbld_hc.bin> <d03_struct.bin 舊> <輸出>
import * as fs from 'fs';
import { setTerrainMap, terrainHeightSigned, visualHeight } from '../../src/world/terrain';
import { loadD03Outer } from '../../src/world/d03Outer';
import { HSINCHU_R } from '../../src/world/d03Hsinchu';
setTerrainMap('D03');
const ground = (x: number, z: number) => Math.max(0, visualHeight(terrainHeightSigned(x, z)));
const [newPath, oldPath, outPath] = process.argv.slice(2);
(async () => { await loadD03Outer();
if (!HSINCHU_R.d.ready) throw new Error('新竹細部地形沒讀到');
const R = HSINCHU_R;
const nb = fs.readFileSync(newPath), N = nb.readInt32LE(0), NP = nb.readInt32LE(4);
const nCnt = new Int32Array(nb.buffer.slice(nb.byteOffset + 8, nb.byteOffset + 8 + N * 4));
const nInfo = new Float32Array(nb.buffer.slice(nb.byteOffset + 8 + N * 4, nb.byteOffset + 8 + N * 16));
const nPts = new Float32Array(nb.buffer.slice(nb.byteOffset + 8 + N * 16, nb.byteOffset + 8 + N * 16 + NP * 8));
const ob = fs.readFileSync(oldPath); const u8 = new Uint8Array(ob.byteLength); u8.set(ob); const B = u8.buffer;
const h = new Int32Array(B, 4, 4), [onb, onbp, onl, onlp] = [h[0], h[1], h[2], h[3]];
let o = 20; const oCnt = new Int32Array(B, o, onb); o += onb * 4; const oInfo = new Float32Array(B, o, onb * 4); o += onb * 16;
const org = new Float32Array(B, o, onb * 2); o += onb * 8; const q0 = new Int16Array(B, o, onbp * 2); o += onbp * 4; o = (o + 3) & ~3;
const linesRaw = new Uint8Array(B, o);
const cnt: number[] = [], info: number[] = [], pts: number[] = [];
let removed = 0;
for (let i = 0, s = 0; i < onb; s += oCnt[i], i++) {
  const c = oCnt[i]; let cx = 0, cz = 0; const P: number[] = [];
  for (let k = s; k < s + c; k++) { const x = org[i * 2] + q0[k * 2] * 0.25, z = org[i * 2 + 1] + q0[k * 2 + 1] * 0.25; P.push(x, z); cx += x; cz += z; }
  cx /= c; cz /= c;
  if (R.inside(cx, cz)) { removed++; continue; }
  cnt.push(c); info.push(oInfo[i * 4], oInfo[i * 4 + 1], oInfo[i * 4 + 2], oInfo[i * 4 + 3]); for (const v of P) pts.push(v);
}
let added = 0, steep = 0, edgeRm = 0; const slopeList: number[] = [];
for (let i = 0, s = 0; i < N; s += nCnt[i], i++) {
  const c = nCnt[i]; let gmin = 1e9, gmax = -1e9, cx = 0, cz = 0;
  for (let k = 0; k < c; k++) { const x = nPts[(s + k) * 2], z = nPts[(s + k) * 2 + 1]; cx += x; cz += z; const g = ground(x, z); gmin = Math.min(gmin, g); gmax = Math.max(gmax, g); }
  cx /= c; cz /= c; const cg = ground(cx, cz); gmin = Math.min(gmin, cg); gmax = Math.max(gmax, cg);
  if (gmax - gmin > 40) { steep++; continue; }
  if (gmax - gmin > 12) slopeList.push(gmax - gmin);
  const hgt = nInfo[i * 3], kind = nInfo[i * 3 + 1], seed = nInfo[i * 3 + 2];
  cnt.push(c); info.push(gmin - 1, hgt + (gmax - gmin) + 1, kind, seed);
  for (let k = 0; k < c * 2; k++) pts.push(nPts[s * 2 + k]); added++;
}
void edgeRm;
const n = cnt.length, np = pts.length / 2;
const head = Buffer.alloc(20); head.write('AZS2', 0); head.writeInt32LE(n, 4); head.writeInt32LE(np, 8); head.writeInt32LE(onl, 12); head.writeInt32LE(onlp, 16);
const origin = new Float32Array(n * 2), q = new Int16Array(np * 2);
let bad = 0;
for (let i = 0, s = 0; i < n; s += cnt[i], i++) {
  const x0 = pts[s * 2], z0 = pts[s * 2 + 1]; origin[i * 2] = x0; origin[i * 2 + 1] = z0;
  for (let k = 0; k < cnt[i]; k++) { const dx = Math.round((pts[(s + k) * 2] - x0) * 4), dz = Math.round((pts[(s + k) * 2 + 1] - z0) * 4); if (Math.abs(dx) > 32767 || Math.abs(dz) > 32767) bad++; q[(s + k) * 2] = Math.max(-32767, Math.min(32767, dx)); q[(s + k) * 2 + 1] = Math.max(-32767, Math.min(32767, dz)); }
}
const pad = (b: Buffer) => b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - b.length % 4)]) : b;
fs.writeFileSync(outPath, Buffer.concat([head, Buffer.from(new Int32Array(cnt).buffer), Buffer.from(new Float32Array(info).buffer), Buffer.from(origin.buffer), pad(Buffer.from(q.buffer)), Buffer.from(linesRaw)]));
console.log(JSON.stringify({ old: onb, removed_in_box: removed, added, steep_skipped: steep, slope_over_12: slopeList.length, total: n, pts: np, overflow: bad, bytes: fs.statSync(outPath).size }));
})();
