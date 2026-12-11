// 46.67（導演：第三關大地圖只描了中間一塊）：大地圖向量資料的取樣（第一步）。用遊戲自己的資料（同一套投影、同一套查表）取樣整張地圖（±194.4 km）：
//   sea.i8   48 m 一格 8101²：到海岸的距離（m，陸地正，±127 截斷）。本體 ±64.8 km 用地形高度（terrainHeightSigned，×4 當距離近似）、外圈用真實海岸距離場（outerCoastDist）
//   wat.i8   48 m 一格 8101²：到內陸水邊的距離（m，陸地正）。本體用 d03ShoreDist（畫面上的水），外圈用 outerInlandDist
//   h.f32    144 m 一格 2701²：地形高度（terrainHeightSigned，外圈讀好）
//   res.json 水庫水面（D03_RES：石門、翡翠等；畫面上的水面由它們另外畫，不在上面兩張距離場裡）
//   built.u8 144 m 一格 2701²：本體的建成區比例（d03Cover，0～255；外圈另由 outer_built.png 補）
// 用法（esbuild 打包成 cjs 後）：node dump.cjs OUT_DIR
declare const process: any;
import * as fs from 'fs';
import { setTerrainMap, terrainHeightSigned, d03Cover } from '../../src/world/terrain';
import { loadD03Outer } from '../../src/world/d03Outer';
import { loadOuterCoast, outerCoastDist } from '../../src/world/d03OuterCoast';
import { loadOuterWater, outerInlandDist } from '../../src/world/d03OuterWater';
import { d03ShoreDist } from '../../src/world/d03Water';
import { D03_RES } from '../../src/world/d03Reservoirs';
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const HALF = 194400, BODY = 64800;
const cl = (v: number) => Math.max(-127, Math.min(127, Math.round(v)));
(async () => {
  setTerrainMap('D03');
  fs.writeFileSync(out + '/res.json', JSON.stringify(D03_RES.map((r) => ({ name: r.name, p: r.p, holes: r.holes }))));
  await loadD03Outer(); await loadOuterCoast(); await loadOuterWater();
  { const G = 48, N = Math.round(2 * HALF / G) + 1, sea = new Int8Array(N * N), wat = new Int8Array(N * N);
    for (let j = 0; j < N; j++) { const z = -HALF + j * G;
      for (let i = 0; i < N; i++) { const x = -HALF + i * G, k = j * N + i;
        const body = Math.abs(x) < BODY && Math.abs(z) < BODY;
        if (body) { sea[k] = cl(terrainHeightSigned(x, z) * 4); wat[k] = cl(d03ShoreDist(x, z)); }
        else { const c = outerCoastDist(x, z); sea[k] = c !== c ? -127 : cl(c); wat[k] = cl(outerInlandDist(x, z)); } }
      if (j % 1000 === 0) console.log('row', j); }
    fs.writeFileSync(out + '/sea.i8', Buffer.from(sea.buffer)); fs.writeFileSync(out + '/wat.i8', Buffer.from(wat.buffer)); console.log('sea/wat', N); }
  { const G = 144, N = Math.round(2 * HALF / G) + 1, h = new Float32Array(N * N), b = new Uint8Array(N * N), cv = { built: 0, tree: 0, crop: 0, grass: 0 };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = -HALF + i * G, z = -HALF + j * G, k = j * N + i;
      h[k] = terrainHeightSigned(x, z);
      if (Math.abs(x) < BODY && Math.abs(z) < BODY) { d03Cover(x, z, cv); b[k] = Math.round(cv.built * 255); } }
    fs.writeFileSync(out + '/h.f32', Buffer.from(h.buffer)); fs.writeFileSync(out + '/built.u8', Buffer.from(b.buffer)); console.log('h', N); }
})().catch((e) => { console.error(e); process.exit(1); });
