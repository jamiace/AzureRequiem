// 第 44.59 版：ANZU 的 AAM 一出筒就朝目標（原本借用地面 SAM 的垂直發射，都往上飛）
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { Sim } from '../src/game/Sim';
import { defaultRoster, mission2Waves } from '../src/data/roster';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true;
const s2: any = sim.s2;
s2.debugStage(1);
for (let i = 0; i < 30 * 30 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
const DEG = 180 / Math.PI;
let seen = 0;
for (let i = 0; i < 30 * 200 && seen < 6; i++) {
  sim.place(sim.player, s2.pos.x + 400, s2.pos.y + 300, s2.pos.z + 2500, 0);
  s2.samT = Math.min(s2.samT, 0); s2.samRoll = Math.min(s2.samRoll, 0);
  const before = new Set(s2.aams.map((a: any) => a.m));
  sim.step(1 / 30); sim.events.length = 0;
  for (const a of s2.aams) if (!before.has(a.m)) {
    const m = a.m, to = sim.player.pos.clone().sub(m.pos).normalize();
    const ang0 = Math.acos(Math.max(-1, Math.min(1, m.dir.dot(to)))) * DEG, pitch0 = Math.asin(m.dir.y) * DEG;
    const log: string[] = [];
    for (let j = 1; j <= 240; j++) { sim.step(1 / 30); sim.events.length = 0; if (j % 30 === 0 && m.alive) { const t2 = sim.player.pos.clone().sub(m.pos).normalize(); log.push(`${(j / 30).toFixed(1)}s off ${(Math.acos(Math.max(-1, Math.min(1, m.dir.dot(t2)))) * DEG).toFixed(1)}° pitch ${(Math.asin(m.dir.y) * DEG).toFixed(1)}°`); } }
    console.log(`AAM ${seen} tgt=${m.target===sim.player?"player":m.target?.callsign} d=${m.pos.distanceTo(sim.player.pos).toFixed(0)} stage=${s2.stage} resup=${!!sim.resupply}: launch off-target ${ang0.toFixed(1)}° pitch ${pitch0.toFixed(1)}° | ${log.join(' | ')} | outcome ${m.outcome}`);
    seen++; break;
  }
}
console.log('AAMs seen', seen);
