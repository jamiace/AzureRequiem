// 自動飛行去補給：從哪裡離開、回來在哪裡
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2; s2.debugStage(2);
for (let i = 0; i < 30 * 20 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
const pl = sim.player; pl.ai = new AIController(pl, sim, 0, true);
for (let k = 0; k < 4; k++) {
  for (const sl of pl.weapons.slots) sl.ammo = 0; (pl.weapons as any).gunAmmo = 0; (pl.weapons as any).infiniteGun = false;
  const start = pl.pos.clone(); let n = 0;
  while (!sim.resupply && n++ < 30 * 400) { sim.step(1 / 30); sim.events.length = 0; }
  if (!sim.resupply) { console.log('no resupply'); break; }
  const o = pl.pos.clone(); s2.resupplyDone(null, null);
  console.log(`#${k} from (${(start.x / 1000).toFixed(1)}, ${(start.z / 1000).toFixed(1)}) exit (${(o.x / 1000).toFixed(1)}, ${(o.z / 1000).toFixed(1)}) -> back (${(pl.pos.x / 1000).toFixed(1)}, ${(pl.pos.z / 1000).toFixed(1)}) km after ${(n / 30).toFixed(0)}s, ANZU at (${(s2.pos.x / 1000).toFixed(1)}, ${(s2.pos.z / 1000).toFixed(1)})`);
  for (let i = 0; i < 30 * 40; i++) { sim.step(1 / 30); sim.events.length = 0; }
}
