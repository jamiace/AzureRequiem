// 46.41：程式檢查「畫面上低於海面、又沒被裁掉的地面」＝ 會被 0 m 海面蓋住、看起來像海的地方（本體 72 m 網格頂點）。
//   畫面高度 = d03_coast.bin 的修正值（有的話）或 visualHeight(地形)；著色器只在 d03ShoreDist < 0 時裁掉。
//   用法：esbuild 打包後 node <out> → 印 JSON（邊緣帶／內部各幾個頂點、最大幾塊的位置）
import { setTerrainMap, terrainHeightSigned, visualHeight } from '../../src/world/terrain';
import { d03ShoreDist } from '../../src/world/d03Water';
import { d03Coast } from '../../src/world/d03Geo';
setTerrainMap('D03');
const HALF = 64800, G = 72, N1 = 1801, EDGE = HALF - 5600;
const C = d03Coast();
let edge = 0, inner = 0; const hits: [number, number, number][] = [];
for (let iz = 0; iz < N1; iz++) for (let ix = 0; ix < N1; ix++) {
  const x = -HALF + ix * G, z = -HALF + iz * G;
  const r = C.coarse.get(iz * N1 + ix);
  const y = r !== undefined ? r : visualHeight(terrainHeightSigned(x, z));
  if (y >= 0) continue;
  const sd = d03ShoreDist(x, z);
  if (sd <= 0) continue;          // 畫面是水（裁掉）
  if (Math.max(Math.abs(x), Math.abs(z)) > EDGE) edge++; else inner++;
  hits.push([x, z, Math.round(y * 10) / 10]);
}
const grid = new Map<string, number>(); for (const [x, z] of hits) { const k = Math.round(x / 2000) * 2000 + ',' + Math.round(z / 2000) * 2000; grid.set(k, (grid.get(k) || 0) + 1); }
console.log(JSON.stringify({ edge, inner, areaReal_m2: (edge + inner) * G * G / 4, top: [...grid.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15) }));
