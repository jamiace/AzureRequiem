declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
import { setTerrainMap } from '../src/world/terrain';
import { Port03, PORT_K } from '../src/render/Port03';
setTerrainMap('D03' as any);
const p = new Port03(() => {});
console.log('PORT_K', PORT_K, JSON.stringify(p.counts), JSON.stringify(p.yardInfo));
process.exit(0);
