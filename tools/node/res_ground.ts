// 46.18：reservoirs.py 的中間步驟：取樣點（float32 x, z）→ 遊戲地面高（含外圈）
import * as fs from 'fs';
import { setTerrainMap, terrainHeightSigned, visualHeight } from '../../src/world/terrain';
import { loadD03Outer } from '../../src/world/d03Outer';
setTerrainMap('D03');
(async () => { await loadD03Outer();
  const f = process.argv[2], b = fs.readFileSync(f + '/samp.f32'), P = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), n = P.length / 2;
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) g[i] = visualHeight(terrainHeightSigned(P[i * 2], P[i * 2 + 1]));
  fs.writeFileSync(f + '/ground.f32', Buffer.from(g.buffer)); console.log('n', n);
})();
