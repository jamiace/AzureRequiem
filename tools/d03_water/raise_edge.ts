// 46.41：主地圖網格頂點的畫面高度修正（d03_coast.bin）補上邊緣帶：距離場說是陸地（或離陸地一格半內）、畫面高度卻低於 RIM 的頂點，
//   抬到 RIM（2.2）。原本 build_d03_geo.py 在邊緣帶不抬（那裡照地形判海），fix_edge.py 改成照向量之後要補。
//   用法：esbuild 打包後 node <out> <舊 d03_coast.bin> <新 d03_coast.bin>（d03_water.bin 要先用新的距離場重做）
import * as fs from 'fs';
import { setTerrainMap, terrainHeightSigned, visualHeight } from '../../src/world/terrain';
import { d03ShoreDist } from '../../src/world/d03Water';
setTerrainMap('D03');
const [inP, outP] = process.argv.slice(2);
const HALF = 64800, G = 72, N1 = 1801, RIM = 2.2;
const src = fs.readFileSync(inP), u8 = new Uint8Array(src.byteLength); u8.set(src); const b = u8.buffer;
const h = new Int32Array(b, 4, 5), [nc, nf, np] = [h[0], h[1], h[2]];
let o = 24; const ci = new Int32Array(b, o, nc); o += nc * 4; const cy = new Float32Array(b, o, nc); o += nc * 4;
const rest = new Uint8Array(b, o);       // 細格、岸壁折線：原樣
const have = new Map<number, number>(); for (let i = 0; i < nc; i++) have.set(ci[i], cy[i]);
let added = 0, lifted = 0;
for (let iz = 0; iz < N1; iz++) for (let ix = 0; ix < N1; ix++) {
  const x = -HALF + ix * G, z = -HALF + iz * G, k = iz * N1 + ix;
  const cur = have.has(k) ? have.get(k)! : visualHeight(terrainHeightSigned(x, z));
  if (cur >= RIM) continue;
  if (d03ShoreDist(x, z) <= -G * 1.5) continue;
  if (have.has(k)) lifted++; else added++;
  have.set(k, RIM);
}
const keys = [...have.keys()].sort((a, c) => a - c);
const nci = new Int32Array(keys), ncy = new Float32Array(keys.map((k) => have.get(k)!));
const head = new Int32Array([h[0], h[1], h[2], h[3], h[4]]); head[0] = keys.length;
const out = Buffer.concat([Buffer.from(u8.subarray(0, 4)), Buffer.from(head.buffer), Buffer.from(nci.buffer), Buffer.from(ncy.buffer), Buffer.from(rest)]);
fs.writeFileSync(outP, out);
console.log(JSON.stringify({ before: nc, after: keys.length, added, lifted, fine: nf, polys: np }));
