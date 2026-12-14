// 第 44.71 版：左右掃描到倒數 2 秒才停；B 在 2 秒鎖定後不再動，A 從 2 秒平順跟到 1 秒鎖定
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2; s2.debugStage(2);
for (let i = 0; i < 30 * 30 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
for (let k = 0; k < 10; k++) {
  sim.place(sim.player, s2.pos.x + 9000, s2.pos.y + 300, s2.pos.z + 9000, 0);
  s2.beamTarget = sim.player; s2.beamStart(8, 3);
  const rate: Record<string, number[]> = {}; let prev = s2.beam.dir.clone();
  for (let i = 0; i < 30 * 9; i++) {
    sim.step(1 / 30); sim.events.length = 0;
    const b = s2.beam, left = b.dur - b.t; if (!(s2.seq === 'charge')) break;
    const w = (b.dir.angleTo(prev) * 180 / Math.PI) * 30; prev = b.dir.clone();
    const bucket = left > 3 ? '3+' : left > 2 ? '3-2' : left > 1 ? '2-1' : '1-0';
    (rate[bucket] ||= []).push(w);
  }
  const avg = (a: number[] = []) => a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '-';
  console.log(s2.beamLead ? 'B' : 'A', 'deg/s by countdown window:', Object.keys(rate).map((kk) => `${kk}s: ${avg(rate[kk])}`).join(' | '));
  for (let i = 0; i < 30 * 12; i++) { sim.step(1 / 30); sim.events.length = 0; }
}
