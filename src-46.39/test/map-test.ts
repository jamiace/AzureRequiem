(globalThis as any).Image = class { set src(_v: string) {} };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { ISLANDS, terrainHeight, terrainMap } from '../src/world/terrain';
const r = defaultRoster(); (r.settings as any).mission = 'D02';
new Sim(r);
console.log(terrainMap(), ISLANDS.length, ISLANDS.map((i) => `${i.x},${i.z} peak${i.h} h@c=${terrainHeight(i.x, i.z).toFixed(0)}`).join(' | '));
let land = 0, N = 0; for (let x = -50000; x <= 50000; x += 250) for (let z = -50000; z <= 50000; z += 250) { N++; if (terrainHeight(x, z) > 0.5) land++; }
console.log('land fraction', (land / N * 100).toFixed(2) + '%');
new Sim(defaultRoster());
console.log(terrainMap(), ISLANDS.length, terrainHeight(-6000, -4000).toFixed(0));
