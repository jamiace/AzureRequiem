// 補給：從哪裡離開、回來在哪裡；其他單位位置有沒有變
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2; s2.debugStage(2);
for (let i = 0; i < 30 * 20 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
for (let i = 0; i < 30 * 5; i++) { sim.step(1 / 30); sim.events.length = 0; }
const pl = sim.player;
for (const [x, z, hd] of [[49000, 12000, 90], [-20000, -49000, 0], [-49000, 30000, 270], [30000, 49000, 180]]) {
  sim.place(pl, x, 4000, z, hd);
  let n = 0; while (!sim.resupply && n++ < 300) { sim.step(1 / 30); sim.events.length = 0; }
  const out = pl.pos.clone();
  const snap = sim.aircraft.filter((a) => a !== pl && a.active).map((a) => [a, a.pos.clone()] as const);
  s2.distKm = 400; const anzu0 = s2.pos.clone();
  s2.resupplyDone(null, null);
  const moved = snap.reduce((m, [a, p]) => Math.max(m, a.pos.distanceTo(p)), 0);
  console.log(`exit (${(out.x / 1000).toFixed(1)}, ${(out.z / 1000).toFixed(1)}) km -> back (${(pl.pos.x / 1000).toFixed(1)}, ${(pl.pos.z / 1000).toFixed(1)}) km | other units max moved ${moved.toFixed(0)} m (${snap.length}) | ANZU moved ${(anzu0.distanceTo(s2.pos) / 1000).toFixed(1)} km, dist ${s2.distKm.toFixed(1)} km`);
  for (let i = 0; i < 30 * 3; i++) { sim.step(1 / 30); sim.events.length = 0; }
}
