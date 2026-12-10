// 第 44.60 版：地面 SAM 一出筒就朝目標
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { launchSam, samPathClear } from '../src/game/Ground';
import { defaultRoster } from '../src/data/roster';
import { lineOfSight, terrainHeight } from '../src/world/terrain';
const sim = new Sim(defaultRoster()); sim.godMode = true;
const DEG = 180 / Math.PI;
const sams = sim.ground.filter((g: any) => g.kind === 'sam' && g.alive);
console.log('SAM sites', sams.length);
let hits = 0, n = 0;
for (const g of sams.slice(0, 8)) for (let k = 0; k < 3; k++) {
  // 玩家在 SAM 2 km 外、高 2,500 ft，水平飛過（240 m/s）
  const a = k * 2.1;
  sim.place(sim.player, g.pos.x + Math.cos(a) * 2000, 762, g.pos.z + Math.sin(a) * 2000, (a * DEG + 90) % 360);
  if (!samPathClear(g as any, sim.player)) { console.log(`SAM skip: path blocked`); n++; continue; }
  const losPre = lineOfSight(g.pos.x, g.pos.y + 3, g.pos.z, sim.player.pos.x, sim.player.pos.y, sim.player.pos.z);
  const m = launchSam(sim, g as any, sim.player);
  const to = sim.player.pos.clone().sub(m.pos).normalize();
  const off0 = Math.acos(Math.max(-1, Math.min(1, m.dir.dot(to)))) * DEG;
  let t = 0; const tr: string[] = []; for (; t < 20 && m.alive; t += 1 / 30) { sim.step(1 / 30); sim.events.length = 0; if (t < 2.5 && Math.round(t * 30) % 6 === 0) tr.push(`${(m.pos.y - terrainHeight(m.pos.x, m.pos.z)).toFixed(0)}m/${(Math.asin(m.dir.y) * DEG).toFixed(0)}°`); }
  n++; if (m.outcome === 'hit') hits++;
  const los = losPre;
  console.log(`SAM ${n}: LOS ${los} launch off ${off0.toFixed(1)}° pitch ${(Math.asin(m.dir.y) * DEG).toFixed(0)}° -> ${m.outcome} at ${t.toFixed(1)}s ${m.outcome === 'ground' ? tr.join(' ') : ''} start agl ${(g.pos.y - terrainHeight(g.pos.x, g.pos.z)).toFixed(1)}`);
}
console.log('hit', hits, '/', n);
