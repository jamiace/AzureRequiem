// 46.44：整張可見地圖（±194.4 km）72 m 格點的地形高度（terrainHeightSigned，外圈讀好、含海岸修正、水庫整平）→ float32 [5401][5401]
import * as fs from 'fs';
import { setTerrainMap, terrainHeightSigned } from '../../src/world/terrain';
import { loadD03Outer } from '../../src/world/d03Outer';
setTerrainMap('D03');
(async () => {
  await loadD03Outer();
  const H = 194400, G = 72, N = 5401, out = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) out[j * N + i] = terrainHeightSigned(-H + i * G, -H + j * G);
  fs.writeFileSync(process.argv[2], Buffer.from(out.buffer)); console.log('ok');
})();
