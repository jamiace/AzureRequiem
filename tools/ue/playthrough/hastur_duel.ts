/**
 * 第三關從起飛打到結束，Hastur 不改血：同一個代飛、同一個亂數，網頁版規則（這支）和 Unreal 規則（hastur_duel.cpp）各打一次，每場印同一種一行，直接 diff。
 *   代飛鑽不過隧道：追擊和隧道兩段把玩家帶在 Hastur 2 秒前的位置，兩邊做法一樣。玩家打不死、彈藥照規則。地形、城市是合成的（s3-synth.ts）
 * 用法：AZR_S3=1 AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/playthrough/hastur_duel.ts <第一個亂數> <幾場> [最多幾分鐘] [難度]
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
    sim.step(1 / 60);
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
  console.log(`${seed} ${sim.result || '時間到'} ${sim.time.toFixed(1)}秒 飛彈${shot}中${hit} 飛彈傷害${dmgM.toFixed(1)} 機砲傷害${dmgG.toFixed(1)} Hastur剩${(m3.hasturFrac * 100).toFixed(1)}% 會議中心剩${(m3.centerFrac * 100).toFixed(1)}% 三公里內${(near / Math.max(1, n) * 100).toFixed(1)}% ${m3.phase} ${sim.resultReason ?? ''}`);
}
