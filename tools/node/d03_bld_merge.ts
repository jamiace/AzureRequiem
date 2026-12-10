// 45.98（使用者：第三關整張地圖都要高精細）：把 Overture 的全戰區建築（tools 產生的 newbld.bin，沒有地面高度）
//   用遊戲自己的地形算出底部高度、剔除水面上的，和原本淡水／八里／林口／關渡的建築合併，寫出 AZS2 格式的 d03_struct.bin
import * as fs from 'fs';
import { setTerrainMap, terrainHeightSigned, visualHeight } from '../../src/world/terrain';
import { loadD03Outer } from '../../src/world/d03Outer';
setTerrainMap('D03');
const ground = (x: number, z: number) => Math.max(0, visualHeight(terrainHeightSigned(x, z)));
const [newPath, oldPath, outPath] = process.argv.slice(2);
(async () => { await loadD03Outer();      // 46.08：外圈建築的底部高度用外圈細部地形
const nb = fs.readFileSync(newPath), N = nb.readInt32LE(0), NP = nb.readInt32LE(4);
const nCnt = new Int32Array(nb.buffer.slice(nb.byteOffset + 8, nb.byteOffset + 8 + N * 4));
const nInfo = new Float32Array(nb.buffer.slice(nb.byteOffset + 8 + N * 4, nb.byteOffset + 8 + N * 16));
const nPts = new Float32Array(nb.buffer.slice(nb.byteOffset + 8 + N * 16, nb.byteOffset + 8 + N * 16 + NP * 8));
const ob = fs.readFileSync(oldPath); const u8 = new Uint8Array(ob.byteLength); u8.set(ob); const B = u8.buffer;
const h = new Int32Array(B, 4, 4), [onb, onbp, onl, onlp] = [h[0], h[1], h[2], h[3]];
let o = 20; const oCnt = new Int32Array(B, o, onb); o += onb * 4; const oInfo = new Float32Array(B, o, onb * 4); o += onb * 16;
let oPts: Float32Array;
if (u8[3] === 50) {      // 46.02：舊檔已經是 AZS2（原點＋int16 偏移）→ 先還原成 float
  const org = new Float32Array(B, o, onb * 2); o += onb * 8; const q = new Int16Array(B, o, onbp * 2); o += onbp * 4; o = (o + 3) & ~3;
  oPts = new Float32Array(onbp * 2);
  for (let i = 0, s = 0; i < onb; s += oCnt[i], i++) for (let k = s; k < s + oCnt[i]; k++) { oPts[k * 2] = org[i * 2] + q[k * 2] * 0.25; oPts[k * 2 + 1] = org[i * 2 + 1] + q[k * 2 + 1] * 0.25; }
} else { oPts = new Float32Array(B, o, onbp * 2); o += onbp * 8; }
const linesRaw = new Uint8Array(B, o);      // 高架道路照舊（原樣複製）
const cnt: number[] = [], info: number[] = [], pts: number[] = [];
for (let i = 0, s = 0; i < onb; s += oCnt[i], i++) { cnt.push(oCnt[i]); info.push(oInfo[i * 4], oInfo[i * 4 + 1], oInfo[i * 4 + 2], oInfo[i * 4 + 3]); for (let k = 0; k < oCnt[i] * 2; k++) pts.push(oPts[s * 2 + k]); }
const LIM = +(process.env.LIM || 64780);
let water = 0, added = 0, steep = 0;
for (let i = 0, s = 0; i < N; s += nCnt[i], i++) {
  const c = nCnt[i]; let cx = 0, cz = 0, gmin = 1e9, gmax = -1e9;
  for (let k = 0; k < c; k++) { const x = nPts[(s + k) * 2], z = nPts[(s + k) * 2 + 1]; cx += x; cz += z; const g = ground(x, z); gmin = Math.min(gmin, g); gmax = Math.max(gmax, g); }
  cx /= c; cz /= c;
  if (terrainHeightSigned(cx, cz) < -0.5) { water++; continue; }
  // 46.02：地圖邊緣（±64.8 km 外沒有細部地形）或陡坡上，地面高差太大會擠出幾百 m 的假高樓：外形超出邊緣、或高差 > 40 m 的不放
  let edge = false; for (let k = 0; k < c; k++) if (Math.abs(nPts[(s + k) * 2]) > LIM || Math.abs(nPts[(s + k) * 2 + 1]) > LIM) edge = true;
  if (edge || gmax - gmin > 40) { steep++; continue; }
  const hgt = nInfo[i * 3], kind = nInfo[i * 3 + 1], seed = nInfo[i * 3 + 2];
  cnt.push(c); info.push(gmin - 1, hgt + (gmax - gmin) + 1, kind, seed);
  for (let k = 0; k < c * 2; k++) pts.push(nPts[s * 2 + k]); added++;
}
// AZS2：外形點改成每棟一個原點（float32 x, z）＋ int16 偏移（0.25 m 一格），檔案小一半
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
console.log('old', onb, 'new added', added, 'water skipped', water, 'edge/steep skipped', steep, 'total', n, 'pts', np, 'overflow', bad, 'bytes', fs.statSync(outPath).size);
})();
