(globalThis as any).Image = class { set src(_v: string) {} };
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
const sim = new Sim(defaultRoster()); sim.godMode = true;
const DT = 1 / 60; const out: string[] = [];
while (sim.time < 25) {
  sim.step(DT); sim.events.length = 0;
  if (Math.abs((sim.time * 2) % 2) < DT * 2 || Math.abs(sim.time - Math.round(sim.time)) < DT / 2) {
    const pl = sim.player, inv = pl.state.quat.clone().invert();
    const rel = sim.allies.filter((a) => !a.isPlayer).map((a) => { const v = a.pos.clone().sub(pl.pos).applyQuaternion(inv); return `${a.slot}[${v.x.toFixed(0)},${v.y.toFixed(0)},${v.z.toFixed(0)}]`; });
    if (Math.abs(sim.time - Math.round(sim.time)) < DT / 2) out.push(`${sim.time.toFixed(0)}s cine=${sim.cine ? sim.cine.name : '-'} ${rel.join(' ')}`);
  }
}
console.log(out.join('\n'));
