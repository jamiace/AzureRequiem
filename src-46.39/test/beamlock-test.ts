// 第 44.47 版：震盪束鎖定後，終點（瞄準點）完全不動、起點跟著 ANZU
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true;
const s2: any = sim.s2;
s2.debugStage(2);
for (let i = 0; i < 30 * 30 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
sim.place(sim.player, s2.pos.x, s2.pos.y + 500, s2.pos.z + 8000, 0);
for (let k = 0; k < 5; k++) {
  s2.beamTarget = sim.player; s2.beamStart(8, 3);
  let p0: any = null, maxMove = 0, o0: any = null, lockAt = 0;
  for (let i = 0; i < 30 * 12; i++) {
    sim.step(1 / 30); sim.events.length = 0;
    sim.place(sim.player, sim.player.pos.x + 30, sim.player.pos.y, sim.player.pos.z, 90);      // 玩家一直橫移
    const b = s2.beam;
    if (s2.beamLocked && !p0) { p0 = b.aimPoint.clone(); o0 = b.origin.clone(); lockAt = b.dur - b.t; console.log('aim-to-player at lock (m)', p0.distanceTo(sim.player.pos).toFixed(2)); }
    if (p0 && (b.firing || s2.seq === 'charge')) maxMove = Math.max(maxMove, p0.distanceTo(b.aimPoint));
    if (p0 && !b.firing && s2.seq !== 'charge') break;
  }
  console.log('shot', k, 'locked at left', lockAt.toFixed(2), 'lockLeft', s2.beamLockLeft, 'aimPoint moved after lock (m)', maxMove.toFixed(3), 'origin moved m', o0 ? o0.distanceTo(s2.beam.origin).toFixed(0) : '-');
  for (let i = 0; i < 30 * 8; i++) { sim.step(1 / 30); sim.events.length = 0; }
}
