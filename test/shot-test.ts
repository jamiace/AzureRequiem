// 自動飛行開火時機量測：「幾乎必中」的機會（在目標後半球、600～2500 m、機鼻 20° 內、有彈）有沒有打；實際發射時的角度分布
declare const process: any;
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { defaultRoster } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
const SEEDS = Number(process.argv[2] || 3), T = Number(process.argv[3] || 300);
let good = 0, goodFired = 0; const why: Record<string, number> = {}; const aaHist = [0, 0, 0, 0]; let launches = 0, hits = 0, misses = 0;
const _v = new THREE.Vector3();
for (let sd = 0; sd < SEEDS; sd++) {
  let seed = 777 + sd * 101; Math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const sim = new Sim(defaultRoster()); sim.godMode = true;
  const pl = sim.player; pl.ai = new AIController(pl, sim, 0, true); const ai: any = pl.ai;
  const mine: any[] = []; let opp = 0, oppStart = 0;
  while (sim.time < T && !sim.result) {
    { const w0 = pl.weapons.selected; sim.step(1 / 60); if (pl.weapons.selected !== w0) { (globalThis as any).selAt = sim.time; (globalThis as any).sw = ((globalThis as any).sw || 0) + 1; } }
    if (pl.target !== (globalThis as any).lt) { (globalThis as any).lt = pl.target; (globalThis as any).ts = ((globalThis as any).ts || 0) + 1; }
    let fired = false;
    for (const e of sim.events) if (e.type === 'launch' && (e as any).owner === pl) { fired = true; launches++; mine.push((e as any).missile); const t = (e as any).missile.target || pl.target; if (t) { const r = t.pos.distanceTo(pl.pos), d = new THREE.Vector3().subVectors(t.pos, pl.pos).normalize(); (e as any).missile._rec = [r, Math.acos(Math.max(-1, Math.min(1, d.dot(t.state.fwd)))) * 57.3, Math.acos(Math.max(-1, Math.min(1, d.dot(pl.state.fwd)))) * 57.3, Math.abs(t.state.g), (e as any).weapon.id, -new THREE.Vector3().subVectors(pl.state.vel, t.vel).dot(d) * -1];  _v.subVectors(pl.pos, t.pos).normalize(); const AA = Math.acos(Math.max(-1, Math.min(1, -_v.dot(t.state.fwd)))) * 57.3; aaHist[Math.min(3, Math.floor(AA / 45))]++; } }
    sim.events.length = 0;
    const t = pl.target, ws = pl.weapons;
    if (!t || !t.active || (t as any).ground || ws.current.def.kind === 'laser' || ws.current.def.kind === 'rail') { opp = 0; continue; }
    _v.subVectors(t.pos, pl.pos); const R = _v.length(); _v.divideScalar(R);
    const ATA = Math.acos(Math.max(-1, Math.min(1, _v.dot(pl.state.fwd)))) * 57.3, AA = Math.acos(Math.max(-1, Math.min(1, _v.dot(t.state.fwd)))) * 57.3;
    const isGood = R > 600 && R < 2500 && ATA < 20 && AA < 60 && ws.readyRails() > 0;
    if (isGood) {
      good++; if (!opp) { opp = 1; oppStart = sim.time; }
      if (fired) { goodFired++; if (opp === 1) { opp = 2; ((globalThis as any).dl ||= []).push(sim.time - oppStart); } }
      else if (sim.time - oppStart > 0.5) {
        const k = !ws.hasLock(t) && !(ws.locks.find((l: any) => l.target === t)?.progress) ? 'p0:' + (ws.inEnvelope(t) ? 'inEnv' : 'outEnv') + ':' + ws.current.def.id + ':cone' + ws.current.def.lockCone + ':sel' + (sim.time - ((globalThis as any).selAt || 0) < 1.5 ? 'recent' : 'old') : !ws.hasLock(t) ? 'noLock(prog ' + (((ws.locks.find((l: any) => l.target === t)?.progress ?? -1) < 0 ? 'none' : (ws.locks.find((l: any) => l.target === t)!.progress < 0.125 ? '<.125' : Math.round(ws.locks.find((l: any) => l.target === t)!.progress * 4) / 4)) + ' env ' + ws.inEnvelope(t) + ' ' + ws.current.def.id + (sim.time - ((globalThis as any).selAt || 0) < 1.5 ? ' switched' : '')) + ')' : sim.time - ai.lastLaunch < 0.35 ? 'interval' : ai.fireDelay >= 0 ? 'fireDelay' : 'other:' + ai.state + '/' + ai.note;
        why[k] = (why[k] || 0) + 1;
      }
    } else { if (opp === 1 && sim.time - oppStart > 0.3) (globalThis as any).nf = ((globalThis as any).nf || 0) + 1; opp = 0; }
  }
  for (const m of mine) { if (m.outcome === 'hit') hits++; else if (m.outcome !== 'flying') misses++; if (m._rec && m.outcome !== 'flying') (globalThis as any).recs = [...((globalThis as any).recs || []), [...m._rec, m.outcome]]; }
}
console.log(`good-opportunity frames ${good}; launches ${launches} hit ${hits} miss ${misses} (${(hits / Math.max(1, hits + misses) * 100).toFixed(0)}%)`);
console.log('launch target-aspect: 0-45°', aaHist[0], '45-90°', aaHist[1], '90-135°', aaHist[2], '135-180°', aaHist[3]);
{ const d = ((globalThis as any).dl || []).sort((a: number, b: number) => a - b); console.log('good windows fired', d.length, 'median delay', d[Math.floor(d.length / 2)]?.toFixed(2), 'p90', d[Math.floor(d.length * 0.9)]?.toFixed(2), 'windows ended w/o fire (>0.3s)', (globalThis as any).nf); }
console.log('weapon switches', (globalThis as any).sw, 'target switches', (globalThis as any).ts); console.log('held fire >0.5s in good window, by reason:'); for (const [k, v] of Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log('  ', k, v);

(globalThis as any).require?.('fs') ?? eval('require')('fs').writeFileSync('/tmp/shots.json', JSON.stringify((globalThis as any).recs));
