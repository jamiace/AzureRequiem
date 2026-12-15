import { setTerrainMap } from '../../src/world/terrain';
import { d03Struct } from '../../src/world/d03Geo';
setTerrainMap('D03');
const P0 = [[-1426, 11158], [2221, 14743]];
let land = 0, landNear = 0, bur = 0, burNear = 0; const ex: string[] = [];
d03Struct().lines.forEach((l, li) => { const P = l.pts, n = P.length / 4; let run = 0;
  for (let k = 0; k < n - 1; k++) { const L = Math.hypot(P[k*4+4]-P[k*4], P[k*4+5]-P[k*4+1]); const near = P0.some(([x, z]) => Math.hypot(P[k*4]-x, P[k*4+1]-z) < 5000);
    if (P[k*4+2]-P[k*4+3] < 0.6 && P[k*4+6]-P[k*4+7] < 0.6) { land += L; if (near) { landNear += L; if (ex.length < 30) ex.push(`${li} ${P[k*4].toFixed(0)},${P[k*4+1].toFixed(0)} w${l.w} y${P[k*4+2].toFixed(1)} g${P[k*4+3].toFixed(1)}`); } }
    if (P[k*4+2] < P[k*4+3] - 0.3) { bur += L; if (near) burNear += L; } } });
console.log('landed m', land.toFixed(0), 'near GY', landNear.toFixed(0), 'buried m', bur.toFixed(0), 'near', burNear.toFixed(0)); console.log(ex.join('\n'));
