// 46.xx：台北港（八里）設施擺放用的遊戲端資料（tools/d03_port/taipei_port.py 讀）。無頭 node 執行：
//   npx esbuild tools/d03_port/dump_game.ts --bundle --platform=node --format=cjs --outfile=dist/tp-dump.cjs --loader:.json=json --loader:.mp3=base64 --loader:.jpg=dataurl --loader:.png=dataurl --loader:.webp=dataurl --loader:.glb=binary --loader:.bin=binary --loader:.ktx2=empty --log-level=warning
//   node dist/tp-dump.cjs [輸出資料夾，預設 D:/Azure_Requiem/_geo/taipeiport]
//   輸出 game_ground.bin（4 m 一格：到岸距離 int8、建築遮罩、細格港區遮罩、機場鋪面、地面高）與 game_roads.json（本體街巷中心線、半寬）。
declare const process: any; declare const require: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../../src/game/Sim';
import { defaultRoster } from '../../src/data/roster';
import { insideBuilding } from '../../src/render/Buildings';
import { d03ShoreDist } from '../../src/world/d03Water';
import { onAirportPavement } from '../../src/world/d03AirportMask';
import { d03FineRaw, groundHeight } from '../../src/world/terrain';
import { loadRoadLines } from '../../src/render/OuterRoads';
export const TP_BOX = { x0: -14000, z0: -1000, x1: -1500, z1: 12000, step: 4 };
(async () => {
  const fs = require('fs'), path = require('path');
  const out = process.argv[2] || 'D:/Azure_Requiem/_geo/taipeiport';
  const r = defaultRoster(); (r.settings as any).mission = 'D03'; (r.settings as any).d03Mission = false; r.waves = []; r.settings.story = false;
  new Sim(r);
  const B = TP_BOX, nx = Math.round((B.x1 - B.x0) / B.step), nz = Math.round((B.z1 - B.z0) / B.step);
  const sd = new Int8Array(nx * nz), fl = new Uint8Array(nx * nz), gh = new Float32Array(nx * nz);
  const F = d03FineRaw()!;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = B.x0 + (i + 0.5) * B.step, z = B.z0 + (j + 0.5) * B.step, k = j * nx + i;
    sd[k] = Math.max(-127, Math.min(127, Math.round(d03ShoreDist(x, z))));
    let f = 0;
    if (insideBuilding(x, z)) f |= 1;
    const fx = Math.round((x - F.x0) / F.step), fz = Math.round((z - F.z0) / F.step);
    if (fx >= 0 && fz >= 0 && fx < F.nx && fz < F.nz && Math.abs(F.data[fz * F.nx + fx] - 1.5) < 0.04) f |= 2;
    if (onAirportPavement(x, z)) f |= 4;
    fl[k] = f; gh[k] = groundHeight(x, z);
  }
  const hdr = new Int32Array([nx, nz, B.x0, B.z0, B.step]);
  fs.writeFileSync(path.join(out, 'game_ground.bin'), Buffer.concat([Buffer.from(hdr.buffer), Buffer.from(sd.buffer), Buffer.from(fl.buffer), Buffer.from(gh.buffer)]));
  const L = (await loadRoadLines('body')) || [];
  const roads: any[] = [];
  for (const l of L) {
    const p = l.p; let hit = false;
    for (let k = 0; k < p.length; k += 2) if (p[k] > B.x0 - 50 && p[k] < B.x1 + 50 && p[k + 1] > B.z0 - 50 && p[k + 1] < B.z1 + 50) { hit = true; break; }
    if (hit) roads.push({ hw: +l.hw.toFixed(2), cls: l.cls, br: l.bridge ? 1 : 0, p: Array.from(p, (v) => Math.round(v * 10) / 10) });
  }
  fs.writeFileSync(path.join(out, 'game_roads.json'), JSON.stringify(roads));
  console.log('ground', nx, nz, 'roads', roads.length, 'fine', F.x0, F.z0, F.nx, F.nz, F.step);
  process.exit(0);
})();
