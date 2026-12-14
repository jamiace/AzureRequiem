// 第 44.68 版：震盪束鎖定 A（當下位置）／B（前置量）各 50%；玩家直線飛行時 B 會不會打中
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true;
const s2: any = sim.s2; s2.debugStage(2);
for (let i = 0; i < 30 * 30 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
const res = { A: { n: 0, hit: 0 }, B: { n: 0, hit: 0 } };
for (let k = 0; k < 16; k++) {
  sim.place(sim.player, s2.pos.x + 9000, s2.pos.y + 300, s2.pos.z + 9000, 0);      // 側面 12 km 外，機頭朝北直線飛
  s2.beamTarget = sim.player; s2.beamStart(8, 3);
  let lockInfo = '', hit = false, mode = '';
  for (let i = 0; i < 30 * 13; i++) {
    sim.step(1 / 30);
    for (const e of sim.events as any[]) if (e.type === 's2beamHit' && e.target === sim.player) hit = true;
    sim.events.length = 0;
    const b = s2.beam;
    if (s2.beamLocked && !lockInfo) {
      mode = s2.beamLead ? 'B' : 'A';
      const pred = sim.player.pos.clone().addScaledVector(sim.player.vel, s2.beamLockLeft);
      lockInfo = `${mode} lockLeft ${s2.beamLockLeft.toFixed(1)}s aim-to-pos ${b.aimPoint.distanceTo(sim.player.pos).toFixed(0)} m, aim-to-pred ${b.aimPoint.distanceTo(pred).toFixed(0)} m, speed ${sim.player.state.speed.toFixed(0)}`;
    }
    if (lockInfo && !b.firing && s2.seq !== 'charge' && s2.seq !== 'fire') break;
  }
  if (mode) { (res as any)[mode].n++; if (hit) (res as any)[mode].hit++; }
  console.log(lockInfo, hit ? 'HIT' : 'miss');
  for (let i = 0; i < 30 * 8; i++) { sim.step(1 / 30); sim.events.length = 0; }
}
console.log(JSON.stringify(res));
