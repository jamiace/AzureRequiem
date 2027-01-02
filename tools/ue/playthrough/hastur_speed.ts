/**
 * 量網頁版 Hastur 實際飛多快：真的跑 src/game/Sim.ts，每一步量他走了幾公尺，和他設定的速度（state.speed）比，依段落、飛法分開印。
 * 用法：AZR_S3=1 AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/playthrough/hastur_speed.ts <亂數> 1 [最多幾分鐘]
 */
import '../stub-browser';
import { applyTuning } from '../../../src/core/Tuning';
import { defaultSettings } from '../../../src/core/settings';
import defaultTuning from '../../../data/default-tuning.json';
import { mulberry32 } from '../../../src/core/math';
import { defaultRoster } from '../../../src/data/roster';
import { Sim } from '../../../src/game/Sim';
import { AIController } from '../../../src/ai/AIController';
import { keep } from '../s3-synth';

applyTuning(defaultSettings(), defaultTuning as any);
const s0 = +process.argv[2], cnt = +process.argv[3], maxSec = +(process.argv[4] || 25) * 60, diff = process.argv[5] || 'normal';
if (!keep.length) throw new Error('沒有城市');
const tab: Record<string, number[]> = {};
for (let g = 0; g < cnt; g++) {
  const seed = s0 + g, r = defaultRoster() as any; Object.assign(r.settings, { mission: 'D03', difficulty: diff, d03Mission: true, freeFlight: false }); r.allies[0].aircraft = 'F-14';
  Math.random = mulberry32(seed); const sim = new Sim(r) as any, m3 = sim.m3, pl = sim.player; sim.godMode = true; Math.random = mulberry32(seed + 1000);
  pl.ai = new AIController(pl, sim, 0, true);
  const pend: { at: number; f: () => void }[] = [], trail: any[] = []; let shot = 0, hit = 0, dmgM = 0, dmgG = 0, near = 0, n = 0;
  while (sim.time < maxSec && !sim.result) {
    if (m3.marker && (m3.phase === 'chase' || m3.phase === 'tunnel')) {
      const h = m3.hastur.state; trail.push([h.pos.clone(), h.fwd.clone(), h.up.clone(), h.right.clone(), h.vel.clone(), h.quat.clone(), h.speed]);
      if (trail.length > 120) { const q = trail.shift(), s = pl.state; s.pos.copy(q[0]); s.fwd.copy(q[1]); s.up.copy(q[2]); s.right.copy(q[3]); s.vel.copy(q[4]); s.quat.copy(q[5]); s.speed = q[6]; }
    } else trail.length = 0;
    const was = m3.hastur?.pos.clone(), v0 = m3.hastur?.state.speed; sim.step(1 / 60);
    if (was && m3.hastur.active && m3.hastur.pos.distanceTo(was) > .5) { const k = m3.phase + ' ' + m3.ctl.mode, d = (tab[k] ||= [0, 0, 0]); d[0]++; d[1] += m3.hastur.pos.distanceTo(was) * 60; d[2] += m3.hastur.state.speed; }
    for (let k = 0; k < pend.length; k++) if (sim.time >= pend[k].at) { const f = pend[k].f; pend.splice(k--, 1); f(); }
    for (let k = 0; k < sim.events.length; k++) {
      const e = sim.events[k];
      if (e.type === 'scene') { const T = sim.time + (e.delay || 0); if (e.ids.length && e.start) pend.push({ at: T, f: e.start }); if (e.done) pend.push({ at: T + e.ids.length * 1.5, f: e.done }); }
      else if (e.type === 'launch' && e.owner === pl) shot++;
      else if (e.type === 'damage' && e.target === m3.hastur && e.source === pl) { if (e.cause === 'GUN') dmgG += e.amount; else { hit++; dmgM += e.amount; } }
    }
    sim.events.length = 0;
    if (m3.phase === 'city') { n++; if (m3.hastur.pos.distanceTo(pl.pos) < 3000) near++; }
  }
  for (const k in tab) { const d = tab[k]; console.log(`${k.padEnd(16)} ${(d[0] / 60).toFixed(1).padStart(7)} 秒  設定 ${(d[2] / d[0]).toFixed(1)} m/s  實際 ${(d[1] / d[0]).toFixed(1)} m/s  ${(d[1] / d[2]).toFixed(3)} 倍`); }
}
