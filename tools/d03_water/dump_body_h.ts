// 46.42：把主地圖 72 m 網格頂點的地形高度（terrainHeightSigned，含機場、水庫整平；翡翠細部區照漸變）與畫面高度（含 d03_coast.bin 修正）
//   存成 float32 [2][1801][1801]，給 tools/d03_water/body_water.py 算水位
import * as fs from 'fs';
import { setTerrainMap, terrainHeightSigned, visualHeight } from '../../src/world/terrain';
import { d03Coast } from '../../src/world/d03Geo';
setTerrainMap('D03');
const HALF = 64800, G = 72, N1 = 1801, C = d03Coast();
const out = new Float32Array(2 * N1 * N1);
for (let iz = 0; iz < N1; iz++) for (let ix = 0; ix < N1; ix++) {
  const k = iz * N1 + ix, h = terrainHeightSigned(-HALF + ix * G, -HALF + iz * G);
  out[k] = h; const r = C.coarse.get(k); out[N1 * N1 + k] = r !== undefined ? r : visualHeight(h);
}
fs.writeFileSync(process.argv[2], Buffer.from(out.buffer));
console.log('ok');
