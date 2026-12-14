declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
import { setTerrainMap, groundDanger } from '../src/world/terrain';
import { D03_TUNNELS } from '../src/world/d03Tunnels';
import { tunnelOnBore } from '../src/world/tunnel';
setTerrainMap('D03' as any);
let warn = 0, tot = 0;
for (const bi of [0,1]) { const P = D03_TUNNELS[bi].pts, n = P.length/3;
  for (let k = 2; k < n-2; k++) { const t = tunnelOnBore(P[k*3],P[k*3+1],bi)!; for (const dir of [1,-1]) { tot++; if (groundDanger({x:P[k*3],y:P[k*3+2]+8,z:P[k*3+1]},{x:t.dx*160*dir,y:0,z:t.dz*160*dir})) warn++; } } }
console.log('PULL UP in tunnel level flight:', warn, '/', tot);
process.exit(0);
