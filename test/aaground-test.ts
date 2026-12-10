// 第 44.61 版：第一關的地面防空砲：砲彈打進地形的比例
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { terrainHeight } from '../src/world/terrain';
const sim = new Sim(defaultRoster()); sim.godMode = true;
for (let i = 0; i < 30 * 40 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
const guns = sim.ground.filter((g: any) => g.kind === 'aagun' && g.alive);
let fired = 0, terrain = 0;
for (const g of guns.slice(0, 10)) {
  for (let k = 0; k < 4; k++) {
    const a = k * 1.57;
    for (let i = 0; i < 30 * 8; i++) {
      sim.cine = null; sim.place(sim.player, g.pos.x + Math.cos(a) * 1500, 600, g.pos.z + Math.sin(a) * 1500, (a * 57.3 + 90) % 360);
      const before = new Set(sim.bullets);
      sim.step(1 / 30);
      for (const e of sim.events as any[]) if (e.type === 'splash') { const p = e.pos; if (terrainHeight(p.x, p.z) > 0.5) terrain++; }
      for (const b of sim.bullets) if (!before.has(b) && (b.owner as any) === g) fired++;
      sim.events.length = 0;
    }
  }
}
console.log('AA GUN shells fired', fired, 'shells into terrain (all guns)', terrain);
