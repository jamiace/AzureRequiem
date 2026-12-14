(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
for (const diff of ['easy', 'normal', 'hard', 'ace']) {
  const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); (r.settings as any).difficulty = diff;
  const sim = new Sim(r); const s2: any = sim.s2; s2.warnGot = false; const a = s2.beamPlayerDmg(); s2.warnGot = true; const b = s2.beamPlayerDmg();
  // 實際打一發：把玩家放在光束上
  s2.warnGot = false; s2.debugStage(2); sim.cine = null;
  const hp0 = sim.player.hp; sim.hurtPlayer(a, 'test'); const lost = (hp0 - sim.player.hp) / sim.player.maxHp;
  console.log(`${diff}: 警告前 ${(a * 100).toFixed(0)}%  警告後 ${(b * 100).toFixed(0)}%  hurtPlayer 實扣 ${(lost * 100).toFixed(1)}%`);
}
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2; s2.debugStage(2);
for (let i = 0; i < 900 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; } sim.cine = null;
for (let k = 0; k < 3; k++) {
  sim.place(sim.player, s2.pos.x + 9000, s2.pos.y + 300, s2.pos.z + 9000, 0);
  s2.beamTarget = sim.player; s2.beamStart(8, 3);
  let d0: any = null, o0: any = null, ap: any = null, maxAng = 0, maxO = 0, lockTurn = 0, aimMoveLock = 0, offErr = 0, a0: any = null;
  for (let i = 0; i < 30 * 13; i++) {
    sim.step(1 / 30); sim.events.length = 0; const b = s2.beam;
    if (s2.beamLocked && !b.firing && !a0) a0 = b.aimPoint.clone();
    if (a0 && !b.firing && s2.seq === 'charge') aimMoveLock = Math.max(aimMoveLock, a0.distanceTo(b.aimPoint));
    if (b.firing && !d0) { d0 = b.dir.clone(); o0 = b.origin.clone(); ap = b.aimPoint.clone().sub(b.origin); }
    if (b.firing && d0) { maxAng = Math.max(maxAng, d0.angleTo(b.dir) * 180 / Math.PI); maxO = Math.max(maxO, o0.distanceTo(b.origin)); offErr = Math.max(offErr, b.aimPoint.clone().sub(b.origin).distanceTo(ap)); }
    if (d0 && !b.firing) break;
  }
  console.log(`shot ${k + 1}: 鎖定到發射前 瞄準點移動 ${aimMoveLock.toFixed(1)} m | 發射中 方向轉了 ${maxAng.toFixed(3)}°  起點平移 ${(maxO / 1000).toFixed(2)} km  終點相對起點的偏差 ${offErr.toFixed(2)} m`);
  for (let i = 0; i < 30 * 8; i++) { sim.step(1 / 30); sim.events.length = 0; }
}
