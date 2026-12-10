// 第 43.28 版：自動飛行「咬人」的量測：每種兵裝的命中率、機砲的命中率、TLS 在機砲距離內被使用的次數、玩家擊墜數
// 用法：node dist/r_bite-test.cjs [場數] [秒數] [sp1] [sp2]
declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
const SEEDS = Number(process.argv[2] || 3), T = Number(process.argv[3] || 300);
const SP1 = process.argv[4] || 'TLS', SP2 = process.argv[5] || 'QAAM';
const W: Record<string, { n: number; hit: number; miss: number }> = {};
let teamKills = 0, waveSum = 0; let gunRounds = 0, gunHits = 0, kills = 0, tlsShots = 0, tlsInGun = 0, tlsHitTime = 0, gunKills = 0;
const killBy: Record<string, number> = {};
const _v = new THREE.Vector3();
for (let sd = 0; sd < SEEDS; sd++) {
  let seed = 991 + sd * 131; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const r = defaultRoster(); const p = r.allies.find((a: any) => a.slot === 'player')!; (p as any).sp1 = SP1; (p as any).sp2 = SP2;
  const sim = new Sim(r); sim.godMode = true;
  const pl = sim.player; pl.ai = new AIController(pl, sim, 0, true);
  const mine: any[] = []; let wasOn = false;
  while (sim.time < T && !sim.result) {
    { const w0 = pl.weapons.selected; sim.step(1 / 60); if (pl.weapons.selected !== w0) (globalThis as any).SW = ((globalThis as any).SW || 0) + 1; }
    if (pl.cmdGun && pl.weapons.gunAmmo > 0) gunRounds += 25 / 60;
    const on = pl.weapons.laser.on;
    if (on && !wasOn) { tlsShots++; const t = pl.target; if (t && t.pos.distanceTo(pl.pos) < 1200) tlsInGun++; }
    wasOn = on;
    for (const e of sim.events as any[]) {
      if (e.type === 'launch' && e.owner === pl) { mine.push(e.missile); const id = e.weapon.id; (W[id] ||= { n: 0, hit: 0, miss: 0 }).n++; e.missile._wid = id; e.missile._t0 = sim.time; const t = e.missile.target; if (t) { e.missile._r = [Math.round(t.pos.distanceTo(pl.pos)), +Math.abs(t.state.g).toFixed(1), Math.round(Math.acos(Math.max(-1, Math.min(1, new THREE.Vector3().subVectors(t.pos, pl.pos).normalize().dot(t.state.fwd)))) * 57.3), (pl.ai as any).note, (pl.ai as any).state]; } }
      if (e.type === 'damage' && e.source === pl && e.cause === 'GUN') gunHits++;
      if (e.type === 'damage' && e.source === pl && (e.cause === 'TLS' || e.cause === 'LASER')) tlsHitTime += 1 / 60;
      if (e.type === 'destroyed' && e.victim.faction === 'enemy' && !(e.victim as any).ground) teamKills++;
      if (e.type === 'destroyed' && e.killer === pl && !(e.victim as any).ground) { kills++; killBy[e.cause] = (killBy[e.cause] || 0) + 1; if (e.cause === 'GUN') gunKills++; }
    }
    for (const m of mine) if (m.outcome !== 'flying' && !m._end) { const t = m.firstTarget; m._end = [t ? (t.active ? 'tgtAlive' : 'tgtDead') : 'noTgt', t ? Math.round(m.pos.distanceTo(t.pos)) : -1, Math.round(sim.time - m._t0)]; }
    sim.events.length = 0;
  }
  waveSum += sim.wave;
  for (const m of mine) { const w = W[m._wid]; if (m.outcome === 'hit') w.hit++; else if (m.outcome !== 'flying' && !(m._end && m._end[0] === 'tgtDead')) w.miss++; else if (m.outcome !== 'flying') (w as any).dead = ((w as any).dead || 0) + 1; if (m._r && m.outcome !== 'flying' && !(m._end && m._end[0] === 'tgtDead')) ((globalThis as any).REC ||= []).push([m._wid, m._r[2], m.outcome]); if (process.env.LOG && m.outcome !== 'flying') console.log(m._wid, m.outcome, JSON.stringify(m._r), JSON.stringify(m._end)); }
}
const pct = (a: number, b: number) => (b ? (a / b * 100).toFixed(0) + '%' : '-');
console.log(`weapon switches ${(globalThis as any).SW}`); console.log(`team kills ${teamKills}  waves reached (sum) ${waveSum}`); console.log(`player kills ${kills} in ${SEEDS}×${T}s  (${(kills / (SEEDS * T / 60)).toFixed(2)}/min)  by cause ${JSON.stringify(killBy)}`);
for (const [k, w] of Object.entries(W)) console.log(`  ${k.padEnd(5)} launched ${w.n}  hit ${w.hit} miss ${w.miss} (target killed by others first: ${(w as any).dead || 0})  ${pct(w.hit, w.hit + w.miss)}`);
{ const asp: Record<string, number[]> = {}; for (const r of (globalThis as any).REC || []) { const k = r[0] + ' AA' + (r[1] < 46 ? '<45' : r[1] < 100 ? '45-100' : '>100'); (asp[k] ||= [0, 0]); asp[k][1]++; if (r[2] === 'hit') asp[k][0]++; } for (const [k, v] of Object.entries(asp)) console.log('    ', k, v[0] + '/' + v[1]); }
console.log(`  GUN   rounds ~${gunRounds.toFixed(0)}  hits ${gunHits}  ${pct(gunHits, gunRounds)}`);
console.log(`  TLS   shots ${tlsShots}  (inside 1.2 km gun range: ${tlsInGun})`);
