declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { tunnelOnBore, tunnelAt } from '../src/world/tunnel';
import { groundHeight, terrainHeightAt } from '../src/world/terrain';
import { D03_TUNNELS } from '../src/world/d03Tunnels';
const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
const sim = new Sim(r);
for (const [bore, e] of [[0,0],[0,1],[1,0],[1,1]]) { const T = D03_TUNNELS[bore], P = T.pts, n = P.length/3, k0 = e ? n-1 : 0, t0 = tunnelOnBore(P[k0*3], P[k0*3+1], bore)!, sg = e ? -1 : 1;
  const row = [];
  for (let d = -60; d <= 40; d += 5) { const x = P[k0*3] + t0.dx*sg*d, z = P[k0*3+1] + t0.dz*sg*d, y = P[k0*3+2] + 5; const t = tunnelAt(x, z, true, 4.5, 2.5); row.push(`${d}:g${(groundHeight(x,z)-P[k0*3+2]).toFixed(0)} s${(sim.solidTop(x,y,z)-P[k0*3+2]).toFixed(0)}${t ? '' : '!'}`); }
  console.log('bore', bore, 'end', e, row.join(' ')); }
process.exit(0);
