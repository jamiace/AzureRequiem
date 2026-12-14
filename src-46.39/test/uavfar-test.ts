declare const process: any;
// UAV 離我方很遠時，會不會飛過來
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2; s2.debugStage(2);
for (let i = 0; i < 30 * 20 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
for (let i = 0; i < 30 * 3; i++) { sim.step(1 / 30); sim.events.length = 0; }
const uavs = () => sim.enemies.filter((e) => e.def.id === 'UAV' && e.active);
console.log('UAVs', uavs().length);
const D = Number(process.argv[2] || 35000);
// 我方全部放到 ANZU 西邊 D 公尺外，機頭朝西（遠離），讓它們自己飛
const allyPos = () => sim.allies.filter((a) => a.active);
allyPos().forEach((a, i) => sim.place(a, s2.pos.x - D - i * 200, 4000, s2.pos.z + i * 200, 270));
for (const a of sim.allies) if (a.ai) (a.ai as any).frozenTest = true;
for (let t = 0; t <= 120; t += 1) {
  for (let i = 0; i < 30; i++) { for (const a of sim.allies) { a.state.vel.set(0, 0, 0); a.state.speed = 0; } sim.step(1 / 30); sim.events.length = 0; }
  if (t % 20 === 0) {
    const us = uavs(); const dmin = (u: any) => Math.min(...allyPos().map((a) => a.pos.distanceTo(u.pos)));
    const ds = us.map(dmin).sort((a, b) => a - b);
    const spd = (g: boolean) => { const a = us.filter((u: any) => !!(u as any).s2Guard === g); return a.length ? (a.reduce((m, u) => m + u.state.speed, 0) / a.length).toFixed(0) : '-'; };
    const states: Record<string, number> = {}; for (const u of us) { const k = (u.ai as any).state + '/' + ((u.ai as any).note || '') + (u.target ? '' : ' NOTARGET'); states[k] = (states[k] || 0) + 1; }
    console.log(`t=${t}s UAV->nearest ally: min ${(ds[0] / 1000).toFixed(1)} median ${(ds[Math.floor(ds.length / 2)] / 1000).toFixed(1)} km | speed guard ${spd(true)} free ${spd(false)} m/s`, JSON.stringify(states));
  }
}
